// Staging and backup packs are seen only by assistant GMs and above.
const TEMPORARY_OWNERSHIP = { PLAYER: "NONE", TRUSTED: "NONE", ASSISTANT: "OWNER" };

// The re-import match key: type, name, and whether it is a boss statblock,
// so the normal and boss printings of one species each keep their own id.
const matchKey = d => `${d.type}|${d.name}|${d.flags?.["smt-rpg"]?.sourceStatblock?.boss ? "boss" : ""}`;

// One import at a time on this client, from the first snapshot to the last cleanup,
// so one import's rollback cannot restore a snapshot taken before another's write.
let running = false;
export const importRunning = () => running;

// Stage and validate every replacement before touching the installed source packs.
// Durable backups remain available if a server error also prevents rollback.
export async function replaceImportedPacks(jobs, options) {
  if (running) {
    const message = game.i18n.localize("SMT.Importer.ImportBusy");
    globalThis.ui?.notifications?.warn(message);
    throw new Error(message);
  }
  running = true;
  try { return await replacePacks(jobs, options); }
  finally { running = false; }
}

async function replacePacks(jobs, { progress = async () => {}, afterWrite = async () => {}, chunkSize = 25 } = {}) {
  const collection = foundry.documents.collections.CompendiumCollection;
  const token = foundry.utils.randomID(12).toLowerCase();
  const stages = [], backups = [], originals = [], changed = [];
  let retainBackups = false;
  const write = async (pack, cls, documents, keepId = false) => {
    for (let i = 0; i < documents.length; i += chunkSize) {
      await cls.createDocuments(documents.slice(i, i + chunkSize), { pack: pack.collection, keepId });
      await progress(pack, Math.min(i + chunkSize, documents.length), documents.length);
    }
    const index = await pack.getIndex();
    if (index.size !== documents.length) throw new Error(game.i18n.localize("SMT.Importer.CountMismatch"));
  };
  try {
    for (const [meta, docType, payloads] of jobs) {
      const cls = docType === "Actor" ? Actor : Item;
      const pack = await collection.createCompendium({ name: `${meta.name}-stage-${token}`,
        label: `${game.i18n.localize(meta.labelKey)} (${token})`, type: docType, ownership: TEMPORARY_OWNERSHIP });
      stages.push(pack);
      await write(pack, cls, payloads);
      // Read validated persisted documents: do not pass unvalidated builders directly
      // to the replacement phase, or a late schema rejection could destroy old data.
      const staged = (await pack.getDocuments()).map(d => d.toObject());
      const original = game.packs.get(`world.${meta.name}`);
      const data = original ? (await original.getDocuments()).map(d => d.toObject()) : [];
      // A re-import keeps each document's id, matched by type, name and boss statblock,
      // so links and UUIDs to the old document resolve to its replacement. New documents
      // get new ids.
      const priorIds = new Map();
      for (const d of data) {
        const key = matchKey(d);
        if (!priorIds.has(key)) priorIds.set(key, []);
        priorIds.get(key).push(d._id);
      }
      for (const d of staged) {
        const id = priorIds.get(matchKey(d))?.shift();
        if (id) d._id = id;
        else delete d._id;
      }
      originals.push({ meta, cls, original, data, staged, locked: original?.locked ?? false });
      if (data.length) {
        const backup = await collection.createCompendium({ name: `${meta.name}-backup-${token}`,
          label: `${game.i18n.localize(meta.labelKey)} (${game.i18n.localize("SMT.Importer.Backup")} ${token})`,
          type: docType, ownership: TEMPORARY_OWNERSHIP });
        backups.push(backup);
        await write(backup, cls, data, true);
      }
    }
    for (const entry of originals) {
      const { meta, cls, original, staged } = entry;
      const pack = original ?? await collection.createCompendium({ name: meta.name,
        label: game.i18n.localize(meta.labelKey), type: meta.type });
      entry.pack = pack;
      changed.push(entry);
      await pack.configure({ locked: false });
      const docs = await pack.getDocuments();
      if (docs.length) await cls.deleteDocuments(docs.map(d => d.id), { pack: pack.collection });
      await write(pack, cls, staged, true);
      await pack.configure({ locked: entry.locked });
    }
    await afterWrite();
    return originals.map(e => e.pack);
  } catch (error) {
    const rollbackErrors = [];
    for (const entry of changed.reverse()) {
      try {
        const { pack, cls, original, data, locked } = entry;
        if (!original) { await pack.deleteCompendium(); continue; }
        await pack.configure({ locked: false });
        const docs = await pack.getDocuments();
        if (docs.length) await cls.deleteDocuments(docs.map(d => d.id), { pack: pack.collection });
        await write(pack, cls, data, true);
        await pack.configure({ locked });
      } catch (rollbackError) { rollbackErrors.push(rollbackError); }
    }
    if (rollbackErrors.length) {
      retainBackups = true;
      console.error("smt-rpg | import rollback failed; retained backup packs", backups.map(p=>p.collection), rollbackErrors);
      throw new Error(game.i18n.localize("SMT.Importer.RollbackFailed"), { cause: error });
    }
    throw error;
  } finally {
    for (const pack of [...stages, ...(retainBackups ? [] : backups)]) {
      try { await pack.deleteCompendium(); }
      catch (error) { console.warn("smt-rpg | temporary import pack cleanup failed", pack.collection, error); }
    }
  }
}

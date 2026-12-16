// Re-import id matching, the one-import-at-a-time lock, and temporary pack privacy
// in replaceImportedPacks. `node test/import-pack-safety.test.mjs` (exit 0 pass, 1 fail).
import assert from "node:assert/strict";
import { replaceImportedPacks } from "../module/importer/pack-write.mjs";

let serial = 0, order = "asc", failWhen = null, gate = null;
const packs = new Map();
const created = [];
const warnings = [];
const nextId = () => `id${String(serial++).padStart(14, "0")}`;
class Doc {
  constructor(data) { this.data = structuredClone(data); this.id = data._id; }
  toObject() { return structuredClone(this.data); }
}
class Pack {
  constructor(meta) { this.metadata = meta; this.collection = `world.${meta.name}`; this.docs = []; packs.set(this.collection, this); }
  async getIndex() { return new Map(this.docs.map(d => [d.id, d])); }
  // The server hands documents back in its own order, which need not be the order
  // they were written in. Staging packs return creation order; the installed pack's
  // order is flipped between imports.
  async getDocuments() {
    if (this.collection.includes("-stage-")) return [...this.docs];
    const docs = [...this.docs].sort((a, b) => (a.id < b.id ? -1 : 1));
    return order === "asc" ? docs : docs.reverse();
  }
  async configure() {}
  async deleteCompendium() { packs.delete(this.collection); }
}
const api = {
  async createDocuments(data, { pack, keepId }) {
    if (failWhen?.(pack, data)) throw new Error("injected failure");
    packs.get(pack).docs.push(...data.map(d => new Doc({ ...d, _id: keepId && d._id ? d._id : nextId() })));
  },
  async deleteDocuments(ids, { pack }) { packs.get(pack).docs = packs.get(pack).docs.filter(d => !ids.includes(d.id)); },
};
globalThis.Actor = api; globalThis.Item = api;
globalThis.game = { packs, i18n: { localize: k => k } };
globalThis.ui = { notifications: { warn: m => warnings.push(m) } };
let token = 0;
globalThis.foundry = { utils: { randomID: () => `tok${token++}` }, documents: { collections: { CompendiumCollection: {
  createCompendium: async meta => { created.push(meta); return new Pack(meta); },
} } } };

let passed = 0, failed = 0;
async function test(name, fn) {
  packs.clear(); created.length = 0; warnings.length = 0; order = "asc"; failWhen = null; gate = null;
  try { await fn(); passed++; console.log(`PASS ${name}`); }
  catch (e) { failed++; console.log(`FAIL ${name}\n  ${e.message}`); }
}

const forneus = boss => ({ name: "Forneus", type: "demon", system: { isBoss: boss },
  flags: { "smt-rpg": { sourceStatblock: { name: "Forneus", boss } } } });
const demonJob = () => [[{ name: "smt-demons", labelKey: "SMT.Importer.PackDemons", type: "Actor" }, "Actor",
  [forneus(false), forneus(true)]]];
const variants = () => Object.fromEntries(packs.get("world.smt-demons").docs
  .map(d => [d.id, d.data.flags["smt-rpg"].sourceStatblock.boss]));

await test("a re-import keeps the normal and the boss Forneus on their own ids, whatever order they come back in", async () => {
  await replaceImportedPacks(demonJob());
  const before = variants();
  assert.equal(Object.keys(before).length, 2);
  for (const flip of ["desc", "asc", "desc"]) {
    order = flip;
    await replaceImportedPacks(demonJob());
    assert.deepEqual(variants(), before, `retrieval order ${flip}`);
  }
});

const skillJob = name => [[{ name: "smt-skills", labelKey: "SMT.Importer.PackSkills", type: "Item" }, "Item", [{ name, type: "skill" }]]];
const seedSkills = () => { const p = new Pack({ name: "smt-skills" }); p.docs = [new Doc({ _id: nextId(), name: "OLD", type: "skill" })]; };
const skillNames = () => packs.get("world.smt-skills").docs.map(d => d.data.name);

await test("a second import while one is running is refused with a warning and cannot be undone by the first's rollback", async () => {
  seedSkills();
  let release; gate = new Promise(r => { release = r; });
  failWhen = (pack, data) => pack === "world.smt-skills" && data.some(d => d.name === "B-new");
  // B snapshots the pack, then pauses while writing its backup.
  const b = replaceImportedPacks(skillJob("B-new"), { progress: async pack => { if (pack.collection.includes("backup")) await gate; } });
  await new Promise(r => setTimeout(r, 5));
  await assert.rejects(replaceImportedPacks(skillJob("A-new")), { message: "SMT.Importer.ImportBusy" });
  assert.deepEqual(warnings, ["SMT.Importer.ImportBusy"]);
  assert.deepEqual(skillNames(), ["OLD"], "the refused import wrote nothing");
  release();
  await assert.rejects(b, { message: "injected failure" });
  assert.deepEqual(skillNames(), ["OLD"], "the running import rolled back its own change");
  failWhen = null;
  await replaceImportedPacks(skillJob("C-new"));
  assert.deepEqual(skillNames(), ["C-new"], "the lock is released after a failed import");
});

await test("the lock is released after a successful import", async () => {
  seedSkills();
  await replaceImportedPacks(skillJob("A-new"));
  await replaceImportedPacks(skillJob("B-new"));
  assert.deepEqual(skillNames(), ["B-new"]);
  assert.deepEqual(warnings, []);
});

const HIDDEN = { PLAYER: "NONE", TRUSTED: "NONE", ASSISTANT: "OWNER" };
await test("staging and backup packs are created hidden from players", async () => {
  seedSkills();
  await replaceImportedPacks(skillJob("A-new"));
  const temporary = created.filter(m => /-(stage|backup)-/.test(m.name));
  assert.deepEqual(temporary.map(m => m.name.replace(/-tok\d+$/, "")), ["smt-skills-stage", "smt-skills-backup"]);
  for (const meta of temporary) {
    assert.deepEqual(meta.ownership, HIDDEN, meta.name);
    assert.equal("private" in meta, false, `${meta.name} carries no private key`);
  }
});

console.log(`\nsmt-rpg import pack safety tests: ${passed} passed, ${failed} failed`);
process.exitCode = failed ? 1 : 0;

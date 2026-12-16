// A character creation that is cancelled or fails puts the character back as it was:
// its items keep their ids, so the active Magatama still points at one, and the user
// is told when the character could not be put back.
// `node test/creation-rollback.test.mjs` (exit 0 pass, 1 fail).

import { SMT } from "../module/config.mjs";
import { initializeCharacter } from "../module/helpers/character-creation.mjs";
globalThis.CONFIG = { SMT };
Math.clamp = (n, min, max) => Math.max(min, Math.min(max, n));
let passed = 0, failed = 0;
function eq(actual, expected, label) {
  if (JSON.stringify(actual) === JSON.stringify(expected)) passed++;
  else { failed++; console.error(`${label}: expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`); }
}

const options = { extraSkills: ["Extra"], humanStarterSkills: [], subclasses: {} };
const responses = [];
const notices = [];
globalThis.game = { i18n: { localize: k => k, format: k => k }, settings: { get: () => options }, user: { isGM: true }, packs: new Map() };
globalThis.foundry = { utils: { escapeHTML: String }, applications: { api: { DialogV2: { prompt: async () => responses.shift() } } } };
globalThis.ui = { notifications: { warn: m => notices.push(m), error: m => notices.push(m), info() {} } };
const origError = console.error;
console.error = (...args) => { if (!String(args[0]).startsWith("smt-rpg |")) origError(...args); };

const records = [
  { _id: "s0", name: "Scout", type: "skill", system: { skillType: "talk-approach" } },
  { _id: "s1", name: "Extra", type: "skill", system: { skillType: "passive" } },
  { _id: "s2", name: "Starter", type: "magatama", system: { isStarter: true, skillList: [] } }];
for (const r of records) r.toObject = function () { return { name: this.name, type: this.type, system: structuredClone(this.system) }; };
game.packs.set("p", { documentName: "Item", visible: true, async getIndex() { return new Map(records.map(r => [r._id, r])); },
  async getDocument(id) { return records.find(r => r._id === id); }, async getDocuments(q) { return records.filter(r => q._id__in.includes(r._id)); } });
const scoped = f => Object.defineProperty(f, "smt-rpg", { get() { return f; }, configurable: true });

// A Fiend that already holds an ingested Magatama. Item ids follow Foundry: kept only
// with keepId, refused when the id is already held. An update naming an active
// Magatama the actor does not hold ingested drops that key, as the actor's _preUpdate does.
function fiend() {
  let serial = 0;
  const a = { type: "fiend", name: "Old Fiend", createOptions: [],
    system: { level: 1, exp: 0, expMultiplier: 1, activeMagatama: "OLDMAG", hp: { max: 20 }, mp: { max: 10 }, fatePoints: { max: 5 } },
    flags: scoped({}),
    items: [{ id: "OLDMAG", _id: "OLDMAG", name: "Old Mag", type: "magatama", system: { ingested: true, skillList: [] } }],
    getFlag(s, k) { return this.flags[k]; },
    toObject() { return structuredClone({ system: this.system, flags: { ...this.flags }, items: this.items.map(({ id, ...rest }) => rest) }); },
    async update(ch) {
      for (const [k, v] of Object.entries(ch)) {
        if (k === "system") {
          const next = structuredClone(v);
          if (next.activeMagatama !== this.system.activeMagatama && !this.items.find(i => i.id === next.activeMagatama)?.system.ingested) next.activeMagatama = this.system.activeMagatama;
          this.system = next; continue;
        }
        if (k === "flags") { this.flags = scoped(structuredClone(v)); continue; }
        if (k.startsWith("flags.smt-rpg.")) this.flags[k.slice(14)] = v; else if (k.startsWith("system.")) this.system[k.slice(7)] = v;
      }
    },
    async createEmbeddedDocuments(t, rows, opts = {}) {
      this.createOptions.push(opts);
      if (opts.keepId && rows.some(r => this.items.some(i => i.id === r._id))) throw new Error("id already exists");
      const made = rows.map(r => { const id = opts.keepId && r._id ? r._id : `new${++serial}`; return { ...structuredClone(r), _id: id, id }; });
      this.items.push(...made); return made;
    },
    async deleteEmbeddedDocuments(t, ids) { this.items = this.items.filter(i => !ids.includes(i.id)); return ids; } };
  return a;
}

{
  // Cancelled at the extra-skill prompt: the old Magatama comes back under its own id.
  const a = fiend();
  responses.push("Starter", "Scout", null);
  notices.length = 0;
  eq(await initializeCharacter(a), null, "a cancelled creation returns nothing");
  eq(a.items.map(i => i.id), ["OLDMAG"], "the original item is back under its original id");
  eq(a.system.activeMagatama, "OLDMAG", "the active Magatama is restored");
  eq(!!a.items.find(i => i.id === a.system.activeMagatama), true, "the active Magatama names an item the actor holds");
  eq(a.createOptions.at(-1)?.keepId, true, "the restored items are created with keepId");
  eq(notices, [], "a cancel that restores cleanly shows nothing");
}
{
  // A failed finishing write: the rollback succeeds and the user is told so.
  const a = fiend();
  const update = a.update;
  a.update = async function (ch) { if ("flags.smt-rpg.characterInitialized" in ch) return; return update.call(this, ch); };
  responses.push("Starter", "Scout", "Extra");
  notices.length = 0;
  eq(await initializeCharacter(a), null, "a refused completion write fails creation");
  eq(a.system.activeMagatama, "OLDMAG", "the active Magatama is restored after a failure");
  eq(a.items.map(i => i.id), ["OLDMAG"], "the original item is back after a failure");
  eq(notices, ["SMT.Creation.Failed"], "a restored failure says the character was restored");
}
{
  // A failed finishing write whose rollback is refused too.
  const a = fiend();
  const update = a.update;
  a.update = async function (ch) { if ("flags.smt-rpg.characterInitialized" in ch) return; return update.call(this, ch); };
  a.deleteEmbeddedDocuments = async () => [];
  responses.push("Starter", "Scout", "Extra");
  notices.length = 0;
  eq(await initializeCharacter(a), null, "creation with a refused rollback returns nothing");
  eq(notices, ["SMT.Creation.RollbackFailed"], "a refused rollback after a failure says it could not restore");
}
{
  // Cancelled, and the rollback is refused.
  const a = fiend();
  a.deleteEmbeddedDocuments = async () => [];
  responses.push("Starter", "Scout", null);
  notices.length = 0;
  eq(await initializeCharacter(a), null, "a cancel with a refused rollback returns nothing");
  eq(notices, ["SMT.Creation.RollbackFailed"], "a refused rollback after a cancel says it could not restore");
}
console.error = origError;
console.log(`creation-rollback: ${passed} passed, ${failed} failed`);
process.exitCode = failed ? 1 : 0;

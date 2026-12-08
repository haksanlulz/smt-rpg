// Magatama learning must read persisted skill packs after a browser import/reload.
// No Foundry client is loaded here: these fixtures exercise the actor method and
// the documented pack index/document interfaces, not the live database or sheet.
import { SMT } from "../module/config.mjs";

globalThis.CONFIG = { SMT };
globalThis.Actor = class {};
let fetches = 0;
globalThis.fetch = async () => {
  fetches++;
  return { ok: true, json: async () => ({ skills: [
    { name: "Legacy Spark", kind: "active", cost: { value: 3, resource: "mp" },
      potency: 7, element: "Fire", effect: "Synthetic effect.", page: 1 }
  ] }) };
};
globalThis.game = { packs: new Map(), i18n: { format: key => key } };
const { default: SMTActor } = await import("../module/documents/actor.mjs");

let passed = 0;
let failed = 0;
const failures = [];
function eq(actual, expected, label) {
  if (JSON.stringify(actual) === JSON.stringify(expected)) passed++;
  else { failed++; failures.push(`${label}: expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`); }
}
async function rejects(action, pattern, label) {
  try { await action(); eq("resolved", "rejected", label); }
  catch (error) { eq(pattern.test(error.message), true, `${label}: ${error.message}`); }
}

const jive = {
  _id: "pack-item", name: "Jive Talk", type: "skill", img: "icons/example.svg",
  folder: "pack-folder", ownership: { default: 0 }, sort: 200,
  _stats: { compendiumSource: "Compendium.world.smt-skills.pack-item" },
  system: { skillType: "talk-approach", cost: { value: 0, resource: "none" },
    element: "none", power: 0, targets: "1", effectDescription: "Synthetic talk effect.",
    talk: { modifier: 20, impress: [{ speaker: "A", subject: "B" }], offend: [] } },
  effects: [{ _id: "pack-effect", name: "Synthetic rider", disabled: false,
    changes: [{ key: "system.luck", mode: 2, value: "1" }] }],
  flags: { example: { keep: true } }
};

function pack(collection, records, options = {}) {
  const calls = { indexes: 0, documents: [] };
  return {
    collection, documentName: "Item", visible: true, ...options, calls,
    async getIndex({ fields }) {
      calls.indexes++;
      eq(fields.includes("type"), true, `${collection}: index requests document subtype`);
      if (options.indexError) throw new Error(options.indexError);
      return new Map(records.map(record => [record._id,
        { _id: record._id, name: record.name, type: record.type }]));
    },
    async getDocument(id) {
      calls.documents.push(id);
      if (options.documentError) throw new Error(options.documentError);
      if (options.missingDocument) return undefined;
      const record = options.documentOverride ?? records.find(row => row._id === id);
      return record && { toObject: () => structuredClone(record) };
    }
  };
}

function setPacks(...packs) { game.packs = new Map(packs.map(p => [p.collection, p])); }
async function learn(names, { owned = [], level = 10 } = {}) {
  const magatama = { type: "magatama", name: "Synthetic Magatama", system: {
    skillList: names.map((skillName, i) => ({ skillName, learnLevel: i + 1 }))
  } };
  const actor = {
    type: "fiend", system: { activeMagatama: "active", level },
    items: { get: () => magatama, filter: fn => owned.filter(fn) },
    async createEmbeddedDocuments(type, items) {
      eq(type, "Item", "learning creates embedded Items");
      return items;
    }
  };
  return SMTActor.prototype.learnMagatamaSkills.call(actor, { notify: false, creation: true });
}

// The original failure: importer-created world.smt-skills was never read at all.
const world = pack("world.smt-skills", [jive]);
setPacks(world);
const fromPack = await learn(["Jive Talk"]);
eq(fromPack.length, 1, "browser-imported Jive Talk is learned without CLI data");
eq(fromPack[0]?.system, jive.system, "complete imported system payload is preserved");
eq(fromPack[0]?.flags, jive.flags, "skill flags survive the owned-item copy");
eq(fromPack[0]?.img, jive.img, "skill image survives the owned-item copy");
eq(fromPack[0]?.effects?.[0]?.changes, jive.effects[0].changes, "embedded effect mechanics survive");
for (const key of ["_id", "folder", "ownership", "sort", "_stats"]) {
  eq(Object.hasOwn(fromPack[0] ?? {}, key), false, `${key} is not copied into the owned skill`);
}
eq(Object.hasOwn(fromPack[0]?.effects?.[0] ?? {}, "_id"), false, "embedded effect identity is regenerated");
eq(fetches, 0, "a pack hit does not fetch data-local JSON");
if (fromPack[0]) fromPack[0].system.talk.modifier = 99;
eq(jive.system.talk.modifier, 20, "learning never mutates the pack document");

// Fresh objects emulate the state after reload; no import-time cache injection.
const reloaded = pack("world.smt-skills", [structuredClone(jive)]);
setPacks(reloaded);
const afterReload = await learn(["jive-talk"]);
eq(afterReload[0]?.system.talk.modifier, 20, "reload reads persisted pack data");
eq(reloaded.calls.documents, ["pack-item"], "reload retrieves the indexed document by id");
eq(afterReload[0]?.name, "jive-talk", "learned name retains the Magatama spelling");

// A replacement importer pack is visible immediately on the next learning call.
const changed = structuredClone(jive);
changed.system.effectDescription = "Replacement synthetic effect.";
setPacks(pack("world.smt-skills", [changed]));
eq((await learn(["Jive Talk"]))[0]?.system.effectDescription, changed.system.effectDescription,
  "re-import does not keep a stale resolver cache");

// The user's imported pack has priority; other visible Item packs remain substitutable.
const other = structuredClone(jive);
other.system.talk.modifier = 10;
const modulePack = pack("module.skills", [other]);
setPacks(modulePack, pack("world.smt-skills", [jive]));
eq((await learn(["Jive Talk"]))[0]?.system.talk.modifier, 20, "world skills win over module duplicates");
eq(modulePack.calls.indexes, 0, "resolved skills do not load unrelated pack indexes");
setPacks(modulePack);
eq((await learn(["Jive Talk"]))[0]?.system.talk.modifier, 10, "a module skill pack substitutes for world import");

// Stable pack ordering, regardless of sidebar order.
const earlier = structuredClone(jive);
earlier.system.talk.modifier = 30;
setPacks(pack("z.skills", [other]), pack("a.skills", [earlier]));
eq((await learn(["Jive Talk"]))[0]?.system.talk.modifier, 30, "duplicate module names resolve in collection order");

const actorPack = pack("actors.demons", [jive], { documentName: "Actor" });
const hiddenPack = pack("hidden.skills", [jive], { visible: false });
const wrongType = pack("world.smt-skills", [{ ...jive, type: "gear" }]);
setPacks(actorPack, hiddenPack, wrongType);
eq((await learn(["Jive Talk"])).length, 0, "non-skill Items never resolve as learned skills");
eq(actorPack.calls.indexes, 0, "Actor packs are not queried");
eq(hiddenPack.calls.indexes, 0, "hidden packs are not queried");
eq(wrongType.calls.documents.length, 0, "non-skill index rows are not fetched");

// CLI imports are still supported when a pack or a requested entry is absent.
setPacks();
const cli = await learn(["Legacy Spark", "Missing Skill"]);
eq(cli.map(item => item.name), ["Legacy Spark"], "CLI fallback resolves known names only");
eq(cli[0]?.system.cost, { value: 3, resource: "mp" }, "CLI fallback keeps the imported mechanics");
setPacks(pack("world.smt-skills", [jive]));
eq((await learn(["Legacy Spark", "Jive Talk"])).map(item => item.name), ["Legacy Spark", "Jive Talk"],
  "mixed pack and CLI results retain Magatama learning order");

// Read failures are errors, not fabricated unknown-skill warnings or quiet fallback.
setPacks(pack("world.smt-skills", [jive], { indexError: "index offline" }));
await rejects(() => learn(["Jive Talk"]), /index offline/, "index failure propagates");
setPacks(pack("world.smt-skills", [jive], { documentError: "document offline" }));
await rejects(() => learn(["Jive Talk"]), /document offline/, "document failure propagates");
setPacks(pack("world.smt-skills", [jive], { missingDocument: true }));
await rejects(() => learn(["Jive Talk"]), /world\.smt-skills/, "stale index cannot silently lose a skill");
setPacks(pack("world.smt-skills", [jive], { documentOverride: { ...jive, type: "gear" } }));
await rejects(() => learn(["Jive Talk"]), /world\.smt-skills/, "document subtype is checked after retrieval");
setPacks(pack("world.smt-skills", [jive], { documentOverride: { ...jive, name: "Different Skill" } }));
await rejects(() => learn(["Jive Talk"]), /world\.smt-skills/, "document name is checked after retrieval");

// Existing ownership and the cap are still controlled by the actual actor planner.
const unused = pack("world.smt-skills", [jive]);
setPacks(unused);
eq(await learn(["Jive Talk"], { owned: [{ type: "skill", name: "Jive Talk" }] }), [],
  "an already-owned skill is not re-created");
eq(unused.calls.indexes, 0, "already-owned skills require no pack reads");

// A table may build a skill in its Items directory instead of importing a pack.
// Use real lookup order and keep inaccessible world data out of the owned copy.
const custom = { ...structuredClone(jive), _id: "world-source", name: "World Technique" };
const user = game.user = { id: "learner" };
function worldItem(source, observed = true) {
  return { id: source._id, name: source.name, type: source.type,
    testUserPermission: (viewer, level) => viewer === user && level === "OBSERVER" && observed,
    toObject: () => structuredClone(source) };
}
game.items = new Map([
  ["private", worldItem({ ...custom, _id: "private", system: { secret: true } }, false)],
  ["gear", worldItem({ ...custom, _id: "gear", type: "gear" })],
  ["world-source", worldItem(custom)]
]);
setPacks();
const learned = (await learn(["World Technique"]))[0];
eq(learned?.system, custom.system, "a visible hand-authored world skill supplies its mechanics");
eq(learned?.effects?.[0].changes, custom.effects[0].changes, "a world skill retains its effect mechanics");
eq(Object.hasOwn(learned ?? {}, "_id") || Object.hasOwn(learned ?? {}, "ownership"), false, "the learner does not inherit the source id or permissions");
setPacks(pack("publisher.skills", [{ ...custom, _id: "published", system: { power: 41 } }]));
game.items.set("second", worldItem({ ...custom, _id: "second", name: "Second Technique" }));
const mixed = await learn(["World Technique", "Second Technique"]);
eq(mixed.map(item => item.name), ["World Technique", "Second Technique"], "mixed pack/world learning keeps requested order");
eq(mixed[0]?.system.power, 41, "published skills retain priority over local homonyms");
setPacks();
game.items.delete("world-source");
eq(await learn(["World Technique"]), [], "hidden world skills and non-skill world Items cannot be learned");

console.log(`\nsmt-rpg skill-pack-learning tests: ${passed} passed, ${failed} failed`);
for (const failure of failures) console.log("  - " + failure);
process.exit(failed ? 1 : 0);

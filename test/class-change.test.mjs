// A human becomes a fiend through a Magatama (p.46). `node test/class-change.test.mjs`
// (exit 0 pass, 1 fail).
//
// p.46: "With a Magatama, humans can become fiends ... once a human changes to either a
// fiend or a demon, they can never be a human again." p.49: level and EXP carry over a
// class change. p.34: "Fiends cannot hold onto Gear."
//
// Before this suite, ingesting a Magatama refused every non-fiend, so the printed
// change could not happen at all.

import { readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { SMT } from "../module/config.mjs";

globalThis.CONFIG = { SMT };
const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const read = rel => readFileSync(join(ROOT, rel), "utf8");

let passed = 0, failed = 0;
const failures = [];
function eq(actual, expected, label) {
  const a = JSON.stringify(actual), e = JSON.stringify(expected);
  if (a === e) passed++; else { failed++; failures.push(`${label}\n    expected ${e}\n    got      ${a}`); }
}
const ok = (cond, label) => eq(!!cond, true, label);

class ForcedReplacement { constructor(v) { this.value = v; } static create(v) { return new ForcedReplacement(v); } }
let confirmAnswer = true;
const warnings = [], chat = [];
let idSeq = 0;
globalThis.foundry = {
  data: { operators: { ForcedReplacement } },
  utils: { escapeHTML: s => String(s).replace(/</g, "&lt;"), randomID: () => `r${++idSeq}` },
  applications: { api: { DialogV2: { confirm: async () => confirmAnswer } } }
};
globalThis.game = {
  user: { isGM: true }, combat: null,
  i18n: { localize: k => k, format: (k, d = {}) => k + JSON.stringify(d) }
};
globalThis.ui = { notifications: { warn: m => warnings.push(m), info() {} } };
globalThis.ChatMessage = { create: async d => { chat.push(d); return d; }, getSpeaker: () => ({}) };
globalThis.canvas = { scene: null };

const { setMagatamaIngested } = await import("../module/helpers/gear.mjs");
const { fiendSystemFromHuman, typeChangeUpdate, canBecomeFiend, HUMAN_ONLY_FIELDS } = await import("../module/helpers/class-change.mjs");

function makeItem(actor, id, type, system = {}) {
  const item = {
    id, uuid: `Actor.h1.Item.${id}`, name: id, type, system: { ...system },
    async update(changes) { for (const [k, v] of Object.entries(changes)) this.system[k.replace("system.", "")] = v; },
    toObject() { return { _id: this.id, name: this.name, type: this.type, system: structuredClone(this.system), ownership: {}, folder: null }; }
  };
  actor.items.push(item);
  return item;
}
function human({ scene = null } = {}) {
  const source = {
    strength: 5, magic: 3, vitality: 4, agility: 6, luck: 7, level: 12, exp: 2197, macca: 900,
    hp: { value: 30 }, mp: { value: 10 }, fatePoints: { value: 3 },
    subclass: "swordsman", subclassSkills: { swordsman: [{ level: 1, name: "Cleave" }] }
  };
  const actor = {
    id: "h1", name: "Hiro", type: "human", items: [], updates: [], token: scene ? { parent: scene, x: 100, y: 200 } : null,
    system: structuredClone(source), source,
    toObject() { return { system: structuredClone(this.source) }; },
    async update(changes) {
      this.updates.push(changes);
      if (changes.type) { this.type = changes.type; this.source = changes.system?.value ?? changes["==system"]; this.system = structuredClone(this.source); }
    },
    async deleteEmbeddedDocuments(_t, ids) { this.items = this.items.filter(i => !ids.includes(i.id)); },
    async updateEmbeddedDocuments(_t, rows) {
      for (const row of rows) { const it = this.items.find(i => i.id === row._id); if (it) it.system.equipped = row["system.equipped"]; }
    }
  };
  actor.items.get = id => actor.items.find(i => i.id === id);
  return actor;
}
function sceneFixture() {
  return { flags: {}, getFlag(_s, k) { return this.flags[k]; }, async setFlag(_s, k, v) { this.flags[k] = v; } };
}

// ------------------------------------------------------------------ pure parts
const built = fiendSystemFromHuman(human().source, "mag1");
eq(built.activeMagatama, "mag1", "the ingested Magatama becomes the active one");
for (const key of HUMAN_ONLY_FIELDS) ok(!(key in built), `human-only ${key} is dropped`);
for (const key of ["strength", "magic", "vitality", "agility", "luck", "level", "exp", "macca"]) {
  eq(built[key], human().source[key], `${key} carries over (p.49 keeps level and EXP)`);
}
eq(built.fatePoints, { value: 3 }, "Fate carries over");
const src = human().source;
fiendSystemFromHuman(src, "x");
ok("subclass" in src, "the human's source object is not mutated");

eq(canBecomeFiend({ type: "human" }, { type: "magatama" }), true, "human + Magatama may change");
eq(canBecomeFiend({ type: "human", system: { subclass: "manikin" } }, { type: "magatama" }), false, "p.47: a Manikin cannot use Magatama");
for (const type of ["fiend", "demon", "npc"]) eq(canBecomeFiend({ type }, { type: "magatama" }), false, `${type} does not take the human change`);
eq(canBecomeFiend({ type: "human" }, { type: "gear" }), false, "only a Magatama changes a human");

const upd = typeChangeUpdate("fiend", { a: 1 });
eq(upd.type, "fiend", "type changes");
ok(upd.system instanceof ForcedReplacement, "v14: system is a ForcedReplacement, not a merge");
const saved = foundry.data.operators;
delete foundry.data.operators;
eq(typeChangeUpdate("fiend", { a: 1 }), { type: "fiend", "==system": { a: 1 } }, "v13: the ==system key");
foundry.data.operators = saved;

// ----------------------------------------------------- the ingestion path, mocked
{
  const actor = human();
  const mag = makeItem(actor, "mag1", "magatama", { ingested: false });
  const gun = makeItem(actor, "gun", "gear", { equipped: true, gearType: "weapon-ranged" });
  eq(await setMagatamaIngested(actor, mag, true), false, "Gear and no scene: refused, nothing changes");
  eq([actor.type, mag.system.ingested, actor.updates.length], ["human", false, 0], "still a human holding the Magatama");
  ok(warnings.some(w => w.startsWith("SMT.Change.NoScene")), "and told to set the Gear down first");
  actor.items.splice(actor.items.indexOf(gun), 1);
  eq(await setMagatamaIngested(actor, mag, true), true, "a human with no Gear changes without a scene");
  eq(actor.type, "fiend", "and becomes a fiend");
  eq(actor.system.activeMagatama, "mag1", "with that Magatama active");
  eq(mag.system.ingested, true, "and ingested");
  eq(actor.system.level, 12, "level unchanged");
  eq(actor.system.exp, 2197, "EXP unchanged");
  ok(!("subclass" in actor.system), "no subclass on the fiend");
}
{
  const scene = sceneFixture();
  const actor = human({ scene });
  const mag = makeItem(actor, "mag1", "magatama", { ingested: false });
  makeItem(actor, "sword", "gear", { equipped: true });
  makeItem(actor, "vest", "gear", { equipped: false });
  makeItem(actor, "bead", "consumable", { quantity: 2 });
  eq(await setMagatamaIngested(actor, mag, true), true, "change with a scene");
  eq(actor.items.filter(i => i.type === "gear").length, 0, "p.34: the fiend holds no Gear");
  eq(actor.items.filter(i => i.type === "consumable").length, 1, "consumables stay");
  const ground = scene.flags.droppedItems ?? [];
  eq(ground.map(r => r.itemData.name).sort(), ["sword", "vest"], "the Gear is set down on the scene, not destroyed");
  ok(ground.every(r => r.itemData.system.equipped === false && !("_id" in r.itemData)), "dropped Gear is unequipped and id-free");
  eq([ground[0]?.x, ground[0]?.y], [100, 200], "dropped where the character stands");
}
{
  // A Manikin is told why, and nothing changes.
  const actor = human();
  actor.system.subclass = "manikin";
  const mag = makeItem(actor, "mag1", "magatama", { ingested: false });
  eq(await setMagatamaIngested(actor, mag, true), false, "a Manikin cannot ingest a Magatama");
  eq([actor.type, mag.system.ingested], ["human", false], "still a Manikin");
  ok(warnings.includes("SMT.Change.Manikin"), "and is told why");
}
{
  // A failure after the Gear is down: the retry finishes without setting it down twice.
  const scene = sceneFixture();
  const actor = human({ scene });
  actor.name = "<b>Hiro</b>";
  const mag = makeItem(actor, "mag1", "magatama", { ingested: false });
  makeItem(actor, "sword", "gear", { equipped: true });
  const del = actor.deleteEmbeddedDocuments;
  let fail = true;
  actor.deleteEmbeddedDocuments = async (...a) => { if (fail) { fail = false; throw new Error("delete failed"); } return del.apply(actor, a); };
  let threw = false;
  try { await setMagatamaIngested(actor, mag, true); } catch { threw = true; }
  ok(threw, "the injected failure surfaces");
  eq([actor.type, mag.system.ingested], ["human", false], "a failure while setting Gear down leaves a human, not a half-made fiend");
  eq(await setMagatamaIngested(actor, mag, true), true, "the retry completes");
  eq(actor.type, "fiend", "as a fiend");
  eq((scene.flags.droppedItems ?? []).map(r => r.itemData.name), ["sword"], "the Gear is on the ground once");
  eq(actor.items.filter(i => i.type === "gear").length, 0, "and off the fiend");
  ok(chat.every(c => !String(c.content).includes("<b>")), "names are escaped in every card");
}
{
  const actor = human();
  const mag = makeItem(actor, "mag1", "magatama", { ingested: false });
  confirmAnswer = false;
  eq(await setMagatamaIngested(actor, mag, true), false, "declining the one-way change changes nothing");
  eq([actor.type, mag.system.ingested, actor.updates.length], ["human", false, 0], "still a human, Magatama carried");
  confirmAnswer = true;
}
{
  const actor = human();
  const mag = makeItem(actor, "mag1", "magatama", { ingested: false });
  eq(await setMagatamaIngested(actor, mag, false), false, "un-ingesting on a human is a no-op");
  game.user.isGM = false;
  eq(await setMagatamaIngested(actor, mag, true), false, "a player's client cannot change the class");
  ok(warnings.includes("SMT.Change.GMOnly"), "and is told why");
  game.user.isGM = true;
  game.combat = { started: true, combatants: [{ actor: { id: "h1" } }] };
  eq(await setMagatamaIngested(actor, mag, true), false, "not mid-combat, as for fiends");
  eq(actor.type, "human", "still human");
  game.combat = null;
}
{
  const demon = { type: "demon", items: [] };
  eq(await setMagatamaIngested(demon, { type: "magatama", system: {} }, true), false, "demons still cannot use Magatama (p.47)");
}

// -------------------------------------------------------------- sheet wiring
const sheet = read("module/sheets/actor-sheet.mjs");
ok(/_showMagatama\(\)/.test(sheet) && /type === "human" && this\.document\.items\.some\(item => item\.type === "magatama"\)/.test(sheet),
  "a human holding a Magatama sees the Magatama tab");
const hbs = read("templates/actor/actor-sheet.hbs");
eq((hbs.match(/\{\{#if showMagatama\}\}/g) ?? []).length, 2, "tab button and tab body both gate on showMagatama");
const lang = JSON.parse(read("lang/en.json"));
for (const key of ["SMT.Change.Title", "SMT.Change.Confirm", "SMT.Change.Done", "SMT.Change.GearDropped", "SMT.Change.NoScene", "SMT.Change.Manikin", "SMT.Change.GMOnly"]) {
  ok(typeof lang[key] === "string", `lang has ${key}`);
}

console.log(`class-change: ${passed} passed, ${failed} failed`);
if (failed) { for (const f of failures) console.log("  FAIL " + f); process.exit(1); }
process.exit(0);

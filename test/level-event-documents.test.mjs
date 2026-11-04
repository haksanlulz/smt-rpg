import assert from "node:assert/strict";
import { SMT } from "../module/config.mjs";
import { resolveLevelEvent, resetLevelEvents, levelEventsReady, hasPendingLevelEvent } from "../module/helpers/level-events.mjs";
const scope = "smt-rpg";
let prompts = [], rolls = [], confirms = [], notices = [], passed = 0, nextId = 0;
const table = { gifts: { a: [{ min: 1, max: 95, name: "Synthetic Gift" }, { min: 96, max: 100, name: "table-b" }],
  b: [{ min: 1, max: 100, name: "Synthetic Rare" }] },
  rampages: { Synthetic: [{ min: 1, max: 5, effect: { kind: "recover", all: true } },
    { min: 6, max: 9, effect: { kind: "ailment", ailment: "curse" } }, { min: 10, max: 10, effect: { kind: "stat", stat: "strength" } }] },
  changes: [{ min: 1, max: 50, skills: ["Synthetic", "x", "x"], powered: ["Synthetic Power", "x", "x"] },
    { min: 51, max: 100, skills: ["Synthetic Change", "x", "x"], powered: ["x", "x", "x"] }], affinities: [] };
const payloads = ["Synthetic", "Synthetic Power", "Synthetic Change"].map(name => ({ name, type: "skill", system: { skillType: "spell", inheritanceType: "" } }))
  .concat(["Synthetic Gift", "Synthetic Rare"].map(name => ({ name, type: "consumable", system: { consumableType: "hp-heal", quantity: 1 } })));
const values = { characterOptions: { levelEvents: table }, humanLevelEvents: true, fiendLevelEvents: true, demonLevelEvents: true, levelEventLedger: {}, partyState: { memberIds: [] } };
globalThis.CONFIG = { SMT };
globalThis.foundry = { utils: { escapeHTML: String, randomID: () => `id${++nextId}` }, applications: { api: { DialogV2: {
  prompt: async () => prompts.shift(), confirm: async () => confirms.shift()
} } } };
globalThis.game = { user: { isGM: true }, users: { activeGM: {} }, actors: [],
  settings: { get: (_s, key) => values[key], set: async (_s, key, value) => { values[key] = structuredClone(value); } },
  i18n: { localize: key => key, format: (key, data) => `${key}:${JSON.stringify(data)}` },
  packs: new Map([["world.smt-skills", { collection: "world.smt-skills", documentName: "Item", visible: true,
    getIndex: async () => new Map(payloads.map((row, i) => [String(i), { ...row, _id: String(i) }])),
    getDocument: async id => ({ toObject: () => structuredClone(payloads[Number(id)]) }) }]]) };
globalThis.ChatMessage = { getSpeaker: () => ({}), create: async data => notices.push(data) };
globalThis.ui = { notifications: { warn: () => {} } };
globalThis.Roll = class { async evaluate() { this.total = rolls.shift(); assert.ok(Number.isFinite(this.total)); return this; } async toMessage() {} };
function update(object, values) {
  for (const [path, value] of Object.entries(values)) {
    const parts = path.split("."), last = parts.pop(); let node = object;
    for (const part of parts) node = node[part] ??= {};
    node[last] = structuredClone(value);
  }
}
function actor(type = "demon") {
  const a = { id: `actor${++nextId}`, uuid: `Actor.${nextId}`, type, name: "Synthetic PC", items: [], flags: { [scope]: {} },
    system: { level: 7, hp: { value: 1, max: 30 }, mp: { value: 2, max: 20 }, strength: 4,
      fatePoints: { value: 0 }, inheritTraits: "", activeMagatama: "mag" },
    getFlag(s, k) { return this.flags[s]?.[k]; },
    async setFlag(s, k, v) { this.flags[s][k] = { ...this.flags[s][k], ...structuredClone(v) }; },
    async update(v) { update(this, v); }, async rollPercentile() { return { isSuccess: true, isCritical: false }; },
    async createEmbeddedDocuments(_type, rows) { return rows.map(row => addItem(this, row)); }
  };
  a._source = a; a.items.get = id => a.items.find(item => item.id === id);
  a.flags[scope].levelEventState = { pending: true, level: 7 };
  game.actors.push(a); return a;
}
function addItem(a, row) {
  const item = { id: row.id ?? `item${++nextId}`, ...structuredClone(row), getFlag: (s, k) => item.flags?.[s]?.[k],
    async update(v) { update(this, v); } };
  a.items.push(item); return item;
}
async function check(name, fn) {
  prompts = []; rolls = []; confirms = []; notices = []; values.levelEventLedger = {};
  await fn(); passed++; console.log(`PASS ${name}`);
}
await check("p89 normal human gift; completed retry cannot grant twice", async () => {
  const a = actor("human"); a.system.luckTN = 42;
  a.rollPercentile = async (tn, label) => { assert.equal(tn, 42); assert.equal(label, "SMT.LevelEvent.Title"); return { isSuccess: true }; };
  rolls = [20]; await resolveLevelEvent(a);
  assert.equal(a.items[0].name, "Synthetic Gift");
  a.flags[scope].levelEventState.pending = true; assert.equal(await resolveLevelEvent(a), false); assert.equal(a.items.length, 1);
});
await check("p91 Gift A 96-100 rolls B; critical directly uses B", async () => {
  const a = actor("human"); rolls = [100, 5]; await resolveLevelEvent(a); assert.equal(a.items[0].name, "Synthetic Rare");
  const b = actor("human"); b.rollPercentile = async () => ({ isSuccess: true, isCritical: true }); rolls = [5];
  await resolveLevelEvent(b); assert.equal(b.items[0].name, "Synthetic Rare");
});
await check("lost gift creation acknowledgement retries the persisted receipt once", async () => {
  const a = actor("human"), create = a.createEmbeddedDocuments;
  a.createEmbeddedDocuments = async (...args) => { const result = await create.apply(a, args); throw new Error("ack lost"); };
  rolls = [20]; await assert.rejects(resolveLevelEvent(a), /ack lost/);
  a.createEmbeddedDocuments = create; await resolveLevelEvent(a);
  assert.equal(a.items.length, 1); assert.deepEqual(rolls, []);
});
await check("consumed gift keeps its receipt while a pending event is retried", async () => {
  globalThis.Item = class { async _preDelete() {} };
  const { default: SMTItem } = await import("../module/documents/item.mjs");
  const a = actor("human"), create = a.createEmbeddedDocuments;
  a.createEmbeddedDocuments = async (...args) => { await create.apply(a, args); throw new Error("ack lost"); };
  rolls = [20]; await assert.rejects(resolveLevelEvent(a), /ack lost/);
  const item = Object.assign(new SMTItem(), a.items[0], { parent: a });
  await item._preDelete({}, game.user); a.items.splice(0, 1); a.createEmbeddedDocuments = create;
  await resolveLevelEvent(a); assert.equal(a.items.length, 0);
});
await check("p89 failed human check grants nothing", async () => {
  const a = actor("human"); a.rollPercentile = async () => ({ isSuccess: false });
  await resolveLevelEvent(a); assert.equal(a.items.length, 0);
});
const fiend = () => { const a = actor("fiend"); addItem(a, { id: "mag", name: "Synthetic", type: "magatama", system: { skillList: [{ learnLevel: 8, skillName: "Final" }] } }); return a; };
await check("p89 suppressed/mastered rampage does nothing", async () => {
  const a = fiend(); confirms = [false]; await resolveLevelEvent(a); assert.equal(a.system.strength, 4);
  const b = fiend(); addItem(b, { name: "Final", type: "skill", system: {} }); await resolveLevelEvent(b); assert.equal(b.system.strength, 4);
});
await check("p92 rampage recovers party HP/MP, preserves Fate", async () => {
  const a = fiend(), ally = actor(); values.partyState.memberIds = [a.id, ally.id]; confirms = [true]; rolls = [1];
  await resolveLevelEvent(a); assert.deepEqual([ally.system.hp.value, ally.system.mp.value, ally.system.fatePoints.value], [30, 20, 0]);
});
await check("partial party recovery retry never heals an acknowledged target again", async () => {
  const a = fiend(), ally = actor(); values.partyState.memberIds = [a.id, ally.id];
  const original = ally.update; ally.update = async () => { throw new Error("ally unavailable"); };
  confirms = [true]; rolls = [1]; await assert.rejects(resolveLevelEvent(a), /ally unavailable/);
  a.system.hp.value = 3; ally.update = original; await resolveLevelEvent(a);
  assert.equal(a.system.hp.value, 3); assert.equal(ally.system.hp.value, 30);
});
await check("p92 stat rampage once; owner flags cannot select a cached effect", async () => {
  const a = fiend(); a.flags[scope].levelEventState.rampage = { kind: "recover", all: true };
  confirms = [true]; rolls = [10]; await resolveLevelEvent(a); assert.equal(a.system.strength, 5);
  a.flags[scope].levelEventState.pending = true; await resolveLevelEvent(a); assert.equal(a.system.strength, 5);
});
await check("lost stat acknowledgement cannot repeat the rampage increase", async () => {
  const a = fiend(), original = a.update; let lost = false;
  a.update = async changes => { await original.call(a, changes); if (!lost && "system.strength" in changes) { lost = true; throw new Error("ack lost"); } };
  confirms = [true]; rolls = [10]; await assert.rejects(resolveLevelEvent(a), /ack lost/);
  await resolveLevelEvent(a); assert.equal(a.system.strength, 5); assert.equal(rolls.length, 0);
});
await check("p92 Curse uses independent ailment axis", async () => {
  const a = fiend(); a.system.ailment = "stone"; confirms = [true]; rolls = [6];
  await resolveLevelEvent(a); assert.equal(a.system.curseAilment, true); assert.equal(a.system.ailment, "stone");
});
await check("p89 no skill event on a level that learned a skill", async () => {
  const a = actor(); a.flags[scope].levelEventState.learnedSkill = true; const item = addItem(a, payloads[0]);
  prompts = ["power", item.id]; await resolveLevelEvent(a);
  assert.equal(a.items[0].name, "Synthetic"); assert.equal(prompts.length, 2);
});
await check("p89-90 successful power-up replaces one Item and uses per-form limit", async () => {
  const a = actor(); const item = addItem(a, payloads[0]); prompts = ["power", item.id]; await resolveLevelEvent(a);
  assert.equal(item.name, "Synthetic Power"); assert.equal(a.items.length, 1);
  assert.equal(values.levelEventLedger[a.uuid].power, true);
  await resetLevelEvents(a); assert.equal(values.levelEventLedger[a.uuid], undefined);
});
await check("p90 already-owned upgrades are absent from the power-up choices", async () => {
  const a = actor(); addItem(a, payloads[0]); addItem(a, payloads[1]);
  const original = foundry.applications.api.DialogV2.prompt;
  foundry.applications.api.DialogV2.prompt = async options => { assert.ok(!options.content.includes('value="power"')); return ""; };
  await resolveLevelEvent(a); foundry.applications.api.DialogV2.prompt = original;
  assert.equal(a.items.length, 2);
});
await check("lost skill replacement acknowledgement still spends its per-form use", async () => {
  const a = actor(), item = addItem(a, payloads[0]), original = item.update;
  item.update = async changes => { await original.call(item, changes); throw new Error("ack lost"); };
  prompts = ["power", item.id]; await assert.rejects(resolveLevelEvent(a), /ack lost/);
  item.update = original; await resolveLevelEvent(a);
  assert.equal(item.name, "Synthetic Power"); assert.equal(values.levelEventLedger[a.uuid].power, true);
});
await check("p90 failed inheritance leaves skill, allows next-level attempt", async () => {
  payloads[2].system.inheritanceType = "eye";
  const a = actor(); const item = addItem(a, payloads[0]); prompts = ["change", item.id]; rolls = [70]; await resolveLevelEvent(a);
  assert.equal(item.name, "Synthetic"); assert.equal(values.levelEventLedger[a.uuid].change, false);
  payloads[2].system.inheritanceType = "";
});
await check("p90 successful change uses rolled row at original grade", async () => {
  const a = actor(); const item = addItem(a, payloads[0]); prompts = ["change", item.id]; rolls = [70]; await resolveLevelEvent(a);
  assert.equal(item.name, "Synthetic Change"); assert.equal(values.levelEventLedger[a.uuid].change, true);
});
await check("optional level events refuse missing import before advancement", async () => {
  const a = actor(); const previous = values.characterOptions; values.characterOptions = {};
  assert.equal(levelEventsReady(a), false); values.characterOptions = previous;
});
await check("disabled or stale pending events never trap the Level Up control", async () => {
  const a = actor(); assert.equal(hasPendingLevelEvent(a), true);
  values.demonLevelEvents = false; assert.equal(hasPendingLevelEvent(a), false); values.demonLevelEvents = true;
  a.system.level++; assert.equal(hasPendingLevelEvent(a), false);
});
console.log(`${passed} passed, 0 failed`);

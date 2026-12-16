// Advancement must finish its optional event before another level can begin.
// These document-level stand-ins exercise SMTActor.levelUp, not a Foundry UI.
import assert from "node:assert/strict";
import { SMT } from "../module/config.mjs";

globalThis.CONFIG = { SMT };
globalThis.Actor = class {};
let sequence = 0, passed = 0, failed = 0;
const values = { humanLevelEvents: true, characterOptions: { levelEvents: { changes: [{}] } }, levelEventLedger: {} };
globalThis.game = {
  user: { isGM: true }, actors: new Map(), packs: new Map(),
  i18n: { localize: key => key, format: key => key },
  settings: { get: (_scope, key) => values[key], set: async (_scope, key, value) => { values[key] = structuredClone(value); } }
};
globalThis.ui = { notifications: { warn() {}, info() {} } };
globalThis.ChatMessage = { getSpeaker: () => ({}), create: async () => ({}) };
globalThis.foundry = {
  utils: { deepClone: structuredClone, escapeHTML: String, randomID: () => `event${++sequence}` },
  applications: { api: { DialogV2: { prompt: async () => "vitality" } } }
};
const { default: SMTActor } = await import("../module/documents/actor.mjs");
const options = { classSkill: null, extraSkill: null, offerEvolution: false };
const flush = async () => { for (let i = 0; i < 20; i++) await new Promise(resolve => setImmediate(resolve)); };
const until = async ready => { const end = Date.now() + 2000; while (!ready() && Date.now() < end) await new Promise(resolve => setTimeout(resolve, 1)); };
function actorFixture() {
  const actor = new SMTActor(), flags = {}, id = `pc${++sequence}`;
  Object.assign(actor, {
    id, uuid: `Actor.${id}`, name: "Synthetic", type: "human", items: [],
    system: { level: 1, exp: 100, strength: 2, magic: 2, vitality: 2, agility: 2, luck: 2,
      hp: { value: 1, max: 12 }, mp: { value: 1, max: 6 }, canLevelUp: true, classSkills: [] },
    canUserModify: () => true,
    getFlag: (_scope, key) => flags[key],
    async setFlag(_scope, key, value) { flags[key] = structuredClone(value); },
    async update(changes) {
      for (const [path, value] of Object.entries(changes)) {
        const parts = path.split("."), last = parts.pop(); let target = this;
        for (const key of parts) target = target[key] ??= {};
        target[last] = structuredClone(value);
      }
      this.system.hp ??= { value: 0 };
      this.system.mp ??= { value: 0 };
      this.system.fatePoints ??= { value: 0 };
      this.system.hp.max = (this.system.level + this.system.vitality) * 4;
      this.system.mp.max = (this.system.level + this.system.magic) * 2;
      return this;
    },
    async rollPercentile() { return { isSuccess: false }; },
    async createEmbeddedDocuments(_type, rows) { return rows; }
  });
  actor.items.get = itemId => actor.items.find(item => item.id === itemId);
  game.actors.set(actor.uuid, actor);
  return actor;
}
async function check(name, fn) {
  values.levelEventLedger = {};
  foundry.applications.api.DialogV2.prompt = async () => "vitality";
  try { await fn(); passed++; console.log(`PASS ${name}`); }
  catch (error) { failed++; console.error(`FAIL ${name}: ${error.message}`); }
}

await check("overlapping growth dialogs cannot advance past an unfinished level event", async () => {
  const actor = actorFixture(), growth = []; let finishLuck;
  foundry.applications.api.DialogV2.prompt = () => new Promise(resolve => growth.push(resolve));
  actor.rollPercentile = () => new Promise(resolve => { finishLuck = resolve; });
  const first = actor.levelUp(options), second = actor.levelUp(options);
  await until(() => growth.length > 0);
  assert.ok(growth.length, "the first growth dialog opens");
  growth[0]("strength"); await until(() => typeof finishLuck === "function");
  assert.equal(typeof finishLuck, "function", "first advancement is awaiting its Luck check");
  // A second level-up started while level 2's event is still open opens no dialog
  // and leaves the level at 2.
  growth[1]?.("magic"); await flush();
  finishLuck({ isSuccess: false }); await Promise.all([first, second]);
  assert.deepEqual({ dialogs: growth.length, level: actor.system.level,
    event: actor.getFlag("smt-rpg", "levelEventState"), completed: values.levelEventLedger[actor.uuid].completed },
  { dialogs: 1, level: 2, event: { level: 2, pending: false }, completed: [2] });
});

await check("cancelling growth releases advancement for a later attempt", async () => {
  const actor = actorFixture();
  foundry.applications.api.DialogV2.prompt = async () => null;
  assert.equal(await actor.levelUp(options), null);
  assert.equal(actor.system.level, 1);
  await actor.levelUp({ ...options, stat: "vitality" });
  assert.equal(actor.system.level, 2);
  assert.deepEqual(values.levelEventLedger[actor.uuid].completed, [2]);
});

await check("a failed level write releases advancement for a later attempt", async () => {
  const actor = actorFixture(), update = actor.update; let reject = true;
  actor.update = async function (changes) {
    if (reject && "system.level" in changes) { reject = false; throw new Error("level write failed"); }
    return update.call(this, changes);
  };
  await assert.rejects(actor.levelUp({ ...options, stat: "vitality" }), /level write failed/);
  assert.equal(actor.system.level, 1);
  await actor.levelUp({ ...options, stat: "vitality" });
  assert.equal(actor.system.level, 2);
  assert.deepEqual(values.levelEventLedger[actor.uuid].completed, [2]);
});

await check("another actor can advance while the first actor chooses growth", async () => {
  const first = actorFixture(), second = actorFixture(); let choose;
  foundry.applications.api.DialogV2.prompt = () => new Promise(resolve => { choose = resolve; });
  const pending = first.levelUp(options); await flush();
  await second.levelUp({ ...options, stat: "magic" });
  assert.equal(second.system.level, 2);
  assert.equal(first.system.level, 1);
  choose("strength"); await pending;
  assert.equal(first.system.level, 2);
});

async function automaticEvolution(stalePending = false) {
  const actor = actorFixture(), update = actor.update, warnings = [];
  actor.type = "demon";
  Object.assign(actor.system, { level: 3, species: "Synthetic Original", favoredStat: "magic",
    evolvePath: { demonName: "Synthetic Evolved", level: 3, partyLevel: 2 } });
  actor.flags = {};
  if (stalePending) actor.flags["smt-rpg"] = { levelEventState: { level: 1, pending: true } };
  actor.getFlag = function (scope, key) { return this.flags[scope]?.[key]; };
  actor.setFlag = async function (scope, key, value) { (this.flags[scope] ??= {})[key] = structuredClone(value); };
  actor.toObject = function () {
    return structuredClone({ name: this.name, type: this.type, system: this.system, items: [...this.items], flags: this.flags });
  };
  actor.update = async function (changes) { await update.call(this, changes); this.system.canLevelUp = true; };
  actor.deleteEmbeddedDocuments = async () => {};
  actor.createEmbeddedDocuments = async (_type, rows) => { assert.equal(rows.length, 0); return []; };
  game.actors.filter = fn => [...game.actors.values()].filter(fn);
  values.partyState = { memberIds: [actor.id] };
  values.demonLevelEvents = false;
  const evolved = { name: "Synthetic Evolved", clan: "fairy", level: 2, favoredStat: "magic", affinities: "", skills: [],
    stats: { strength: 2, magic: 2, vitality: 2, agility: 2, luck: 2 } };
  game.packs = new Map([["world.smt-demons", { getDocuments: async () => [{ getFlag: (_s, k) => k === "sourceStatblock" ? structuredClone(evolved) : undefined }] }]]);
  await (await import("../module/helpers/compendium.mjs")).loadDemonStats({ refresh: true });
  globalThis.Roll = class { constructor() { this.total = 3; } async evaluate() { return this; } };
  foundry.applications.api.DialogV2.prompt = async ({ window }) => {
    if (window.title === "SMT.Transform.Evolve") return { actor, starterException: false };
    if (window.title === "SMT.Transform.Inheritance") return { names: [], hasWings: false };
    throw new Error(`unexpected dialog ${window.title}`);
  };
  const warn = ui.notifications.warn;
  ui.notifications.warn = key => warnings.push(key);
  try { await actor.levelUp({ ...options, offerEvolution: true }); }
  finally { ui.notifications.warn = warn; }
  assert.deepEqual(warnings, [], "catch-up advancement must not be refused as an overlapping click");
  assert.equal(actor.system.species, "Synthetic Evolved");
  assert.equal(actor.system.level, 4);
}
await check("automatic evolution can advance a lower-level new form back to the earned level", () => automaticEvolution());
await check("a disabled stale event cannot suppress the automatic evolution offer", () => automaticEvolution(true));

await check("a failure after the level write resumes that level's recovery and event on retry", async () => {
  const actor = actorFixture(), update = actor.update; let reject = true;
  actor.update = async function (changes) {
    if ("system.level" in changes) this.system.canLevelUp = false;
    if (reject && "system.hp.value" in changes) { reject = false; throw new Error("recovery write failed"); }
    return update.call(this, changes);
  };
  await assert.rejects(actor.levelUp({ ...options, stat: "vitality" }), /recovery write failed/);
  assert.equal(actor.system.level, 2);
  await actor.levelUp({ ...options, stat: "vitality" });
  assert.equal(actor.system.level, 2);
  assert.equal(actor.system.vitality, 3);
  assert.equal(actor.system.hp.value, actor.system.hp.max);
  assert.deepEqual(values.levelEventLedger[actor.uuid].completed, [2]);
});
console.log(`${passed} passed, ${failed} failed`);
if (failed) process.exitCode = 1;

// Actor writes a hook refuses: Foundry resolves the update without changing anything.
// Each case stands in a document whose update does nothing and checks that nothing
// is reported, announced or counted as if it had landed.
import assert from "node:assert/strict";
import { SMT } from "../module/config.mjs";

globalThis.CONFIG = { SMT, sounds: {} };
Math.clamp = (n, a, b) => Math.min(b, Math.max(a, n));
globalThis.Actor = class {};
globalThis.Item = class {};
const warned = [], posted = [], errors = [];
const values = { humanLevelEvents: false, characterOptions: {}, levelEventLedger: {} };
globalThis.game = { combat: null, messages: [], actors: new Map(), packs: new Map(), user: { isGM: true, targets: new Set() },
  i18n: { localize: s => s, format: s => s }, settings: { get: (_s, key) => values[key], set: async () => {} } };
globalThis.ui = { notifications: { warn: key => warned.push(key), info() {} } };
globalThis.foundry = { utils: { deepClone: structuredClone, isEmpty: o => !Object.keys(o ?? {}).length, escapeHTML: String,
  randomID: () => `id${Math.random().toString(36).slice(2, 10)}` },
  applications: { handlebars: { renderTemplate: async () => "" }, api: { DialogV2: { prompt: async () => "vitality" } } } };
globalThis.ChatMessage = { getSpeaker: () => ({}), create: async data => { posted.push(data.content ?? ""); return { id: `m${posted.length}`, ...data }; } };
globalThis.fromUuidSync = () => null;
globalThis._del = Object.freeze({});
let roll = 50;
globalThis.Roll = class { constructor(formula) { this.formula = formula; } async evaluate() { this.total = roll; this.dice = [{ results: [{ result: roll }] }]; return this; } };
const { default: SMTActor } = await import("../module/documents/actor.mjs");

let passed = 0, failed = 0;
async function check(name, fn) {
  warned.length = 0; posted.length = 0; errors.length = 0;
  try { await fn(); passed++; } catch (error) { failed++; console.error(`FAIL ${name}\n   `, error.message); }
}
// An actor whose writes land until `refuse(changes)` says otherwise.
function actor(refuse = () => false) {
  const a = Object.assign(new SMTActor(), { id: "hero", uuid: "Actor.hero", name: "Hero", type: "npc", items: [], effects: [], flags: {},
    getActiveTokens: () => [], canUserModify: () => true, canAct: () => true,
    system: { level: 3, exp: 0, hp: { value: 40, max: 100 }, mp: { value: 20, max: 30 }, fatePoints: { value: 0 }, ailment: "none",
      deathAilment: false, curseAilment: false, focusReady: false, actionLedger: {}, useLedger: {}, canLevelUp: true } });
  a.items.get = id => a.items.find(i => i.id === id);
  a.writes = [];
  a.getFlag = (_s, k) => a.flags["smt-rpg"]?.[k];
  a.update = async changes => {
    a.writes.push(changes);
    if (refuse(changes)) return a;
    for (const [path, value] of Object.entries(changes)) {
      const keys = path.split("."); let o = a;
      for (const k of keys.slice(0, -1)) o = o[k] ??= {};
      const last = keys.at(-1);
      if (value === globalThis._del) delete o[last];
      else if (last.startsWith("-=")) delete o[last.slice(2)];
      else o[last] = value;
    }
    return a;
  };
  game.actors.set(a.id, a);
  return a;
}

await check("a refused level write in setLevel heals nothing and is not reported done", async () => {
  const a = actor(changes => "system.level" in changes);
  assert.equal(await a.setLevel(5), null);
  assert.equal(a.writes.length, 1, "no heal after the refused level");
  assert.deepEqual(warned, ["SMT.Write.Refused"]);
});

await check("a refused Focus clear reports false, so the attack keeps it to clear", async () => {
  const a = actor(() => true); a.system.focusReady = true;
  assert.equal(await a.clearFocus(), false);
  assert.deepEqual(warned, ["SMT.Write.Refused"]);
});

await check("a refused action refund is reported, not dropped", async () => {
  const a = actor(changes => "system.mp.value" in changes || Object.keys(changes).some(k => k.includes("actionLedger.")));
  game.combat = { id: "c", started: true, round: 1, turn: 0, combatant: { actor: a } };
  const consoleError = console.error;
  console.error = (...args) => errors.push(args[0]);
  try {
    const skill = { name: "Agi", system: { cost: { resource: "mp", value: 3 } } };
    assert.equal(await a.spendAction({ skill }), false);
  } finally { console.error = consoleError; game.combat = null; }
  assert.ok(errors.includes("smt-rpg | action refund failed"), `refund refusal reported: ${JSON.stringify(errors)}`);
});

await check("a refused use-limit clear counts nothing cleared", async () => {
  const a = actor(() => true); a.system.useLedger = { "round:dragon eye": 1 };
  assert.equal(await a.clearUseLimits("round"), 0);
  assert.deepEqual(warned, ["SMT.Write.Refused"]);
});

await check("a refused level write learns nothing and stops the advance", async () => {
  const a = actor(changes => "system.level" in changes);
  a.system.vitality = 2;
  assert.equal(await a.levelUp({ stat: "vitality", offerEvolution: false }), null);
  assert.equal(a.system.level, 3);
  assert.equal(a.writes.length, 1, "nothing written after the refused level");
  assert.deepEqual(warned, ["SMT.Write.Refused"]);
});

await check("a fumble whose Curse is refused posts no Curse notice", async () => {
  const a = actor(changes => "system.curseAilment" in changes);
  roll = 100;
  try { await a.rollPercentile(50, "Strike", { checkType: "other" }); } finally { roll = 50; }
  assert.equal(posted.some(content => content.includes("SMT.Curse.Inflicted")), false);
  assert.deepEqual(warned, ["SMT.Write.Refused"]);
});

console.log(`refused-actor-writes: ${passed} passed, ${failed} failed`);
process.exitCode = failed ? 1 : 0;

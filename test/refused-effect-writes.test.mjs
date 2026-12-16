// Effect and ailment writes a hook refuses: Foundry resolves the write without changing
// anything. Each case stands in an actor whose writes are dropped and checks that no
// card, notice, bonus or count goes out as if the write had landed.
import assert from "node:assert/strict";
import { SMT } from "../module/config.mjs";

Math.clamp ??= (n, a, b) => Math.min(b, Math.max(a, n));
const warned = [], notices = [], rendered = [];
globalThis.CONFIG = { SMT, sounds: {} };
globalThis.Actor = class {};
globalThis.game = { combat: null, messages: [], actors: new Map(), user: { id: "gm", isGM: true, targets: new Set() },
  users: Object.assign([], { activeGM: null }), i18n: { localize: s => s, format: s => s }, settings: { get: () => undefined } };
globalThis.ui = { notifications: { warn: key => warned.push(key), info() {} } };
globalThis.foundry = { utils: { deepClone: structuredClone, escapeHTML: String, randomID: () => "rid" },
  applications: { handlebars: { renderTemplate: async path => { rendered.push(path); return ""; } } } };
globalThis.ChatMessage = { getSpeaker: () => ({}), create: async data => { notices.push(String(data.content ?? "")); return { id: "m", ...data }; } };
globalThis.fromUuidSync = () => null;
let rolls = [];
globalThis.Roll = class { constructor(formula) { this.formula = formula; }
  async evaluate() { this.total = rolls.length ? rolls.shift() : 3; this.dice = [{ results: [{ result: this.total }] }]; return this; } };
const effects = await import("../module/helpers/effects.mjs");

let passed = 0, failed = 0;
async function check(name, fn) {
  warned.length = 0; notices.length = 0; rendered.length = 0; rolls = []; game.combat = null;
  try { await fn(); passed++; } catch (e) { failed++; console.error(`FAIL ${name}\n   `, e.message); }
}
// An effect whose own writes are dropped.
const effect = (flags, extra = {}) => ({ id: extra.id ?? `e${Math.random()}`, disabled: false, ...extra, flags: { "smt-rpg": flags },
  getFlag(_s, k) { return this.flags["smt-rpg"]?.[k]; }, async update() {}, async delete() {} });
// An actor every write of which is dropped, as a vetoing hook leaves it.
function actor(id = "hero") {
  const a = { id, uuid: `Actor.${id}`, name: id, type: "npc", items: [], effects: [], getActiveTokens: () => [],
    canUserModify: () => true, canAct: () => true, spendAction: async () => true,
    system: { hp: { value: 50, max: 100 }, mp: { value: 10, max: 30 }, fatePoints: { value: 0 }, ailment: "none", ailmentSaveFailed: false,
      deathAilment: false, curseAilment: false, macca: 100, level: 5, vitalityTotal: 5, saveTN: 50, luckTN: 90, actionLedger: {},
      endureUsed: true, combatEndRecoveryPct: { hpPct: 20, mpPct: 0 } },
    async update() {}, async createEmbeddedDocuments() { return []; }, async deleteEmbeddedDocuments() { return []; } };
  game.actors.set(id, a);
  return a;
}
const noticed = key => notices.some(content => content.includes(key));

await check("a buff the actor refused yields no summary for a card", async () => {
  assert.equal(await effects.applyBuff(actor(), "tarukaja", { aoeRoll: "each" }), null);
  assert.deepEqual(warned, ["SMT.Write.Refused"]);
});
await check("a Provoke the actor refused yields no summary", async () => {
  assert.equal(await effects.applyProvoke(actor(), { aoeRoll: "each" }), null);
  assert.deepEqual(warned, ["SMT.Write.Refused"]);
});
await check("a dispel the actor refused counts nothing removed", async () => {
  const a = actor(); a.effects.push(effect({ buff: { effect: "tarukaja", group: "kaja", stacks: 1 } }));
  assert.equal(await effects.clearBuffGroup(a, "kaja"), 0);
  assert.deepEqual(warned, ["SMT.Write.Refused"]);
});
await check("a Concentrate the actor refused grants no bonus", async () => {
  assert.equal(await effects.applyConcentrate(actor(), "Agi"), null);
  assert.deepEqual(warned, ["SMT.Write.Refused"]);
});
await check("a Concentrate whose removal was refused is not counted spent", async () => {
  const a = actor(); a.effects.push(effect({ concentrate: { action: "Agi" } }, { changes: [{ value: "20" }] }));
  assert.equal(await effects.consumeConcentrate(a, "Agi"), 0);
  assert.deepEqual(warned, ["SMT.Write.Refused"]);
});
await check("a setup bonus an ailment could not remove is reported", async () => {
  const a = actor(); a.effects.push(effect({ concentrate: { action: "Agi" } }, { changes: [{ value: "20" }] }));
  await effects.dropConcentrateOnAilment(a);
  assert.deepEqual(warned, ["SMT.Write.Refused"]);
});
await check("an Aid the target refused posts no Applied notice", async () => {
  const aider = actor("aider"), target = actor("target");
  aider.rollPercentile = async () => ({ isSuccess: true });
  assert.equal(await effects.applyAid(aider, target, "Agi"), null);
  assert.equal(noticed("SMT.Aid.Applied"), false);
  assert.deepEqual(warned, ["SMT.Write.Refused"]);
});
await check("an Aid whose removal was refused is not counted spent", async () => {
  const a = actor(); a.effects.push(effect({ aid: { action: "Agi" } }, { changes: [{ value: "20" }] }));
  assert.equal(await effects.consumeAid(a, "Agi"), 0);
  assert.deepEqual(warned, ["SMT.Write.Refused"]);
});
await check("a combat-end recovery the actor refused posts no recovery notice", async () => {
  const a = actor(); a.effects.push(effect({ combatTemporary: true }));
  assert.equal(await effects.applyCombatEndRecovery(a), null);
  assert.equal(noticed("SMT.Passive.CombatEndRecovery"), false);
  assert.deepEqual(warned, ["SMT.Write.Refused", "SMT.Write.Refused"]);
});
await check("a Poison loss the actor refused posts no drain notice", async () => {
  const a = actor(); a.system.ailment = "poison";
  assert.equal(await effects.applyPoisonDrain(a), null);
  assert.equal(noticed("SMT.Poison.Drain"), false);
  assert.deepEqual(warned, ["SMT.Write.Refused"]);
});
await check("a free recovery the actor refused posts no Recovered notice", async () => {
  const a = actor(); a.system.ailment = "freeze"; a.system.ailmentSaveFailed = true;
  await effects.processAilmentTurnStart(a);
  assert.equal(noticed("SMT.Ailment.Recovered"), false);
  assert.deepEqual(warned, ["SMT.Write.Refused"]);
});
await check("Sleep regeneration the actor refused posts no Regen notice", async () => {
  const a = actor(); a.system.ailment = "sleep";
  await effects.processAilmentTurnStart(a);
  assert.equal(noticed("SMT.Sleep.Regen"), false);
  assert.deepEqual(warned, ["SMT.Write.Refused"]);
});
await check("a Panic loss the actor refused is reported", async () => {
  const a = actor(); a.system.ailment = "panic"; rolls = [1, 1];
  assert.equal(await effects.resolvePanicAction(a), true);
  assert.ok(warned.includes("SMT.Write.Refused"));
});
await check("a save whose turn lock was refused rolls nothing and holds no lock", async () => {
  const a = actor(); a.system.ailment = "sleep";
  game.combat = { id: "c", started: true, round: 1, turn: 0, combatant: { actor: a } };
  assert.equal(await effects.attemptAilmentSave(a), null);
  assert.equal(effects.saveLockKeys().length, 0);
  assert.deepEqual(warned, ["SMT.Write.Refused"]);
});
await check("a save result the actor refused posts no save card", async () => {
  const a = actor(); a.system.ailment = "sleep"; rolls = [1];
  assert.equal(await effects.attemptAilmentSave(a, { turnKey: undefined }), null);
  assert.equal(rendered.includes("systems/smt-rpg/templates/chat/ailment-save.hbs"), false);
  assert.deepEqual(warned, ["SMT.Write.Refused"]);
});
await check("a Defend the actor refused grants nothing", async () => {
  assert.equal(await effects.applyDefend(actor()), null);
  assert.deepEqual(warned, ["SMT.Write.Refused"]);
});
await check("a Defend whose removal was refused is reported", async () => {
  const a = actor(); a.effects.push(effect({ defend: true }));
  await effects.clearDefend(a);
  assert.deepEqual(warned, ["SMT.Write.Refused"]);
});
await check("a Defenseless mark the actor refused is not reported placed", async () => {
  assert.equal(await effects.applyDefenseless(actor()), null);
  assert.deepEqual(warned, ["SMT.Write.Refused"]);
});
await check("a Defenseless mark whose removal was refused is reported", async () => {
  const a = actor(); a.effects.push(effect({ defenseless: true }));
  await effects.clearDefenseless(a);
  assert.deepEqual(warned, ["SMT.Write.Refused"]);
});
await check("a combat-end cure the actor refused is not counted", async () => {
  const a = actor(); a.system.ailment = "sleep";
  assert.equal(await effects.clearCombatEndAilments(a), false);
  assert.deepEqual(warned, ["SMT.Write.Refused"]);
});
await check("a barrier the actor refused is not reported raised", async () => {
  assert.equal(await effects.applyBarrier(actor(), "tetraja"), null);
  assert.deepEqual(warned, ["SMT.Write.Refused"]);
});
await check("a barrier charge the effect refused to spend is not announced spent", async () => {
  const a = actor(); a.effects.push(effect({ barrier: { kind: "tetraja", charges: 2 } }));
  assert.equal(await effects.consumeBarrierCharge(a, { baseRating: "normal", effectiveRating: "null" }), null);
  assert.equal(noticed("SMT.Barrier.Spent"), false);
  assert.deepEqual(warned, ["SMT.Write.Refused"]);
});
await check("barriers whose removal was refused count none removed", async () => {
  const a = actor(); a.effects.push(effect({ barrier: { kind: "tetraja", charges: 1 } }));
  assert.equal(await effects.clearBarriers(a), 0);
  assert.deepEqual(warned, ["SMT.Write.Refused"]);
});

console.log(`refused-effect-writes: ${passed} passed, ${failed} failed`);
process.exitCode = failed ? 1 : 0;

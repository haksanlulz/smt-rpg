// Sleep restores (regenStat + level) HP and MP at the start of each turn (p.66). Each
// pool gains what it has room for and the notice names what each pool gained. A turn
// that restores nothing writes nothing and says only that the actor sleeps.
// `node test/sleep-regen.test.mjs` (exit 0 pass, 1 fail).
import assert from "node:assert/strict";
import { SMT } from "../module/config.mjs";

Math.clamp ??= (n, a, b) => Math.min(b, Math.max(a, n));
const notices = [], warned = [];
globalThis.CONFIG = { SMT, sounds: {} };
globalThis.Actor = class {};
globalThis.game = { combat: null, messages: [], actors: new Map(), user: { id: "gm", isGM: true, targets: new Set() },
  users: Object.assign([], { activeGM: null }), settings: { get: () => undefined },
  i18n: { localize: s => s, format: (key, data) => `${key}${JSON.stringify(data ?? {})}` } };
globalThis.ui = { notifications: { warn: key => warned.push(key), info() {} } };
globalThis.foundry = { utils: { deepClone: structuredClone, escapeHTML: String, randomID: () => "rid" },
  applications: { handlebars: { renderTemplate: async () => "" } } };
globalThis.ChatMessage = { getSpeaker: () => ({}), create: async data => { notices.push(String(data.content ?? "")); return { id: "m", ...data }; } };
globalThis.fromUuidSync = () => null;
globalThis.Roll = class { async evaluate() { this.total = 99; this.dice = [{ results: [{ result: 99 }] }]; return this; } };

const { regenerate } = await import("../module/helpers/resources.mjs");
const effects = await import("../module/helpers/effects.mjs");

let passed = 0, failed = 0;
async function check(name, fn) {
  notices.length = 0; warned.length = 0;
  try { await fn(); passed++; } catch (e) { failed++; console.error(`FAIL ${name}\n   `, e.message); }
}

// ------------------------------------------------------------------ the arithmetic
await check("regenerate: each rule", () => {
  assert.equal(regenerate(50, 100, 20), 70, "normal");
  assert.equal(regenerate(95, 100, 20), 100, "stops at max");
  assert.equal(regenerate(120, 100, 20), 120, "excess kept");
  assert.equal(regenerate(100, 100, 20), 100, "at max");
  assert.equal(regenerate(65, 100, 0), 65, "zero amount");
  assert.equal(regenerate(65, 100, -20), 65, "negative amount");
  assert.equal(regenerate(0, 50, 20), 20, "empty pool refills");
});

// ------------------------------------------------------------------ on an actor
// vitalityTotal 5 + level 5 = 10 a turn. Writes land, as they do on the GM's client.
function sleeper({ hp = 50, hpMax = 100, mp = 10, mpMax = 30, vit = 5, level = 5 } = {}) {
  const a = { id: "s", uuid: "Actor.s", name: "Pixie", type: "npc", items: [], effects: [], getActiveTokens: () => [],
    canUserModify: () => true, canAct: () => true, writes: [],
    system: { hp: { value: hp, max: hpMax }, mp: { value: mp, max: mpMax }, fatePoints: { value: 0 }, ailment: "sleep",
      ailmentSaveFailed: false, deathAilment: false, curseAilment: false, level, vitalityTotal: vit, saveTN: 0, actionLedger: {} },
    async update(changes) {
      a.writes.push(changes);
      for (const [k, v] of Object.entries(changes)) { const p = k.split("."); let o = a; for (const s of p.slice(0, -1)) o = o[s]; o[p.at(-1)] = v; }
      return a;
    } };
  game.actors.set(a.id, a);
  return a;
}
const regen = () => notices.filter(n => n.includes("SMT.Sleep.Regen"));
const asleep = () => notices.filter(n => n.includes("SMT.Sleep.NoRegen"));
const said = text => JSON.parse(text.slice(text.indexOf("{")).replace(/<[^>]*>/g, ""));

await check("both pools gain the full amount", async () => {
  const a = sleeper();
  await effects.applySleepRegen(a);
  assert.deepEqual([a.system.hp.value, a.system.mp.value], [60, 20]);
  assert.equal(regen().length, 1);
  assert.deepEqual([said(regen()[0]).healed, said(regen()[0]).recovered], [10, 10]);
  assert.equal(asleep().length, 0);
});
await check("a pool near max gains only its room", async () => {
  const a = sleeper({ hp: 95 });
  await effects.applySleepRegen(a);
  assert.deepEqual([a.system.hp.value, a.system.mp.value], [100, 20]);
  assert.deepEqual([said(regen()[0]).healed, said(regen()[0]).recovered], [5, 10]);
});
await check("full HP, low MP: only MP is written", async () => {
  const a = sleeper({ hp: 100 });
  await effects.applySleepRegen(a);
  assert.deepEqual(a.writes, [{ "system.mp.value": 20 }]);
  assert.deepEqual([said(regen()[0]).healed, said(regen()[0]).recovered], [0, 10]);
});
await check("full MP, low HP: only HP is written", async () => {
  const a = sleeper({ mp: 30 });
  await effects.applySleepRegen(a);
  assert.deepEqual(a.writes, [{ "system.hp.value": 60 }]);
  assert.deepEqual([said(regen()[0]).healed, said(regen()[0]).recovered], [10, 0]);
});
await check("both pools full: nothing written, the card says the actor sleeps", async () => {
  const a = sleeper({ hp: 100, mp: 30 });
  await effects.applySleepRegen(a);
  assert.deepEqual(a.writes, []);
  assert.equal(regen().length, 0);
  assert.equal(asleep().length, 1);
  assert.deepEqual(said(asleep()[0]), { name: "Pixie" });
});
await check("an empty MP pool refills", async () => {
  const a = sleeper({ mp: 0 });
  await effects.applySleepRegen(a);
  assert.equal(a.system.mp.value, 10);
});
await check("a zero or negative amount writes nothing", async () => {
  for (const vit of [-1, -9]) {
    const a = sleeper({ vit, level: 1 });
    await effects.applySleepRegen(a);
    assert.deepEqual(a.writes, [], `vitality ${vit}`);
  }
  assert.equal(regen().length, 0);
  assert.equal(asleep().length, 2);
});
await check("a refused write posts no notice", async () => {
  const a = sleeper();
  a.update = async changes => { a.writes.push(changes); return a; };
  await effects.applySleepRegen(a);
  assert.equal(notices.length, 0);
  assert.deepEqual(warned, ["SMT.Write.Refused"]);
});
await check("a full sleeper still loses the turn", async () => {
  const a = sleeper({ hp: 100, mp: 30 });
  await effects.processAilmentTurnStart(a);
  assert.equal(regen().length, 0);
  assert.equal(asleep().length, 1);
  assert.equal(notices.filter(n => n.includes("SMT.Ailment.CannotAct")).length, 1);
});
await check("the turn start regenerates once and still forfeits the turn", async () => {
  const a = sleeper();
  await effects.processAilmentTurnStart(a);
  assert.equal(regen().length, 1);
  assert.equal(notices.filter(n => n.includes("SMT.Ailment.CannotAct")).length, 1);
});

console.log(`sleep-regen: ${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);

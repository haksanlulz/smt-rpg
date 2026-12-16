// Switching a Fiend's active Magatama to one with a lower HP or MP maximum lowers the
// stored current HP and MP to it, so switching back to the higher maximum does not
// raise them (RULINGS: a higher maximum does not raise current HP or MP). One client
// writes: the active GM, or with none the lowest-id active owner.
// `node test/magatama-switch-resources.test.mjs` (exit 0 pass, 1 fail).

import assert from "node:assert/strict";
import { SMT } from "../module/config.mjs";
Math.clamp ??= (n, a, b) => Math.min(b, Math.max(a, n));
globalThis.CONFIG = { SMT, sounds: {} };
globalThis.CONST = { ACTIVE_EFFECT_MODES: { ADD: 2 } };
globalThis.Actor = class { _onUpdate() {} async _preUpdate() { return undefined; } };
globalThis.Item = class {};
globalThis.Hooks = { on() {}, once() {}, callAll() {} };
const warnings = [];
globalThis.game = { user: { id: "gm", isGM: true }, users: { activeGM: { id: "gm", isSelf: true } }, messages: [], combat: null,
  settings: { get: () => undefined }, i18n: { localize: s => s, format: s => s } };
globalThis.ui = { notifications: { warn: m => warnings.push(m), info() {}, error() {} } };
globalThis.foundry = {
  utils: { escapeHTML: s => String(s), deepClone: structuredClone, getProperty: (o, p) => p.split(".").reduce((v, k) => v?.[k], o) },
  data: { fields: new Proxy({}, { get: () => class {} }) },
  abstract: { TypeDataModel: class {} }
};
const { default: SMTActor } = await import("../module/documents/actor.mjs");
// The switch handler loads socket.mjs on demand; loading it here first means the
// handler's import resolves from the module cache before settle()'s timer fires.
await import("../module/helpers/socket.mjs");

let passed = 0, failed = 0;
async function check(name, fn) {
  try { await fn(); passed++; } catch (e) { failed++; console.error("FAIL", name, "\n ", e.message); }
}
const settle = () => new Promise(resolve => setTimeout(resolve, 0));

// Maxima by Magatama, standing in for the derived data each one gives.
const maxima = { big: { hp: 60, mp: 40 }, small: { hp: 30, mp: 20 } };
function fiend({ active = "big", hp = 60, mp = 40, type = "fiend" } = {}) {
  const a = Object.assign(new SMTActor(), { id: "f1", uuid: "Actor.f1", name: "Fiend", type, items: [], effects: [], writes: [],
    _source: { system: { activeMagatama: active, hp: { value: hp }, mp: { value: mp } } },
    getFlag: () => undefined, testUserPermission: () => true,
    async update(changes) {
      this.writes.push(changes);
      for (const [path, value] of Object.entries(changes)) {
        const [, res] = path.split(".");
        this._source.system[res].value = value;
      }
      this.prepare();
    },
    prepare() {
      const s = this._source.system, max = maxima[s.activeMagatama];
      this.system = { activeMagatama: s.activeMagatama,
        hp: { value: Math.min(s.hp.value, max.hp), max: max.hp }, mp: { value: Math.min(s.mp.value, max.mp), max: max.mp } };
    }
  });
  a.prepare();
  return a;
}
// What Foundry does for an update: change the source, re-derive, then call _onUpdate.
async function switchTo(actor, id, userId = "gm") {
  actor._source.system.activeMagatama = id;
  actor.prepare();
  actor._onUpdate({ system: { activeMagatama: id } }, {}, userId);
  await settle();
}

await check("switching to a smaller Magatama writes HP and MP down to its maximum", async () => {
  const a = fiend();
  await switchTo(a, "small");
  assert.deepEqual(a.writes, [{ "system.hp.value": 30, "system.mp.value": 20 }]);
  assert.deepEqual([a._source.system.hp.value, a._source.system.mp.value], [30, 20]);
});

await check("switching back to the larger Magatama does not raise HP or MP", async () => {
  const a = fiend();
  await switchTo(a, "small");
  await switchTo(a, "big");
  assert.deepEqual([a.system.hp.value, a.system.mp.value], [30, 20]);
  assert.equal(a.writes.length, 1);
});

await check("values already under the new maximum are left alone", async () => {
  const a = fiend({ hp: 25, mp: 40 });
  await switchTo(a, "small");
  assert.deepEqual(a.writes, [{ "system.mp.value": 20 }]);
});

await check("an update that does not change the active Magatama writes nothing", async () => {
  const a = fiend();
  a._source.system.activeMagatama = "small"; a.prepare();
  a._onUpdate({ system: { level: 5 } }, {}, "gm");
  await settle();
  assert.deepEqual(a.writes, []);
});

await check("only the responsible client writes", async () => {
  const a = fiend();
  game.users.activeGM = { id: "gm", isSelf: false };
  try { await switchTo(a, "small", "player"); }
  finally { game.users.activeGM = { id: "gm", isSelf: true }; }
  assert.deepEqual(a.writes, []);
});

await check("a refused write warns", async () => {
  const a = fiend();
  a.update = async function (changes) { this.writes.push(changes); };
  warnings.length = 0;
  await switchTo(a, "small");
  assert.equal(a.writes.length, 1);
  assert.deepEqual(warnings, ["SMT.Write.Refused"]);
});

console.log(`magatama-switch-resources: ${passed} passed, ${failed} failed`);
process.exitCode = failed ? 1 : 0;

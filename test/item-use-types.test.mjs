// Item#use is the skill path. A consumable used through it (a macro, the console) goes
// to useConsumable, and gear or a Magatama does nothing, rather than opening a skill's
// Multi-Action dialog with no TN.
import assert from "node:assert/strict";
import { SMT } from "../module/config.mjs";

globalThis.CONFIG = { SMT, sounds: {} };
globalThis.CONST = { ACTIVE_EFFECT_MODES: { ADD: 2 }, GRID_TYPES: { SQUARE: 1 } };
globalThis.Actor = class {};
globalThis.Item = class {};
globalThis.Hooks = { on() {}, once() {}, callAll() {} };
const shown = [];
globalThis.ui = { notifications: { warn: m => shown.push(m), info() {} } };
globalThis.game = { user: { id: "gm", isGM: true, targets: new Set() }, combat: null, messages: [],
  i18n: { localize: s => s, format: s => s }, settings: { get: () => undefined } };
globalThis.foundry = { utils: { deepClone: structuredClone, escapeHTML: String },
  applications: { api: { DialogV2: { prompt: async () => { throw new Error("a dialog opened"); }, wait: async () => { throw new Error("a dialog opened"); } } } },
  data: { fields: new Proxy({}, { get: () => class {} }) }, abstract: { TypeDataModel: class {} } };
globalThis.ChatMessage = { getSpeaker: () => ({}), create: async () => ({}) };

const { default: SMTItem } = await import("../module/documents/item.mjs");

let passed = 0, failed = 0;
async function check(name, fn) {
  shown.length = 0;
  try { await fn(); passed++; } catch (e) { failed++; console.error(`FAIL ${name}\n   `, e.message); }
}
const owner = () => ({ id: "hero", name: "hero", spent: 0, async spendAction() { this.spent++; return true; },
  releaseAction: async () => {}, getActiveTokens: () => [] });
const item = (type, parent) => Object.assign(new SMTItem(), { id: type, name: type, type, parent, system: {} });

await check("a consumable used through use() goes to useConsumable", async () => {
  const actor = owner(), potion = item("consumable", actor);
  let called = null;
  potion.useConsumable = async options => { called = options; return "used"; };
  assert.equal(await potion.use({ targetTokens: ["t"] }), "used");
  assert.deepEqual(called, { targets: ["t"] });
  assert.equal(actor.spent, 0);
});
for (const type of ["gear", "magatama"]) {
  await check(`${type} used through use() does nothing`, async () => {
    const actor = owner();
    assert.equal(await item(type, actor).use(), undefined);
    assert.equal(actor.spent, 0);
  });
}

console.log(`item-use-types: ${passed} passed, ${failed} failed`);
if (failed) process.exit(1);

// A one-off TN modifier on an ordinary sheet check (p.57: "TN = (Relevant Stat x 5) +
// Level + Modifiers"; "+20%" means "give +20 to the TN"). Shift-clicking a sheet TN asks
// for it; the roll is judged against the modified TN and the card shows the modifier.
// `node test/check-modifier.test.mjs` (exit 0 pass, 1 fail).

import assert from "node:assert/strict";
import { SMT } from "../module/config.mjs";
Math.clamp ??= (n, a, b) => Math.min(b, Math.max(a, n));
const rolls = [], rendered = [], prompts = [];
globalThis.CONFIG = { SMT, sounds: {} };
globalThis.CONST = { ACTIVE_EFFECT_MODES: { ADD: 2 } };
globalThis.Actor = class { async _preUpdate() { return undefined; } };
globalThis.Item = class {};
globalThis.Hooks = { on() {}, once() {}, callAll() {} };
globalThis.game = { user: { id: "gm", isGM: true }, messages: [], combat: null,
  settings: { get: (_s, k) => k === "partyState" ? { memberIds: [] } : undefined },
  i18n: { localize: s => s, format: s => s } };
globalThis.ui = { notifications: { warn() {}, info() {} } };
globalThis.foundry = {
  utils: { escapeHTML: s => String(s), deepClone: structuredClone },
  applications: { handlebars: { renderTemplate: async (path, data) => { rendered.push({ path, data }); return ""; } },
    api: { DialogV2: { wait: async () => "accept", prompt: async () => prompts.shift() } } },
  data: { fields: new Proxy({}, { get: () => class {} }) },
  abstract: { TypeDataModel: class {} }
};
globalThis.ChatMessage = { getSpeaker: () => ({}), create: async data => ({ ...data, id: "msg" }) };
globalThis.Roll = class { constructor(f) { this.formula = f; } async evaluate() { this.total = rolls.shift() ?? 50; return this; } };

const { situationalTn } = await import("../module/helpers/checks.mjs");
const { default: SMTActor } = await import("../module/documents/actor.mjs");

let passed = 0, failed = 0;
async function check(name, fn) {
  try { await fn(); passed++; } catch (e) { failed++; console.error("FAIL", name, "\n ", e.message); }
}
function actor() {
  return Object.assign(new SMTActor(), { id: "pc", name: "PC", type: "fiend", items: [], effects: [],
    system: { fatePoints: { value: 0 }, curseAilment: false }, getFlag: () => undefined,
    async update() {} });
}

await check("situationalTn sweep: a whole-number modifier adds to the TN and is labelled with its sign", () => {
  for (let tn = 0; tn <= 150; tn += 13) for (let mod = -60; mod <= 60; mod += 5) {
    const got = situationalTn(tn, mod);
    assert.equal(got.tn, tn + mod);
    assert.equal(got.modifier, mod);
    assert.equal(got.label, mod > 0 ? `+${mod}` : mod < 0 ? String(mod) : "");
    assert.deepEqual(situationalTn(tn, String(mod)), got, "a typed value counts the same");
  }
});
await check("situationalTn: anything that is not a whole number is no modifier", () => {
  for (const bad of ["", "  ", "abc", "1.5", 1.5, NaN, Infinity, -Infinity, true, false, null, undefined, {}, []]) {
    assert.deepEqual(situationalTn(40, bad), { tn: 40, modifier: 0, label: "" }, String(bad));
  }
});
await check("rollPercentile judges the roll against the modified TN and shows the modifier", async () => {
  const pc = actor();
  rendered.length = 0; rolls.push(45);
  const result = await pc.rollPercentile(33, "Luck", { checkType: "other", modifier: 20 });
  assert.equal(result.isSuccess, true, "45 succeeds against 33 + 20");
  const card = rendered.find(r => r.path.endsWith("percentile-roll.hbs")).data;
  assert.equal(card.tn, 53);
  assert.equal(card.modifierLabel, "+20");
  rendered.length = 0; rolls.push(28);
  const lowered = await pc.rollPercentile(33, "Luck", { modifier: "-10" });
  assert.equal(lowered.isSuccess, false, "28 fails against 33 - 10");
  assert.equal(rendered.at(-1).data.tn, 23);
  assert.equal(rendered.at(-1).data.modifierLabel, "-10");
});
await check("no modifier leaves the check and its card as before", async () => {
  const pc = actor();
  rendered.length = 0; rolls.push(45);
  const result = await pc.rollPercentile(33, "Luck");
  assert.equal(result.isSuccess, false);
  assert.equal(rendered.at(-1).data.tn, 33);
  assert.equal(rendered.at(-1).data.modifierLabel, "");
});
await check("sheet: shift-click asks for the modifier; a plain click and a cancel do not", async () => {
  foundry.applications.api.HandlebarsApplicationMixin = Base => Base;
  foundry.applications.sheets = { ActorSheetV2: class {} };
  const { default: SMTBaseActorSheet } = await import("../module/sheets/base-actor-sheet.mjs");
  const calls = [];
  const sheet = { document: { rollPercentile: async (tn, label, options) => calls.push({ tn, label, ...options }) } };
  const rollCheck = SMTBaseActorSheet.DEFAULT_OPTIONS.actions.rollCheck;
  const target = { dataset: { tn: "33", label: "Luck" } };
  prompts.push("20");
  await rollCheck.call(sheet, { shiftKey: true }, target);
  await rollCheck.call(sheet, { shiftKey: false }, target);
  prompts.push(null);
  await rollCheck.call(sheet, { shiftKey: true }, target);
  assert.deepEqual(calls, [
    { tn: 33, label: "Luck", checkType: "other", modifier: "20" },
    { tn: 33, label: "Luck", checkType: "other", modifier: 0 }
  ]);
});

console.log(`check-modifier: ${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);

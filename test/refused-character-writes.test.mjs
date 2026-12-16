// Refused writes in skills, consumables and character building. Foundry refuses a write
// a hook vetoes by resolving without changing anything; a grant or charge that did not
// land must not be reported as done. `node test/refused-character-writes.test.mjs`
// (exit 0 pass, 1 fail).
import assert from "node:assert/strict";
import { SMT } from "../module/config.mjs";
globalThis.CONFIG = { SMT, sounds: {} };
Math.clamp = (n, a, b) => Math.min(b, Math.max(a, n));
globalThis.Actor = class {};
globalThis.Item = class {};
const warned = [], posted = [], rendered = [];
globalThis.game = { combat: null, messages: [], actors: new Map(), user: { isGM: true, targets: new Set() }, users: { activeGM: { isSelf: true } },
  settings: { get: () => undefined }, i18n: { localize: s => s, format: (s, d) => d ? `${s}${JSON.stringify(d)}` : s } };
globalThis.ui = { notifications: { warn: m => warned.push(m), info() {}, error() {} } };
globalThis.foundry = { utils: { deepClone: structuredClone, escapeHTML: String, isEmpty: o => !Object.keys(o).length, randomID: () => `id${Math.random().toString(36).slice(2, 10)}` },
  applications: { handlebars: { renderTemplate: async (_path, data) => { rendered.push(data); return ""; } } } };
globalThis.ChatMessage = { getSpeaker: () => ({}), create: async data => { posted.push(String(data.content ?? "")); return { ...data, setFlag: async () => {} }; } };
globalThis.fromUuidSync = () => null;
globalThis._del = Object.freeze({});
const { default: SMTActor } = await import("../module/documents/actor.mjs");
const { default: SMTItem } = await import("../module/documents/item.mjs");
let passed = 0, failed = 0;
async function check(name, fn) {
  warned.length = 0; posted.length = 0; rendered.length = 0;
  try { await fn(); passed++; } catch (error) { failed++; console.error(`FAIL ${name}\n  ${error.message}`); }
}
const write = (doc, changes) => {
  for (const [path, value] of Object.entries(changes)) {
    let o = doc; const keys = path.split(".");
    for (const k of keys.slice(0, -1)) o = o[k] ??= {};
    if (value === globalThis._del) delete o[keys.at(-1)]; else o[keys.at(-1)] = value;
  }
};
// `refuse(changes)` true: the write resolves and changes nothing.
function actor(id = "hero", refuse = () => false) {
  const a = Object.assign(new SMTActor(), { id, uuid: `Actor.${id}`, name: id, items: [], effects: [], flags: {}, getActiveTokens: () => [],
    system: { hp: { value: 100, max: 100 }, mp: { value: 20, max: 30 }, fatePoints: { value: 3, max: 3 }, ailment: "none", deathAilment: false,
      curseAilment: false, ailmentSaveFailed: false, strength: 5, actionLedger: {}, useLedger: {}, affinities: {}, categoryAffinities: {} } });
  a.refuse = refuse;
  a.update = async changes => { if (!a.refuse(changes)) write(a, changes); return a; };
  game.actors.set(a.id, a); return a;
}
const refuseAll = () => true;

await check("a refused healing-skill write posts no healed line and warns", async () => {
  const healer = actor("healer"), patient = actor("patient", refuseAll); patient.system.hp.value = 10;
  healer.rollPower = async () => ({ total: 20 });
  const skill = Object.assign(new SMTItem(), { name: "Synthetic recovery", system: { targets: "1", power: 10, curesAilment: "none", cost: { resource: "mp", value: 3 } } });
  await skill._heal(healer, [{ actor: patient }]);
  assert.equal(patient.system.hp.value, 10);
  assert.ok(!posted.some(c => c.includes("SMT.Heal.Line")), "no healed line for a refused heal");
  assert.ok(warned.includes("SMT.Write.Refused"), "the caster is told");
});

await check("a refused Recarmdra self-KO is not reported as paid", async () => {
  const healer = actor("healer", changes => "system.deathAilment" in changes), patient = actor("patient");
  patient.system.hp.value = 0; patient.system.deathAilment = true;
  healer.rollPower = async () => ({ total: 20 });
  const skill = Object.assign(new SMTItem(), { name: "Synthetic recarmdra", system: { targets: "1", power: 0, curesAilment: "none", revive: true, reviveFull: true, selfKO: true, cost: { resource: "none", value: 0 } } });
  await skill._heal(healer, [{ actor: patient }]);
  assert.equal(healer.system.hp.value, 100);
  assert.ok(!posted.some(c => c.includes("SMT.Heal.SelfKO")), "no self-KO line for a refused one");
  assert.ok(warned.includes("SMT.Write.Refused"));
});

await check("a refused Focus write posts no Focus ready notice", async () => {
  const user = actor("user", refuseAll);
  const skill = Object.assign(new SMTItem(), { name: "Focus", system: { effectDescription: "" } });
  await skill._castFocus(user);
  assert.ok(!posted.some(c => c.includes("SMT.Focus.Ready")), "no ready notice");
  assert.ok(warned.includes("SMT.Write.Refused"));
});

// A consumable on the user: the item's own charge lands, the heal on the user is refused.
function consumableOn(user, system) {
  const item = Object.assign(new SMTItem(), { id: "c1", name: "Synthetic item", type: "consumable", parent: user,
    system: { quantity: 2, healHP: 0, healMP: 0, curesAilment: "none", specialEffect: "none", barrier: "none", buffEffect: "none", ...system } });
  item.update = async changes => { write(item, changes); return item; };
  user.items.push(item);
  return item;
}
for (const [label, system, prepare, line] of [
  ["heal", { healHP: 30 }, a => { a.system.hp.value = 10; }, "+"],
  ["revive", { revive: true }, a => { a.system.hp.value = 0; a.system.deathAilment = true; }, "SMT.Revived"],
  ["cure", { curesAilment: "poison" }, a => { a.system.ailment = "poison"; }, "SMT.AilmentCured"]
]) {
  await check(`a refused consumable ${label} posts no line for it and warns`, async () => {
    const user = actor("user"), patient = actor("patient", refuseAll);
    prepare(patient);
    const item = consumableOn(user, system);
    await item._executeConsumable({ targets: [{ actor: patient }], relayed: true });
    const results = rendered.at(-1)?.results ?? [];
    assert.ok(!results.some(r => String(r).includes(line)), `no ${label} line: ${JSON.stringify(results)}`);
    assert.ok(warned.includes("SMT.Write.Refused"), `warned: ${JSON.stringify(warned)}`);
  });
}
await check("a refused consumable stat increase warns", async () => {
  // A stat increase alone counts as no effect, so the item also heals.
  const user = actor("user", changes => "system.strength" in changes);
  user.system.hp.value = 10;
  const item = consumableOn(user, { statIncrease: "strength", statIncreaseAmount: 1, healHP: 5 });
  await item._executeConsumable({ targets: [], relayed: true });
  assert.equal(user.system.strength, 5);
  assert.ok(warned.includes("SMT.Write.Refused"), `warned: ${JSON.stringify(warned)}`);
});

await check("a refused refund of a repeat cost whose turn passed is logged, not dropped", async () => {
  let writes = 0;
  const user = actor("user", () => ++writes > 1);
  game.combat = { id: "c", started: true, round: 1, turn: 0, combatant: { actor: user }, combatants: [] };
  const skill = Object.assign(new SMTItem(), { name: "Synthetic spell", system: { cost: { resource: "mp", value: 3 }, useLimit: { period: "none" } } });
  user.spendSkillUse = async () => true;
  const prior = user.update;
  user.update = async changes => { const out = await prior(changes); if (writes === 1) game.combat.turn = 1; return out; };
  const errors = [], error = console.error;
  console.error = (...args) => errors.push(args[0]);
  try { assert.equal(await skill._payCostAgain(user, { turnKey: "c:1:0" }), false); }
  finally { console.error = error; game.combat = null; }
  assert.equal(user.system.mp.value, 17, "the refund was refused");
  assert.ok(errors.includes("smt-rpg | repeat cost refund failed"), `logged: ${JSON.stringify(errors)}`);
});

await check("a refused Makatora MP write warns the caster", async () => {
  const caster = actor("caster"), ally = actor("ally", refuseAll); ally.system.mp.value = 0;
  caster.spendAction = async () => true;
  caster.releaseAction = async () => {};
  caster.canAct = () => true;
  const skill = Object.assign(new SMTItem(), { id: "mk", name: "Makatora", type: "skill", parent: caster,
    system: { targets: "1", skillType: "support", cost: { resource: "none", value: 0 }, useLimit: { period: "none" } } });
  await skill.use({ targetTokens: [{ actor: ally }] });
  assert.equal(ally.system.mp.value, 0);
  assert.ok(warned.includes("SMT.Write.Refused"), `warned: ${JSON.stringify(warned)}`);
});

console.log(`refused-character-writes: ${passed} passed, ${failed} failed`);
process.exitCode = failed ? 1 : 0;

// Combat writes a hook refuses: Foundry resolves the write without changing anything.
// Cards, rows and actors here drop the refused write and the code must not go on as if
// it had landed: no success card, no counted result, Fate given back, the row left open.
import assert from "node:assert/strict";
import { SMT } from "../module/config.mjs";
globalThis.CONFIG = { SMT, sounds: {} }; Math.clamp = (x, a, b) => Math.max(a, Math.min(b, x));
const messages = new Map(); messages[Symbol.iterator] = function* () { yield* this.values(); };
const warned = [], infos = [], rendered = [];
globalThis.game = { messages, actors: new Map(), combat: null, user: { isGM: true, targets: new Set() }, i18n: { localize: x => x, format: x => x },
  settings: { get: () => "scene" } };
globalThis.ui = { notifications: { info: key => infos.push(key), warn: key => warned.push(key) } };
globalThis.foundry = { CONST: { TOKEN_DISPOSITIONS: { FRIENDLY: 1, HOSTILE: -1 } }, utils: { deepClone: structuredClone, escapeHTML: String },
  applications: { handlebars: { renderTemplate: async path => { rendered.push(path); return ""; } } } };
globalThis.canvas = { tokens: { placeables: [] } };
const tokens = new Map(); globalThis.fromUuidSync = id => tokens.get(id)?.document;
// Every card keeps its flags unless `refused` names the flag key.
let refused = new Set();
globalThis.ChatMessage = { getSpeaker: () => ({}), create: async data => {
  const msg = { id: String(messages.size + 1), flags: {}, ...data, getFlag: (_s, key) => msg.flags[key],
    setFlag: async (_s, key, value) => { if (!refused.has(key)) msg.flags[key] = value; },
    update: async d => { for (const [k, v] of Object.entries(d)) {
      if (k.startsWith("flags.smt-rpg.")) { const key = k.slice(14); if (!refused.has(key)) msg.flags[key] = v; } else if (!refused.has(k)) msg[k] = v;
    } } };
  messages.set(msg.id, msg); return msg;
} };
let rolls = [];
globalThis.Roll = class { constructor(formula) { this.formula = formula; } async evaluate() { this.total = rolls.shift() ?? 40; return this; } async toMessage(data) { return ChatMessage.create({ ...data, rolls: [this] }); } };
const combat = await import("../module/helpers/combat.mjs");
const sequence = await import("../module/helpers/combat-sequence.mjs");
const { WriteRefused } = await import("../module/helpers/write-check.mjs");
globalThis.Actor = class {};

let passed = 0, failed = 0;
async function check(name, fn) {
  messages.clear(); warned.length = 0; infos.length = 0; rendered.length = 0; refused = new Set(); rolls = [];
  try { await fn(); passed++; } catch (e) { failed++; console.error(`FAIL ${name}\n   `, e.message); }
}
// An actor whose writes land, except a path `refuse` names.
function actor(id, { refuse = () => false } = {}) {
  const a = { id, name: id, type: "npc", items: [], effects: [],
    system: { fatePoints: { value: 0 }, hp: { value: 100, max: 100 }, mp: { value: 20, max: 20 }, ailment: "none", deathAilment: false,
      curseAilment: false, affinities: { phys: "normal", ice: "normal" }, ailmentAffinities: {}, categoryAffinities: {}, dodgeTN: 0 },
    getActiveTokens: () => [tokens.get(id)], canAct: () => a.system.hp.value > 0, focusFor: () => ({ multiplier: 1 }),
    update: async d => { if (Object.keys(d).some(refuse)) return; for (const [k, v] of Object.entries(d)) { const path = k.split("."); let o = a; for (const p of path.slice(0, -1)) o = o[p] ??= {}; o[path.at(-1)] = v; } },
    rollPercentile: async () => { const result = rolls.shift() ?? 40; const { evaluatePercentile } = await import("../module/helpers/checks.mjs"); const r = evaluatePercentile(result, 60, {}); const m = await ChatMessage.create({}); return { ...r, result, messageId: m.id }; },
    rollPower: async (base, power) => ({ total: base + power + 5, isCritical: false }),
    applyDamage: async data => { a.system.hp.value -= data.rawPower; return { finalDamage: data.rawPower, hpDealt: data.rawPower }; } };
  a.items.get = itemId => a.items.find(i => i.id === itemId);
  const t = { actor: a, document: { uuid: id } }; t.document.actor = a; t.document.object = t; tokens.set(id, t); game.actors.set(id, a);
  return a;
}
const attackCard = async (data, row = {}) => {
  const m = await ChatMessage.create({});
  m.flags.attackData = { attackerTokenUuid: "atk", rawPower: 20, element: "phys", isPhysical: true, isCritical: false, skillName: "Strike",
    checkMessageId: null, targets: [{ targetTokenUuid: "tgt", resolved: false, ...row }], resolved: false, ...data };
  return m;
};

// ------------------------------------------------------------------ combat.mjs
await check("an attack card whose rows were refused throws instead of counting its targets", async () => {
  const atk = actor("atk"), tgt = actor("tgt"); refused.add("attackData");
  await assert.rejects(combat.postAttacksToTargets({ attacker: atk, targets: [tokens.get(tgt.id)], rawPower: 10, element: "phys",
    isPhysical: true, isCritical: false, skillName: "Strike" }), WriteRefused);
});

await check("a counter offer whose card was refused is not offered", async () => {
  const def = actor("def"), atk = actor("atk");
  def.items.push({ name: "Counter", type: "skill", system: { skillType: "passive" } });
  refused.add("counterData"); rolls = [1];
  assert.equal(await combat.offerCounter({ defender: def, attacker: atk, element: "phys", dodged: false, suppressed: false }), false);
  assert.deepEqual(warned, ["SMT.Write.Refused"]);
});

await check("a row whose resolution was refused stays open and throws", async () => {
  actor("atk"); const tgt = actor("tgt"); tgt.system.isBoss = true;
  const card = await attackCard({ riders: { bossImmune: true } });
  refused.add("attackData");
  await assert.rejects(combat.resolveAttack(card, 0, true), WriteRefused);
  assert.equal(card.getFlag("smt-rpg", "attackData").targets[0].resolved, false);
});

await check("a Stone shatter whose death was refused posts no shatter card", async () => {
  actor("atk"); const tgt = actor("tgt", { refuse: k => k === "system.deathAilment" }); tgt.system.ailment = "stone";
  const card = await attackCard({ noCounter: true });
  rolls = [1];
  await assert.rejects(combat.resolveAttack(card, 0, true), WriteRefused);
  assert.equal([...messages.values()].some(m => String(m.content ?? "").includes("SMT.Stone.Shatters")), false);
});

await check("a forced ailment the actor refused is not reported inflicted", async () => {
  const a = actor("victim", { refuse: () => true });
  assert.equal(await combat.inflictAilment(a, "sleep"), false);
  assert.deepEqual(warned, ["SMT.Write.Refused"]);
});

await check("a rolled ailment the target refused posts no result card", async () => {
  const atk = actor("atk"), tgt = actor("tgt", { refuse: () => true }); rolls = [1];
  assert.equal(await combat.resolveAilment({ target: tgt, attacker: atk, ailmentType: "sleep", baseRate: 50, element: "phys",
    isPhysical: true, isCritical: false, dodgeFumble: false, targetTokenUuid: "tgt" }), false);
  assert.equal(rendered.includes("systems/smt-rpg/templates/chat/ailment-result.hbs"), false);
  assert.deepEqual(warned, ["SMT.Write.Refused"]);
});

await check("a reroll whose new check state was refused gives its Fate back", async () => {
  const a = actor("hero"); a.system.isBoss = true; a.system.fatePoints.value = 3;
  const m = await ChatMessage.create({});
  m.flags.checkData = { actorTokenUuid: "hero", rollResult: 90, currentTN: 50, isSuccess: false, deferred: true, skillName: "Strike", sequence: {} };
  refused.add("checkData"); rolls = [10];
  await combat.resolveCheckReroll(m, m.flags.checkData);
  assert.equal(a.system.fatePoints.value, 3);
  assert.ok(warned.includes("SMT.Write.Refused"));
});

await check("a rerolled fumble whose Curse was refused is reported", async () => {
  const a = actor("hero", { refuse: k => k === "system.curseAilment" }); a.system.isBoss = true; a.system.fatePoints.value = 3;
  const m = await ChatMessage.create({});
  m.flags.checkData = { actorTokenUuid: "hero", rollResult: 90, currentTN: 50, isSuccess: false, deferred: false, skillName: "Strike", sequence: {} };
  rolls = [100];
  await combat.resolveCheckReroll(m, m.flags.checkData);
  assert.ok(warned.includes("SMT.Write.Refused"));
});

await check("a failed check whose attack card refused to close says so", async () => {
  const a = actor("hero"); a.system.isBoss = true; a.system.fatePoints.value = 3;
  const m = await ChatMessage.create({});
  m.flags.checkData = { actorTokenUuid: "hero", rollResult: 40, currentTN: 50, isSuccess: true, deferred: false, skillName: "Strike", sequence: {} };
  await attackCard({ checkMessageId: m.id, attackerTokenUuid: "hero" });
  refused.add("attackData");
  await combat.resolveCheckBoost(m, "lower");
  assert.ok(warned.includes("SMT.Write.Refused"));
});

await check("a halving offer whose close was refused is not reported committed", async () => {
  const m = await ChatMessage.create({}); m.flags.damageData = { targetTokenUuid: "x", currentDamage: 10, resolved: false };
  refused.add("damageData");
  await combat.resolveHalveDamage(m);
  assert.deepEqual(infos, []);
  assert.deepEqual(warned, ["SMT.Write.Refused"]);
});

// --------------------------------------------------------- combat-sequence.mjs
await check("a check card whose record was refused fires nothing and gives the rounds back", async () => {
  const a = actor("gunner"), b = actor("foe");
  const weapon = { id: "gun", system: { ammo: { value: 5 } }, update: async d => { weapon.system.ammo.value = d["system.ammo.value"]; } };
  a.items.push(weapon); refused.add("checkData");
  assert.equal(await sequence.startAttackSequence({ actor: a, label: "Shoot", tn: 60, targets: [tokens.get(b.id)], weaponId: "gun", ammoCost: 1 }), null);
  assert.equal(weapon.system.ammo.value, 5);
  assert.deepEqual(warned, ["SMT.Write.Refused"]);
});

await check("a fumbled commit whose Curse was refused posts no attack", async () => {
  const a = actor("fumbler", { refuse: k => k === "system.curseAilment" }), b = actor("foe");
  rolls = [100];
  const m = await sequence.startAttackSequence({ actor: a, label: "Strike", tn: 60, targets: [tokens.get(b.id)], basePower: 20, noCounter: true });
  await sequence.finalizeAttackCheck(m);
  assert.equal([...messages.values()].some(x => x.getFlag("smt-rpg", "attackData")), false);
  assert.ok(warned.includes("SMT.Write.Refused"));
});

await check("a fight-end close the card refused is not counted finished", async () => {
  const a = actor("hero");
  const fight = { _stats: { createdTime: 0 }, combatants: [{ actor: a, token: { uuid: "hero" } }] };
  const m = await ChatMessage.create({ timestamp: 1 });
  m.flags.checkData = { actorTokenUuid: "hero", deferred: true, resolved: true, finalizing: false, sequence: { turnKey: "", done: false } };
  refused.add("checkData");
  const consoleError = console.error; console.error = () => {};
  try { assert.deepEqual(await sequence.finishSequencesOfCombat(fight), []); } finally { console.error = consoleError; }
});

await check("a settled attack whose close was refused is not counted finished", async () => {
  const m = await ChatMessage.create({});
  m.flags.checkData = { actorTokenUuid: "hero", deferred: true, resolved: true, finalizing: false, sequence: { closeWhenSettled: true, done: false } };
  refused.add("checkData");
  const consoleError = console.error; console.error = () => {};
  try { assert.deepEqual(await sequence.finishSettledSequences(), []); } finally { console.error = consoleError; }
});

await check("a counter decline the card refused leaves the offer open and says so", async () => {
  actor("def");
  const m = await ChatMessage.create({}); m.flags.counterData = { defenderTokenUuid: "def", resolved: false };
  refused.add("counterData");
  await sequence.declineCounter(m);
  assert.equal(m.flags.counterData.resolved, false);
  assert.deepEqual(warned, ["SMT.Write.Refused"]);
});

console.log(`refused-combat-writes: ${passed} passed, ${failed} failed`);
process.exitCode = failed ? 1 : 0;

// A Fate Point raises OR lowers a TN by 20 (p.59 "Changing the TN of a roll they're
// making by 20%", p.298 "You may increase or decrease your TN by 20%"), on every path
// that changes a TN, including the relayed player decision. A boss spends Fate on its
// minions' rerolls and TNs (p.123 "If they have minions, they can use fate points on
// their minions").
// `node test/fate-direction-minions.test.mjs` (exit 0 pass, 1 fail).

import assert from "node:assert/strict";
import { SMT } from "../module/config.mjs";
globalThis.CONFIG = { SMT, sounds: {} };
Math.clamp ??= (x, a, b) => Math.max(a, Math.min(b, x));
const messages = new Map();
messages[Symbol.iterator] = function* () { yield* this.values(); };
let choices = [], prompts = [], rolls = [];
globalThis.game = { messages, actors: new Map(), combat: null, user: { isGM: true, targets: new Set() },
  users: Object.assign([], { activeGM: null, get(id) { return this.find(u => u.id === id); } }),
  settings: { get: (_s, k) => k === "partyState" ? { memberIds: [] } : "scene" },
  i18n: { localize: x => x, format: x => x } };
globalThis.ui = { notifications: { info() {}, warn() {} } };
globalThis.foundry = { CONST: { TOKEN_DISPOSITIONS: { FRIENDLY: 1, HOSTILE: -1 } },
  utils: { deepClone: structuredClone, escapeHTML: s => String(s) },
  applications: { handlebars: { renderTemplate: async () => "" },
    api: { DialogV2: { wait: async () => choices.shift() ?? "accept", prompt: async () => prompts.shift() } } } };
globalThis.canvas = { tokens: { placeables: [] } };
globalThis.fromUuidSync = () => null;
globalThis.ChatMessage = { getSpeaker: () => ({}), create: async data => {
  const msg = { id: "m" + (messages.size + 1), flags: {}, ...data,
    getFlag: (_s, key) => msg.flags[key], setFlag: async (_s, key, val) => { msg.flags[key] = structuredClone(val); } };
  messages.set(msg.id, msg); return msg;
} };
globalThis.Roll = class { constructor(formula) { this.formula = formula; }
  async evaluate() { this.total = rolls.length ? rolls.shift() : 50; return this; } };

const fate = await import("../module/helpers/fate.mjs");
const combat = await import("../module/helpers/combat.mjs");
const { prepareAttackPlan } = await import("../module/helpers/combat-sequence.mjs");
const socket = await import("../module/helpers/socket.mjs");

let passed = 0, failed = 0;
async function check(name, fn) {
  try { await fn(); passed++; } catch (e) { failed++; console.error("FAIL", name, "\n ", e.message); }
}
function actor(id, { type = "fiend", boss = false, fp = 3, dead = false } = {}) {
  const a = { id, uuid: "Actor." + id, name: id, type, items: [], effects: [], hasPlayerOwner: false,
    system: { isBoss: boss, fatePoints: { value: fp }, ailment: "none", deathAilment: dead, curseAilment: false },
    getFlag: () => undefined, getActiveTokens: () => [], canUserModify: () => true, testUserPermission: () => true,
    async update(d) { for (const [k, v] of Object.entries(d)) { const p = k.split("."); let o = a; for (const s of p.slice(0, -1)) o = o[s] ??= {}; o[p.at(-1)] = v; } } };
  game.actors.set(id, a);
  return a;
}
const combatant = (a, disposition) => ({ actor: a, token: { disposition } });
async function checkCard(owner, { tn, result }) {
  const msg = await ChatMessage.create({});
  await msg.setFlag("smt-rpg", "checkData", { actorTokenUuid: owner.id, rollResult: result, currentTN: tn, originalTN: tn,
    isSuccess: result <= tn, isCritical: false, skillName: "Check", deferred: true, resolved: false });
  return msg;
}

// ------------------------------------------------------------------ the shift itself
await check("p.298 sweep: raise adds 20, lower subtracts 20, anything else is refused", () => {
  for (let tn = -60; tn <= 260; tn += 7) {
    assert.equal(fate.fateShiftedTn(tn, "raise"), tn + 20);
    assert.equal(fate.fateShiftedTn(tn, "lower"), tn - 20);
    // Lowering and raising again restores the TN exactly, even below zero.
    assert.equal(fate.fateShiftedTn(fate.fateShiftedTn(tn, "lower"), "raise"), tn);
  }
  for (const bad of ["up", "boost", "constructor", "__proto__", "", undefined, null, 1, {}]) {
    assert.equal(fate.fateShiftedTn(40, bad), null, String(bad));
  }
});

// ------------------------------------------------------------------ immediate checks
await check("settleFateRoll: a Fate Point may lower the TN, and repeated changes stack", async () => {
  const pc = actor("pc-settle");
  choices = ["lower", "lower", "accept"];
  const { tn } = await fate.settleFateRoll(pc, { total: 50 }, { label: "Dodge", tn: 33 });
  assert.equal(tn, -7);
  assert.equal(pc.system.fatePoints.value, 1);
  choices = ["boost", "accept"];
  const raised = await fate.settleFateRoll(pc, { total: 50 }, { label: "Dodge", tn: 33 });
  assert.equal(raised.tn, 53);
  assert.equal(pc.system.fatePoints.value, 0);
});

// ------------------------------------------------------------------ chat-card checks
await check("resolveCheckBoost lowers the persisted TN and re-evaluates the same roll", async () => {
  const pc = actor("pc-card");
  const msg = await checkCard(pc, { tn: 53, result: 40 });
  await combat.resolveCheckBoost(msg, "lower");
  let data = msg.getFlag("smt-rpg", "checkData");
  assert.equal(data.currentTN, 33);
  assert.equal(data.rollResult, 40);
  assert.equal(data.isSuccess, false);
  assert.equal(data.resolved, false, "the card stays open for further Fate");
  assert.equal(pc.system.fatePoints.value, 2);
  await combat.resolveCheckBoost(msg, "lower");
  await combat.resolveCheckBoost(msg, "raise");
  data = msg.getFlag("smt-rpg", "checkData");
  assert.equal(data.currentTN, 33);
  assert.equal(pc.system.fatePoints.value, 0);
});
await check("resolveCheckBoost refuses an unknown direction without spending Fate", async () => {
  const pc = actor("pc-bad");
  const msg = await checkCard(pc, { tn: 53, result: 40 });
  for (const bad of ["up", "constructor", 7, null]) await combat.resolveCheckBoost(msg, bad);
  assert.equal(msg.getFlag("smt-rpg", "checkData").currentTN, 53);
  assert.equal(pc.system.fatePoints.value, 3);
});
await check("a lowered TN below zero keeps its sign for the next change", async () => {
  const pc = actor("pc-negative");
  const msg = await checkCard(pc, { tn: 10, result: 5 });
  await combat.resolveCheckBoost(msg, "lower");
  assert.equal(msg.getFlag("smt-rpg", "checkData").currentTN, -10);
  await combat.resolveCheckBoost(msg, "raise");
  assert.equal(msg.getFlag("smt-rpg", "checkData").currentTN, 10);
});

// ------------------------------------------------------------------ the relayed decision
await check("relay payload: boostCheck carries an enum direction and nothing numeric", async () => {
  assert.deepEqual(socket.RELAY_ACTIONS.boostCheck, { messageId: "string", direction: "string" });
  assert.equal(socket.validRelayPayload("boostCheck", { messageId: "m1", direction: "lower" }), true);
  assert.equal(socket.validRelayPayload("boostCheck", { messageId: "m1", direction: "raise" }), true);
  assert.equal(socket.validRelayPayload("boostCheck", { messageId: "m1" }), false, "direction is required");
  assert.equal(socket.validRelayPayload("boostCheck", { messageId: "m1", direction: -20 }), false);
  assert.equal(socket.validRelayPayload("boostCheck", { messageId: "m1", direction: "lower", tn: 20 }), false);
});
await check("relay dispatch: the GM side applies the relayed direction", async () => {
  const pc = actor("pc-relay");
  const msg = await checkCard(pc, { tn: 60, result: 50 });
  await socket.runRelayed("boostCheck", { messageId: msg.id, direction: "lower" });
  assert.equal(msg.getFlag("smt-rpg", "checkData").currentTN, 40);
  assert.equal(msg.getFlag("smt-rpg", "checkData").isSuccess, false);
  await socket.runRelayed("boostCheck", { messageId: msg.id, direction: "raise" });
  assert.equal(msg.getFlag("smt-rpg", "checkData").currentTN, 60);
  assert.equal(pc.system.fatePoints.value, 1);
});
await check("relay authorization: a player owning the roller may send either direction", async () => {
  const pc = actor("pc-auth");
  const msg = await checkCard(pc, { tn: 60, result: 50 });
  const player = { id: "p1", isGM: false };
  game.users.push(player);
  for (const direction of ["raise", "lower"]) {
    assert.equal(socket.authorizedRelay("boostCheck", { messageId: msg.id, direction }, "p1"), true);
  }
  pc.testUserPermission = () => false;
  assert.equal(socket.authorizedRelay("boostCheck", { messageId: msg.id, direction: "lower" }, "p1"), false);
});

// ------------------------------------------------------------------ pre-roll plan
await check("prepareAttackPlan: Fate may lower the TN before the roll", async () => {
  const pc = actor("pc-plan", { fp: 5 });
  prompts = [{ points: 2, direction: "lower", parts: 1 }];
  assert.deepEqual(await prepareAttackPlan(pc, 90, { label: "Strike" }), { tn: 50, parts: 1 });
  assert.equal(pc.system.fatePoints.value, 3);
  prompts = [{ points: 1, direction: "raise", parts: 2 }];
  assert.deepEqual(await prepareAttackPlan(pc, 90, { label: "Strike" }), { tn: 55, parts: 2 });
  assert.equal(pc.system.fatePoints.value, 2);
});

// ------------------------------------------------------------------ p.123 minions
await check("minionBossFor sweep: only a living non-PC boss on the minion's side pays", () => {
  const minion = actor("imp", { type: "npc", fp: 0 });
  const boss = actor("boss", { type: "npc", boss: true, fp: 4 });
  const richBoss = actor("rich", { type: "npc", boss: true, fp: 9 });
  const enemyBoss = actor("enemy", { type: "npc", boss: true, fp: 9 });
  const deadBoss = actor("dead", { type: "npc", boss: true, fp: 9, dead: true });
  const pc = actor("hero");
  for (const side of [-1, 0, 1]) {
    const other = side === 1 ? -1 : 1;
    assert.equal(fate.minionBossFor(minion, [combatant(minion, side), combatant(boss, side)]), boss);
    assert.equal(fate.minionBossFor(minion, [combatant(minion, side), combatant(boss, side), combatant(richBoss, side)]), richBoss);
    assert.equal(fate.minionBossFor(minion, [combatant(minion, side), combatant(enemyBoss, other)]), null);
    assert.equal(fate.minionBossFor(minion, [combatant(minion, side), combatant(deadBoss, side)]), null);
    assert.equal(fate.minionBossFor(minion, [combatant(boss, side)]), null, "not in the combat");
  }
  assert.equal(fate.minionBossFor(minion, []), null);
  assert.equal(fate.fatePayer(boss, [combatant(boss, -1)]), boss, "a boss pays for itself");
  assert.equal(fate.fatePayer(pc, []), pc, "a PC pays for itself");
  assert.equal(fate.fatePayer(minion, [combatant(minion, -1), combatant(boss, -1)]), boss);
});
await check("p.123: a minion's chat-card reroll and TN change spend the boss's Fate", async () => {
  const minion = actor("pixie", { type: "demon", fp: 0 });
  const boss = actor("forneus", { type: "npc", boss: true, fp: 3 });
  game.combat = { combatants: [combatant(minion, -1), combatant(boss, -1)] };
  try {
    const msg = await checkCard(minion, { tn: 40, result: 70 });
    rolls = [12];
    await combat.resolveCheckReroll(msg);
    let data = msg.getFlag("smt-rpg", "checkData");
    assert.equal(data.rollResult, 12);
    assert.equal(data.isSuccess, true);
    assert.equal(boss.system.fatePoints.value, 2);
    assert.equal(minion.system.fatePoints.value, 0);
    await combat.resolveCheckBoost(msg, "raise");
    data = msg.getFlag("smt-rpg", "checkData");
    assert.equal(data.currentTN, 60);
    assert.equal(boss.system.fatePoints.value, 1);
  } finally { game.combat = null; }
});
await check("p.123: a minion's immediate check offers the boss's Fate", async () => {
  const minion = actor("kodama", { type: "demon", fp: 0 });
  const boss = actor("boss2", { type: "npc", boss: true, fp: 2 });
  game.combat = { combatants: [combatant(minion, -1), combatant(boss, -1)] };
  try {
    choices = ["boost", "accept"];
    const { tn } = await fate.settleFateRoll(minion, { total: 50 }, { label: "Dodge", tn: 30 });
    assert.equal(tn, 50);
    assert.equal(boss.system.fatePoints.value, 1);
  } finally { game.combat = null; }
});
await check("a non-boss demon with no boss in the fight still cannot spend Fate", async () => {
  const minion = actor("lone", { type: "demon", fp: 5 });
  game.combat = { combatants: [combatant(minion, -1)] };
  try {
    const msg = await checkCard(minion, { tn: 40, result: 70 });
    await combat.resolveCheckReroll(msg);
    await combat.resolveCheckBoost(msg, "raise");
    assert.equal(msg.getFlag("smt-rpg", "checkData").rollResult, 70);
    assert.equal(msg.getFlag("smt-rpg", "checkData").currentTN, 40);
    assert.equal(minion.system.fatePoints.value, 5);
  } finally { game.combat = null; }
});

console.log(`fate-direction-minions: ${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);

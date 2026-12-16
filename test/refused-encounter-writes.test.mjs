// Encounter writes a hook refuses: Foundry resolves the write without changing anything.
// Movement, boss skills, free strikes, initiative, zones and the NPC list each meet a
// document that drops the write, and must neither report it done nor go on from it.
import assert from "node:assert/strict";
import { SMT } from "../module/config.mjs";

Math.clamp ??= (n, a, b) => Math.min(b, Math.max(a, n));
const warned = [], chat = [];
let party = [];
globalThis.CONFIG = { SMT, sounds: {} };
globalThis.CONST = { GRID_TYPES: { SQUARE: 1 } };
globalThis.Actor = class {};
globalThis.Combat = class {};
globalThis.game = { combat: null, messages: [], actors: new Map(), scenes: { active: null }, user: { id: "gm", isGM: true, targets: new Set() },
  users: Object.assign([], { activeGM: null }), i18n: { localize: s => s, format: s => s },
  settings: { get: (_s, key) => key === "tacticalGrid" ? true : key === "partyState" ? { memberIds: party } : undefined } };
globalThis.ui = { notifications: { warn: key => warned.push(key), info() {} } };
globalThis.foundry = { utils: { deepClone: structuredClone, escapeHTML: String, randomID: () => "rid", mergeObject: (a, b) => ({ ...a, ...b }),
  setProperty: (o, p, v) => { const k = p.split("."); let t = o; for (const s of k.slice(0, -1)) t = t[s] ??= {}; t[k.at(-1)] = v; } },
  applications: { api: {}, handlebars: { renderTemplate: async () => "" } } };
globalThis.ChatMessage = { getSpeaker: () => ({}), create: async data => { chat.push(data); return { id: "m", ...data }; } };
globalThis.fromUuidSync = () => null;
let rolls = [];
globalThis.Roll = class { constructor(formula) { this.formula = formula; }
  async evaluate() { this.total = rolls.length ? rolls.shift() : 5; this.dice = []; return this; }
  async toMessage() { return {}; } };
const scene = { id: "map", grid: { type: 1, size: 100 }, width: 2000, height: 2000, tokens: [] };
globalThis.canvas = { scene, tokens: { setTargets() {} } };

let passed = 0, failed = 0;
async function check(name, fn) {
  warned.length = 0; chat.length = 0; rolls = []; game.combat = null;
  try { await fn(); passed++; } catch (e) { failed++; console.error(`FAIL ${name}\n   `, e.message); }
}
// Writes to these stand-ins are dropped, as a vetoing hook leaves them.
const refusing = (extra = {}) => ({ async update() {}, async setFlag() {}, async unsetFlag() {}, async createEmbeddedDocuments() { return []; },
  async deleteEmbeddedDocuments() { return []; }, ...extra });

// ------------------------------------------------------------- tactical grid
const grid = await import("../module/helpers/tactical-grid.mjs");
function token(id) {
  const actor = refusing({ id, system: { agilityTotal: 3, actionLedger: {}, hp: { value: 20 } }, canAct: () => true,
    actionState: () => ({ spent: 0, remaining: 1 }), spendAction: async () => true, getActiveTokens: () => [doc.object] });
  const doc = { id, uuid: `Scene.map.Token.${id}`, actor, parent: scene, x: 0, y: 0, width: 1, height: 1 };
  doc.object = { id, actor, document: doc, checkCollision: () => false }; actor.token = doc; scene.tokens = [doc];
  game.combat = { id: "c", started: true, round: 1, turn: 0, combatant: { actor } };
  return doc;
}
const move = (x, id) => ({ id, origin: { x: 0, y: 0 }, destination: { x, y: 0 }, pending: { waypoints: [{ x: 0, y: 0 }, { x, y: 0 }] } });

await check("a move whose squares the actor refused to record does not happen", async () => {
  const a = token("mover");
  assert.equal(await grid.reserveGridMovement(a, move(200)), false);
  assert.deepEqual(warned, ["SMT.Write.Refused"]);
});
await check("a committed move whose record was refused is reported", async () => {
  const a = token("committer");
  assert.equal(await grid.reserveGridMovement(a, move(200, "mv1"), { deferCommit: true }), true);
  await grid.commitGridMovement(a, move(200, "mv1"));
  assert.deepEqual(warned, ["SMT.Write.Refused"]);
});
await check("a double move whose state was refused is not begun", async () => {
  const a = token("doubler");
  assert.equal(await grid.beginDoubleMove(a.actor), false);
  assert.deepEqual(warned, ["SMT.Write.Refused"]);
});
await check("a double move whose end was refused is reported unfinished", async () => {
  const a = token("finisher");
  a.actor.system.actionLedger.grid = { key: "c:1:0:0", moved: 2, doubleMove: true };
  assert.equal(await grid.finishDoubleMove(a.actor), false);
  assert.deepEqual(warned, ["SMT.Write.Refused"]);
});

// --------------------------------------------------------------- boss skills
const { executeBossSkill } = await import("../module/helpers/boss-skills.mjs");
await check("an Aurora the boss refused is not reported cast", async () => {
  const actor = refusing({ effects: [], system: {} });
  assert.equal(await executeBossSkill({ key: "aurora", actor }), false);
  assert.deepEqual(warned, ["SMT.Write.Refused"]);
});
await check("a Foul Union the boss refused removes no member", async () => {
  const deleted = [];
  const actor = refusing({ effects: [], system: { hp: { value: 20 }, mp: { value: 10 } } });
  const other = { system: { hp: { value: 30 }, mp: { value: 7 } } };
  assert.equal(await executeBossSkill({ key: "foul union", actor, source: { id: "one" },
    parts: [{ id: "one", actor }, { id: "two", actor: other }], scene: { deleteEmbeddedDocuments: async (_t, ids) => deleted.push(...ids) } }), false);
  assert.deepEqual(deleted, []);
  assert.deepEqual(warned, ["SMT.Write.Refused"]);
});
await check("summons the combat refused to seat are rolled back", async () => {
  const removed = [];
  const actor = { toObject: () => ({ system: { hp: { value: 5 }, mp: { value: 3 } } }), system: { hp: { max: 5 }, mp: { max: 3 } } };
  Actor.create = async () => ({ getTokenDocument: async () => ({ toObject: () => ({ actorId: "copy" }) }), delete: async () => {} });
  game.combat = refusing({ started: true, rollInitiative: async () => {} });
  const result = await executeBossSkill({ key: "replicate", actor, copies: 1, source: { uuid: "boss", x: 0, y: 0, disposition: -1 },
    scene: { id: "s", grid: { size: 100, type: 0 }, width: 1000, createEmbeddedDocuments: async () => [{ id: "token", actorId: "copy" }],
      deleteEmbeddedDocuments: async (_t, ids) => removed.push(...ids) } });
  assert.equal(result, false);
  assert.deepEqual(removed, ["token"]);
});

// ---------------------------------------------------------------- free strikes
const flee = await import("../module/helpers/flee.mjs");
await check("a free-strike claim the card refused to give back is reported", async () => {
  const foe = { id: "foe", system: {} };
  const runner = { id: "runner", getActiveTokens: () => [] };
  globalThis.fromUuidSync = uuid => uuid === "Token.runner" ? { documentName: "Token", actor: runner, object: { id: "runner" } } : null;
  game.combat = { id: "c", round: 1, started: true, combatants: [{ id: "cb", token: { uuid: "Token.foe" }, actor: foe }] };
  let flag = { combatId: "c", round: 1, fumblerTokenUuid: "Token.runner", strikers: [{ tokenUuid: "Token.foe", taken: false }] };
  let writes = 0;
  const card = { id: "card", getFlag: () => flag, setFlag: async (_s, _k, value) => { if (++writes === 1) flag = structuredClone(value); }, update: async () => {} };
  try { assert.equal(await flee.takeFleeStrike(card, 0, { strike: async () => null }), null); }
  finally { globalThis.fromUuidSync = () => null; }
  assert.deepEqual(warned, ["SMT.Write.Refused"]);
});

// ------------------------------------------------------------ NPC list, HUD
const npc = await import("../module/helpers/npc-actions.mjs");
await check("an NPC list reset the actor refused is reported", async () => {
  const actor = refusing({ getFlag: () => 2 });
  await npc.resetNPCSequence(actor);
  assert.deepEqual(warned, ["SMT.Write.Refused"]);
});
await check("an NPC list position the actor refused is reported", async () => {
  const skill = { id: "s1", type: "skill", name: "Dia", system: { skillType: "recovery", cost: { resource: "none" }, power: 10 }, use: async () => true };
  const actor = refusing({ type: "demon", items: [skill], system: { hp: { value: 10, max: 40 }, ailment: "none", useLedger: {}, affinities: {} },
    getFlag: () => undefined, getActiveTokens: () => [{ id: "own" }] });
  actor.items.get = id => actor.items.find(i => i.id === id);
  await npc.takeNPCAction(actor);
  assert.deepEqual(warned, ["SMT.Write.Refused"]);
});
const status = await import("../module/helpers/ailment-status.mjs");
await check("a HUD ailment clear the actor refused is not reported cleared", async () => {
  const actor = refusing({ system: { ailment: "sleep" } });
  assert.equal(await status.ailmentStatusRemoved(actor, "sleep"), false);
  assert.deepEqual(warned, ["SMT.Write.Refused"]);
});

// ------------------------------------------------------------------- zones
const zones = await import("../module/helpers/zones.mjs");
await check("a damage-zone loss the actor refused is not announced", async () => {
  const actor = refusing({ id: "walker", name: "walker", system: { hp: { value: 50, max: 50 }, ailment: "none", categoryAffinities: {} }, effects: [] });
  game.actors.set(actor.id, actor); party = [actor.id];
  game.scenes.active = { tokens: [{ actor, regions: new Set([{ behaviors: [{ type: "damageZone", disabled: false }] }]) }] };
  rolls = [100];
  try { await zones.applyDamageZonePhase({}); } finally { game.scenes.active = null; party = []; }
  assert.equal(chat.some(m => String(m.content).includes("SMT.Zone.DamageLoss")), false);
  assert.deepEqual(warned, ["SMT.Write.Refused"]);
});

// ---------------------------------------------------------------- initiative
const { default: SMTCombat } = await import("../module/documents/combat.mjs");
// Iterates its documents and finds them by id, as a Foundry collection does.
const collection = docs => Object.assign(docs, { get: id => docs.find(d => d.id === id) });
const combatant = (id, initiative = null) => ({ id, isOwner: true, name: id, hidden: false, initiative, token: {},
  actor: { system: {}, items: [], getFlag: () => undefined }, getFlag: () => undefined, _getInitiativeFormula: () => "1d10", getInitiativeRoll: () => new Roll("1d10") });
await check("initiative the tracker refused is not posted as rolled", async () => {
  const fight = Object.assign(new SMTCombat(), { turn: 0, combatants: collection([combatant("a")]), updateEmbeddedDocuments: async () => [] });
  await fight.rollInitiative(["a"]);
  assert.equal(chat.length, 0);
  assert.deepEqual(warned, ["SMT.Write.Refused"]);
});
await check("a tie-break the tracker refused is reported", async () => {
  const fight = Object.assign(new SMTCombat(), { combatants: collection([combatant("a", 10), combatant("b", 10)]),
    updateEmbeddedDocuments: async () => [] });
  rolls = [3, 7];
  await fight.resolveInitiativeTies(["a", "b"]);
  assert.deepEqual(warned, ["SMT.Write.Refused"]);
});

console.log(`refused-encounter-writes: ${passed} passed, ${failed} failed`);
process.exitCode = failed ? 1 : 0;

// p.63: "Combat ends once all opponents on one side have died, fled, or retreated
// due to negotiation." Flight and negotiation already ended it; death is swept here.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { SMT } from "../module/config.mjs";
globalThis.CONFIG = { SMT };
globalThis.game = { user: { isGM: true }, actors: new Map(), settings: { get: () => ({ memberIds: [] }) } };
const party = await import("../module/helpers/party.mjs");
let passed = 0, failed = 0;
async function check(name, fn) { try { await fn(); passed++; } catch (error) { failed++; console.error(name, error.message); } }

let serial = 0;
const STATES = ["alive", "zeroHp", "death", "defeated"];
function combatant(side, state) {
  const id = `c${++serial}`;
  const actor = { id, uuid: `Actor.${id}`, setFlag: async () => {}, getActiveTokens: () => [],
    system: { hp: { value: state === "zeroHp" ? 0 : 10 }, deathAilment: state === "death" } };
  return { id, actor, isDefeated: state === "defeated", token: { disposition: side === "pcs" ? 1 : -1 } };
}
function combat(rows, { started = true } = {}) {
  const doc = { id: `combat${++serial}`, started, combatants: rows, deleted: 0, flags: {},
    getFlag: (_s, k) => doc.flags[k], setFlag: async (_s, k, v) => { doc.flags[k] = v; },
    deleteEmbeddedDocuments: async (_t, ids) => { doc.combatants = doc.combatants.filter(c => !ids.includes(c.id)); },
    delete: async () => { await new Promise(resolve => setImmediate(resolve)); doc.deleted++; } };
  return doc;
}
const states = n => n === 0 ? [[]] : states(n - 1).flatMap(rest => STATES.map(s => [s, ...rest]));

// Every mix of up to two PCs and two foes in every death state.
for (const pcs of [...states(1), ...states(2)]) for (const foes of [...states(1), ...states(2)]) {
  const label = `PCs ${pcs.join("/")} vs foes ${foes.join("/")}`;
  await check(`p.63 ${label}`, async () => {
    const doc = combat([...pcs.map(s => combatant("pcs", s)), ...foes.map(s => combatant("demons", s))]);
    const sideDown = list => list.every(s => s !== "alive");
    const ended = await party.endCombatIfDecided(doc);
    assert.equal(ended, sideDown(pcs) || sideDown(foes));
    assert.equal(doc.deleted, ended ? 1 : 0);
  });
}
await check("p.63 an encounter that never started is not ended by a death", async () => {
  const doc = combat([combatant("pcs", "alive"), combatant("demons", "death")], { started: false });
  assert.equal(await party.endCombatIfDecided(doc), false); assert.equal(doc.deleted, 0);
});
await check("p.63 two simultaneous deaths delete the encounter once", async () => {
  const doc = combat([combatant("pcs", "alive"), combatant("demons", "death"), combatant("demons", "zeroHp")]);
  await Promise.all([party.endCombatIfDecided(doc), party.endCombatIfDecided(doc)]);
  assert.equal(doc.deleted, 1);
});
await check("p.63 a PC who flees past the last foe's body ends the combat", async () => {
  // The other PC stands; the only foe died at 0 HP without a tracker Defeated mark.
  const runner = combatant("pcs", "alive"), stays = combatant("pcs", "alive"), body = combatant("demons", "zeroHp");
  const doc = combat([runner, stays, body]);
  await party.departActors([runner.actor], { combat: doc });
  assert.equal(doc.deleted, 1);
});
await check("p.63 flight with a living foe still leaves the encounter open", async () => {
  const runner = combatant("pcs", "alive"), stays = combatant("pcs", "alive"), foe = combatant("demons", "alive");
  const doc = combat([runner, stays, foe]);
  await party.departActors([runner.actor], { combat: doc });
  assert.equal(doc.deleted, 0);
});
await check("the world hooks route deaths and Defeated marks to the same ending", () => {
  const entry = readFileSync(new URL("../smt-rpg.mjs", import.meta.url), "utf8");
  const actorHook = entry.match(/Hooks\.on\("updateActor"[\s\S]*?\n\}\);/g)?.find(h => h.includes("endCombatIfDecided"));
  assert.ok(actorHook && /deathAilment/.test(actorHook) && /hp\?\.value/.test(actorHook), "updateActor ends the combat on a death");
  assert.match(entry, /Hooks\.on\("updateCombatant"[\s\S]*?defeated[\s\S]*?endCombatIfDecided/);
});
// The fight is decided by an attack whose card is still open (a Last Resort that drops
// its user still has its other targets to hit): the combat waits for the card.
const posted = [];
globalThis.ChatMessage = { create: async data => { posted.push(data); return data; } };
game.i18n = { localize: k => k };
const card = (flags, timestamp = 5) => ({ timestamp, getFlag: (_s, k) => flags[k] });
await check("p.63 a decided fight waits while its attack card still has a row to resolve", async () => {
  const pc = combatant("pcs", "zeroHp"), foe = combatant("demons", "alive");
  const doc = combat([pc, foe]); doc._stats = { createdTime: 1 };
  game.messages = [card({ attackData: { attackerTokenUuid: pc.actor.uuid, targets: [{ targetTokenUuid: foe.actor.uuid, resolved: false }] } })];
  try {
    assert.equal(await party.endCombatIfDecided(doc), false);
    assert.equal(doc.deleted, 0);
    assert.equal(doc.flags.endWhenSettled, true, "marked to end once the card settles");
    game.messages[0] = card({ attackData: { attackerTokenUuid: pc.actor.uuid, resolved: true, targets: [{ targetTokenUuid: foe.actor.uuid, resolved: true }] } });
    assert.equal(await party.endCombatIfDecided(doc), true);
    assert.equal(doc.deleted, 1);
  } finally { game.messages = undefined; }
});
await check("p.63 an uncommitted attack check holds the ending too; older or other fights' cards do not", async () => {
  const pc = combatant("pcs", "alive"), foe = combatant("demons", "death"), stranger = combatant("demons", "alive");
  const doc = combat([pc, foe]); doc._stats = { createdTime: 10 };
  const inFlight = { deferred: true, resolved: false, sequence: { done: false }, actorTokenUuid: pc.actor.uuid };
  game.messages = [card({ checkData: inFlight }, 20)];
  try {
    assert.equal(await party.endCombatIfDecided(doc), false);
    game.messages = [card({ checkData: inFlight }, 5), card({ checkData: { ...inFlight, actorTokenUuid: stranger.actor.uuid } }, 20)];
    assert.equal(await party.endCombatIfDecided(doc), true);
  } finally { game.messages = undefined; }
});
await check("p.63 a committed attack waiting only for Finish part does not hold the ending", async () => {
  // The check committed, its damage card resolved and the last foe fell: the fight ends
  // without anyone pressing "Finish part / continue action".
  const pc = combatant("pcs", "zeroHp"), foe = combatant("demons", "zeroHp");
  const doc = combat([pc, foe]); doc._stats = { createdTime: 1 };
  const committed = { deferred: true, resolved: true, finalizing: false, sequence: { done: false, part: 0, parts: 1 }, actorTokenUuid: pc.actor.uuid };
  game.messages = [card({ checkData: committed }), card({ attackData: { attackerTokenUuid: pc.actor.uuid, resolved: true, targets: [{ targetTokenUuid: foe.actor.uuid, resolved: true }] } })];
  try {
    assert.equal(await party.endCombatIfDecided(doc), true);
    assert.equal(doc.deleted, 1);
    game.messages = [card({ checkData: { ...committed, finalizing: { stage: 1 } } })];
    const again = combat([combatant("pcs", "zeroHp"), combatant("demons", "alive")]);
    again.combatants[0].actor.uuid = pc.actor.uuid; again._stats = { createdTime: 1 };
    assert.equal(await party.endCombatIfDecided(again), false, "a commit still finalizing holds it");
  } finally { game.messages = undefined; }
});
await check("with automatic rewards off a decided fight is left for the GM to pay and end", async () => {
  const doc = combat([combatant("pcs", "alive"), combatant("demons", "zeroHp")]);
  const get = game.settings.get;
  game.settings.get = (_s, key) => key === "autoGrantRewards" ? false : get(_s, key);
  posted.length = 0;
  try {
    assert.equal(await party.endCombatIfDecided(doc), false);
    assert.equal(await party.endCombatIfDecided(doc), false);
    assert.equal(doc.deleted, 0, "the unpaid fight is not deleted");
    assert.equal(posted.length, 1, "the chat says once that the fight is decided");
    assert.match(posted[0].content, /SMT\.Combat\.DecidedManual/);
  } finally { game.settings.get = get; }
});
await check("a settled card ends the fight that waited for it", () => {
  const entry = readFileSync(new URL("../smt-rpg.mjs", import.meta.url), "utf8");
  assert.match(entry, /Hooks\.on\("updateChatMessage", \(\) => _endSettledCombats\(\)\)/);
  assert.match(entry, /endWhenSettled/);
  const lang = JSON.parse(readFileSync(new URL("../lang/en.json", import.meta.url), "utf8"));
  assert.ok(lang["SMT.Combat.DecidedManual"]);
});
// p.58: the last living PC may pay their last HP for a skill and die after using it.
// Between that payment and the skill's check card the action is held in flight, so the
// fight is not ended before the skill exists; a hold from an earlier turn holds nothing.
await check("p.58 a skill paid with the last PC's last HP holds the ending until released", async () => {
  const pc = combatant("pcs", "zeroHp"), foe = combatant("demons", "alive");
  const doc = combat([pc, foe]); doc._stats = { createdTime: 1 }; doc.round = 2; doc.turn = 0;
  const flags = {}; pc.actor.getFlag = (_s, k) => flags[k];
  game.messages = [];
  try {
    flags.actionsInFlight = { hold1: { turn: `${doc.id}:2:0`, lethal: true } };
    assert.equal(await party.endCombatIfDecided(doc), false, "held while the skill is in flight");
    assert.equal(doc.flags.endWhenSettled, true);
    delete flags.actionsInFlight.hold1;
    assert.equal(await party.endCombatIfDecided(doc), true, "ends once released");
    const stale = combat([combatant("pcs", "zeroHp"), combatant("demons", "alive")]);
    stale.round = 2; stale.turn = 1; stale.combatants[0].actor.getFlag = (_s, k) => k === "actionsInFlight" ? { hold1: { turn: `${stale.id}:2:0`, lethal: true } } : undefined;
    assert.equal(await party.endCombatIfDecided(stale), true, "a hold from a passed turn does not count");
  } finally { game.messages = undefined; }
});
await check("releasing an action in flight checks the ending again", () => {
  const entry = readFileSync(new URL("../smt-rpg.mjs", import.meta.url), "utf8");
  const actorHook = entry.match(/Hooks\.on\("updateActor"[\s\S]*?\n\}\);/g)?.find(h => h.includes("endCombatIfDecided"));
  assert.match(actorHook ?? "", /actionsInFlight/);
});
console.log(`combat-end: ${passed} passed, ${failed} failed`);
if (failed) process.exitCode = 1;

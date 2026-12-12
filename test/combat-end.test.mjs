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
console.log(`combat-end: ${passed} passed, ${failed} failed`);
if (failed) process.exitCode = 1;

// Writes a hook refuses in exploration, Magatama, reward and departure code: Foundry
// resolves a vetoed write without changing anything, so each stand-in here keeps
// nothing it is given and the code must not report the change as made.
import assert from "node:assert/strict";
import { SMT } from "../module/config.mjs";
globalThis.CONFIG = { SMT };
const warnings = [];
globalThis.game = { user: { isGM: false }, users: { filter: () => [] }, combat: null, actors: [], messages: [],
  i18n: { localize: k => k, format: k => k }, settings: { get: () => undefined } };
globalThis.ui = { notifications: { warn: k => warnings.push(k) } };
globalThis.foundry = { utils: { randomID: () => "r" + Math.random().toString(36).slice(2, 8), escapeHTML: s => String(s) },
  CONST: { TOKEN_DISPOSITIONS: { HOSTILE: -1 } } };
globalThis.ChatMessage = { getSpeaker: () => ({}), create: async () => ({}) };

let passed = 0, failed = 0;
async function test(name, fn) {
  try { await fn(); passed++; } catch (e) { failed++; console.error(`FAIL ${name}: ${e.message}`); }
}

await test("an exploration effect a hook refuses is neither reported nor announced", async () => {
  const { applyExplorationEffect } = await import("../module/helpers/exploration-effects.mjs");
  warnings.length = 0;
  const refusing = { system: { level: 5 }, effects: [],
    async createEmbeddedDocuments() { return []; }, async deleteEmbeddedDocuments() { return []; } };
  assert.equal(await applyExplorationEffect(refusing, "estoma"), false, "refused creation");
  assert.deepEqual(warnings, ["SMT.Write.Refused"]);
  // The earlier cast is replaced: a refused removal does not count as a fresh cast.
  warnings.length = 0;
  const prior = { id: "old", getFlag: () => ({ kind: "estoma", level: 1 }) };
  const stuck = { system: { level: 5 }, effects: [prior],
    async createEmbeddedDocuments(_t, rows) { return rows.map((row, i) => ({ ...row, id: "new" + i })); },
    async deleteEmbeddedDocuments() { return []; } };
  assert.equal(await applyExplorationEffect(stuck, "estoma"), false, "refused removal");
  assert.deepEqual(warnings, ["SMT.Write.Refused"]);
});

await test("a Magatama ingestion a hook refuses reports false", async () => {
  const { setMagatamaIngested } = await import("../module/helpers/gear.mjs");
  warnings.length = 0;
  const mag = { id: "m1", type: "magatama", system: { ingested: false }, async update() {} };
  const fiend = { type: "fiend", id: "f1", system: { activeMagatama: "" }, items: [mag], async update() {} };
  assert.equal(await setMagatamaIngested(fiend, mag, true), false);
  assert.deepEqual(warnings, ["SMT.Write.Refused"]);
  // Setting one aside also clears it as the active Magatama.
  warnings.length = 0;
  const held = { id: "m2", type: "magatama", system: { ingested: true }, async update(u) { this.system.ingested = u["system.ingested"]; } };
  const owner = { type: "fiend", id: "f2", system: { activeMagatama: "m2" }, items: [held], async update() {} };
  assert.equal(await setMagatamaIngested(owner, held, false), false);
  assert.deepEqual(warnings, ["SMT.Write.Refused"]);
});

await test("a reward loot ledger a hook refuses fails the payout", async () => {
  const { deliverRewardLoot } = await import("../module/helpers/rewards.mjs");
  let serial = 0;
  const actor = { flags: {}, items: new Map(), getFlag(s, k) { return this.flags[s]?.[k]; },
    async createEmbeddedDocuments(_t, rows) {
      return rows.map(row => { const item = { ...structuredClone(row), id: "i" + ++serial,
        getFlag(s, k) { return this.flags?.[s]?.[k]; } }; this.items.set(item.id, item); return item; });
    },
    async update() {} };
  await assert.rejects(deliverRewardLoot(actor, "pay1", [{ name: "Medicine", type: "consumable", system: { quantity: 1 } }]),
    /SMT\.Write\.Refused/);
});

await test("a departure a hook refuses is not carried out as if recorded", async () => {
  const { departActors } = await import("../module/helpers/party.mjs");
  const make = ({ refuseFlag = false, refuseDelete = false } = {}) => {
    const demon = { id: "d", uuid: "Actor.d", type: "demon", async setFlag() {}, getActiveTokens: () => [] };
    const combat = { id: "c", started: true, round: 1, turn: 0, flags: {}, combatants: [{ id: "cd", actor: demon }],
      getFlag(_s, k) { return this.flags[k]; },
      async setFlag(_s, k, v) { if (!refuseFlag) this.flags[k] = structuredClone(v); },
      async deleteEmbeddedDocuments(_t, ids) { if (!refuseDelete) this.combatants = this.combatants.filter(c => !ids.includes(c.id)); },
      async delete() { this.started = false; } };
    return { demon, combat };
  };
  game.user.isGM = true;
  try {
    // The reward participants and the departed list are records the payout reads later.
    const flagged = make({ refuseFlag: true });
    await assert.rejects(departActors([flagged.demon], { combat: flagged.combat }), /SMT\.Write\.Refused/);
    assert.equal(flagged.combat.started, true, "the fight does not end on a departure that was not recorded");
    const kept = make({ refuseDelete: true });
    await assert.rejects(departActors([kept.demon], { combat: kept.combat }), /SMT\.Write\.Refused/);
    assert.equal(kept.combat.started, true, "the fight does not end while the departed combatant is still in it");
  } finally { game.user.isGM = false; }
});

console.log(`economy-refusals: ${passed} passed, ${failed} failed`);
if (failed) process.exitCode = 1;

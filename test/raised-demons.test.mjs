// p.275: a demon raised like a PC grants 10% more EXP and macca per special effect
// added or per level increased; "adding 10 levels and 3 skills" is +130%.
import assert from "node:assert/strict";
import { SMT } from "../module/config.mjs";
globalThis.CONFIG = { SMT };
globalThis.game = { user: { isGM: true }, settings: { get: () => ({ memberIds: [] }) } };
globalThis.foundry = { CONST: { TOKEN_DISPOSITIONS: { FRIENDLY: 1, NEUTRAL: 0, HOSTILE: -1 } } };
const rewards = await import("../module/helpers/rewards.mjs");
let passed = 0, failed = 0;
async function check(name, fn) { try { await fn(); passed++; } catch (error) { failed++; console.error(name, error.message); } }

const printed = { name: "Jack Frost", level: 7, skills: [{ name: "Basic Strike" }, { name: "Bufu", learnLv: 7 }, { name: "Ice Breath", learnLv: 9 }] };
const skill = name => ({ type: "skill", name });
function foe({ level = 7, extra = [], fate = 0, statblock = printed, drops = { exp: 100, macca: 200 } } = {}) {
  return { id: "foe", name: "Jack Frost", type: "demon", hasPlayerOwner: false,
    flags: statblock ? { "smt-rpg": { sourceStatblock: structuredClone(statblock) } } : {},
    getFlag(scope, key) { return this.flags[scope]?.[key]; },
    items: [skill("Bufu"), ...(level >= 9 ? [skill("Ice Breath")] : []), ...extra.map(skill)],
    system: { level, hp: { value: 0 }, fateMaxPenalty: fate, drops } };
}
const payout = actor => {
  const combat = { combatants: [{ id: "c1", uuid: "Combat.c.Combatant.c1", actor, token: { disposition: -1 }, isDefeated: true }] };
  return rewards.tallyFoeRewards(rewards.harvestFoes(combat), actor.system.level);
};

await check("p.275 the printed example: 10 levels and 3 skills is +130% EXP and macca", () => {
  const raised = foe({ level: 17, extra: ["Heat Wave", "Tarukaja", "Rakukaja"] });
  assert.equal(rewards.raisedDemonSteps(raised), 13);
  const tally = payout(raised);
  assert.equal(tally.exp, 230); assert.equal(tally.macca, 460);
});
await check("p.275 an unraised printed demon pays exactly its printed rewards", () => {
  const tally = payout(foe());
  assert.equal(tally.exp, 100); assert.equal(tally.macca, 200);
});
await check("p.275 skills the demon learns on its own schedule are not added effects", () => {
  assert.equal(rewards.raisedDemonSteps(foe({ level: 9 })), 2, "two levels; Ice Breath is printed");
});
await check("p.275 a Mitama fusion is an added effect", () => {
  assert.equal(rewards.raisedDemonSteps(foe({ fate: 2 })), 2);
});
await check("p.275 a hand-built foe has no printed baseline and pays as entered", () => {
  const tally = payout(foe({ level: 30, extra: ["Agi"], statblock: null }));
  assert.equal(tally.exp, 100); assert.equal(tally.macca, 200);
});
await check("p.275 levels, skills and Mitama add up and scale both rewards, swept", () => {
  for (let levels = 0; levels <= 20; levels += 5) for (let added = 0; added <= 4; added++) for (let fate = 0; fate <= 2; fate++) {
    const actor = foe({ level: 7 + levels, extra: Array.from({ length: added }, (_, i) => `Extra ${i}`), fate,
      drops: { exp: 37, macca: 1001 } });
    const steps = levels + added + fate;
    assert.equal(rewards.raisedDemonSteps(actor), steps);
    const tally = rewards.tallyFoeRewards(rewards.harvestFoes({ combatants: [{ id: "c", actor, token: { disposition: -1 } }] }), actor.system.level);
    assert.equal(tally.exp, Math.floor(37 * (10 + steps) / 10));
    assert.equal(tally.macca, Math.floor(1001 * (10 + steps) / 10));
  }
});
await check("p.275 the bonus floors and never shrinks a reward", () => {
  for (let base = 0; base <= 50; base++) for (let steps = 0; steps <= 12; steps++) {
    const value = rewards.raisedReward(base, steps);
    assert.ok(value >= base); assert.equal(value, Math.floor(base * (100 + 10 * steps) / 100));
  }
});
console.log(`raised-demons: ${passed} passed, ${failed} failed`);
if (failed) process.exitCode = 1;

// Buff and debuff stacks on one target (p.96): the four-stack cap and the rolled
// increases hold when several casts land on the target together.
// `node test/buff-stacks.test.mjs` (exit 0 pass, 1 fail).
import assert from "node:assert/strict";
import { SMT } from "../module/config.mjs";

const rolls = [];
const setAt = (obj, path, value) => { const keys = path.split("."); let o = obj; for (const k of keys.slice(0, -1)) o = o[k] ??= {}; o[keys.at(-1)] = value; };
globalThis.CONFIG = { SMT };
globalThis.game = { user: { isGM: true }, release: { generation: 14 }, settings: { get: () => undefined },
  i18n: { localize: s => s, format: s => s } };
globalThis.ui = { notifications: { warn() {} } };
globalThis.Roll = class {
  async evaluate() { this.total = rolls.length ? rolls.shift() : 5; this.dice = [{ results: [{ result: this.total }] }]; return this; }
};
const effects = await import("../module/helpers/effects.mjs");

function effect(data, id) {
  return { id, disabled: false, ...structuredClone(data),
    getFlag(_s, k) { return this.flags?.["smt-rpg"]?.[k]; },
    async update(changes) { for (const [path, value] of Object.entries(changes)) setAt(this, path, structuredClone(value)); } };
}
function actor(id) {
  const a = { id, uuid: `Actor.${id}`, name: id, effects: [], canUserModify: () => true };
  // Each write resolves a moment later, as a server round trip does.
  a.createEmbeddedDocuments = async (_type, docs) => {
    await new Promise(r => setTimeout(r, 1));
    return docs.map(d => { const e = effect(d, `e${a.effects.length}`); a.effects.push(e); return e; });
  };
  a.deleteEmbeddedDocuments = async (_type, ids) => { a.effects = a.effects.filter(e => !ids.includes(e.id)); };
  return a;
}

let passed = 0, failed = 0;
async function check(name, fn) {
  rolls.length = 0;
  try { await fn(); passed++; }
  catch (error) { failed++; console.error(`FAIL ${name}\n    ${error.message.split("\n")[0]}`); }
}

// Seen when several casts land on one target together: each reads the target's stacks
// only after the cast before it has written, so the four-stack cap holds and no rolled
// increase is lost.
await check("p.96 buffs cast together on one target keep the cap and every gain", async () => {
  const a = actor("together");
  rolls.push(1, 2, 3, 4, 5);
  const results = await Promise.all([1, 2, 3, 4, 5].map(() => effects.applyBuff(a, "tarunda")));
  const live = a.effects.filter(e => e.getFlag("smt-rpg", "buff")?.effect === "tarunda");
  assert.equal(live.length, 1, "one Tarunda effect");
  assert.equal(live[0].getFlag("smt-rpg", "buff").stacks, 4, "four stacks, no more");
  assert.equal(results.filter(r => r?.capped).length, 1, "the fifth cast is capped");
  assert.equal(Number(effects.changeRows(live[0])[0].value), -(1 + 2 + 3 + 4), "every landed roll is kept");
});
// Provoke shares the Resist axis: three Rakunda and two Provokes landing together leave
// room for only one of the Provokes.
await check("p.105 Provokes cast together with Rakunda stop at four on Resist", async () => {
  const a = actor("provoked");
  rolls.push(2, 2, 2, 3, 3);
  await Promise.all([effects.applyBuff(a, "rakunda"), effects.applyBuff(a, "rakunda"), effects.applyBuff(a, "rakunda"),
    effects.applyProvoke(a), effects.applyProvoke(a)]);
  const provokes = a.effects.filter(e => e.getFlag("smt-rpg", "buff")?.effect === "provoke");
  assert.equal(provokes.length, 1, "one Provoke fits");
});

console.log(`buff-stacks: ${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);

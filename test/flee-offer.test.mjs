// A fumbled escape OFFERS each enemy a basic strike (p.70: "every enemy combatant gets
// a chance to make a basic strike against the fumbler. These attacks cannot trigger
// the Counter skill"). The GM takes each one from a chat card; nothing strikes on its own.
// `node test/flee-offer.test.mjs` (exit 0 pass, 1 fail).
//
// spec: fleeing-succeeds-unless-somebody-stops-it

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { SMT } from "../module/config.mjs";
globalThis.CONFIG = { SMT, sounds: {} };
Math.clamp ??= (x, a, b) => Math.max(a, Math.min(b, x));
const actors = new Map(), posted = [];
globalThis.game = { actors, combat: null, messages: [], user: { isGM: true, targets: new Set() },
  settings: { get: (_s, k) => k === "partyState" ? { memberIds: [] } : k === "targetingMode" ? "scene" : false },
  i18n: { localize: k => k, format: (k, d) => `${k}:${JSON.stringify(d ?? {})}` } };
globalThis.ui = { notifications: { warn() {}, info() {} } };
globalThis.canvas = { tokens: { placeables: [] }, scene: null };
globalThis.fromUuidSync = () => null;
globalThis.foundry = { utils: { escapeHTML: s => String(s), deepClone: structuredClone },
  applications: { handlebars: { renderTemplate: async (_p, data) => JSON.stringify(data) },
    api: { DialogV2: { confirm: async () => true, prompt: async () => null } } } };
globalThis.ChatMessage = { getSpeaker: () => ({}), create: async data => {
  const msg = { id: "m" + posted.length, flags: {}, ...data,
    getFlag(_s, k) { return this.flags?.["smt-rpg"]?.[k]; },
    async setFlag(_s, k, v) { this.flags["smt-rpg"] ??= {}; this.flags["smt-rpg"][k] = structuredClone(v); },
    async update(d) { Object.assign(this, d); } };
  posted.push(msg); return msg;
} };
const flee = await import("../module/helpers/flee.mjs");

let passed = 0, failed = 0;
async function check(name, fn) {
  try { await fn(); passed++; } catch (e) { failed++; console.error("FAIL", name, "\n ", e.message); }
}
const strikes = [];
function actor(id, disposition) {
  const token = { id: "t-" + id, document: { uuid: "Token." + id, disposition } };
  const a = { id, uuid: "Actor." + id, name: id, type: "fiend", items: [], effects: [],
    system: { dodgeTN: 40, hp: { value: 50, max: 50 }, fatePoints: { value: 0 }, ailment: "none", isBoss: false,
      strengthTN: 50, basePhysicalPower: 10 },
    getActiveTokens: () => [token], getFlag: () => undefined, canAct: () => true,
    async spendAction(options = {}) { if (options.reaction !== undefined && id !== "runner") strikes.push({ id, ...options }); return id === "runner"; },
    async update() {} };
  token.actor = a;
  actors.set(a.id, a); actors.set("Token." + id, a);
  return { id: "c-" + id, name: id, actor: a, token: token.document };
}
function fight(outcome) {
  const runner = actor("runner", 1), ally = actor("ally", 1), foeA = actor("foeA", -1), foeB = actor("foeB", -1);
  runner.actor.rollPercentile = async () => outcome;
  game.combat = { started: true, combatants: [runner, ally, foeA, foeB] };
  return { runner: runner.actor };
}
const fumble = { result: 100, isSuccess: false, isCritical: false, isFumble: true };
const failure = { result: 90, isSuccess: false, isCritical: false, isFumble: false };

await check("a fumbled escape strikes nobody by itself and posts one offer per enemy", async () => {
  posted.length = 0; strikes.length = 0;
  const { runner } = fight(fumble);
  const result = await flee.attemptFlee(runner);
  assert.equal(result.freeStrikes, true);
  assert.deepEqual(strikes, [], "no enemy attacked automatically");
  const card = posted.find(m => m.getFlag("smt-rpg", "fleeStrikes"));
  assert.ok(card, "an offer card is posted");
  assert.deepEqual(card.getFlag("smt-rpg", "fleeStrikes"), { fumblerTokenUuid: "Token.runner", strikers: [
    { tokenUuid: "Token.foeA", name: "foeA", taken: false }, { tokenUuid: "Token.foeB", name: "foeB", taken: false }] });
});
await check("an ordinary failure offers nothing", async () => {
  posted.length = 0;
  const { runner } = fight(failure);
  await flee.attemptFlee(runner);
  assert.equal(posted.some(m => m.getFlag("smt-rpg", "fleeStrikes")), false);
});
await check("the GM takes each offered strike once, as a reaction", async () => {
  posted.length = 0; strikes.length = 0;
  const { runner } = fight(fumble);
  await flee.attemptFlee(runner);
  const card = posted.find(m => m.getFlag("smt-rpg", "fleeStrikes"));
  const made = [];
  const strike = async (foe, opts) => { made.push([foe.id, opts.isReaction, opts.targets[0]?.document?.uuid]); return { id: "check-" + foe.id }; };
  await flee.takeFleeStrike(card, 1, { strike });
  assert.deepEqual(made, [["foeB", true, "Token.runner"]]);
  assert.equal(card.getFlag("smt-rpg", "fleeStrikes").strikers[1].taken, true);
  assert.equal(card.getFlag("smt-rpg", "fleeStrikes").strikers[1].checkMessageId, "check-foeB");
  assert.equal(card.getFlag("smt-rpg", "fleeStrikes").strikers[0].taken, false);
  await flee.takeFleeStrike(card, 1, { strike });
  assert.equal(made.length, 1, "a taken strike cannot be taken again");
  for (const bad of [2, -1, 0.5, "0", null]) await flee.takeFleeStrike(card, bad, { strike });
  assert.equal(made.length, 1);
  game.user.isGM = false;
  try { await flee.takeFleeStrike(card, 0, { strike }); } finally { game.user.isGM = true; }
  assert.equal(made.length, 1, "only the GM takes an enemy's strike");
  await flee.takeFleeStrike(card, 0, { strike });
  assert.deepEqual(made.map(s => s[0]), ["foeB", "foeA"]);
});
await check("a strike that is refused leaves the offer open", async () => {
  posted.length = 0;
  const { runner } = fight(fumble);
  await flee.attemptFlee(runner);
  const card = posted.find(m => m.getFlag("smt-rpg", "fleeStrikes"));
  await flee.takeFleeStrike(card, 0, { strike: async () => undefined });
  assert.equal(card.getFlag("smt-rpg", "fleeStrikes").strikers[0].taken, false);
});
await check("two clicks at once: each strike once, neither claim lost", async () => {
  posted.length = 0;
  const { runner } = fight(fumble);
  await flee.attemptFlee(runner);
  const card = posted.find(m => m.getFlag("smt-rpg", "fleeStrikes"));
  const made = [];
  const strike = async foe => { await new Promise(r => setTimeout(r, 5)); made.push(foe.id); return { id: "c" + foe.id }; };
  await Promise.all([flee.takeFleeStrike(card, 0, { strike }), flee.takeFleeStrike(card, 0, { strike }), flee.takeFleeStrike(card, 1, { strike })]);
  await flee.takeFleeStrike(card, 1, { strike });
  assert.deepEqual(made.sort(), ["foeA", "foeB"]);
  assert.deepEqual(card.getFlag("smt-rpg", "fleeStrikes").strikers.map(s => s.taken), [true, true]);
});
await check("the strike goes at the token that fumbled", async () => {
  posted.length = 0;
  const { runner } = fight(fumble);
  await flee.attemptFlee(runner);
  const card = posted.find(m => m.getFlag("smt-rpg", "fleeStrikes"));
  const fumbled = { documentName: "Token", uuid: "Token.runner", object: { id: "the-fumbler" } };
  const other = { id: "another-token" };
  runner.getActiveTokens = () => [other];
  globalThis.fromUuidSync = uuid => uuid === "Token.runner" ? fumbled : null;
  let hit = null;
  try { await flee.takeFleeStrike(card, 0, { strike: async (_foe, opts) => { hit = opts.targets[0]; return { id: "x" }; } }); }
  finally { globalThis.fromUuidSync = () => null; }
  assert.equal(hit?.id, "the-fumbler");
});
await check("fleeStrikeOffer sweep: one untaken entry per identifiable enemy", () => {
  for (let count = 0; count <= 6; count++) {
    const foes = Array.from({ length: count }, (_, i) => ({ tokenUuid: "Token." + i, name: "f" + i }));
    const offer = flee.fleeStrikeOffer("Token.me", [...foes, { name: "no token" }, null]);
    assert.equal(offer.strikers.length, count);
    assert.ok(offer.strikers.every(s => s.taken === false));
  }
});
await check("the offered strike stays a reaction, so it cannot trigger Counter", () => {
  const src = readFileSync(new URL("../module/helpers/flee.mjs", import.meta.url), "utf8");
  const body = src.slice(src.indexOf("export async function takeFleeStrike"));
  assert.match(body, /\(strikeWith \?\? performBasicStrike\)\(foe, \{[\s\S]*?isReaction: true/);
  const combatSrc = readFileSync(new URL("../module/helpers/combat.mjs", import.meta.url), "utf8");
  assert.match(combatSrc, /noCounter: isReaction/);
});

console.log(`flee-offer: ${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);

// A fumbled escape offers each enemy a basic strike (p.70: "every enemy combatant gets
// a chance to make a basic strike against the fumbler. These attacks cannot trigger
// the Counter skill"). The GM takes each one from a chat card; nothing strikes on its own.
// `node test/flee-offer.test.mjs` (exit 0 pass, 1 fail).
//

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
    { tokenUuid: "Token.foeA", name: "foeA", taken: false }, { tokenUuid: "Token.foeB", name: "foeB", taken: false }],
    combatId: null, round: null });
});
await check("linked enemies use each combatant's token for both range and the attack check", async () => {
  posted.length = 0;
  const { runner } = fight(fumble);
  const [, , near, far] = game.combat.combatants;
  far.actor = near.actor;
  actors.set(far.token.uuid, near.actor);
  const scene = { id: "field", grid: { type: 1, size: 100 }, width: 1200, height: 400 };
  for (const [doc, x] of [[runner.getActiveTokens()[0].document, 100], [near.token, 200], [far.token, 900]]) {
    Object.assign(doc, { id: doc.uuid, parent: scene, x, y: 100, object: { checkCollision: () => false } });
  }
  const get = game.settings.get, messages = game.messages, resolveUuid = globalThis.fromUuidSync;
  game.settings.get = (scope, key) => key === "tacticalGrid" || get(scope, key);
  game.messages = { get: id => posted.find(m => m.id === id), [Symbol.iterator]: () => posted.values() };
  globalThis.fromUuidSync = uuid => [near, far].find(c => c.token.uuid === uuid)?.token ?? null;
  near.actor.rollPower = async () => ({ total: 20, isCritical: false });
  near.actor.spendAction = async () => true;
  near.actor.rollPercentile = async () => ({ result: 10, isSuccess: true, messageId: (await ChatMessage.create({})).id });
  try {
    await flee.attemptFlee(runner);
    const card = posted.find(m => m.getFlag("smt-rpg", "fleeStrikes"));
    const flags = card.getFlag("smt-rpg", "fleeStrikes");
    assert.deepEqual(flags.strikers.map(s => s.tokenUuid), [near.token.uuid, far.token.uuid]);
    assert.equal(await flee.takeFleeStrike(card, 1), null, "out-of-range linked token cannot borrow the other token's range");
    assert.equal(card.getFlag("smt-rpg", "fleeStrikes").strikers[1].taken, false);
    const checkNear = await flee.takeFleeStrike(card, 0);
    assert.equal(checkNear.getFlag("smt-rpg", "checkData").actorTokenUuid, near.token.uuid);
    far.token.x = 0;
    const checkFar = await flee.takeFleeStrike(card, 1);
    assert.equal(checkFar.getFlag("smt-rpg", "checkData").actorTokenUuid, far.token.uuid);
    assert.equal(checkFar.getFlag("smt-rpg", "checkData").noCounter, true);
    const { finalizeAttackCheck } = await import("../module/helpers/combat-sequence.mjs");
    await finalizeAttackCheck(checkFar);
    const attack = posted.find(m => m.getFlag("smt-rpg", "attackData")?.checkMessageId === checkFar.id);
    assert.equal(attack?.getFlag("smt-rpg", "attackData").attackerTokenUuid, far.token.uuid);
  } finally {
    game.settings.get = get; game.messages = messages; globalThis.fromUuidSync = resolveUuid;
  }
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
// p.70 gives the strike at the fumble, in that combat and round: an offer left open
// after the combat ends or a round passes is gone.
await check("an offer expires with its combat or round", async () => {
  posted.length = 0;
  const { runner } = fight(fumble);
  game.combat.id = "c1"; game.combat.round = 2;
  await flee.attemptFlee(runner);
  const card = posted.find(m => m.getFlag("smt-rpg", "fleeStrikes"));
  const made = [];
  const strike = async foe => { made.push(foe.id); return { id: "x" + foe.id }; };
  const saved = game.combat;
  const warned = [], warn = ui.notifications.warn;
  ui.notifications.warn = m => warned.push(m);
  try {
    game.combat = null;
    await flee.takeFleeStrike(card, 0, { strike });
    game.combat = { ...saved, round: 3 };
    await flee.takeFleeStrike(card, 0, { strike });
  } finally { game.combat = saved; ui.notifications.warn = warn; }
  assert.deepEqual(made, []);
  // An expired offer says so instead of doing nothing, and its buttons render disabled.
  assert.deepEqual(warned, ["SMT.Flee.StrikeExpired", "SMT.Flee.StrikeExpired"]);
  assert.equal(typeof flee.fleeOfferOpen, "function");
  assert.equal(flee.fleeOfferOpen(card.getFlag("smt-rpg", "fleeStrikes"), { ...saved, round: 3 }), false);
  assert.equal(flee.fleeOfferOpen(card.getFlag("smt-rpg", "fleeStrikes"), saved), true);
  const hook = readFileSync(new URL("../smt-rpg.mjs", import.meta.url), "utf8");
  assert.match(hook, /fleeOfferOpen\(data, game\.combat\)/);
  // A late click that is refused leaves the button disabled.
  assert.match(hook, /btn\.disabled = !!now\?\.strikers\?\.\[index\]\?\.taken \|\| !stillOpen/);
});
// Each GM client has its own lock, so only the active GM takes an offered strike.
await check("a GM who is not the active GM cannot take a free strike", async () => {
  posted.length = 0;
  const { runner } = fight(fumble);
  await flee.attemptFlee(runner);
  const card = posted.find(m => m.getFlag("smt-rpg", "fleeStrikes"));
  const made = [], warned = [], warn = ui.notifications.warn, users = game.users;
  ui.notifications.warn = m => warned.push(m);
  game.users = { activeGM: { isSelf: false } };
  try { await flee.takeFleeStrike(card, 0, { strike: async foe => { made.push(foe.id); return { id: "x" }; } }); }
  finally { game.users = users; ui.notifications.warn = warn; }
  assert.deepEqual([made, warned], [[], ["SMT.Flee.ActiveGMOnly"]]);
  assert.equal(card.getFlag("smt-rpg", "fleeStrikes").strikers[0].taken, false);
});
// An offer whose round passes while its claim is written does not strike.
await check("a strike whose round passes during its claim does not happen", async () => {
  posted.length = 0;
  const { runner } = fight(fumble);
  await flee.attemptFlee(runner);
  const card = posted.find(m => m.getFlag("smt-rpg", "fleeStrikes"));
  const made = [], saved = game.combat, setFlag = card.setFlag;
  card.setFlag = async function (...args) { game.combat = { ...saved, round: (saved.round ?? 0) + 1 }; return setFlag.apply(this, args); };
  try { await flee.takeFleeStrike(card, 0, { strike: async foe => { made.push(foe.id); return { id: "x" }; } }); }
  finally { game.combat = saved; card.setFlag = setFlag; }
  assert.deepEqual(made, []);
});
// The claim is written before the strike: a strike whose bookkeeping failed afterwards
// is not offered again.
await check("a strike made before a failed write is not made twice", async () => {
  posted.length = 0;
  const { runner } = fight(fumble);
  await flee.attemptFlee(runner);
  const card = posted.find(m => m.getFlag("smt-rpg", "fleeStrikes"));
  const made = [];
  const strike = async foe => { made.push(foe.id); return { id: "y" + foe.id }; };
  const setFlag = card.setFlag;
  let writes = 0;
  card.setFlag = async function (...args) { writes++; if (writes === 1) throw new Error("write failed"); return setFlag.apply(this, args); };
  await flee.takeFleeStrike(card, 0, { strike }).catch(() => null);
  card.setFlag = setFlag;
  await flee.takeFleeStrike(card, 0, { strike });
  assert.deepEqual(made, ["foeA"]);
});
await check("fleeStrikeOffer sweep: one untaken entry per identifiable enemy", () => {
  for (let count = 0; count <= 6; count++) {
    const foes = Array.from({ length: count }, (_, i) => ({ tokenUuid: "Token." + i, name: "f" + i }));
    const offer = flee.fleeStrikeOffer("Token.me", [...foes, { name: "no token" }, null]);
    assert.equal(offer.strikers.length, count);
    assert.ok(offer.strikers.every(s => s.taken === false));
  }
});
await check("the offered strike carries p.70's printed Counter exclusion under every ruling", async () => {
  // counterChains: "printed" (default) bars only p.70; "noChains" bars reactions and fumbles too.
  const { suppressesCounter } = await import("../module/helpers/combat.mjs");
  assert.equal(suppressesCounter({ printed: true, reaction: true }, "printed"), true);
  assert.equal(suppressesCounter({ reaction: true }, "printed"), false);
  assert.equal(suppressesCounter({ fumbled: true }, "printed"), false);
  assert.equal(suppressesCounter({ reaction: true }, "noChains"), true);
  assert.equal(suppressesCounter({ fumbled: true }, "noChains"), true);
  assert.equal(suppressesCounter({}, "noChains"), false);
  assert.equal(suppressesCounter({ reaction: true }), false, "default is printed");
});

// A card drawn before its round passed must not keep a live button until someone clicks
// it: each client redraws the open offer cards of that combat when the round moves on or
// the combat ends.
await check("a passed round or ended combat redraws that combat's open offer cards", async () => {
  const card = (id, combatId, taken) => ({ id, flags: { "smt-rpg": { fleeStrikes: { combatId, round: 1, strikers: [{ tokenUuid: "T", taken }] } } },
    getFlag(_s, k) { return this.flags["smt-rpg"][k]; } });
  const shown = new Set(["open", "done", "other"]), redrawn = [];
  const saved = [game.messages, globalThis.ui.chat];
  game.messages = [card("open", "c1", false), card("done", "c1", true), card("other", "c2", false), card("gone", "c1", false)];
  globalThis.ui.chat = { element: { querySelector: sel => [...shown].some(id => sel.includes(`"${id}"`)) ? {} : null },
    updateMessage: async m => { redrawn.push(m.id); } };
  try {
    await flee.refreshFleeCards("c1");
    assert.deepEqual(redrawn, ["open"], "only the shown, open card of that combat");
  } finally { [game.messages, globalThis.ui.chat] = saved; }
  const main = readFileSync(new URL("../smt-rpg.mjs", import.meta.url), "utf8");
  const round = main.slice(main.indexOf('Hooks.on("updateCombat"'));
  assert.match(round.slice(0, 400), /if \("round" in changed\) refreshFleeCards\(combat\.id\)/);
  assert.match(main, /Hooks\.on\("deleteCombat", combat => refreshFleeCards\(combat\.id\)\)/);
});

// A claim the card refused is not a claim: no strike is made on it, however often clicked.
await check("a refused strike claim makes no strike", async () => {
  posted.length = 0;
  const { runner } = fight(fumble);
  await flee.attemptFlee(runner);
  const card = posted.find(m => m.getFlag("smt-rpg", "fleeStrikes"));
  const made = [], warned = [], warn = ui.notifications.warn, setFlag = card.setFlag;
  ui.notifications.warn = m => warned.push(m);
  card.setFlag = async () => undefined;
  const strike = async foe => { made.push(foe.id); return { id: "z" + foe.id }; };
  try { await flee.takeFleeStrike(card, 0, { strike }); await flee.takeFleeStrike(card, 0, { strike }); }
  finally { card.setFlag = setFlag; ui.notifications.warn = warn; }
  assert.deepEqual([made, warned], [[], ["SMT.Write.Refused", "SMT.Write.Refused"]]);
});
// A flee check finished after its turn passed has no outcome: nobody departs and no
// offer is made in the later round (p.70 gives the strikes at the fumble).
await check("a flee check that ends after its turn passed offers no strikes", async () => {
  posted.length = 0;
  const { runner } = fight(fumble);
  Object.assign(game.combat, { id: "c1", round: 1, turn: 0 });
  runner.rollPercentile = async () => { game.combat.round = 2; return fumble; };
  const result = await flee.attemptFlee(runner);
  assert.deepEqual([result, posted.some(m => m.getFlag("smt-rpg", "fleeStrikes"))], [null, false]);
});

// A runner who dies or is put out of action while the flee check (or its Fate prompt)
// is pending does not escape and offers nothing.
for (const outcome of [{ result: 5, isSuccess: true, isCritical: false, isFumble: false }, fumble]) {
  await check(`a runner who dies during the flee check does not depart (${outcome.isFumble ? "fumble" : "success"})`, async () => {
    posted.length = 0;
    const { runner } = fight(outcome);
    const departed = [];
    runner.setFlag = async (_s, k) => { departed.push(k); };
    game.combat.deleteEmbeddedDocuments = async (_t, ids) => { departed.push(...ids); };
    runner.canAct = () => runner.system.hp.value > 0;
    runner.rollPercentile = async () => { runner.system.hp.value = 0; return outcome; };
    const result = await flee.attemptFlee(runner);
    assert.deepEqual([result, departed, posted.length], [null, [], 0]);
  });
}

console.log(`flee-offer: ${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);

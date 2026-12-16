import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

// A player's action that relays to the active GM stops on the GM's client. The reason
// it stopped must reach the player who acted, not only the GM's screen.
let passed = 0, failed = 0;
async function check(name, fn) {
  try { await fn(); passed++; console.log("PASS", name); }
  catch (error) { failed++; console.log("FAIL", name, error.message); }
}

const shown = [], emitted = [];
let receive = null;
const gm = { id: "gm", isGM: true, isSelf: true, active: true };
const player = { id: "pl", isGM: false, isSelf: false, active: true };
const away = { id: "away", isGM: false, isSelf: false, active: false };
const stranger = { id: "other", isGM: false, isSelf: false, active: true };
const list = [gm, player, away, stranger];
const users = Object.assign(list, { get: id => list.find(u => u.id === id), activeGM: gm });
globalThis.ui = { notifications: { warn: m => shown.push(m) } };
globalThis.game = { user: gm, users, i18n: { localize: k => `L:${k}`, format: (k, d) => `F:${k}:${JSON.stringify(d)}` },
  socket: { emit: (name, packet, options) => emitted.push({ name, packet, options }), on: (_n, fn) => { receive = fn; } } };
const actor = { testUserPermission: (u, level) => level === "OWNER" && ["pl", "away"].includes(u.id) };

const { warnActing } = await import("../module/helpers/notify.mjs");
const socket = await import("../module/helpers/socket.mjs");
socket.registerRelay();

await check("the acting character's logged-in players are told, and the GM still sees it", async () => {
  shown.length = 0; emitted.length = 0;
  warnActing(actor, "SMT.Combat.ActionTurnPassed");
  assert.deepEqual(shown, ["L:SMT.Combat.ActionTurnPassed"]);
  assert.equal(emitted.length, 1);
  assert.equal(emitted[0].name, "system.smt-rpg");
  assert.deepEqual(emitted[0].packet, { type: "notify", key: "SMT.Combat.ActionTurnPassed" });
  assert.deepEqual(emitted[0].options, { recipients: ["pl"] });
});

// A message with values (a cost, a skill name) carries them; the player's client
// formats it. A player's own client runs its own actions and forwards nothing.
await check("format data travels, and only a GM's client forwards", async () => {
  shown.length = 0; emitted.length = 0;
  warnActing(actor, "SMT.Warnings.InsufficientResource", { resource: "MP", cost: 3 });
  assert.deepEqual(emitted[0].packet, { type: "notify", key: "SMT.Warnings.InsufficientResource", data: { resource: "MP", cost: 3 } });
  shown.length = 0;
  await receive(emitted[0].packet, "gm");
  assert.deepEqual(shown, ['F:SMT.Warnings.InsufficientResource:{"resource":"MP","cost":3}']);
  shown.length = 0;
  await receive({ type: "notify", key: "SMT.Warnings.InsufficientResource", data: { resource: { nested: 1 } } }, "gm");
  assert.equal(shown.length, 0, "only flat text and number values are formatted");
  emitted.length = 0; game.user = player;
  try { warnActing(actor, "SMT.Warnings.NoTargets"); } finally { game.user = gm; }
  assert.equal(emitted.length, 0);
});

await check("nobody else to tell sends nothing", async () => {
  shown.length = 0; emitted.length = 0;
  warnActing({ testUserPermission: () => false }, "SMT.Warnings.ActionUnavailable");
  assert.equal(shown.length, 1); assert.equal(emitted.length, 0);
});

await check("a player's client shows a GM's notice and ignores anyone else's", async () => {
  shown.length = 0;
  await receive({ type: "notify", key: "SMT.Combat.ActionTurnPassed" }, "gm");
  assert.deepEqual(shown, ["L:SMT.Combat.ActionTurnPassed"]);
  await receive({ type: "notify", key: "SMT.Combat.ActionTurnPassed" }, "other");
  await receive({ type: "notify", key: "<b>not a key</b>" }, "gm");
  assert.equal(shown.length, 1);
});

// A relayed action whose write is refused throws on the GM's client. The player who
// asked and the GM are both told, including when the GM clicked.
await check("a refused relayed write is reported to whoever asked", async () => {
  const { WriteRefused } = await import("../module/helpers/write-check.mjs");
  shown.length = 0; emitted.length = 0;
  socket.reportRelayFailure(new WriteRefused("x"), player);
  assert.deepEqual(shown, ["L:SMT.Write.Refused"]);
  assert.deepEqual(emitted.map(e => [e.packet, e.options]), [[{ type: "notify", key: "SMT.Write.Refused" }, { recipients: ["pl"] }]]);
  shown.length = 0; emitted.length = 0;
  socket.reportRelayFailure(new WriteRefused("x"), gm);
  assert.deepEqual(shown, ["L:SMT.Write.Refused"]); assert.equal(emitted.length, 0, "the GM's own request is told once, locally");
  shown.length = 0;
  socket.reportRelayFailure(new Error("other"), player);
  assert.equal(shown.length, 0, "other failures stay in the console");
  const source = readFileSync(new URL("../module/helpers/socket.mjs", import.meta.url), "utf8");
  const receiver = source.slice(source.indexOf("export function registerRelay"), source.indexOf("export function isResponsibleClient"));
  assert.ok(receiver.includes("reportRelayFailure(error, sender)"), "the receiver reports it");
  const relayed = source.slice(source.indexOf("export async function runRelayed("), source.indexOf("export async function runRelayed(") + 700);
  const local = source.slice(source.indexOf("async function runLocal("), source.indexOf("async function runLocal(") + 400);
  assert.ok(relayed.includes("runLocal(action, data") && local.includes("reportRelayFailure("), "a GM's local relay reports it");
});

// The action paths that can run on the GM for a player's character use the helper at
// the points where an action stops because its turn passed or its actor cannot act.
await check("the turn-passed and cannot-act stops tell the acting player", () => {
  const files = ["module/documents/actor.mjs", "module/documents/item.mjs", "module/helpers/combat-sequence.mjs",
    "module/helpers/combat.mjs", "module/helpers/flee.mjs"];
  for (const file of files) {
    const source = readFileSync(new URL(`../${file}`, import.meta.url), "utf8");
    const bare = source.match(/notifications\.warn\(game\.i18n\.localize\("SMT\.(Combat\.ActionTurnPassed|Warnings\.ActionUnavailable)"\)\)/g) ?? [];
    assert.deepEqual(bare, [], `${file} still warns only locally`);
  }
});

// Every warning in the action paths a player's click can run on the GM's client names
// the acting character, so it reaches that character's player.
await check("relayed action paths warn through the acting character", () => {
  const bodies = [
    ["module/documents/actor.mjs", "async _spendAction(", "\n  async "],
    ["module/documents/item.mjs", "  async use(options = {}) {", "\n  async "],
    ["module/documents/item.mjs", "  async _heal(", "\n  async "],
    ["module/documents/item.mjs", "  async _payCostAgain(", "\n  async _castBuff("],
    ["module/documents/item.mjs", "  async _executeConsumable(", "\n  async _getAllyTargets("],
    ["module/helpers/combat-sequence.mjs", "export function resolveAttackPlan(", "\nexport async function sequenceHasPending"],
    ["module/helpers/combat-sequence.mjs", "export async function advanceAttackSequence(", "\nexport async function finishSequencesOfCombat("],
    ["module/helpers/combat.mjs", "export async function performBasicStrike(", "\nexport "],
    ["module/helpers/flee.mjs", "export async function attemptFlee(", "\nexport "],
    ["module/helpers/gear.mjs", "export async function reloadWeapon(", "\nexport async function promptItemMultiAction("]
  ];
  for (const [file, start, end] of bodies) {
    const source = readFileSync(new URL(`../${file}`, import.meta.url), "utf8").replace(/\r\n/g, "\n");
    const from = source.indexOf(start);
    assert.ok(from >= 0, `${file}: ${start}`);
    const to = source.indexOf(end, from + start.length);
    const body = source.slice(from, to < 0 ? undefined : to);
    const bare = body.split("\n").filter(line => line.includes("ui.notifications.warn(") && !line.includes("NoActiveGM"));
    assert.deepEqual(bare, [], `${file} ${start.trim()}`);
  }
  const talk = readFileSync(new URL("../module/helpers/negotiation.mjs", import.meta.url), "utf8");
  for (const key of ["SMT.Talk.ItemMissing", "SMT.Party.CannotAfford", "SMT.Talk.CannotPayHP", "SMT.Party.CapReached", "SMT.Talk.SupportUnavailable"]) {
    const calls = talk.match(new RegExp(`warn\\("${key.replace(/\./g, "\\.")}"(, [^)]+)?\\)`, "g")) ?? [];
    assert.ok(calls.length && calls.every(call => call.includes(", ")), `${key} names the acting character`);
  }
});

// A player's Fate debit runs in the active GM's queue. When it is refused there for
// want of Fate, or because the write did not land, the player who spent is told too.
await check("a refused Fate spend on the GM tells the spender's player", async () => {
  const { SMT } = await import("../module/config.mjs");
  globalThis.CONFIG = { SMT };
  const { spendFate } = await import("../module/helpers/fate.mjs");
  const payer = { id: "pc", uuid: "Actor.pc", name: "PC", system: { fatePoints: { value: 0 } },
    testUserPermission: actor.testUserPermission, async update() {} };
  shown.length = 0; emitted.length = 0;
  assert.equal(await spendFate(payer, 1), false);
  payer.system.fatePoints.value = 3;
  assert.equal(await spendFate(payer, 1), false);
  assert.deepEqual(emitted.map(e => [e.packet.key, e.options.recipients]),
    [["SMT.FateNoneLeft", ["pl"]], ["SMT.FateNotSpent", ["pl"]]]);
  assert.equal(shown.length, 2, "the GM still sees both");
});
console.log(`Acting notice: ${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);

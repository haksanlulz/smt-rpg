import assert from "node:assert/strict";
let receive, sent = 0;
globalThis.foundry = { utils: { randomID: () => "request" } };
const gm = { id: "gm", isGM: true, isSelf: false }, player = { id: "player", isGM: false };
globalThis.game = { user: player, users: { activeGM: gm, get: id => id === gm.id ? gm : id === player.id ? player : null },
  socket: { on: (_name, callback) => { receive = callback; }, emit: (_name, packet) => {
    sent++;
    queueMicrotask(() => receive({ type: "response", requestId: packet.requestId, userId: "gm", result: false }, player.id));
    queueMicrotask(() => receive({ type: "response", requestId: packet.requestId, result: "forged string" }, gm.id));
    queueMicrotask(() => receive({ type: "response", requestId: packet.requestId, result: true }, gm.id));
  } }
};
const { registerRelay, runRelayedAwait } = await import("../module/helpers/socket.mjs");
registerRelay();
assert.equal(await runRelayedAwait("himorogiReaction", { actorTokenUuid: "Actor.a", itemId: "item" }), true);
assert.equal(sent, 1);
assert.equal(await runRelayedAwait("himorogiReaction", { actorTokenUuid: "Actor.a", itemId: "item", amount: 999 }), false);
assert.equal(sent, 1);
game.users.activeGM = null;
assert.equal(await runRelayedAwait("himorogiReaction", { actorTokenUuid: "Actor.a", itemId: "item" }), false);
assert.equal(sent, 1);
// A chat-card request from a player waits for the GM's answer, so a refusal can hand
// the card's controls back.
const { runRelayedSettled } = await import("../module/helpers/socket.mjs");
game.users.activeGM = gm;
game.socket.emit = (_name, packet) => { sent++; queueMicrotask(() => receive({ type: "response", requestId: packet.requestId, result: false }, gm.id)); };
assert.equal(await runRelayedSettled("resolveAttack", { messageId: "m", index: 0, skipDodge: true }), false);
assert.equal(sent, 2);
// The active GM's own click runs on its client, and a refused write there must answer
// false too, or the GM's controls stay locked after the warning.
let warned = 0;
const self = { id: "gm", isGM: true, isSelf: true };
game.user = self; game.users.activeGM = self;
game.i18n = { localize: key => key };
globalThis.ui = { notifications: { warn: () => { warned++; } } };
game.messages = { get: () => { throw new Error("SMT.Write.Refused"); } };
const consoleError = console.error; console.error = () => {};
try { assert.equal(await runRelayedSettled("resolveAttack", { messageId: "m", index: 0, skipDodge: true }), false); }
finally { console.error = consoleError; }
assert.equal(warned, 1);
assert.equal(sent, 2);
console.log("11 passed, 0 failed");

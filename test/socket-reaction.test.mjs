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
console.log("6 passed, 0 failed");

import assert from "node:assert/strict";
import { SMT } from "../module/config.mjs";
globalThis.CONFIG = { SMT };
let saved = {}, writes = 0;
globalThis.game = { user: { isGM: true }, actors: [], packs: new Map(), settings: {
  get: () => saved, set: async (_scope, _key, state) => { saved = structuredClone(state); writes++; }
} };
globalThis.foundry = { utils: { randomID: () => `card${writes}` } };
const p = await import("../module/helpers/party.mjs");
let passed = 0;
const eq = (a,b) => { assert.deepEqual(a,b); passed++; };
const actor = { name: "Example", type: "demon", system: { level: 4, exp: 777, macca: 100, strength: 8, clan: "fairy" },
  toObject() { return { name: this.name, type: this.type, system: this.system, items: [{ name: "Skill", type: "skill", system: {} }, { name: "Item", type: "consumable", system: { quantity: 3 } }] }; } };
const card = await p.addDemonCard(actor, { starter: false });
eq(p.partyState().cards.length, 1);
eq(card.actorData.system.exp, 0);
eq(card.actorData.items.length, 1);
await p.recordDemonCard(card.id);
await p.consumeDemonCards([card.id]);
eq(p.partyState().cards.length, 0);
const payer = { system: { macca: 1000 }, update: async updates => { payer.system.macca = updates["system.macca"]; } };
const rebuilt = await p.reconstructCard("example", payer);
eq(rebuilt.actorData.system.strength, 8);
eq(payer.system.macca, 600);
await p.recordDemonCard(rebuilt.id);
await p.consumeDemonCards([rebuilt.id]);
await assert.rejects(() => p.reconstructCard("example", payer)); passed++;
await p.advancePartyCycle();
eq(!!await p.reconstructCard("example", payer), true);
eq(p.reconstructionPrice(4), 400);
eq(p.reconstructionPrice(20), 8000);
await assert.rejects(() => p.consumeDemonCards(["missing"])); passed++;
eq(p.partyState().cards.length, 1);
const renamed = { ...actor, name: "Renamed character", getFlag: (_s,k) => k === "sourceStatblock" ? { name: "Example" } : undefined };
eq(p.speciesKey(renamed), "example");
const boss = { ...actor, system: { ...actor.system, isBoss: true, strength: 40 } };
const ordinary = { ...actor, system: { ...actor.system, isBoss: false, strength: 2 } };
game.packs.set("world.smt-demons", { getIndex: async () => [{ _id: "boss", name: "Example" }, { _id: "normal", name: "Example" }],
  getDocument: async id => id === "boss" ? boss : ordinary });
const starter = await p.addDemonCard(renamed);
eq(starter.actorData.system.strength, 2);

// A fusion can finish writing its ingredient cards before its caller sees an
// error. Only the persisted party state tells the caller whether to roll back.
const saveParty = game.settings.set;
const rejectedWrite = new Error("party write rejected");
game.settings.set = async () => { throw rejectedWrite; };
await assert.rejects(p.consumeDemonCards([starter.id]), error => error === rejectedWrite);
eq(p.partyState().cards.some(card => card.id === starter.id), true);
game.settings.set = async (...args) => {
  await saveParty(...args);
  throw new Error("party write acknowledgement lost");
};
const consumed = await p.consumeDemonCards([starter.id]);
eq(consumed.map(card => card.id), [starter.id]);
eq(p.partyState().cards.some(card => card.id === starter.id), false);
game.settings.set = saveParty;
await assert.rejects(p.consumeDemonCards([starter.id]), /CardMissing/);
passed++;

// The next fusion must not see the first fusion's partly restored actor.
const order = [];
const first = p.changeParty(() => { throw rejectedWrite; }, {
  onError: async () => {
    await new Promise(resolve => setImmediate(resolve));
    order.push("actor restored");
  }
});
const second = p.changeParty(() => order.push("next operation"));
await assert.rejects(first, error => error === rejectedWrite);
await second;
eq(order, ["actor restored", "next operation"]);
console.log(`${passed} passed, 0 failed`);

// p.34: "Fiends cannot hold onto Gear, nor can they use armor or weapons." Every entry
// that puts an owned item on an actor refuses gear for a fiend; demons still carry it.
import assert from "node:assert/strict";
import { SMT } from "../module/config.mjs";
globalThis.CONFIG = { SMT };
Math.clamp ??= (value, min, max) => Math.min(Math.max(value, min), max);
const warnings = [];
globalThis.Actor = class { async _preCreate() {} };
globalThis.Item = class { async _preCreate() {} };
globalThis.game = { user: { isGM: true, id: "gm" }, combat: null, packs: new Map(),
  i18n: { localize: k => k, format: k => k }, settings: { get: () => ({ memberIds: [] }) } };
globalThis.ui = { notifications: { warn: k => warnings.push(k), info() {}, error() {} } };
globalThis.foundry = { utils: { escapeHTML: s => String(s), randomID: () => "r", deepClone: structuredClone } };
globalThis.ChatMessage = { getSpeaker: () => ({}), create: async () => ({}) };
globalThis.canvas = { scene: null };

const gear = await import("../module/helpers/gear.mjs");
const { default: SMTItem } = await import("../module/documents/item.mjs");
const { default: SMTActor } = await import("../module/documents/actor.mjs");
const { executeItemTransfer, executePickup } = await import("../module/helpers/inventory-transfer.mjs");
const { tradeItem } = await import("../module/helpers/item-trade.mjs");

let passed = 0, failed = 0;
async function test(name, fn) {
  try { await fn(); passed++; } catch (e) { failed++; console.error(`FAIL ${name}: ${e.message}`); }
}
const ACTORS = ["fiend", "demon", "human", "npc"], ITEMS = ["gear", "consumable", "magatama", "skill"];

await test("p.34 only a fiend holding gear is refused, across every actor and item type", () => {
  const refusal = gear.gearHoldRefusal ?? (() => { throw new Error("gearHoldRefusal missing"); });
  for (const a of ACTORS) for (const i of ITEMS) assert.equal(refusal(a, i), a === "fiend" && i === "gear" ? "SMT.Gear.FiendCannotHold" : null, `${a}/${i}`);
});
await test("p.34 owned-item creation on a fiend refuses gear; other pairs pass", async () => {
  for (const a of ACTORS) for (const i of ITEMS) {
    const item = Object.assign(Object.create(SMTItem.prototype), { parent: { type: a }, type: i });
    const result = await item._preCreate({}, {}, {});
    assert.equal(result === false, a === "fiend" && i === "gear", `${a}/${i}`);
  }
  assert.ok(warnings.includes("SMT.Gear.FiendCannotHold"));
});
await test("p.34 a fiend created with embedded gear keeps everything except the gear", async () => {
  for (const type of ACTORS) {
    const rows = ITEMS.map(t => ({ name: t, type: t }));
    const actor = Object.assign(Object.create(SMTActor.prototype), { type, _source: { items: rows },
      updateSource(changes) { this._source = { ...this._source, ...changes }; } });
    await actor._preCreate({}, {}, {});
    assert.deepEqual(actor._source.items.map(r => r.type), type === "fiend" ? ITEMS.filter(t => t !== "gear") : ITEMS, type);
  }
});

function person(type) {
  const a = { id: type, name: type, type, isOwner: true, system: { macca: 500, actionLedger: {}, hp: { value: 10 }, ailment: "none" },
    items: [], created: 0, getActiveTokens: () => [], canAct: () => true, async spendAction() { return true; },
    async update() {}, async createEmbeddedDocuments(_t, rows) { a.created += rows.length; return rows.map(r => ({ ...r, id: "new" })); },
    async deleteEmbeddedDocuments() {} };
  a.items.get = id => a.items.find(i => i.id === id);
  return a;
}
await test("p.34 giving or throwing gear to a fiend refuses before any action or write", async () => {
  for (const kind of ["give", "throw"]) {
    const giver = person("human"), fiend = person("fiend");
    const sword = { id: "sword", name: "Sword", type: "gear", system: { equipped: false }, toObject: () => ({ name: "Sword", type: "gear", system: {} }) };
    giver.items.push(sword);
    assert.equal(await executeItemTransfer({ giver, receiver: fiend, itemId: "sword", kind }), false);
    assert.equal(fiend.created, 0); assert.equal(giver.items.length, 1);
  }
});
await test("p.34 a fiend cannot pick gear up off the ground", async () => {
  const fiend = person("fiend");
  const scene = { id: "s", flags: { droppedItems: [{ id: "g", itemData: { name: "Sword", type: "gear", system: {} } }] },
    getFlag(_s, key) { return this.flags[key]; }, async setFlag(_s, key, value) { this.flags[key] = value; } };
  assert.equal(await executePickup({ actor: fiend, scene, groundId: "g" }), false);
  assert.equal(fiend.created, 0); assert.equal(scene.flags.droppedItems.length, 1);
});
await test("p.34 the Junk Shop will not sell gear to a fiend, and keeps the macca", async () => {
  const fiend = person("fiend");
  game.packs = new Map([["world.smt-gear", { documentName: "Item", visible: true,
    getDocument: async () => ({ toObject: () => ({ name: "Sword", type: "gear", system: { price: 100, sellPrice: 50 } }) }) }]]);
  assert.equal(await tradeItem({ actor: fiend, mode: "buy", packId: "world.smt-gear", itemId: "x", approved: true }), false);
  assert.equal(fiend.created, 0); assert.equal(fiend.system.macca, 500);
});
await test("p.34 combat loot goes to the first recipient who can hold it, for every party order", async () => {
  const { lootStash } = await import("../module/helpers/rewards.mjs");
  const loot = [{ name: "Sword", type: "gear" }, { name: "Bead", type: "consumable" }];
  for (const order of [["fiend", "human", "demon"], ["fiend", "fiend"], ["human", "fiend"], ["demon", "fiend"], []]) {
    const recipients = order.map((type, i) => ({ id: `${i}`, type }));
    const { holders, loot: given } = lootStash(recipients, loot);
    const expected = recipients.find(r => r.type !== "fiend") ?? recipients[0];
    assert.deepEqual(holders, expected ? [expected] : [], order.join());
    if (expected) assert.deepEqual(given.map(i => i.type), expected.type === "fiend" ? ["consumable"] : ["gear", "consumable"]);
  }
  assert.deepEqual(lootStash([{ id: "0", type: "fiend" }], [{ type: "consumable" }]).holders.map(h => h.type), ["fiend"]);
});

console.log(`fiend-gear: ${passed} passed, ${failed} failed`);
if (failed) process.exit(1);

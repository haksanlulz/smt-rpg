// Rag's Jewelry (pp.120-121): the exchange-list parser over synthetic word pages (the
// repo ships no book data), and the exchange itself through document stand-ins.
import assert from "node:assert/strict";
import { SMT } from "../module/config.mjs";
globalThis.CONFIG = { SMT };
let settings = {};
const warnings = [];
globalThis.game = { user: { isGM: true }, i18n: { localize: k => k, format: k => k },
  settings: { get: (_scope, key) => settings[key], set: async (_scope, key, value) => {
    if (settings.failPartySave) throw Error("save"); settings[key] = structuredClone(value); } }, packs: new Map() };
const cards = () => settings.partyState?.cards ?? [];
globalThis.ui = { notifications: { warn: k => warnings.push(k) } };
globalThis.foundry = { utils: { escapeHTML: s => String(s), randomID: () => `r${Math.random().toString(36).slice(2, 10)}` } };
globalThis.ChatMessage = { getSpeaker: () => ({}), create: async () => ({}) };
const createdActors = [];
globalThis.Actor = { implementation: { create: async data => {
  const doc = { ...structuredClone(data), id: `actor${createdActors.length}`, deleted: false,
    system: { ...structuredClone(data.system), hp: { value: 1, max: 77 }, mp: { value: 1, max: 33 } },
    async update(changes) { for (const [k, v] of Object.entries(changes)) { const [, f, g] = k.split("."); doc.system[f][g] = v; } },
    async delete() { doc.deleted = true; } };
  createdActors.push(doc); return doc;
} } };

let parse = {}, svc = {}, plan = {};
try { parse = await import("../module/importer/exchange-parse.mjs"); } catch {}
try { svc = await import("../module/helpers/shop-services.mjs"); } catch {}
try { plan = await import("../module/importer/import-plan.mjs"); } catch {}
const need = (mod, name) => mod[name] ?? (() => { throw new Error(`${name} missing`); });

let passed = 0, failed = 0;
async function test(name, fn) {
  try { await fn(); passed++; } catch (e) { failed++; console.error(`FAIL ${name}: ${e.message}`); }
}

// --- synthetic pages laid out like pp.120-121, with invented values -----------------
const GEMS = ["Alpha", "Beta", "Gamma", "Delta"];
function pages({ ragRows = 15, demonRows = 20, jitter = 0.4 } = {}) {
  const p120 = [], p121 = [];
  // left-column prose that must stay out of the list
  p120.push([40.5, 118.3, "Skill"], [57.6, 118.3, "Recording:"], [98.1, 118.3, "200"], [235.0, 193.1, "rather"]);
  p120.push([287.5, 87.6, "Item"], [310.7, 87.6, "Name"], [352.4, 87.6, "Necessary"], [404.2, 87.6, "Gems"]);
  for (let i = 0; i < ragRows; i++) {
    const y = 103 + i * 15.3;
    p120.push([280.9, y + jitter, `Widget${String.fromCharCode(65 + i)}`], [310.0, y + jitter, "Box"]);
    p120.push([352.4, y, GEMS[i % 4]], [380.0, y, `x${1 + (i % 3)},`], [392.0, y, GEMS[(i + 1) % 4]], [420.0, y, "x1"]);
  }
  const table = (page, title, titleY, dx, names) => {
    page.push([209.0 + dx, titleY, title], [252.2 + dx, titleY, "EXCHANGE"], [302.1 + dx, titleY, "TABLE"]);
    const hy = titleY + 15.8, head = [["Kind", 51.7], ["LV", 102.2], ["St", 124.0], ["Ma", 141.4], ["Vi", 162.8],
      ["Ag", 180.7], ["Lu", 200.6], ["Skills", 218.7], ["Possessed", 242.4], ["Gems", 372.4], ["Needed", 397.6]];
    for (const [text, x] of head) page.push([x + dx, hy, text]);
    for (let i = 0; i < demonRows; i++) {
      const y = hy + 13.4 + i * 14.2, n = Math.floor(i / 5);
      page.push([43.7 + dx, y - jitter, names[n % names.length]], [103.5 + dx, y, String(10 + i)]);
      [5, 6, 7, 8, 9].forEach((v, s) => page.push([[124.8, 144.2, 164.8, 184.1, 203.8][s] + dx, y, String(v + (i % 2))]));
      page.push([218.7 + dx, y, "Spellone,"], [250.0 + dx, y, "Spell"], [270.0 + dx, y, "Two"]);
      if (i % 2) page.push([290.0 + dx, y, ",Third"]);
      page.push([372.4 + dx, y, "Alpha"], [391.6 + dx, y, "x1,"], [400.8 + dx, y, "Beta"], [420.2 + dx, y, `x${1 + (i % 3)}`]);
    }
  };
  table(p120, "ELEMENT", 353.1, 0, ["Ignis", "Aqua", "Ventus", "Terra"]);
  table(p121, "MITAMA", 199.1, 5, ["Ruber", "Viridis", "Caeruleus", "Flavus"]);
  p120.push([31.3, 680.5, "120"]); p121.push([498.1, 680.5, "121"]);
  return { 122: p120, 123: p121 };
}

await test("pp.120-121 every list parses row by row from its own header", () => {
  const { exchange, errs } = need(parse, "parseGemExchange")(pages());
  assert.deepEqual(errs, []);
  assert.equal(exchange.rag.length, 15);
  assert.deepEqual(exchange.rag[0], { item: "WidgetA Box", gems: [{ name: "Alpha", count: 1 }, { name: "Beta", count: 1 }] });
  assert.deepEqual(exchange.rag[4].gems, [{ name: "Alpha", count: 2 }, { name: "Beta", count: 1 }]);
  for (const [kind, names] of [["element", ["Ignis", "Aqua", "Ventus", "Terra"]], ["mitama", ["Ruber", "Viridis", "Caeruleus", "Flavus"]]]) {
    const rows = exchange[kind];
    assert.equal(rows.length, 20);
    rows.forEach((row, i) => {
      assert.equal(row.name, names[Math.floor(i / 5)]); assert.equal(row.level, 10 + i);
      assert.deepEqual(row.stats, { strength: 5 + (i % 2), magic: 6 + (i % 2), vitality: 7 + (i % 2), agility: 8 + (i % 2), luck: 9 + (i % 2) });
      assert.deepEqual(row.skills, i % 2 ? ["Spellone", "Spell Two", "Third"] : ["Spellone", "Spell Two"]);
      assert.deepEqual(row.gems, [{ name: "Alpha", count: 1 }, { name: "Beta", count: 1 + (i % 3) }]);
    });
  }
});
await test("pp.120-121 a short or missing table refuses the import", () => {
  const p = need(parse, "parseGemExchange");
  assert.ok(p({}).errs.length >= 3);
  assert.ok(p(pages({ ragRows: 14 })).errs.some(e => e.includes("Rag")));
  assert.ok(p(pages({ demonRows: 19 })).errs.some(e => e.includes("element")));
});
await test("the import reads pp.120-121 and its gate includes the exchange lists", () => {
  const indices = need(plan, "importPageIndices")();
  assert.ok(indices.includes(122) && indices.includes(123));
  const { characterOptions, errs } = need(plan, "parseAndVerify")(pages());
  assert.equal(characterOptions.gemExchange.rag.length, 15);
  assert.ok(!errs.some(e => /Rag|exchange/.test(e)));
});

// --- gem accounting ----------------------------------------------------------------
await test("shortfall is exactly what is missing, for every holding and price", () => {
  const shortfall = need(svc, "gemShortfall");
  for (let a = 0; a <= 4; a++) for (let b = 0; b <= 4; b++) for (let needA = 1; needA <= 3; needA++) for (let needB = 0; needB <= 3; needB++) {
    const holdings = new Map([["alpha", { count: a }], ["beta", { count: b }]]);
    const price = [{ name: "Alpha", count: needA }, ...(needB ? [{ name: "Beta", count: needB }] : [])];
    const expected = [...(a < needA ? [{ name: "Alpha", count: needA - a }] : []), ...(b < needB ? [{ name: "Beta", count: needB - b }] : [])];
    assert.deepEqual(shortfall(holdings, price), expected);
  }
});

// --- exchanges on documents ----------------------------------------------------------
let serial = 0;
// Foundry's Collection iterates its values, not [key, value] pairs.
class Collection extends Map { [Symbol.iterator]() { return this.values(); } filter(fn) { return [...this.values()].filter(fn); } }
function holder(gems) {
  const a = { id: "pc", name: "PC", type: "human", ownership: { default: 0, player: 3 }, items: new Collection(),
    async createEmbeddedDocuments(_t, rows, options = {}) { if (a.failCreate) throw Error("fail"); return rows.map(row => add(row, options.keepId)); },
    async deleteEmbeddedDocuments(_t, ids) { for (const id of ids) a.items.delete(id); } };
  function add(row, keepId = false) {
    const item = structuredClone(row); item.id = keepId && row.id ? row.id : `i${++serial}`;
    item.update = async changes => { if (a.failGemUpdate) throw Error("gem"); item.system.quantity = changes["system.quantity"]; };
    item.delete = async () => { a.items.delete(item.id); };
    item.toObject = () => ({ id: item.id, name: item.name, type: item.type, system: structuredClone(item.system) });
    a.items.set(item.id, item); return item;
  }
  for (const [name, quantity] of Object.entries(gems)) add({ name, type: "consumable", system: { consumableType: "gem", quantity } });
  return a;
}
const count = (a, name) => [...a.items.values()].filter(i => i.name === name).reduce((s, i) => s + i.system.quantity, 0);
function packs() {
  const pack = (documentName, docs) => ({ documentName, visible: true,
    getIndex: async () => new Map(docs.map(d => [d._id, { _id: d._id, name: d.name, type: d.type }])),
    getDocument: async id => { const d = docs.find(x => x._id === id); return d && { ...d, toObject: () => structuredClone(d) }; } });
  game.packs = new Map([
    ["world.smt-gear", pack("Item", [{ _id: "w", name: "WidgetA Box", type: "consumable", system: { quantity: 9 } }])],
    ["world.smt-skills", pack("Item", ["Spellone", "Spell Two", "Third"].map((name, i) => ({ _id: `s${i}`, name, type: "skill", system: {} })))],
    ["world.smt-demons", pack("Actor", [{ _id: "d", name: "Ignis", type: "demon",
      system: { level: 1, strength: 1, magic: 1, vitality: 1, agility: 1, luck: 1 },
      items: [{ _id: "old", name: "Old Skill", type: "skill", system: {} }, { _id: "g", name: "Trinket", type: "consumable", system: {} }] }])]
  ]);
}
settings = { characterOptions: { gemExchange: parse.parseGemExchange?.(pages()).exchange } };

await test("p.120 Rag trades the listed gems for the item, and only then", async () => {
  packs();
  const a = holder({ Alpha: 1, Beta: 1 });
  assert.equal(await need(svc, "exchangeGems")({ actor: a, kind: "rag", index: 0, approved: true }), true);
  assert.equal(count(a, "Alpha"), 0); assert.equal(count(a, "Beta"), 0); assert.equal(count(a, "WidgetA Box"), 1);
  assert.equal(await svc.exchangeGems({ actor: a, kind: "rag", index: 0, approved: true }), false, "no gems left");
  assert.equal(count(a, "WidgetA Box"), 1);
});
await test("p.120 an Element exchange adds the row's demon to the party's demon cards", async () => {
  packs(); settings.partyState = { memberIds: [], cards: [] };
  const a = holder({ Alpha: 2, Beta: 5 });
  assert.equal(await need(svc, "exchangeGems")({ actor: a, kind: "element", index: 3, approved: true }), true);
  assert.equal(createdActors.length, 0, "no stray world actor: fusion takes its ingredients from cards");
  assert.equal(cards().length, 1);
  const card = cards()[0], demon = card.actorData;
  assert.equal(card.name, "Ignis"); assert.equal(card.ownerId, "pc"); assert.equal(demon.system.level, 13);
  assert.deepEqual([demon.system.strength, demon.system.magic, demon.system.vitality, demon.system.agility, demon.system.luck], [6, 7, 8, 9, 10]);
  assert.deepEqual(demon.items.filter(i => i.type === "skill").map(i => i.name), ["Spellone", "Spell Two", "Third"]);
  assert.equal(count(a, "Alpha"), 1); assert.equal(count(a, "Beta"), 4);
});
await test("a full card case refuses the Element and keeps the gems", async () => {
  packs(); settings.partyState = { memberIds: [], cards: Array.from({ length: CONFIG.SMT.party.cardLimit }, (_, i) => ({ id: `c${i}`, name: "x", species: "x", actorData: {} })) };
  const a = holder({ Alpha: 2, Beta: 5 });
  assert.equal(await svc.exchangeGems({ actor: a, kind: "element", index: 3, approved: true }), false);
  assert.equal(cards().length, CONFIG.SMT.party.cardLimit);
  assert.equal(count(a, "Alpha"), 2); assert.equal(count(a, "Beta"), 5);
});
await test("a failed gem payment takes back the card Rag handed over", async () => {
  packs(); settings.partyState = { memberIds: [], cards: [] };
  const a = holder({ Alpha: 2, Beta: 5 }); a.failGemUpdate = true;
  assert.equal(await need(svc, "exchangeGems")({ actor: a, kind: "element", index: 0, approved: true }), false);
  assert.equal(cards().length, 0);
});
await test("a payment that fails on its second gem gives back the first", async () => {
  packs(); settings.partyState = { memberIds: [], cards: [] };
  // Row 0 costs Alpha x1 and Beta x1; Alpha is a whole stack (deleted), Beta fails.
  const a = holder({ Alpha: 1, Beta: 3 }); a.failGemUpdate = true;
  assert.equal(await svc.exchangeGems({ actor: a, kind: "rag", index: 0, approved: true }), false);
  assert.equal(count(a, "Alpha"), 1, "the Alpha taken first is given back");
  assert.equal(count(a, "Beta"), 3);
  assert.equal(count(a, "WidgetA Box"), 0);
  // A failed gem trade warns that the gems were returned.
  assert.equal(warnings.at(-1), "SMT.Services.GemsReturned");
});
await test("a gem whose removal a hook refuses is not counted as paid", async () => {
  packs(); settings.partyState = { memberIds: [], cards: [] };
  const a = holder({ Alpha: 1, Beta: 3 });
  // Foundry returns without the deletion when a hook refuses it.
  a.deleteEmbeddedDocuments = async () => [];
  assert.equal(await svc.exchangeGems({ actor: a, kind: "rag", index: 0, approved: true }), false);
  assert.equal(count(a, "Alpha"), 1);
  assert.equal(count(a, "Beta"), 3, "the Beta taken is given back");
  assert.equal(count(a, "WidgetA Box"), 0, "nothing is handed over");
});
await test("a Rag item a hook refuses to create keeps the gems and says so", async () => {
  packs(); warnings.length = 0;
  const a = holder({ Alpha: 1, Beta: 1 });
  // Foundry returns no document when a hook refuses the creation.
  a.createEmbeddedDocuments = async () => [];
  assert.equal(await svc.exchangeGems({ actor: a, kind: "rag", index: 0, approved: true }), false);
  assert.equal(count(a, "Alpha"), 1); assert.equal(count(a, "Beta"), 1);
  assert.equal(warnings.at(-1), "SMT.Services.GemsReturned");
});
await test("a skill name is looked up among skills only", async () => {
  packs();
  // A consumable named like a skill sits in an earlier pack.
  const shadow = { documentName: "Item", visible: true,
    getIndex: async () => new Map([["x", { _id: "x", name: "Spellone", type: "consumable" }]]),
    getDocument: async () => ({ _id: "x", name: "Spellone", type: "consumable", system: {}, toObject() { return structuredClone(this); } }) };
  game.packs = new Map([["world.shadow", shadow], ...game.packs]);
  settings.partyState = { memberIds: [], cards: [] };
  const a = holder({ Alpha: 2, Beta: 5 });
  assert.equal(await svc.exchangeGems({ actor: a, kind: "element", index: 3, approved: true }), true);
  assert.deepEqual(cards()[0].actorData.items.map(i => [i.name, i.type]), [["Spellone", "skill"], ["Spell Two", "skill"], ["Third", "skill"]]);
});
await test("unapproved or player exchange, and an absent import, refuse", async () => {
  packs();
  const a = holder({ Alpha: 9, Beta: 9 }), exchange = need(svc, "exchangeGems");
  assert.equal(await exchange({ actor: a, kind: "rag", index: 0, approved: false }), false);
  game.user.isGM = false; assert.equal(await exchange({ actor: a, kind: "rag", index: 0, approved: true }), false); game.user.isGM = true;
  const saved = settings; settings = { characterOptions: {} };
  assert.equal(await exchange({ actor: a, kind: "rag", index: 0, approved: true }), false); settings = saved;
  assert.equal(count(a, "Alpha"), 9);
});

console.log(`gem-exchange: ${passed} passed, ${failed} failed`);
if (failed) process.exit(1);

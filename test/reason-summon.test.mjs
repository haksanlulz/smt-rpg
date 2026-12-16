// Summoning an outer god spends the himorogi's Magatsuhi (p.62: "a PC may use the
// Magatsuhi they've stored up in their himorogi to summon an outer god" ... "That
// quantity is 50,000"). A failed creation returns it.
// `node test/reason-summon.test.mjs` (exit 0 pass, 1 fail).

import assert from "node:assert/strict";
import { SMT } from "../module/config.mjs";
globalThis.CONFIG = { SMT };
let stored = {}, serial = 0, created = [], posted = [];
const fixture = { name: "Vishnu", level: 93, stats: { strength: 20, magic: 20, vitality: 20, agility: 20, luck: 20 }, skills: [] };
globalThis.game = { user: { isGM: true }, i18n: { localize: k => k, format: k => k }, actors: [],
  settings: { get: () => stored, set: async (_s, _k, v) => { stored = structuredClone(v); } },
  packs: new Map([["world.smt-demons", { getDocuments: async () => [{ getFlag: () => structuredClone(fixture) }] }]]) };
globalThis.ui = { notifications: { warn() {}, info() {} } };
globalThis.foundry = { utils: { randomID: () => String(++serial), escapeHTML: s => String(s) } };
globalThis.ChatMessage = { getSpeaker: () => ({}), create: async data => { posted.push(data); return data; } };
globalThis.Actor = { create: async data => { created.push(data.name); return { name: data.name }; } };
const r = await import("../module/helpers/reason.mjs");
const { loadDemonStats } = await import("../module/helpers/compendium.mjs");
const representative = { id: "pc", system: { endorsements: { Example: 200 } } };

let passed = 0, failed = 0;
async function check(name, fn) {
  try { await fn(); passed++; } catch (e) { failed++; console.error("FAIL", name, "\n ", e.message); }
}
const cost = SMT.himorogi.summoningMagatsuhi;
async function himorogiWith(magatsuhi) {
  const h = await r.grantHimorogi();
  stored.himorogi.find(x => x.id === h.id).magatsuhi = magatsuhi;
  return h.id;
}
const magatsuhiOf = id => stored.himorogi.find(x => x.id === id).magatsuhi;

await loadDemonStats({ refresh: true });
await check("p.62: a summon spends 50,000 Magatsuhi; the remainder stays", async () => {
  for (const start of [cost, cost + 1, cost + 12345]) {
    const id = await himorogiWith(start);
    created = [];
    const god = await r.summonOuterGod(representative, id, "Vishnu", { holyGround: true });
    assert.equal(god?.name, "Vishnu");
    assert.deepEqual(created, ["Vishnu"]);
    assert.equal(magatsuhiOf(id), start - cost, `start ${start}`);
  }
});
await check("spending it leaves too little for a second summon", async () => {
  const id = await himorogiWith(cost + 10);
  assert.ok(await r.summonOuterGod(representative, id, "Vishnu", { holyGround: true }));
  created = [];
  assert.equal(await r.summonOuterGod(representative, id, "Vishnu", { holyGround: true }), null);
  assert.deepEqual(created, []);
  assert.equal(magatsuhiOf(id), 10);
});
await check("an unmet condition spends nothing", async () => {
  const id = await himorogiWith(cost - 1);
  assert.equal(await r.summonOuterGod(representative, id, "Vishnu", { holyGround: true }), null);
  assert.equal(magatsuhiOf(id), cost - 1);
  const rich = await himorogiWith(cost);
  assert.equal(await r.summonOuterGod(representative, rich, "Vishnu", { holyGround: false }), null);
  assert.equal(await r.summonOuterGod(representative, rich, "Pixie", { holyGround: true }), null);
  assert.equal(magatsuhiOf(rich), cost);
});
await check("a god that cannot be created returns the Magatsuhi", async () => {
  const id = await himorogiWith(cost);
  assert.equal(await r.summonOuterGod(representative, id, "Shiva", { holyGround: true }), null, "Shiva is not imported here");
  assert.equal(magatsuhiOf(id), cost);
});

console.log(`reason-summon: ${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);

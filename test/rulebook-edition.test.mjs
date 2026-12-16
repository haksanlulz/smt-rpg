// The importer reads every printing of the rulebook: the first printing (v1.0) and
// the corrected printings (v1.1, v1.2). The later printings drop a page, so each
// printed page sits one PDF index earlier, and they reword some statblocks
// ("Weak Elec" for "Elec Weak", slash-joined lists, a fixed Specter level, one more
// price-list item). `node test/rulebook-edition.test.mjs` (exit 0 pass, 1 fail).
import assert from "node:assert/strict";
import { SMT } from "../module/config.mjs";
if (typeof Math.clamp !== "function") Math.clamp = (v, a, b) => Math.min(Math.max(v, a), b);
globalThis.CONFIG = { SMT };

let passed = 0, failed = 0;
const check = async (name, fn) => {
  try { await fn(); passed++; console.log(`PASS ${name}`); }
  catch (err) { failed++; console.log(`FAIL ${name}\n  ${err.message}`); }
};

const extract = await import("../module/importer/extract.mjs");
const { parseLevelEvents } = await import("../module/importer/level-event-parse.mjs");
const { extractGrant } = await import("../module/importer/magatama-parse.mjs");
const { parseMagatamaGrant } = await import("../module/helpers/magatama-compendium.mjs");
const { parseAffinityLine } = await import("../module/helpers/compendium.mjs");
const demonParse = await import("../module/importer/demon-parse.mjs");
const { verifyGearItems } = await import("../module/importer/gear-parse.mjs");
const { verifyMagatama } = await import("../module/importer/magatama-parse.mjs");

// A book whose printed page n carries its folio at the page foot, at index n + offset.
const fakeBook = (offset, pages = 311) => ({
  numPages: pages,
  wordsAt: async idx => {
    const n = idx - offset;
    return n > 0 ? [[30, 100, "BODY"], [30, 680.8, String(n).padStart(3, "0")]] : [];
  },
});

await check("the first printing is read in place (shift 0)", async () => {
  const book = fakeBook(2);
  assert.equal(await extract.detectPageShift(book.wordsAt, book.numPages), 0);
});
await check("a later printing is moved one page into the reading frame (shift 1)", async () => {
  const book = fakeBook(1, 309);
  assert.equal(await extract.detectPageShift(book.wordsAt, book.numPages), 1);
});
await check("a PDF with no folios where the book prints them is refused (null)", async () => {
  assert.equal(await extract.detectPageShift(async () => [[30, 100, "040"]], 311), null);
});
await check("extraction reads each frame page from the shifted PDF page", async () => {
  const asked = [];
  const doc = { getPage: async n => { asked.push(n); return { n }; } };
  const read = async page => ({ words: [[0, 0, `pdf${page.n}`]], splitItems: 0, rotatedItems: 0 });
  const { pages } = await extract.extractPages(doc, [10, 11], () => {}, 1, read);
  assert.deepEqual(asked, [10, 11], "pdf.js pages are 1-based: frame index 10 with shift 1 is pdf page 10");
  assert.deepEqual(pages[10], [[0, 0, "pdf10"]]);
});

await check("the gift table reads item names a fraction of a point left of the first printing", () => {
  const rows = [];
  const items = ["Dis-Poison", "Dis-Para", "Dis-Charm", "Dis-Mute", "Plume", "Ball", "Light", "Bell", "Pipe", "Smoke",
    "Tetraja", "Dekaja", "Drop", "Bead", "Mahama", "Mamudo", "Droplet", "Mirror", "Attack", "Roll"];
  const bands = Array.from({ length: 20 }, (_, i) => `${String(i * 5 + 1).padStart(2, "0")}-${String((i * 5 + 5) % 100).padStart(2, "0")}`);
  rows.push([121.8, 106.1, "Item"], [341.8, 106.1, "Item"]);
  bands.forEach((b, i) => {
    const y = 121.5 + i * 15.4;
    rows.push([74.4, y + 0.6, b], [121.8, y, items[i]], [304.4, y + 0.6, b], [354.8, y, items[i]]);
  });
  const { options, errs } = parseLevelEvents({ 93: rows });
  assert.ok(!errs.some(e => /gift table/.test(e)), errs.join("; "));
  assert.equal(options.gifts.a[0].name, "Dis-Poison");
  assert.equal(options.gifts.b[13].name, "Bead");
});

await check("a Magatama grant with a slash-joined list is read whole", () => {
  const grant = extractGrant("strength over all. It grants Strong Phys and Weak Force/Light/Dark. It is");
  assert.equal(grant, "Strong Phys and Weak Force/Light/Dark");
  assert.deepEqual(parseMagatamaGrant(grant).elements, { phys: "strong", force: "weak", light: "weak", dark: "weak" });
});
await check("the later keyword-first grant wording lands the same affinities", () => {
  assert.deepEqual(parseMagatamaGrant("Null Fire and Weak Force").elements, parseMagatamaGrant("Null Fire and Force Weak").elements);
});

await check("a statblock's Strong Almighty is read", () => {
  const parsed = parseAffinityLine("Null Light/Dark/Ailment, Strong Almighty");
  assert.equal(parsed.elements.almighty, "strong");
  assert.equal(parsed.ailment, "null");
  assert.equal(parseAffinityLine("Repel All", { allAlmighty: "exclude" }).elements.almighty, undefined, "allIncludesAlmighty exclude: All leaves Almighty out");
  assert.equal(parseAffinityLine("Repel All").elements.almighty, "repel", "default: All takes in Almighty");
});

await check("a second form that inherits from the first takes the first form's affinities", () => {
  const demons = [
    { name: "Noah (1st Form)", boss: true, affinities: "Null Light/Dark/Ailment, Strong Almighty" },
    { name: "Noah (2nd Form)", boss: true, affinities: "* Inherits from first form" },
  ];
  demonParse.inheritFormAffinities(demons);
  assert.equal(demons[1].affinities, "Null Light/Dark/Ailment, Strong Almighty");
});

await check("the demon anchors accept the corrected Specter level", () => {
  const anchorDemons = [
    { name: "Vishnu", level: 93, clan: "deity", hp: 708, mp: 384, exp: 1044 },
    { name: "Manikin 1", level: 13, clan: "corpus", hp: 84, mp: 54, exp: 5 },
    { name: "Baal Avatar", level: 85, clan: "deity", hp: 13000, mp: 5000, exp: 10000 },
    { name: "Specter (3rd Time)", level: 40, clan: "foul", hp: 700, mp: 500, exp: 1500 },
    { name: "Black Frost", level: 70, clan: "night", hp: 2950, mp: 2500, dropItems: "Magatama (Satan)" },
  ];
  const full = d => ({ stats: { strength: 1, magic: 1, vitality: 1, agility: 1, luck: 1 }, substats: {}, skills: [{ name: "Bash" }],
    physicalResist: 0, magicResist: 0, fatePoints: 0, macca: 0, exp: 0, hp: 1, mp: 1, affinities: "Weak Fire", page: 1, ...d });
  const { errs } = demonParse.verifyDemons(anchorDemons.map(full));
  assert.ok(!errs.some(e => /^anchor/.test(e)), errs.filter(e => /^anchor/.test(e)).join("; "));
});

await check("the Magatama anchors accept the keyword-first grant wording", () => {
  const entry = (name, bonus, grant) => ({ name, statBonuses: bonus, grant, skills: [{ name: "X", level: 1 }] });
  const { errs } = verifyMagatama([
    entry("Marogareh", { strength: 4, magic: 1, vitality: 2, agility: 2, luck: 1 }, ""),
    entry("Shiranui", { strength: 1, magic: 5, vitality: 0, agility: 4, luck: 0 }, "Null Fire and Weak Force"),
    entry("Ankh", { strength: 1, magic: 2, vitality: 5, agility: 0, luck: 2 }, "Null Light and Weak Dark"),
  ]);
  assert.ok(!errs.some(e => /^anchor/.test(e)), errs.filter(e => /^anchor/.test(e)).join("; "));
});

await check("the item price list may carry the later printings' Makajam Rock", () => {
  const items = Array.from({ length: 48 }, (_, i) => ({ name: `Item ${i}` }));
  const gear = Array.from({ length: 20 }, (_, i) => ({ name: `Gear ${i}` }));
  assert.ok(!verifyGearItems([...items, { name: "Makajam Rock" }], gear, []).errs.some(e => /ITEM PRICE LIST/.test(e)));
  assert.ok(verifyGearItems([...items, { name: "Stray Row" }], gear, []).errs.some(e => /ITEM PRICE LIST/.test(e)),
    "any other 49th row is still refused");
});

const skillParse = await import("../module/importer/skill-parse.mjs");
const { buildSkillSystem } = await import("../module/helpers/skill-compendium.mjs");
await check("a skill row with a dash in the element column is a skill (Double Tap, later printings)", () => {
  const row = skillParse.skillRow("mp", ["Double Tap", "8", "-", "-", "Perform 2 Shoot actions. You must still roll AG TNs for the attacks. They may be multi- actioned.", "Auto"], 106);
  assert.ok(row, "the row was refused");
  assert.equal(row.name, "Double Tap");
  assert.equal(row.cost.value, 8);
});
await check("Perform 2 Shoot actions fires the gun twice", () => {
  const listed = { name: "Double Tap", kind: "active", cost: { value: 8, resource: "mp" }, potency: 0, element: "-",
    effect: "Perform 2 Shoot actions. You must still roll AG TNs for the attacks. They may be multi- actioned.", noDamage: true };
  const system = buildSkillSystem({ name: "Double Tap", listed });
  assert.equal(system.skillType, "ranged-attack");
  assert.equal(system.shots, 2);
});

const { calculateDamage } = await import("../module/helpers/damage.mjs");
await check("the Magic rating applies to Fire, Ice, Elec and Force (p.65, corrected printings)", () => {
  const base = { rawPower: 100, resistance: 0, isCritical: false, affinity: "normal", magicAffinity: "weak" };
  for (const element of ["fire", "ice", "elec", "force"]) assert.equal(calculateDamage({ ...base, element }).finalDamage, 200, element);
  for (const element of ["dark", "light", "mind", "nerve", "ruin", "almighty", "phys"])
    assert.equal(calculateDamage({ ...base, element }).finalDamage, 100, element);
  assert.equal(calculateDamage({ ...base, element: "fire", isPhysicalAttack: true }).finalDamage, 200, "a physical Fire attack (Fire Breath) takes the Magic rating");
});

// p.233: Noah's second form "Inherits from first form", which prints Strong Almighty.
await check("both Noah forms carry Strong Almighty", async () => {
  const { buildDemonSystem } = await import("../module/helpers/compendium.mjs");
  for (const name of ["Noah (1st Form)", "Noah (2nd Form)"]) {
    const { system } = buildDemonSystem({ name, boss: true, level: 80, clan: "vile",
      affinities: "Null Light/Dark/Ailment, Strong Almighty", skills: [{ name: "Aurora" }],
      stats: { strength: 30, magic: 25, vitality: 30, agility: 5, luck: 4 }, hp: 500, mp: 800 });
    assert.equal(system.affinities.almighty, "strong", name);
  }
});

// p.53: multiply first and round down once, at the end. A later multiplier (Fly's
// doubling, Retaliate) must not act on an already floored value.
await check("damage keeps fractions until the final result", () => {
  const base = { affinity: "strong", resistance: 0, isCritical: false, incomingMultiplier: 2, ailmentDamageOrder: "after" };
  assert.equal(calculateDamage({ ...base, rawPower: 3 }).finalDamage, 3, "3 x 1/2 x 2");
  assert.equal(calculateDamage({ ...base, rawPower: 7, resistance: 2 }).finalDamage, 3, "(3.5 - 2) x 2");
  assert.equal(calculateDamage({ ...base, rawPower: 3, affinity: "drain" }).drainedAmount, 6, "drain, no fraction");
  assert.equal(calculateDamage({ affinity: "strong", resistance: 0, isCritical: false, rawPower: 5, finalMultiplier: 2 }).finalDamage, 5, "5 x 1/2 x 2");
  for (let raw = 0; raw <= 40; raw++) for (const res of [0, 1, 3]) for (const affinity of ["normal", "strong", "weak"]) {
    const r = calculateDamage({ affinity, resistance: res, isCritical: false, rawPower: raw });
    const mult = { normal: 1, strong: 0.5, weak: 2 }[affinity];
    assert.equal(r.finalDamage, Math.max(0, Math.floor(raw * mult - res)), `${raw} ${affinity} res ${res}`);
  }
});

console.log(`${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);

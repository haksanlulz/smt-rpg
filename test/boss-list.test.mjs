// Optional Boss HP/MP List (pp.124-125).
// `node test/boss-list.test.mjs` (exit 0 pass, 1 fail).
//
// p.124: "If you'd like to align your boss HP and MP values to that of the original
// game, use the following list." The list is per-named-boss book data (Location, Demon,
// HP, MP, Macca, EXP), so it comes from the user's PDF import, never from the repo. The
// fixture pages below are synthetic: invented names, places and numbers laid out the way
// the two pages are. With the setting on, a Boss on the list takes the list's HP/MP and
// its macca/EXP instead of the Boss trait's doubling and level bonus (p.123). Off, the
// Boss trait is untouched.

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { SMT } from "../module/config.mjs";

Math.clamp ??= (n, a, b) => Math.min(b, Math.max(a, n));
globalThis.CONFIG = { SMT };
let settings = { bossList: false, characterOptions: {} };
globalThis.game = { user: { isGM: true }, i18n: { localize: k => k, format: k => k },
  settings: { get: (_s, k) => { if (!(k in settings)) throw new Error(`unregistered ${k}`); return settings[k]; } } };
class Field { constructor(options = {}) { this.options = options; } }
class SchemaField extends Field { constructor(fields) { super(); this.fields = fields; } }
const fields = { SchemaField, ArrayField: Field, NumberField: Field, StringField: Field, HTMLField: Field, ObjectField: Field, BooleanField: Field };
globalThis.foundry = { data: { fields }, abstract: { TypeDataModel: class { async _preUpdate() { return undefined; } } }, CONST: { TOKEN_DISPOSITIONS: { FRIENDLY: 1, NEUTRAL: 0, HOSTILE: -1 } } };

const load = async path => { try { return await import(path); } catch (e) { console.error(path, e.message); return {}; } };
const parse = await load("../module/importer/boss-list-parse.mjs");
const plan = await load("../module/importer/import-plan.mjs");
const list = await load("../module/helpers/boss-list.mjs");
const need = (mod, name) => mod[name] ?? (() => { throw new Error(`${name} missing`); });

let passed = 0, failed = 0;
async function test(name, fn) {
  try { await fn(); passed++; } catch (e) { failed++; console.error(`FAIL ${name}: ${e.message}`); }
}
const read = path => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");

// ------------------------------------------------ synthetic pp.124-125 word pages
const PLACES = ["Glass Hall", "Old Mill", "North Gate"];
const synthetic = i => ({ location: PLACES[i % 3], name: `Testmon${String.fromCharCode(65 + (i % 26))}${i >= 26 ? "x" : ""}`,
  level: i === 29 ? 40 : null, hp: 100 + i * 7, mp: 50 + i, macca: 10 * (i + 1), exp: 5 * (i + 2) });
function pages({ first = 29, second = 5, jitter = 0.6 } = {}) {
  const p124 = [[227, 60, "BOSS"], [255, 60, "HP/MP"], [289, 60, "LIST"],
    [41, 96, "Prose"], [147, 96, "HP"], [156, 96, "and"], [169, 96, "MP"], [221, 126, "BOSS"], [250, 126, "HP/MP"], [286, 126, "LIST"]];
  const p125 = [];
  const header = (page, dx, y, locationDy) => {
    page.push([67 + dx, y + locationDy, "Location"]);
    for (const [text, x] of [["Demon", 177], ["HP", 249], ["MP", 310], ["Macca", 361], ["EXP", 414]]) page.push([x + dx, y, text]);
  };
  const rows = (page, dx, y0, from, count) => {
    for (let k = 0; k < count; k++) {
      const r = synthetic(from + k), y = y0 + k * 17.6;
      r.location.split(" ").forEach((w, j) => page.push([67 + dx + j * 30, y + jitter, w]));
      page.push([177 + dx, y, r.name]);
      if (r.level) page.push([197 + dx, y, `(L${r.level})`]);
      [r.hp, r.mp, r.macca, r.exp].forEach((v, j) => page.push([[249, 310, 361, 414][j] + dx, y - jitter, String(v)]));
    }
  };
  header(p124, 0, 144, 2.1); rows(p124, 0, 162, 0, first);
  header(p125, 4, 74, 0); rows(p125, 4, 92, first, second);
  p124.push([32, 680, "124"], [67, 698, "#00000000"]); p125.push([498, 680, "125"]);
  return { 126: p124, 127: p125 };
}

await test("pp.124-125 every row parses from its page's own header", () => {
  const { rows, errs } = need(parse, "parseBossList")(pages());
  assert.deepEqual(errs, []);
  assert.equal(rows.length, 34);
  rows.forEach((row, i) => assert.deepEqual(row, synthetic(i), `row ${i}`));
});
await test("pp.124-125 a short or missing list refuses the import", () => {
  const p = need(parse, "parseBossList");
  assert.ok(p({}).errs.length);
  assert.ok(p(pages({ first: 28 })).errs.length);
  assert.ok(p(pages({ second: 6 })).errs.length);
});
await test("the import reads pp.124-125 and its gate carries the list into characterOptions", () => {
  const indices = need(plan, "importPageIndices")();
  assert.ok(indices.includes(126) && indices.includes(127));
  const { characterOptions, errs } = need(plan, "parseAndVerify")(pages());
  assert.equal(characterOptions.bossList.length, 34);
  assert.ok(!errs.some(e => /Boss HP\/MP List/.test(e)));
  assert.ok(need(plan, "parseAndVerify")({}).errs.some(e => /Boss HP\/MP List/.test(e)));
});

// ------------------------------------------------------------------- row lookup
const ROWS = [
  { location: "Arena", name: "Kin-Ki", level: null, hp: 300, mp: 20, macca: 30, exp: 10 },
  { location: "Arena", name: "Thunderer", level: null, hp: 200, mp: 300, macca: 80, exp: 70 },
  { location: "Summit", name: "Thunderer", level: 80, hp: 800, mp: 300, macca: 500, exp: 20 },
  { location: "North", name: "Warden", level: null, hp: 456, mp: 50, macca: 1000, exp: 1000 },
  { location: "Shrine", name: "Warden", level: null, hp: 2000, mp: 1000, macca: 1000, exp: 1000 }
];
await test("p.124 a row is found by name, spelling-insensitive", () => {
  const row = need(list, "bossListRow");
  assert.equal(row(ROWS, { name: "kin ki", level: 9 })?.hp, 300);
  assert.equal(row(ROWS, { name: "Kin-Ki", level: 9 })?.hp, 300);
  assert.equal(row(ROWS, { name: "Nobody", level: 9 }), null);
  assert.equal(row(ROWS, { name: "", level: 9 }), null);
});
await test("p.125 a level-qualified row applies at that level only", () => {
  const row = need(list, "bossListRow");
  for (let level = 1; level <= 99; level++) {
    assert.equal(row(ROWS, { name: "Thunderer", level }).location, level === 80 ? "Summit" : "Arena", `level ${level}`);
  }
});
await test("p.124-125 a boss listed twice uses the chosen row, else the first", () => {
  const row = need(list, "bossListRow");
  assert.equal(row(ROWS, { name: "Warden", level: 50 }).location, "North");
  assert.equal(row(ROWS, { name: "Warden", level: 50, location: "Shrine" }).hp, 2000);
  assert.equal(row(ROWS, { name: "Warden", level: 50, location: "Nowhere" }).location, "North");
  assert.equal(need(list, "bossListMatches")(ROWS, { name: "Warden", level: 50 }).length, 2);
});

// --------------------------------------------- derived pools on demons and NPCs
const { default: DemonData } = await load("../module/data/demon-data.mjs");
const { default: NPCData } = await load("../module/data/npc-data.mjs");
// Stand in for the base derivation: the formula maxima are whatever the test sets.
const base = DemonData && Object.getPrototypeOf(DemonData.prototype);
if (base) base.prepareDerivedData = function () { this.hp.max = this._formula.hp; this.mp.max = this._formula.mp; };
function system(Model, { name, isBoss, level = 10, hp = 100, mp = 40, printedBoss = false, location }) {
  const flags = { ...(printedBoss ? { sourceStatblock: { name, boss: true } } : {}), ...(location ? { bossListLocation: location } : {}) };
  const s = Object.assign(Object.create(Model.prototype), { isBoss, level, _formula: { hp, mp },
    hp: { value: 50, max: 0 }, mp: { value: 20, max: 0 }, fatePoints: { value: 0, max: 0 },
    parent: { name, getFlag: (_scope, key) => flags[key] } });
  s.prepareDerivedData();
  return s;
}
await test("pp.123-125 sweep: the list replaces the Boss trait only when on and the boss is listed", () => {
  settings.characterOptions = { bossList: ROWS };
  for (const Model of [DemonData, NPCData]) for (const on of [false, true]) for (const isBoss of [false, true])
  for (const name of ["Kin-Ki", "Unlisted"]) for (const printedBoss of Model === DemonData ? [false, true] : [false]) for (const hp of [1, 37, 100, 999]) {
    settings.bossList = on;
    const s = system(Model, { name, isBoss, hp, mp: hp + 3, printedBoss });
    const label = `${Model.name} on=${on} boss=${isBoss} ${name} printed=${printedBoss} hp=${hp}`;
    const listed = on && isBoss && name === "Kin-Ki";
    const doubled = isBoss && !(Model === DemonData && printedBoss);
    assert.equal(s.hp.max, listed ? 300 : doubled ? hp * 2 : hp, label);
    assert.equal(s.mp.max, listed ? 20 : doubled ? (hp + 3) * 2 : hp + 3, label);
    assert.equal(s.bossListRow?.location, listed ? "Arena" : undefined, label);
  }
});
await test("p.124 a listed printed boss statblock is found by its printed name", () => {
  settings.bossList = true;
  const s = system(DemonData, { name: "Renamed Token", isBoss: true, printedBoss: true });
  assert.equal(s.hp.max, 100, "the token name is not on the list and the printed name differs");
  const flags = { sourceStatblock: { name: "Kin-Ki", boss: true } };
  const t = Object.assign(Object.create(DemonData.prototype), { isBoss: true, level: 10, _formula: { hp: 100, mp: 40 },
    hp: { value: 50, max: 0 }, mp: { value: 20, max: 0 }, fatePoints: { value: 0, max: 0 },
    parent: { name: "Renamed Token", getFlag: (_s, k) => flags[k] } });
  t.prepareDerivedData();
  assert.equal(t.hp.max, 300);
});
await test("p.124 the chosen row flag picks between a boss's two rows", () => {
  settings.bossList = true;
  assert.equal(system(NPCData, { name: "Warden", isBoss: true }).hp.max, 456);
  assert.equal(system(NPCData, { name: "Warden", isBoss: true, location: "Shrine" }).hp.max, 2000);
  assert.equal(system(NPCData, { name: "Warden", isBoss: true }).bossListChoices.length, 2);
});
await test("no imported list: the setting on changes nothing", () => {
  settings.bossList = true; settings.characterOptions = {};
  assert.equal(system(NPCData, { name: "Kin-Ki", isBoss: true }).hp.max, 200);
  settings.characterOptions = { bossList: ROWS };
});

// ------------------------------------------------------------ toggling the trait
await test("p.124 toggling a listed boss keeps the same fraction of its pools", async () => {
  settings.bossList = true;
  for (const Model of [DemonData, NPCData]) {
    const s = system(Model, { name: "Kin-Ki", isBoss: false, hp: 100, mp: 40 });
    s.hp.value = 50; s.mp.value = 10;
    const on = { system: { isBoss: true } };
    await s._preUpdate(on, {}, null);
    assert.deepEqual([on.system.hp.value, on.system.mp.value], [150, 5], Model.name);
    const b = system(Model, { name: "Kin-Ki", isBoss: true, hp: 100, mp: 40 });
    b.hp.value = 150; b.mp.value = 20;
    const off = { system: { isBoss: false } };
    await b._preUpdate(off, {}, null);
    assert.deepEqual([off.system.hp.value, off.system.mp.value], [50, 40], Model.name);
  }
  settings.bossList = false;
  const s = system(NPCData, { name: "Kin-Ki", isBoss: false, hp: 100, mp: 40 });
  const on = { system: { isBoss: true } };
  await s._preUpdate(on, {}, null);
  assert.deepEqual([on.system.hp.value, on.system.mp.value], [100, 40], "off: the p.123 doubling as before");
});
await test("p.53 the toggled fraction of a listed boss's pools rounds down, swept", async () => {
  settings.bossList = true;
  const toggled = need(list, "listedToggleValues");
  for (const willBeBoss of [true, false]) for (const hp of [1, 7, 33, 100]) for (const mp of [3, 9, 40]) {
    const s = system(NPCData, { name: "Kin-Ki", isBoss: !willBeBoss, hp, mp });
    const from = willBeBoss ? { hp, mp } : { hp: 300, mp: 20 }, to = willBeBoss ? { hp: 300, mp: 20 } : { hp, mp };
    for (let value = 0; value <= from.mp; value++) {
      s.hp.value = Math.min(value, from.hp); s.mp.value = value;
      const out = toggled(s, willBeBoss);
      assert.equal(out.hp, Math.min(to.hp, Math.floor(s.hp.value * to.hp / from.hp)), `hp ${hp}/${s.hp.value} ${willBeBoss}`);
      assert.equal(out.mp, Math.min(to.mp, Math.floor(value * to.mp / from.mp)), `mp ${mp}/${value} ${willBeBoss}`);
    }
  }
  settings.bossList = false;
});

await test("p.124 the actor clamps a toggled listed boss to the list's maximum, not the doubling", () => {
  settings.bossList = true;
  const s = system(NPCData, { name: "Kin-Ki", isBoss: false, hp: 50, mp: 100 });
  assert.deepEqual(need(list, "listedToggleMax")(s, true), { hp: 300, mp: 20 }, "on: the list's maxima");
  const b = system(NPCData, { name: "Kin-Ki", isBoss: true, hp: 50, mp: 100 });
  assert.deepEqual(need(list, "listedToggleMax")(b, false), { hp: 50, mp: 100 }, "off: the formula maxima");
  assert.equal(need(list, "listedToggleMax")(system(NPCData, { name: "Unlisted", isBoss: false }), true), null, "unlisted: no override");
  settings.bossList = false;
  assert.equal(need(list, "listedToggleMax")(s, true), null, "setting off: no override");
  const actor = read("module/documents/actor.mjs");
  assert.match(actor, /listedToggleMax\(/, "the actor's pool clamp asks the list first");
});
await test("p.124 importing the book redraws listed bosses while the list is on", () => {
  const entry = read("smt-rpg.mjs");
  assert.match(entry, /"characterOptions"[\s\S]{0,400}onChange[\s\S]{0,200}refreshBossActors/, "characterOptions has an onChange that refreshes bosses");
});

// ------------------------------------------------------------------ rewards
const rewards = await load("../module/helpers/rewards.mjs");
const foe = (isBoss, name, drops = { exp: 40, macca: 60 }) => {
  const s = system(NPCData, { name, isBoss, level: 10 });
  s.drops = drops;
  return { id: name, name, system: s, raised: 0, printedBoss: false };
};
await test("p.124 a listed boss pays the list's macca and EXP, without the p.123 bonus", () => {
  settings.bossList = true;
  const t = need(rewards, "tallyFoeRewards")([foe(true, "Kin-Ki")], 10);
  assert.deepEqual([t.exp, t.macca], [10, 30]);
  assert.deepEqual(need(list, "foeDrops")(foe(true, "Kin-Ki").system), { exp: 10, macca: 30 });
});
await test("off, or not listed: the entered drops plus ten times the level (p.123)", () => {
  for (const on of [false, true]) {
    settings.bossList = on;
    for (const name of on ? ["Unlisted"] : ["Kin-Ki", "Unlisted"]) {
      const t = need(rewards, "tallyFoeRewards")([foe(true, name)], 10);
      assert.deepEqual([t.exp, t.macca], [140, 160], `${on} ${name}`);
    }
  }
});
// RULINGS.md, "Magatsuhi uses the printed EXP": p.62 takes 10% of the demon's printed
// EXP, before any Boss List figure, while the tally pays the Boss List EXP.
await test("the Magatsuhi snapshot takes the printed drop EXP, not the Boss List EXP", () => {
  assert.match(read("module/helpers/rewards.mjs"), /system: \{ drops: \{ exp: Number\(foe\.system\?\.drops\?\.exp\) \|\| 0 \} \}/);
});

// -------------------------------------------------------------------- wiring
await test("the setting is a world boolean, off by default, that re-derives bosses", () => {
  const src = read("smt-rpg.mjs");
  const at = src.indexOf('register("smt-rpg", "bossList"');
  const block = src.slice(at, src.indexOf("});", at));
  assert.match(block, /scope: "world", config: true, type: Boolean, default: false/);
  assert.match(block, /refreshBossActors/);
});
await test("lang carries every key and the sheet shows the row in use", () => {
  const lang = JSON.parse(read("lang/en.json"));
  for (const k of ["Setting", "SettingHint", "Location", "Applied"]) assert.ok(lang[`SMT.Optional.BossList.${k}`], k);
  // The block lives in a partial shared by the NPC and demon sheets.
  assert.match(read("templates/actor/npc-sheet.hbs"), /partials\/boss-list\.hbs/);
  const sheet = read("templates/actor/partials/boss-list.hbs");
  assert.match(sheet, /name="flags\.smt-rpg\.bossListLocation"/);
  assert.match(sheet, /<label for="\{\{rootId\}\}-boss-list-location">/);
});
await test("the repo ships no book rows: nothing outside the importer names the list's bosses", () => {
  for (const path of ["module/helpers/boss-list.mjs", "module/importer/boss-list-parse.mjs"]) {
    assert.ok(!/Forneus|Ongyo|Bishamonten|Samael|Zouchouten|Kagutsuchi|Shrine/.test(read(path)), path);
  }
  assert.ok(!/bossList\s*[=:]/.test(read("module/config.mjs")), "no list table in CONFIG");
});

console.log(`\nsmt-rpg boss-list tests: ${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);

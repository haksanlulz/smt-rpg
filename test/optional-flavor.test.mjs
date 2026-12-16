// Optional rule: cosmetic tables (pp.24, 34-35, 37-38) and danger-level colours (p.56).
// The parser runs over synthetic word pages laid out like the printed tables, with
// invented text (the repo ships no book data); the rolls run through stand-ins for
// Roll, the dialogs, the actor and ChatMessage.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { SMT } from "../module/config.mjs";
globalThis.CONFIG = { SMT };

let settings = {}, messages = [], prompts = [], answers = [], rolls = [], warnings = [];
const actors = new Map();
globalThis.game = { user: { isGM: true }, actors,
  settings: { get: (_s, key) => settings[key], set: async (_s, key, v) => { settings[key] = v; } },
  i18n: { localize: key => key, format: (key, data) => `${key} ${JSON.stringify(data)}` } };
globalThis.ui = { notifications: { warn: k => warnings.push(k), info: () => {} } };
globalThis.ChatMessage = { getSpeaker: () => ({}), create: async data => { messages.push(data); } };
globalThis.Roll = class { constructor(formula) { this.formula = formula; } async evaluate() { this.total = rolls.shift(); return this; } };
const escapeHTML = s => String(s).replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const dialog = async options => { prompts.push(options); const a = answers.shift(); return a ? a(options) : null; };
globalThis.foundry = { utils: { escapeHTML, randomID: () => "x" },
  applications: { api: { DialogV2: { prompt: dialog, confirm: dialog, wait: dialog } } } };

let passed = 0, failed = 0;
async function check(name, fn) { try { await fn(); passed++; } catch (error) { failed++; console.error(`FAIL ${name}: ${error.message}`); } }
let parse = {}, flavor = {}, plan = {};
try { parse = await import("../module/importer/flavor-parse.mjs"); } catch (e) { console.error(`flavor-parse: ${e.message}`); }
try { flavor = await import("../module/helpers/flavor.mjs"); } catch (e) { console.error(`flavor: ${e.message}`); }
try { plan = await import("../module/importer/import-plan.mjs"); } catch (e) { console.error(`import-plan: ${e.message}`); }
const need = (mod, name) => mod[name] ?? (() => { throw new Error(`${name} missing`); });

// --- synthetic pages (pdf index = printed + 2) -----------------------------------------
const FACES = ["1", "2", "3", "4", "5", "6", "7", "8", "9", "0"];
function table(words, { title, titleX = 160, titleY, header, digitX, nameX, descX, contactX, contact, jitter = 0, gap = 15.2, twoLine = [] }) {
  title.forEach((w, i) => words.push([titleX + i * 40, titleY, w]));
  const hy = titleY + 18;
  for (const [x, w] of header) words.push([x, hy, w]);
  let y = hy + 16;
  FACES.forEach((face, i) => {
    const j = (i % 3 - 1) * jitter;
    const long = twoLine.includes(i);
    words.push([digitX + 7.5, y + j, face]);
    // Only a column's first word sits at the same x in every row, as in print.
    words.push([nameX, y + j * 0.5, `Name${i}`], [nameX + 22 + i * 0.9, y, "Word"]);
    if (long) {
      words.push([descX, y - 6.5, `Text${i}`], [descX + 22 + i * 1.3, y - 6.5, "first"], [descX + 50 + i, y - 6.5, "line"]);
      words.push([descX, y + 6.5, "second"], [descX + 30 + i, y + 6.5, "line."]);
    } else words.push([descX, y + j, `Text${i}`], [descX + 22 + i * 1.3, y, "only"], [descX + 45 + i * 1.3, y - j, "line."]);
    if (contactX) contact(i).split(" ").forEach((w, k) => words.push([contactX + k * 18, y + j, w]));
    y += long ? gap + 13 : gap;
  });
  return y;
}
function pages({ jitter = 0, missing = [] } = {}) {
  const out = {};
  if (!missing.includes(24)) {
    const p = out[26] = [[49.5, 66, "Example:"], [82, 66, "rolls"], [186, 131, "9"]];
    table(p, { title: ["BOND", "TABLE"], titleY: 199, header: [[178, "1d10"], [295.4, "Relationship"]], digitX: 178, nameX: 207.6, descX: 295.4, jitter, twoLine: [0, 1, 7] });
    p.push([30, 681, "024"]);
  }
  if (!missing.includes(37)) {
    const p = out[39] = [];
    const end = table(p, { title: ["REASON", "FOR", "BECOMING", "A", "FIEND", "/", "FIEND", "ONLY"], titleY: 67,
      header: [[51.8, "1d10"], [80.3, "Reason"], [412.3, "Contact"], [451.6, "Gained"]], digitX: 51.8, nameX: 80.3, descX: 155.8, contactX: 412.3,
      contact: i => `Patron ${i}`, jitter, twoLine: [0, 4, 6] });
    table(p, { title: ["REASON", "FOR", "BEING", "SPARED", "/", "HUMAN,", "FIEND", "ONLY"], titleY: end + 20,
      header: [[51.8, "1d10"], [80.3, "Reason"], [412.3, "Contact"], [451.6, "Gained"]], digitX: 51.8, nameX: 80.3, descX: 155.8, contactX: 412.3,
      contact: i => `Mentor ${i}`, jitter, twoLine: [3, 8] });
    p.push([498.1, 681, "037"]);
  }
  if (!missing.includes(38)) {
    const p = out[40] = [];
    const end = table(p, { title: ["REASON", "TO", "ACT", "/", "NO", "CLASS", "RESTRICTIONS"], titleY: 119,
      header: [[38.6, "1d10"], [67.1, "Reason"], [405.7, "Contact"], [445.1, "Gained"]], digitX: 38.6, nameX: 67.1, descX: 128.2, contactX: 405.7,
      contact: () => "Use Extra Contact Table", jitter, twoLine: [3, 8, 9] });
    table(p, { title: ["EXTRA", "CONTACT", "TABLE"], titleY: end + 20, header: [[40.4, "1d10"], [68.9, "Reason"]],
      digitX: 40.4, nameX: 68.9, descX: 170.3, jitter, twoLine: [0, 8] });
    p.push([29.7, 681, "038"]);
  }
  return out;
}

await check("pp.24,37-38 every table parses to ten rows, faces 1-9 then 0 (stored as 10), under row jitter", () => {
  for (const jitter of [0, 0.3, 0.8, 1.5]) {
    const { tables, warns } = need(parse, "parseFlavorTables")(pages({ jitter }));
    assert.deepEqual(warns, [], `jitter ${jitter}`);
    for (const key of ["bond", "fiend", "spared", "act", "contact"]) {
      assert.equal(tables[key].length, 10, `${key} jitter ${jitter}`);
      assert.deepEqual(tables[key].map(r => r.roll), [1, 2, 3, 4, 5, 6, 7, 8, 9, 10], key);
      tables[key].forEach((row, i) => assert.equal(row.name, `Name${i} Word`, `${key} ${i} name`));
    }
    assert.equal(tables.bond[0].text, "Text0 first line second line.");
    assert.equal(tables.bond[2].text, "Text2 only line.");
    assert.equal(tables.fiend[4].contact, "Patron 4");
    assert.equal(tables.spared[8].contact, "Mentor 8");
    assert.equal(tables.spared[3].text, "Text3 first line second line.");
    assert.ok(tables.act.every(row => row.extraContact === true && row.contact === ""), "Use Extra Contact Table is a pointer, not a name");
    assert.equal(tables.contact[8].text, "Text8 first line second line.");
    assert.equal(tables.bond.some(r => /Example|rolls|024/.test(r.text + r.name)), false, "prose and folios stay out");
  }
});

await check("a missing or unreadable table only warns: the import still writes and the roll falls back", () => {
  for (const page of [24, 37, 38]) {
    const { tables, warns } = need(parse, "parseFlavorTables")(pages({ missing: [page] }));
    assert.ok(warns.length >= 1, `p.${page}`);
    assert.ok(Object.values(tables).some(rows => rows.length === 10), "the other pages still parse");
  }
  const indices = need(plan, "importPageIndices")();
  for (const p of [24, 37, 38]) assert.ok(indices.includes(p + 2), `p.${p} is extracted`);
  assert.match(readFileSync(new URL("../module/importer/import-plan.mjs", import.meta.url), "utf8"), /flavorTables/);
});

await check("p.24 a d10 total looks up its printed face; 10 reads the 0 row", () => {
  const rows = FACES.map((f, i) => ({ roll: Number(f) || 10, name: `R${i}` }));
  for (let total = 1; total <= 10; total++) assert.equal(need(flavor, "tableRow")(rows, total).roll, total);
  assert.equal(need(flavor, "tableRow")(rows, 11), null);
  assert.equal(need(flavor, "tableRow")([], 3), null);
});

await check("pp.37-38 the background tables a class may use", () => {
  const tablesFor = need(flavor, "backgroundTables");
  assert.deepEqual(tablesFor("fiend"), ["fiend", "spared", "act"]);
  assert.deepEqual(tablesFor("human"), ["spared", "act"]);
  assert.deepEqual(tablesFor("demon"), ["act"]);
  assert.deepEqual(tablesFor("npc"), []);
});

await check("a written result is appended to the bio field as escaped text", () => {
  const append = need(flavor, "appendBioLine");
  assert.equal(append("", "Rebirth"), "<p>Rebirth</p>");
  assert.equal(append("<p>Old</p>", "A <b>&"), "<p>Old</p><p>A &lt;b&gt;&amp;</p>");
  assert.equal(append(undefined, "x"), "<p>x</p>");
});

// --- the rolls -----------------------------------------------------------------------
const parsed = parse.parseFlavorTables?.(pages()).tables;
const pc = (id, type, system = {}) => {
  const actor = { id, name: `${id} <i>`, type, isOwner: true, items: [], system: { bonds: "", background1: "", background2: "", contacts: "", level: 1, ...system },
    updates: [], async update(changes) { this.updates.push(changes); for (const [k, v] of Object.entries(changes)) this.system[k.replace(/^system\./, "")] = v; } };
  actors.set(id, actor); return actor;
};
const ankh = pc("Ankh", "fiend"), pixie = pc("Pixie", "demon");
const form = values => ({ form: { elements: new Proxy({}, { get: (_t, name) => name in values ? { value: values[name], checked: !!values[name] } : undefined }) } });
const okWith = values => options => options.ok.callback(null, form(values));

await check("setting off: no roll, no card, no write", async () => {
  settings = { characterOptions: { flavorTables: parsed } }; messages = []; prompts = []; rolls = [9];
  const out = await need(flavor, "rollFlavorTable")(ankh, "bond");
  assert.equal(out, null); assert.equal(messages.length, 0); assert.equal(ankh.updates.length, 0); assert.equal(rolls.length, 1);
});

await check("p.24 Bond: roll 1d10, card names the row, and the confirmed result is written to Bonds with the partner", async () => {
  settings = { optionalFlavorTables: true, characterOptions: { flavorTables: parsed } }; messages = []; prompts = [];
  rolls = [9]; answers = [okWith({ partner: "Pixie" }), () => true];
  await need(flavor, "rollFlavorTable")(ankh, "bond");
  assert.equal(messages.length, 1); assert.equal(messages[0].rolls.length, 1);
  assert.match(messages[0].content, /Name8 Word/); assert.match(messages[0].content, /Text8/);
  assert.match(messages[0].content, /Ankh &lt;i&gt;/); assert.doesNotMatch(messages[0].content, /<i>/);
  assert.match(prompts[0].content, /value="Pixie"/); assert.doesNotMatch(prompts[0].content, /value="Ankh"/, "no Bond with oneself");
  assert.equal(ankh.updates.length, 1);
  assert.equal(ankh.system.bonds, "<p>Pixie &lt;i&gt;: Name8 Word</p>");
});

await check("p.23 Bonds are with the other PCs: party members first, else player-owned characters, never an enemy", async () => {
  const foe = pc("Frost", "demon"); const stray = pc("Stray", "human");
  pixie.hasPlayerOwner = true; ankh.hasPlayerOwner = true;
  const optionsIn = () => [...prompts[0].content.matchAll(/value="([^"]*)"/g)].map(m => m[1]).filter(Boolean);
  settings = { optionalFlavorTables: true, characterOptions: { flavorTables: parsed }, partyState: { memberIds: ["Ankh", "Pixie"] } };
  prompts = []; messages = []; rolls = [9]; answers = [okWith({ partner: "" }), () => false];
  await flavor.rollFlavorTable(ankh, "bond");
  assert.deepEqual(optionsIn(), ["Pixie"], "the party, less oneself");
  settings.partyState = { memberIds: [] };
  prompts = []; rolls = [9]; answers = [okWith({ partner: "" }), () => false];
  await flavor.rollFlavorTable(ankh, "bond");
  assert.deepEqual(optionsIn(), ["Pixie"], "no party: characters a player owns");
  actors.delete("Frost"); actors.delete("Stray"); delete pixie.hasPlayerOwner; delete ankh.hasPlayerOwner; ankh.updates = [];
  settings = { optionalFlavorTables: true, characterOptions: { flavorTables: parsed } };
});

await check("p.24 declining the write leaves the sheet alone (the book allows a reroll)", async () => {
  ankh.updates = []; rolls = [4]; answers = [okWith({ partner: "" }), () => false]; messages = [];
  await flavor.rollFlavorTable(ankh, "bond");
  assert.equal(messages.length, 1); assert.equal(ankh.updates.length, 0);
});

await check("p.37 Background: a fiend picks among its tables; the row goes to the chosen slot and its contact to Contacts in one update", async () => {
  ankh.updates = []; prompts = []; rolls = [10];
  answers = [okWith({ table: "fiend" }), okWith({ slot: "background2", contact: "on" })];
  await flavor.rollFlavorTable(ankh, "background");
  assert.match(prompts[0].content, /value="fiend"/); assert.match(prompts[0].content, /value="spared"/); assert.match(prompts[0].content, /value="act"/);
  assert.equal(ankh.updates.length, 1);
  assert.equal(ankh.system.background2, "<p>Name9 Word</p>");
  assert.equal(ankh.system.contacts, "<p>Patron 9</p>");
  assert.equal(ankh.system.background1, "");
});

await check("p.38 Reason to Act points at the Extra Contact Table: confirming rolls it and writes that contact", async () => {
  pixie.updates = []; prompts = []; messages = []; rolls = [2, 6];
  answers = [okWith({ slot: "background1", contact: "on" }), () => true];
  await flavor.rollFlavorTable(pixie, "background");
  assert.equal(messages.length, 2, "the background card, then the contact card");
  assert.equal(pixie.system.background1, "<p>Name1 Word</p>");
  assert.equal(pixie.system.contacts, "<p>Name5 Word</p>");
});

await check("p.38 Extra Contact Table on its own", async () => {
  pixie.updates = []; rolls = [1]; answers = [() => true];
  await flavor.rollFlavorTable(pixie, "contact");
  assert.equal(pixie.system.contacts, "<p>Name5 Word</p><p>Name0 Word</p>");
});

await check("no imported rows: the roll still posts, and the GM or player types the result to write", async () => {
  settings = { optionalFlavorTables: true, characterOptions: {} }; messages = []; prompts = []; pixie.updates = [];
  rolls = [7]; answers = [okWith({ partner: "" }), okWith({ result: "Typed <Result>" })];
  await flavor.rollFlavorTable(pixie, "bond");
  assert.equal(messages.length, 1); assert.match(messages[0].content, /24/);
  assert.match(prompts[1].content, /required/, "the typed result is a required field");
  assert.equal(typeof prompts[1].render, "function", "guarded against an empty submit");
  assert.equal(pixie.system.bonds, "<p>Typed &lt;Result&gt;</p>");
});

await check("p.34 an extra skill is owed only at levels 1, 10, 20...: a player's roll shows the result and grants nothing", async () => {
  settings = { optionalFlavorTables: true, characterOptions: { extraSkillTable: FACES.map((f, i) => ({ roll: Number(f) || 10, skills: [`SkA${i}`, `SkB${i}`] })) } };
  game.user.isGM = false; messages = []; prompts = []; rolls = [3, 5]; const learned = [];
  try {
    for (let i = 0; i < 2; i++) await flavor.rollFlavorTable(ankh, "extraSkill", { learn: async (actor, name) => learned.push(name) });
  } finally { game.user.isGM = true; }
  assert.equal(messages.length, 2, "both rolls post their card");
  assert.equal(learned.length, 0, "two clicks grant nothing");
  assert.equal(prompts.length, 0, "no learn prompt for a player");
});

await check("p.34 Extra Skills Table missing from the import: the GM types the printed skill and it is learned", async () => {
  settings = { optionalFlavorTables: true, characterOptions: {} };
  messages = []; prompts = []; rolls = [4]; const learned = [];
  answers = [okWith({ result: "Dia" })];
  await flavor.rollFlavorTable(ankh, "extraSkill", { learn: async (actor, name) => learned.push([actor.id, name]) });
  assert.equal(messages.length, 1);
  assert.equal(prompts.length, 1, "a typed fallback is offered");
  assert.deepEqual(learned, [["Ankh", "Dia"]]);
});

await check("p.34 Extra Skills Table: the card names both printed skills and the pick is learned", async () => {
  settings = { optionalFlavorTables: true, characterOptions: { extraSkillTable: FACES.map((f, i) => ({ roll: Number(f) || 10, skills: [`SkA${i}`, `SkB${i}`] })) } };
  messages = []; rolls = [3]; const learned = [];
  answers = [okWith({ choice: "SkB2" })];
  await flavor.rollFlavorTable(ankh, "extraSkill", { learn: async (actor, name) => learned.push([actor.id, name]) });
  assert.match(messages[0].content, /SkA2/); assert.match(messages[0].content, /SkB2/);
  assert.deepEqual(learned, [["Ankh", "SkB2"]]);
});

// --- danger level -------------------------------------------------------------------
await check("p.56 the three danger levels in book order", () => {
  assert.deepEqual(Object.keys(SMT.dangerLevels ?? {}), ["safe", "low", "danger"]);
});
await check("p.56 the GM sets a scene's danger level; it is stored and announced; off posts nothing", async () => {
  const scene = { id: "s1", name: "Ginza <x>", flags: {}, async setFlag(s, k, v) { (this.flags[s] ??= {})[k] = v; }, async unsetFlag(s, k) { delete this.flags[s]?.[k]; }, getFlag(s, k) { return this.flags[s]?.[k]; } };
  settings = {}; messages = [];
  assert.equal(await need(flavor, "setDangerLevel")(scene, "low"), null);
  assert.equal(scene.getFlag("smt-rpg", "dangerLevel"), undefined);
  settings = { optionalDangerLevels: true };
  await flavor.setDangerLevel(scene, "danger");
  assert.equal(scene.getFlag("smt-rpg", "dangerLevel"), "danger");
  assert.match(messages[0].content, /smt-danger-danger/); assert.match(messages[0].content, /Ginza &lt;x&gt;/);
  await flavor.setDangerLevel(scene, "bogus");
  assert.equal(scene.getFlag("smt-rpg", "dangerLevel"), "danger", "an unknown level is refused");
  await flavor.setDangerLevel(scene, "");
  assert.equal(scene.getFlag("smt-rpg", "dangerLevel"), undefined);
  game.user.isGM = false;
  assert.equal(await flavor.setDangerLevel(scene, "safe"), null);
  game.user.isGM = true;
});
await check("a refused danger-level write announces nothing and warns", async () => {
  const scene = { id: "s1", name: "Ginza", flags: {}, async setFlag() {}, async unsetFlag() {}, getFlag(s, k) { return this.flags[s]?.[k]; } };
  scene.flags["smt-rpg"] = { dangerLevel: "low" };
  settings = { optionalDangerLevels: true }; messages = []; warnings = [];
  assert.equal(await flavor.setDangerLevel(scene, "danger"), null);
  assert.equal(await flavor.setDangerLevel(scene, ""), null);
  assert.deepEqual([messages.length, warnings], [0, ["SMT.Write.Refused", "SMT.Write.Refused"]]);
});

const read = path => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");
await check("p.56 colours: Blue, Yellow, Red badges use existing fill tokens with ink text", () => {
  const css = read("styles/smt-rpg.css");
  for (const [level, token] of [["safe", "--smt-strong"], ["low", "--smt-fate"], ["danger", "--smt-failure"]]) {
    const rule = new RegExp(`\\.smt-danger-${level}\\s*\\{[^}]*background(-color)?:\\s*var\\(${token}\\)[^}]*color:\\s*var\\(--smt-ink\\)`).exec(css);
    assert.ok(rule, level);
  }
});
await check("the settings are registered off by default, world scope, shown in the settings", () => {
  const entry = read("smt-rpg.mjs");
  for (const key of ["optionalFlavorTables", "optionalDangerLevels"]) {
    const block = new RegExp(`register\\("smt-rpg", "${key}", \\{([\\s\\S]*?)\\}\\);`).exec(entry)?.[1] ?? "";
    assert.match(block, /scope: "world"/, key); assert.match(block, /config: true/, key);
    assert.match(block, /type: Boolean/, key); assert.match(block, /default: false/, key);
  }
});
await check("the sheet's roll buttons appear only when the setting is on", () => {
  const template = read("templates/actor/actor-sheet.hbs");
  assert.match(template, /\{\{#if flavorTables\}\}[\s\S]*data-action="rollFlavor"[\s\S]*\{\{\/if\}\}/);
  assert.match(read("module/sheets/actor-sheet.mjs"), /flavorTables: .*optionalFlavorTables/s);
});

console.log(`optional-flavor: ${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);

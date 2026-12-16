// Before the Conception optional rules (pp.269-271): yen, Human Form, Professional,
// Favorite Subject.
import { readFileSync } from "node:fs";
import { SMT } from "../module/config.mjs";
globalThis.CONFIG = { SMT };
let passed = 0, failed = 0;
function eq(actual, expected, label) {
  if (JSON.stringify(actual) === JSON.stringify(expected)) passed++;
  else { failed++; console.error(`${label}: expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`); }
}
let pc = {};
try { pc = await import("../module/helpers/pre-conception.mjs"); } catch (error) { console.error("pre-conception helper missing:", error.message); }
const safe = (name, ...args) => { try { return pc[name](...args); } catch (error) { return `threw ${error.message}`; } };

// p.269 MONEY: 20,000 yen per Luck; 1 macca = 1,000 yen when buying.
let yenBad = 0;
for (let luck = 0; luck <= 40; luck++) if (safe("startingYen", luck) !== luck * 20000) yenBad++;
eq(yenBad, 0, "starting yen is 20,000 x Luck at every Luck");
eq([safe("yenPrice", 0), safe("yenPrice", 1), safe("yenPrice", 150)], [0, 1000, 150000], "1 macca is 1,000 yen");

// p.270 requirements: Professional = Human (or Human Form); Favorite Subject = Human, Fiend.
eq(["human", "fiend", "demon", "npc"].map(type => safe("canTake", "professional", type)), [true, true, true, false], "Professional needs a human or a Human Form");
eq(["human", "fiend", "demon", "npc"].map(type => safe("canTake", "subject", type)), [true, true, true, false], "Favorite Subject: Human or Fiend (p.270), and a demon in Human Form by ruling (p.271 School Life)");
// Demons and fiends benefit only in Human Form; humans always.
const state = (extra = {}) => ({ humanForm: false, professions: ["Nurse"], subjects: ["Baseball"], outfit: "", ...extra });
eq(["human", "fiend", "demon"].map(type => safe("benefitsActive", type, state())), [true, false, false], "true form shuts the skills off for fiends and demons");
eq(["human", "fiend", "demon"].map(type => safe("benefitsActive", type, state({ humanForm: true }))), [true, true, true], "Human Form turns them on");

// Duplicates refused (p.270: "cannot select the same profession/keyword twice").
eq(safe("addKeyword", ["Nurse"], " nurse "), { error: "SMT.Optional.PreConception.Duplicate" }, "the same profession twice is refused, case and spacing aside");
eq(safe("addKeyword", ["Nurse"], "  "), { error: "SMT.Optional.PreConception.Empty" }, "an empty keyword is refused");
eq(safe("addKeyword", ["Nurse"], " Chef "), { list: ["Nurse", "Chef"] }, "a new keyword is trimmed and added");

// +20% to a related non-combat check (p.270).
eq([safe("subjectModifier", 0, ""), safe("subjectModifier", 0, "Baseball"), safe("subjectModifier", -10, "Baseball")], [0, 20, 10], "Favorite Subject adds +20 to the TN");
// Table ruling favoriteSubjectDemons: the printed Requires line (Human or Fiend) is the
// other reading.
{
  const prior = globalThis.game;
  globalThis.game = { settings: { get: (_s, k) => k === "ruling-favoriteSubjectDemons" ? "printed" : undefined } };
  try {
    eq(["human", "fiend", "demon"].map(type => safe("canTake", "subject", type)), [true, true, false], "printed: Favorite Subject needs a Human or a Fiend");
    eq(safe("canTake", "professional", "demon"), true, "printed: Professional still open to a demon in Human Form");
  } finally { globalThis.game = prior; }
  eq(SMT.rulings.favoriteSubjectDemons?.default, "humanForm", "the default lets a demon in Human Form take it");
}
const choices = (type, s) => safe("checkChoices", type, s);
eq(choices("human", state()), { professions: ["Nurse"], subjects: ["Baseball"] }, "a human is offered both");
eq(choices("fiend", state()), null, "a fiend in true form is offered neither");
eq(choices("fiend", state({ humanForm: true })), { professions: ["Nurse"], subjects: ["Baseball"] }, "a fiend in Human Form is offered both");
eq(choices("demon", state({ humanForm: true })), { professions: ["Nurse"], subjects: ["Baseball"] }, "a demon in Human Form gets Favorite Subject");
eq(choices("demon", state()), null, "a demon in true form gets neither");
eq(choices("human", state({ professions: [], subjects: [] })), null, "nothing to offer, no dialog");

// +5% Evasion TN in relevant clothes, lost to armor (p.270). One outfit at a time.
const dodge = (type, s, armor = false) => safe("outfitDodgeBonus", { type, state: s, armorEquipped: armor });
let dodgeRows = [];
for (const type of ["human", "fiend", "demon"]) for (const humanForm of [false, true]) for (const outfit of ["", "Nurse", "Baseball", "Chess"]) for (const armor of [false, true]) {
  const s = state({ humanForm, outfit });
  const relevant = s.professions.includes(outfit) || s.subjects.includes(outfit);
  const expected = !armor && relevant && (type === "human" || humanForm) ? 5 : 0;
  if (dodge(type, s, armor) !== expected) dodgeRows.push(`${type}/${humanForm}/${outfit}/${armor}`);
}
eq(dodgeRows, [], "outfit bonus: +5 only in relevant clothes, benefit active, no armor");

// Using a skill that is not passive or talk reveals the true form (p.270).
const types = Object.keys(SMT.skillTypes);
eq(types.filter(t => safe("revealsTrueForm", "fiend", state({ humanForm: true }), t)),
  types.filter(t => t !== "passive" && !t.startsWith("talk-")), "every non-passive, non-talk skill type reveals");
eq(types.some(t => safe("revealsTrueForm", "fiend", state(), t)) || types.some(t => safe("revealsTrueForm", "human", state({ humanForm: true }), t)),
  false, "nothing to reveal in true form, and humans have no other form");

// Off means off: with no setting registered every effect is inert.
globalThis.game = { settings: { get() { throw new Error("not registered"); } } };
eq(safe("ruleOn", "preConceptionSkills"), false, "an unregistered setting reads as off");
globalThis.game = { settings: { get: () => ({ some: "object" }) } };
eq(safe("ruleOn", "preConceptionSkills"), false, "only a literal true turns a rule on");
const actor = { type: "human", items: [], getFlag: () => state({ outfit: "Nurse" }) };
eq(safe("preConceptionDodgeBonus", actor), 0, "rule off: no dodge bonus");
globalThis.game = { settings: { get: (_s, key) => key === "preConceptionSkills" } };
eq(safe("preConceptionDodgeBonus", actor), 5, "rule on: the dressed human gains +5");
eq(safe("preConceptionDodgeBonus", { ...actor, items: [{ type: "gear", system: { gearType: "armor", equipped: true } }] }), 0, "equipped armor removes it");

// Wiring: creation pays yen, the shop charges yen, the sheet check offers the choices,
// skill use reveals the form, and the derived dodge TN takes the outfit bonus.
const src = path => readFileSync(new URL(path, import.meta.url), "utf8");
eq(/startingYen\(/.test(src("../module/helpers/character-creation.mjs")), true, "creation pays starting yen");
eq(/tradeCurrency\(/.test(src("../module/helpers/item-trade.mjs")), true, "the shop prices purchases through the yen rule");
eq(/checkChoices|preConceptionCheck/.test(src("../module/sheets/base-actor-sheet.mjs")), true, "sheet checks offer Professional and Favorite Subject");
eq(/revealTrueForm\(/.test(src("../module/documents/item.mjs")), true, "skill use reveals the true form");
eq(/preConceptionDodgeBonus\(/.test(src("../module/data/base-actor.mjs")), true, "dodge TN folds the outfit bonus");
// p.270: some keywords (math, linguistics) have no clothes. The GM judges, so only the
// GM picks the outfit; a player may still take it off.
{
  const write = value => ({ flags: { "smt-rpg": { preConception: { outfit: value } } } });
  const kept = (changed) => changed.flags?.["smt-rpg"]?.preConception?.outfit;
  const strip = (changed, isGM) => { safe("stripPlayerOutfit", changed, isGM); return changed; };
  eq(kept(strip(write("Math"), false)), undefined, "p.270 a player's outfit pick is dropped");
  eq(kept(strip(write("Nurse"), true)), "Nurse", "p.270 the GM's outfit pick stands");
  eq(kept(strip(write(""), false)), "", "a player may take the outfit off");
  const flat = { "flags.smt-rpg.preConception.outfit": "Math" };
  eq(Object.keys(strip(flat, false)), [], "p.270 a flattened player write is dropped too");
}
eq(/stripPlayerOutfit\(/.test(src("../module/documents/actor.mjs")), true, "every actor update passes the outfit guard");
eq(/name="flags\.smt-rpg\.preConception\.outfit"[^>]*\{\{#if preConception\.outfitLocked\}\}disabled\{\{\/if\}\}/.test(src("../templates/actor/actor-sheet.hbs")), true,
  "the outfit select is read-only for a player");
// A skill refused or cancelled before its action is spent has not been used: it
// reveals nothing (p.270).
{
  const use = src("../module/documents/item.mjs");
  const commit = use.indexOf("!(await pay({ turnKey: origin }))) return;");
  const planned = use.indexOf("noMultiAction: this.system.noMultiAction, pay");
  eq(commit > 0 && planned > 0 && planned < commit && use.indexOf("revealTrueForm(") > commit, true, "the true form shows only once the skill's action is spent");
}
const entry = src("../smt-rpg.mjs");
for (const key of ["preConceptionYen", "preConceptionSkills"]) {
  eq(new RegExp(`register\\("smt-rpg", "${key}"[\\s\\S]{0,240}default: false`).test(entry), true, `${key} is a world setting, off by default`);
}

// Trade: yen buys at 1,000 per macca with the rule on; macca untouched with it off.
globalThis.game = { user: { isGM: true }, packs: new Map(), i18n: { localize: k => k, format: k => k }, settings: { get: () => false } };
globalThis.ui = { notifications: { warn() {} } };
globalThis.foundry = { utils: { escapeHTML: s => s } };
globalThis.ChatMessage = { getSpeaker: () => ({}), create: async () => ({}) };
let tradeItem = null;
try { ({ tradeItem } = await import("../module/helpers/item-trade.mjs")); } catch {}
function shop(yen) {
  const source = { _id: "s", name: "Medicine", type: "consumable", system: { price: 30, sellPrice: 15, priceQuantity: 1, quantity: 1 } };
  const a = { id: "pc", name: "PC", type: "human", system: { macca: 100 }, flags: { "smt-rpg": { yen: 50000 } }, items: new Map(),
    getFlag(scope, key) { return this.flags[scope]?.[key]; },
    async update(data) { for (const [k, v] of Object.entries(data)) { if (k === "system.macca") this.system.macca = v; if (k === "flags.smt-rpg.yen") this.flags["smt-rpg"].yen = v; } },
    async createEmbeddedDocuments(_t, rows) { return rows.map((row, i) => ({ ...row, id: `n${i}` })); },
    async deleteEmbeddedDocuments() {} };
  game.settings.get = (_s, key) => key === "preConceptionYen" ? yen : false;
  game.packs = new Map([["world.p", { collection: "world.p", documentName: "Item", visible: true, getDocument: async () => ({ toObject: () => structuredClone(source) }) }]]);
  return { a, buy: quantity => tradeItem ? tradeItem({ actor: a, mode: "buy", packId: "world.p", itemId: "s", quantity, approved: true }) : false };
}
{
  const off = shop(false); await off.buy(2);
  eq([off.a.system.macca, off.a.flags["smt-rpg"].yen], [40, 50000], "rule off: purchase debits macca only");
  const on = shop(true); const ok = await on.buy(1);
  eq([ok, on.a.system.macca, on.a.flags["smt-rpg"].yen], [true, 100, 20000], "rule on: 30 macca costs 30,000 yen");
  const poor = shop(true); const refused = await poor.buy(2);
  eq([refused, poor.a.flags["smt-rpg"].yen], [false, 50000], "rule on: 60,000 yen is more than 50,000 held");
}
// p.271 ITEMS: "No items other than Medicine exist." Shopping in yen is shopping
// before the Conception, so the buy list is Medicine alone.
eq(["Medicine", "medicine", "Bead", "Life Stone", "Knife"].map(name => safe("preConceptionStock", { name }, true)), [true, true, false, false, false], "before the Conception only Medicine is sold");
eq(["Medicine", "Bead"].map(name => safe("preConceptionStock", { name }, false)), [true, true], "with yen off every item stays on sale");
// A form change a hook refuses is not announced; the acting user is told instead.
{
  const prior = { game: globalThis.game, ui: globalThis.ui, ChatMessage: globalThis.ChatMessage, foundry: globalThis.foundry };
  const notices = [], warnings = [];
  globalThis.game = { user: { isGM: false }, settings: { get: (_s, k) => k === "preConceptionSkills" },
    i18n: { localize: k => k, format: k => k } };
  globalThis.ui = { notifications: { warn: m => warnings.push(m) } };
  globalThis.ChatMessage = { getSpeaker: () => ({}), create: async d => { notices.push(d.content); } };
  globalThis.foundry = { utils: { escapeHTML: String } };
  const demon = { type: "demon", name: "Pixie", flags: { "smt-rpg": { preConception: { humanForm: true } } },
    getFlag(s, k) { return this.flags[s]?.[k]; }, async update() {} };
  try {
    await pc.revealTrueForm(demon, { name: "Zio", system: { skillType: "magic" } });
    await pc.toggleHumanForm(demon);
  } catch (error) { warnings.push(`threw ${error.message}`); }
  eq([notices.length, warnings], [0, ["SMT.Write.Refused", "SMT.Write.Refused"]], "a refused form change posts no notice and warns");
  Object.assign(globalThis, prior);
}
console.log(`pre-conception: ${passed} passed, ${failed} failed`);
process.exitCode = failed ? 1 : 0;

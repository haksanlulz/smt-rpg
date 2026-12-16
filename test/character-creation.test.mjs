// Construction imports and actual skill/creation document writes, pp.34-49.
import { SMT } from "../module/config.mjs";
import { parseCharacterOptions } from "../module/importer/character-parse.mjs";
import { classSkillChoices, learnLevelSkills, initializeCharacter, learnChosenSkill, resolveImportedItems, needsInitialization } from "../module/helpers/character-creation.mjs";
globalThis.CONFIG = { SMT };
Math.clamp = (n, min, max) => Math.max(min, Math.min(max, n));
let passed = 0, failed = 0;
function eq(actual, expected, label) {
  if (JSON.stringify(actual) === JSON.stringify(expected)) passed++;
  else { failed++; console.error(`${label}: expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`); }
}
function line(text, y, x = 40) { return [[x, y, text]]; }
const pages = { 37: [], 48: [], 49: [], 50: [] };
for (let i = 0; i < 10; i++) pages[37].push([75, 97 + i * 15, String((i + 1) % 10)], [96, 97 + i * 15, `Spell${i}`], [172, 97 + i * 15, `Move${i}`]);
["Class Starting Skills", "Core One: Synthetic effect", "Core Two: Synthetic effect", "Core Three (Talk Skill): Synthetic effect", "1. SUBCLASS"]
  .forEach((text, i) => pages[48].push(...line(text, 20 + i * 15)));
for (const [i, name] of ["Alpha", "Beta", "Gamma", "Delta", "Epsilon", "Zeta", "Eta", "Theta"].entries()) {
  const page = i < 4 ? 49 : 50;
  const base = (i % 4) * 130;
  [name, "Description: Synthetic class", "Stats: Strength 2, Magic 3, Vitality 4, Agility 1, Luck 2",
    "Items: Synthetic Sword (Power 7), Synthetic Cure (Recover 2 HP)",
    "Skill Acquisition:", "• LV1: First Move", "• LV5: Later Move"].forEach((text, j) => pages[page].push(...line(text, base + j * 15)));
}
const parsed = parseCharacterOptions(pages);
eq(parsed.errs, [], "synthetic complete creation pages parse");
eq(parsed.options.subclasses.alpha.stats, { strength: 2, magic: 3, vitality: 4, agility: 1, luck: 2 }, "five source stats retained");
eq(parsed.options.subclasses.alpha.items, ["Synthetic Sword", "Synthetic Cure"], "item descriptions do not contaminate names");
eq(parsed.options.subclasses.alpha.skills, [{ level: 1, name: "First Move" }, { level: 5, name: "Later Move" }], "class levels retained");
eq(parsed.options.extraSkillTable.at(-1), { roll: 10, skills: ["Spell9", "Move9"] }, "zero die face maps to ten without merging columns");
eq(parseCharacterOptions({}).errs.length, 3, "missing pages cannot pass completeness");
const options = { extraSkills: ["Extra"], humanStarterSkills: ["Core"], subclasses: {
  test: { name: "Synthetic", stats: { strength: 2, magic: 2, vitality: 2, agility: 2, luck: 2 },
    skills: [{ name: "Alpha", level: 1 }, { name: "Beta", level: 2 }], items: [] }
} };
const responses = [];
globalThis.game = { i18n: { localize: key => key, format: key => key }, settings: { get: () => options },
  user: { isGM: true }, packs: new Map() };
const prompts = [];
globalThis.foundry = { utils: { escapeHTML: String }, applications: { api: { DialogV2: { prompt: async options => { prompts.push(options.content); return responses.shift(); } } } } };
globalThis.ui = { notifications: { warn() {} } };
const fetches = [];
const records = ["Alpha", "Beta", "Gamma", "Core", "Extra"].map((name, i) => ({
  _id: String(i), name, type: "skill", system: { skillType: "passive" }, toObject() { return { name: this.name, type: this.type, system: this.system }; }
}));
game.packs.set("world.smt-skills", { collection: "world.smt-skills", visible: true, documentName: "Item",
  async getIndex() { return new Map(records.map(row => [row._id, row])); },
  async getDocument(id) { fetches.push([id]); return records.find(row => row._id === id); },
  async getDocuments(query = {}) { const ids = query._id__in ?? records.map(row => row._id); fetches.push(ids); return records.filter(row => ids.includes(row._id)); }
});
// Flags are kept flat for getFlag; "flags.smt-rpg" reads the same object, so a written
// flag reads back by its path.
const scoped = flags => Object.defineProperty(flags, "smt-rpg", { get() { return flags; }, configurable: true });
function actor(type, level = 1) {
  return { type, name: "Synthetic", system: { level, subclass: "test", exp: 100, expMultiplier: 1,
    hp: { max: 20 }, mp: { max: 10 }, fatePoints: { max: 5 } }, flags: scoped({}), items: [],
    getFlag(scope, key) { return this.flags[key]; },
    async update(changes) {
      for (const [key, value] of Object.entries(changes)) {
        if (key === "system" || key === "flags") { this[key] = structuredClone(value); if (key === "flags") scoped(this.flags); continue; }
        if (key.startsWith("flags.smt-rpg.")) this.flags[key.slice(14)] = value;
        else if (key.startsWith("system.")) {
          const path = key.slice(7).split(".");
          if (path.length === 2) this.system[path[0]][path[1]] = value;
          else this.system[path[0]] = value;
        }
      }
    },
    async createEmbeddedDocuments(type, rows) {
      const created = rows.map((row, i) => ({ ...structuredClone(row), id: `item${this.items.length + i}` }));
      this.items.push(...created); return created;
    },
    async deleteEmbeddedDocuments(type, ids) { this.items = this.items.filter(item => !ids.includes(item.id)); }
  };
}
const fiend = actor("fiend", 5);
fiend.items = [
  { id: "m1", type: "magatama", system: { ingested: true, skillList: [{ skillName: "Alpha", learnLevel: 1 }, { skillName: "Gamma", learnLevel: 5 }] } },
  { id: "m2", type: "magatama", system: { ingested: true, skillList: [{ skillName: "Beta", learnLevel: 2 }] } },
  { id: "m3", type: "magatama", system: { ingested: false, skillList: [{ skillName: "Extra", learnLevel: 1 }] } }
];
eq(classSkillChoices(fiend).map(row => row.name), ["Alpha", "Beta", "Gamma"], "all ingested Magatama contribute, carried does not");
await learnLevelSkills(fiend, { classSkill: "Beta" });
eq(fiend.items.filter(item => item.type === "skill").map(item => item.name), ["Beta"], "one advancement grants one chosen skill only");
eq(classSkillChoices(fiend).map(row => row.name), ["Alpha", "Gamma"], "owned class skill no longer offered");
const human = actor("human");
const manual = actor("human", 2);
manual.system.subclass = "swordsman";
manual.system.subclassSkills = {
  swordsman: [{name: "Beta", level: 2}, {name: "Gamma", level: 5}],
  brawler: [{name: "Alpha", level: 1}],
  test: [{name: "Extra", level: 2}]
};
eq(classSkillChoices(manual), [{name:"Beta",level:2}], "an unimported subclass offers its own authored skills up to the earned level");
await learnLevelSkills(manual,{classSkill:"Beta"});
eq(manual.items.map(i=>i.name), ["Beta"], "the earned authored class skill is actually embedded");
manual.system.subclass = "brawler";
eq(classSkillChoices(manual).map(row=>row.name), ["Alpha"], "changing subclass does not offer the previous subclass's schedule");
manual.system.subclass = "test";
eq(classSkillChoices(manual).map(row=>row.name), ["Alpha"], "an imported subclass schedule overrides the authored schedule");
responses.push("test", "Extra");
await initializeCharacter(human);
eq(human.items.map(item => item.name), ["Core", "Alpha", "Extra"], "guided creation gives imported class starters plus extra skill");
eq(human.system.macca, 50, "level-one starting macca");
eq(human.system.exp, 100, "construction never deletes previously banked EXP");
eq([human.system.hp.value, human.system.mp.value, human.system.fatePoints.value], [20, 10, 5], "creation restores initial resources");
eq(human.flags.characterInitialized, true, "creation records completion to prevent duplicate awards");
await initializeCharacter(human);
eq(human.items.length, 3, "initialization cannot award a second copy");
const cancelled = actor("human");
responses.push("test", null);
await initializeCharacter(cancelled);
eq([cancelled.items.length, cancelled.system.macca, cancelled.flags.characterInitialized], [0, undefined, undefined], "cancelling late creation rolls back class items, money and completion");
// p.269 starting yen is 20,000 times the Luck stat, and p.57 uses a stat's total,
// modifiers included: the finished character's Luck, not the class base.
{
  const get = game.settings.get;
  game.settings.get = (_s, key) => key === "preConceptionYen" ? true : options;
  for (const bonus of [0, 3]) {
    const pc = actor("human");
    Object.defineProperty(pc.system, "luckTotal", { get() { return Math.min(this.luck + bonus, CONFIG.SMT.statCap); }, enumerable: false });
    responses.push("test", "Extra");
    await initializeCharacter(pc);
    eq(pc.flags.yen, (2 + bonus) * 20000, `starting yen from total Luck, modifier ${bonus}`);
  }
  game.settings.get = get;
}

// pp.112-113: "May only be learned by Mitra" and the like bind every free talk pick,
// at creation (p.39 fiend talk skill) and on an "Any 1 Talk Skill" class row.
records.push(
  { _id: "t1", name: "Scout", type: "skill", system: { skillType: "talk-approach" } },
  { _id: "t2", name: "Death Pact", type: "skill", system: { skillType: "talk-approach", userRestriction: "Mitra" } },
  { _id: "t3", name: "Maiden's Plea", type: "skill", system: { skillType: "talk-support", userRestriction: "Kikuri-Hime" } },
  { _id: "s1", name: "Starter", type: "magatama", system: { isStarter: true, skillList: [] } }
);
for (const row of records.slice(-4)) row.toObject = function () { return { name: this.name, type: this.type, system: structuredClone(this.system) }; };
const offered = () => [...prompts.at(-1).matchAll(/<option value="([^"]*)">/g)].map(m => m[1]).filter(Boolean);
{
  const anyTalk = actor("human", 10);
  responses.push("");
  await learnChosenSkill(anyTalk, "Any 1 Talk Skill", { native: true });
  eq(offered(), ["Scout"], "an Any Talk Skill pick omits talk skills restricted to a named demon");
  const mitra = actor("demon", 10);
  mitra.name = "Mitra";
  responses.push("");
  await learnChosenSkill(mitra, "Any 1 Talk Skill", { native: true });
  eq(offered(), ["Scout", "Death Pact"], "the named demon is still offered its own talk skill");
  const newFiend = actor("fiend");
  responses.push("Starter", null);
  await initializeCharacter(newFiend);
  eq(offered(), ["Scout"], "a fiend's starting talk skill omits restricted talk skills");
}
// Seen in play: a player away from the server picked a Magatama and nothing seemed to
// happen, because the next list fetched every skill from the server one at a time. A
// pack's matching items now come in one request.
{
  fetches.length = 0;
  const rows = await resolveImportedItems(null, "skill");
  eq(rows.map(row => row.name), records.filter(row => row.type === "skill").map(row => row.name), "every matching item is returned, in index order");
  eq(fetches.length, 1, "one request per pack, not one per item");
}
{
  // Create character is offered on world actors only; a compendium entry is a template.
  const flagged = flags => ({ pack: null, getFlag: (scope, key) => flags[key] });
  eq(needsInitialization(flagged({})), true, "a new world actor offers Create character");
  eq(needsInitialization(flagged({ characterInitialized: true })), false, "an initialized actor does not");
  eq(needsInitialization({ ...flagged({}), pack: "world.demons" }), false, "a compendium demon does not");
}
// Foundry refuses a write a hook vetoes by resolving without it. A creation step that
// did not land fails the creation, which is rolled back and can be run again.
{
  const warnings = [], warn = ui.notifications.warn;
  ui.notifications.warn = message => warnings.push(message);
  const refusedSkills = actor("human");
  refusedSkills.createEmbeddedDocuments = async () => [];
  responses.push("test"); // creation stops at the first starting skill, before the extra-skill prompt
  eq(await initializeCharacter(refusedSkills), null, "a refused starting-skill write fails creation");
  eq([refusedSkills.flags.characterInitialized, warnings.at(-1)], [undefined, "SMT.Creation.Failed"], "the character is not marked created, and the user is told");
  const refusedFinish = actor("human");
  const update = refusedFinish.update;
  refusedFinish.update = async function (changes) { if (!("flags.smt-rpg.characterInitialized" in changes)) return update.call(this, changes); };
  responses.push("test", "Extra");
  eq(await initializeCharacter(refusedFinish), null, "a refused completion write fails creation");
  eq(warnings.at(-1), "SMT.Creation.Failed", "and the user is told");
  ui.notifications.warn = warn;
}
{
  // A class skill learned on level-up whose claim is refused leaves the level-up open.
  const warnings = [], warn = ui.notifications.warn;
  ui.notifications.warn = message => warnings.push(message);
  const leveled = actor("fiend", 5);
  leveled.items = [{ id: "m1", type: "magatama", system: { ingested: true, skillList: [{ skillName: "Beta", learnLevel: 2 }] } }];
  const update = leveled.update;
  leveled.update = async function (changes) { if (!("flags.smt-rpg.classSkillsLearned" in changes)) return update.call(this, changes); };
  let threw = false;
  try { await learnLevelSkills(leveled, { classSkill: "Beta" }); } catch { threw = true; }
  eq([threw, warnings.at(-1)], [true, "SMT.Write.Refused"], "a refused class-skill claim stops the level-up and warns");
  ui.notifications.warn = warn;
}
console.log(`character-creation: ${passed} passed, ${failed} failed`);
process.exitCode = failed ? 1 : 0;

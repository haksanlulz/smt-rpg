// Talk-table records must remain talk skills through compendium Item creation.
// Synthetic effects only; the optional corpus leg reads the user's local import.
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { SMT } from "../module/config.mjs";
import { buildSkillSystem, skillTypeFrom, skillPackEntries } from "../module/helpers/skill-compendium.mjs";
import { talkCheckBonus } from "../module/helpers/negotiation.mjs";

globalThis.CONFIG = { SMT };
let passed = 0, failed = 0;
function check(label, fn) {
  try { fn(); passed++; }
  catch (error) { failed++; console.error(`  FAIL ${label}: ${error.message}`); }
}

const approach = {
  name: "Jive Talk", kind: "talk", use: "approach", modifier: 20,
  impress: [], offend: [], effect: "Synthetic approach effect.", page: 112
};
const support = {
  name: "Example Interjection", kind: "talk", use: "support", modifier: 10,
  impress: [{ speaker: "Example speaker", subject: "Example subject" },
    { speaker: "Second speaker", subject: "Second subject" }],
  offend: [{ speaker: "", subject: "Example subject" }],
  effect: "Synthetic support effect.", page: 113
};
const conflictingCorpus = { type: "Talk", cost: "7 MP", potency: 99, element: "Fire", target: "All", tn: 80 };

check("listed approach resolves without a demon printing", () => {
  assert.equal(skillTypeFrom({ listed: approach }), SMT.talk.approachType);
});
check("listed support takes precedence over a generic corpus Talk type", () => {
  assert.equal(skillTypeFrom({ listed: support, corpus: conflictingCorpus }), SMT.talk.supportType);
});
check("talk Items carry their table metadata and no inferred combat payload", () => {
  const system = buildSkillSystem({ listed: approach, corpus: conflictingCorpus });
  assert.equal(system.skillType, SMT.talk.approachType);
  assert.equal(system.element, "none");
  assert.deepEqual(system.cost, { value: 0, resource: "none" });
  assert.equal(system.power, 0);
  assert.equal(system.targets, "1");
  assert.equal(system.customTN, undefined);
  assert.equal(system.effectDescription, approach.effect);
  assert.deepEqual(system.talk, { modifier: 20, impress: [], offend: [] });
});
check("multi-row and subject-only conditions survive without aliasing input", () => {
  const system = buildSkillSystem({ listed: support });
  assert.deepEqual(system.talk, { modifier: 10, impress: support.impress, offend: support.offend });
  system.talk.impress[0].speaker = "Changed";
  assert.equal(support.impress[0].speaker, "Example speaker");
});
check("a pack contains one complete talk entry even when the corpus repeats it", () => {
  const entries = skillPackEntries([approach], [{ skills: [{ name: "Jive Talk", ...conflictingCorpus }] }]);
  assert.equal(entries.length, 1);
  assert.deepEqual(buildSkillSystem(entries[0]).talk, { modifier: 20, impress: [], offend: [] });
});
check("negotiation reads the imported modifier, retaining the legacy default", () => {
  assert.equal(talkCheckBonus(true, 10), 10);
  assert.equal(talkCheckBonus(true, 0), 0);
  assert.equal(talkCheckBonus(true, -5), -5);
  assert.equal(talkCheckBonus(true), SMT.negotiation.talkBonus);
  assert.equal(talkCheckBonus(true, null), SMT.negotiation.talkBonus);
  assert.equal(talkCheckBonus(true, NaN), SMT.negotiation.talkBonus);
  assert.equal(talkCheckBonus(false, 20), 0);
});

// Execute the production schema declarations with descriptor-only Field classes.
// Validate payloads recursively against those declarations, not a copied field list.
// This is a schema contract check, not a claim that Foundry loaded the document.
class Field { constructor(options = {}) { this.options = options; } }
class SchemaField extends Field { constructor(fields) { super(); this.fields = fields; } }
class ArrayField extends Field { constructor(element) { super(); this.element = element; } }
class NumberField extends Field {}
class StringField extends Field {}
class BooleanField extends Field {}
globalThis.foundry = { data: { fields: { SchemaField, ArrayField, NumberField, StringField, BooleanField } },
  abstract: { TypeDataModel: class {} }, utils: { randomID: () => Math.random().toString(36).slice(2) } };
const { default: SkillData } = await import("../module/data/skill-data.mjs");
const schema = new SchemaField(SkillData.defineSchema());
function validate(field, value, path = "system") {
  assert.ok(field, `${path} is declared`);
  if (field instanceof SchemaField) {
    assert.equal(typeof value, "object", path);
    for (const [key, entry] of Object.entries(value)) validate(field.fields[key], entry, `${path}.${key}`);
  } else if (field instanceof ArrayField) {
    assert.ok(Array.isArray(value), path);
    value.forEach((entry, i) => validate(field.element, entry, `${path}[${i}]`));
  } else {
    const options = field.options;
    assert.equal(typeof value, field instanceof NumberField ? "number" : field instanceof BooleanField ? "boolean" : "string", path);
    if (options.integer) assert.ok(Number.isInteger(value), path);
    if (options.min !== undefined) assert.ok(value >= options.min, path);
    if (options.max !== undefined) assert.ok(value <= options.max, path);
    if (options.choices) assert.ok(options.choices.includes(value), path);
  }
}
for (const listed of [approach, support]) {
  check(`${listed.name} builder output matches the production schema`, () => {
    const system = buildSkillSystem({ listed });
    assert.ok(system.talk, "talk metadata exists");
    validate(schema, system);
  });
}
check("legacy talk Items receive the configured bonus by default", () => {
  assert.equal(schema.fields.talk?.fields.modifier.options.initial, SMT.negotiation.talkBonus);
});
check("the schema check rejects missing fields and invalid talk payloads", () => {
  assert.throws(() => validate(schema, { missing: 1 }));
  assert.throws(() => validate(schema, { talk: { modifier: "20" } }));
  assert.throws(() => validate(schema, { talk: { impress: [{ speaker: 5, subject: "" }] } }));
});

// Exercise the actual Item -> negotiation helper -> card payload path under a
// minimal document/UI stub. This catches a modifier that is stored but never read.
globalThis.Item = class { constructor(data) { Object.assign(this, data); } };
const { default: SMTItem } = await import("../module/documents/item.mjs");
const talker = { id: "speaker", name: "Speaker", type: "fiend", items: [],
  system: { negotiationTN: 30, macca: 0 }, getActiveTokens: () => [] };
const target = { id: "subject", name: "Subject", system: { negotiable: true }, getActiveTokens: () => [] };
let rendered, flagged, currentMessage;
const actors = Object.assign([talker, target], { get: id => [talker, target].find(a => a.id === id) });
globalThis.game = { user: { isGM: true, targets: { first: () => ({ actor: target }) } }, actors,
  settings: { get: (_scope, key) => key === "partyState" ? {} : 0 }, i18n: { localize: key => key, format: key => key } };
globalThis.fromUuidSync = () => null;
globalThis.Roll = class { constructor() { this.total = 25; } async evaluate() { return this; } };
globalThis.ChatMessage = { getSpeaker: () => ({}), create: async data => {
  currentMessage = { id: "message", ...data, getFlag() { return flagged; },
    setFlag: async (_scope, _key, value) => { flagged = structuredClone(value); }, update: async () => {} };
  return currentMessage;
} };
CONFIG.sounds = { dice: "" };
foundry.applications = {
  api: { DialogV2: { confirm: async () => false, prompt: async () => "neutral" } },
  handlebars: { renderTemplate: async (_template, context) => { rendered = context; return ""; } }
};
for (const modifier of [0, 10, 20, undefined]) {
  try {
    const system = buildSkillSystem({ listed: { ...approach, modifier: modifier ?? 20 } });
    if (modifier === undefined) delete system.talk; // an older Item has no talk metadata
    await new SMTItem({ name: "Jive Talk", type: "skill", system })._talk(talker);
    const { payNegotiationDemand } = await import("../module/helpers/negotiation.mjs");
    await payNegotiationDemand(currentMessage, false);
    check(`actual talk card uses modifier ${modifier ?? "legacy"}`, () => {
      const tn = 30 + (modifier ?? SMT.negotiation.talkBonus);
      assert.equal(rendered.check.tn, tn);
      assert.equal(flagged.check.tn, tn);
    });
  } catch (error) { check("talk Item integration", () => { throw error; }); }
}

const localSkills = new URL("../data-local/skill-stats.json", import.meta.url);
// Exercise the sheet's actual row action on a skill that already has paired rows.
foundry.applications.api.HandlebarsApplicationMixin = base => base;
foundry.applications.sheets = { ItemSheetV2: class {} };
const { default: ItemSheet } = await import("../module/sheets/item-sheet.mjs");
const conditions = structuredClone(support);
const sheet = { isEditable: true, document: {
  system: { talk: conditions }, async update(fields) {
    for (const [path, value] of Object.entries(fields)) conditions[path.split(".").at(-1)] = value;
  }
} };
const editRow = dataset => ItemSheet.DEFAULT_OPTIONS.actions.editTalkConditions.call(sheet, null, { dataset });
await editRow({group: "offend"});
await editRow({group: "impress", index: "0"});
check("editing talk rows preserves neighboring and opposite conditions", () => {
  assert.deepEqual(conditions.impress, [support.impress[1]]);
  assert.deepEqual(conditions.offend, [support.offend[0], { speaker: "", subject: "" }]);
});

// p.112-113: four talk skills name the one demon that may learn them, in the Effect
// cell. The talk branch returned before the Note-column restriction was read, so
// creation and fusion inheritance offered Soul Recruit to anyone.
check("a talk skill learnable by one demon carries that restriction", () => {
  const only = { ...approach, name: "Soul Recruit", effect: "Begin negotiation with 1 enemy demon. May only be learned by Valkyrie." };
  assert.equal(buildSkillSystem({ listed: only }).userRestriction, "Valkyrie");
});
check("a restriction mid-sentence ends at its full stop", () => {
  const only = { ...approach, effect: "Begin negotiation. May only be learned by Mitra. If demand is refused, then 65%." };
  assert.equal(buildSkillSystem({ listed: only }).userRestriction, "Mitra");
});
check("an unrestricted talk skill carries no restriction", () => {
  assert.equal(buildSkillSystem({ listed: approach }).userRestriction, undefined);
});

if (existsSync(localSkills)) {
  const skills = JSON.parse(readFileSync(localSkills, "utf8")).skills;
  const talks = skills.filter(s => s.kind === "talk");
  check("the local import restricts exactly the four one-demon talk skills", () => {
    const restricted = talks.map(listed => [listed.name, buildSkillSystem({ listed }).userRestriction]).filter(([, r]) => r);
    assert.deepEqual(restricted.map(([, r]) => r).sort(), ["Kikuri-Hime", "Loki", "Mitra", "Valkyrie"]);
  });
  check("the local PDF import supplies all 26 talk entries", () => assert.equal(talks.length, 26));
  for (const listed of talks) {
    check(`${listed.name} local import builds a schema-valid talk Item`, () => {
      const system = buildSkillSystem({ listed });
      assert.ok(system.talk);
      validate(schema, system);
    });
  }
} else console.log("  SKIPPED: rulebook tables not present; the checks against the printed book were skipped.");

console.log(`\nsmt-rpg talk-skill-items tests: ${passed} passed, ${failed} failed`);
process.exitCode = failed ? 1 : 0;

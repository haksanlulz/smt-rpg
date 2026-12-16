// Execute production schema declarations against transformation payloads.
// Field descriptors stand in for Foundry; this is not a live DataModel load.
import assert from "node:assert/strict";
import { SMT } from "../module/config.mjs";
globalThis.CONFIG = {SMT};
class Field {constructor(options = {}) {this.options = options;}}
class SchemaField extends Field {constructor(fields) {super();this.fields = fields;}}
class ArrayField extends Field {constructor(element, options) {super(options);this.element = element;}}
class NumberField extends Field {}
class StringField extends Field {}
class HTMLField extends StringField {}
class ObjectField extends Field {}
class BooleanField extends Field {}
globalThis.foundry = {data: {fields: {SchemaField, ArrayField, NumberField, StringField, HTMLField, ObjectField, BooleanField}}, abstract: {TypeDataModel: class {}}};
const {default: DemonData} = await import("../module/data/demon-data.mjs");
const {default: SkillData} = await import("../module/data/skill-data.mjs");
const {buildFusionResult} = await import("../module/helpers/fusion.mjs");
const {increaseDemonStats} = await import("../module/helpers/transformations.mjs");
let assertions = 0;
function validateField(value, field, path) {
  assert.ok(field, `${path}: declared field`); assertions++;
  if (field instanceof SchemaField) { assert.equal(typeof value, "object", path); assertions++; validate(value, field.fields, path); }
  else if (field instanceof ArrayField) { assert.ok(Array.isArray(value), path); assertions++; value.forEach((v, i) => validateField(v, field.element, `${path}[${i}]`)); }
  else if (field instanceof NumberField) {
    assert.ok(Number.isFinite(value), path); assertions++;
    if (field.options.integer) {assert.ok(Number.isInteger(value), path); assertions++;}
    if (field.options.min !== undefined) {assert.ok(value >= field.options.min, path); assertions++;}
    if (field.options.max !== undefined) {assert.ok(value <= field.options.max, path); assertions++;}
  } else if (field instanceof StringField) {
    assert.equal(typeof value, "string", path); assertions++;
    if (field.options.choices) {assert.ok((Array.isArray(field.options.choices) ? field.options.choices : Object.keys(field.options.choices)).includes(value), path); assertions++;}
  } else if (field instanceof BooleanField) {assert.equal(typeof value, "boolean", path); assertions++;}
  else {assert.ok(value && typeof value === "object", path); assertions++;}
}
function validate(value, schema, path) {for (const [key, child] of Object.entries(value)) validateField(child, schema[key], `${path}.${key}`);}
const source = {name: "Synthetic", clan: "fairy", level: 2, stats: {strength: 3, magic: 4, vitality: 5, agility: 6, luck: 7},
  favoredStat: "magic", affinities: "Strong Fire", behavior: "Kind/Woman/Adult", inheritTraits: "Mouth Lunge",
  skills: [{name: "Synthetic Initial", learnLv: 2}, {name: "Synthetic Future", learnLv: 4}], evolvePath: {demonName: "Synthetic Next", level: 8, partyLevel: 12}};
const built = buildFusionResult({stats: source});
validate(built.system, DemonData.defineSchema(), "normal");
for (const item of built.items) validate(item.system, SkillData.defineSchema(), item.name);
const grown = await increaseDemonStats(built.system, 24, {sacrifice: true, chooseStat: async () => "luck", rollD10: async () => 3});
validate(grown, DemonData.defineSchema(), "sacrifice");
validate({...grown, fateMaxPenalty: 3}, DemonData.defineSchema(), "mitama");
console.log(`transformation-schema: ${assertions} passed, 0 failed`);

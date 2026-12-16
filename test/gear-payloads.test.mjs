// Runtime evaluation of the actual schema declarations, not a second field list.
import { readFileSync, existsSync } from "node:fs";
import { SMT } from "../module/config.mjs";
import { buildGearItemPayloads } from "../module/helpers/gear-compendium.mjs";
globalThis.CONFIG = { SMT };
class Field { constructor(options = {}) { this.options = options; } }
class SchemaField extends Field { constructor(fields) { super(); this.fields = fields; } }
class NumberField extends Field {}
class StringField extends Field {}
class BooleanField extends Field {}
globalThis.foundry = { data: { fields: { SchemaField, NumberField, StringField, BooleanField } }, abstract: { TypeDataModel: class {} } };
const { default: ConsumableData } = await import("../module/data/consumable-data.mjs");
const { default: GearData } = await import("../module/data/gear-data.mjs");
let passed = 0, failed = 0;
const failures = [];
function assert(value, label) { if (value) passed++; else { failed++; failures.push(label); } }
function validate(data, fields, label) {
  for (const [key, value] of Object.entries(data)) {
    const field = fields[key];
    assert(!!field, `${label}.${key}: declared field`);
    if (!field) continue;
    if (field instanceof SchemaField) {
      assert(value && typeof value === "object" && !Array.isArray(value), `${label}.${key}: object`);
      if (value && typeof value === "object") validate(value, field.fields, `${label}.${key}`);
    } else if (field instanceof StringField) {
      assert(typeof value === "string", `${label}.${key}: string`);
      if (field.options.choices) assert(field.options.choices.includes(value), `${label}.${key}: choice ${value}`);
    } else if (field instanceof NumberField) {
      if (value === null && field.options.nullable) continue;
      assert(Number.isFinite(value), `${label}.${key}: finite number`);
      if (field.options.integer) assert(Number.isInteger(value), `${label}.${key}: integer`);
      if (field.options.min !== undefined) assert(value >= field.options.min, `${label}.${key}: min`);
      if (field.options.max !== undefined) assert(value <= field.options.max, `${label}.${key}: max`);
    } else if (field instanceof BooleanField) assert(typeof value === "boolean", `${label}.${key}: boolean`);
  }
}
const synthetic = buildGearItemPayloads([
  { name: "Synthetic Full HP", effect: "One ally recovers all HP." },
  { name: "Synthetic Full MP", effect: "All allies recover all MP." },
  { name: "Synthetic Incense", effect: "One ally increases their Magic by 1 and recovers all HP." },
  { name: "Synthetic Cure", effect: "All allies recover from Restrain, Sleep, and Panic." },
  { name: "Synthetic Conditional", effect: "Deal Force damage equal to base magical power + 5 to all enemies; 30% chance to Instant Kill Stoned targets." }
], [{ name: "Synthetic Grenade", type: "Weapon (Grenade)", gearPower: 10, effect: "Deals Fire damage to all enemies." },
  { name: "Synthetic Gun", type: "Weapon (Firearm)", gearPower: 12, effect: "May attack all enemies, but doing so spends 10 ammo. Ammo Count 30." }]);
const validatePayloads = payloads => { for (const item of payloads) validate(item.system, (item.type === "consumable" ? ConsumableData : GearData).defineSchema(), item.name); };
validatePayloads(synthetic.payloads);
const byName = new Map(synthetic.payloads.map(row => [row.name, row.system]));
assert(byName.get("Synthetic Incense").statIncrease === "magic", "incense carries its stat increase");
assert(byName.get("Synthetic Conditional").killCondition?.ailment === "stone", "conditional death remains conditional");
assert(byName.get("Synthetic Grenade").consumableType === "grenade", "grenade retains hit-check identity");
assert(byName.get("Synthetic Gun").burstAmmo === 10, "burst ammo survives import");
const local = new URL("../data-local/gear-stats.json", import.meta.url);
if (existsSync(local)) {
  const source = JSON.parse(readFileSync(local, "utf8"));
  const { payloads, caveats } = buildGearItemPayloads(source.consumables, source.gear);
  validatePayloads(payloads);
  assert(caveats.length === 0, "all printed item effects have structured payloads");
  for (const item of payloads.filter(row => row.type === "consumable")) {
    const s = item.system;
    assert(s.healFullHP || s.healFullMP || s.healHP || s.healMP || s.revive || s.curesAilment
      || s.attackElement || s.barrier || s.buffEffect || s.specialEffect || s.consumableType === "ammo",
    `${item.name}: imported item has a mechanically usable effect`);
  }
} else console.log("SKIPPED: rulebook tables not present; the checks against the printed book were skipped.");
console.log(`gear-payloads: ${passed} passed, ${failed} failed`);
for (const failure of failures) console.error(failure);
process.exitCode = failed ? 1 : 0;

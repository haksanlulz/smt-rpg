// Damage zones and dark zones (p.240); Liftoma / Lightoma / Riberama and their items
// (p.101, p.117). `node test/zones.test.mjs` (exit 0 pass, 1 fail).
//
// p.240: each Kagutsuchi phase spent in a damage zone costs 10% of HP with a 20% chance
// of Poison, unless the party has a lift effect. Entering a dark zone needs one party
// Luck success or the party is lost; combat there raises the ambush chance to 50% and
// gives enemies +1d10 initiative, unless Lightoma is running.
//
// explorationEffects() computes ignoreDamageZones, ignoreDarkZones and
// encounterRateMultiplier, and this suite checks what reads each of them.

import { readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { SMT } from "../module/config.mjs";

if (typeof Math.clamp !== "function") Math.clamp = (v, lo, hi) => Math.min(Math.max(v, lo), hi);
globalThis.CONFIG = { SMT };
const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const read = rel => readFileSync(join(ROOT, rel), "utf8");

let passed = 0, failed = 0;
const failures = [];
function eq(actual, expected, label) {
  const a = JSON.stringify(actual), e = JSON.stringify(expected);
  if (a === e) passed++; else { failed++; failures.push(`${label}\n    expected ${e}\n    got      ${a}`); }
}
const ok = (cond, label) => eq(!!cond, true, label);

const zones = await import("../module/helpers/zones.mjs");
const {
  ZONE_TYPES, regionsHaveZone, damageZoneLoss, darkZoneLost, darkZoneEncounterEffect,
  darkZoneInitiativeFormula, newPassingCheckCount, applyDamageZonePhase
} = zones;
const { explorationEffects } = await import("../module/helpers/exploration-effects.mjs");

// ------------------------------------------------------------- printed numbers
eq(SMT.zones.damageHpPercent, 10, "p.240: 10% of HP per phase");
eq(SMT.zones.damagePoisonChance, 20, "p.240: 20% chance of Poison");
eq(SMT.zones.darkAmbushChance, 50, "p.240: ambush chance goes up to 50%");
eq(SMT.zones.darkInitiativeBonus, "1d10", "p.240: enemies +1d10 initiative");

// --------------------------------------------------------- damage-zone loss sweep
// Property: loss is floor(max/10), never negative, never above max, monotone in max.
let prev = 0;
for (let max = 0; max <= 1000; max++) {
  const loss = damageZoneLoss(max);
  if (loss !== Math.floor(max / 10)) { eq(loss, Math.floor(max / 10), `loss at max ${max} rounds down`); break; }
  if (loss < prev || loss > max) { ok(false, `loss monotone and bounded at ${max}`); break; }
  prev = loss;
}
passed++;
eq(damageZoneLoss(9), 0, "9 max HP loses nothing (round down, p.297)");
eq(damageZoneLoss(-5), 0, "negative max HP clamps to no loss");
eq(damageZoneLoss(NaN), 0, "unreadable max HP is no loss");

// ---------------------------------------------------------------- region marking
const region = (...behaviors) => ({ behaviors });
eq(regionsHaveZone([region({ type: "damageZone", disabled: false })], ZONE_TYPES.damage), true, "enabled damage behavior marks the zone");
eq(regionsHaveZone([region({ type: "damageZone", disabled: true })], ZONE_TYPES.damage), false, "disabled behavior does not");
eq(regionsHaveZone([region({ type: "darkZone", disabled: false })], ZONE_TYPES.damage), false, "dark zone is not a damage zone");
eq(regionsHaveZone(new Set([region(), region({ type: "darkZone" })]), ZONE_TYPES.dark), true, "Set of regions, second carries the zone");
eq(regionsHaveZone(null, ZONE_TYPES.dark), false, "no regions, no zone");

// ------------------------------------------------------------- dark zone entry
// Sweep every party of 1-3 over the five outcomes: lost iff nobody succeeded.
const OUT = ["critical", "success", "failure", "autoFail", "fumble"];
let combos = 0;
for (const a of OUT) for (const b of [null, ...OUT]) for (const c of [null, ...OUT]) {
  const party = [a, b, c].filter(Boolean);
  const expected = !party.some(o => o === "success" || o === "critical");
  if (darkZoneLost(party) !== expected) { eq(darkZoneLost(party), expected, `lost for ${party}`); }
  else combos++;
}
ok(combos === 5 * 6 * 6, "dark-zone Luck sweep: lost exactly when no member passes");
eq(darkZoneLost([]), false, "empty party is not lost");

// ---------------------------------------------------------- dark zone ambush
// Table ruling darkAmbush default "exactly50": 50% in total. Within 50 the enemy has the
// jump (a back attack the check gave them stays one); above 50 an enemy result becomes none.
const bands = SMT.encounter.bands.map(b => ({ id: b.id, side: b.side, severity: b.severity }));
const ambushed = bands.find(b => b.id === "pcsAmbushed"), none = bands.find(b => b.id === "none");
for (const effect of bands) {
  for (let roll = 1; roll <= 100; roll++) {
    const got = darkZoneEncounterEffect(effect, roll);
    const want = roll <= 50 ? (effect.side === "demons" ? effect : ambushed) : (effect.side === "demons" ? none : effect);
    if (JSON.stringify(got) !== JSON.stringify(want)) { eq(got, want, `dark ambush ${effect.id} roll ${roll}`); break; }
  }
}
passed++;
// The PCs are ambushed or worse on exactly 50 of 100 rolls, whatever the check gave.
for (const effect of bands) {
  let hits = 0;
  for (let roll = 1; roll <= 100; roll++) if (darkZoneEncounterEffect(effect, roll).side === "demons") hits++;
  eq(hits, 50, `${effect.id}: chance of being ambushed in the dark is exactly 50%`);
}

// ------------------------------------------------------- dark zone initiative
const base = SMT.encounter.initiativeFormula;
eq(darkZoneInitiativeFormula(base, { side: "demons" }), `${base} + 1d10`, "enemies add 1d10");
eq(darkZoneInitiativeFormula(base, { side: "pcs" }), base, "PCs do not");
eq(darkZoneInitiativeFormula(`${base} + 1d10`, { side: "demons", aggressor: true }), `${base} + 1d10 + 1d10`, "darkInitiative default: ambushing enemies in the dark roll both dice");
eq(darkZoneInitiativeFormula("@agilityTotal", { side: "demons", flat: true }), "@agilityTotal", "Agility alone stays a flat value");

// Table ruling darkAmbush "extraRoll": the check's own result stands, and the dark adds
// a separate 50% ambush on top. So an enemy result from the check always survives.
for (const effect of bands) {
  for (let roll = 1; roll <= 100; roll++) {
    const got = darkZoneEncounterEffect(effect, roll, "extraRoll");
    const want = effect.side === "demons" ? effect : roll <= 50 ? ambushed : effect;
    if (JSON.stringify(got) !== JSON.stringify(want)) { eq(got, want, `extraRoll ${effect.id} roll ${roll}`); break; }
  }
}
passed++;
// Table ruling darkInitiative "one": an ambushing enemy side does not add the dark die.
eq(darkZoneInitiativeFormula(`${base} + 1d10`, { side: "demons", aggressor: true, mode: "one" }), `${base} + 1d10`, "one die: ambushing enemies keep only the ambush die");
eq(darkZoneInitiativeFormula(base, { side: "demons", mode: "one" }), `${base} + 1d10`, "one die: non-ambushing enemies still get the dark die");
// Table ruling damageZoneHp: p.240 "loses 10% of their HP". damageZoneBasis picks the
// HP the 10% is taken from; "current" is the default.
eq(zones.damageZoneBasis({ value: 37, max: 120 }), 37, "default: 10% of current HP");
eq(zones.damageZoneBasis({ value: 37, max: 120 }, "max"), 120, "alternative: 10% of maximum HP");

// -------------------------------------------------- Riberama encounter checks
const fx = kinds => explorationEffects([{ effects: kinds.map(kind => ({ disabled: false, getFlag: () => ({ kind, level: 1 }) })) }]);
eq(newPassingCheckCount(fx([])), 1, "one New-passing check normally");
eq(newPassingCheckCount(fx(["riberama"])), 2, "Riberama / Attract Pipe doubles it");
eq(newPassingCheckCount(undefined), 1, "no effects read as one");

// ------------------------------------------- damage zone phase, Foundry mocked
const chat = [];
const mkActor = (id, hp, max, opts = {}) => {
  const actor = {
    id, name: id, updates: [],
    system: { hp: { value: hp, max }, ailment: "none", categoryAffinities: { ailment: opts.ailment ?? "normal" } },
    effects: opts.effects ?? [],
    async update(changes) {
      this.updates.push(changes);
      if ("system.hp.value" in changes) this.system.hp.value = changes["system.hp.value"];
      if ("system.ailment" in changes) this.system.ailment = changes["system.ailment"];
    }
  };
  return actor;
};
const zoneToken = (actor, type) => ({ actor, regions: new Set([region({ type, disabled: false })]) });
let rollValue = 1;
globalThis.Roll = class { constructor(f) { this.formula = f; } async evaluate() { this.total = rollValue; this.dice = []; return this; } };
globalThis.ChatMessage = { create: async data => { chat.push(data); return data; }, getSpeaker: () => ({}) };
const actors = new Map();
let party = [];
const settingValues = {};
globalThis.game = {
  user: { isGM: true, isActiveGM: true },
  i18n: { localize: k => k, format: k => k },
  settings: { get: (_s, key) => key === "partyState" ? { memberIds: party } : (settingValues[key] ?? null) },
  actors,
  scenes: { active: null }
};
globalThis.canvas = { scene: null };
globalThis.foundry = { applications: { api: {} }, utils: { escapeHTML: String } };

const inZone = mkActor("inZone", 55, 55);
const outside = mkActor("outside", 40, 40);
const darkOnly = mkActor("darkOnly", 30, 30);
for (const a of [inZone, outside, darkOnly]) actors.set(a.id, a);
party = ["inZone", "outside", "darkOnly"];
game.scenes.active = { tokens: [zoneToken(inZone, "damageZone"), { actor: outside, regions: new Set() }, zoneToken(darkOnly, "darkZone")] };

rollValue = 100; // Poison misses
await applyDamageZonePhase(fx([]));
eq(inZone.system.hp.value, 50, "55 max HP loses 5 in one phase");
eq(outside.system.hp.value, 40, "a party member outside the zone loses nothing");
eq(darkOnly.system.hp.value, 30, "a dark zone is not a damage zone");
eq(inZone.system.ailment, "none", "Poison roll 100 misses");

rollValue = 20; // Poison lands at exactly 20
await applyDamageZonePhase(fx([]));
eq(inZone.system.hp.value, 45, "second phase costs another 5");
eq(inZone.system.ailment, "poison", "roll of 20 against 20% poisons");

const lifted = mkActor("lifted", 50, 50);
actors.set("lifted", lifted);
party = ["lifted"];
game.scenes.active = { tokens: [zoneToken(lifted, "damageZone")] };
await applyDamageZonePhase(fx(["liftoma"]));
eq(lifted.system.hp.value, 50, "Liftoma / Float Ball: damage zones have no effect");
eq(lifted.updates.length, 0, "and nothing is written");

const nulled = mkActor("nulled", 50, 50, { ailment: "null" });
actors.set("nulled", nulled);
party = ["nulled"];
game.scenes.active = { tokens: [zoneToken(nulled, "damageZone")] };
rollValue = 1;
await applyDamageZonePhase(fx([]));
eq(nulled.system.hp.value, 45, "HP loss is not an attack: Null Ailment does not stop it");
eq(nulled.system.ailment, "none", "Null Ailment stops the Poison");

// Default damageZoneHp "current": 10% of 3 HP rounds down to nothing.
const frail = mkActor("frail", 3, 40);
actors.set("frail", frail);
party = ["frail"];
game.scenes.active = { tokens: [zoneToken(frail, "damageZone")] };
await applyDamageZonePhase(fx([]));
eq(frail.system.hp.value, 3, "10% of current HP: 3 HP loses nothing");
// damageZoneHp "max": 10% of 40 max takes all 3.
settingValues["ruling-damageZoneHp"] = "max";
const frailMax = mkActor("frailMax", 3, 40);
actors.set("frailMax", frailMax);
party = ["frailMax"];
game.scenes.active = { tokens: [zoneToken(frailMax, "damageZone")] };
await applyDamageZonePhase(fx([]));
eq(frailMax.system.hp.value, 0, "10% of max HP: HP floors at 0");
eq(frailMax.updates[0]["system.deathAilment"], true, "and reaching 0 marks Death, as Poison drain does");
delete settingValues["ruling-damageZoneHp"];

game.user.isGM = false;
const before = chat.length;
await applyDamageZonePhase(fx([]));
eq(chat.length, before, "a player's client applies nothing");
game.user.isGM = true;

// ------------------------------------------------------------ wiring (static)
const system = JSON.parse(read("system.json"));
eq(Object.keys(system.documentTypes.RegionBehavior ?? {}).sort(), ["damageZone", "darkZone"], "system.json declares both region behaviors");
const main = read("smt-rpg.mjs");
ok(/registerZoneBehaviors\(\)/.test(main), "init registers the zone behaviors");
const lang = JSON.parse(read("lang/en.json"));
for (const key of ["TYPES.RegionBehavior.damageZone", "TYPES.RegionBehavior.darkZone", "SMT.Zone.DamageLoss",
  "SMT.Zone.DamagePoison", "SMT.Zone.DamageLifted", "SMT.Zone.DarkCheck", "SMT.Zone.DarkLost", "SMT.Zone.DarkFound",
  "SMT.Zone.DarkLifted", "SMT.Zone.DarkAmbushRoll"]) ok(typeof lang[key] === "string", `lang has ${key}`);

const kag = read("module/helpers/kagutsuchi.mjs");
const advance = kag.slice(kag.indexOf("export async function advanceKagutsuchi"), kag.indexOf("export async function runNewPassingCheck"));
ok(/applyDamageZonePhase\(effects\)/.test(advance), "every Kagutsuchi step runs the damage-zone phase");
ok(/newPassingCheckCount\(effects\)/.test(advance), "the New-passing check count reads Riberama");
const checkAt = advance.indexOf("runNewPassingCheck(effects)"), clearAt = advance.lastIndexOf("clearExplorationEffects()");
ok(checkAt > 0 && clearAt > checkAt, "explorationExpiry afterNew: effects are cleared AFTER the check made on reaching New");
const earlyClear = advance.indexOf("clearExplorationEffects()"), zoneAt = advance.indexOf("applyDamageZonePhase(effects)");
ok(earlyClear < zoneAt && /ruling\("explorationExpiry"\) === "beforeNew"[\s\S]{0,80}clearExplorationEffects\(\)/.test(advance),
  "explorationExpiry beforeNew: effects clear on arriving at New, before the zone and the check");

const enc = read("module/helpers/encounter.mjs");
ok(/darkZoneEncounterEffect\(effect/.test(enc), "the encounter check applies the dark-zone ambush chance");
ok(/darkZoneInitiativeFormula\(/.test(enc), "ambush initiative adds the dark-zone die");
const combat = read("module/documents/combat.mjs");
ok(/darkInitiativeFor\(/.test(combat), "ordinary initiative adds the dark-zone die under the ruling");

// A roll made from the combat tracker gets the same dark-zone treatment as the encounter
// check's own roll: the ruling is read, and a flat or ambush formula is recognised.
{
  const enc = SMT.encounter;
  const ambush = `${enc.initiativeFormula} + ${enc.initiativeBonus}`;
  const f = zones.darkInitiativeFor;
  eq(typeof f, "function", "darkInitiativeFor exists");
  if (typeof f === "function") {
    eq(f(ambush, "demons", "one"), ambush, "p.240 an ambushing enemy rolled from the tracker under 'one' gets no second die");
    eq(f(ambush, "demons", "stack"), `${ambush} + ${SMT.zones.darkInitiativeBonus}`, "p.240 under 'stack' it gets both");
    eq(f(enc.initiativeFlatFormula, "demons", "stack"), enc.initiativeFlatFormula, "p.71 a flat Agility initiative gets no die");
    eq(f(enc.initiativeFormula, "pcs", "stack"), enc.initiativeFormula, "p.240 only the enemies add the die");
  }
}
console.log(`zones: ${passed} passed, ${failed} failed`);
if (failed) { for (const f of failures) console.log("  FAIL " + f); process.exit(1); }
process.exit(0);

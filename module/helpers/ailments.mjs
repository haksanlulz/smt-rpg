// Ailment rules the book states as arithmetic (p.66-69). Pure: reads CONFIG.SMT,
// touches no documents, so the node suites can reach it.
//
// Like advancement.mjs, this module must not import from data/fields.mjs — that
// module destructures foundry.data.fields at module scope and would break every
// node suite that imports this one.

// What the start of an afflicted combatant's turn owes them (p.66, p.68).
//
// Freeze and Shock read "Save allowed. Can only fail to save once; next turn
// automatic recovery" — so the first turn start offers a save, and failing it
// costs the turn; only the turn after that is the recovery free. Recovering
// unconditionally on the first turn start makes both ailments cosmetic and
// leaves their cannotActAilments entries unreachable.
//
// Returns "autoRecover" | "save" | "none".
export function turnStartPlan(ailment, { saveFailed = false } = {}) {
  const SMT = CONFIG.SMT;
  if (!ailment || ailment === "none") return "none";
  if (saveFailed && SMT.autoRecoverAtTurnStart.includes(ailment)) return "autoRecover";
  if (SMT.ailmentSave.eligible.includes(ailment)) return "save";
  return "none";
}

// p.68 Dodge column. N for Stone, Restrain, Freeze, Sleep and Shock; Stone is the
// one of those five that can still take its own action, which is why it does not
// appear in cannotActAilments.
export function canDodge(ailment) {
  if (!ailment || ailment === "none") return true;
  return !CONFIG.SMT.cannotDodgeAilments.includes(ailment);
}

// p.66 Stone: "when struck with a Phys element attack, you have a 30% chance to
// shatter and die." Returns the percentage, or 0 when nothing shatters.
export function shatterPctFor(ailment, element) {
  const stone = CONFIG.SMT.stone;
  if (ailment !== "stone") return 0;
  return stone.shatterElements.includes(element) ? stone.shatterPct : 0;
}

// Fly (p.66): "All stats other than Agility are treated as though they are 1."
//
// Returns the stat totals a Flied character uses for checks, base power, resistances
// and saves. Unknown stats are passed through untouched rather than flattened, so a
// future stat cannot be silently zeroed by this. HP and MP are not stats (p.20 lists
// five); flyPoolStats() picks which Vitality and Magic their maxima use.
export function flyStatTotals(totals, ailment) {
  const out = { ...(totals ?? {}) };
  if (ailment !== "fly") return out;

  const { exemptStats, flattenedValue } = CONFIG.SMT.fly;
  for (const stat of Object.keys(CONFIG.SMT.stats)) {
    if (!(stat in out) || exemptStats.includes(stat)) continue;
    out[stat] = flattenedValue;
  }
  return out;
}

// The Vitality and Magic the HP and MP maxima are built from while Flied. The flyPools
// table ruling: "keep" (default) uses the normal totals, "recompute" the flattened ones.
export function flyPoolStats(normal, flattened, mode = "keep") {
  if (mode !== "recompute") return { vitality: normal.vitality, magic: normal.magic };
  return { vitality: flattened.vitality, magic: flattened.magic };
}

// p.58 Fumble Effect Chart, Save row: "The ailment remains, and your HP and MP are
// halved." The ailment part falls out of the save simply failing; this is the other half.
export function fumbledSaveResources({ hp, mp }) {
  const d = CONFIG.SMT.fumbleEffects.saveResourceDivisor;
  const half = v => Math.floor(Math.max(0, Number(v) || 0) / d);
  return { hp: half(hp), mp: half(mp) };
}

// The multiplier an ailment puts on damage the afflicted character receives.
//
// Stone (p.66): "You halve damage from all attacks that are not Phys, Force, or
// Almighty elements." Fly (p.66): "All damage received is doubled."
//
// The book does not say where either sits relative to resistance. Both are applied
// with the affinity multiplier — i.e. before resistance — because that is the one
// ordering p.65 does fix for a multiplier on incoming damage. Inference, not print.
export function incomingDamageMultiplier(ailment, element) {
  const SMT = CONFIG.SMT;
  if (ailment === "stone") {
    return SMT.stone.halveExceptElements.includes(element) ? 1 : 0.5;
  }
  if (ailment === "fly") return SMT.fly.damageMultiplier;
  return 1;
}

// Whether Mute seals a skill (p.66: "spells or magic attack skills"). The Spell Skills
// list (p.97-102) carries the healing, buff and debuff spells as well as the attack
// spells; the importer types those recovery/support/debuff, so an MP-costed skill of
// those types is a spell too. HP-costed physical and firearm skills stay usable.
export function isMuteSealed(system) {
  const type = system?.skillType;
  if (CONFIG.SMT.muteBlockedSkillTypes.includes(type)) return true;
  return ["recovery", "support", "debuff"].includes(type) && system?.cost?.resource === "mp";
}

// Panic "is present even if you choose to do nothing at all" (p.67). A panicked
// combatant whose turn passes with no action spent under that turn's key rolls once at
// the end of the turn. A dodge is not one of the actions p.63 lists, so it never rolls.
export function idlePanicCheck(ailment, ledger, turnKey) {
  if (ailment !== "panic" || !turnKey) return false;
  return !(ledger?.key === turnKey && Number(ledger.spent) > 0);
}

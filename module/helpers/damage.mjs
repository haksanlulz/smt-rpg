// Damage calc (p.64-65). Pure: raw power -> affinity -> subtract resistance (skipped on crit) -> floor 0.

import { ruling } from "./rulings.mjs";

const MAX_DAMAGE = 1_000_000;

// Flag/roll values reach here author-forgeable; coerce before arithmetic.
function _sanitize(value) {
  if (!Number.isFinite(value)) return 0;
  return Math.min(Math.max(Math.floor(value), 0), MAX_DAMAGE);
}

function _applyResistance(afterAffinity, resistance, skipResistance) {
  const value = skipResistance ? afterAffinity : afterAffinity - resistance;
  return Math.max(0, value);
}

// Affinity ratings that end the calculation outright, highest priority first (p.65):
// Affinity priority, highest first: Repel, Drain, Null, Strong, Weak (p.65).
//
// Derived from CONFIG.SMT.affinityPriority rather than restated, so this ordering and
// the one the Affinity Changer passives resolve with cannot drift apart.
const ABSOLUTES = new Set(["repel", "drain", "null"]);
const absolutePriority = () => CONFIG.SMT.affinityPriority.filter(r => ABSOLUTES.has(r));

// Combine every affinity rating that applies to one attack.
//
// A target can hold a rating against the attack's element and, for magical attacks,
// against magic as a category. Weak and Strong multiply across axes -- p.65's worked
// example gives a demon weak to Ice, Magic and Ailments a 32x effect-rate bonus,
// which is 2*2*2 for the three ratings times 2 for the crit and 2 for the fumble.
// The absolutes do not multiply; the highest-priority one wins and short-circuits.
export function affinityOutcome(ratings) {
  let multiplier = 1;
  let absolute = null;
  const order = absolutePriority();

  for (const raw of ratings ?? []) {
    const r = typeof raw === "string" ? raw.toLowerCase() : "";
    if (order.includes(r)) {
      if (absolute === null || order.indexOf(r) < order.indexOf(absolute)) {
        absolute = r;
      }
    } else if (r === "weak") multiplier *= 2;
    else if (r === "strong") multiplier /= 2;
  }

  return { absolute, multiplier };
}

// The Magic affinity applies to Fire, Ice, Elec and Force (p.65, as the corrected
// printings state it), whatever the attack's skill type.
export const MAGIC_ELEMENTS = ["fire", "ice", "elec", "force"];
export const magicApplies = element => MAGIC_ELEMENTS.includes(element);

// drain/repel deal no direct HP loss but carry the post-resistance magnitude (p.65) for the actor layer.
//
// `magicAffinity` is the target's rating against Magic as a category and applies to
// the four Magic elements only (`element`). `ailmentAffinity` is deliberately not read here: p.65 states
// that an Ailment rating "only ha[s] an effect on the ailment effect rate and do[es]
// not have any influence on the damage part". It is accepted and ignored so a caller
// passing the full affinity set cannot silently have it applied to damage.
// `incomingMultiplier` is the scaling the target's own ailment puts on damage it
// receives — Stone's halving of non-Phys/Force/Almighty and Fly's flat doubling
// (p.66), both from helpers/ailments.mjs. It rides with the affinity multiplier so
// the whole product is floored once, per p.53's "do the multiplication first".
export function calculateDamage({
  rawPower, affinity, resistance, isCritical, dodgeFumble = false, attackerResistance = 0,
  magicAffinity = "normal", isPhysicalAttack = false, ailmentAffinity = "normal",
  incomingMultiplier = 1, finalMultiplier = 1, element = null,
  repelResistance = ruling("repelResistance"), ailmentDamageOrder = ruling("ailmentDamageOrder")
}) {
  void ailmentAffinity; void isPhysicalAttack;
  const outcome = affinityOutcome([affinity, magicApplies(element) ? magicAffinity : "normal"]);
  // p.66: Stone "halve damage", Fly "All damage received is doubled". The
  // ailmentDamageOrder table ruling: "after" (default) scales the damage after
  // resistance, with finalMultiplier below; "before" folds it into the affinity product.
  const scale = Number.isFinite(incomingMultiplier) && incomingMultiplier >= 0 ? incomingMultiplier : 1;
  const scaleAfter = ailmentDamageOrder !== "before";
  if (!scaleAfter) outcome.multiplier *= scale;

  const result = {
    rawPower,
    affinity,
    afterAffinity: 0,
    resistanceApplied: 0,
    finalDamage: 0,
    isDrain: false,
    isRepel: false,
    isNull: false,
    drainedAmount: 0,
    reflectedDamage: 0,
    dodgeFumble
  };

  if (outcome.absolute === "null") {
    result.isNull = true;
    return result;
  }

  // p.53: multiply first and round down once, at the end. The exact value carries
  // through resistance and any later multiplier; only the shown step is floored.
  let exact = rawPower * outcome.multiplier;

  // Dodge fumble: double damage, skip resistance (p.65).
  if (dodgeFumble) exact *= 2;
  const afterAffinity = Math.floor(exact);
  const skipResistance = isCritical || dodgeFumble;

  // `finalMultiplier` is Retaliate/Avenge (p.110), which say "Damage dealt is
  // doubled/tripled" — the damage, not the power — and the attacker's Poison halving
  // (p.66). It is therefore the last step, after resistance has already come off,
  // unlike the crit multiplier (p.59), which the book applies to total power before
  // affinity. A drained or repelled hit is the same damage turned around, so it
  // scales the same way.
  const counterScale = (Number.isFinite(finalMultiplier) && finalMultiplier >= 0 ? finalMultiplier : 1) * (scaleAfter ? scale : 1);

  if (outcome.absolute === "drain") {
    result.isDrain = true;
    result.afterAffinity = afterAffinity;
    result.drainedAmount = Math.floor(_applyResistance(exact, resistance, skipResistance) * counterScale);
    return result;
  }
  if (outcome.absolute === "repel") {
    result.isRepel = true;
    result.afterAffinity = afterAffinity;
    // p.65: "the attacker takes damage equal to the damage they would have inflicted".
    // The repelResistance table ruling: "target" (default) reflects what would have
    // reached the target, after its resistance; "attacker" takes the attacker's own.
    const reflectResistance = repelResistance === "attacker" ? attackerResistance : resistance;
    result.reflectedDamage = Math.floor(_applyResistance(exact, reflectResistance, skipResistance) * counterScale);
    return result;
  }

  result.afterAffinity = afterAffinity;
  result.resistanceApplied = skipResistance ? 0 : resistance;

  result.finalDamage = Math.floor(_applyResistance(exact, resistance, skipResistance) * counterScale);

  return result;
}

// The HP write itself, pulled out of SMTActor#applyDamage so it is checkable.
// `dealt` is the HP actually lost, which is not finalDamage when the hit overkills —
// the difference is what the FP halve needs to resolve correctly (p.59).
export function applyDamageToHp(hpBefore, hpMax, finalDamage) {
  const before = _sanitize(hpBefore);
  const hpAfter = Math.max(before - _sanitize(finalDamage), 0);
  return { hpAfter, dealt: before - hpAfter };
}

// FP "Halve Damage" (p.59). Resolves against `hpBefore` — the HP at the moment the
// hit landed — so the outcome is exact whether or not the hit overkilled, and stays
// exact across repeated spends (1/2 -> 1/4 -> 1/8), each recomputed from the same base.
//
// `hpNow` is the legacy path for damage cards written before `hpBefore` was stored:
// it restores the difference, which over-restores by exactly the overkill amount.
// Kept so old chat messages keep working; never used when hpBefore is present.
export function halveDamageResult({ hpBefore, hpNow, hpMax, currentDamage, divisor = 2 }) {
  const max = Number.isFinite(hpMax) ? Math.max(Math.floor(hpMax), 0) : MAX_DAMAGE;
  const div = Number.isFinite(divisor) && divisor > 0 ? divisor : 2;
  const damage = _sanitize(currentDamage);
  const newDamage = Math.floor(damage / div);

  const base = Number.isFinite(hpBefore)
    ? _sanitize(hpBefore) - newDamage
    : _sanitize(hpNow) + (damage - newDamage);

  return { newDamage, hpAfter: Math.min(Math.max(base, 0), max) };
}

// Fractional-HP attacks (p.102-103): the target's current HP decides the outcome.
// Returns the HP the target ends on, rounded down by the general p.53 rule.
export function fractionalEnd(hpBefore, kind, pct = 20) {
  const hp = _sanitize(hpBefore);
  if (hp <= 0) return 0;
  switch (kind) {
    case "half": return Math.floor(hp / 2);
    case "toPercent": {
      const p = Number.isFinite(pct) ? Math.min(Math.max(Math.floor(pct), 1), 99) : 20;
      return Math.min(Math.floor((hp * p) / 100), hp);
    }
    case "toOne": return 1;
    default: return hp;
  }
}

// Whether the Halve Damage button may be offered on a damage card. One predicate so
// the render gate and the resolver guard cannot drift apart: "Fate points cannot
// reduce this amount" (p.102-103) is a property of the card, not of the clicker.
export function canOfferHalve({ fpImmune, resolved, currentDamage, fatePoints } = {}) {
  if (fpImmune) return false;
  if (resolved) return false;
  if (!(_sanitize(currentDamage) > 0)) return false;
  return _sanitize(fatePoints) > 0;
}

// Conditional instant kill riding an attack (Zan group p.98, Eternal Rest): fires
// only when the target's ailment before the hit matches the printed condition.
export function killConditionMet(condition, targetAilmentBefore) {
  const ailment = condition?.ailment ?? "none";
  const rate = Number.isFinite(condition?.rate) ? condition.rate : 0;
  if (ailment === "none" || rate <= 0) return false;
  return ailment === String(targetAilmentBefore ?? "none");
}

// Drain skills (p.103): the caster recovers what the target actually lost, per the
// p.98 worked example (recovery measured after resistance, and an overkill drains
// only the HP that was there). MP has no overkill concept beyond its floor at 0.
// Life Drain drains HP "and an equal amount of MP", so when both drain the MP figure
// is the HP actually drained, not the full damage.
export function drainAmounts({ hpDealt = 0, mpBefore = 0, finalDamage = 0, drainsHP = false, drainsMP = false }) {
  const hpDrained = drainsHP ? _sanitize(hpDealt) : 0;
  const mpDrained = drainsMP ? Math.min(_sanitize(mpBefore), drainsHP ? hpDrained : _sanitize(finalDamage)) : 0;
  return { hpDrained, mpDrained };
}

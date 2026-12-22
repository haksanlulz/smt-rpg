// Encounter check, ambush and back attack (p.70-71). Pure: reads CONFIG.SMT, touches no
// document.
//
// p.70: "To make an encounter check, all PCs make a Luck check, then consult the
// following chart to find their overall value and ultimately what situation occurs."
// Every PC contributes a signed value by outcome, the party totals them, and one band
// lookup decides the situation for both sides at once.
//
// ─── The party is the unit, not the character ─────────────────────────────────
// This is the only check in the system whose result belongs to a group. One PC critting
// does not ambush anybody; five PCs each scraping a success does. That is why the sum is
// its own function and the band lookup takes a sum rather than a roll — writing it
// per-character and combining afterwards is how a +2 crit ends up applied five times.
//
// ─── Ambush and back attack are one axis with two magnitudes ──────────────────
// A back attack is an ambush of flawless efficiency (p.71), so the effect
// carries a side and a severity rather than being four unrelated outcomes. Both give the
// aggressor +1d10 initiative; they differ in what happens to the victim, and modelling
// them as separate booleans is how the shared clause drifts.

import { allegiance, activePartyActors } from "./party.mjs";
import { evaluateInitiativeRoll } from "./power.mjs";
import { formatText, htmlText } from "./text.mjs";
import { ruling } from "./rulings.mjs";
export const ENCOUNTER_OUTCOMES = ["critical", "success", "failure", "autoFail", "fumble"];

// What one PC's Luck check contributes (p.70): Critical +2, Success +1, Failure -1,
// Auto-Fail -2, Fumble -3. An unrecognised outcome contributes nothing rather than
// guessing a sign — a check that did not happen must not tilt the party's total.
export function encounterValue(outcome) {
  const values = CONFIG.SMT.encounter.values;
  return Object.hasOwn(values, outcome) ? values[outcome] : 0;
}

// The party total. `results` is one outcome string per PC.
export function encounterSum(results) {
  let sum = 0;
  for (const outcome of results ?? []) sum += encounterValue(outcome);
  return sum;
}

// Which situation the total produces (p.70). Returns
// `{ id, side, severity }` — side is "pcs" | "demons" | null (who is the aggressor),
// severity is "backAttack" | "ambush" | null.
//
// The bands are inclusive and gapless as printed: +5 or more / +3 or +4 / 0 to +2 /
// -3 to -1 / -4 or less. The suite sweeps every integer across the whole range because
// a hand-typed band table's two failure modes are a hole and an overlap, and neither is
// visible by reading.
export function encounterEffect(sum) {
  const value = Number.isFinite(sum) ? Math.floor(sum) : 0;
  for (const band of CONFIG.SMT.encounter.bands) {
    const overMin = band.min === null || value >= band.min;
    const underMax = band.max === null || value <= band.max;
    if (overMin && underMax) return { id: band.id, side: band.side, severity: band.severity };
  }
  return { id: "none", side: null, severity: null };
}

// p.71: "When PCs are setting up by lying in wait or some other means, the encounter
// check gains +20% to its TN. If the demon side is, however, then -20%."
//
// Both sides preparing is not printed. Netting them to zero is the reading taken, and it
// is the only one that keeps the modifier a property of the situation rather than of
// whoever the GM happened to mention first.
export function surpriseTnModifier({ pcsPrepared = false, demonsPrepared = false } = {}) {
  const step = CONFIG.SMT.encounter.surpriseTnBonus;
  return (pcsPrepared ? step : 0) - (demonsPrepared ? step : 0);
}

// Whether a given side is the aggressor under this effect.
export function isAggressor(effect, side) {
  return !!effect?.side && effect.side === side;
}

// The initiative treatment each side gets (p.71).
//
//   aggressor  — "+1d10 bonus to their initiative rolls", both ambush and back attack
//   ambushed   — "rolls initiative normally"
//   back-attacked — "sets their initiative without making an effect roll for it. That
//                   is, their initiative is equal to their Agility alone."
//
// Returned as a formula fragment rather than a number so the caller hands it straight to
// the initiative roll, and so "Agility alone" is expressible at all — it is not a
// modifier on the normal roll, it replaces the die.
export function initiativeTreatment(effect, side) {
  const cfg = CONFIG.SMT.encounter;
  if (!effect?.side) return { formula: cfg.initiativeFormula, bonus: null, flat: false };
  if (isAggressor(effect, side)) {
    return { formula: `${cfg.initiativeFormula} + ${cfg.initiativeBonus}`, bonus: cfg.initiativeBonus, flat: false };
  }
  // The victim's side.
  if (effect.severity === "backAttack") {
    return { formula: cfg.initiativeFlatFormula, bonus: null, flat: true };
  }
  return { formula: cfg.initiativeFormula, bonus: null, flat: false };
}

// p.71: "During the first round of combat, characters on the side being ambushed are
// considered to be defenseless right up until they act for the first time. While
// defenseless, characters cannot take any actions, dodging included."
//
// p.71 calls a back attack "an ambush executed with flawless efficiency", then
// "Additionally, the side being back attacked is inflicted with Shock." The
// backAttackDefenseless table ruling: "both" (default) makes a back-attacked side
// defenseless as well; "shockOnly" gives it Shock alone.
export function defenseless(effect, side, mode = ruling("backAttackDefenseless")) {
  if (!effect?.side) return false;
  if (effect.severity !== "ambush" && !(effect.severity === "backAttack" && mode === "both")) return false;
  return !isAggressor(effect, side);
}

// p.71: "the side being back attacked is inflicted with Shock. This Shock ignores any
// affinity ratings that would nullify it."
//
// The affinity bypass is the whole reason this returns a shape rather than a boolean —
// a Shock applied through the ordinary ailment path would be nulled by any demon with a
// Null Nerve rating, and the sentence exists specifically to say it is not.
export function backAttackShock(effect, side) {
  if (effect?.severity !== "backAttack" || isAggressor(effect, side)) return null;
  return { ailment: CONFIG.SMT.encounter.backAttackAilment, ignoresAffinity: true };
}

// Which side a combatant is on. p.70 says every PC makes a Luck check, and a PC is
// exactly a player character — so ownership decides it, not token disposition.
// Disposition is what the targeting helpers use, but a friendly NPC demon fighting
// alongside the party is not a PC and must not roll into the party's total.
export function combatantSide(actor) {
  return actor?.hasPlayerOwner ? "pcs" : "demons";
}

// p.110 passives refer to awareness/notice checks, not the encounter-total chart.
export async function noticeCheck(actor, { stat = "luck", ambush = false } = {}) {
  if (!Object.hasOwn(CONFIG.SMT.stats, stat)) return null;
  const { resolvePassiveEffect } = await import("./passives.mjs");
  let bonus = 0;
  for (const item of actor.items) {
    const effect = resolvePassiveEffect(item, CONFIG.SMT.passiveEffects)?.entry;
    if (effect?.kind === "noticeTn" || (ambush && effect?.kind === "awarenessTn")) bonus += Number(effect.value) || 0;
  }
  return actor.rollPercentile((actor.system[stat + "TN"] ?? 0) + bonus,
    game.i18n.localize(ambush ? "SMT.Encounter.Awareness" : "SMT.Encounter.Notice"), { checkType: "other" });
}

// Map a percentile result to the chart's outcome vocabulary. The evaluator already
// distinguishes all five; this only renames them, and exists so the mapping lives next
// to the table it feeds rather than inline at the call site.
// The check's own cssClass is the authority when present: Curse widens the auto-fail
// band (p.67), which only the check itself knows about.
export function outcomeFromCheck({ isFumble = false, isCritical = false, isSuccess = false, result = 0, cssClass } = {}) {
  if (isFumble) return "fumble";
  if (isCritical) return "critical";
  if (isSuccess) return "success";
  if (cssClass === "auto-fail") return "autoFail";
  return result >= CONFIG.SMT.check.autoFailMin ? "autoFail" : "failure";
}

// ---------------------------------------------------------------- Foundry side

// Run the p.70 check for a whole encounter and apply the result. GM only.
//
// The GM's discretion is preserved rather than automated away — p.70 is explicit that
// "the GM has the say on whether or not to make an encounter check, and depending on the
// story they have in mind, may simply declare a result if they so desire." That is why
// this is a button and not a combat-start hook: firing it is the decision.
export async function runEncounterCheck(combat, { pcsPrepared = false, demonsPrepared = false } = {}) {
  if (!combat || !game.user.isGM) return null;

  const tnShift = surpriseTnModifier({ pcsPrepared, demonsPrepared });
  const activeIds = new Set(activePartyActors().map(a => a.id));
  if (!activeIds.size) {
    ui.notifications.warn(game.i18n.localize("SMT.Encounter.NoRoster"));
    return null;
  }
  const pcs = combat.combatants.filter(c => c.actor && activeIds.has(c.actor.id));
  if (!pcs.length) {
    ui.notifications.warn(game.i18n.localize("SMT.Encounter.NoPCs"));
    return null;
  }

  const results = [];
  const lines = [];
  for (const combatant of pcs) {
    const actor = combatant.actor;
    const tn = Math.max(0, (actor.system.luckTN ?? 0) + tnShift);
    const check = await actor.rollPercentile(tn, game.i18n.localize("SMT.Encounter.CheckLabel"));
    const outcome = outcomeFromCheck(check);
    results.push(outcome);
    lines.push(htmlText(`${actor.name}: ${game.i18n.localize(`SMT.Encounter.Outcome.${outcome}`)} (${encounterValue(outcome) >= 0 ? "+" : ""}${encounterValue(outcome)})`));
  }

  const sum = encounterSum(results);
  let effect = encounterEffect(sum);

  // p.240: in a dark zone the chance of being ambushed goes up to 50%.
  const { darkZoneActive, darkZoneEncounterEffect } = await import("./zones.mjs");
  const dark = await darkZoneActive(combat);
  let darkLine = "";
  if (dark) {
    const darkRoll = await new Roll("1d100").evaluate();
    effect = darkZoneEncounterEffect(effect, darkRoll.total, ruling("darkAmbush"));
    darkLine = `<p>${formatText("SMT.Zone.DarkAmbushRoll", { roll: darkRoll.total, chance: CONFIG.SMT.zones.darkAmbushChance })}</p>`;
  }

  if (CONFIG.SMT.debug) console.log("smt-rpg | Encounter check", { tnShift, results, sum, effect });

  await ChatMessage.create({
    content: `<div class="smt-roll effect-notice"><p><strong>${game.i18n.localize("SMT.Encounter.CheckLabel")}</strong></p>`
      + `<p>${lines.join("<br>")}</p>`
      + `<p><strong>${formatText("SMT.Encounter.Total", { sum })}</strong> — `
      + `${game.i18n.localize(`SMT.Encounter.Effect.${effect.id}`)}</p>${darkLine}</div>`
  });

  await applyEncounterEffect(combat, effect);
  return { sum, effect, results };
}

// Apply an already-decided effect. Split from the roll so a GM who "simply declares a
// result" (p.70) reaches the same code path as one who rolled for it.
export async function applyEncounterEffect(combat, effect) {
  if (!combat || !game.user.isGM || !effect?.side) return 0;
  const { darkZoneActive, darkZoneInitiativeFormula } = await import("./zones.mjs");
  const dark = await darkZoneActive(combat);

  const { applyDefenseless } = await import("./effects.mjs");
  let touched = 0;

  for (const combatant of combat.combatants) {
    const actor = combatant.actor;
    if (!actor) continue;
    const side = allegiance(actor, combatant);

    // Initiative: the aggressor adds a die, a back-attacked side loses its roll
    // entirely (p.71). Rolled here rather than left to the tracker, because the
    // treatment has to be in place before anyone acts.
    const treatment = initiativeTreatment(effect, side);
    // p.240: enemies in a dark zone add 1d10 to initiative.
    const formula = dark ? darkZoneInitiativeFormula(treatment.formula,
      { side, flat: treatment.flat, aggressor: !!treatment.bonus, mode: ruling("darkInitiative") }) : treatment.formula;
    const roll = await evaluateInitiativeRoll(actor, formula);
    // The treatment's formula is kept on the combatant, so a tracker reroll applies it too.
    // not read back: GM-only tracker values; a refusal leaves the old initiative and treatment in place
    await combat.updateEmbeddedDocuments("Combatant", [{ _id: combatant.id, initiative: roll.total,
      "flags.smt-rpg.encounterInitiative": treatment.formula }]);

    if (defenseless(effect, side)) {
      await applyDefenseless(actor);
      touched++;
    }

    const shock = backAttackShock(effect, side);
    if (shock) {
      // the Shock ignores affinities that would nullify it — so it skips resolveAilment,
      // whose first act is to check the affinity this sentence overrides. The p.68
      // priority rule still holds: a higher-priority ailment already held keeps the slot.
      const { inflictAilment } = await import("./combat.mjs");
      if (await inflictAilment(actor, shock.ailment)) touched++;
    }
  }
  // p.63's die-off applies after every side's p.71 initiative is known.
  await combat.resolveInitiativeTies(combat.combatants.map(c => c.id));
  return touched;
}

import { isPlayerCharacter, settleFateRoll } from "./fate.mjs";

// p.59: optional fixed power may apply to NPCs without also changing unassigned
// PCs. Ownership is one PC marker; creation and the active roster are others.
export function usesFixedPower(actor) {
  const mode = game.settings?.get("smt-rpg", "fixedPowerMode");
  return mode === "all" || (mode === "npc" && !isPlayerCharacter(actor));
}

// p.63 initiative is a power roll plus Agility. p.71 adds a separate ambush die
// or removes the power roll entirely for a back-attacked character. Replace only
// the power term, retaining those printed adjustments and any flat modifiers.
export async function evaluateInitiativeRoll(actor, formulaOrRoll) {
  let roll = typeof formulaOrRoll === "string"
    ? new Roll(formulaOrRoll, actor.getRollData()) : formulaOrRoll;
  if (usesFixedPower(actor) && /\b1d10x(?:10)?\b/i.test(roll.formula)) {
    roll = new Roll(roll.formula.replace(/\b1d10x(?:10)?\b/i, String(CONFIG.SMT.fixedPower.dieValue)));
  }
  await roll.evaluate();
  if (roll.dice.length) ({ roll } = await settleFateRoll(actor, roll, {
    formula: roll.formula, label: game.i18n.localize("SMT.Combat.Initiative")
  }));
  return roll;
}

// p.59 fixed power: "do not roll any dice", and the roll counts as a 5. With bonus dice (Powerful Strikes, Item Pro), the fixedPowerDice table
// ruling: "whole" (default) — no dice at all, the whole roll is 5; "each" — every power
// die, bonus dice included, counts as 5.
export function fixedPowerFormula(extraDice = "", mode = "whole") {
  const value = CONFIG.SMT.fixedPower.dieValue;
  if (mode !== "each") return String(value);
  const extra = [...String(extraDice ?? "").matchAll(/(\d*)d10/gi)].reduce((n, m) => n + (Number(m[1]) || 1), 0);
  return String(value * (1 + extra));
}

// Every d10 on a power roll explodes (p.58-59: on a 2d10 roll both dice can explode),
// so a bonus die such as Powerful Strikes' "1d10" rolls as "1d10x10" too.
export function explodingPowerDice(extraDice) {
  return String(extraDice ?? "").replace(/(\d*)d10(?!\d|x)/gi, "$1d10x10");
}

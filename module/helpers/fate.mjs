import { evaluatePercentile } from "./checks.mjs";

// NPCs gain permission to spend Fate from the Boss trait (p.69). A demon
// controlled as a PC may instead be identified by ownership, creation, or roster.
export function isPlayerCharacter(actor) {
  if (!actor) return false;
  if (actor.hasPlayerOwner || !["demon", "npc"].includes(actor.type)
      || actor.getFlag?.("smt-rpg", "characterInitialized")) return true;
  const members = game.settings?.get("smt-rpg", "partyState")?.memberIds ?? [];
  return members.includes(actor.id);
}

export function canUseFate(actor) {
  return !!actor && (actor.system.isBoss || isPlayerCharacter(actor));
}

// Immediate checks (dodge, save, Aid, flee) must settle Fate before their caller
// changes the world. Attack checks use the persisted chat sequence instead.
export async function settleFateRoll(actor, roll, { label, tn = null, hasMight = false, formula = "1d100" } = {}) {
  if (!canUseFate(actor) || !foundry.applications?.api?.DialogV2?.wait) return { roll, tn };
  while (actor.system.fatePoints.value >= CONFIG.SMT.fate.cost) {
    const evaluated = tn === null ? null : evaluatePercentile(roll.total, tn, { hasMight, cursed: !!actor.system.curseAilment });
    const esc = foundry.utils.escapeHTML ?? (s => s);
    const text = game.i18n.format("SMT.Combat.SettleFate", { name: label, result: roll.total,
      outcome: evaluated ? game.i18n.localize(evaluated.outcomeKey) : "", tn: tn ?? "—" });
    const buttons = [
      { action: "accept", label: game.i18n.localize("SMT.Combat.AcceptCheck"), default: true },
      { action: "reroll", label: game.i18n.localize("SMT.FateReroll") }
    ];
    if (tn !== null) buttons.push({ action: "boost", label: game.i18n.localize("SMT.FateBoostTN") });
    const action = await foundry.applications.api.DialogV2.wait({
      window: { title: label }, content: `<p>${esc(text)}</p>`, buttons, close: () => "accept"
    }).catch(() => "accept");
    if (!["reroll", "boost"].includes(action)) break;
    await actor.update({ "system.fatePoints.value": actor.system.fatePoints.value - CONFIG.SMT.fate.cost });
    if (action === "reroll") roll = await new Roll(formula).evaluate();
    else tn += CONFIG.SMT.fate.boostTN;
  }
  return { roll, tn };
}

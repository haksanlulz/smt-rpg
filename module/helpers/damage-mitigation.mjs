import { canUseFate } from "./fate.mjs";
// Fate is chosen before damage is committed, so Endure and drain see the same
// final amount and an old chat card cannot rewind later healing (p.59, p.97).
export async function mitigateIncomingDamage(target, damage, { fpImmune = false } = {}) {
  const original = Math.max(0, Math.floor(Number(damage) || 0));
  if (!original || fpImmune || !foundry.applications.api?.DialogV2) return { damage: original, spent: 0 };
  const { getAutoTargets } = await import("./combat.mjs");
  const allies = new Map([[target.uuid ?? target.id, target]]);
  for (const token of getAutoTargets(target, "All Allies")) if (token.actor) allies.set(token.actor.uuid ?? token.actor.id, token.actor);
  const payers = [...allies.values()].filter(a => canUseFate(a) && a.system.fatePoints.value >= CONFIG.SMT.fate.cost);
  if (!payers.length) return { damage: original, spent: 0 };
  const esc = foundry.utils.escapeHTML;
  const options = payers.map((a,i) => `<option value="${i}">${esc(a.name)} (${a.system.fatePoints.value})</option>`).join("");
  const choice = await foundry.applications.api.DialogV2.wait({
    window: { title: game.i18n.localize("SMT.FateHalveDamage") },
    content: `<p>${esc(game.i18n.format("SMT.Combat.MitigateDamage", { name: target.name, damage: original }))}</p>`
      + `<label>${esc(game.i18n.localize("SMT.Combat.FatePayer"))}<select name="payer">${options}</select></label>`
      + `<label>${esc(game.i18n.localize("SMT.Combat.FateCount"))}<input name="count" type="number" value="0" min="0" step="1"></label>`,
    buttons: [{ action: "apply", label: game.i18n.localize("SMT.Combat.ApplyDamage"), default: true,
      callback: (event,button) => ({ index: Number(button.form.elements.payer.value), count: Number(button.form.elements.count.value) }) }],
    close: () => null
  }).catch(() => null);
  const payer = payers[choice?.index];
  const count = Math.max(0, Math.floor(Number(choice?.count) || 0));
  if (!payer || !count) return { damage: original, spent: 0 };
  const spent = Math.min(count, Math.floor(payer.system.fatePoints.value / CONFIG.SMT.fate.cost));
  await payer.update({ "system.fatePoints.value": payer.system.fatePoints.value - spent * CONFIG.SMT.fate.cost });
  return { damage: Math.floor(original / (CONFIG.SMT.fate.halveDivisor ** spent)), spent, payer: payer.name };
}

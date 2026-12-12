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
  // One count per eligible ally: several allies may each spend on the same hit, and
  // every halving compounds (p.59).
  const rows = payers.map((a, i) => `<label>${esc(a.name)} (${a.system.fatePoints.value})`
    + `<input name="count-${i}" type="number" value="0" min="0" max="${Math.floor(a.system.fatePoints.value / CONFIG.SMT.fate.cost)}" step="1"></label>`).join("");
  const counts = await foundry.applications.api.DialogV2.wait({
    window: { title: game.i18n.localize("SMT.FateHalveDamage") },
    content: `<p>${esc(game.i18n.format("SMT.Combat.MitigateDamage", { name: target.name, damage: original }))}</p>`
      + `<p>${esc(game.i18n.localize("SMT.Combat.FateCount"))}</p>${rows}`,
    buttons: [{ action: "apply", label: game.i18n.localize("SMT.Combat.ApplyDamage"), default: true,
      callback: (event, button) => payers.map((_a, i) => Number(button.form.elements[`count-${i}`]?.value)) }],
    close: () => null
  }).catch(() => null);
  if (!Array.isArray(counts)) return { damage: original, spent: 0 };
  let spent = 0;
  const names = [];
  for (const [i, payer] of payers.entries()) {
    const count = Math.max(0, Math.floor(Number(counts[i]) || 0));
    const paid = Math.min(count, Math.floor(payer.system.fatePoints.value / CONFIG.SMT.fate.cost));
    if (paid < count) ui.notifications.warn(game.i18n.format("SMT.Combat.FateClamped", { name: payer.name, points: paid }));
    if (!paid) continue;
    await payer.update({ "system.fatePoints.value": payer.system.fatePoints.value - paid * CONFIG.SMT.fate.cost });
    spent += paid; names.push(payer.name);
  }
  if (!spent) return { damage: original, spent: 0 };
  return { damage: Math.floor(original / (CONFIG.SMT.fate.halveDivisor ** spent)), spent, payer: names.join(", ") };
}

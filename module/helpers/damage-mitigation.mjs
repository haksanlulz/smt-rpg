import { canUseFate, fateChoiceOwner, spendFate, withFateLock } from "./fate.mjs";
import { checkedUpdate } from "./write-check.mjs";
import { warnActing } from "./notify.mjs";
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
  // Each payer's points are theirs to spend (p.59): a payer with an active player owner is
  // asked on that player's client, even when the GM's client applies the damage.
  const rows = payers.map(a => ({ name: a.name, points: a.system.fatePoints.value, max: Math.floor(a.system.fatePoints.value / CONFIG.SMT.fate.cost) }));
  const groups = new Map();
  payers.forEach((a, i) => {
    const owner = fateChoiceOwner(a);
    const key = owner?.id ?? "";
    if (!groups.has(key)) groups.set(key, { owner, indexes: [] });
    groups.get(key).indexes.push(i);
  });
  const counts = payers.map(() => 0);
  let answered = false;
  for (const { owner, indexes } of groups.values()) {
    const prompt = { name: target.name, damage: original, rows: indexes.map(i => rows[i]) };
    let got = null;
    if (owner) {
      try {
        const reply = await owner.query(HALVE_QUERY, prompt, { timeout: HALVE_TIMEOUT });
        if (Array.isArray(reply) && reply.length === indexes.length) got = reply;
      } catch (_error) { /* the player could not be reached: decide here */ }
    }
    got ??= await halveDialog(prompt);
    if (!Array.isArray(got)) continue;
    answered = true;
    indexes.forEach((payerIndex, k) => { counts[payerIndex] = got[k]; });
  }
  if (!answered) return { damage: original, spent: 0 };
  let spent = 0;
  const names = [];
  const payments = [];
  for (const [i, payer] of payers.entries()) {
    const count = Math.max(0, Math.floor(Number(counts[i]) || 0));
    // Each point goes through the payer's Fate queue, which rechecks the balance, so a
    // second hit resolving at the same time cannot spend the same last point.
    // A debit that fails part way keeps the points already spent: the hit is halved for
    // those, and the shortfall is reported like any other clamp.
    let paid = 0;
    try { while (paid < count && await spendFate(payer, 1)) paid++; }
    catch (error) { console.error(error); }
    // The GM's client applies the hit; the payer's player is told too.
    if (paid < count) warnActing(payer, "SMT.Combat.FateClamped", { name: payer.name, points: paid });
    if (!paid) continue;
    spent += paid; names.push(payer.name); payments.push({ payer, points: paid });
  }
  if (!spent) return { damage: original, spent: 0 };
  return { damage: Math.floor(original / (CONFIG.SMT.fate.halveDivisor ** spent)), spent, payer: names.join(", "), payments };
}

// Gives back the Fate a halving cost when the hit it halved did not land. Each refund
// goes through its payer's Fate queue, like the debit.
export async function refundMitigation(mitigation) {
  for (const { payer, points } of mitigation?.payments ?? []) {
    await withFateLock(payer, async () => {
      const have = Number(payer.system?.fatePoints?.value) || 0;
      await checkedUpdate(payer, { "system.fatePoints.value": have + CONFIG.SMT.fate.cost * points });
    }).catch(error => console.error("smt-rpg | halving Fate refund failed", payer?.name, error));
  }
}

export const HALVE_QUERY = "smt-rpg.halveDamage";
const HALVE_TIMEOUT = 5 * 60 * 1000;

// One count per eligible ally: several allies may each spend on the same hit, and
// every halving compounds (p.59). Built from plain data, so the same dialog serves a query.
async function halveDialog({ name, damage, rows }) {
  const esc = foundry.utils.escapeHTML;
  const inputs = rows.map((r, i) => `<label>${esc(String(r.name))} (${Number(r.points) || 0})`
    + `<input name="count-${i}" type="number" value="0" min="0" max="${Number(r.max) || 0}" step="1"></label>`).join("");
  return foundry.applications.api.DialogV2.wait({
    window: { title: game.i18n.localize("SMT.FateHalveDamage") },
    content: `<p>${esc(game.i18n.format("SMT.Combat.MitigateDamage", { name: String(name), damage: Number(damage) || 0 }))}</p>`
      + `<p>${esc(game.i18n.localize("SMT.Combat.FateCount"))}</p>${inputs}`,
    buttons: [{ action: "apply", label: game.i18n.localize("SMT.Combat.ApplyDamage"), default: true,
      callback: (event, button) => rows.map((_r, i) => Number(button.form.elements[`count-${i}`]?.value)) }],
    close: () => null
  }).catch(() => null);
}

// The query handler, run on the player's client. Counts come back whole and within each
// row's limit; the GM's client still clamps them to the payer's current points.
export async function answerHalveDamage(data) {
  const rows = Array.isArray(data?.rows) ? data.rows.filter(r => r && typeof r === "object") : [];
  if (!rows.length) return [];
  const counts = await halveDialog({ name: data.name ?? "", damage: data.damage, rows });
  return rows.map((r, i) => Math.max(0, Math.min(Number(r.max) || 0, Math.floor(Number(counts?.[i]) || 0))));
}

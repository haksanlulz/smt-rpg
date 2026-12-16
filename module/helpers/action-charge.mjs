// An action paid for and then refused by its own write hands the action back.
import { deletion } from "./write-check.mjs";

const clone = structuredClone;

export async function chargeAction(actor, label) {
  const before = clone(actor.system.actionLedger ?? {});
  if (!await actor.spendAction({ label })) return null;
  return { actor, before, after: clone(actor.system.actionLedger ?? {}) };
}
// Refund only this charge in its original turn; never restore an entire actor snapshot
// over later actions, movement, a changed turn, or unrelated resource changes.
export async function refundAction(receipt) {
  if (!receipt) return;
  const { actor, before, after } = receipt, current = actor.system.actionLedger ?? {};
  if (!after.key || current.key !== after.key) return;
  const charge = (after.spent ?? 0) - (before.key === after.key ? before.spent ?? 0 : 0);
  if (charge <= 0 || (current.spent ?? 0) < charge) return;
  const remaining = current.spent - charge;
  const changes = { "system.actionLedger.spent": remaining };
  if (!remaining && current.actedRound === after.actedRound && before.actedRound !== after.actedRound) {
    if (before.actedRound === undefined) Object.assign(changes, deletion("system.actionLedger.actedRound"));
    else changes["system.actionLedger.actedRound"] = before.actedRound;
  }
  // not read back: refund of an action whose request failed and was reported; a refused refund leaves the action spent on the sheet
  await actor.update(changes);
}

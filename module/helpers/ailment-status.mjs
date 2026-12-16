// The token HUD's ailment icons and the actor's ailment state, kept in step both ways
// (p.67-68). The system's own icon writes carry MIRROR_OPTION so the hooks that turn a
// HUD toggle into state do not read them back as one.

import { checkedUpdate, WriteRefused } from "./write-check.mjs";
import { warnActing } from "./notify.mjs";

export const MIRROR_OPTION = "smtAilmentMirror";

// The ailment a status id names, or null for any other status.
export function ailmentForStatus(statuses) {
  return [...(statuses ?? [])].find(id => id in CONFIG.SMT.ailments) ?? null;
}

// A HUD toggle that turns an ailment icon on. The state changes only as an infliction
// would: Death and Curse set their flags, and a common ailment takes the slot only
// over a lower-priority one (p.68). Returns whether the state changed.
export async function ailmentStatusAdded(actor, id) {
  if (!actor || !(id in CONFIG.SMT.ailments)) return false;
  const { inflictAilment } = await import("./combat.mjs");
  return inflictAilment(actor, id);
}

// A HUD toggle that turns an ailment icon off clears that ailment, and only that one.
// A refused clear warns and returns false: the ailment still stands.
export async function ailmentStatusRemoved(actor, id) {
  if (!actor || !(id in CONFIG.SMT.ailments)) return false;
  let update;
  if (CONFIG.SMT.specialAilments.includes(id)) {
    if (!actor.system[`${id}Ailment`]) return false;
    update = { [`system.${id}Ailment`]: false };
  } else {
    if (actor.system.ailment !== id) return false;
    update = { "system.ailment": "none", "system.ailmentSaveFailed": false };
  }
  try { await checkedUpdate(actor, update); return true; }
  catch (error) {
    if (!(error instanceof WriteRefused)) throw error;
    warnActing(actor, "SMT.Write.Refused"); return false;
  }
}

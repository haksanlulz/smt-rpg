// Per-hit receipts. A resource write that belongs to one attack row carries its
// receipt in the SAME update, so a retry after a later failure can tell the hit
// already landed and resume from the stored outcome instead of hitting again.

const SCOPE = "smt-rpg";
const KEY = "hitReceipts";
const KEEP = 16;

function receiptsOf(actor, flag) {
  const list = actor?.getFlag?.(SCOPE, flag) ?? actor?.flags?.[SCOPE]?.[flag];
  return Array.isArray(list) ? list : [];
}

export function hitReceipt(actor, key, flag = KEY) {
  return receiptsOf(actor, flag).find(r => r?.key === key) ?? null;
}

// The update fragment that records `entry`; the newest KEEP receipts are kept.
export function withHitReceipt(actor, entry, flag = KEY) {
  const kept = receiptsOf(actor, flag).filter(r => r?.key !== entry.key).slice(-(KEEP - 1));
  return { [`flags.${SCOPE}.${flag}`]: [...kept, entry] };
}

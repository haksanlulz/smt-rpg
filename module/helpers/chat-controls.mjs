// Chat-card controls that hand a request to the relay.

// Locks a card's controls while a relayed request runs. A request that reached a GM keeps
// them locked: the card re-renders with the result. A request that could not leave this
// client (no active GM), that threw, or that the GM answered false (a refused write
// re-renders nothing) hands them back, so the card is not left dead.
export async function relayFromControls(controls, send, reachable) {
  const live = controls.filter(Boolean);
  for (const control of live) control.disabled = true;
  let held = false;
  try {
    const answer = await send();
    held = answer !== false && reachable();
  } finally {
    if (!held) for (const control of live) control.disabled = false;
  }
}

export function relayReachable() {
  return game.user.isGM || !!game.users.activeGM;
}

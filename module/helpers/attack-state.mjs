// An attack check whose sequence is still running: it holds its attacker's actions and
// grid moves until finished. A cancelled check is finished, whatever its sequence says.
export function attackInFlight(check) {
  return !!check?.deferred && check.cancelled !== true && check.sequence?.done !== true;
}

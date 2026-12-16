// A player's action can run on the active GM's client (the relay), so a warning about
// why it stopped would reach only the GM. This warns here and, from a GM's client, on
// the screens of the acting character's logged-in players. The packet carries only a
// localization key and flat format values.
export function warnActing(actor, key, data = null) {
  globalThis.ui?.notifications?.warn(data ? game.i18n.format(key, data) : game.i18n.localize(key));
  if (!game.user?.isGM) return;
  const users = typeof game.users?.filter === "function" ? game.users.filter(user => user.active && !user.isGM
    && !user.isSelf && actor?.testUserPermission?.(user, "OWNER")) : [];
  if (!users.length) return;
  game.socket?.emit("system.smt-rpg", { type: "notify", key, ...(data ? { data } : {}) }, { recipients: users.map(user => user.id) });
}

// Format values a notice may carry: flat text and numbers only.
export function notifyData(data) {
  if (data === undefined || data === null) return {};
  if (typeof data !== "object" || Array.isArray(data)) return null;
  const values = Object.values(data);
  return values.every(value => ["string", "number"].includes(typeof value)) ? data : null;
}

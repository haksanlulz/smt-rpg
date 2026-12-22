// Foundry calls a sheet action without awaiting it, so an action that rejects would fail
// silently. A guarded action tells whoever clicked why it stopped.
const CODE_FAULTS = [TypeError, ReferenceError, RangeError, SyntaxError];

function reasonText(error) {
  const message = typeof error?.message === "string" ? error.message : "";
  if (!message || CODE_FAULTS.some(Fault => error instanceof Fault)) return game.i18n.localize("SMT.Warnings.ActionFailed");
  return game.i18n.localize(message);
}

export function reportActionError(error) {
  console.error("smt-rpg | sheet action failed", error);
  globalThis.ui?.notifications?.warn(reasonText(error));
}

const guard = handler => async function (...args) {
  try { return await handler.apply(this, args); }
  catch (error) { reportActionError(error); }
};

// The browser does not await a DOM listener either (chat-card and tracker buttons).
export const guardListener = listener => guard(listener);

// Accepts Foundry's two forms: a handler, or { handler, buttons }.
export function guardActions(actions) {
  return Object.fromEntries(Object.entries(actions).map(([name, action]) => [name,
    typeof action === "function" ? guard(action) : { ...action, handler: guard(action.handler) }]));
}

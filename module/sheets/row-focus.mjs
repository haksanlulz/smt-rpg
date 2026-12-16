// A sheet redraw restores focus only to a control with an id or a name, and the
// button that added or removed a row may itself be gone. The handler names where
// focus should land, in order of preference; the sheet applies it after rendering.
const pending = new WeakMap();

// Core keeps focus across a redraw only for a control with an id or a name. A row's
// action buttons have neither, so one is named by its row and its action.
export function rowControlSelector(focus) {
  const action = focus?.dataset?.action;
  const row = action ? focus.closest("[data-item-id], [data-effect-id]") : null;
  if (!row) return null;
  const [key, value] = row.dataset.itemId !== undefined ? ["item-id", row.dataset.itemId] : ["effect-id", row.dataset.effectId];
  return `[data-${key}="${CSS.escape(value)}"] [data-action="${CSS.escape(action)}"]`;
}

export function focusAfterRender(app, ...selectors) {
  pending.set(app, selectors.filter(Boolean));
}

export function applyPendingFocus(app) {
  const selectors = pending.get(app);
  if (!selectors) return;
  pending.delete(app);
  for (const selector of selectors) {
    const element = app.element?.querySelector(selector);
    if (element) { element.focus(); return; }
  }
}

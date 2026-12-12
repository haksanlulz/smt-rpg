// A sheet redraw restores focus only to a control with an id or a name, and the
// button that added or removed a row may itself be gone. The handler names where
// focus should land, in order of preference; the sheet applies it after rendering.
const pending = new WeakMap();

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

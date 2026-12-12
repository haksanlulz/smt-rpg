// Text placed into chat cards and dialogs as HTML. Document names are written by users,
// so a localized line that carries one is escaped as a whole before it meets markup.
// No label string holds markup of its own, so escaping the whole line is always safe.
const escapeText = value => {
  const esc = globalThis.foundry?.utils?.escapeHTML;
  const text = String(value ?? "");
  return esc ? esc(text) : text.replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
};

export const htmlText = escapeText;
export const formatText = (key, data = {}) => escapeText(game.i18n.format(key, data));

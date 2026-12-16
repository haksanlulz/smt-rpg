// A redraw keeps keyboard focus on a row's action button.
// `node test/row-focus.test.mjs` (exit 0 pass, 1 fail).
//
// Core restores focus after a part re-renders only for a control with an id or a name
// (HandlebarsApplicationMixin#_preSyncPartState, 14.371). A row's action buttons have
// neither, so tabbing out of an edited quantity onto the row's Use button saved the
// quantity, redrew the sheet and left focus on the page body.

import { readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
globalThis.CSS ??= { escape: s => String(s).replace(/["\\]/g, "\\$&") };

let passed = 0;
let failed = 0;
function ok(cond, label) {
  if (cond) passed++;
  else { failed++; console.log(`  FAIL ${label}`); }
}

// A minimal element: dataset, closest() over a parent chain.
function el(dataset = {}, parent = null, selfMatch = () => false) {
  return {
    dataset, parent,
    closest(selector) {
      for (let n = this; n; n = n.parent) {
        if (selector.split(",").some(s => n.matchesSel(s.trim()))) return n;
      }
      return null;
    },
    matchesSel(s) {
      const m = s.match(/^\[data-([a-z-]+)\]$/);
      if (!m) return selfMatch(s);
      const key = m[1].replace(/-([a-z])/g, (_, c) => c.toUpperCase());
      return this.dataset[key] !== undefined;
    }
  };
}

const mod = await import("../module/sheets/row-focus.mjs").catch(() => ({}));
const sel = mod.rowControlSelector;
ok(typeof sel === "function", "row-focus exports rowControlSelector");

if (typeof sel === "function") {
  const itemRow = el({ itemId: "abc123" });
  const useBtn = el({ action: "useItem" }, el({}, itemRow));
  ok(sel(useBtn) === '[data-item-id="abc123"] [data-action="useItem"]', "an item row's action button is named by row and action");

  const fxRow = el({ effectId: "fx9" });
  const toggle = el({ action: "toggleEffect" }, fxRow);
  ok(sel(toggle) === '[data-effect-id="fx9"] [data-action="toggleEffect"]', "an effect row's action button is named by row and action");

  ok(sel(el({ action: "rollCheck" }, el({}))) === null, "an action outside any row is left to core");
  ok(sel(el({}, itemRow)) === null, "a control with no action is left to core");
  ok(sel(null) === null, "no focused control gives no selector");
}

// Each sheet class that draws rows hands the selector to core's sync.
for (const file of ["module/sheets/base-actor-sheet.mjs", "module/sheets/item-sheet.mjs"]) {
  const src = readFileSync(join(ROOT, file), "utf8");
  ok(/_preSyncPartState\(partId, newElement, priorElement, state\) \{\s*super\._preSyncPartState\(partId, newElement, priorElement, state\);\s*state\.focus \?\?= rowControlSelector\(priorElement\.querySelector\(":focus"\)\);/.test(src),
    `${file} keeps focus on a row control across a redraw`);
}

console.log(`row-focus: ${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);

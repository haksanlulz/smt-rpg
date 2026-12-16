// A stat's full name reaches keyboard and screen-reader users.
// `node test/focus-tips.test.mjs` (exit 0 pass, 1 fail).
//
// The stat inputs are labelled by their abbreviation (St, Ma, Vi, Ag, Lu); the full name
// was only in the label's tooltip, which opens on pointer hover. The focus handler opened
// a tooltip only on a focused element that carries one itself, and the input does not.

import { readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const read = f => readFileSync(join(ROOT, f), "utf8");

let passed = 0;
let failed = 0;
function ok(cond, label) {
  if (cond) passed++;
  else { failed++; console.log(`  FAIL ${label}`); }
}

const stats = read("templates/actor/partials/stats.hbs");
const label = stats.match(/<label class="stat-label"[^>]*>[\s\S]*?<\/label>/)?.[0] ?? "";
ok(/<span aria-hidden="true">\{\{localize entry\.abbrLabel\}\}<\/span>/.test(label), "the abbreviation is hidden from assistive technology");
ok(/<span class="smt-visually-hidden">\{\{localize entry\.fullLabel\}\}<\/span>/.test(label), "the label's accessible text is the stat's full name");

const sheet = read("module/sheets/base-actor-sheet.mjs");
ok(/const tipFor = element => element\.closest\?\.\("\[data-tooltip\]"\) \?\? \[\.\.\.\(element\.labels \?\? \[\]\)\]\.find\(l => l\.dataset\.tooltip\);/.test(sheet),
  "a focused control without a tooltip opens its label's tooltip");
ok(/addEventListener\("focusin"[\s\S]{0,160}tipFor\(event\.target\)/.test(sheet) && /addEventListener\("focusout"[\s\S]{0,160}tipFor\(event\.target\)/.test(sheet),
  "the focus handlers open and close through the label lookup");

console.log(`focus-tips: ${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);

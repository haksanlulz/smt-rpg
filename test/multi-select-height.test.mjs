// A multiple select keeps its rows on screen.
// `node test/multi-select-height.test.mjs` (exit 0 pass, 1 fail).
//
// Core gives every select one fixed input height, a multiple one included. The system
// sizes the encounter builder's size-12 candidate list to its rows and widens the
// dialog so its band labels stay whole.

import { readFileSync, readdirSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
let passed = 0, failed = 0;
const ok = (cond, label) => { if (cond) passed++; else { failed++; console.log(`  FAIL ${label}`); } };

const css = readFileSync(join(ROOT, "styles/smt-rpg.css"), "utf8");
const rule = css.match(/\.smt-multi-select-dialog select\[multiple\]\s*\{([^}]*)\}/);
ok(rule && /height:\s*auto/.test(rule[1]), "styles: a multiple select in a marked dialog sizes to its rows (height: auto)");

const files = [];
const walk = dir => { for (const e of readdirSync(dir, { withFileTypes: true })) { const p = join(dir, e.name); if (e.isDirectory()) walk(p); else if (p.endsWith(".mjs")) files.push(p); } };
walk(join(ROOT, "module"));
let found = 0;
for (const file of files) {
  const src = readFileSync(file, "utf8");
  for (const m of src.matchAll(/DialogV2\.(?:prompt|wait)\(\{[\s\S]*?\n  \}\)/g)) {
    if (!/<select[^>]*\bmultiple\b/.test(m[0])) continue;
    found++;
    const where = `${file.slice(ROOT.length + 1)} at ${m.index}`;
    ok(/classes:\s*\[[^\]]*"smt-multi-select-dialog"/.test(m[0]), `${where}: the dialog carries smt-multi-select-dialog`);
    const width = Number(m[0].match(/position:\s*\{[^}]*width:\s*(\d+)/)?.[1] ?? 0);
    ok(width >= 520, `${where}: the dialog is wide enough for band labels (width ${width})`);
  }
}
ok(found >= 1, `found the dialogs with a multiple select (${found})`);

console.log(`multi-select-height: ${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);

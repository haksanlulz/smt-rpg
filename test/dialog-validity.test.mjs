// A dialog's required fields are checked before it closes.
// `node test/dialog-validity.test.mjs` (exit 0 pass, 1 fail).
//
// Core routes a DialogV2 button click straight to its callback (DialogV2._onClickButton,
// 14.371), so the browser never checks the form's constraints. The system checks them,
// so a dialog with an unmet constraint (Sell without the GM's confirmation tick) stays
// open with the choice intact.

import { readFileSync, readdirSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");

let passed = 0;
let failed = 0;
function ok(cond, label) {
  if (cond) passed++;
  else { failed++; console.log(`  FAIL ${label}`); }
}

const mod = await import("../module/helpers/dialog-validity.mjs").catch(() => ({}));
const guard = mod.guardFormValidity;
ok(typeof guard === "function", "dialog-validity exports guardFormValidity");

if (typeof guard === "function") {
  // A dialog element that records its capture listener.
  const listeners = [];
  const dialog = { element: { addEventListener: (type, fn, opts) => listeners.push({ type, fn, capture: opts?.capture === true }) } };
  guard(null, dialog);
  const click = listeners.find(l => l.type === "click");
  ok(click?.capture, "the guard listens to clicks in the capture phase, before core's action handler");

  const run = (valid, action = "ok") => {
    const calls = [];
    const form = { checkValidity: () => valid, reportValidity: () => calls.push("report") };
    const button = { form, dataset: { action } };
    const event = { target: { closest: () => button }, preventDefault: () => calls.push("prevent"), stopImmediatePropagation: () => calls.push("stop") };
    click.fn(event);
    return calls;
  };
  const invalid = run(false);
  ok(invalid.includes("stop") && invalid.includes("prevent"), "an invalid form stops the click before the dialog submits");
  ok(invalid.includes("report"), "an invalid form shows the browser's own message");
  ok(run(true).length === 0, "a valid form passes the click through");
}

// Every prompt whose form carries a constraint uses the guard.
const files = [];
const walk = dir => { for (const e of readdirSync(dir, { withFileTypes: true })) { const p = join(dir, e.name); if (e.isDirectory()) walk(p); else if (p.endsWith(".mjs")) files.push(p); } };
walk(join(ROOT, "module"));
let constrained = 0;
for (const file of files) {
  const src = readFileSync(file, "utf8");
  const approvalConst = /const approval = `[^`]*\brequired\b/.test(src);
  for (const m of src.matchAll(/DialogV2\.prompt\(\{[\s\S]*?\n  \}\)/g)) {
    const block = m[0];
    if (!/\brequired\b/.test(block) && !(approvalConst && /\$\{approval\}/.test(block))) continue;
    constrained++;
    ok(/render: guardFormValidity/.test(block), `${file.slice(ROOT.length + 1)} prompt at offset ${m.index} checks its required fields`);
  }
}
ok(constrained >= 6, `found the constrained prompts (${constrained})`);

console.log(`dialog-validity: ${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);

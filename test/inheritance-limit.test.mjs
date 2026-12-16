// The inheritance dialog keeps a pick over the limit open instead of dropping the fusion.
// `node test/inheritance-limit.test.mjs` (exit 0 pass, 1 fail).
//
// With "Choose up to 1 inherited skills", ticking two and confirming keeps the dialog
// open and the fusion alive. The skill boxes carry no <br> between them, which core's
// flex form would turn into a tall empty row between every pair.

import { readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");

let passed = 0;
let failed = 0;
function ok(cond, label) {
  if (cond) passed++;
  else { failed++; console.log(`  FAIL ${label}`); }
}

globalThis.CONFIG = { SMT: { stats: { strength: "S" }, fusion: { skillCap: 8, specialInheritanceTypes: ["maiden", "wings"] } } };
globalThis.game = { i18n: { localize: k => k, format: (k, d) => `${k}:${JSON.stringify(d)}` } };
let opts = null;
globalThis.foundry = {
  utils: { escapeHTML: String },
  applications: { api: { DialogV2: { prompt: async o => { opts = o; return null; } } } }
};

const ui = await import("../module/helpers/transformation-ui.mjs");
const transformations = await import("../module/helpers/transformations.mjs");
const candidates = [{ name: "Dia" }, { name: "Zio" }, { name: "Agi" }];
await ui.chooseInheritance({ payload: { name: "Preta", system: { level: 4, strength: 5 } }, initial: [], candidates, allowed: 1, recipe: null }).catch(e => console.log(e.message));

ok(opts !== null, "the dialog opens");
if (opts) {
  ok(!/<br>/.test(opts.content), "the skill boxes are not separated by <br>");
  ok(/<fieldset[^>]*><legend>SMT\.Transform\.ChooseSkills/.test(opts.content), "the skill boxes are grouped under the limit as their legend");
  ok(typeof opts.render === "function", "the dialog wires its own render step");

  // Drive the render step with fake boxes: two of three ticked against a limit of one.
  const listeners = {};
  const boxes = ["Dia", "Zio", "Agi"].map(value => ({ value, checked: false, message: "", setCustomValidity(m) { this.message = m; } }));
  const element = {
    querySelectorAll: sel => (sel.includes('name="skill"') ? boxes : []),
    addEventListener: (type, fn, o) => { (listeners[type] ??= []).push({ fn, capture: o?.capture === true }); }
  };
  opts.render(null, { element });
  const change = () => (listeners.change ?? []).forEach(l => l.fn({ target: boxes[0] }));
  boxes[0].checked = true; change();
  ok(boxes.every(b => b.message === ""), "one pick within the limit is valid");
  boxes[1].checked = true; change();
  ok(boxes[0].message !== "", "a pick over the limit marks the group invalid with a message");
  ok((listeners.click ?? []).some(l => l.capture), "the confirm click is guarded, so the invalid group keeps the dialog open");
  boxes[1].checked = false; change();
  ok(boxes.every(b => b.message === ""), "unticking back to the limit clears the message");
}

// The cooldown list of PCs has the same <br> layout.
const party = readFileSync(join(ROOT, "module/helpers/party-ui.mjs"), "utf8");
ok(!/\}\)\.join\("<br>"\);/.test(party), "the Cooldown's PC list is not separated by <br>");

console.log(`inheritance-limit: ${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);

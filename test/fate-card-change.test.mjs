// After a Fate reroll or TN change, the original check card shows the roll, TN and
// outcome now in force and names the first roll. Seen live: the card kept showing
// the first roll after a reroll. `node test/fate-card-change.test.mjs`.
import { readFileSync } from "node:fs";
import { SMT } from "../module/config.mjs";
globalThis.CONFIG = { SMT };
const strings = JSON.parse(readFileSync(new URL("../lang/en.json", import.meta.url), "utf8"));
const fill = (key, data = {}) => (strings[key] ?? key).replace(/\{(\w+)\}/g, (_m, k) => String(data[k] ?? `{${k}}`));
globalThis.game = { i18n: { localize: k => strings[k] ?? k, format: fill } };

const { evaluatePercentile } = await import("../module/helpers/checks.mjs");
const { applyFateChangeToCard, fateShownAfter } = await import("../module/helpers/fate.mjs");
let passed = 0, failed = 0;
const ok = (c, label) => { if (c) passed++; else { failed++; console.log("  FAIL " + label); } };

// A minimal element tree: enough of the DOM for the card rewrite.
function el(cls, text = "") {
  const node = { classes: new Set(cls.split(" ").filter(Boolean)), textContent: text, children: [], parent: null,
    classList: { add: (...c) => c.forEach(x => node.classes.add(x)), remove: (...c) => c.forEach(x => node.classes.delete(x)) },
    set className(v) { node.classes = new Set(v.split(" ").filter(Boolean)); },
    append(...c) { for (const x of c) { x.parent = node; node.children.push(x); } },
    insertBefore(x, ref) { x.parent = node; node.children.splice(node.children.indexOf(ref), 0, x); },
    remove() { node.parent.children.splice(node.parent.children.indexOf(node), 1); },
    all() { return node.children.flatMap(c => [c, ...c.all()]); },
    querySelector(sel) {
      const parts = sel.split(" ").map(s => s.slice(1));
      return node.all().find(x => x.classes.has(parts.at(-1)) && (parts.length === 1 || x.parent.classes.has(parts[0]))) ?? null;
    },
    ownerDocument: { createElement: () => el("") } };
  return node;
}
function card(result, tn) {
  const e = evaluatePercentile(result, tn);
  const root = el(""), roll = el(`smt-roll ${e.cssClass}`), res = el("roll-result");
  res.append(el("roll-value", String(result)), el("roll-tn", `/ ${tn}%`));
  roll.append(el("", "Agi"), res, el(`roll-outcome ${e.cssClass}`, strings[e.outcomeKey]));
  if (e.cssClass === "fumble") roll.append(el("fumble-note", "fumbled"));
  roll.append(el("fate-buttons"));
  root.append(roll);
  return root;
}

// Sweep first rolls and rerolls across a spread of TNs.
for (const tn of [-25, 0, 15, 45, 90, 140]) for (const first of [1, 7, 50, 97, 100]) for (const second of [1, 12, 60, 99, 100]) {
  const html = card(first, tn);
  const checkData = { rollResult: first, currentTN: tn };
  const e = evaluatePercentile(second, tn);
  const data = { ...checkData, rollResult: second, fateShown: fateShownAfter(checkData, second, tn, e) };
  ok(applyFateChangeToCard(html, data), "a changed card is rewritten");
  const c = html.querySelector(".smt-roll");
  ok(c.querySelector(".roll-value").textContent === String(second), `shows reroll ${second}`);
  ok(c.querySelector(".roll-tn").textContent === `/ ${Math.max(0, tn)}%`, `shows TN ${tn} clamped`);
  ok(c.querySelector(".roll-outcome").textContent === strings[e.outcomeKey], "shows the new outcome");
  ok(c.classes.has(e.cssClass) && [...c.classes].filter(x => ["critical", "success", "failure", "fumble", "auto-fail"].includes(x)).length === 1, "card colour follows the new outcome");
  ok(!!c.querySelector(".fumble-note") === (e.cssClass === "fumble" && first === 100), "a fumble note stays only while the roll is still a fumble");
  const note = c.querySelector(".fate-change-note");
  ok(note?.textContent.includes(String(first)), "the note names the first roll");
  ok(c.children.indexOf(note) === c.children.indexOf(c.querySelector(".fate-buttons")) - 1, "the note sits above the Fate buttons");
  ok(!applyFateChangeToCard(html, data), "a second render does not add a second note");
}

// A lower after a reroll still names the first roll.
const first = { rollResult: 80, currentTN: 40 };
const afterReroll = { ...first, rollResult: 30, fateShown: fateShownAfter(first, 30, 40, evaluatePercentile(30, 40)) };
const afterLower = fateShownAfter(afterReroll, 30, 20, evaluatePercentile(30, 20));
ok(afterLower.was.result === 80 && afterLower.was.tn === 40, "the first roll survives later changes");
ok(!applyFateChangeToCard(card(50, 40), { rollResult: 50 }), "an unchanged card is left alone");

// Both Fate paths record the change, and the card hook applies it before any resolved check.
const combat = readFileSync(new URL("../module/helpers/combat.mjs", import.meta.url), "utf8");
ok((combat.match(/fateShown: fateShownAfter\(checkData,/g) ?? []).length === 2, "reroll and TN change both record fateShown");
const hooks = readFileSync(new URL("../smt-rpg.mjs", import.meta.url), "utf8");
ok(/_showFateChange\(message, html\);\s*_bindFateCheckButtons/.test(hooks), "the render hook shows the change");
const show = hooks.slice(hooks.indexOf("async function _showFateChange"), hooks.indexOf("async function _bindFateCheckButtons"));
ok(show.includes("applyFateChangeToCard(html, checkData)") && !show.includes("resolved"), "the change shows on resolved cards too");

console.log(`${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);

// Sheet and chat-card UI rungs: keyboard reach, accessible names, theme, contrast,
// type scale and cascade hygiene. Static scans of templates and the stylesheet plus a
// few sheet-class checks; nothing here loads Foundry.
// `node test/ui-sheets.test.mjs` (exit 0 pass, 1 fail).

import { readFileSync, readdirSync, statSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const rel = f => relative(ROOT, f).replaceAll("\\", "/");
let passed = 0;
let failed = 0;
const failures = [];
const ok = (cond, label) => { if (cond) passed++; else { failed++; failures.push(label); } };
const eq = (actual, expected, label) => {
  const a = JSON.stringify(actual); const e = JSON.stringify(expected);
  ok(a === e, a === e ? label : `${label}\n      expected ${e}\n      actual   ${a}`);
};

const walk = dir => readdirSync(dir).flatMap(n => {
  const p = join(dir, n);
  return statSync(p).isDirectory() ? walk(p) : [p];
});
const HBS = walk(join(ROOT, "templates")).filter(f => f.endsWith(".hbs"))
  .map(f => [rel(f), readFileSync(f, "utf8").replace(/\{\{!--[\s\S]*?--\}\}/g, "").replace(/\{\{![\s\S]*?\}\}/g, "")]);
const CSS = readFileSync(join(ROOT, "styles/smt-rpg.css"), "utf8");
const JS_SRC = [join(ROOT, "smt-rpg.mjs"), ...walk(join(ROOT, "module")).filter(f => f.endsWith(".mjs"))]
  .map(f => [rel(f), readFileSync(f, "utf8")]);

// ------------------------------------------------------------------ template tags
// One tag per match; quoted attribute values may hold Handlebars with either quote.
const TAG = /<(\/?)([a-zA-Z][\w-]*)((?:[^>"']|"[^"]*"|'[^']*')*)>/g;
const attr = (attrs, name) => {
  const m = new RegExp(`(?:^|\\s)${name}\\s*=\\s*("([^"]*)"|'([^']*)')`).exec(attrs);
  return m ? (m[2] ?? m[3]) : null;
};
const hasAttr = (attrs, name) => new RegExp(`(?:^|\\s)${name}(?:\\s*=|\\s|$)`).test(attrs);
const lineOf = (src, index) => src.slice(0, index).split("\n").length;

function tags(src) {
  return [...src.matchAll(TAG)].map(m => ({ close: !!m[1], name: m[2].toLowerCase(), attrs: m[3], index: m.index, end: m.index + m[0].length }));
}

// --- U1: every element that carries a click action is a native control -------------
// A span, image or href-less anchor with data-action is mouse-only: it takes no focus
// and Enter/Space never reach the AppV2 click delegation.
{
  const bad = [];
  let count = 0;
  for (const [f, src] of HBS) {
    for (const t of tags(src)) {
      if (t.close || !hasAttr(t.attrs, "data-action")) continue;
      count++;
      const native = ["button", "input", "select", "textarea"].includes(t.name)
        || (t.name === "a" && hasAttr(t.attrs, "href"));
      if (!native) bad.push(`${f}:${lineOf(src, t.index)} <${t.name} data-action="${attr(t.attrs, "data-action")}">`);
    }
  }
  ok(count >= 40, `U1a data-action elements found (${count} >= 40)`);
  eq(bad, [], "U1b every data-action element is a button or form control");
}

// --- U2: every form control has an accessible name ---------------------------------
// A wrapping <label> with text, a <label for> naming its id, or aria-label. A visible
// sibling label with no association names nothing.
{
  const bad = [];
  let count = 0;
  for (const [f, src] of HBS) {
    const all = tags(src);
    const forIds = new Set(all.filter(t => !t.close && t.name === "label").map(t => attr(t.attrs, "for")).filter(Boolean));
    const open = [];
    const pending = [];
    for (const t of all) {
      if (t.name === "label") {
        if (!t.close) open.push({ start: t.end, controls: [] });
        else {
          const lab = open.pop();
          if (!lab) continue;
          const text = src.slice(lab.start, t.index).replace(TAG, " ").trim();
          for (const c of lab.controls) if (!text) pending.push(c);
        }
        continue;
      }
      if (t.close || !["input", "select", "textarea"].includes(t.name)) continue;
      const type = (attr(t.attrs, "type") ?? "").toLowerCase();
      if (type === "hidden" || type === "file") continue;
      count++;
      const where = `${f}:${lineOf(src, t.index)} <${t.name}${attr(t.attrs, "name") ? ` name="${attr(t.attrs, "name")}"` : ""}>`;
      if (hasAttr(t.attrs, "aria-label") || hasAttr(t.attrs, "aria-labelledby")) continue;
      if (attr(t.attrs, "id") && forIds.has(attr(t.attrs, "id"))) continue;
      if (open.length) { open.at(-1).controls.push(where); continue; }
      bad.push(where);
    }
    bad.push(...pending);
  }
  ok(count >= 100, `U2a form controls found (${count} >= 100)`);
  eq(bad, [], "U2b every input, select and textarea has a label, a label[for] or aria-label");
}

// --- U3: images carry alt; U4: inputs state their type -----------------------------
{
  const noAlt = [];
  const untyped = [];
  for (const [f, src] of HBS) {
    for (const t of tags(src)) {
      if (t.close) continue;
      if (t.name === "img" && !hasAttr(t.attrs, "alt")) noAlt.push(`${f}:${lineOf(src, t.index)}`);
      if (t.name === "input" && !hasAttr(t.attrs, "type")) untyped.push(`${f}:${lineOf(src, t.index)}`);
    }
  }
  eq(noAlt, [], "U3 every <img> has an alt attribute");
  eq(untyped, [], "U4 every <input> states its type, so type selectors match it");
}

// --- U5: radios that act as one choice share a name --------------------------------
{
  const bad = [];
  for (const [f, src] of HBS) {
    for (const t of tags(src)) {
      if (!t.close && t.name === "input" && (attr(t.attrs, "type") ?? "") === "radio" && !attr(t.attrs, "name")) {
        bad.push(`${f}:${lineOf(src, t.index)}`);
      }
    }
  }
  eq(bad, [], "U5 every radio has a group name");
}

// --- U6: disclosures survive a re-render --------------------------------------------
// HandlebarsApplicationMixin keeps a <details> open across renders only with data-sync.
{
  const bad = [];
  for (const [f, src] of HBS) {
    for (const t of tags(src)) {
      if (!t.close && t.name === "details" && !hasAttr(t.attrs, "data-sync")) bad.push(`${f}:${lineOf(src, t.index)}`);
    }
  }
  eq(bad, [], "U6 every <details> carries data-sync");
}

// --- U7: tabs are buttons and every tab button names its panel ---------------------
{
  const [, sheet] = HBS.find(([f]) => f === "templates/actor/actor-sheet.hbs");
  const tabControls = tags(sheet).filter(t => !t.close && attr(t.attrs, "data-group") === "primary" && attr(t.attrs, "data-action") === "switchTab");
  ok(tabControls.length >= 5, `U7a primary tab controls found (${tabControls.length} >= 5)`);
  eq(tabControls.filter(t => t.name !== "button").length, 0, "U7b every primary tab control is a <button>");
  eq(tabControls.filter(t => !hasAttr(t.attrs, "aria-controls")).length, 0, "U7c every tab button names its panel with aria-controls");
}

// ------------------------------------------------------------------ sheet classes
// The sheets paint their own dark surfaces, so they must pin core's dark theme or core
// controls and inherited text tokens follow the light theme over a dark body.
{
  for (const f of ["module/sheets/base-actor-sheet.mjs", "module/sheets/actor-sheet.mjs", "module/sheets/npc-sheet.mjs", "module/sheets/item-sheet.mjs"]) {
    const src = JS_SRC.find(([p]) => p === f)[1];
    const classes = /classes:\s*\[([^\]]*)\]/.exec(src)?.[1] ?? "";
    ok(/"themed"/.test(classes) && /"theme-dark"/.test(classes), `U8 ${f} pins themed theme-dark`);
  }
  // Each sheet PART that scrolls registers its scroller, or every re-render jumps to the top.
  for (const f of ["module/sheets/actor-sheet.mjs", "module/sheets/npc-sheet.mjs", "module/sheets/item-sheet.mjs"]) {
    const src = JS_SRC.find(([p]) => p === f)[1];
    const parts = src.slice(src.indexOf("static PARTS"), src.indexOf("};", src.indexOf("static PARTS")));
    ok(/scrollable:\s*\[\s*"\.sheet-body"\s*\]/.test(parts), `U9 ${f} registers .sheet-body as scrollable`);
  }
}

// ------------------------------------------------------------------ stylesheet
function parseCss(text) {
  const src = text.replace(/\/\*[\s\S]*?\*\//g, "");
  const rules = [];
  const walkBlock = (s, layer) => {
    let i = 0;
    while (i < s.length) {
      const open = s.indexOf("{", i);
      if (open < 0) break;
      const head = s.slice(i, open).trim();
      let depth = 1; let j = open + 1;
      while (j < s.length && depth) { if (s[j] === "{") depth++; else if (s[j] === "}") depth--; j++; }
      const body = s.slice(open + 1, j - 1);
      if (head.startsWith("@")) walkBlock(body, head.startsWith("@layer") ? head : layer);
      else {
        const decls = {};
        for (const d of body.split(";")) {
          const k = d.indexOf(":");
          if (k > 0) decls[d.slice(0, k).trim().toLowerCase()] = d.slice(k + 1).trim();
        }
        rules.push({ selector: head, decls, layer });
      }
      i = j;
    }
  };
  // Statement at-rules (`@layer a, b;`) carry no block.
  walkBlock(src.replace(/@layer[^{;]*;/g, ""), null);
  return rules;
}
const RULES = parseCss(CSS);
const tokens = {};
for (const r of RULES.filter(r => r.selector === ":root")) {
  for (const [k, v] of Object.entries(r.decls)) if (k.startsWith("--smt-")) tokens[k] = v;
}
const resolveColor = v => {
  if (!v) return null;
  let s = v.trim();
  for (let n = 0; n < 5; n++) {
    const m = /^var\((--[\w-]+)(?:\s*,\s*([^)]+))?\)$/.exec(s);
    if (!m) break;
    s = (tokens[m[1]] ?? m[2] ?? "").trim();
  }
  if (/^#[0-9a-f]{3}$/i.test(s)) s = "#" + [...s.slice(1)].map(c => c + c).join("");
  if (/^#[0-9a-f]{6}$/i.test(s)) return s.toLowerCase();
  if (s === "white") return "#ffffff";
  if (s === "black") return "#000000";
  return null;
};
const luminance = h => {
  const [r, g, b] = [1, 3, 5].map(i => parseInt(h.slice(i, i + 2), 16) / 255)
    .map(c => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
const contrast = (a, b) => { const [x, y] = [luminance(a), luminance(b)].sort((p, q) => q - p); return (x + 0.05) / (y + 0.05); };

// --- S1: the whole stylesheet sits in core's `system` cascade layer ----------------
{
  const unlayered = RULES.filter(r => !r.layer).map(r => r.selector);
  ok(RULES.length >= 150, `S1a style rules parsed (${RULES.length} >= 150)`);
  eq(unlayered, [], "S1b every rule is inside @layer system, so core's layer order applies");
}

// --- S2: text contrast --------------------------------------------------------------
// (a) A rule that sets both a background and a text colour pairs them at 4.5:1.
// (b) A token used as text colour reads at 4.5:1 on every surface the sheets paint.
{
  const pairs = [];
  let checked = 0;
  for (const r of RULES) {
    const fg = resolveColor(r.decls.color);
    const bg = resolveColor(r.decls["background-color"] ?? r.decls.background);
    if (!fg || !bg) continue;
    checked++;
    const c = contrast(fg, bg);
    if (c < 4.5) pairs.push(`${r.selector} ${c.toFixed(2)}`);
  }
  ok(checked >= 20, `S2a colour pairs checked (${checked} >= 20)`);
  eq(pairs, [], "S2b every background/colour pair in one rule reaches 4.5:1");

  const surfaces = ["--smt-bg", "--smt-bg-light", "--smt-secondary", "--smt-primary"].map(t => resolveColor(`var(${t})`));
  const textTokens = new Set();
  for (const r of RULES) {
    if (r.decls["background-color"] || r.decls.background) continue;
    const m = /^var\((--smt-[\w-]+)/.exec(r.decls.color ?? "");
    if (m) textTokens.add(m[1]);
  }
  ok(textTokens.size >= 5, `S2c text colour tokens found (${textTokens.size} >= 5)`);
  const weak = [];
  for (const t of textTokens) {
    const fg = resolveColor(`var(${t})`);
    for (const s of surfaces) if (fg && s && contrast(fg, s) < 4.5) weak.push(`${t} on ${s} ${contrast(fg, s).toFixed(2)}`);
  }
  eq(weak, [], "S2d every text colour token reaches 4.5:1 on every sheet surface");
}

// --- S3: form-control boundaries are visible (3:1 non-text contrast) ---------------
{
  const border = resolveColor("var(--smt-control-border)");
  ok(!!border, "S3a --smt-control-border is defined");
  const low = ["--smt-bg", "--smt-bg-light", "--smt-secondary", "--smt-primary"]
    .map(t => [t, contrast(border ?? "#000000", resolveColor(`var(${t})`))]).filter(([, c]) => c < 3).map(([t, c]) => `${t} ${c.toFixed(2)}`);
  eq(low, [], "S3b the control border reaches 3:1 on every sheet surface");
  const controlRule = RULES.find(r => /input\[type="text"\]/.test(r.selector) && r.decls.border);
  ok(/--smt-control-border/.test(controlRule?.decls.border ?? ""), "S3c text controls draw their border with --smt-control-border");
}

// --- S4: type scale -----------------------------------------------------------------
// Sizes come from the rem tokens, never from nested em reductions that compound to ~9px.
{
  const scale = Object.entries(tokens).filter(([k]) => k.startsWith("--smt-font-"));
  ok(scale.length >= 4, `S4a font-size tokens defined (${scale.length} >= 4)`);
  const tooSmall = scale.filter(([, v]) => !/^\d*\.?\d+rem$/.test(v) || parseFloat(v) < 0.75).map(([k, v]) => `${k}: ${v}`);
  eq(tooSmall, [], "S4b every font-size token is rem and at least 0.75rem");
  const loose = RULES.filter(r => r.decls["font-size"] && !/^(var\(--smt-font-[\w-]+\)|inherit)$/.test(r.decls["font-size"]))
    .map(r => `${r.selector}: ${r.decls["font-size"]}`);
  eq(loose, [], "S4c every font-size uses a --smt-font token or inherit");
}

// --- S5: no rule styles core-owned editor internals --------------------------------
{
  eq(RULES.filter(r => /\.editor-container\b/.test(r.selector)).map(r => r.selector), [],
    "S5 no rule targets .editor-container, which core uses inside every ProseMirror");
}

// --- S6: every class a rule names exists in a template or script ------------------
// The reverse of C13: a rule for a class nothing emits is dead and hides a rename.
{
  const emitted = new Set();
  for (const [, src] of HBS) {
    for (const m of src.matchAll(/class=["']([^"']*)["']/g)) {
      for (const tok of m[1].replace(/\{\{[^}]*\}?\}?/g, " ").split(/\s+/)) if (tok) emitted.add(tok);
      for (const m2 of m[1].matchAll(/\{\{#if [^}]*\}\}([\w-]+)\{\{/g)) emitted.add(m2[1]);
      for (const m2 of m[1].matchAll(/\}\}([\w-]+)\{\{\/if\}\}/g)) emitted.add(m2[1]);
    }
    // Interpolated kind classes: `effect-chip {{fx.kind}}` and friends render data values.
  }
  for (const [, src] of JS_SRC) {
    for (const m of src.matchAll(/["'`]([\w\s-]+)["'`]/g)) for (const tok of m[1].split(/\s+/)) if (tok) emitted.add(tok);
  }
  // Classes core or Foundry applies, and data values rendered into class attributes.
  const external = new Set([
    "application", "window-content", "combat-controls", "combat-control", "chat-message", "message-content",
    "dialog-content", "dialog-buttons", "form-footer", "themed", "theme-dark",
    "weak", "strong", "null", "drain", "repel", "normal", "buff", "debuff", "concentrate", "defend", "ailment",
    "success", "failure", "critical", "fumble", "auto-fail", "miss", "downgrade", "fail",
    "inflicted", "resisted", "recovered", "held", "death", "curse", "mark", "passive", "disabled", "active",
    "hp", "mp", "fate", "fiend", "demon", "human", "npc"
  ]);
  const dead = new Set();
  for (const r of RULES) {
    for (const m of r.selector.matchAll(/\.([A-Za-z][\w-]*)/g)) {
      if (!emitted.has(m[1]) && !external.has(m[1])) dead.add(m[1]);
    }
  }
  eq([...dead].sort(), [], "S6 every class a style rule names is emitted by a template or script");
}

// --- S7: the debuff badge rule matches what the buff card emits --------------------
{
  const [, card] = HBS.find(([f]) => f === "templates/chat/buff-result.hbs");
  const downClass = /\{\{#if isBuff\}\}success\{\{else\}\}([\w-]+)\{\{\/if\}\}/.exec(card)?.[1];
  ok(!!downClass, "S7a the buff card's debuff outcome class is found");
  ok(RULES.some(r => r.selector.includes(".buff-down") && r.selector.includes(`.roll-outcome.${downClass}`)),
    `S7b a .buff-down rule styles .roll-outcome.${downClass}`);
}

// --- S8: table value cells never break mid-value (a TN of 140% rendered as "14 / 0 / %") ---
{
  const rules = [...CSS.matchAll(/([^{}]+)\{([^{}]*)\}/g)].map(m => [m[1].trim(), m[2]]);
  const anywhere = rules.filter(([sel, body]) => sel.includes(".items-table") && /overflow-wrap:\s*anywhere/.test(body)).map(([sel]) => sel);
  eq(anywhere.filter(sel => !/item-name/.test(sel) || !/item-effect/.test(sel)), [],
    "S8a overflow-wrap:anywhere in item tables is limited to the name and effect columns");
  ok(rules.some(([sel, body]) => sel === ".items-table tbody :is(th, td)" && /white-space:\s*nowrap/.test(body)),
    "S8b item-table value cells keep their value on one line");
}

// --- U10: text a template hands to a card, tooltip or screen reader goes through lang ---
{
  const TEXT_ATTRS = ["data-label", "data-tooltip", "aria-label", "title", "placeholder"];
  const bare = [];
  for (const [file, src] of HBS) {
    for (const m of src.matchAll(TAG)) {
      for (const name of TEXT_ATTRS) {
        const value = attr(m[3], name);
        if (value && /[A-Za-z]{2}/.test(value.replace(/\{\{[\s\S]*?\}\}/g, ""))) bare.push(`${file}:${lineOf(src, m.index)} ${name}="${value}"`);
      }
    }
  }
  eq(bare, [], "U10a no template text attribute carries a hard-coded English literal");
  const handler = JS_SRC.find(([p]) => p === "module/sheets/base-actor-sheet.mjs")[1];
  ok(!/dataset\.label \|\| "[A-Za-z]/.test(handler), "U10b the check handler has no English fallback label");
}

// --- U11: a hand-built demon can be given its inherit traits (p.80, p.295) ---
// Fusion gates typed skills on system.inheritTraits, but no sheet showed or edited
// it, so a demon not imported from the PDF fused as though it had none.
{
  const sheet = HBS.find(([p]) => p === "templates/actor/actor-sheet.hbs")[1];
  ok(/<input[^>]*name="system\.inheritTraits"/.test(sheet), "U11 the demon sheet edits system.inheritTraits");
}

// ------------------------------------------------------------------ behaviour
// --- J1: a relayed card request that cannot reach a GM, or throws, unlocks its row ---
let relayFromControls = null;
try { ({ relayFromControls } = await import("../module/helpers/chat-controls.mjs")); }
catch (error) { ok(false, `J1 chat-controls loads (${error.code ?? error.message})`); }
if (relayFromControls) {
  const row = () => [{ disabled: false }, { disabled: false }, null];
  let seen = null;

  const reached = row();
  await relayFromControls(reached, async () => { seen = reached.filter(Boolean).map(c => c.disabled); }, () => true);
  eq(seen, [true, true], "J1a the row is locked while the request runs");
  eq(reached.filter(Boolean).map(c => c.disabled), [true, true], "J1b a request that reached a GM keeps the row locked");

  const stranded = row();
  await relayFromControls(stranded, async () => null, () => false);
  eq(stranded.filter(Boolean).map(c => c.disabled), [false, false], "J1c no active GM: the row unlocks");

  const thrown = row();
  let rethrown = false;
  try { await relayFromControls(thrown, async () => { throw new Error("boom"); }, () => true); }
  catch { rethrown = true; }
  ok(rethrown, "J1d a failing request still surfaces its error");
  eq(thrown.filter(Boolean).map(c => c.disabled), [false, false], "J1e a failing request unlocks the row");
}

// --- J2/J3: sheet behaviour, through the real sheet class over minimal stubs ---------
{
  globalThis.game ??= { i18n: { localize: s => s, format: s => s }, user: { isGM: true }, settings: { get: () => undefined } };
  globalThis.CONFIG ??= {};
  const saved = globalThis.foundry;
  globalThis.foundry = {
    ...(saved ?? {}),
    applications: { api: { HandlebarsApplicationMixin: Base => Base }, sheets: { ActorSheetV2: class {} } },
    data: { fields: new Proxy({}, { get: () => class {} }) },
    abstract: { TypeDataModel: class {} },
    utils: { deepClone: structuredClone }
  };
  let Sheet = null;
  try { ({ default: Sheet } = await import("../module/sheets/base-actor-sheet.mjs")); }
  catch (error) { ok(false, `J2 base-actor-sheet imports under stubs (${error.message})`); }
  finally { globalThis.foundry = saved; }

  if (Sheet) {
    // J2: two clicks while the first use is still paying its cost run the use once,
    // even when the second click lands on a re-rendered, enabled button.
    const sheet = Object.create(Sheet.prototype);
    ok(typeof sheet._useOnce === "function", "J2 the sheet routes item uses through _useOnce");
    if (typeof sheet._useOnce === "function") {
    let release;
    let runs = 0;
    const run = () => { runs++; return new Promise(r => { release = r; }); };
    const first = sheet._useOnce("skill1", { disabled: false }, run);
    const freshButton = { disabled: false };
    await sheet._useOnce("skill1", freshButton, run);
    eq(runs, 1, "J2a a second use of the same item while the first runs is refused");
    release();
    await first;
    await sheet._useOnce("skill1", { disabled: false }, async () => { runs++; });
    eq(runs, 2, "J2b the item is usable again once the first use settles");
    }

    // J3: an affinity changed in play names its effective rating; an unchanged one does not.
    const { SMT } = await import("../module/config.mjs");
    const doc = { system: { affinities: { phys: "weak", fire: "normal" }, ailmentAffinities: {} },
      _source: { system: { affinities: { phys: "normal", fire: "normal" }, ailmentAffinities: {} } } };
    const entries = Sheet.prototype._prepareAffinityEntries.call({ document: doc });
    const phys = entries.find(e => e.key === "phys");
    const fire = entries.find(e => e.key === "fire");
    eq([phys.rating, phys.effective, phys.overridden, phys.effectiveLabel], ["normal", "weak", true, SMT.affinityRatings.weak],
      "J3a a magatama-made weakness shows Effective: Weak under a Normal select");
    eq(fire.overridden, false, "J3b an unchanged affinity shows no effective line");
  }
}

// --- U12: long service dialogs scroll instead of clipping their top rows ---
{
  const src = JS_SRC.find(([p]) => p.endsWith("shop-services.mjs"))?.[1] ?? "";
  const dialogs = src.match(/DialogV2\.(prompt|confirm)\(\{[^]*?window: \{[^}]*\}[^\n]*/g) ?? [];
  ok(dialogs.length >= 4, `U12a the service dialogs are found (${dialogs.length})`);
  ok(dialogs.every(d => d.includes("smt-scroll-dialog")), "U12b every service dialog carries the scrolling class");
  ok(/\.smt-scroll-dialog \.window-content\s*\{[^}]*overflow-y:\s*auto/.test(CSS), "U12c the scrolling class lets the content scroll");
}

// --- J4: the counter offer is visibly unavailable to viewers who cannot take it -------
{
  const src = JS_SRC.find(([p]) => p === "smt-rpg.mjs")[1];
  const body = src.slice(src.indexOf("async function _bindCounterButton"), src.indexOf("async function _bindNegotiationButtons"));
  const find = body.indexOf("html.querySelector('[data-action=\"counterAttack\"]')");
  const gate = body.indexOf("canUserModify");
  ok(find > 0 && gate > find, "J4a the counter button is found before the permission gate");
  ok(/btn\.disabled = true;\s*return;/.test(body.slice(gate)), "J4b an unauthorized viewer gets a disabled counter button");
}

console.log(`ui-sheets: ${passed} passed, ${failed} failed`);
for (const f of failures) console.log(`  FAIL ${f}`);
process.exit(failed ? 1 : 0);

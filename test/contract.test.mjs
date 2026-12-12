// Contract scans — architecture invariants as executable checks over the source.
// `node test/contract.test.mjs` (exit 0 pass, 1 fail). Zero-dependency.
//
// These cover the class the pure-helper suites structurally cannot: the system is
// loaded by Foundry, not by node, so a bad template path, a renamed export, a missing
// i18n key or an unhandled data-action is invisible to every assertion about maths.
// See GAUNTLET.md §2 (channel map) and §3 (invariants).
//
// NOTE: these scan source text. They are a proxy for "Foundry loads the system",
// never a substitute — that channel is a manual rung (GAUNTLET.md §2, SPEC system-loads-cold).

import { readFileSync, readdirSync, statSync, existsSync } from "node:fs";
import { join, dirname, resolve, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { execFileSync } from "node:child_process";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const rel = (p) => relative(ROOT, p).replace(/\\/g, "/");

let passed = 0;
let failed = 0;
const failures = [];

function eq(actual, expected, label) {
  const a = JSON.stringify(actual);
  const e = JSON.stringify(expected);
  if (a === e) { passed++; }
  else { failed++; failures.push(`${label}\n    expected ${e}\n    got      ${a}`); }
}
function ok(cond, label) { eq(!!cond, true, label); }

// --- file collection -------------------------------------------------------

function walk(dir, out = []) {
  for (const entry of readdirSync(dir)) {
    if (entry === "node_modules" || entry === "packs") continue;
    const p = join(dir, entry);
    // Hidden directories hold git data and local tooling (worktrees included), never
    // shipped code; .github is the one the release checks read.
    if (statSync(p).isDirectory()) {
      if (entry.startsWith(".") && entry !== ".github") continue;
      walk(p, out);
    }
    else out.push(p);
  }
  return out;
}

const ALL = walk(ROOT);
// Source = shipped code only. test/ is excluded on purpose: its comments discuss
// key names and template paths, and scanning them produced a false positive during
// the 2026-07-26 audit (a commented "SMT.Effect.Dispelled" read as a live usage).
const SRC_MJS = ALL.filter(f => f.endsWith(".mjs") && !rel(f).startsWith("test/"));
const HBS = ALL.filter(f => f.endsWith(".hbs"));

ok(SRC_MJS.length >= 20, `source .mjs discovered (${SRC_MJS.length} >= 20) — a collapsed scan set would pass every check below vacuously`);
ok(HBS.length >= 15, `templates discovered (${HBS.length} >= 15)`);

// --- comment stripping -----------------------------------------------------
// Naive regexes break on "//" inside strings. Scan char-by-char so a URL in a
// string literal is not mistaken for a comment (and vice versa).

function stripJsComments(src) {
  let out = "";
  let i = 0;
  const n = src.length;
  let quote = null;
  while (i < n) {
    const c = src[i];
    const next = src[i + 1];
    if (quote) {
      if (c === "\\") { out += c + (next ?? ""); i += 2; continue; }
      if (c === quote) quote = null;
      out += c; i++; continue;
    }
    if (c === '"' || c === "'" || c === "`") { quote = c; out += c; i++; continue; }
    if (c === "/" && next === "/") { while (i < n && src[i] !== "\n") i++; continue; }
    if (c === "/" && next === "*") { i += 2; while (i < n && !(src[i] === "*" && src[i + 1] === "/")) i++; i += 2; continue; }
    out += c; i++;
  }
  return out;
}

// Self-check: the stripper must remove comments AND preserve string contents.
{
  const probe = `const a = "http://x//y"; // gone\nconst b = 'k'; /* gone */ const c = \`t\`;`;
  const s = stripJsComments(probe);
  ok(!s.includes("gone"), "comment stripper removes line and block comments");
  ok(s.includes("http://x//y"), "comment stripper preserves // inside string literals");
}

const SRC = new Map(SRC_MJS.map(f => [f, stripJsComments(readFileSync(f, "utf8"))]));
const HBS_SRC = new Map(HBS.map(f => [f, readFileSync(f, "utf8")]));

// --- C1: every shipped module parses --------------------------------------
// `node --check` parses as ESM for .mjs. Catches syntax errors that node-side
// suites never surface, because they only import the Foundry-free helpers.
{
  const bad = [];
  for (const f of SRC_MJS) {
    try { execFileSync(process.execPath, ["--check", f], { stdio: "pipe" }); }
    catch (e) { bad.push(`${rel(f)}: ${String(e.stderr ?? e).split("\n").find(l => /Error/.test(l)) ?? "parse failed"}`); }
  }
  eq(bad, [], "C1 every shipped .mjs parses");
}

// --- C2: static imports resolve, and named imports are really exported -----
{
  const unresolved = [];
  const notExported = [];
  for (const [f, src] of SRC) {
    for (const m of src.matchAll(/import\s+([^;]*?)\s*from\s*["'](\.[^"']+)["']/g)) {
      const clause = m[1];
      const target = resolve(dirname(f), m[2]);
      if (!existsSync(target)) { unresolved.push(`${rel(f)} -> ${m[2]}`); continue; }
      const targetSrc = SRC.get(target) ?? stripJsComments(readFileSync(target, "utf8"));
      const braced = clause.match(/\{([^}]*)\}/);
      if (!braced) continue;
      for (const raw of braced[1].split(",")) {
        const name = raw.trim().split(/\s+as\s+/)[0].trim();
        if (!name) continue;
        const exported = new RegExp(`export\\s+(async\\s+)?(function|const|let|var|class)\\s+${name}\\b`).test(targetSrc)
          || new RegExp(`export\\s*\\{[^}]*\\b${name}\\b`).test(targetSrc);
        if (!exported) notExported.push(`${rel(f)} imports { ${name} } from ${m[2]} — not exported there`);
      }
    }
  }
  eq(unresolved, [], "C2a every relative import resolves to a file on disk");
  eq(notExported, [], "C2b every named import is actually exported by its target");
}

// --- C3: template paths referenced from code exist -------------------------
// Dynamic segments (`${this.document.type}`) are expanded against the subtypes
// system.json declares, so the scan covers every branch instead of skipping it.
{
  const sys = JSON.parse(readFileSync(join(ROOT, "system.json"), "utf8"));
  // Expand a dynamic segment against the subtypes of the document class that owns
  // that template directory — `templates/item/${type}` is Item subtypes only.
  // Expanding against every subtype reports templates the branch can never request.
  const subtypesFor = (path) => path.includes("/templates/item/")
    ? Object.keys(sys.documentTypes?.Item ?? {})
    : Object.keys(sys.documentTypes?.Actor ?? {});
  const missing = [];
  let refCount = 0;
  for (const [f, src] of SRC) {
    for (const m of src.matchAll(/["'`](systems\/smt-rpg\/[^"'`]*?\.hbs)["'`]/g)) {
      const raw = m[1];
      const candidates = raw.includes("${")
        ? subtypesFor(raw).map(t => raw.replace(/\$\{[^}]*\}/g, t))
        : [raw];
      for (const c of candidates) {
        refCount++;
        if (!existsSync(join(ROOT, c.replace("systems/smt-rpg/", "")))) missing.push(`${rel(f)} -> ${c}`);
      }
    }
  }
  ok(refCount >= 20, `C3a template references found (${refCount} >= 20)`);
  eq(missing, [], "C3b every template path referenced from code exists");
}

// --- C4: hbs partials resolve ---------------------------------------------
{
  const missing = [];
  let n = 0;
  for (const [f, src] of HBS_SRC) {
    for (const m of src.matchAll(/\{\{>\s*["']?(systems\/smt-rpg\/[^\s"'}]+)["']?/g)) {
      n++;
      if (!existsSync(join(ROOT, m[1].replace("systems/smt-rpg/", "")))) missing.push(`${rel(f)} -> ${m[1]}`);
    }
  }
  ok(n >= 5, `C4a partial references found (${n} >= 5)`);
  eq(missing, [], "C4b every {{> partial}} resolves to a template on disk");
}

// --- C5: i18n keys used in shipped code exist in en.json ------------------
// A missing key renders as the raw dotted string in the UI — visible to players,
// invisible to every maths assertion.
{
  const en = JSON.parse(readFileSync(join(ROOT, "lang/en.json"), "utf8"));
  const have = new Set(Object.keys(en));
  const used = new Set();
  for (const [, src] of SRC) {
    for (const m of src.matchAll(/["'`](SMT\.[A-Za-z0-9_]+(?:\.[A-Za-z0-9_]+)+)["'`]/g)) used.add(m[1]);
  }
  for (const [, src] of HBS_SRC) {
    for (const m of src.matchAll(/localize\s+["'](SMT\.[A-Za-z0-9_.]+)["']/g)) used.add(m[1]);
    for (const m of src.matchAll(/\{\{\s*["'](SMT\.[A-Za-z0-9_.]+)["']/g)) used.add(m[1]);
  }
  ok(used.size >= 100, `C5a i18n key literals found (${used.size} >= 100)`);
  eq([...used].filter(k => !have.has(k)).sort(), [], "C5b every SMT.* key used in shipped code exists in en.json");
}

// --- C6: system.json declared paths exist ---------------------------------
{
  const sys = JSON.parse(readFileSync(join(ROOT, "system.json"), "utf8"));
  const declared = [
    ...(sys.esmodules ?? []),
    ...(sys.styles ?? []),
    ...(sys.languages ?? []).map(l => l.path)
  ];
  ok(declared.length >= 3, `C6a system.json declares files (${declared.length} >= 3)`);
  eq(declared.filter(p => !existsSync(join(ROOT, p))), [], "C6b every file system.json declares exists");
  ok(/^\d+\.\d+\.\d+$/.test(sys.version), `C6c version is semver (${sys.version})`);
  ok(sys.id === "smt-rpg", "C6d manifest id matches the install directory name");
  // Installs track published releases, never the moving tip of main: the manifest is the
  // latest release's system.json and the download is this version's release asset.
  eq(sys.manifest, "https://github.com/haksanlulz/smt-rpg/releases/latest/download/system.json",
    "C6e manifest points at the latest release's system.json");
  eq(sys.download, `https://github.com/haksanlulz/smt-rpg/releases/download/v${sys.version}/smt-rpg.zip`,
    "C6f download is this version's release archive");
  const release = existsSync(join(ROOT, ".github/workflows/release.yml"))
    ? readFileSync(join(ROOT, ".github/workflows/release.yml"), "utf8") : "";
  ok(/tags:\s*\[?\s*["']?v\*/.test(release), "C6g a release workflow runs on version tags");
  ok(/system\.json/.test(release) && /smt-rpg\.zip/.test(release), "C6h the release workflow publishes system.json and smt-rpg.zip");
}

// --- C7: every data-action in a template has a handler --------------------
// AppV2 silently ignores an unhandled data-action: the button renders and does
// nothing. Handlers come from three places, all scanned.
{
  const used = new Set();
  for (const [, src] of HBS_SRC) {
    for (const m of src.matchAll(/data-action=["']([^"']+)["']/g)) used.add(m[1]);
  }
  const handled = new Set();
  for (const [, src] of SRC) {
    // AppV2 `actions: { name: handler }` maps
    for (const block of src.matchAll(/actions:\s*\{([\s\S]*?)\n\s*\}/g)) {
      for (const m of block[1].matchAll(/^\s*["']?([A-Za-z0-9_-]+)["']?\s*:/gm)) handled.add(m[1]);
    }
    // chat-card bindings: querySelector("[data-action='x']") / dataset.action === "x"
    for (const m of src.matchAll(/data-action=['"]([^'"\]]+)['"]/g)) handled.add(m[1]);
    for (const m of src.matchAll(/dataset\.action\s*(?:===?|=)\s*["']([^"']+)["']/g)) handled.add(m[1]);
    for (const m of src.matchAll(/dataset\.action\s*=\s*["']([^"']+)["']/g)) handled.add(m[1]);
  }
  ok(used.size >= 20, `C7a data-action attributes found (${used.size} >= 20)`);
  ok(handled.size >= 20, `C7b action handlers found (${handled.size} >= 20)`);
  eq([...used].filter(a => !handled.has(a)).sort(), [], "C7c every data-action in a template has a handler");
}

// --- C8: chat flag protocol has a writer for every reader ------------------
// The whole multi-phase combat pipeline is flag-driven. A getFlag with no
// matching setFlag is a button that can never fire.
{
  const reads = new Set();
  const writes = new Set();
  // The flag scope/key are often held in file-local consts
  // (`setFlag(FLAG_SCOPE, PAID_KEY, true)`), so resolve simple string consts first
  // — a literal-only scan reports those writers as absent.
  const resolveConsts = (src) => {
    const consts = new Map();
    for (const m of src.matchAll(/\bconst\s+([A-Za-z_$][\w$]*)\s*=\s*["']([^"']+)["']\s*;/g)) consts.set(m[1], m[2]);
    return (token) => consts.get(token.trim()) ?? token.trim().replace(/^["']|["']$/g, "");
  };
  const ARG = `(["'][^"']+["']|[A-Za-z_$][\\w$]*)`;
  for (const [, src] of SRC) {
    const lookup = resolveConsts(src);
    for (const m of src.matchAll(new RegExp(`getFlag\\(\\s*${ARG}\\s*,\\s*${ARG}`, "g"))) {
      if (lookup(m[1]) === "smt-rpg") reads.add(lookup(m[2]));
    }
    for (const m of src.matchAll(new RegExp(`setFlag\\(\\s*${ARG}\\s*,\\s*${ARG}`, "g"))) {
      if (lookup(m[1]) === "smt-rpg") writes.add(lookup(m[2]));
    }
    // Computed keys are written as interpolated paths (`flags.${SCOPE}.${KEY}`),
    // so substitute known consts before matching the dotted form.
    const normalized = src.replace(/\$\{\s*([A-Za-z_$][\w$]*)\s*\}/g, (whole, id) => {
      const v = lookup(id);
      return v === id ? whole : v;
    });
    for (const m of normalized.matchAll(/flags\.smt-rpg\.([A-Za-z0-9_]+)/g)) writes.add(m[1]);
    // flags declared inline on document creation: flags: { "smt-rpg": { key: ... } }
    for (const m of src.matchAll(/["']smt-rpg["']\s*:\s*\{\s*([A-Za-z0-9_]+)\s*:/g)) writes.add(m[1]);
    // ...and the same thing with COMPUTED keys: flags: { [SCOPE]: { [KEY]: ... } }.
    // Added 2026-07-28 after this scan reported `aid` as unwritten: it is written that
    // way and only that way. Concentrate uses the identical form and escaped notice
    // purely because it also has an update path with a dotted string. A create-only
    // flag was therefore unrepresentable to this rung.
    for (const m of src.matchAll(/\[\s*([A-Za-z_$][\w$]*)\s*\]\s*:\s*\{\s*\[\s*([A-Za-z_$][\w$]*)\s*\]\s*:/g)) {
      if (lookup(m[1]) === "smt-rpg") writes.add(lookup(m[2]));
    }
    // Creation payloads may preserve existing flags with a spread before adding
    // named keys. Inspect flat scope objects property-by-property; a spread's
    // referenced identifiers are not themselves flag writers.
    for (const scope of src.matchAll(/(?:\[\s*([A-Za-z_$][\w$]*)\s*\]|(["']smt-rpg["']))\s*:\s*\{([^{}]*)\}/g)) {
      if (lookup(scope[1] ?? scope[2]) !== "smt-rpg") continue;
      for (const key of scope[3].matchAll(/(?:^|,)\s*(?:([A-Za-z_$][\w$]*)|["']([A-Za-z0-9_]+)["']|\[\s*([A-Za-z_$][\w$]*)\s*\])\s*:/g)) {
        writes.add(key[1] ?? key[2] ?? lookup(key[3]));
      }
    }
  }
  ok(reads.size >= 3, `C8a flag reads found (${reads.size} >= 3)`);
  eq([...reads].filter(k => !writes.has(k)).sort(), [], "C8b every smt-rpg flag read has a writer somewhere");
}

// --- C15: dynamic-import destructures resolve ------------------------------
// C2 checks STATIC imports. This codebase reaches for `const { a, b } = await
// import("./x.mjs")` everywhere to dodge circular deps, and those were invisible to it.
//
// 2026-07-29: item.mjs destructured multiActionPlan and multiActionTn from combat.mjs,
// which imports them from checks.mjs for its own use and does not re-export. Both came
// back undefined and every non-auto-success skill use threw "multiActionPlan is not a
// function". A total kill on skill use, shipped, and found only by clicking a skill.
{
  const missing = [];
  const pattern = /const\s*\{([^}]+)\}\s*=\s*await import\(\s*["']([^"']+)["']\s*\)/g;
  let destructures = 0;

  for (const [file, src] of SRC) {
    for (const m of src.matchAll(pattern)) {
      const target = resolve(dirname(file), m[2]);
      if (!existsSync(target)) { missing.push(`${rel(file)} imports missing ${m[2]}`); continue; }
      const targetSrc = stripJsComments(readFileSync(target, "utf8"));
      for (const raw of m[1].split(",")) {
        // `a`, `a: b`, and trailing whitespace all appear in this codebase.
        const name = raw.split(":")[0].trim();
        if (!name) continue;
        destructures++;
        const declared = new RegExp(`export\\s+(?:async\\s+)?(?:function|const|let|var|class)\\s+${name}\\b`).test(targetSrc);
        const listed = new RegExp(`export\\s*\\{[^}]*\\b${name}\\b`).test(targetSrc);
        // `const { default: Thing } = await import(...)` destructures the name
        // `default`, which is satisfied by `export default` and never by
        // `export class default`. Without this the scan reports a module that
        // plainly has a default export as missing one — the sixth false positive
        // of the shape recorded below, and the same lesson each time: a scan that
        // cannot see a legitimate idiom manufactures work until someone deletes it.
        const isDefault = name === "default" && /export\s+default\b/.test(targetSrc);
        if (!declared && !listed && !isDefault) {
          missing.push(`${rel(file)}: '${name}' is not exported by ${m[2]}`);
        }
      }
    }
  }
  ok(destructures >= 15, `C15a dynamic-import bindings checked (${destructures} >= 15)`);
  eq(missing.sort(), [], "C15b every dynamic-import destructure resolves to a real export");
}

// --- C14: no class declares the same member twice --------------------------
// 2026-07-29: a second `_preUpdate` was added to SMTActor and silently replaced the
// existing one, deleting the HP/MP source clamp it had been written to provide. A
// duplicate class member is legal JavaScript — the later definition wins — so C1's
// parse check passes, C2 sees one export, and no suite imports the Foundry-coupled
// documents at all. Nothing looked.
//
// Deliberately scoped to method and accessor declarations at class-body indentation,
// which is what this codebase writes. Overloads do not exist in JS, so any repeat of a
// name within one class body is a bug, never an idiom.
{
  const dupes = [];
  for (const [file, src] of SRC) {
    // Split on class declarations so members are attributed to the right class.
    const classes = [...src.matchAll(/\bclass\s+([A-Za-z_$][\w$]*)[^{]*\{/g)];
    for (let i = 0; i < classes.length; i++) {
      const start = classes[i].index + classes[i][0].length;
      const end = i + 1 < classes.length ? classes[i + 1].index : src.length;
      const body = src.slice(start, end);
      const seen = new Map();
      // `  async name(`, `  name(`, `  static name(`, `  get name(`, `  set name(`
      const member = /^\s{2}(?:static\s+)?(?:async\s+)?(?:(get|set)\s+)?(#?[A-Za-z_$][\w$]*)\s*\(/gm;
      for (const m of body.matchAll(member)) {
        // A getter and a setter of the same name are a legitimate pair.
        const key = `${m[1] ?? "method"}:${m[2]}`;
        if (m[2] === "constructor") continue;
        seen.set(key, (seen.get(key) ?? 0) + 1);
      }
      for (const [key, count] of seen) {
        if (count > 1) dupes.push(`${rel(file)} class ${classes[i][1]} declares ${key} ${count}x`);
      }
    }
  }
  ok(SRC.size >= 20, `C14a source files scanned for duplicate members (${SRC.size} >= 20)`);
  eq(dupes.sort(), [], "C14b no class declares the same member twice");
}

// --- C13: every smt- class this system applies has a style rule ------------
// Reported from play 2026-07-28: the Pay Out Rewards button was "cramped and goes off
// screen". `.smt-grant-rewards` had ZERO rules anywhere in the stylesheet — it was
// appended into Foundry's icon-only .combat-controls bar and inherited whatever that
// gave it. No maths assertion can see a class that styles nothing.
//
// **Narrow by design, like C11.** Only the project's own `smt-` namespace is checked:
// every other class on these elements belongs to Foundry or Font Awesome, and demanding
// a local rule for those would cry wolf until someone deleted the rung (§3).
// A class used purely as a JS selector hook counts as justified.
{
  const used = new Set();
  const addFrom = (text) => {
    for (const m of text.matchAll(/class=["']([^"']*)["']/g)) {
      for (const token of m[1].split(/\s+/)) {
        if (token.startsWith("smt-") && !token.includes("{")) used.add(token);
      }
    }
    for (const m of text.matchAll(/classList\.add\(([^)]*)\)/g)) {
      for (const raw of m[1].split(",")) {
        const token = raw.trim().replace(/^["'`]|["'`]$/g, "");
        if (token.startsWith("smt-")) used.add(token);
      }
    }
  };
  for (const [, src] of HBS_SRC) addFrom(src);
  for (const [, src] of SRC) addFrom(src);

  const css = ALL.filter(f => f.endsWith(".css")).map(f => readFileSync(f, "utf8")).join("\n");
  const styled = new Set(
    [...css.matchAll(/\.(smt-[A-Za-z0-9_-]+)/g)].map(m => m[1])
  );
  // A class only ever queried from code is a behavioural hook, not a style.
  const hooks = new Set();
  for (const [, src] of SRC) {
    for (const m of src.matchAll(/querySelector(?:All)?\(\s*["'`]([^"'`]*)["'`]/g)) {
      for (const m2 of m[1].matchAll(/\.(smt-[A-Za-z0-9_-]+)/g)) hooks.add(m2[1]);
    }
  }

  ok(used.size >= 5, `C13a smt- classes applied (${used.size} >= 5)`);
  ok(styled.size >= 5, `C13b smt- style rules found (${styled.size} >= 5)`);
  eq([...used].filter(c => !styled.has(c) && !hooks.has(c)).sort(), [],
    "C13c every smt- class the system applies has a style rule or is a JS hook");

  // WIDENED 2026-07-29. Scoping the above to the `smt-` namespace covered a handful of
  // classes and missed the ones that mattered: the whole negotiation card shipped with
  // no rules at all and rendered nine buttons as bare boxes with invisible text, because
  // `negotiation-buttons` and friends carry no prefix. Most of this system's own classes
  // do not.
  //
  // So: check every class this system's OWN templates apply, minus a framework allowlist.
  // The allowlist is the honest cost — Foundry and Font Awesome classes are styled
  // elsewhere and demanding local rules for them is the false-positive shape that gets a
  // rung deleted (§3). Anything added to it should be a real framework class, not a
  // local one being excused.
  const FRAMEWORK = new Set([
    // Font Awesome
    "fas", "far", "fab", "fa-solid", "fa-regular", "fa-brands", "fa-fw",
    // Foundry core / AppV2
    "window-content", "sheet", "sheet-header", "sheet-body", "sheet-tabs", "tab", "active",
    "form-group", "form-fields", "flexrow", "flexcol", "editor", "editor-content",
    "profile-img", "resource", "rollable", "item", "item-name", "item-controls",
    "item-control", "items-list", "items-header", "notes", "hint", "disabled",
    "combat-control", "combat-control-lg", "combat-controls", "inline-control",
    "full-width", "clickable", "highlight"
  ]);
  // Known unstyled classes as of the widening. These are DEBT, recorded so the rung can
  // assert the list never grows — the ratchet pattern. Most are `data-tab` values that
  // double as class names and legitimately need no rule; the rest are chat-card and sheet
  // sections that genuinely have none. Removing a name from this list is the fix.
  const KNOWN_UNSTYLED = new Set([
    // tab / state names that are not style hooks
    "combat", "skills", "magatama", "gear", "inventory", "effects", "bio", "skill",
    "consumable", "npc", "level-up", "cross", "rankshift",
    // genuinely unstyled sheet + chat-card pieces
    "affinities-section", "attack-target-row", "attack-targets", "auto-success",
    "effect-name", "fusion-clan-source",
    "inherit-count", "item-use", "recruited-by", "reward-foes", "reward-loot",
    "reward-recipients", "roll-boost", "roll-value", "skill-list", "skills-section",
    "target-name", "target-outcome", "targets", "tn"
  ]);

  const templateClasses = new Set();
  for (const [, src] of HBS_SRC) {
    // A class attribute routinely embeds Handlebars: `class="tab {{#if (eq activeTab
    // 'x')}}active{{/if}}"`. Strip the whole {{...}} expression FIRST — filtering the
    // split tokens instead leaves bare identifiers from inside the expression behind
    // (`activeTab` was reported as an unstyled class twice before this was fixed).
    for (const m of src.matchAll(/class=["']([^"']*)["']/g)) {
      const literal = m[1].replace(/\{\{[^}]*\}?\}?/g, " ");
      for (const token of literal.split(/\s+/)) {
        if (!token) continue;
        if (!/^[A-Za-z][A-Za-z0-9_-]*$/.test(token)) continue;
        if (token.startsWith("fa-")) continue;
        if (FRAMEWORK.has(token)) continue;
        templateClasses.add(token);
      }
    }
  }
  const allStyled = new Set([...css.matchAll(/\.([A-Za-z][A-Za-z0-9_-]*)/g)].map(m => m[1]));
  const unstyled = [...templateClasses].filter(c => !allStyled.has(c)).sort();

  ok(templateClasses.size >= 60, `C13d template classes checked (${templateClasses.size} >= 60)`);
  eq(unstyled.filter(c => !KNOWN_UNSTYLED.has(c)), [],
    "C13e no NEW class is applied without a style rule");
  // The ratchet's other half: a name that has since been styled must leave the list, or
  // the list slowly becomes a licence rather than a debt register.
  eq([...KNOWN_UNSTYLED].filter(c => allStyled.has(c)).sort(), [],
    "C13f the known-unstyled list holds nothing that is now styled");
}

// --- C9: GAUNTLET.md §5 specs are linked to a test or dated as manual ------
// A spec with no backing check is a claim, not a constraint (GAUNTLET.md §5).
{
  const gauntletPath = join(ROOT, "GAUNTLET.md");
  if (!existsSync(gauntletPath)) {
    failed++; failures.push("C9 GAUNTLET.md is missing — §5 specs cannot be verified");
  } else {
    const g = readFileSync(gauntletPath, "utf8");
    const specs = [...g.matchAll(/^###\s+SPEC\s+([a-z0-9-]+)\s*$/gim)].map(m => m[1]);
    ok(specs.length >= 3, `C9a GAUNTLET.md declares specs (${specs.length} >= 3)`);

    // Only real suites (`*.test.mjs`, what the aggregate runner executes), and not
    // this one. Both exclusions are self-reference guards found the hard way: this
    // scanner names specs in its own assertion labels, and mutation-probe.mjs holds
    // the tag strings it plants. A tag in a file no runner executes is not a link.
    const SELF = rel(fileURLToPath(import.meta.url));
    const testSrc = ALL
      .filter(f => rel(f).startsWith("test/") && f.endsWith(".test.mjs") && rel(f) !== SELF)
      .map(f => readFileSync(f, "utf8")).join("\n");
    // The tag is a comment marker, not any mention of the word.
    const tagged = new Set([...testSrc.matchAll(/\/\/\s*spec:\s*([a-z0-9-]+)/g)].map(m => m[1]));

    // A spec passes linkage if a test carries its tag, or its block declares a
    // manual check with a date (or a loud NEVER).
    const orphans = [];
    for (const id of specs) {
      if (tagged.has(id)) continue;
      const block = g.split(new RegExp(`^###\\s+SPEC\\s+${id}\\s*$`, "im"))[1]?.split(/^###\s/m)[0] ?? "";
      const manual = /Check:\s*manual/i.test(block) && /last verified:\s*(\d{4}-\d{2}-\d{2}|NEVER)/i.test(block);
      if (!manual) orphans.push(id);
    }
    eq(orphans, [], "C9b every §5 spec is linked to a tagged test or is a dated manual rung");

    const dangling = [...tagged].filter(t => !specs.includes(t)).sort();
    eq(dangling, [], "C9c every spec: tag in a test matches a spec declared in GAUNTLET.md");
  }
}

// --- C11: user-facing strings go through en.json (§1 clause 6, a GATE) -----
// Deliberately NARROW. Broad "looks like English" detection over templates is
// exactly the false-positive-prone shape that got three scans wrong on
// 2026-07-26, and a rung that cries wolf gets deleted. Two high-signal surfaces
// only: notification calls, and template text nodes.
{
  // (a) ui.notifications.* must receive a localized string, never a literal.
  const literalNotify = [];
  for (const [f, src] of SRC) {
    for (const m of src.matchAll(/ui\.notifications\.\w+\(\s*(["'`])/g)) {
      const line = src.slice(0, m.index).split("\n").length;
      literalNotify.push(`${rel(f)}:${line}`);
    }
  }
  eq(literalNotify, [], "C11a every ui.notifications call goes through game.i18n, never a bare string");

  let notifyCount = 0;
  for (const [, src] of SRC) notifyCount += [...src.matchAll(/ui\.notifications\.\w+\(/g)].length;
  ok(notifyCount >= 20, `C11b notification calls found (${notifyCount} >= 20) — a collapsed scan set would pass C11a vacuously`);

  // (b) Template text nodes. Strip tags and handlebars, then anything left with
  // two or more consecutive letters is text a player reads. HTML entities
  // (&mdash; &nbsp; &rarr;) are punctuation, not translatable copy, so they are
  // resolved away rather than reported — they made up 7 of the 8 raw hits.
  const hardcoded = [];
  for (const [f, raw] of HBS_SRC) {
    let s = raw.replace(/<(script|style)[\s\S]*?<\/\1>/g, " ");
    s = s.replace(/<[^>]*>/g, " ");
    s = s.replace(/\{\{[\s\S]*?\}\}/g, " ");
    s = s.replace(/&[a-zA-Z]+;|&#\d+;/g, " ");
    for (const line of s.split("\n")) {
      const t = line.trim();
      if (/[A-Za-z]{2,}/.test(t)) hardcoded.push(`${rel(f)}: ${t.slice(0, 60)}`);
    }
  }
  eq(hardcoded, [], "C11c no hardcoded user-facing text in templates — wrap it in {{localize}} and add the key");

  // (c) Config-map option loops. Every `{{#each … as |label key|}}` select renders
  // i18n KEYS as its labels, so an option body of bare `{{label}}` shows the raw
  // dotted key in the UI — which is exactly how the clan dropdown shipped reading
  // "SMT.Clan.Night" while its nine sibling loops localized correctly. The chat
  // cards' `{{label}}` headings are computed roll labels and never match this shape.
  const rawOptions = [];
  for (const [f, raw] of HBS_SRC) {
    for (const m of raw.matchAll(/<option[^>]*>\{\{label\}\}<\/option>/g)) {
      const line = raw.slice(0, m.index).split("\n").length;
      rawOptions.push(`${rel(f)}:${line}`);
    }
  }
  eq(rawOptions, [], "C11d every config-map option loop localizes its label — bare {{label}} renders the raw key");
}

// --- C15: every input TYPE the templates render is styled -------------------
// Reported from play 2026-08-01: the Magatama "Active" radio was INVISIBLE while
// unchecked. Only `text` and `number` had ever been styled, so all fifteen
// radio/checkbox controls in the system rendered as empty space until something
// happened to be ticked — the equip toggles, isBoss, negotiable, every item-sheet
// flag. C13 could not see it: these controls carry no class at all, so there was
// nothing for a class↔rule check to link.
//
// Narrow like C11 and C13: only the input types the system ACTUALLY renders are
// required, so the set grows with the templates and never demands rules for markup
// that does not exist. A bare `<input>` with no type attribute defaults to text and
// is counted as such.
{
  const rendered = new Set();
  for (const [, raw] of HBS_SRC) {
    for (const m of raw.matchAll(/<input\b([^>]*)>/g)) {
      const type = /type\s*=\s*["']([a-z]+)["']/i.exec(m[1]);
      rendered.add(type ? type[1].toLowerCase() : "text");
    }
  }
  ok(rendered.size >= 3, `C15a input types rendered by templates (${rendered.size} >= 3)`);

  const css = readFileSync(join(ROOT, "styles/smt-rpg.css"), "utf8");
  const unstyled = [...rendered]
    .filter(t => t !== "file" && t !== "hidden")   // never visible to a player
    .filter(t => !new RegExp(`input\\[type\\s*=\\s*["']${t}["']\\]`).test(css))
    .sort();
  eq(unstyled, [],
    "C15b every input type the system renders has a style rule — an unstyled control "
    + "inherits whatever the sheet gives it, which is how a radio ended up invisible");
}

// --- C12: every system.* write path is a declared schema field -------------
// The 2026-07-27 escape wrote `target`, `description` and `behavior` into a
// document and Foundry rejected every one. Nothing in this suite could see it,
// because no rung here constructs a document.
//
// This is a COARSE net by construction: it unions the fields of every data model,
// so it catches "not a field anywhere in the system" (which `target` and
// `description` were) but NOT "a real field on the wrong document type" (which
// `behavior` was — npc-data has it, demons do not). The per-type check is a
// runtime one and lives in test/demon-skills.test.mjs, which exercises the
// builders directly. Two layers, neither pretending to be the other.
{
  const dataDir = join(ROOT, "module/data");
  const declared = new Set();
  for (const f of readdirSync(dataDir).filter(n => n.endsWith(".mjs"))) {
    const src = readFileSync(join(dataDir, f), "utf8");
    for (const m of src.matchAll(/^\s{4,10}([a-zA-Z]+):\s*(new\s+\w+Field|make\w+Schema)/gm)) {
      declared.add(m[1]);
    }
  }
  ok(declared.size >= 40, `C12a schema fields collected from module/data (${declared.size} >= 40)`);

  const paths = new Set();
  for (const [, src] of SRC) {
    for (const m of src.matchAll(/["'`]system\.([a-zA-Z][a-zA-Z0-9_-]*)/g)) {
      // Foundry's socket channel for a system is MANDATED to be "system.<id>" —
      // helpers/socket.mjs carries "system.smt-rpg", which is a wire address, not a
      // schema path. Matched with the hyphen included (no schema field can carry
      // one) and excluded by exact id, so a genuinely wrong field named "smt"
      // would still land here.
      if (m[1] === "smt-rpg") continue;
      paths.add(m[1]);
    }
  }
  ok(paths.size >= 10, `C12b system.* write paths found (${paths.size} >= 10)`);
  eq([...paths].filter(p => !declared.has(p)).sort(), [],
    "C12c every system.* path written by the code is a field some data model declares");
}

// --- C10: licensed rulebook content never becomes committable --------------
// The repo is public. The PDF and any text extracted from it are the same
// licensed content. Values derived from it (stat numbers, table lookups in
// config.mjs) are fine; prose and stat blocks are not. An ignore rule nobody
// asserts is one `git add -f` or one edited .gitignore away from a leak.
{
  const gitignore = existsSync(join(ROOT, ".gitignore"))
    ? readFileSync(join(ROOT, ".gitignore"), "utf8")
    : "";
  const rules = gitignore.split("\n").map(l => l.trim()).filter(l => l && !l.startsWith("#"));

  // Tracked .gitignore, not .git/info/exclude: a fresh clone inherits only the former.
  ok(rules.some(r => /^rulebook-text\/?$/.test(r)),
    "C10a tracked .gitignore excludes rulebook-text/ (a fresh clone inherits this; .git/info/exclude does not)");
  ok(rules.some(r => /^data-local\/?$/.test(r)),
    "C10d tracked .gitignore excludes data-local/ (imported stat blocks are the book's content)");
  ok(rules.some(r => /^\*\.pdf$/.test(r)),
    "C10b tracked .gitignore excludes *.pdf");

  // Ground truth, when a repo is reachable. Skips LOUDLY rather than passing —
  // an assertion that silently no-ops outside a checkout is not a guard.
  let tracked = null;
  try {
    tracked = execFileSync("git", ["ls-files", "--", "rulebook-text", "data-local", "*.pdf"], {
      cwd: ROOT, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"]
    }).trim();
  } catch { /* no git, or not a checkout */ }

  if (tracked === null) {
    console.log("  C10c SKIPPED: no git checkout reachable — tracked-file check did not run");
  } else {
    eq(tracked ? tracked.split("\n") : [], [], "C10c no rulebook PDF or extracted text is tracked by git");
  }

  // C10e — no quoted excerpt in a comment is long enough to be a passage.
  //
  // The README and LICENSE state that no rulebook text is reproduced here beyond
  // short cited excerpts documenting the printed format the importer parses. This
  // holds that claim to a number, because a false statement of non-inclusion is
  // worse than the excerpts it is wrong about.
  //
  // Kept by design: effect strings and affinity prose the parser MATCHES ON.
  // Paraphrasing those would make the comment wrong about its own code, since its
  // job is to show the input. Swept 2026-08-24: expository passages, a printed
  // chart, and printed headings.
  //
  // Bounding the LONGEST excerpt rather than the total is deliberate. The book is
  // gitignored, so no check here can ask "is this from the book"; length is the
  // signal that separates a format reference from a passage, and it needs no
  // ground truth. Ratchet down, never up.
  const LONGEST_ALLOWED = 12;
  const overlong = [];
  for (const f of ALL) {
    if (!f.endsWith(".mjs")) continue;
    for (const line of readFileSync(f, "utf8").split(String.fromCharCode(10))) {
      const s = line.trim();
      if (!s.startsWith("//")) continue;
      for (const m of s.matchAll(/"([^"]{20,})"/g)) {
        const words = m[1].trim().split(/\s+/).length;
        if (words > LONGEST_ALLOWED) overlong.push(`${rel(f)}: ${words}w — ${m[1].slice(0, 50)}`);
      }
    }
  }
  eq(overlong, [],
    `C10e no quoted excerpt in a comment exceeds ${LONGEST_ALLOWED} words (that is a passage, not a format reference)`);
}

console.log(`\nsmt-rpg contract tests: ${passed} passed, ${failed} failed`);
if (failed) {
  console.log("\nFailures:");
  for (const f of failures) console.log("  - " + f);
  process.exit(1);
}
process.exit(0);

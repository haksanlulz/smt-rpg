// UI and UX checks from the 2026-12-12 interface review: what a user sees and can reach.
// `node test/ui-audit-2026-12-12.test.mjs` (exit 0 pass, 1 fail).
import { readFileSync } from "node:fs";

const read = p => readFileSync(new URL(`../${p}`, import.meta.url), "utf8");
const lang = JSON.parse(read("lang/en.json"));
let passed = 0, failed = 0;
const check = (name, ok) => { if (ok) passed++; else { failed++; console.log("  FAIL " + name); } };
const body = (src, signature) => {
  const at = src.indexOf(signature);
  if (at < 0) return "";
  let depth = 0, i = src.indexOf("{", at);
  for (let j = i; j < src.length; j++) { if (src[j] === "{") depth++; else if (src[j] === "}" && --depth === 0) return src.slice(at, j + 1); }
  return "";
};

// --- Importer -----------------------------------------------------------------------
{
  const app = read("module/importer/app.mjs");
  const run = body(app, "static async #onRunImport()");
  check("the importer renders its working state before the work starts",
    /this\.#state = "working";[\s\S]*?await this\.render\(\);[\s\S]*?await this\.#run\(\)/.test(run));
  check("choosing a file is refused while an import runs", /#state === "working"/.test(body(app, "static #onChooseFile()")));
  check("a file picked while an import runs is ignored", /addEventListener\("change", \(\) => \{\s*[\s\S]{0,120}#state === "working"/.test(app));
  const copy = body(app, "static async #onCopyReport()");
  check("a missing or refused clipboard warns instead of failing silently",
    /try \{[\s\S]*navigator\.clipboard\?\.writeText[\s\S]*catch[\s\S]*SMT\.Importer\.CopyFailed/.test(copy) && !!lang["SMT.Importer.CopyFailed"]);
  check("a report cut at 30 problems says how many more there are",
    /errs\.length > 30 \? \[i18n\.format\("SMT\.Importer\.MoreProblems"/.test(app) && /\{count\}/.test(lang["SMT.Importer.MoreProblems"] ?? ""));
}

// --- Actor-sheet tabs ---------------------------------------------------------------
{
  const hbs = read("templates/actor/actor-sheet.hbs");
  const tabs = [...hbs.matchAll(/<button[^>]*data-action="switchTab"[^>]*>/g)].map(m => m[0]);
  const panels = [...hbs.matchAll(/<div class="tab \w+[^>]*data-group="primary">/g)].map(m => m[0]);
  check("the section nav is a tablist", /<nav class="sheet-tabs tabs"[^>]*role="tablist"/.test(hbs));
  check("every section tab is a tab with aria-selected, a roving tabindex and an id",
    tabs.length === 7 && tabs.every(t => /role="tab"/.test(t) && /aria-selected=/.test(t) && /tabindex=/.test(t) && /id="\{\{rootId\}\}-tabbtn-/.test(t) && !/aria-pressed/.test(t)));
  check("every panel is a tabpanel labelled by its tab",
    panels.length === 7 && panels.every(p => /role="tabpanel"/.test(p) && /aria-labelledby="\{\{rootId\}\}-tabbtn-/.test(p)));
  const sheet = read("module/sheets/actor-sheet.mjs");
  check("tab changes keep aria-selected and the roving tabindex in step", /changeTab\(tab, group, options = \{\}\) \{\s*super\.changeTab\(tab, group, options\);\s*this\.#syncTabs\(\);/.test(sheet));
  check("arrow keys, Home and End move between tabs", /ArrowRight: 1/.test(sheet) && /"Home"/.test(sheet) && /"End"/.test(sheet) && /addEventListener\("keydown"/.test(sheet));
  check("observers keep the section tabs when the sheet disables its controls",
    /_toggleDisabled\(disabled\) \{\s*super\._toggleDisabled\(disabled\);[\s\S]{0,200}button\.disabled = false/.test(sheet));
}

console.log(`ui-audit-2026-12-12: ${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);

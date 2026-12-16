// Interface checks: what a user sees, can reach by keyboard, and is told.
// `node test/ui-access-and-feedback.test.mjs` (exit 0 pass, 1 fail).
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
  check("a missing or refused clipboard shows a warning",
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

// --- Focus across redraws, confirmations, long dialogs --------------------------------
{
  const sheet = read("templates/actor/actor-sheet.hbs");
  check("every quantity input has an id, so a redraw keeps focus on it",
    [...sheet.matchAll(/<input[^>]*data-quantity-input[^>]*>/g)].every(m => /\bid="\{\{@root\.rootId\}\}-qty-/.test(m[0])));
  const item = read("module/sheets/item-sheet.mjs"), actor = read("module/sheets/actor-sheet.mjs");
  for (const [name, src, handler] of [["Magatama skill rows (add)", item, "static async #onAddSkillRow()"], ["Magatama skill rows (remove)", item, "static async #onRemoveSkillRow("],
    ["talk condition rows", item, "static async #onEditTalkConditions("], ["subclass skill rows", actor, "static async #changeSubclassSkillRows("]])
    check(`${name} name where focus lands after the redraw`, /focusAfterRender\(this,/.test(body(src, handler)));
  check("item and actor sheets apply the pending focus after rendering",
    /applyPendingFocus\(this\)/.test(body(item, "_onRender(context, options)")) && /applyPendingFocus\(this\)/.test(body(actor, "_onRender(context, options)")));
  for (const [file, id] of [["templates/item/magatama-sheet.hbs", "-add-skillrow"], ["templates/item/skill-sheet.hbs", "-add-talk-"], ["templates/actor/actor-sheet.hbs", "-add-subclass-skill"]])
    check(`${file} add button has an id to fall back to`, read(file).includes(id));
  const base = read("module/sheets/base-actor-sheet.mjs");
  check("deleting an owned item asks first", /item\.deleteDialog\(\)/.test(body(base, "static #onDeleteItem(")) && !/item\.delete\(\)/.test(body(base, "static #onDeleteItem(")));
  const party = read("module/helpers/party-ui.mjs");
  check("discarding a demon card asks first",
    /result\.action === "discard"\)[\s\S]{0,400}DialogV2\.confirm[\s\S]{0,300}if \(sure\) await consumeDemonCards/.test(party) && /\{name\}/.test(lang["SMT.Party.DiscardConfirm"] ?? ""));
  check("the party dialog scrolls", /classes: \["smt-party-dialog", "smt-scroll-dialog"\]/.test(party));
  check("the inheritance dialog scrolls", /SMT\.Transform\.Inheritance"\) \}, classes: \["smt-scroll-dialog"\]/.test(read("module/helpers/transformation-ui.mjs")));
}

// --- Names and descriptions on the actor sheet --------------------------------------
{
  const sheet = read("templates/actor/actor-sheet.hbs");
  const editors = [...sheet.matchAll(/<div class="form-group full-width"([^>]*)>\s*<span class="field-label"([^>]*)>[^<]*<\/span>\s*<div class="smt-editor-frame[^"]*">\s*<prose-mirror/g)];
  check("every biography editor sits in a group named by its visible label",
    editors.length === 6 && editors.every(m => /role="group" aria-labelledby="\{\{rootId\}\}-bio-(\w+)"/.test(m[1]) && m[2].includes(`id="{{rootId}}-bio-${m[1].match(/-bio-(\w+)"/)[1]}"`)));
  const rollButtons = [read("templates/actor/partials/stats.hbs"), read("templates/actor/partials/combat.hbs")]
    .flatMap(t => [...t.matchAll(/<button[^>]*data-action="rollCheck"[^>]*>/g)].map(m => m[0]));
  check("every TN button names the check it rolls", rollButtons.length >= 4 && rollButtons.every(b => /aria-label="\{\{localize 'SMT\.UI\.RollCheckNamed' check=/.test(b)) && /\{check\}/.test(lang["SMT.UI.RollCheckNamed"] ?? ""));
  const stats = read("templates/actor/partials/stats.hbs");
  check("a stat bonus is focusable and carries its breakdown as text",
    /<span class="stat-bonus" \{\{#if entry\.bonus\}\}tabindex="0"/.test(stats) && /<span class="smt-visually-hidden"> \(\{\{entry\.bonusTooltip\}\}\)<\/span>/.test(stats));
  const base = read("module/sheets/base-actor-sheet.mjs");
  check("a tooltip opens when its control takes keyboard focus",
    /addEventListener\("focusin"[\s\S]{0,200}:focus-visible[\s\S]{0,60}game\.tooltip\?\.activate/.test(body(base, "_onRender(context, options)")));
}

// --- Cards and flows report what happened ---------------------------------------------
{
  const main = read("smt-rpg.mjs");
  const counter = body(main, "async function _bindCounterButton(");
  check("a settled counter offer removes its offer controls", /if \(counterData\.resolved\) \{[\s\S]{0,160}\.card-buttons[\s\S]{0,80}\.remove\(\)/.test(counter));
  check("a flee strike that did not happen re-enables its button",
    /const strike = await takeFleeStrike\(message, index\);\s*if \(strike\) return;[\s\S]{0,300}btn\.disabled = /.test(main));
  check("the counter card tells the reader to choose Decline", !/ignore this card/i.test(lang["SMT.Counter.Optional"]) && /Decline/.test(lang["SMT.Counter.Optional"]));
  const seq = read("module/helpers/combat-sequence.mjs");
  const controls = body(seq, "export function registerCombatSequenceControls()");
  check("continuation is disabled, with its reason, while the part has open attacks",
    /advanceAttackSequence" && sequenceHasPending\(message\.id\)\) \{\s*button\.disabled = true;[\s\S]{0,300}SMT\.Combat\.ResolvePending/.test(controls));
  check("a settling child card refreshes its ancestors' controls", /const refreshAncestors = message => \{[\s\S]{0,400}refreshSequenceControls\(ancestors\)[\s\S]{0,200}Hooks\.on\("updateChatMessage", refreshAncestors\)/.test(controls));
  check("a cut in requested parts is said", /if \(parts < asked\) warnActing\(actor, "SMT\.MultiAction\.Reduced"/.test(seq) && !!lang["SMT.MultiAction.Reduced"]);
  const base = read("module/sheets/base-actor-sheet.mjs");
  check("a refused equipment change puts the checkbox back", /const changed = await equipGear\(this\.document, item\);\s*if \(!changed\) target\.checked = !!item\.system\.equipped;/.test(base));
  const mitigation = read("module/helpers/damage-mitigation.mjs");
  check("Fate counts are capped at what each ally holds, and a cut is said",
    /max: Math\.floor\(a\.system\.fatePoints\.value \/ CONFIG\.SMT\.fate\.cost\)/.test(mitigation) && /name="count-\$\{i\}" type="number" value="0" min="0" max="\$\{Number\(r\.max\) \|\| 0\}"/.test(mitigation) && /if \(paid < count\) warnActing\(payer, "SMT\.Combat\.FateClamped"/.test(mitigation));
  const creation = read("module/helpers/character-creation.mjs");
  check("a wrong stat allocation reopens with the values entered", /for \(;;\) \{[\s\S]*?if \(!invalid\(allocation\)\) break;[\s\S]*?entered = allocation;/.test(creation) && /value="\$\{Number\.isFinite\(entered\[stat\]\)/.test(creation));
  check("a receipt for lots of more than one names the lot size and the total",
    /\+ \(lot > 1 \? "Lots" : ""\)/.test(read("module/helpers/item-trade.mjs"))
    && ["SMT.Shop.PurchasedLots", "SMT.Shop.SoldLots"].every(k => /\{lot\}/.test(lang[k] ?? "") && /\{units\}/.test(lang[k] ?? "")));
  check("the stored-Magatsuhi field follows the chosen himorogi", /render: \(_event, dialog\) => \{[\s\S]{0,300}addEventListener\("change"[\s\S]{0,200}stored\.value = chosen\.magatsuhi/.test(read("module/helpers/reason-ui.mjs")));
  const party = read("module/helpers/party-ui.mjs");
  check("unsaved roster ticks survive other party actions", /openPartyDialog\(\{ members: pendingMembers = null \} = \{\}\)/.test(party) && /return openPartyDialog\(\{ members: unsaved \? result\.members : null \}\)/.test(party));
  // A Save that was refused leaves the roster unsaved: its ticks come back too.
  check("a refused Save keeps the roster ticks", /catch \(error\) \{ failed = true;/.test(party) && /result\.action !== "save" \|\| failed/.test(party));
  check("building an encounter with nothing selected says so", /if \(!candidates\.length\) \{ ui\.notifications\.warn\(loc\("SMT\.Encounter\.NoneSelected"\)\)/.test(read("module/helpers/exploration-ui.mjs")));
  const sheet = read("templates/actor/actor-sheet.hbs");
  check("a Magatama that cannot be made active says why",
    /\{\{#unless mag\.isIngested\}\}disabled aria-describedby="\{\{@root\.rootId\}\}-must-ingest-/.test(sheet) && /id="\{\{@root\.rootId\}\}-must-ingest-\{\{mag\._id\}\}">\{\{localize "SMT\.Magatama\.MustIngest"\}\}/.test(sheet));
  const skill = read("templates/item/skill-sheet.hbs");
  check("the targets field lists the forms it accepts", /name="system\.targets"[^>]*list="\{\{rootId\}\}-target-forms" aria-describedby="\{\{rootId\}\}-targets-hint"/.test(skill) && /<datalist id="\{\{rootId\}\}-target-forms">/.test(skill) && !!lang["SMT.TargetsHint"]);
}

// --- Stylesheet ---------------------------------------------------------------------
{
  const css = read("styles/smt-rpg.css");
  const rule = sel => { const at = css.indexOf(sel + " {"); return at < 0 ? "" : css.slice(at, css.indexOf("}", at) + 1); };
  check("a disabled effect row keeps its working controls at full strength", !/opacity/.test(rule(".effect-row.disabled")) && /td:not\(\.item-controls\)/.test(css));
  check("combat resources wrap", /flex-wrap: wrap/.test(rule(".combat-resources")));
  const transitions = [...css.matchAll(/transition:/g)].map(m => css.slice(0, m.index));
  check("every transition sits inside a no-preference motion query",
    transitions.length > 0 && transitions.every(before => before.lastIndexOf("@media (prefers-reduced-motion: no-preference)") > before.lastIndexOf("\n}\n")));
  const forced = css.slice(css.indexOf("@media (forced-colors: active)"));
  check("checked markers keep a system colour in forced-colors mode",
    css.includes("@media (forced-colors: active)") && /radio"\]:checked::after \{ forced-color-adjust: none; background: CanvasText/.test(forced) && /checkbox"\]:checked \{ forced-color-adjust: none; background: Highlight/.test(forced));
  const skills = read("templates/actor/partials/skills.hbs");
  check("the skills table scrolls in its own named, focusable region",
    /<div class="smt-table-scroll" tabindex="0" role="region" aria-label=[^>]*>\s*<table class="items-table skill-table">/.test(skills) && /overflow-x: auto/.test(rule(".smt-table-scroll")));
}

console.log(`ui-access-and-feedback: ${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);

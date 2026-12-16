// Before the Conception optional rules (pp.269-271). Pure helpers first; the
// sheet and chat flows at the bottom are Foundry-coupled.
//
// State lives in flags.smt-rpg.preConception = { humanForm, professions, subjects, outfit }
// and the purse in flags.smt-rpg.yen, so an actor in a world without the rules
// carries nothing new.
//
// Contacts, public identity, carrying weapons, "no items other than Medicine" and
// Closed World (pp.269-271) are table and setting guidance with nothing to resolve.
// School Life's "Expert skill" for a student (p.271) is Favorite Subject, taken once;
// a teacher takes Professional (teacher). Both are the skills built below.

import { ruling } from "./rulings.mjs";

export const FLAG = "preConception";
const SETTINGS = ["preConceptionYen", "preConceptionSkills"];

// A rule is on only when its world setting reads a literal true.
export function ruleOn(key) {
  if (!SETTINGS.includes(key)) return false;
  try { return globalThis.game?.settings?.get?.("smt-rpg", key) === true; } catch { return false; }
}

// p.269 MONEY.
export const startingYen = luck => Math.max(0, Math.floor(Number(luck) || 0)) * CONFIG.SMT.preConception.yenPerLuck;
// p.271 ITEMS: "No items other than Medicine exist." Buying in yen is buying before
// the Conception, so only Medicine is on sale then.
export const preConceptionStock = (item, yen) => !yen || String(item?.name ?? "").trim().toLowerCase() === "medicine";
export const yenPrice = macca => Math.max(0, Math.floor(Number(macca) || 0)) * CONFIG.SMT.preConception.yenPerMacca;

// The purse a purchase is paid from: yen at 1,000 per macca with the rule on.
export function tradeCurrency(actor, mode) {
  if (mode === "buy" && ruleOn("preConceptionYen")) {
    return { yen: true, path: "flags.smt-rpg.yen", balance: Number(actor.getFlag?.("smt-rpg", "yen")) || 0, rate: CONFIG.SMT.preConception.yenPerMacca };
  }
  return { yen: false, path: "system.macca", balance: actor.system.macca, rate: 1 };
}

export function preConceptionState(actor) {
  const raw = actor?.getFlag?.("smt-rpg", FLAG) ?? {};
  const list = value => Array.isArray(value) ? value.filter(v => typeof v === "string" && v.trim()) : [];
  return { humanForm: raw.humanForm === true, professions: list(raw.professions), subjects: list(raw.subjects),
    outfit: typeof raw.outfit === "string" ? raw.outfit : "" };
}

// p.270 "Requires": Professional is Human (or Human Form); Favorite Subject is Human, Fiend.
// A demon in Human Form may take Favorite Subject too, so a School Life demon student can
// take the Expert skill (p.271; RULINGS.md, "School Life's Expert skill"). Fiends and demons all hold
// Human Form under these rules (p.269), and benefit only in it (benefitsActive).
// Favorite Subject prints "Requires: Human or Fiend"; by default a demon in Human Form
// may take it too (the favoriteSubjectDemons table ruling).
export function canTake(kind, type) {
  if (kind === "subject" && type === "demon") return ruling("favoriteSubjectDemons") !== "printed";
  return ["professional", "subject"].includes(kind) && ["human", "fiend", "demon"].includes(type);
}

// Fiends and demons benefit "only ... when in their Human Form" (p.270).
export const benefitsActive = (type, state) => type === "human" || (["fiend", "demon"].includes(type) && state.humanForm);

const key = value => String(value ?? "").trim().toLowerCase();
// "You cannot select the same profession [keyword] twice."
export function addKeyword(list, keyword) {
  const value = String(keyword ?? "").trim();
  if (!value) return { error: "SMT.Optional.PreConception.Empty" };
  if (list.some(entry => key(entry) === key(value))) return { error: "SMT.Optional.PreConception.Duplicate" };
  return { list: [...list, value] };
}

// What a non-combat check may draw on, or null when there is nothing to offer.
export function checkChoices(type, state) {
  if (!benefitsActive(type, state)) return null;
  const professions = canTake("professional", type) ? state.professions : [];
  const subjects = canTake("subject", type) ? state.subjects : [];
  return professions.length || subjects.length ? { professions, subjects } : null;
}

// Favorite Subject: "+20% bonus to checks related to that word" (p.270).
export const subjectModifier = (modifier, subject) => (Number(modifier) || 0) + (subject ? CONFIG.SMT.preConception.subjectBonus : 0);

// One outfit at a time: +5% Evasion TN when it suits a profession or subject the
// actor benefits from, "lost if you equip armor" (p.270).
export function outfitDodgeBonus({ type, state, armorEquipped }) {
  if (armorEquipped || !state.outfit || !benefitsActive(type, state)) return 0;
  const k = key(state.outfit);
  const relevant = (canTake("professional", type) && state.professions.some(p => key(p) === k))
    || (canTake("subject", type) && state.subjects.some(s => key(s) === k));
  return relevant ? CONFIG.SMT.preConception.outfitDodgeBonus : 0;
}

// Read by base-actor's prepareDerivedData.
export function preConceptionDodgeBonus(actor) {
  if (!actor || !ruleOn("preConceptionSkills")) return 0;
  const armorEquipped = [...(actor.items ?? [])].some(item => item.type === "gear" && item.system?.gearType === "armor" && item.system?.equipped);
  return outfitDodgeBonus({ type: actor.type, state: preConceptionState(actor), armorEquipped });
}

// "When using any skill that isn't a passive or talk skill, you must shift into and
// reveal your true form" (p.270).
export function revealsTrueForm(type, state, skillType) {
  return ["fiend", "demon"].includes(type) && state.humanForm
    && skillType !== "passive" && !String(skillType ?? "").startsWith("talk-");
}

// ---- Foundry-coupled flows ----

const localize = k => game.i18n.localize(k);
const esc = value => foundry.utils.escapeHTML(String(value));
const notice = (actor, text) => ChatMessage.create({ speaker: ChatMessage.getSpeaker({ actor }),
  content: `<div class="smt-roll effect-notice"><p>${esc(text)}</p></div>` });
// A form change is announced only once it lands; a refused one warns the acting user.
async function changeForm(actor, humanForm) {
  const { checkedUpdate, WriteRefused } = await import("./write-check.mjs");
  try { await checkedUpdate(actor, { [`flags.smt-rpg.${FLAG}.humanForm`]: humanForm }); return true; }
  catch (error) {
    if (!(error instanceof WriteRefused)) throw error;
    const { warnActing } = await import("./notify.mjs");
    warnActing(actor, "SMT.Write.Refused"); return false;
  }
}

export async function revealTrueForm(actor, item) {
  if (!ruleOn("preConceptionSkills")) return;
  if (!revealsTrueForm(actor.type, preConceptionState(actor), item.system?.skillType)) return;
  if (!await changeForm(actor, false)) return;
  await notice(actor, game.i18n.format("SMT.Optional.PreConception.Revealed", { name: actor.name, skill: item.name }));
}

// p.270: math, linguistics and the like have no clothes, so whether an outfit suits a
// keyword is the GM's call. A player's update may take the outfit off, never put one on.
export function stripPlayerOutfit(changed, isGM) {
  if (isGM || !changed) return changed;
  const flat = `flags.smt-rpg.${FLAG}.outfit`;
  if (typeof changed[flat] === "string" && changed[flat]) delete changed[flat];
  const nested = changed.flags?.["smt-rpg"]?.[FLAG];
  if (nested && typeof nested.outfit === "string" && nested.outfit) delete nested.outfit;
  return changed;
}

export async function toggleHumanForm(actor) {
  if (!ruleOn("preConceptionSkills") || !["fiend", "demon"].includes(actor.type)) return;
  const humanForm = !preConceptionState(actor).humanForm;
  if (!await changeForm(actor, humanForm)) return;
  await notice(actor, game.i18n.format(humanForm ? "SMT.Optional.PreConception.ToHuman" : "SMT.Optional.PreConception.ToTrue", { name: actor.name }));
}

export async function addPreConceptionSkill(actor, kind) {
  if (!ruleOn("preConceptionSkills") || !canTake(kind, actor.type)) return;
  const { guardFormValidity } = await import("./dialog-validity.mjs");
  const label = localize(kind === "professional" ? "SMT.Optional.PreConception.Profession" : "SMT.Optional.PreConception.Keyword");
  const value = await foundry.applications.api.DialogV2.prompt({
    render: guardFormValidity,
    window: { title: localize(kind === "professional" ? "SMT.Optional.PreConception.Professional" : "SMT.Optional.PreConception.FavoriteSubject") },
    content: `<label>${esc(label)}<input type="text" name="keyword" required autofocus></label>`,
    ok: { label: localize("SMT.Creation.Choose"), callback: (_event, button) => button.form.elements.keyword.value }
  }).catch(() => null);
  if (value === null || value === undefined) return;
  const field = kind === "professional" ? "professions" : "subjects";
  const result = addKeyword(preConceptionState(actor)[field], value);
  if (result.error) { ui.notifications.warn(localize(result.error)); return; }
  await actor.update({ [`flags.smt-rpg.${FLAG}.${field}`]: result.list }); // not read back: sheet keyword list; a refusal leaves the list as it was
}

export async function removePreConceptionSkill(actor, kind, index) {
  const field = kind === "professional" ? "professions" : "subjects";
  const state = preConceptionState(actor);
  if (!Number.isInteger(index) || index < 0 || index >= state[field].length) return;
  const removed = state[field][index];
  const updates = { [`flags.smt-rpg.${FLAG}.${field}`]: state[field].filter((_v, i) => i !== index) };
  if (key(removed) === key(state.outfit)) updates[`flags.smt-rpg.${FLAG}.outfit`] = "";
  await actor.update(updates); // not read back: sheet keyword list; a refusal leaves the list as it was
}

// Sheet context: null when the rules are off, so the template shows nothing new.
export function preConceptionContext(actor) {
  const yen = ruleOn("preConceptionYen"), skills = ruleOn("preConceptionSkills");
  if (!yen && !skills) return null;
  const state = preConceptionState(actor);
  const hasForm = ["fiend", "demon"].includes(actor.type);
  const professional = canTake("professional", actor.type), subject = canTake("subject", actor.type);
  const outfits = [...(professional ? state.professions : []), ...(subject ? state.subjects : [])];
  return { yen, skills, yenValue: Number(actor.getFlag?.("smt-rpg", "yen")) || 0,
    hasForm, humanForm: state.humanForm, active: benefitsActive(actor.type, state),
    professional, subject, professions: state.professions, subjects: state.subjects,
    outfit: state.outfit, outfits, outfitLocked: !game.user?.isGM };
}

// The sheet check: Professional's automatic "bare minimum success" or Favorite
// Subject's +20%, plus the usual one-off modifier. Never combat (p.270). Returns
// { modifier, profession } or null when cancelled; undefined when nothing applies.
export async function preConceptionCheck(actor, { label, tn }) {
  if (!ruleOn("preConceptionSkills")) return undefined;
  const choices = checkChoices(actor.type, preConceptionState(actor));
  if (!choices) return undefined;
  const option = (value, text) => `<option value="${esc(value)}">${esc(text)}</option>`;
  const select = (name, title, rows, none) => rows.length
    ? `<label>${esc(localize(title))}<select name="${name}">${option("", localize(none))}${rows.map(row => option(row, row)).join("")}</select></label>` : "";
  const result = await foundry.applications.api.DialogV2.prompt({
    window: { title: localize("SMT.Check.ModifierTitle") },
    content: `<p>${esc(game.i18n.format("SMT.Check.ModifierPrompt", { label, tn }))}</p>`
      + `<label>${esc(localize("SMT.Check.Modifier"))}<input type="number" name="modifier" step="1" value="0" autofocus></label>`
      + select("subject", "SMT.Optional.PreConception.SubjectCheck", choices.subjects, "SMT.Optional.PreConception.None")
      + select("profession", "SMT.Optional.PreConception.ProfessionCheck", choices.professions, "SMT.Optional.PreConception.None"),
    ok: { label: localize("SMT.UI.Check"), callback: (_event, button) => ({
      modifier: button.form.elements.modifier.value,
      subject: button.form.elements.namedItem("subject")?.value ?? "",
      profession: button.form.elements.namedItem("profession")?.value ?? "" }) }
  }).catch(() => null);
  if (!result) return null;
  const raw = String(result.modifier ?? "").trim();
  const typed = raw && Number.isInteger(Number(raw)) ? Number(raw) : 0;
  return { modifier: subjectModifier(typed, result.subject), profession: result.profession };
}

// "You may automatically succeed at it, to the bare minimum acceptable, without
// having to roll a check" (p.270).
export function professionalSuccess(actor, label, profession) {
  return notice(actor, game.i18n.format("SMT.Optional.PreConception.BareMinimum", { name: actor.name, check: label, profession }));
}

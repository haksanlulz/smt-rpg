// Demon fusion engine (p.79-82). Pure rules maths up top (unit-testable, no
// document access); performFusion consumes the ingredient cards on the GM.

import { SMT } from "../config.mjs";
import { buildDemonSystem, buildDemonSkills } from "./compendium.mjs";


// Pure fusion maths

// Target level (p.80): floor((L1+L2)/divisor)+bonus, floored at 1. The book then
// rounds up to the nearest existing demon in the result clan — that's the GM's.
export function computeFusionLevel(levelA, levelB) {
  const a = Number(levelA) || 0;
  const b = Number(levelB) || 0;
  const { levelDivisor, levelBonus } = CONFIG.SMT.fusion;
  return Math.max(1, Math.floor((a + b) / levelDivisor) + levelBonus);
}

// How many skills may be inherited, off the p.80 band table keyed by the combined
// ingredient skill total.
export function inheritedSkillCount(combinedSkillTotal) {
  const total = Number(combinedSkillTotal) || 0;
  if (total <= 0) return 0;
  for (const band of CONFIG.SMT.fusion.inheritBands) {
    if (total >= band.min && total <= band.max) return band.count;
  }
  return 0;
}

// The Element clan a same-clan fusion is born as (p.81), else null (cross-clan
// results come from the Normal Fusion Chart, resolved by the GM). Case-insensitive.
export function elementClanFor(clanA, clanB) {
  const a = String(clanA ?? "").toLowerCase();
  const b = String(clanB ?? "").toLowerCase();
  if (!a || a !== b) return null;
  return CONFIG.SMT.fusion.elementBorn[a] ?? null;
}

// Cross-clan Normal Fusion result (p.82). Returns the result clan key for two different
// clans off CONFIG.SMT.fusion.normalChart, else null. Fail-closed by design: same clan,
// unknown/empty clan, a clan absent from the chart's own clanOrder, or a blank ("-") cell
// all return null and never throw. Commutative (canonicalised to clanOrder) and
// case-insensitive, mirroring elementClanFor. The chart diagonal is same-clan's job
// (elementClanFor), so a===b is null here.
export function crossClanFusion(clanA, clanB, { cursed = false } = {}) {
  const a = String(clanA ?? "").trim().toLowerCase();
  const b = String(clanB ?? "").trim().toLowerCase();
  if (!a || !b || a === b) return null;

  const normalChart = CONFIG.SMT?.fusion?.[cursed ? "cursedChart" : "normalChart"];
  const order = normalChart?.clanOrder;
  const chart = normalChart?.chart;
  if (!Array.isArray(order) || !chart) return null;

  // Both clans must be on the chart's own axis, else there is no defined result.
  const ia = order.indexOf(a);
  const ib = order.indexOf(b);
  if (ia < 0 || ib < 0) return null;

  // Canonicalise to the stored upper triangle (row before col in clanOrder), then mirror.
  const row = ia < ib ? a : b;
  const col = ia < ib ? b : a;
  const result = chart[row]?.[col];
  if (typeof result !== "string" || !result) return null;

  // Guard the stored value itself against a stray key (transcription typo): a result not
  // on the axis is treated as no result rather than silently propagating a bad clan.
  return order.includes(result) ? result : null;
}

// Rank direction ("up"/"down") when an Element demon is fused with a non-Element one
// (p.81): the result is the non-Element clan, one rank higher or lower per the Rank
// Up/Down Table (CONFIG.SMT.fusion.rankShift). Argument order is free — whichever side is
// the Element clan is used. Returns null unless exactly one side is an Element clan and the
// pair is on the table; fail-closed and never throws. Case-insensitive. This returns only the
// direction; rankShiftResult turns it into an actual demon and applies the Cursed reversal.
export function rankShiftFusion(clanA, clanB) {
  const a = String(clanA ?? "").trim().toLowerCase();
  const b = String(clanB ?? "").trim().toLowerCase();
  if (!a || !b) return null;
  const elementClans = CONFIG.SMT?.fusion?.elementClans;
  const rankShift = CONFIG.SMT?.fusion?.rankShift;
  if (!elementClans || !rankShift) return null;
  const aIsElement = a in elementClans;
  const bIsElement = b in elementClans;
  if (aIsElement === bIsElement) return null; // need exactly one Element side
  const element = aIsElement ? a : b;
  const clan = aIsElement ? b : a;
  const dir = rankShift[clan]?.[element];
  return dir === "up" || dir === "down" ? dir : null;
}

// The fusion pool: general demons only. The p.213-235 boss list is not fusable
// (p.123 -- bosses that later join the pool are already among the general demons).
function _fusionPool(clan, roster = CONFIG.SMT?.demons ?? []) {
  const c = String(clan ?? "").trim().toLowerCase();
  if (!c) return [];
  return roster
    .filter(d => !d.boss && d.clan === c)
    .sort((a, b) => a.level - b.level);
}

// Pick the demon a fusion actually produces (p.80): "find the level of the demon in
// the new clan closest to that number and no less than". Exception demons cannot be
// created, so they are stepped over -- a rank higher normally, a rank lower on a Rank
// Down. Fail-closed: unknown/blank clan, a boss-only clan, or a bad level returns null.
export function resultDemonFor(clan, level, { rankDown = false, roster } = {}) {
  const target = Number(level);
  if (!Number.isFinite(target)) return null;

  const pool = _fusionPool(clan, roster);
  if (!pool.length) return null;

  const startIndex = pool.findIndex(d => d.level >= target);
  if (startIndex < 0) return null;
  let i = startIndex;

  // Step past exception demons in the ruled direction, without falling off either end.
  const step = rankDown ? -1 : 1;
  let guard = pool.length;
  while (guard-- > 0 && isExceptionDemon(pool[i].name)) {
    const next = i + step;
    if (next < 0 || next >= pool.length) {
      return null;
    }
    i = next;
  }

  return isExceptionDemon(pool[i].name) ? null : pool[i];
}

// The demon a Rank Up / Rank Down fusion produces (p.81): "take the non-Element
// demon fused and find the demon that is closest to it in level within the same
// clan but higher" -- Rank Down is the same, one lower. `level` is the non-Element
// ingredient's own level, not a computed fusion level. Cursed fusion reverses the
// direction (p.81). Exception demons are stepped over. Fail-closed at both ends of
// the clan: nothing above the ceiling or below the floor returns null rather than
// silently clamping back onto the ingredient's own rank.
export function rankShiftResult(clan, level, direction, { cursed = false, roster } = {}) {
  const target = Number(level);
  if (!Number.isFinite(target)) return null;

  let dir = direction === "up" || direction === "down" ? direction : null;
  if (!dir) return null;
  if (cursed) dir = dir === "up" ? "down" : "up";

  // Element clans are an ingredient side, never a result clan (p.81).
  if (String(clan ?? "").trim().toLowerCase() in (CONFIG.SMT?.fusion?.elementClans ?? {})) return null;

  const pool = _fusionPool(clan, roster).filter(d => !isExceptionDemon(d.name));
  if (!pool.length) return null;

  if (dir === "up") return pool.find(d => d.level > target) ?? null;
  const below = pool.filter(d => d.level < target);
  return below.length ? below[below.length - 1] : null;
}

// Whether a demon name is on the p.80 exception list (cannot be normally fused).
export function isExceptionDemon(name) {
  const n = fusionKey(name);
  if (!n) return false;
  return CONFIG.SMT.fusion.exceptionDemons.some(value => fusionKey(value) === n);
}

export const fusionKey = value => String(value ?? "").normalize("NFKD").replace(/\p{Diacritic}/gu, "").toLowerCase().replace(/[^a-z0-9]/g, "");
export const demonSpecies = demon => demon?.system?.species || demon?.species || demon?.name || "";
export function elementKey(demon) {
  const clan = demon?.system?.clan ?? demon?.clan;
  if (clan in CONFIG.SMT.fusion.elementClans) return clan;
  if (clan !== "element") return null;
  const species = fusionKey(demonSpecies(demon)).replace("eryths", "erthys");
  return species in CONFIG.SMT.fusion.elementClans ? species : null;
}
export function mitamaResultFor(elementA, elementB) {
  return CONFIG.SMT.fusion.mitamaRecipes[[elementA, elementB].sort().join("+")] ?? null;
}
export function specialFusionResult(demons, normalResult = "") {
  const names = demons.map(d => fusionKey(demonSpecies(d))).sort();
  return CONFIG.SMT.fusion.specialRecipes.find(recipe => recipe.ingredients
    ? recipe.ingredients.length === names.length && recipe.ingredients.map(fusionKey).sort().every((n, i) => n === names[i])
    : demons.length === 3 && fusionKey(recipe.normalResult) === fusionKey(normalResult)
      && (demons[2].system?.clan ?? demons[2].clan) === recipe.sacrificeClan) ?? null;
}

// p.85 restrictions are additional to printed inheritance types. Wings are a
// visual property, so the GM confirms the supplied illustration in the dialog.
export function specialInheritanceAllowed(skill, result, { mitama = false, hasWings = false } = {}) {
  // A boss-only skill (p.96) needs a boss result at the printed level, whatever the
  // fusion route, since using it needs the same.
  if (skill.system?.bossOnly) {
    const isBoss = !!(result.isBoss ?? result.system?.isBoss);
    const level = Number(result.level ?? result.system?.level) || 0;
    if (!isBoss || level < (Number(skill.system.bossMinLevel) || 0)) return false;
  }
  if (mitama) return true;
  const key = fusionKey(skill.name);
  const behavior = result.behavior ?? result.system?.behavior ?? {};
  // p.85: a female result without the Granny or Witch behavior.
  if (key === "maidensplea") return /female|woman|girl/i.test(behavior.gender ?? "") && !/granny|witch/i.test(Object.values(behavior).join(" "));
  if (key === "wingbuffet") return hasWings;
  const restriction = skill.system?.userRestriction;
  if (!restriction) return true;
  // Broader behavior restrictions are resolved above; the remaining named
  // species restriction is read from the imported skill, never guessed.
  return fusionKey(restriction.replace(/\s+Only\b/gi, "")) === fusionKey(demonSpecies(result));
}

// p.80 lists the inheritance trait as Bite; the demon profiles and the p.87 example
// print the same trait as Teeth. Both spellings are read as one trait.
const TRAIT_SYNONYMS = { bite: "teeth" };
const traitKey = trait => { const key = String(trait ?? "").trim().toLowerCase(); return TRAIT_SYNONYMS[key] ?? key; };
const traitSet = traits => new Set(String(traits ?? "").toLowerCase().split(/[\s,;/]+/)
  .filter(t => t && t !== "none").map(traitKey));

// Whether a demon with these printed traits may take a skill of this inheritance type
// (p.80). An untyped skill needs no trait.
export function inheritTraitAllows(traits, skillTrait) {
  const key = traitKey(skillTrait);
  return !key || traitSet(traits).has(key);
}

// Pick inherited skills (p.80): at most `count`, total capped at skillCap counting
// initialCount, typed skills gated on a matching resultInheritance, dupes/initials
// dropped. Order-preserving over candidates for deterministic output.
export function selectInheritedSkills(candidates, { count = Infinity, resultInheritance = "", initialCount = 0, initialNames = [] } = {}) {
  const cap = CONFIG.SMT.fusion.skillCap;
  // A demon prints several inherit traits ("Mouth Eye Lunge Weapon"), so this is a
  // set, not one value. Comparing the whole string meant a multi-trait demon
  // matched nothing typed at all — invisible until the traits were actually
  // supplied, which nothing did until the compendium started writing them.
  const traits = traitSet(resultInheritance);
  const taken = new Set(initialNames.map(n => String(n ?? "").toLowerCase()));
  const chosen = [];
  let slotsLeft = Math.max(0, cap - Math.max(0, initialCount));

  for (const skill of candidates ?? []) {
    if (chosen.length >= count || slotsLeft <= 0) break;
    const name = String(skill?.name ?? "").trim();
    if (!name) continue;
    const key = name.toLowerCase();
    if (taken.has(key)) continue;

    // Typed skill needs a matching result trait (p.80). A stat block's "Maiden" or
    // "Wings" type is p.85's special case instead: no demon carries it as a trait, and
    // specialInheritanceAllowed() decides it.
    const skillTrait = traitKey(skill?.inheritanceType);
    const special = CONFIG.SMT.fusion.specialInheritanceTypes.includes(skillTrait);
    if (skillTrait && !special && !traits.has(skillTrait)) continue;

    chosen.push(skill);
    taken.add(key);
    slotsLeft--;
  }
  return chosen;
}

// Orchestration (document access — GM-gated)

// Fusion creates a world Actor, so GM-only.
export function canFuse() {
  return game.user.isGM;
}

// The production path requires party cards and an imported, chart-valid result.
// No averaged-stat or free-name fallback exists.
export async function performFusion(options) {
  const { fusePartyDemons } = await import("./transformations.mjs");
  return fusePartyDemons(options);
}

export async function postFusionCard({ demonA, demonB, actor, clan, clanSource, level, isException, inheritedNames, allowed, combinedTotal }) {
  const clanLabel = SMT.demonClans[clan]
    ? game.i18n.localize(SMT.demonClans[clan])
    : (SMT.fusion.elementClans[clan] ? game.i18n.localize(SMT.fusion.elementClans[clan]) : clan);

  const content = await foundry.applications.handlebars.renderTemplate(
    "systems/smt-rpg/templates/chat/fusion-result.hbs",
    {
      ingredientA: demonA.name,
      ingredientB: demonB.name,
      resultName: actor.name,
      clanLabel,
      crossClan: clanSource === "cross",
      rankShift: clanSource === "rankshift",
      level,
      inheritedNames,
      inheritedCount: inheritedNames.length,
      allowed,
      combinedTotal,
      isException
    }
  );
  await ChatMessage.create({
    speaker: ChatMessage.getSpeaker({ alias: game.i18n.localize("SMT.Fusion.Title") }),
    content
  });
}

// Build the actor payload for a fusion whose result the chart named and the
// compendium knows. Pure: no document access, no CONFIG beyond the skill cap.
//
// Fusion contributes inherited skills, not stats — the result IS the printed demon.
// p.80 bounds the inheritance exactly: "it may not learn more than eight skills in
// total, including its initial skills. Initial skills cannot be removed in favor of
// adding more inherited skills." So the demon's own skills are placed first and
// inheritance takes only the slots that remain.
//
// Returns null when the stat block is unknown. Callers must refuse that fusion.
export function buildFusionResult({ stats, ingredientSkills = [], allowed = 0, resultInheritance = "" }) {
  if (!stats) return null;

  const { system, affinity, behavior, anomalies } = buildDemonSystem(stats);
  const initial = buildDemonSkills(stats);

  const chosen = selectInheritedSkills(
    (ingredientSkills ?? []).map(s => ({
      name: s?.name,
      inheritanceType: s?.system?.inheritanceType ?? "",
      item: s
    })),
    {
      count: allowed,
      // The result demon's own printed traits are what the gate should use; an
      // explicit override still wins so a GM can force an unusual inheritance.
      resultInheritance: resultInheritance || (stats.inheritTraits ?? ""),
      initialCount: initial.length,
      initialNames: initial.map(s => s.name)
    }
  );

  const inherited = chosen.map(c => {
    const src = c.item ?? c;
    // Foundry Items expose toObject(); plain objects are used as-is by the tests.
    const data = typeof src?.toObject === "function" ? src.toObject() : { ...src };
    delete data._id;
    return data;
  });

  return {
    system,
    items: [...initial, ...inherited],
    inheritedNames: inherited.map(i => i.name),
    affinity,
    behavior,
    anomalies
  };
}

export async function openFusionDialog() {
  const { showFusionDialog } = await import("./transformation-ui.mjs");
  return showFusionDialog();
}

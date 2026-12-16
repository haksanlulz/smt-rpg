// Semi-Quick Start (p.35) and Easing Level Restrictions (p.43). Pure helpers first;
// the Semi-Quick Start flow at the bottom is the only Foundry-coupled code.
import { expThresholdForLevel } from "./advancement.mjs";
import { checkedCreate, checkedDelete, checkedUpdate, WriteRefused } from "./write-check.mjs";

const statKeys = () => Object.keys(CONFIG.SMT.stats);
const nameKey = value => String(value ?? "").trim().toLowerCase();

// The level a class reaches with this much EXP (p.23: 1100 EXP is a LV10 fiend,
// LV9 demon, LV11 human). Inverse of the p.48 curve, clamped to 1..maxLevel.
export function levelForExp(exp, multiplier) {
  const value = Number(exp) || 0;
  let level = 1;
  while (level < CONFIG.SMT.advancement.maxLevel && expThresholdForLevel(level + 1, multiplier) <= value) level++;
  return level;
}

// Every stat tied for the highest base value.
export function highestStats(stats) {
  const top = Math.max(...statKeys().map(key => Number(stats?.[key]) || 0));
  return statKeys().filter(key => (Number(stats?.[key]) || 0) === top);
}

// The fixed gains of one Semi-Quick step (+1 all, +3 highest), stopped at the stat
// cap, and how many of those points the cap swallowed.
export function semiQuickFixed(stats, highest) {
  const rule = CONFIG.SMT.quickStart.semiQuick, cap = CONFIG.SMT.creation.maxStat;
  const next = {};
  let lost = 0;
  for (const key of statKeys()) {
    const raw = (Number(stats[key]) || 0) + rule.all + (key === highest ? rule.highest : 0);
    next[key] = Math.min(cap, raw);
    lost += raw - next[key];
  }
  return { stats: next, lost };
}

// How many of the two free points fit under the cap after the fixed gains, and how
// many points in all the cap takes (p.35).
export function semiQuickRoom(stats, highest) {
  const rule = CONFIG.SMT.quickStart.semiQuick, cap = CONFIG.SMT.creation.maxStat;
  const { stats: next, lost } = semiQuickFixed(stats, highest);
  const room = statKeys().reduce((sum, key) => sum + Math.max(0, cap - next[key]), 0);
  const owed = Math.min(rule.free, room);
  return { owed, lost: lost + (rule.free - owed) };
}

// One Semi-Quick step (p.35): +1 to all stats, +3 to the highest, two free points.
// The fixed gains stop at the stat cap and the points lost are reported; the free
// points must fit under it.
export function semiQuickStats(stats, { highest, free = {} } = {}) {
  const rule = CONFIG.SMT.quickStart.semiQuick, cap = CONFIG.SMT.creation.maxStat;
  if (!highestStats(stats).includes(highest)) return { error: "SMT.Optional.QuickStart.NotHighest" };
  const { stats: next, lost: fixedLost } = semiQuickFixed(stats, highest);
  // Free points with no room left under the cap are lost like the fixed ones.
  const room = statKeys().reduce((sum, key) => sum + Math.max(0, cap - next[key]), 0);
  const owed = Math.min(rule.free, room);
  const points = statKeys().map(key => free[key] ?? 0);
  if (points.some(value => !Number.isInteger(value) || value < 0)
      || points.reduce((sum, value) => sum + value, 0) !== owed
      || statKeys().some(key => next[key] + (free[key] ?? 0) > cap)) return { error: "SMT.Creation.InvalidAllocation" };
  for (const key of statKeys()) next[key] += free[key] ?? 0;
  return { stats: next, lost: fixedLost + (rule.free - owed) };
}

// p.43: "Should the recommended level put fiends at level 5 or lower". The fiend
// curve is the ×1 one (base-actor expMultiplier).
export function easingApplies(exp) {
  return levelForExp(exp, 1) <= CONFIG.SMT.quickStart.easingFiendMaxLevel;
}

// The demon stat blocks creation may offer. Off, this is the plain p.34 filter.
// On, the p.43 demons above the recommended level are appended and marked eased, and
// the ones already in range are marked listed: the rule sets the EXP of both.
export function demonCreationSources(rows, { level, exp = 0, multiplier = 1.3, easing = false } = {}) {
  const sources = rows.filter(row => !row.boss && row.level <= level).map(row => ({ row, eased: false }));
  if (!easing) return sources;
  const recommended = Math.max(Number(exp) || 0, expThresholdForLevel(level, multiplier));
  if (!easingApplies(recommended)) return sources;
  const match = (row, listed) => !row.boss && nameKey(row.name) === nameKey(listed.name) && (!row.clan || nameKey(row.clan) === listed.clan);
  for (const listed of CONFIG.SMT.quickStart.easingDemons) {
    if (listed.level <= level) {
      for (const source of sources) if (match(source.row, listed)) source.listed = true;
      continue;
    }
    const row = rows.find(r => match(r, listed));
    if (row) sources.push({ row, eased: true });
  }
  return sources;
}

// Where a chosen demon starts. Under the p.43 rule a listed demon is set to the EXP
// of "just reached the corresponding level and no higher": its own level when above
// the recommended one, else the recommended level.
export function demonCreationTarget(source, { level, multiplier = 1.3, eased = false, listed = false } = {}) {
  if (eased && source.level > level) return { level: source.level, exp: expThresholdForLevel(source.level, multiplier), exact: true };
  return { level, exp: expThresholdForLevel(level, multiplier), exact: !!listed };
}

// Semi-Quick Start (p.35): advance a character ten levels in one step. GM only,
// since it skips the ordinary level-up procedure. Every choice is made before the
// first write, so a cancelled step leaves the character as it was. Steps on one
// character run one at a time, so each reads the character the previous one left.
const quickStartQueues = new Map();
export function semiQuickStart(actor, options = {}) {
  const id = actor?.uuid ?? actor?.id ?? actor;
  const job = (quickStartQueues.get(id) ?? Promise.resolve()).then(() => semiQuickStep(actor, options));
  const settled = job.catch(() => null);
  quickStartQueues.set(id, settled);
  settled.then(() => { if (quickStartQueues.get(id) === settled) quickStartQueues.delete(id); });
  return job;
}

async function semiQuickStep(actor, { learn } = {}) {
  const localize = key => game.i18n.localize(key);
  if (!game.settings.get("smt-rpg", "semiQuickStart") || !game.user.isGM || !["fiend", "demon", "human"].includes(actor?.type)) return null;
  // The step queue lives in one client, so only the active GM runs it.
  const activeGM = game.users?.activeGM;
  if (activeGM && !activeGM.isSelf) { ui.notifications.warn(localize("SMT.Optional.QuickStart.ActiveGMOnly")); return null; }
  const rule = CONFIG.SMT.quickStart.semiQuick;
  const level = actor.system.level + rule.levels;
  if (level > CONFIG.SMT.advancement.maxLevel) { ui.notifications.warn(localize("SMT.Optional.QuickStart.MaxLevel")); return null; }
  // p.35: "Gain 1 extra skill. This may be learned regardless of your class."
  const imported = game.settings.get("smt-rpg", "characterOptions")?.extraSkills ?? [];
  if (!imported.length) { ui.notifications.warn(localize("SMT.Creation.ImportRequired")); return null; }
  const { chooseValue, learnChosenSkill, learnableExtraSkills } = await import("./character-creation.mjs");
  const extras = learnableExtraSkills(actor, imported);
  const { guardFormValidity } = await import("./dialog-validity.mjs");
  const stats = Object.fromEntries(statKeys().map(key => [key, actor.system[key]]));
  // The dialogs can wait; a change made to the character meanwhile is not overwritten.
  const seen = JSON.stringify([actor.system.level, actor.system.exp, stats]);
  const unchanged = () => JSON.stringify([actor.system.level, actor.system.exp,
    Object.fromEntries(statKeys().map(key => [key, actor.system[key]]))]) === seen;
  const tied = highestStats(stats);
  const highest = tied.length === 1 ? tied[0] : await chooseValue("SMT.Optional.QuickStart.Highest",
    tied.map(key => ({ value: key, label: localize(CONFIG.SMT.stats[key]) })));
  if (!highest) return null;
  const esc = foundry.utils.escapeHTML;
  const { owed, lost } = semiQuickRoom(stats, highest);
  const lostLine = lost ? `<p>${esc(game.i18n.format("SMT.Optional.QuickStart.Lost", { points: lost }))}</p>` : "";
  let result = null, entered = {};
  for (;;) {
    const free = await foundry.applications.api.DialogV2.prompt({
      render: guardFormValidity,
      window: { title: localize("SMT.Optional.QuickStart.Title") },
      content: `<p>${esc(game.i18n.format("SMT.Optional.QuickStart.Prompt", { name: actor.name, level, highest: localize(CONFIG.SMT.stats[highest]), points: owed }))}</p>` + lostLine
        + statKeys().map(key => `<label>${esc(localize(CONFIG.SMT.stats[key]))}<input type="number" name="${key}" min="0" max="${owed}" step="1" required value="${Number.isFinite(entered[key]) ? entered[key] : 0}"></label>`).join(""),
      ok: { label: localize("SMT.Creation.Choose"), callback: (_event, button) => Object.fromEntries(statKeys().map(key => [key, Number(button.form.elements[key].value)])) }
    }).catch(() => null);
    if (!free) return null;
    result = semiQuickStats(stats, { highest, free });
    if (result.stats) break;
    ui.notifications.warn(localize(result.error));
    entered = free;
  }
  // Blank skips the skill; closing the prompt cancels the whole step.
  const skill = await chooseValue("SMT.Creation.ExtraSkill", extras.map(value => ({ value, label: value })), { optional: true });
  if (skill === null) return null;
  const updates = { "system.level": level, "system.exp": Math.max(actor.system.exp, expThresholdForLevel(level, actor.system.expMultiplier)) };
  for (const key of statKeys()) updates[`system.${key}`] = result.stats[key];
  if (!unchanged()) { ui.notifications.warn(localize("SMT.Optional.QuickStart.Changed")); return null; }
  const prior = { "system.level": actor.system.level, "system.exp": actor.system.exp };
  for (const key of statKeys()) prior[`system.${key}`] = actor.system[key];
  // A refill that lands in part is undone with the rest; the old values fit the old maximum.
  for (const pool of ["hp", "mp"]) if (actor.system[pool]?.value !== undefined) prior[`system.${pool}.value`] = actor.system[pool].value;
  // On a full sheet the new skill replaces one; the snapshot lets an undo bring it back.
  const priorSkills = [...(actor.items ?? [])].filter(item => item.type === "skill").map(item => item.toObject?.() ?? null).filter(Boolean);
  // The step is one unit to the end: an advancement, chosen skill or refill that does
  // not land puts the levels back, takes any new skill away and returns a replaced one.
  // Each part is tried on its own, so one failed cleanup does not skip the others.
  let created = [];
  const undo = async () => {
    const failures = [];
    const ids = created.map(item => item?.id).filter(Boolean);
    if (ids.length) await checkedDelete(actor, "Item", ids).catch(error => failures.push(error));
    const missing = priorSkills.filter(data => ![...(actor.items ?? [])].some(item => item.id === data._id));
    if (missing.length) await checkedCreate(actor, "Item", missing, { keepId: true }).catch(error => failures.push(error));
    await checkedUpdate(actor, prior).catch(error => failures.push(error));
    for (const error of failures) console.error("smt-rpg | Semi-Quick Start rollback", error);
  };
  try {
    await checkedUpdate(actor, updates);
    if (skill) {
      const learned = await (learn ?? learnChosenSkill)(actor, skill);
      if (Array.isArray(learned)) created = learned;
      if (Array.isArray(learned) && !learned.length) {
        await undo();
        ui.notifications.warn(game.i18n.format("SMT.Optional.QuickStart.SkillNotLearned", { skill }));
        return null;
      }
    }
    // The dead stay dead (p.67): they advance without recovering, as at any level-up.
    if (!actor.system.deathAilment && !(actor.system.hp?.value <= 0))
      await checkedUpdate(actor, { "system.hp.value": actor.system.hp.max, "system.mp.value": actor.system.mp.max });
  } catch (error) {
    await undo();
    if (!(error instanceof WriteRefused)) throw error;
    ui.notifications.warn(localize("SMT.Write.Refused"));
    return null;
  }
  await ChatMessage.create({ speaker: ChatMessage.getSpeaker({ actor }),
    content: `<p>${esc(game.i18n.format("SMT.Optional.QuickStart.Done", { name: actor.name, level }))}</p>` + lostLine });
  return actor;
}

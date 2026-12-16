// Character construction and advancement choices (pp.33-49). Printed class data
// is supplied by the user's import; this module contains rules, not stat blocks.
import { resolveSkillItems } from "./skill-learning.mjs";
import { skillKey } from "./skill-compendium.mjs";
import { formatText, htmlText } from "./text.mjs";
import { checkedCreate, checkedDelete, checkedUpdate, landed, WriteRefused } from "./write-check.mjs";
import { warnActing } from "./notify.mjs";

const localize = key => game.i18n.localize(key);
const escape = value => foundry.utils.escapeHTML(String(value));
const repeatable = name => CONFIG.SMT.creation.repeatableSkills.some(value => skillKey(value) === skillKey(name));

// The extra skills this character can still learn: one already known is left out unless
// it may be taken again (Luck Smiles, Once a Snake). A talk-skill choice is resolved later.
export function learnableExtraSkills(actor, names) {
  const owned = new Set([...(actor?.items ?? [])].filter(item => item.type === "skill").map(item => skillKey(item.name)));
  return (names ?? []).filter(name => /Any \d+ Talk Skill/i.test(name) || repeatable(name) || !owned.has(skillKey(name)));
}

// Why a skill dropped on a sheet is refused, as a lang key, or null to allow it.
// Re-sorting a skill the actor already has is never refused, even on a full sheet;
// a second copy of a known skill is refused like a duplicate level-up pick (p.34).
//
// A printed user restriction ("Aciel Only", p.96) binds a player's drop; the GM may
// still author any skill onto any sheet.
export function skillDropRefusal(actor, item) {
  if (item?.type !== "skill" || item.parent === actor) return null;
  const skills = actor.items.filter(i => i.type === "skill");
  if (!repeatable(item.name) && skills.some(i => skillKey(i.name) === skillKey(item.name))) return "SMT.Warnings.SkillKnown";
  if (!game.user?.isGM && !restrictionAllows(actor, item)) return "SMT.Creation.RestrictedSkill";
  if (skills.length >= CONFIG.SMT.skillCap) return "SMT.Warnings.SkillCap";
  return null;
}

// The species a skill is restricted to, or "" when it has none.
export const skillRestriction = item => String(item?.system?.userRestriction ?? "")
  .replace(/\s+only\b/gi, "").replace(/^fiends$/i, "fiend").trim();
function restrictionAllows(actor, item) {
  const restriction = skillRestriction(item);
  return !restriction || [actor.name, actor.getFlag?.("smt-rpg", "sourceStatblock")?.name, actor.type]
    .some(value => value && skillKey(value) === skillKey(restriction));
}

// Talk skills a free choice may offer this actor. "May only be learned by Mitra" and
// the like (pp.112-113) bind every free pick, including the creation talk skill (p.39).
async function learnableTalkSkills(actor) {
  return (await resolveImportedItems(null, "skill")).filter(item => item.system.skillType?.startsWith("talk-")
    && restrictionAllows(actor, item));
}

export async function chooseValue(title, choices, { optional = false } = {}) {
  if (!choices.length) return null;
  const options = (optional ? [{ value: "", label: localize("SMT.Creation.Skip") }] : [])
    .concat(choices).map(row => `<option value="${escape(row.value)}">${escape(row.label)}</option>`).join("");
  return foundry.applications.api.DialogV2.prompt({
    window: { title: localize(title) },
    content: `<select name="choice" aria-label="${escape(localize(title))}">${options}</select>`,
    ok: { label: localize("SMT.Creation.Choose"), callback: (event, button) => button.form.elements.choice.value }
  }).catch(() => null);
}

export function humanClassSchedule(actor) {
  const subclass = actor.system.subclass;
  const imported = game.settings.get("smt-rpg", "characterOptions")?.subclasses?.[subclass]?.skills;
  if (Array.isArray(imported)) return { imported: true, rows: imported };
  return { imported: false, rows: actor.system.subclassSkills?.[subclass] ?? [] };
}

export function classSkillChoices(actor, level = actor.system.level) {
  let rows = [];
  if (actor.type === "fiend") {
    rows = actor.items.filter(item => item.type === "magatama"
      && (item.system.ingested || item.id === actor.system.activeMagatama))
      .flatMap(item => item.system.skillList.map(row => ({ name: row.skillName, level: row.learnLevel })));
  } else if (actor.type === "human") {
    rows = humanClassSchedule(actor).rows;
  } else if (actor.type === "demon") rows = actor.system.classSkills ?? [];
  const owned = new Set(actor.items.filter(item => item.type === "skill").map(item => skillKey(item.name)));
  const seen = new Set();
  const claimed = actor.getFlag?.("smt-rpg", "classSkillsLearned") ?? [];
  return rows.filter(row => row.name && row.level <= level && !claimed.includes(`${actor.type}:${actor.system.subclass ?? ""}:${row.level}:${skillKey(row.name)}`)
      && (repeatable(row.name) || !owned.has(skillKey(row.name))))
    .filter(row => { const key = skillKey(row.name); if (seen.has(key)) return false; seen.add(key); return true; })
    .sort((a, b) => a.level - b.level || a.name.localeCompare(b.name));
}

// Resolve before removing an old skill: a missing import must not erase anything.
export async function learnChosenSkill(actor, name, { replacement, native = false } = {}) {
  if (!name) return [];
  if (/Any \d+ Talk Skill/i.test(name)) {
    const talks = (await learnableTalkSkills(actor)).filter(item => !actor.items.some(owned => owned.type === "skill" && skillKey(owned.name) === skillKey(item.name)));
    name = await chooseValue("SMT.Creation.TalkSkill", talks.map(item => ({ value: item.name, label: item.name })), { optional: true });
    if (name === null && actor._creationBusy) throw new Error("SMT.Transform.Cancelled");
    if (!name) return [];
  }
  if (!repeatable(name) && actor.items.some(item => item.type === "skill" && skillKey(item.name) === skillKey(name))) return [];
  const { items, unknown } = await resolveSkillItems([name]);
  if (unknown.length) {
    ui.notifications.warn(game.i18n.format("SMT.Magatama.LearnUnknown", { skills: unknown.join(", ") }));
    return [];
  }
  if (!native && !restrictionAllows(actor, items[0])) {
    ui.notifications.warn(game.i18n.format("SMT.Creation.RestrictedSkill", { restriction: skillRestriction(items[0]) })); return [];
  }
  const owned = actor.items.filter(item => item.type === "skill");
  if (owned.length < CONFIG.SMT.skillCap) return checkedCreate(actor, "Item", items);
  const id = replacement === undefined ? await chooseValue("SMT.Creation.ReplaceSkill",
    owned.map(item => ({ value: item.id, label: item.name })), { optional: true }) : replacement;
  if (id === null && actor._creationBusy) throw new Error("SMT.Transform.Cancelled");
  if (!id || !owned.some(item => item.id === id)) return [];
  // The new skill lands before the old one goes, so a failed write never leaves the
  // actor short a skill; a failed removal takes the new one back out. Foundry returns
  // without a write a hook refuses, so each is checked as it landed.
  const created = await checkedCreate(actor, "Item", items);
  try { await checkedDelete(actor, "Item", [id]); }
  catch (error) {
    await checkedDelete(actor, "Item", created.map(item => item.id)).catch(undo => console.error("smt-rpg | skill replacement rollback", undo));
    throw error;
  }
  return created;
}

// A refused write warns and throws, so the level-up stays open to finish on a retry.
export async function learnLevelSkills(actor, options = {}) {
  try { await learnLevelSkillsOnce(actor, options); }
  catch (error) {
    if (error instanceof WriteRefused) warnActing(actor, "SMT.Write.Refused");
    throw error;
  }
}
async function learnLevelSkillsOnce(actor, { classSkill, extraSkill } = {}) {
  const eligible = classSkillChoices(actor);
  let chosen = classSkill;
  if (chosen === undefined && eligible.length) chosen = await chooseValue("SMT.Creation.ClassSkill",
    eligible.map(row => ({ value: row.name, label: row.name })), { optional: true });
  const selected = eligible.find(row => row.name === chosen);
  if (selected && (await learnChosenSkill(actor, chosen, { native: true })).length) {
    const claims = actor.getFlag?.("smt-rpg", "classSkillsLearned") ?? [];
    await checkedUpdate(actor, { "flags.smt-rpg.classSkillsLearned": [...claims, `${actor.type}:${actor.system.subclass ?? ""}:${selected.level}:${skillKey(selected.name)}`] });
  }
  if (actor.system.level % 10 === 0) {
    const options = learnableExtraSkills(actor, game.settings.get("smt-rpg", "characterOptions")?.extraSkills ?? []);
    let extra = extraSkill;
    if (extra === undefined && options.length) extra = await chooseValue("SMT.Creation.ExtraSkill",
      options.map(name => ({ value: name, label: name })), { optional: true });
    if (options.includes(extra)) await learnChosenSkill(actor, extra);
  }
}

export async function resolveImportedItems(names, type) {
  const rows = [];
  for (const pack of [...game.packs.values()].filter(pack => pack.documentName === "Item" && pack.visible !== false)) {
    const index = await pack.getIndex({ fields: ["type", "system.isStarter", "system.skillType"] });
    const wanted = [], seen = new Set(rows.map(item => skillKey(item.name)));
    for (const row of index.values()) {
      if (row.type !== type || (names && !names.some(name => skillKey(name) === skillKey(row.name)))) continue;
      if (seen.has(skillKey(row.name))) continue;
      seen.add(skillKey(row.name)); wanted.push(row._id);
    }
    if (!wanted.length) continue;
    // One request for the pack: fetching each item on its own made a player far from the
    // server wait many seconds with nothing on screen.
    const byId = new Map((await pack.getDocuments({ _id__in: wanted })).map(doc => [doc._id ?? doc.id, doc]));
    for (const id of wanted) {
      const doc = byId.get(id);
      if (!doc) continue;
      const { _id, _stats, folder, ownership, sort, ...payload } = doc.toObject();
      rows.push(payload);
    }
  }
  return rows;
}

export async function initializeCharacter(actor) {
  if (actor._creationBusy) return null;
  actor._creationBusy = true;
  const snapshot = () => actor.toObject?.() ?? structuredClone({ system: actor.system, flags: actor.flags, items: actor.items });
  const before = snapshot();
  // The items go back under their own ids before the system data, so the restored
  // active Magatama names an item the actor holds when that update lands.
  const restore = async () => {
    if (JSON.stringify(snapshot()) === JSON.stringify(before)) return;
    await checkedDelete(actor, "Item", actor.items.map(item => item.id));
    if (before.items?.length) await checkedCreate(actor, "Item", before.items, { keepId: true });
    // not read back: the whole snapshot goes back, and derived values on the live system differ from it, so it cannot be compared key for key
    await actor.update({ system: before.system, flags: before.flags }, { recursive: false });
  };
  // True when the character is back as it was; false, with an error shown, when not.
  const rollback = async () => {
    try { await restore(); return true; }
    catch (undo) {
      console.error("smt-rpg | Character creation rollback", undo);
      ui.notifications.error(localize("SMT.Creation.RollbackFailed"));
      return false;
    }
  };
  try {
    const result = await initializeCharacterChoices(actor);
    if (!result) await rollback();
    return result;
  } catch (error) {
    const restored = await rollback();
    if (error.message !== "SMT.Transform.Cancelled") console.error("smt-rpg | Character creation failed", error);
    if (restored) ui.notifications.warn(localize(error.message === "SMT.Transform.Cancelled" ? error.message : "SMT.Creation.Failed"));
    return null;
  } finally { actor._creationBusy = false; }
}

// Create character is offered on world actors only; a compendium entry is a template.
export function needsInitialization(actor) {
  return !actor.pack && !actor.getFlag("smt-rpg", "characterInitialized");
}

async function initializeCharacterChoices(actor) {
  if (actor.getFlag("smt-rpg", "characterInitialized")) {
    ui.notifications.warn(localize("SMT.Creation.AlreadyInitialized"));
    return null;
  }
  const data = game.settings.get("smt-rpg", "characterOptions");
  if (!data?.extraSkills?.length) {
    ui.notifications.warn(localize("SMT.Creation.ImportRequired"));
    return null;
  }
  let level = Math.clamp(Number(actor.system.level) || 1, 1, CONFIG.SMT.advancement.maxLevel);
  let exactExp = null;
  const updates = { "system.macca": level * CONFIG.SMT.startingMaccaPerLevel };
  let startingSkills = [], gear = [], magatama = null, classRows = [];
  if (actor.type === "human") {
    const subclass = await chooseValue("SMT.Creation.Subclass", Object.entries(data.subclasses)
      .map(([key, row]) => ({ value: key, label: row.name })));
    if (!subclass) return null;
    const choice = data.subclasses[subclass];
    updates["system.subclass"] = subclass;
    for (const stat of Object.keys(CONFIG.SMT.stats)) updates[`system.${stat}`] = choice.stats[stat];
    classRows = choice.skills.filter(row => row.level <= level);
    startingSkills = [...data.humanStarterSkills, ...classRows.map(row => row.name)];
    const allItems = [...await resolveImportedItems(choice.items, "gear"), ...await resolveImportedItems(choice.items, "consumable")];
    gear = allItems;
    if (choice.bullets) {
      const ammo = (await resolveImportedItems(null, "consumable")).find(item => item.system.consumableType === "ammo");
      if (ammo) { ammo.system.quantity = choice.bullets; gear.push(ammo); }
    }
    if (choice.extraContacts) updates["flags.smt-rpg.extraContacts"] = choice.extraContacts;
  } else if (actor.type === "fiend") {
    const choices = (await resolveImportedItems(null, "magatama")).filter(item => item.system.isStarter);
    const name = await chooseValue("SMT.Creation.Magatama", choices.map(item => ({ value: item.name, label: item.name })));
    if (!name) return null;
    magatama = choices.find(item => item.name === name);
    magatama.system.ingested = true;
    for (const stat of Object.keys(CONFIG.SMT.stats)) updates[`system.${stat}`] = CONFIG.SMT.creation.fiendBaseStat;
    classRows = magatama.system.skillList.filter(row => row.learnLevel <= level).map(row => ({ name: row.skillName, level: row.learnLevel }));
    startingSkills = classRows.map(row => row.name);
    const talks = await learnableTalkSkills(actor);
    const talk = await chooseValue("SMT.Creation.TalkSkill", talks.map(item => ({ value: item.name, label: item.name })));
    if (!talk) return null;
    startingSkills.push(talk);
  } else if (actor.type === "demon") {
    const { loadDemonStats, allDemonStats, buildDemonSystem } = await import("./compendium.mjs");
    await loadDemonStats();
    // Easing Level Restrictions (p.43) appends the four printed beginner demons.
    const { demonCreationSources, demonCreationTarget } = await import("./quick-start.mjs");
    const picks = demonCreationSources(allDemonStats(), { level, exp: actor.system.exp, multiplier: actor.system.expMultiplier,
      easing: game.settings.get("smt-rpg", "easingLevelRestrictions") === true });
    const sources = picks.map(pick => pick.row);
    const starters = (data.starterDemons ?? []).filter(row => row.level <= level);
    let options = [...picks.map(({ row, eased }, index) => ({ value: `normal:${index}`,
        label: eased ? game.i18n.format("SMT.Optional.QuickStart.EasedDemon", { name: row.name, level: row.level }) : `${row.name} (${row.level})` })),
      ...starters.map((row, index) => ({ value: `starter:${index}`, label: game.i18n.format("SMT.Creation.StarterDemon", { name: row.name }) }))];
    const existing = actor.getFlag?.("smt-rpg", "sourceStatblock");
    if (existing) options = [{ value: "current", label: game.i18n.format("SMT.Creation.CurrentDemon", { name: existing.name }) }];
    const selected = await chooseValue("SMT.Creation.Demon", options);
    if (!selected) return null;
    const [kind, index] = selected.split(":");
    const source = selected === "current" ? existing : kind === "starter" ? starters[Number(index)] : sources[Number(index)];
    const eased = kind === "normal" && !!picks[Number(index)]?.eased;
    const listed = kind === "normal" && !!picks[Number(index)]?.listed;
    if (!source || (source.level > level && !eased)) return null;
    const target = demonCreationTarget(source, { level, multiplier: actor.system.expMultiplier, eased, listed });
    if (target.exact) {
      level = target.level; exactExp = target.exp;
      updates["system.macca"] = level * CONFIG.SMT.startingMaccaPerLevel;
    }
    const { system } = buildDemonSystem(source);
    for (const [key, value] of Object.entries(system)) updates[`system.${key}`] = value;
    updates["system.level"] = level;
    updates["flags.smt-rpg.sourceStatblock"] = source;
    classRows = system.classSkills.filter(row => row.level <= level);
    startingSkills = classRows.map(row => row.name);
    const { statGrowthFor, cappedGrowthStat } = await import("./advancement.mjs");
    const { ruling } = await import("./rulings.mjs");
    for (let current = source.level; current < level; current++) {
      const available = Object.keys(CONFIG.SMT.stats).filter(stat => updates[`system.${stat}`] < CONFIG.SMT.creation.maxStat);
      if (!available.length) break;
      const roll = await new Roll(CONFIG.SMT.advancement.statGrowth.die).evaluate();
      const rolled = statGrowthFor(roll.total, system.favoredStat).stat;
      const capped = cappedGrowthStat(rolled, available, ruling("cappedGrowth"));
      if (capped.lost) continue;
      const stat = capped.choose ? await chooseValue("SMT.LevelUp.StatChoice", available.map(value => ({ value, label: localize(CONFIG.SMT.stats[value]) }))) : capped.stat;
      if (!stat) return null;
      updates[`system.${stat}`]++;
    }
  } else return null;

  // Fiends and humans distribute one point per level above one, without overwriting
  // equipment or Magatama bonuses. A single allocation dialog handles high levels.
  if (actor.type !== "demon" && level > 1) {
    const stats = Object.keys(CONFIG.SMT.stats);
    const invalid = values => Object.values(values).reduce((sum, value) => sum + value, 0) !== level - 1
      || stats.some(stat => !Number.isInteger(values[stat]) || values[stat] < 0 || values[stat] + updates[`system.${stat}`] > 40);
    let allocation = null, entered = {};
    // A wrong total reopens the dialog with what was entered; only Cancel abandons creation.
    for (;;) {
      allocation = await foundry.applications.api.DialogV2.prompt({
        window: { title: localize("SMT.Creation.StatAllocation") },
        content: `<p>${formatText("SMT.Creation.AllocatePoints", { points: level - 1 })}</p>`
          + stats.map(stat => `<label>${localize(CONFIG.SMT.stats[stat])}<input type="number" name="${stat}" min="0" max="${40 - updates[`system.${stat}`]}" value="${Number.isFinite(entered[stat]) ? entered[stat] : 0}"></label>`).join(""),
        ok: { label: localize("SMT.Creation.Choose"), callback: (event, button) => Object.fromEntries(stats.map(stat => [stat, Number(button.form.elements[stat].value)])) }
      }).catch(() => null);
      if (!allocation) return null;
      if (!invalid(allocation)) break;
      ui.notifications.warn(localize("SMT.Creation.InvalidAllocation"));
      entered = allocation;
    }
    for (const stat of stats) updates[`system.${stat}`] += allocation[stat];
  }
  const { expThresholdForLevel } = await import("./advancement.mjs");
  updates["system.exp"] = exactExp ?? Math.max(actor.system.exp, expThresholdForLevel(level, actor.system.expMultiplier));
  // A refused write throws here, and creation is rolled back. A demon's statblock holds
  // objects the data model fills out, so the build is read back by its plain values.
  // not read back: confirmed on the next line by its plain values
  await actor.update(updates);
  if (!landed(actor, Object.fromEntries(Object.entries(updates).filter(([, value]) => value === null || typeof value !== "object"))))
    throw new WriteRefused(actor.uuid ?? actor.id ?? "");
  if (magatama) {
    const [created] = await checkedCreate(actor, "Item", [magatama]);
    await checkedUpdate(actor, { "system.activeMagatama": created.id });
  }
  if (gear.length) {
    const created = await checkedCreate(actor, "Item", gear);
    const { equipGear } = await import("./gear.mjs");
    for (const item of created.filter(item => item.type === "gear")) await equipGear(actor, item, true, { creation: true });
  }
  for (const name of startingSkills) await learnChosenSkill(actor, name, { native: true });
  await checkedUpdate(actor, { "flags.smt-rpg.classSkillsLearned": classRows.map(row => `${actor.type}:${actor.system.subclass ?? ""}:${row.level}:${skillKey(row.name)}`) });
  for (let i = 0; i <= Math.floor(level / 10); i++) {
    const name = await chooseValue("SMT.Creation.ExtraSkill", learnableExtraSkills(actor, data.extraSkills).map(value => ({ value, label: value })), { optional: true });
    if (name === null) return null;
    if (name) await learnChosenSkill(actor, name);
  }
  // Before the Conception: "yen equal to 20,000 times their Luck stat" (p.269), the
  // finished total with Magatama and gear (p.57).
  const { ruleOn, startingYen } = await import("./pre-conception.mjs");
  const yen = ruleOn("preConceptionYen") ? { "flags.smt-rpg.yen": startingYen(actor.system.luckTotal ?? actor.system.luck) } : {};
  await checkedUpdate(actor, { "system.hp.value": actor.system.hp.max, "system.mp.value": actor.system.mp.max,
    "system.fatePoints.value": actor.system.fatePoints.max, "flags.smt-rpg.characterInitialized": true, ...yen });
  return actor;
}

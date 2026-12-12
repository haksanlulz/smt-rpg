// Character construction and advancement choices (pp.33-49). Printed class data
// is supplied by the user's import; this module contains rules, not stat blocks.
import { resolveSkillItems } from "./skill-learning.mjs";
import { skillKey } from "./skill-compendium.mjs";
import { formatText, htmlText } from "./text.mjs";

const localize = key => game.i18n.localize(key);
const escape = value => foundry.utils.escapeHTML(String(value));
const repeatable = name => CONFIG.SMT.creation.repeatableSkills.some(value => skillKey(value) === skillKey(name));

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
    const talks = (await resolveImportedItems(null, "skill")).filter(item => item.system.skillType?.startsWith("talk-")
      && !actor.items.some(owned => owned.type === "skill" && skillKey(owned.name) === skillKey(item.name)));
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
  if (owned.length < CONFIG.SMT.skillCap) return actor.createEmbeddedDocuments("Item", items);
  const id = replacement === undefined ? await chooseValue("SMT.Creation.ReplaceSkill",
    owned.map(item => ({ value: item.id, label: item.name })), { optional: true }) : replacement;
  if (id === null && actor._creationBusy) throw new Error("SMT.Transform.Cancelled");
  if (!id || !owned.some(item => item.id === id)) return [];
  // The new skill lands before the old one goes, so a failed write never leaves the
  // actor short a skill; a failed removal takes the new one back out.
  const created = await actor.createEmbeddedDocuments("Item", items);
  try { await actor.deleteEmbeddedDocuments("Item", [id]); }
  catch (error) {
    await actor.deleteEmbeddedDocuments("Item", created.map(item => item.id)).catch(() => {});
    throw error;
  }
  return created;
}

export async function learnLevelSkills(actor, { classSkill, extraSkill } = {}) {
  const eligible = classSkillChoices(actor);
  let chosen = classSkill;
  if (chosen === undefined && eligible.length) chosen = await chooseValue("SMT.Creation.ClassSkill",
    eligible.map(row => ({ value: row.name, label: row.name })), { optional: true });
  const selected = eligible.find(row => row.name === chosen);
  if (selected && (await learnChosenSkill(actor, chosen, { native: true })).length) {
    const claims = actor.getFlag?.("smt-rpg", "classSkillsLearned") ?? [];
    await actor.update({ "flags.smt-rpg.classSkillsLearned": [...claims, `${actor.type}:${actor.system.subclass ?? ""}:${selected.level}:${skillKey(selected.name)}`] });
  }
  if (actor.system.level % 10 === 0) {
    const options = game.settings.get("smt-rpg", "characterOptions")?.extraSkills ?? [];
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
    for (const row of index.values()) {
      if (row.type !== type || (names && !names.some(name => skillKey(name) === skillKey(row.name)))) continue;
      if (rows.some(item => skillKey(item.name) === skillKey(row.name))) continue;
      const source = (await pack.getDocument(row._id)).toObject();
      const { _id, _stats, folder, ownership, sort, ...payload } = source;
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
  const restore = async () => {
    if (JSON.stringify(snapshot()) === JSON.stringify(before)) return;
    await actor.deleteEmbeddedDocuments("Item", actor.items.map(item => item.id));
    await actor.update({ system: before.system, flags: before.flags }, { recursive: false });
    if (before.items?.length) await actor.createEmbeddedDocuments("Item", before.items);
  };
  try {
    const result = await initializeCharacterChoices(actor);
    if (!result) await restore();
    return result;
  } catch (error) {
    await restore();
    if (error.message !== "SMT.Transform.Cancelled") console.error("smt-rpg | Character creation failed", error);
    ui.notifications.warn(localize(error.message === "SMT.Transform.Cancelled" ? error.message : "SMT.Creation.Failed"));
    return null;
  } finally { actor._creationBusy = false; }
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
  const level = Math.clamp(Number(actor.system.level) || 1, 1, CONFIG.SMT.advancement.maxLevel);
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
    const talks = (await resolveImportedItems(null, "skill")).filter(item => item.system.skillType?.startsWith("talk-"));
    const talk = await chooseValue("SMT.Creation.TalkSkill", talks.map(item => ({ value: item.name, label: item.name })));
    if (!talk) return null;
    startingSkills.push(talk);
  } else if (actor.type === "demon") {
    const { loadDemonStats, allDemonStats, buildDemonSystem } = await import("./compendium.mjs");
    await loadDemonStats();
    const sources = allDemonStats().filter(row => !row.boss && row.level <= level);
    const starters = (data.starterDemons ?? []).filter(row => row.level <= level);
    let options = [...sources.map((row, index) => ({ value: `normal:${index}`, label: `${row.name} (${row.level})` })),
      ...starters.map((row, index) => ({ value: `starter:${index}`, label: game.i18n.format("SMT.Creation.StarterDemon", { name: row.name }) }))];
    const existing = actor.getFlag?.("smt-rpg", "sourceStatblock");
    if (existing) options = [{ value: "current", label: game.i18n.format("SMT.Creation.CurrentDemon", { name: existing.name }) }];
    const selected = await chooseValue("SMT.Creation.Demon", options);
    if (!selected) return null;
    const [kind, index] = selected.split(":");
    const source = selected === "current" ? existing : kind === "starter" ? starters[Number(index)] : sources[Number(index)];
    if (!source || source.level > level) return null;
    const { system } = buildDemonSystem(source);
    for (const [key, value] of Object.entries(system)) updates[`system.${key}`] = value;
    updates["system.level"] = level;
    updates["flags.smt-rpg.sourceStatblock"] = source;
    classRows = system.classSkills.filter(row => row.level <= level);
    startingSkills = classRows.map(row => row.name);
    const { statGrowthFor } = await import("./advancement.mjs");
    for (let current = source.level; current < level; current++) {
      const available = Object.keys(CONFIG.SMT.stats).filter(stat => updates[`system.${stat}`] < CONFIG.SMT.creation.maxStat);
      if (!available.length) break;
      const roll = await new Roll(CONFIG.SMT.advancement.statGrowth.die).evaluate();
      let stat = statGrowthFor(roll.total, system.favoredStat).stat;
      if (!available.includes(stat)) stat = await chooseValue("SMT.LevelUp.StatChoice", available.map(value => ({ value, label: localize(CONFIG.SMT.stats[value]) })));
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
  updates["system.exp"] = Math.max(actor.system.exp, expThresholdForLevel(level, actor.system.expMultiplier));
  await actor.update(updates);
  if (magatama) {
    const [created] = await actor.createEmbeddedDocuments("Item", [magatama]);
    await actor.update({ "system.activeMagatama": created.id });
  }
  if (gear.length) {
    const created = await actor.createEmbeddedDocuments("Item", gear);
    const { equipGear } = await import("./gear.mjs");
    for (const item of created.filter(item => item.type === "gear")) await equipGear(actor, item, true, { creation: true });
  }
  for (const name of startingSkills) await learnChosenSkill(actor, name, { native: true });
  await actor.update({ "flags.smt-rpg.classSkillsLearned": classRows.map(row => `${actor.type}:${actor.system.subclass ?? ""}:${row.level}:${skillKey(row.name)}`) });
  for (let i = 0; i <= Math.floor(level / 10); i++) {
    const name = await chooseValue("SMT.Creation.ExtraSkill", data.extraSkills.map(value => ({ value, label: value })), { optional: true });
    if (name === null) return null;
    if (name) await learnChosenSkill(actor, name);
  }
  await actor.update({ "system.hp.value": actor.system.hp.max, "system.mp.value": actor.system.mp.max,
    "system.fatePoints.value": actor.system.fatePoints.max, "flags.smt-rpg.characterInitialized": true });
  return actor;
}

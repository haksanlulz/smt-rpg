import { createDemonActor, demonStatsFor, loadDemonStats } from "./compendium.mjs";
import { freeSummonSquares, tacticalGridEnabled } from "./tactical-grid.mjs";
import { checkedCreate, checkedDelete, checkedUpdate, readPath, WriteRefused } from "./write-check.mjs";
import { warnActing } from "./notify.mjs";

// A refused write warns the acting user; other errors propagate. Returns whether it landed.
async function landedOrWarn(actor, write) {
  try { await write(); return true; }
  catch (error) {
    if (!(error instanceof WriteRefused)) throw error;
    warnActing(actor, "SMT.Write.Refused"); return false;
  }
}

export async function bossSkillPlan(actor, name) {
  const key = String(name).trim().toLowerCase();
  if (!(key in CONFIG.SMT.bossSkills)) return null;
  const scene = actor.token?.parent ?? canvas.scene;
  if (!game.user.isGM || !scene) return { blocked: true };
  const tokens = [...scene.tokens].filter(t => t.actor?.system.hp.value > 0 && !t.actor.system.deathAilment);
  const source = actor.token ?? actor.getActiveTokens()[0]?.document;
  if (!source) return { blocked: true };
  const plan = { key, scene, source, actor };
  if (key === "foul union") {
    plan.parts = tokens.filter(t => /^specter(?:\s|$)/i.test(t.actor.name) && t.disposition === source.disposition);
    if (plan.parts.length < 2) plan.blocked = true;
  } else if (key === "aurora" || key === "phase shift") return plan;
  else {
    if (key === "conjuration" && tokens.some(t => t.actor.system.clan === "zoa")) return { blocked: true };
    const copies = tokens.filter(t => t.getFlag("smt-rpg", "summoner") === source.uuid && t.getFlag("smt-rpg", "summonSkill") === key).length;
    const names = CONFIG.SMT.bossSkills[key].summons;
    if (names) {
      await loadDemonStats();
      if (names.some(n => !demonStatsFor(n))) return { blocked: true };
      plan.names = names;
    } else {
      plan.copies = key === "replicate" ? Math.max(0, CONFIG.SMT.bossSkills[key].maxCopies - copies) : CONFIG.SMT.bossSkills[key].copies ?? await chooseSummonCount(actor, key);
      if (!plan.copies) return { blocked: true };
    }
    if (tacticalGridEnabled(scene)) {
      const count = plan.names?.length ?? plan.copies;
      plan.positions = freeSummonSquares(scene, source, count);
      if (plan.positions.length < count) plan.blocked = true;
    }
  }
  return plan;
}

// The summon count the stat block prints for this caster, or 1 when it prints none.
export function printedSummonCount(actor, key) {
  const name = String(actor?.flags?.["smt-rpg"]?.sourceStatblock?.name ?? actor?.getFlag?.("smt-rpg", "sourceStatblock")?.name ?? actor?.name ?? "")
    .trim().toLowerCase();
  return Number(CONFIG.SMT.bossSkills[key]?.printedCopies?.[name]) || 1;
}

// Gather prints no count; the GM sets one,
// starting from the printed figure. Without a dialog the printed figure stands.
export async function chooseSummonCount(actor, key) {
  const fallback = printedSummonCount(actor, key);
  const dialog = foundry.applications.api?.DialogV2;
  if (!dialog) return fallback;
  const chosen = await dialog.prompt({
    window: { title: game.i18n.localize("SMT.Combat.SummonCount") },
    content: `<input type="number" name="count" min="0" step="1" value="${fallback}" aria-label="${foundry.utils.escapeHTML(game.i18n.localize("SMT.Combat.SummonCount"))}">`,
    ok: { label: game.i18n.localize("SMT.Talk.Choose"), callback: (_event, button) => Number(button.form.elements.count.value) }
  }).catch(() => 0);
  return Math.max(0, Math.floor(Number(chosen) || 0));
}

export async function executeBossSkill(plan) {
  const { key, actor, scene, source } = plan;
  if (plan.blocked) return false;
  if (key === "phase shift") {
    const { advanceKagutsuchi } = await import("./kagutsuchi.mjs");
    await advanceKagutsuchi(1, { reason: "skill" }); return true;
  }
  if (key === "aurora") {
    const current = actor.effects.find(e => e.getFlag("smt-rpg", "combatModifier")?.aurora !== undefined);
    const old = current?.getFlag("smt-rpg", "combatModifier");
    const index = old ? (old.aurora + 1) % CONFIG.SMT.auroraElements.length : 0;
    const payload = { name: game.i18n.localize("SMT.Combat.Aurora"),
      flags: { "smt-rpg": { combatModifier: { aurora: index }, combatTemporary: true } } };
    return landedOrWarn(actor, () => current ? checkedUpdate(current, payload) : checkedCreate(actor, "ActiveEffect", [payload]));
  }
  if (key === "foul union") {
    const hp = plan.parts.reduce((n,t) => n + t.actor.system.hp.value, 0);
    const mp = plan.parts.reduce((n,t) => n + t.actor.system.mp.value, 0);
    // The boss's side of the union lands whole before any member leaves: a refused part
    // puts back what landed, and nobody is removed.
    const before = Object.fromEntries(["hpMaxOverride", "mpMaxOverride"].map(field =>
      [`system.${field}`, actor._source?.system?.[field] ?? actor.system[field] ?? null]));
    before["system.hp.value"] = actor.system.hp.value; before["system.mp.value"] = actor.system.mp.value;
    const united = await landedOrWarn(actor, async () => {
      try {
        // Prepare the expanded maxima before the document's HP/MP write guard runs.
        await checkedUpdate(actor, { "system.hpMaxOverride": hp, "system.mpMaxOverride": mp });
        await checkedUpdate(actor, { "system.hp.value": hp, "system.mp.value": mp });
        await checkedCreate(actor, "ActiveEffect", [{ name: game.i18n.localize("SMT.Combat.FoulUnion"),
          flags: { "smt-rpg": { combatTemporary: true, combatModifier: { allTN: plan.parts.length * CONFIG.SMT.bossSkills[key].bonusPerMember, power: plan.parts.length * CONFIG.SMT.bossSkills[key].bonusPerMember } } } }]);
      } catch (error) {
        const back = Object.fromEntries(Object.entries(before).filter(([path, value]) => (readPath(actor, path) ?? null) !== value));
        if (Object.keys(back).length) await checkedUpdate(actor, back).catch(undo => console.error("smt-rpg | Foul Union rollback", undo));
        throw error;
      }
    });
    if (!united) return false;
    const removed = plan.parts.filter(t => t.id !== source.id);
    const combatants = game.combat?.combatants.filter(c => removed.some(t => t.id === c.tokenId)).map(c => c.id) ?? [];
    return landedOrWarn(actor, async () => {
      if (combatants.length) await checkedDelete(game.combat, "Combatant", combatants);
      if (removed.length) await checkedDelete(scene, "Token", removed.map(t => t.id));
    });
  }
  const summoned = [], createdActors = [];
  const count = plan.names?.length ?? plan.copies;
  const positions = tacticalGridEnabled(scene) ? freeSummonSquares(scene, source, count) : null;
  if (positions && positions.length < count) return false;
  try {
  for (const name of plan.names ?? Array(plan.copies).fill(null)) {
    let created;
    if (name) created = await createDemonActor(name, { notify: false });
    else {
      const copy = actor.toObject(); delete copy._id; delete copy.pack; delete copy.folder;
      copy.system.hp.value = actor.system.hp.max; copy.system.mp.value = actor.system.mp.max;
      copy.system.deathAilment = false; copy.system.ailment = "none"; copy.system.useLedger = {}; copy.system.actionLedger = {};
      created = await Actor.create(copy);
    }
    if (!created) throw new Error("Summon source disappeared");
    createdActors.push(created);
    const size = scene.grid.size, offset = summoned.length + 1;
    const summonFlags = {};
    foundry.utils.setProperty(summonFlags, "flags.smt-rpg.summoner", source.uuid);
    foundry.utils.setProperty(summonFlags, "flags.smt-rpg.summonSkill", key);
    const token = await created.getTokenDocument({ actorLink: false,
      ...(positions?.[summoned.length] ?? { x: Math.min(source.x + size * offset, scene.width - size), y: source.y }),
      disposition: source.disposition,
      ...summonFlags });
    const [placed] = await checkedCreate(scene, "Token", [token.toObject()]);
    summoned.push(placed);
  }
  if (game.combat?.started) {
    const combatants = await checkedCreate(game.combat, "Combatant", summoned.map(t => ({ actorId: t.actorId, tokenId: t.id, sceneId: scene.id })));
    if (combatants.length) await game.combat.rollInitiative(combatants.map(c => c.id));
  }
  return true;
  } catch (error) {
    // not read back: rollback of a summon already reported failed; a refused one leaves the copy for the GM to remove
    if (summoned.length) await scene.deleteEmbeddedDocuments("Token", summoned.map(t => t.id));
    for (const created of createdActors) await created.delete(); // not read back: rollback of a summon already reported failed
    ui.notifications.warn(game.i18n.localize("SMT.Combat.SummonFailed"));
    if (CONFIG.SMT.debug) console.error("smt-rpg | Summon rolled back", error);
    return false;
  }
}

// Temporary rule effects are explicit derived modifiers, not changes to a derived
// field which prepareDerivedData would immediately overwrite.
export function applyCombatModifiers(system, effects = []) {
  for (const effect of effects) {
    if (effect.disabled) continue;
    const data = effect.getFlag?.("smt-rpg", "combatModifier");
    if (!data) continue;
    if (data.weakPhys) system.affinities.phys = "weak";
    if (Number.isInteger(data.aurora)) {
      // p.105: "Repel Magic except <element>, Weak <element>" -- the four Magic elements only.
      for (const k of CONFIG.SMT.auroraElements) system.affinities[k] = "repel";
      system.affinities.light = "null";
      system.affinities.dark = "null";
      system.affinities[CONFIG.SMT.auroraElements[data.aurora % CONFIG.SMT.auroraElements.length]] = "weak";
    }
    const bonus = Math.max(0, Number(data.allTN) || 0);
    for (const k of ["strengthTN", "magicTN", "vitalityTN", "agilityTN", "luckTN", "saveTN", "dodgeTN", "negotiationTN"]) system[k] += bonus;
    system.basePhysicalPower += Math.max(0, Number(data.power) || 0);
    system.baseMagicalPower += Math.max(0, Number(data.power) || 0);
  }
}

export function bossSkillAllowed(actor, skill) {
  const profile = actor.system.bossProfile;
  if (!profile?.startsWith("noah-")) return true;
  const element = skill.system.element;
  if (!CONFIG.SMT.auroraElements.includes(element)) return true;
  const weakness = CONFIG.SMT.auroraElements.find(e => actor.system.affinities[e] === "weak") ?? "ice";
  const firstAttacks = { ice: "fire", fire: "ice", force: "elec", elec: "force" };
  return element === (profile === "noah-first" ? firstAttacks[weakness] : weakness);
}

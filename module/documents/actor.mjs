import { calculateDamage, applyDamageToHp, fractionalEnd, drainAmounts } from "../helpers/damage.mjs";
import { displayTn, evaluatePercentile, situationalTn } from "../helpers/checks.mjs";
import { expThresholdForLevel, statGrowthFor } from "../helpers/advancement.mjs";
import { incomingDamageMultiplier } from "../helpers/ailments.mjs";
import { blocksMagatamaSwitch, magatamaLearnPlan } from "../helpers/magatama.mjs";
import {
  focusMultiplier, focusConsumed, spendUse, clearedByBoundary, ledgerKey
} from "../helpers/uses.mjs";
import { actionState, spendActions, turnKey, sameActor } from "../helpers/actions.mjs";
import { usesFixedPower, explodingPowerDice } from "../helpers/power.mjs";
import { canUseFate } from "../helpers/fate.mjs";
import { withHitReceipt } from "../helpers/hit-receipts.mjs";
import { heldItemsAllowed } from "../helpers/gear.mjs";
import { pcTokenDefaults } from "../helpers/pc-token.mjs";
import { attackInFlight } from "../helpers/attack-state.mjs";
import { formatText, htmlText } from "../helpers/text.mjs";

// Cap on any single HP delta, guarding against NaN/Infinity or corrupted flag values.
const MAX_HP_DELTA = 1_000_000;
const actionLocks = new WeakSet();
const damageQueues = new Map();

// Runs `fn` once every earlier HP write queued on `actor` has settled.
function queueDamage(actor, fn) {
  const key = actor.uuid ?? actor.id;
  const job = (damageQueues.get(key) ?? Promise.resolve()).then(fn);
  const tail = job.catch(() => {});
  damageQueues.set(key, tail);
  return job.finally(() => { if (damageQueues.get(key) === tail) damageQueues.delete(key); });
}

export default class SMTActor extends Actor {

  // p.34: a fiend cannot hold Gear. Strip gear rows from a fiend built with embedded
  // items (importer, duplication, compendium import) rather than refuse the actor.
  async _preCreate(data, options, user) {
    if (await super._preCreate(data, options, user) === false) return false;
    const token = pcTokenDefaults(this.type, data);
    if (Object.keys(token).length) this.updateSource(token);
    const items = this._source.items ?? [];
    const allowed = heldItemsAllowed(this.type, items);
    if (allowed.length === items.length) return;
    this.updateSource({ items: allowed });
    ui.notifications?.warn(game.i18n.localize("SMT.Gear.FiendCannotHold"));
  }

  // Non-finite -> 0; else floor at 0, cap at MAX_HP_DELTA.
  static #clampHpDelta(value) {
    if (!Number.isFinite(value)) return 0;
    return Math.clamp(Math.floor(value), 0, MAX_HP_DELTA);
  }

  // Include derived stat totals for roll formulas (e.g. initiative)
  getRollData() {
    const data = { ...super.getRollData() };
    const sys = this.system;
    data.agilityTotal = sys.agilityTotal ?? sys.agility;
    data.strengthTotal = sys.strengthTotal ?? sys.strength;
    data.magicTotal = sys.magicTotal ?? sys.magic;
    data.vitalityTotal = sys.vitalityTotal ?? sys.vitality;
    data.luckTotal = sys.luckTotal ?? sys.luck;
    return data;
  }

  get skills() {
    return this.items.filter(i => i.type === "skill").sort((a, b) => a.name.localeCompare(b.name));
  }

  get magatamas() {
    return this.items.filter(i => i.type === "magatama");
  }

  get equippedGear() {
    return this.items.filter(i => i.type === "gear" && i.system.equipped);
  }

  get consumables() {
    return this.items.filter(i => i.type === "consumable");
  }

  // THE ONLY _preUpdate on this class. A second definition was added on 2026-07-29 for
  // the Magatama rule below and silently replaced this one — a duplicate class member is
  // legal JS, the later wins, and no rung looked (GAUNTLET.md §6, C14 now does).
  //
  // Two guards live here:
  //
  // 1. Clamp persisted HP/MP into [0, derived max] on every write. The derived
  //    _clampCurrentValues only fixes the displayed value, not the stored _source — so
  //    manual bar edits (typing 9999) and heal-to-full sentinels would otherwise persist
  //    above max. This pins the source value.
  //
  // 2. p.39: a fiend's active Magatama "cannot be switched at all" while in combat.
  //    Enforced on the document rather than in the sheet because the sheet's radio binds
  //    straight to system.activeMagatama and DocumentSheetV2 auto-saves it — there is no
  //    handler to hang it on, and a macro or another client would bypass one anyway. The
  //    offending key is dropped rather than the whole update refused, so an unrelated
  //    edit submitted in the same pass still lands.
  async _preUpdate(changed, options, user) {
    const allowed = await super._preUpdate(changed, options, user);
    if (allowed === false) return false;

    // An NPC, or a demon given the trait by the GM, switching the boss trait in this
    // same update is measured against the maximum it is switching to (p.123), not the
    // one it is leaving. A printed boss statblock does not scale.
    const scalesAsBoss = this.type === "npc"
      || (this.type === "demon" && !this.getFlag?.("smt-rpg", "sourceStatblock")?.boss);
    const bossToggle = scalesAsBoss ? foundry.utils.getProperty(changed, "system.isBoss") : undefined;
    const bossScale = bossToggle === undefined || bossToggle === this.system?.isBoss ? 1
      : bossToggle ? CONFIG.SMT.bossHpMpMultiplier : 1 / CONFIG.SMT.bossHpMpMultiplier;
    // Death and Curse are held in their own flags (p.67), not the common slot; a write
    // of either into the slot lands on its flag instead.
    const slot = foundry.utils.getProperty(changed, "system.ailment");
    if (CONFIG.SMT.specialAilments.includes(slot)) {
      foundry.utils.setProperty(changed, `system.${slot}Ailment`, true);
      const kept = this.system?.ailment;
      foundry.utils.setProperty(changed, "system.ailment", CONFIG.SMT.specialAilments.includes(kept) ? "none" : (kept ?? "none"));
    }

    for (const res of ["hp", "mp"]) {
      const v = foundry.utils.getProperty(changed, `system.${res}.value`);
      const max = Math.floor((this.system?.[res]?.max ?? NaN) * bossScale);
      if (v !== undefined && Number.isFinite(max)) {
        foundry.utils.setProperty(changed, `system.${res}.value`, Math.clamp(Math.floor(Number(v) || 0), 0, max));
      }
    }

    if (this.type === "fiend") {
      const active = foundry.utils.getProperty(changed, "system.activeMagatama");
      if (active && active !== this.system.activeMagatama && !this.items.get(active)?.system.ingested) {
        ui.notifications.warn(game.i18n.localize("SMT.Magatama.MustIngest"));
        if (changed.system) delete changed.system.activeMagatama;
        delete changed["system.activeMagatama"];
      }
      const inCombat = !!game.combat?.started
        && game.combat.combatants.some(c => c.actor?.id === this.id);
      if (blocksMagatamaSwitch({
        current: this.system.activeMagatama,
        incoming: changed.system?.activeMagatama,
        inCombat
      })) {
        ui.notifications.warn(game.i18n.localize("SMT.Warnings.MagatamaInCombat"));
        delete changed.system.activeMagatama;
      }
    }

    return allowed;
  }

  // Set level, reset EXP to that level's floor via the shared curve (p.48). Heals to full.
  async setLevel(level) {
    if (!(game.user.isGM || this.canUserModify(game.user, "update"))) {
      ui.notifications.warn(game.i18n.localize("SMT.Warnings.NoPermission"));
      return null;
    }
    const target = Math.clamp(Math.floor(Number(level) || 0), 1, CONFIG.SMT.advancement.maxLevel);
    const exp = expThresholdForLevel(target, this.system.expMultiplier ?? 1);
    // Apply level/exp first so hp/mp.max re-derive, then heal to the NEW full (p.49). _preUpdate
    // clamps the heal to the freshly-derived max (no giant sentinel left in the source).
    await this.update({ "system.level": target, "system.exp": exp });
    await this.update({ "system.hp.value": this.system.hp.max, "system.mp.value": this.system.mp.max });
    return this;
  }

  // The Focus multiplier for an action, and whether that action consumes it (p.105).
  // Reads the stored flag; the caller applies the number and clears the flag, so a
  // spell that rolls power in between leaves the Focus standing.
  focusFor(isPhysical) {
    const active = !!this.system.focusReady;
    return {
      multiplier: focusMultiplier({ active, isPhysical }),
      consumed: focusConsumed({ active, isPhysical })
    };
  }

  async clearFocus() {
    if (this.system.focusReady) await this.update({ "system.focusReady": false });
  }

  // Spend one use of a limited skill (p.96), or refuse. The ledger counts uses per
  // period per skill name; `copies` is how many of that skill the actor holds, because
  // p.110 says Luck Smiles and Once a Snake grant an extra use per copy learned.
  async spendSkillUse(skill, { dryRun = false } = {}) {
    const limit = skill?.system?.useLimit;
    if (!limit || limit.period === "none") return true;

    const key = ledgerKey(limit.period, skill.name);
    const ledger = foundry.utils.deepClone(this.system.useLedger ?? {});
    const repeatable = ["luck smiles", "once a snake"].includes(String(skill.name).trim().toLowerCase());
    const copies = repeatable ? this.items.filter(i => i.type === "skill" && i.name === skill.name).length : 1;
    const result = spendUse({
      period: limit.period, count: limit.count, copies, spent: ledger[key] ?? 0
    });

    if (!result.allowed) {
      ui.notifications.warn(game.i18n.format("SMT.Warnings.UseLimit", {
        skill: skill.name,
        period: game.i18n.localize(`SMT.UsePeriod.${limit.period}`)
      }));
      return false;
    }
    if (dryRun) return true;
    ledger[key] = result.spent;
    await this.update({ "system.useLedger": ledger });
    if (CONFIG.SMT.debug) console.log("smt-rpg | Use limit", { skill: skill.name, ...result, copies });
    return true;
  }

  // ------------------------------------------------- action budget (p.63, p.96)

  // Which turn this actor's budget is keyed to, or null when it is not this actor's
  // turn in an active combat. Null is the UNTRACKED case, not an error: p.63's action
  // economy exists inside a combat turn and nowhere else, so a skill used out of
  // combat — or on somebody else's turn, which is the GM resolving a reaction — is
  // never refused for lack of an action.
  get #turnKey() {
    const combat = game.combat;
    if (!combat?.started) return null;
    if (!sameActor(combat.combatant?.actor, this)) return null;
    return `${combat.id ?? "combat"}:${turnKey(combat.round, combat.turn)}`;
  }

  // Actions left this turn: `{ total, spent, granted, remaining, tracked }`.
  actionState() {
    const round = game.combat?.started ? `${game.combat.id ?? "combat"}:${game.combat.round}` : null;
    if (round && this.system.actionLedger?.supportRound === round) return { total: 1, spent: 1, granted: 0, remaining: 0, tracked: true };
    return actionState(this.system.actionLedger, {
      key: this.#turnKey,
      isBoss: !!this.system.isBoss
    });
  }

  // Spend one action, optionally banking a press skill's grant (p.96). Refuses and
  // warns when the turn's budget is out. Returns true when the action was taken.
  canAct({ reaction = false } = {}) {
    if (game.combat?.started && this.system.catchFailedRound === `${game.combat.id}:${game.combat.round}`) return false;
    if (this.system.ailment === "charm" && !game.user.isGM) return false;
    if (this.system.deathAilment || this.system.hp.value <= 0) return false;
    if (CONFIG.SMT.cannotActAilments.includes(this.system.ailment)) return false;
    if (this.effects.some(e => e.getFlag?.("smt-rpg", "defenseless"))) return false;
    if (!reaction && game.combat?.started && !sameActor(game.combat.combatant?.actor, this)) return false;
    return true;
  }

  async spendAction(options = {}) {
    if (actionLocks.has(this)) return false;
    actionLocks.add(this);
    try { return await this._spendAction(options); }
    finally { actionLocks.delete(this); }
  }

  async _spendAction({ grants = 0, label = "", skill = null, support = false, reaction = false, dryRun = false, fateCost = 0 } = {}) {
    const { canTakeGridAction } = await import("../helpers/tactical-grid.mjs");
    if (!reaction && !support && !canTakeGridAction(this)) {
      ui.notifications.warn(game.i18n.localize("SMT.Grid.FinishFirst")); return false;
    }
    const combat = game.combat;
    const round = combat?.started ? `${combat.id ?? "combat"}:${combat.round}` : null;
    const held = this.system.actionLedger ?? {};
    if (!reaction && !support && [...(game.messages ?? [])].some(m => {
      const check = m.getFlag?.("smt-rpg", "checkData");
      return attackInFlight(check) && (check.actorTokenUuid === this.id || this.getActiveTokens().some(t => t.document.uuid === check.actorTokenUuid));
    })) {
      ui.notifications.warn(game.i18n.localize("SMT.Combat.ResolvePending")); return false;
    }
    if (!this.canAct({ reaction: reaction || support })
        || (support && combat?.started && (sameActor(combat.combatant?.actor, this) || held.actedRound === round))
        || (!reaction && held.supportRound && held.supportRound === round)) {
      ui.notifications.warn(game.i18n.localize("SMT.Warnings.ActionUnavailable"));
      return false;
    }
    const cost = skill?.system?.cost;
    if (cost && cost.resource !== "none" && cost.value > (this.system[cost.resource]?.value ?? 0)) {
      ui.notifications.warn(game.i18n.format("SMT.Warnings.InsufficientResource", { resource: cost.resource.toUpperCase(), cost: cost.value }));
      return false;
    }
    if (skill && !(await this.spendSkillUse(skill, { dryRun: true }))) return false;
    const result = spendActions(this.system.actionLedger, {
      key: reaction || support ? null : this.#turnKey,
      isBoss: !!this.system.isBoss,
      grants: 0
    });

    if (!result.allowed) {
      ui.notifications.warn(game.i18n.format("SMT.Warnings.NoActionsLeft", {
        name: this.name,
        action: label || game.i18n.localize("SMT.Action.Generic")
      }));
      return false;
    }
    // A remote item request can wait on a GM ruling. Check the current pool
    // under the action lock and pay Fate in the same update as the action.
    if (!Number.isInteger(fateCost) || fateCost < 0) return false;
    if (fateCost > 0 && (!canUseFate(this) || fateCost > (this.system.fatePoints?.value ?? 0))) {
      ui.notifications.warn(game.i18n.format("SMT.Warnings.InsufficientResource", { resource: game.i18n.localize("SMT.Fate"), cost: fateCost }));
      return false;
    }
    if (dryRun) return true;
    const update = {};
    if (fateCost) update["system.fatePoints.value"] = this.system.fatePoints.value - fateCost;
    if (!reaction && round) update["system.actionLedger"] = {
      ...(result.ledger ?? held), actedRound: round, ...(support ? { supportRound: round } : {})
    };
    const resources = {};
    const limit = skill?.system?.useLimit;
    if (limit && limit.period !== "none") {
      const key = ledgerKey(limit.period, skill.name);
      resources["system.useLedger"] = { ...this.system.useLedger, [key]: (this.system.useLedger?.[key] ?? 0) + 1 };
    }
    if (Object.keys(update).length) await this.update(update);
    const { applyPoisonDrain, rollCurseMishap, resolvePanicAction } = await import("../helpers/effects.mjs");
    if (!reaction) await applyPoisonDrain(this);
    await rollCurseMishap(this);
    if (this.system.hp.value <= 0) return false;
    if (this.system.ailment === "panic" && await resolvePanicAction(this)) return false;
    if (cost && cost.resource !== "none" && cost.value > 0) {
      if (this.system[cost.resource].value < cost.value) return false;
      resources[`system.${cost.resource}.value`] = this.system[cost.resource].value - cost.value;
    }
    if (result.ledger && grants > 0) resources["system.actionLedger"] = { ...this.system.actionLedger, granted: result.ledger.granted + grants };
    if (Object.keys(resources).length) await this.update(resources);
    if (CONFIG.SMT.debug) console.log("smt-rpg | Action budget", { actor: this.name, label, grants, ...result });
    return true;
  }

  // Drop the stored budget. Fires on combat end; the turn key already makes a stale
  // ledger harmless mid-fight, so this is housekeeping rather than the reset itself.
  async clearActionBudget() {
    if (foundry.utils.isEmpty(this.system.actionLedger ?? {})) return;
    // ObjectField updates merge; replacing system with recursive:false also
    // discards unrelated actor data. Delete only this ledger's stored keys.
    await this.update(Object.fromEntries(Object.keys(this.system.actionLedger)
      .map(key => [`system.actionLedger.-=${key}`, null])));
  }

  // Clear the ledger entries a boundary retires. "round" and "combat" fire from the
  // combat hooks; "scenario" has no automatic boundary and is the GM's call.
  async clearUseLimits(boundary) {
    const ledger = this.system.useLedger ?? {};
    const drop = clearedByBoundary(ledger, boundary);
    if (!drop.length) return 0;
    await this.update(Object.fromEntries(drop.map(key => [`system.useLedger.-=${key}`, null])));
    return drop.length;
  }

  // A level-up that wrote its level but not yet its skills, recovery or event. The
  // record rides the level write itself, so a retry finishes THAT level instead of
  // checking eligibility for the next one.
  get pendingAdvance() {
    const pending = this.getFlag?.("smt-rpg", "pendingAdvance") ?? this.flags?.["smt-rpg"]?.pendingAdvance;
    return pending && pending.level === this.system.level ? pending : null;
  }

  // Ordinary advancement preserves accumulated EXP. Only transformations use
  // setLevel's explicit EXP reset (p.49).
  async levelUp(options = {}) {
    if (this._levelUpBusy) return null;
    this._levelUpBusy = true;
    const previousLevel = this.system.level;
    let result;
    try { result = await this.#advanceLevel(options); }
    finally { this._levelUpBusy = false; }
    // Evolution may itself perform ordinary catch-up level-ups (p.49). Start
    // that separate transaction after releasing this advancement's lock.
    const { hasPendingLevelEvent } = await import("../helpers/level-events.mjs");
    if (result && this.system.level > previousLevel && options.offerEvolution !== false
        && !hasPendingLevelEvent(this)) await this.#offerEvolution();
    return result;
  }

  async #advanceLevel({ stat, classSkill, extraSkill } = {}) {
    if (!(game.user.isGM || this.canUserModify(game.user, "update"))) {
      ui.notifications.warn(game.i18n.localize("SMT.Warnings.NoPermission"));
      return null;
    }
    const { levelEventsEnabled, levelEventsReady, hasPendingLevelEvent, requestLevelEvent } = await import("../helpers/level-events.mjs");
    const events = levelEventsEnabled(this);
    let pending = this.pendingAdvance;
    if (!pending) {
      if (events && !levelEventsReady(this)) return null;
      if (hasPendingLevelEvent(this)) {
        await requestLevelEvent(this); return this;
      }
      if (!this.system.canLevelUp) {
        ui.notifications.info(game.i18n.localize("SMT.LevelUp.NotReady"));
        return null;
      }
      const growth = await this.#applyStatGrowth({ stat, apply: false });
      if (!growth) return null;
      const level = this.system.level + 1;
      pending = { level, skillsDone: false,
        priorSkills: this.items.filter(item => item.type === "skill").map(item => item.id) };
      const updates = { "system.level": level, "flags.smt-rpg.pendingAdvance": pending };
      if (growth.stat) updates[`system.${growth.stat}`] = Math.min(40, (this._source?.system?.[growth.stat] ?? this.system[growth.stat]) + 1);
      await this.update(updates);
    }
    if (!pending.skillsDone) {
      const { learnLevelSkills } = await import("../helpers/character-creation.mjs");
      await learnLevelSkills(this, { classSkill, extraSkill });
      pending = { ...pending, skillsDone: true };
      await this.update({ "flags.smt-rpg.pendingAdvance": pending });
    }
    // The level's event is opened before the record closes; a retry finds it open
    // for this level and keeps it rather than opening a second one.
    if (events) {
      const prior = this.getFlag("smt-rpg", "levelEventState") ?? {};
      const priorSkills = new Set(pending.priorSkills ?? []);
      if (!(prior.pending && prior.level === this.system.level)) {
        await this.setFlag("smt-rpg", "levelEventState", { id: foundry.utils.randomID(), level: this.system.level,
          pending: true, power: !!prior.power, change: !!prior.change,
          gift: null, rampage: null, replacement: null,
          learnedSkill: this.items.some(item => item.type === "skill" && !priorSkills.has(item.id)) });
      }
    }
    // Recalculate maxima after both growth and newly learned passive skills. The
    // recovery and the end of the record land together.
    await this.update({ "system.hp.value": this.system.hp.max, "system.mp.value": this.system.mp.max,
      "flags.smt-rpg.pendingAdvance": null });
    if (events && !await requestLevelEvent(this)) return this;
    return this;
  }

  async #offerEvolution() {
    if (game.user.isGM && this.type === "demon" && this.system.evolvePath?.demonName) {
      const { loadDemonStats } = await import("../helpers/compendium.mjs");
      await loadDemonStats();
      const { evolutionAvailable } = await import("../helpers/transformations.mjs");
      if (evolutionAvailable(this) || evolutionAvailable(this, { starterException: true })) {
        const { showEvolutionDialog } = await import("../helpers/transformation-ui.mjs");
        await showEvolutionDialog(this);
      }
    }
  }

  // Explicit construction-only backlog helper (p.34). Advancement selects one
  // eligible skill across all ingested Magatama via learnLevelSkills (p.49).
  async learnMagatamaSkills({ notify = true, creation = false } = {}) {
    if (this.type !== "fiend") return [];
    // Backlog acquisition is a construction rule, not a free award on a switch.
    // Ordinary level-up calls learnLevelSkills and chooses at most one (pp.34,49).
    if (!creation) return [];
    const magatama = this.items.get(this.system.activeMagatama);
    if (!magatama) return [];

    const plan = magatamaLearnPlan({
      skillList: magatama.system.skillList,
      level: this.system.level,
      ownedNames: this.items.filter(i => i.type === "skill").map(i => i.name)
    });
    if (!plan.learn.length && !plan.blocked.length) return [];

    const { resolveSkillItems } = await import("../helpers/skill-learning.mjs");
    const { items, unknown } = await resolveSkillItems(plan.learn.map(s => s.skillName));
    const created = items.length
      ? await this.createEmbeddedDocuments("Item", items)
      : [];

    // Everything the plan could not deliver is said out loud. A skill silently missing
    // from a level-up reads exactly like a Magatama that grants nothing at that level.
    const caveats = [];
    if (plan.blocked.length) {
      caveats.push(game.i18n.format("SMT.Magatama.LearnBlocked", {
        cap: plan.cap, skills: plan.blocked.map(s => s.skillName).join(", ")
      }));
    }
    if (unknown.length) {
      caveats.push(game.i18n.format("SMT.Magatama.LearnUnknown", { skills: unknown.join(", ") }));
    }

    if (notify && (created.length || caveats.length)) {
      const learned = created.length
        ? game.i18n.format("SMT.Magatama.Learned",
          { name: magatama.name, skills: created.map(i => i.name).join(", ") })
        : "";
      await ChatMessage.create({
        speaker: ChatMessage.getSpeaker({ actor: this }),
        content: `<div class="smt-chat"><strong>${htmlText(this.name)}</strong>`
          + (learned ? ` — ${learned}` : "")
          + caveats.map(c => `<div class="smt-caveat">${c}</div>`).join("")
          + "</div>"
      });
    }

    if (CONFIG.SMT.debug) console.log("smt-rpg | Magatama skills", {
      actor: this.name, magatama: magatama.name, level: this.system.level,
      learned: created.map(i => i.name), blocked: plan.blocked, unknown
    });

    return created;
  }

  // The level-up stat point (p.34). Demons "apply the point randomly": roll 1d10 on
  // the Demon Stat Growth Table and apply the result. Fiends and humans "may apply
  // this point to any stat they prefer", so nothing is rolled for them.
  //
  // Faces 9 and 0 hand the point back even for a demon, so those post the same
  // prompt rather than being applied silently.
  async #applyStatGrowth({ stat, apply = true } = {}) {
    const isDemon = this.type === "demon";
    let growth = { stat: null, playerChoice: true };
    let roll = null;

    if (isDemon) {
      roll = new Roll(CONFIG.SMT.advancement.statGrowth.die);
      await roll.evaluate();
      const { settleFateRoll } = await import("../helpers/fate.mjs");
      ({ roll } = await settleFateRoll(this, roll, {
        label: game.i18n.localize("SMT.LevelUp.StatGrowth"), formula: CONFIG.SMT.advancement.statGrowth.die
      }));
      growth = statGrowthFor(roll.total, this.system.favoredStat);
    }

    const available = Object.keys(CONFIG.SMT.stats).filter(key => (this._source?.system?.[key] ?? this.system[key]) < 40);
    if (growth.playerChoice || !available.includes(growth.stat)) {
      if (!available.length) return { stat: null, playerChoice: false };
      const { chooseValue } = await import("../helpers/character-creation.mjs");
      const chosen = stat === undefined ? await chooseValue("SMT.LevelUp.StatChoice",
        available.map(key => ({ value: key, label: game.i18n.localize(CONFIG.SMT.stats[key]) }))) : stat;
      if (!available.includes(chosen)) return null;
      growth = { stat: chosen, playerChoice: true };
    }
    if (growth.stat && apply) {
      await this.update({ [`system.${growth.stat}`]: (this._source?.system?.[growth.stat] ?? this.system[growth.stat]) + 1 });
    }

    const statLabel = growth.stat
      ? game.i18n.localize(CONFIG.SMT.stats[growth.stat])
      : "";
    const content = growth.stat
      ? game.i18n.format("SMT.LevelUp.StatRolled", { roll: roll?.total ?? "—", stat: statLabel })
      : game.i18n.localize("SMT.LevelUp.StatChoice");

    await ChatMessage.create({
      speaker: ChatMessage.getSpeaker({ actor: this }),
      content: `<div class="smt-chat"><strong>${htmlText(this.name)}</strong> — ${content}</div>`,
      rolls: roll ? [roll] : []
    });

    if (CONFIG.SMT.debug) console.log("smt-rpg | Stat Growth", {
      actor: this.name, type: this.type, roll: roll?.total ?? null,
      favoredStat: this.system.favoredStat, applied: growth.stat
    });
    return growth;
  }


  // Roll 1d100 vs tn, post the card, return the outcome.
  // `modifier` is a one-off TN modifier (p.57), added before Fate and shown on the card.
  async rollPercentile(tn, label, { hasMight = false, deferEffects = false, resultFlags, checkType, modifier = 0 } = {}) {
    const adjusted = situationalTn(tn, modifier);
    tn = adjusted.modifier ? adjusted.tn : tn;
    let roll = new Roll("1d100");
    await roll.evaluate();
    if (!deferEffects) {
      const { settleFateRoll } = await import("../helpers/fate.mjs");
      ({ roll, tn } = await settleFateRoll(this, roll, { label, tn, hasMight }));
    }
    const result = roll.total;

    // A Curse widens this actor's auto-fail band to 86-99 (p.57, p.67).
    const evaluated = evaluatePercentile(result, tn, { hasMight, cursed: !!this.system.curseAilment });
    const outcome = game.i18n.localize(evaluated.outcomeKey);
    const cssClass = evaluated.cssClass;
    const isCritical = evaluated.isCritical;
    const isSuccess = evaluated.isSuccess;
    // p.58: a fumble on a row the GM owns says so on the card.
    const { fumbleNoteKey } = await import("../helpers/fumble.mjs");
    const noteKey = fumbleNoteKey(checkType, evaluated.isFumble);
    const fumbleNote = noteKey ? game.i18n.localize(noteKey) : null;

    const content = await foundry.applications.handlebars.renderTemplate(
      "systems/smt-rpg/templates/chat/percentile-roll.hbs",
      { label, result, tn: displayTn(tn), outcome, cssClass, fumbleNote, modifierLabel: adjusted.label }
    );

    const msg = await ChatMessage.create({
      speaker: ChatMessage.getSpeaker({ actor: this }),
      content,
      rolls: [roll],
      ...(resultFlags ? { flags: resultFlags(result, evaluated) } : {}),
      sound: CONFIG.sounds.dice
    });

    // p.57: a fumble also inflicts Curse. The rule is stated for
    // checks in general, not just attacks, so it belongs on the shared roll.
    if (evaluated.isFumble && !deferEffects && !this.system.curseAilment) {
      await this.update({ "system.curseAilment": true });
      await ChatMessage.create({
        speaker: ChatMessage.getSpeaker({ actor: this }),
        content: `<div class="smt-roll effect-notice"><p>${formatText("SMT.Curse.Inflicted", { name: this.name })}</p></div>`
      });
    }

    return { result, outcome, cssClass, isCritical, isSuccess, isFumble: evaluated.isFumble, messageId: msg.id };
  }

  // Power roll: 1d10x10 + base + skill power (+ extraDice, e.g. Powerful Strikes +1d10), doubled on crit. Posts a card.
  // `boost` is an elemental Boost passive's multiplier (p.110): it multiplies base
  // power + potency BEFORE the power roll is added, which is what the book specifies
  // and is also why it cannot simply scale the total.
  async rollPower(basePower, skillPower = 0, label = "Power Roll", isCritical = false, extraDice = "", boost = 1, focus = 1) {
    const fixed = usesFixedPower(this);
    const formula = fixed ? String(CONFIG.SMT.fixedPower.dieValue) : extraDice ? `1d10x10 + ${explodingPowerDice(extraDice)}` : "1d10x10";
    let roll = new Roll(formula);
    await roll.evaluate();
    if (!fixed) {
      const { settleFateRoll } = await import("../helpers/fate.mjs");
      ({ roll } = await settleFateRoll(this, roll, { label, formula }));
    }
    const boosted = Math.floor((basePower + skillPower) * (Number.isFinite(boost) && boost > 0 ? boost : 1));
    let total = boosted + roll.total;
    if (isCritical) total *= 2;
    // Focus (p.105) doubles the TOTAL power, so it lands after the dice and after the
    // critical — a Boost multiplies the base before the roll instead, which is why the
    // two are separate arguments rather than one multiplier.
    const focusMult = Number.isFinite(focus) && focus > 0 ? focus : 1;
    const focusApplied = focusMult !== 1;
    if (focusApplied) total = Math.floor(total * focusMult);

    const content = await foundry.applications.handlebars.renderTemplate(
      "systems/smt-rpg/templates/chat/power-roll.hbs",
      {
        label, basePower, skillPower, diceTotal: roll.total, total, isCritical,
        // Only shown when a Boost actually moved the number — otherwise the card
        // would print the same figure twice for every attack in the game.
        boosted, boostApplied: boosted !== basePower + skillPower,
        focusApplied
      }
    );

    await ChatMessage.create({
      speaker: ChatMessage.getSpeaker({ actor: this }),
      content,
      rolls: [roll],
      sound: CONFIG.sounds.dice
    });

    return { total, isCritical };
  }

  // Apply an attack: affinity/resistance -> mutate HP -> post card. Handles null/drain/repel.
  // rawPower may come from a flag, so it's clamped.
  // Damage against one actor resolves one hit at a time: each hit reads the HP the
  // last one left, so two rows resolved together cannot both start from the same HP
  // and have the second write erase the first.
  // A repelled or drained hit also writes the attacker's HP. That write joins the
  // attacker's own queue, after this target's turn is released, so it cannot race a
  // hit landing on the attacker, and two actors repelling each other cannot deadlock.
  async applyDamage(args) {
    const after = [];
    const result = await queueDamage(this, () => this._applyDamageNow(args, after));
    for (const step of after) await step();
    return result;
  }

  async _applyDamageNow({ rawPower, element, isPhysical, isCritical, attacker, skillName, dodgeFumble = false, damageMultiplier = 1, fractional = null, fpImmune = false, drains = null, resistanceOverride = null, receipt = null }, after = null) {
    const later = async fn => { if (after) after.push(fn); else await fn(); };
    const onAttacker = fn => later(() => queueDamage(attacker, fn));
    rawPower = SMTActor.#clampHpDelta(rawPower);

    const printedAffinity = this.system.affinities[element] ?? "normal";
    const affinity = this.system.ailment === "freeze" && element === "phys"
      && ["strong", "null", "drain", "repel"].includes(printedAffinity) ? "normal" : printedAffinity;
    // `resistanceOverride` is Pinhole (p.106), which halves the target's resistance
    // "for this attack". Resolved by the caller and passed as a number so there is
    // exactly one resistance input here, rather than a flag this has to interpret.
    const resistance = Number.isFinite(resistanceOverride)
      ? Math.max(0, resistanceOverride)
      : (isPhysical ? this.system.physicalResistance : this.system.magicalResistance);
    // Repel uses the attacker's matching resistance (p.65).
    const attackerResistance = attacker
      ? (isPhysical ? attacker.system.physicalResistance : attacker.system.magicalResistance)
      : 0;

    // The Magic rating applies to magical attacks and stacks with the element one
    // (p.65). Ailment is passed for completeness but never touches damage.
    const magicAffinity = this.system.categoryAffinities?.magic ?? "normal";
    const ailmentAffinity = this.system.categoryAffinities?.ailment ?? "normal";
    // Stone halves everything but Phys/Force/Almighty; Fly doubles the lot (p.66).
    const incomingMultiplier = incomingDamageMultiplier(this.system.ailment ?? "none", element);

    const result = calculateDamage({
      rawPower, affinity, resistance, isCritical, dodgeFumble, attackerResistance,
      magicAffinity, ailmentAffinity, isPhysicalAttack: isPhysical, incomingMultiplier,
      finalMultiplier: damageMultiplier * (attacker?.system?.ailment === "poison" ? CONFIG.SMT.poison.outgoingMultiplier : 1)
    });

    // Direct HP reduction specifies its final pool, not a power value (p.102).
    // The book does not resolve its interaction with the p.65 damage absolutes.
    if (fractional && (result.isNull || result.isDrain || result.isRepel)) {
      const { adjudicateFractionalAffinity } = await import("../helpers/fractional-affinity.mjs");
      const absolute = result.isRepel ? "repel" : result.isDrain ? "drain" : "null";
      const apply = await adjudicateFractionalAffinity(this, { affinity: absolute, skillName });
      result.isNull = !apply; result.isDrain = false; result.isRepel = false;
      result.drainedAmount = 0; result.reflectedDamage = 0;
    }
    if (fractional && !result.isNull && !result.isDrain && !result.isRepel) {
      const end = fractionalEnd(this.system.hp.value, fractional.kind, fractional.pct);
      result.finalDamage = Math.max(this.system.hp.value - end, 0);
      result.afterAffinity = result.finalDamage;
      result.resistanceApplied = 0;
    }
    if (!result.isNull && !result.isDrain && !result.isRepel && result.finalDamage > 0) {
      const { mitigateIncomingDamage } = await import("../helpers/damage-mitigation.mjs");
      const mitigation = await mitigateIncomingDamage(this, result.finalDamage, { fpImmune });
      result.finalDamage = mitigation.damage;
      if (mitigation.spent) result.fateMitigation = game.i18n.format("SMT.Combat.FateSpent", mitigation);
    }
    let hpBefore = null;
    // `receipt` names the attack row this hit belongs to. It rides the target's own
    // write, so the HP change and the record that it happened land together.
    let stamped = !receipt;
    const stamp = hpDealt => {
      if (stamped) return {};
      stamped = true;
      return withHitReceipt(this, { ...receipt, hpDealt,
        isNull: !!result.isNull, isDrain: !!result.isDrain, isRepel: !!result.isRepel,
        finalDamage: result.finalDamage ?? 0, drainedAmount: result.drainedAmount ?? 0,
        reflectedDamage: result.reflectedDamage ?? 0 });
    };

    if (CONFIG.SMT.debug) console.log("smt-rpg | Damage Calculation", {
      attacker: attacker?.name, target: this.name, skillName,
      element, affinity, isPhysical, isCritical, dodgeFumble,
      rawPower, resistance,
      afterAffinity: result.afterAffinity,
      resistanceApplied: result.resistanceApplied,
      finalDamage: result.finalDamage,
      isNull: result.isNull, isDrain: result.isDrain, isRepel: result.isRepel,
      drainedAmount: result.drainedAmount, reflectedDamage: result.reflectedDamage,
      targetHpBefore: this.system.hp.value, targetHpMax: this.system.hp.max
    });

    const chatData = {
      targetName: this.name,
      skillName,
      element,
      ...result,
      isCritical,
      isPhysical
    };

    // Tetraja (p.101) is spent by nullifying, and this is the only place that can tell
    // whether it was the barrier that did it — the merged rating alone cannot, because
    // a target who prints Null Light looks identical to one wearing the barrier.
    // `baseAffinities` is the pre-barrier snapshot derived data keeps for exactly this.
    if (result.isNull && ["light", "dark"].includes(element) && affinity === "null"
        && (isPhysical || !["null", "drain", "repel"].includes(magicAffinity))) {
      const { consumeBarrierCharge } = await import("../helpers/effects.mjs");
      await consumeBarrierCharge(this, {
        baseRating: this.system.baseAffinities?.[element] ?? "normal",
        effectiveRating: "null"
      });
    }

    if (result.isDrain) {
      const healAmount = SMTActor.#clampHpDelta(result.drainedAmount);
      const newHp = Math.min(this.system.hp.value + healAmount, this.system.hp.max);
      chatData.healedAmount = newHp - this.system.hp.value;
      await this.update({ "system.hp.value": newHp, ...stamp(0) });
    } else if (result.isRepel) {
      if (attacker) await onAttacker(async () => {
        const { mitigateIncomingDamage } = await import("../helpers/damage-mitigation.mjs");
        const mitigation = await mitigateIncomingDamage(attacker, SMTActor.#clampHpDelta(result.reflectedDamage), { fpImmune });
        const reflectAmount = mitigation.damage;
        let attackerHp = Math.max(attacker.system.hp.value - reflectAmount, 0);
        const update = {};
        if (mitigation.spent) chatData.fateMitigation = game.i18n.format("SMT.Combat.FateSpent", mitigation);
        if (attackerHp <= 0 && attacker.system.hp.value > 0) {
          const { endureApplies } = await import("../helpers/passives.mjs");
          if (endureApplies(attacker.system.hasEndurePassive, { ailment: attacker.system.ailment ?? "none", alreadyUsed: !!attacker.system.endureUsed })) {
            attackerHp = CONFIG.SMT.endure.survivesAt; update["system.endureUsed"] = true;
            chatData.endured = game.i18n.format("SMT.Endure.Survived", { name: attacker.name });
          }
        }
        chatData.reflectedAmount = attacker.system.hp.value - attackerHp;
        chatData.attackerName = attacker.name;
        update["system.hp.value"] = attackerHp;
        if (attackerHp <= 0) update["system.deathAilment"] = true;
        if (reflectAmount > 0 && CONFIG.SMT.wakeOnDamageAilments.includes(attacker.system.ailment)) update["system.ailment"] = "none";
        await attacker.update(update);
      });
    } else if (!result.isNull && result.finalDamage > 0 && !(drains?.mp && !drains?.hp)) {
      // HP at the moment the hit lands. Stashed on the flag below so the FP halve
      // resolves from it rather than from the post-hit HP — an overkilled hit floors
      // at 0, so the difference is otherwise unrecoverable (GAUNTLET.md §6).
      hpBefore = this.system.hp.value;
      const dmgAmount = SMTActor.#clampHpDelta(result.finalDamage);
      let { hpAfter: newHp } = applyDamageToHp(hpBefore, this.system.hp.max, dmgAmount);
      const update = {};

      // Endure (p.110): a hit "from an enemy" that would reduce you to 0 leaves you at
      // 1 instead, once per combat, and never while Stoned. An ally's or your own
      // attack is not an enemy's.
      const fromEnemy = async () => {
        if (!attacker || sameActor(attacker, this)) return false;
        const { allegiance } = await import("../helpers/party.mjs");
        return allegiance(attacker) !== allegiance(this);
      };
      if (newHp <= 0 && hpBefore > 0 && this.system.hasEndurePassive && await fromEnemy()) {
        const { endureApplies } = await import("../helpers/passives.mjs");
        if (endureApplies(this.system.hasEndurePassive, {
          ailment: this.system.ailment ?? "none",
          alreadyUsed: !!this.system.endureUsed
        })) {
          newHp = CONFIG.SMT.endure.survivesAt;
          update["system.endureUsed"] = true;
          chatData.endured = game.i18n.format("SMT.Endure.Survived", { name: this.name });
        }
      }
      update["system.hp.value"] = newHp;
      if (newHp <= 0) update["system.deathAilment"] = true;
      Object.assign(update, stamp(Math.max(0, hpBefore - newHp)));
      // Damage wakes Sleep etc. (p.66); folded into the same write.
      if (CONFIG.SMT.wakeOnDamageAilments.includes(this.system.ailment)) {
        const ailmentLabel = game.i18n.localize(CONFIG.SMT.ailments[this.system.ailment] ?? this.system.ailment);
        chatData.wokeFrom = game.i18n.format("SMT.Ailment.WokeFrom", { ailment: ailmentLabel });
        update["system.ailment"] = "none";
      }
      await this.update(update);
    }

    // Drain skills (p.103): the caster recovers what the target actually lost — the
    // p.98 worked example measures recovery after resistance, so `dealt`, not the
    // computed damage. MP loss mirrors the final damage, floored at the pool.
    if (drains && attacker && result.finalDamage > 0
        && !result.isNull && !result.isDrain && !result.isRepel) {
      const hpDealt = hpBefore !== null ? hpBefore - this.system.hp.value : 0;
      const { hpDrained, mpDrained } = drainAmounts({
        hpDealt, mpBefore: this.system.mp.value, finalDamage: result.finalDamage,
        drainsHP: !!drains.hp, drainsMP: !!drains.mp
      });
      if (mpDrained > 0) await this.update({ "system.mp.value": this.system.mp.value - mpDrained, ...stamp(hpDealt) });
      if (hpDrained > 0 || mpDrained > 0) await onAttacker(async () => {
        const attackerUpdate = {};
        if (hpDrained > 0) {
          const newHp = Math.min(attacker.system.hp.value + hpDrained, attacker.system.hp.max);
          chatData.drainedHP = newHp - attacker.system.hp.value;
          attackerUpdate["system.hp.value"] = newHp;
        }
        if (mpDrained > 0) {
          const newMp = Math.min(attacker.system.mp.value + mpDrained, attacker.system.mp.max);
          chatData.drainedMP = newMp - attacker.system.mp.value;
          attackerUpdate["system.mp.value"] = newMp;
        }
        chatData.attackerName = attacker.name;
        await attacker.update(attackerUpdate);
      });
    }

    // A hit that changed nothing on the target (null, repel) still records its row.
    if (!stamped) await this.update(stamp(0));

    // Resulting HP for the card; read after the mutation above.
    chatData.targetHp = this.system.hp.value;
    chatData.targetHpMax = this.system.hp.max;
    chatData.targetDefeated = this.system.hp.value <= 0;
    if (fpImmune) chatData.fpImmune = true;

    // The HP actually LOST, which is not finalDamage when the hit overkills. Already
    // computed inline by the p.103 drain path above; surfaced on the result so callers
    // that pay out a fraction of the real loss — Drain Attack (p.110) — do not have to
    // re-derive it from a `hpBefore` they cannot see.
    result.hpDealt = hpBefore !== null ? Math.max(0, hpBefore - this.system.hp.value) : 0;

    await later(async () => {
      const content = await foundry.applications.handlebars.renderTemplate(
        "systems/smt-rpg/templates/chat/damage-result.hbs",
        chatData
      );
      const dmgMsg = await ChatMessage.create({
        speaker: ChatMessage.getSpeaker({ actor: attacker }),
        content
      });

      // Stash for the FP "Halve Damage" button. `fpImmune` rides the flag so both the
      // button gate and the resolver refuse it — "Fate points cannot reduce this
      // amount" (p.102-103) is a property of the card.
      if (result.finalDamage > 0 && !result.isNull && !result.isDrain && !result.isRepel) {
        const { getTokenUuid } = await import("../helpers/combat.mjs");
        await dmgMsg.setFlag("smt-rpg", "damageData", {
          targetTokenUuid: getTokenUuid(this) ?? this.id,
          originalDamage: result.finalDamage,
          currentDamage: result.finalDamage,
          hpBefore,
          fpImmune: !!fpImmune,
          resolved: true
        });
      }
    });

    return result;
  }
}

import { isMuteSealed } from "../helpers/ailments.mjs";
import { gearHoldRefusal } from "../helpers/gear.mjs";
import { formatText, htmlText } from "../helpers/text.mjs";

// What Analyze reveals (p.102, "all info in their statblock"): level, HP, MP, stats,
// affinities and skills, as one chat line.
function analyzeReport(target) {
  const esc = foundry.utils.escapeHTML;
  const sys = target.system;
  const stats = Object.entries(CONFIG.SMT.stats)
    .map(([key, label]) => `${game.i18n.localize(label)} ${sys[`${key}Total`] ?? sys.stats?.[key]?.value ?? sys.stats?.[key] ?? 0}`).join(", ");
  const affinities = Object.entries(sys.affinities ?? {})
    .map(([element, rating]) => `${game.i18n.localize(CONFIG.SMT.elements[element] ?? element)}: ${game.i18n.localize(CONFIG.SMT.affinityRatings[rating] ?? rating)}`).join(", ");
  const skills = (target.items ?? []).filter(i => i.type === "skill").map(i => esc(i.name)).join(", ");
  return game.i18n.format("SMT.Analyze.Statblock", { name: esc(target.name), level: sys.level,
    hp: sys.hp?.value, hpMax: sys.hp?.max, mp: sys.mp?.value, mpMax: sys.mp?.max, stats, affinities, skills });
}

export default class SMTItem extends Item {

  // p.34: a fiend cannot hold Gear. Covers every entry that creates an owned item:
  // the sheet's create and drop, giving, pickup, the shops and macros.
  async _preCreate(data, options, user) {
    if (await super._preCreate(data, options, user) === false) return false;
    const refusal = gearHoldRefusal(this.parent?.type, this.type);
    if (!refusal) return;
    ui.notifications?.warn(game.i18n.localize(refusal));
    return false;
  }

  // A dropped reward can be consumed, sold or transferred before a failed
  // payout is retried. Preserve its receipt before its last copy leaves the
  // original holder. Separate flag paths avoid overwriting sibling deletions.
  async _preDelete(options, user) {
    const allowed = await super._preDelete(options, user);
    if (allowed === false) return false;
    const receipt = this.getFlag("smt-rpg", "rewardLootReceipt"), actor = this.parent;
    const recorded = actor?.getFlag("smt-rpg", "rewardLootPayments");
    if (actor && typeof receipt === "string" && /^[A-Za-z0-9_-]+:\d+$/.test(receipt)
        && !(Array.isArray(recorded) && recorded.includes(receipt))
        && !actor.getFlag("smt-rpg", "rewardLootRetired")?.[receipt]) {
      await actor.update({ [`flags.smt-rpg.rewardLootRetired.${receipt}`]: true });
    }
    const gift = this.getFlag("smt-rpg", "levelEventGift");
    if (actor && typeof gift === "string" && /^[A-Za-z0-9_-]+$/.test(gift)
        && !actor.getFlag("smt-rpg", "levelEventGiftsRetired")?.[gift]) {
      await actor.update({ [`flags.smt-rpg.levelEventGiftsRetired.${gift}`]: true });
    }
    return allowed;
  }

  get isPassive() {
    return this.type === "skill" && this.system.skillType === "passive";
  }

  get costDisplay() {
    if (this.type !== "skill") return "";
    const cost = this.system.cost;
    if (cost.resource === "none" || cost.value === 0) return "\u2014";
    return `${cost.value} ${cost.resource.toUpperCase()}`;
  }

  get tnDisplay() {
    if (this.type !== "skill") return "";
    if (this.system.autoSuccess) return game.i18n.localize("SMT.Auto");
    if (this.system.customTN) return `${this.system.tn}%`;
    const stat = this.system.checkStat;
    const key = stat.charAt(0).toUpperCase() + stat.slice(1);
    return game.i18n.localize(`SMT.Stat.${key}`);
  }

  get hasPowerRoll() {
    if (this.type !== "skill") return false;
    const t = this.system.skillType;
    if (t === "ranged-attack") return true; // power comes from the firearm, not the skill potency
    return ["physical-attack", "magical-attack", "spell"].includes(t) && !this.system.noDamage;
  }

  get isPhysicalSkill() {
    return this.system.skillType === "physical-attack";
  }

  // Firearm skill (p.63): uses the equipped ranged weapon's power (Agility + gear, no level) and spends ammo.
  get isRangedSkill() {
    return this.system.skillType === "ranged-attack";
  }

  // Healing skill (p.100): auto-success; restores HP = potency + Magic + Level + power roll.
  get isHealSkill() {
    return this.system.skillType === "recovery";
  }

  // Provoke (p.105): support debuff hitting all foes (resist down, power up). Name-match keeps it
  // working on skills authored before the "provoke" buffEffect key existed.
  get isProvoke() {
    return this.system.buffEffect === "provoke" || (this.name ?? "").trim().toLowerCase() === "provoke";
  }

  // Magic that Mute seals (p.66): spell or magical attack, healing/buff/debuff spells included.
  get isMagicSkill() {
    return this.type === "skill" && isMuteSealed(this.system);
  }

  // Focus (p.105): stores a doubling for the next basic strike or physical attack.
  // Name-matched like Provoke — the effect is a whole mechanic of its own rather than
  // a value on the schema, and the printed skill list names exactly one skill for it.
  get isFocus() {
    return this.type === "skill" && (this.name ?? "").trim().toLowerCase() === "focus";
  }

  // Barrier skill (p.101): Tetraja, Makarakarn, Tetrakarn.
  get isBarrierSkill() {
    const b = this.system.barrier;
    return this.type === "skill" && !!b && b !== "none";
  }

  // Press skill (p.96): Beast Eye and Dragon Eye, which "increase how many actions one
  // can take per turn". Schema-driven rather than name-matched like Focus and Provoke —
  // the grant is a NUMBER the printed rows state ("Gain two actions this round"), so
  // there is a value to carry, and a homebrew press skill works without a code change.
  get isPressSkill() {
    return this.type === "skill" && (this.system.grantsActions ?? 0) > 0;
  }

  // Casts a buff/debuff or dispel (p.96).
  get isBuffSkill() {
    const e = this.system.buffEffect;
    return this.type === "skill" && !!e && e !== "none";
  }

  // Talk skill (p.72): approach (begins negotiation) or support (interjects).
  get isTalkSkill() {
    if (this.type !== "skill") return false;
    return this.system.skillType === CONFIG.SMT.talk.approachType
      || this.system.skillType === CONFIG.SMT.talk.supportType;
  }

  // Escape skill (p.101 Trafuri: "Escapes from combat. Cannot be used during a boss
  // fight."). Read off the printed effect so a renamed or translated copy still counts.
  get isEscapeSkill() {
    return this.type === "skill" && ((this.name ?? "").trim().toLowerCase() === "trafuri"
      || /escapes from combat/i.test(this.system.effectDescription ?? ""));
  }

  // Approach talk skill: begins a negotiation (p.72).
  get isApproachSkill() {
    return this.type === "skill" && this.system.skillType === CONFIG.SMT.talk.approachType;
  }

  // Main skill use flow: pay cost -> check -> power roll -> pending attacks
  async use({ targetTokens = null } = {}) {
    const actor = this.parent;
    if (!actor) return;

    // Recovery writes other actors' resources. Relay the entire operation before
    // spending, then let the GM validate the skill and pay exactly once.
    if (!game.user.isGM && (this.isHealSkill || this.name.trim().toLowerCase() === "makatora")) {
      const { getTokenUuid, resolveTargets } = await import("../helpers/combat.mjs");
      const { runRelayed } = await import("../helpers/socket.mjs");
      const targets = resolveTargets(actor, this.system.targets);
      if (!targets.length) { ui.notifications.warn(game.i18n.localize("SMT.Warnings.NoTargets")); return; }
      return runRelayed("useRecoverySkill", { actorTokenUuid: getTokenUuid(actor) ?? actor.id, itemId: this.id,
        targetTokenUuids: targets.map(t => t.document?.uuid ?? t.actor.id) });
    }

    // Once a Snake (p.110): "Learn something useful, 1/scenario". Using it spends one
    // of the scenario's uses (one per copy learned) and tells the GM to answer.
    if (this.isPassive && this.name.trim().toLowerCase() === "once a snake") {
      if (!(await actor.spendSkillUse(this))) return;
      await ChatMessage.create({
        speaker: ChatMessage.getSpeaker({ actor }),
        content: `<div class="smt-roll effect-notice"><p>${formatText("SMT.Passive.OnceASnake", { name: actor.name })}</p></div>`
      });
      return;
    }

    if (this.isPassive) {
      ui.notifications.warn(game.i18n.localize("SMT.Warnings.PassiveSkill"));
      return;
    }

    // Talk validates its own target/window before spending an action.
    if (this.isTalkSkill) return this._talk(actor);

    // Mute seals magic (p.66); checked before cost so a blocked cast never burns MP.
    if (this.isMagicSkill && actor.system.ailment === "mute") {
      ui.notifications.warn(game.i18n.localize("SMT.Warnings.Muted"));
      return;
    }

    // An escape needs a combat to leave and no boss in it; refused before any cost.
    if (this.isEscapeSkill) {
      if (!game.combat?.started) { ui.notifications.warn(game.i18n.localize("SMT.Flee.NotInCombat")); return; }
      if (game.combat.combatants.some(c => c.actor?.system?.isBoss)) {
        ui.notifications.warn(game.i18n.localize("SMT.Flee.EscapeSkillBoss")); return;
      }
    }

    // Effects that only the GM may write (buffs, barriers, Provoke, an escape) are
    // refused before any cost when no GM is connected to apply them.
    if (!game.user.isGM && !game.users.activeGM
      && (this.isEscapeSkill || this.isBuffSkill || this.isBarrierSkill || this.isProvoke)) {
      ui.notifications.warn(game.i18n.localize("SMT.Warnings.NoActiveGM"));
      return;
    }

    // Firearm skills need an equipped, loaded gun before the action's cost is spent (p.63).
    if (this.isRangedSkill && !this._readyRangedWeapon(actor)) return;

    if (this.system.bossOnly && (!actor.system.isBoss || actor.system.level < (this.system.bossMinLevel ?? 0))) {
      ui.notifications.warn(game.i18n.localize("SMT.Warnings.BossSkill")); return;
    }
    const { bossSkillPlan, executeBossSkill, bossSkillAllowed } = await import("../helpers/boss-skills.mjs");
    if (!bossSkillAllowed(actor, this)) { ui.notifications.warn(game.i18n.localize("SMT.Warnings.NoahElement")); return; }
    const bossPlan = await bossSkillPlan(actor, this.name);
    if (bossPlan?.blocked) { ui.notifications.warn(game.i18n.localize("SMT.Warnings.BossUnavailable")); return; }
    const selfEffect = !!bossPlan || this.isEscapeSkill || this.isFocus || this.isBarrierSkill || this.isPressSkill || this.isBuffSkill || this.isProvoke
      || ["estoma", "riberama", "liftoma", "lightoma", "foul union", "replicate", "conjuration", "aurora"].includes(this.name.toLowerCase());
    const requiresTargets = !bossPlan && !this.isFocus && !this.isPressSkill && !this.isEscapeSkill
      && !["estoma", "riberama", "liftoma", "lightoma"].includes(this.name.toLowerCase());
    if (requiresTargets) {
      const { resolveTargets, getAutoTargets } = await import("../helpers/combat.mjs");
      const { validateAttackTargets } = await import("../helpers/tactical-grid.mjs");
      if (!targetTokens) {
        if (this.isBarrierSkill) targetTokens = getAutoTargets(actor, "All Allies");
        else if (this.isProvoke) targetTokens = getAutoTargets(actor, "All Foes");
        else if (this.isBuffSkill) targetTokens = getAutoTargets(actor,
          CONFIG.SMT.buffDispels[this.system.buffEffect] === "nda" || CONFIG.SMT.buffs[this.system.buffEffect]?.sign > 0 ? "All Allies" : "All Foes");
        else targetTokens = resolveTargets(actor, this.system.targets);
      }
      targetTokens = validateAttackTargets(actor, targetTokens, { kind: this.isPhysicalSkill ? "physical" : this.isRangedSkill ? "ranged" : "magic" });
      if (!targetTokens.length) { ui.notifications.warn(game.i18n.localize("SMT.Warnings.NoTargets")); return; }
    }

    const nonAttack = selfEffect || this.isHealSkill || this.system.analyzes || this.name.trim().toLowerCase() === "makatora";
    if (!(await actor.spendAction({ grants: this.system.grantsActions ?? 0, label: this.name, skill: this, dryRun: true }))) return;
    let preparedPlan = null;
    if (!nonAttack) {
      const { prepareAttackPlan } = await import("../helpers/combat-sequence.mjs");
      const { applyStunHitCap } = await import("../helpers/combat.mjs");
      const { peekSetupBonuses } = await import("../helpers/effects.mjs");
      const baseTN = this.system.customTN ? this.system.tn : this.isRangedSkill ? actor.system.rangedWeapon.tn : actor.system[this.system.checkStat + "TN"];
      preparedPlan = await prepareAttackPlan(actor, applyStunHitCap(actor, baseTN + peekSetupBonuses(actor, this.name)), {
        label: this.name, autoSuccess: this.system.autoSuccess, noMultiAction: this.system.noMultiAction
      });
      if (!preparedPlan) return;
    }

    // The action budget (p.63) is checked FIRST of the three deductions, because it is
    // the only one whose refusal must cost nothing at all: a skill declined for having
    // no action left this turn has not been used, so it must not burn a once-per-combat
    // use, MP, or a Poison tick. Press skills bank their grant (p.96) in the same
    // write, since "they cost one action to apply" — the grant and the charge are one
    // transaction, and splitting them lets a failed update hand out free actions.
    if (!(await actor.spendAction({ grants: this.system.grantsActions ?? 0, label: this.name, skill: this }))) return;
    if (nonAttack) {
      const { offerHimorogiBless } = await import("../helpers/reason.mjs");
      if (await offerHimorogiBless(this.name, { actor, item: this })) {
        const grants = this.system.grantsActions ?? 0;
        if (grants && actor.system.actionLedger?.key) await actor.update({
          "system.actionLedger.granted": Math.max(0, (actor.system.actionLedger.granted ?? 0) - grants)
        });
        return;
      }
    }
    if (bossPlan) return executeBossSkill(bossPlan);

    // The escape itself moves the whole side out of the combat, which only the GM can
    // write; a player's client hands it over once the cost is paid.
    if (this.isEscapeSkill) {
      if (game.user.isGM) {
        const { escapeSkillEscape } = await import("../helpers/flee.mjs");
        return escapeSkillEscape(actor, this);
      }
      const { getTokenUuid } = await import("../helpers/combat.mjs");
      const { runRelayed } = await import("../helpers/socket.mjs");
      return runRelayed("escapeSkill", { actorTokenUuid: getTokenUuid(actor) ?? actor.id, itemId: this.id });
    }

    const exploration = ["estoma", "riberama", "liftoma", "lightoma"].find(n => n === this.name.toLowerCase());
    if (exploration) {
      const { applyExplorationEffect, announceExplorationEffect } = await import("../helpers/exploration-effects.mjs");
      const applied = await applyExplorationEffect(actor, exploration);
      if (applied) await announceExplorationEffect(actor, this.name, exploration);
      return applied;
    }
    if (this.name.trim().toLowerCase() === "makatora") {
      const { resolveTargets } = await import("../helpers/combat.mjs");
      const target = (targetTokens ?? resolveTargets(actor, this.system.targets))[0]?.actor;
      if (target) await target.update({ "system.mp.value": Math.min(target.system.mp.max, target.system.mp.value + CONFIG.SMT.makatora.recoveryMP) });
      return;
    }

    // Use limits (p.96) are checked before the cost, like Mute above: a skill with no
    // uses left is not attempted, so it burns no MP and triggers no per-action drain.

    // Focus (p.105): auto-succeeds and stores a doubling rather than attacking.
    if (this.isFocus) {
      await this._castFocus(actor);
      return;
    }

    // Analyze (p.102): not a hit check at all. p.15 calls it "an auto-success skill, so
    // no check is needed" — the contest is the POWER roll plus the user's level against
    // the target's level, and bosses are refused outright.
    if (this.system.analyzes) {
      await this._castAnalyze(actor, targetTokens);
      return;
    }

    // Barrier skills (p.101): auto-succeed, and raise the barrier on every ally.
    if (this.isBarrierSkill) {
      await this._castBarrier(actor, targetTokens);
      return;
    }

    // Press skills (p.96): auto-succeed, and the whole effect is the grant already
    // banked by spendAction above. Announce what the actor now has left, because the
    // number is the entire point of the skill and lives nowhere a player can see mid-turn.
    if (this.isPressSkill) {
      await this._castPress(actor);
      return;
    }

    // Firearm skills resolve through the ranged-weapon power path (p.63), spending ammo per shot.
    if (this.isRangedSkill) {
      return this._rangedAttack(actor, preparedPlan, targetTokens);
    }

    // Provoke (p.105): debuff all foes (resist down, power up). Checked before the generic buff path.
    if (this.isProvoke) {
      await this._castProvoke(actor, targetTokens);
      return;
    }

    // Buff/debuff/dispel resolve via ActiveEffects (p.96); auto-succeed, no rolls.
    if (this.isBuffSkill) {
      await this._castBuff(actor, targetTokens);
      return;
    }

    // Talk skills resolve via the negotiation flow (p.72), no hit/power roll here.
    if (this.isTalkSkill) {
      await this._talk(actor);
      return;
    }

    // Healing (p.100): auto-success; roll heal power once and restore HP to each target.
    if (this.isHealSkill) {
      await this._heal(actor, targetTokens);
      return;
    }

    const { startAttackSequence } = await import("../helpers/combat-sequence.mjs");
    const { resolveTargets } = await import("../helpers/combat.mjs");
    const { consumeSetupBonuses } = await import("../helpers/effects.mjs");
    await consumeSetupBonuses(actor, this.name);
    const plan = preparedPlan;
    const parts = plan.parts;
    return startAttackSequence({
      actor, skillId: this.id, targets: targetTokens ?? resolveTargets(actor, this.system.targets), label: this.name,
      tn: plan.tn, parts, hasPowerRoll: this.hasPowerRoll,
      basePower: this.isPhysicalSkill ? actor.system.basePhysicalPower : actor.system.baseMagicalPower,
      skillPower: this.system.power, element: this.system.element, isPhysical: this.isPhysicalSkill,
      targetsString: this.system.targets, ailmentType: this.system.ailment?.type ?? "none",
      ailmentRate: this.system.ailment?.rate ?? 0, randomAilment: this.system.randomAilment,
      hasMight: (this.isPhysicalSkill && actor.system.hasMightPassive) || this.system.widensCrit,
      riders: this.attackRiders, selfKO: this.system.selfKO || this.system.spendsAll,
      autoSuccess: this.system.autoSuccess
    });
  }

  // Healing skill (p.100): auto-success. Heal = Skill Potency + Base Magical Power + power roll,
  // rolled ONCE and applied to every target (one card for the whole group, not one per ally).
  async _heal(actor, targetTokens = null) {
    const { resolveTargets } = await import("../helpers/combat.mjs");
    const targets = targetTokens ?? resolveTargets(actor, this.system.targets);
    if (!targets.length) {
      ui.notifications.warn(game.i18n.localize("SMT.Warnings.NoTargets"));
      return;
    }

    const intro = await foundry.applications.handlebars.renderTemplate(
      "systems/smt-rpg/templates/chat/auto-success.hbs",
      { name: this.name, effectDescription: this.system.effectDescription }
    );
    await ChatMessage.create({ speaker: ChatMessage.getSpeaker({ actor }), content: intro });

    const { recoveryPlan, curesCurrent } = await import("../helpers/recovery.mjs");
    const plan = recoveryPlan(this.system);

    // The power roll happens once for the whole group, and only when the skill
    // actually heals by power — Patra rolls nothing (p.100).
    let heal = 0;
    if (plan.heals === "power") {
      // Powerful Spells adds its die to "a spell or magical attack skill" (p.110),
      // and the healing spells are spells.
      const powerResult = await actor.rollPower(
        actor.system.baseMagicalPower, this.system.power,
        `${this.name} — ${game.i18n.localize("SMT.Power")}`, false, actor.system.magicalPowerBonusDice ?? ""
      );
      heal = Math.max(0, Math.floor(powerResult.total));
    }

    const lines = [];
    for (const token of targets) {
      const t = token.actor;
      if (!t) continue;
      const update = {};
      const before = t.system.hp.value;
      if ((before <= 0 || t.system.deathAilment) && !plan.revives) continue;

      // Revival first: a dead target has to come back before anything restores it (p.100).
      if (plan.revives && (before <= 0 || t.system.deathAilment)) {
        update["system.deathAilment"] = false;
        update["system.hp.value"] = plan.reviveFull ? t.system.hp.max : 0;
        lines.push(game.i18n.format("SMT.Heal.Revived", {
          name: t.name, hp: update["system.hp.value"]
        }));
      } else if (plan.revives) {
        continue; // Recarm on a living ally does nothing.
      }

      const hpNow = update["system.hp.value"] ?? before;
      if (plan.heals === "full") {
        update["system.hp.value"] = t.system.hp.max;
      } else if (plan.heals === "power" && heal > 0) {
        update["system.hp.value"] = Math.min(hpNow + heal, t.system.hp.max);
      }
      if (this.system.healMPFull) update["system.mp.value"] = t.system.mp.max;
      const restored = (update["system.hp.value"] ?? before) - before;
      if (restored > 0 && !plan.revives) {
        lines.push(game.i18n.format("SMT.Heal.Line", { name: t.name, amount: restored }));
      }

      // Cures are named ailments, not "whatever is there" — Patra cannot lift Poison.
      if (curesCurrent(this.system.curesAilment, t.system.ailment)) {
        const label = game.i18n.localize(CONFIG.SMT.ailments[t.system.ailment] ?? t.system.ailment);
        update["system.ailment"] = "none";
        update["system.ailmentSaveFailed"] = false;
        lines.push(game.i18n.format("SMT.Heal.Cured", { name: t.name, ailment: label }));
      }

      if (CONFIG.SMT.debug) console.log("smt-rpg | Recovery", {
        healer: actor.name, target: t.name, plan, rolled: heal, update
      });
      if (Object.keys(update).length) await t.update(update);
    }

    // Recarmdra (p.100): the caster pays for it afterwards.
    if (plan.selfKO) {
      await actor.update({ "system.hp.value": 0, "system.deathAilment": true });
      lines.push(game.i18n.format("SMT.Heal.SelfKO", { name: actor.name }));
    }

    // A recovery skill that applied nothing has to SAY so. Patra on an ally carrying
    // no Restrain/Sleep/Panic, Recarm on someone still standing, Mediarahan on a party
    // already at full — all three legitimately do nothing, and all three previously
    // posted the intro card and then went silent, which is indistinguishable from the
    // skill being broken. That is the exact failure shape this file spent 2026-07-28
    // fixing, so it does not get to come back as an absence of feedback.
    if (!lines.length) lines.push(game.i18n.format("SMT.Heal.NoEffect", { name: this.name }));

    await ChatMessage.create({
      speaker: ChatMessage.getSpeaker({ actor }),
      content: `<div class="smt-roll effect-notice"><p>${lines.join("<br>")}</p></div>`
    });
  }

  // Pay this skill's cost again for a later part of a multi-action (p.59: "the cost
  // must be paid for each time it is used"). Returns false when it cannot be paid,
  // which ends the multi-action rather than granting a free repeat (p.60).
  async _payCostAgain(actor) {
    if (!actor.canAct()) return false;
    if (!(await actor.spendSkillUse(this, { dryRun: true }))) return false;
    const cost = this.system.cost;
    const paysCost = cost.resource !== "none" && cost.value > 0;
    const affordable = () => !paysCost || actor.system[cost.resource].value >= cost.value;
    if (!affordable()) {
      ui.notifications.warn(game.i18n.format("SMT.Warnings.MultiActionCost", { resource: cost.resource.toUpperCase(), cost: cost.value }));
      return false;
    }
    // Each further part is an action of its own (p.59), so Poison's per-action HP loss
    // and Curse's per-action mishap chance (p.66-67) apply to it like the first part,
    // and in the same order: before the cost, which may then take HP to exactly 0 and
    // still use the skill ("you die after using the skill", p.58).
    const { applyPoisonDrain, rollCurseMishap } = await import("../helpers/effects.mjs");
    await applyPoisonDrain(actor);
    await rollCurseMishap(actor);
    if (actor.system.hp.value <= 0 || !affordable()) return false;
    const update = {};
    if (paysCost) update["system." + cost.resource + ".value"] = actor.system[cost.resource].value - cost.value;
    const limit = this.system.useLimit;
    if (limit && limit.period !== "none") {
      const { ledgerKey } = await import("../helpers/uses.mjs");
      const key = ledgerKey(limit.period, this.name);
      update["system.useLedger"] = { ...actor.system.useLedger, [key]: (actor.system.useLedger?.[key] ?? 0) + 1 };
    }
    if (Object.keys(update).length) await actor.update(update);
    return true;
  }

  // True when a firearm is equipped and has at least one round chambered (p.63).
  _readyRangedWeapon(actor) {
    const rw = actor.system.rangedWeapon;
    const weapon = actor.items.find(i => i.type === "gear" && i.system.gearType === "weapon-ranged" && i.system.equipped);
    if (!rw || !weapon) {
      ui.notifications.warn(game.i18n.localize("SMT.Warnings.NoRangedWeapon"));
      return false;
    }
    if (weapon.system.ammo.value <= 0) {
      ui.notifications.warn(game.i18n.localize("SMT.Warnings.NoAmmo"));
      return false;
    }
    return true;
  }

  // Firearm skill (p.63): fires the equipped gun `shots` times. Power = gun power (Agility + gear, no level)
  // plus the skill's own potency; hit check vs the gun's Agility TN. One round spent per shot.
  async _rangedAttack(actor, plan, targetTokens = null) {
    const { startAttackSequence } = await import("../helpers/combat-sequence.mjs");
    const { resolveTargets } = await import("../helpers/combat.mjs");
    const { consumeSetupBonuses } = await import("../helpers/effects.mjs");
    const weapon = actor.items.find(i => i.type === "gear" && i.system.gearType === "weapon-ranged" && i.system.equipped);
    const rw = actor.system.rangedWeapon;
    if (!weapon || !rw) return;
    await consumeSetupBonuses(actor, this.name);
    const parts = plan.parts;
    return startAttackSequence({
      actor, skillId: this.id, weaponId: weapon.id, shots: this.system.shots || 1,
      targets: targetTokens ?? resolveTargets(actor, this.system.targets), label: this.name,
      tn: plan.tn, parts, hasPowerRoll: true,
      basePower: rw.power, skillPower: this.system.power, element: "phys", isPhysical: true,
      targetsString: this.system.targets, riders: this.attackRiders
    });
  }

  // Buff/debuff/dispel (p.96): auto-succeed, AoE by allegiance. Dispel strips its group; buff stacks per target.
  async _castBuff(actor, targetTokens = null) {
    const { getAutoTargets, getTokenUuid } = await import("../helpers/combat.mjs");
    const { runRelayed } = await import("../helpers/socket.mjs");

    const key = this.system.buffEffect;
    const dispelGroup = CONFIG.SMT.buffDispels[key];
    const def = CONFIG.SMT.buffs[key];

    // Buffs/Dekunda hit allies (caster included); debuffs/Dekaja hit foes. getAutoTargets drops self, so union it back.
    const affectsAllies = dispelGroup === "nda" || def?.sign > 0;
    const tokens = targetTokens ?? getAutoTargets(actor, affectsAllies ? "All Allies" : "All Foes");
    const uuids = tokens.map(t => t.document?.uuid).filter(Boolean);
    const selfUuid = getTokenUuid(actor);
    if (affectsAllies && selfUuid && !uuids.includes(selfUuid)) uuids.unshift(selfUuid);

    if (!uuids.length) {
      ui.notifications.info(game.i18n.localize("SMT.Warnings.NoTargets"));
      return;
    }

    // Cross-ownership: a debuff creates Active Effects on the other side's actors, so
    // the whole application is routed — a GM runs it locally, a player's client hands
    // the id list to the active GM. Ids only; the effect itself derives from CONFIG.
    await runRelayed(dispelGroup ? "buffClear" : "buffCast", {
      casterTokenUuid: selfUuid ?? actor.id,
      targetTokenUuids: uuids,
      key,
      itemId: this.id
    });
  }

  // Focus (p.105): "The caster doubles the total power of their next basic strike or
  // physical attack. The check for this auto-succeeds." Stores a flag; the doubling is
  // applied and consumed by whichever physical action comes next.
  async _castFocus(actor) {
    const intro = await foundry.applications.handlebars.renderTemplate(
      "systems/smt-rpg/templates/chat/auto-success.hbs",
      { name: this.name, effectDescription: this.system.effectDescription }
    );
    await ChatMessage.create({ speaker: ChatMessage.getSpeaker({ actor }), content: intro });
    await actor.update({ "system.focusReady": true });

    const { postEffectNotice } = await import("../helpers/effects.mjs");
    await postEffectNotice(actor, game.i18n.format("SMT.Focus.Ready", { name: actor.name }));
  }

  // Analyze (p.102): "Make a power roll, adding the user's level to the roll. If this
  // roll is equal to or higher than the target demon's level, learn all info in their
  // statblock. This skill cannot be used on Bosses."
  //
  // The boss refusal is checked BEFORE the roll, because a roll that then reports
  // nothing still tells the table something — that a roll was worth making. It is
  // absolute, not a harder threshold.
  async _castAnalyze(actor, targetTokens = null) {
    const { analyzeOutcome } = await import("../helpers/named-skills.mjs");
    const { resolveTargets } = await import("../helpers/combat.mjs");

    const target = (targetTokens ?? resolveTargets(actor, this.system.targets))[0]?.actor
      ?? game.user.targets.first()?.actor;
    if (!target) {
      ui.notifications.info(game.i18n.localize("SMT.Warnings.NoTargets"));
      return;
    }

    if (target.system.isBoss) {
      await ChatMessage.create({
        speaker: ChatMessage.getSpeaker({ actor }),
        content: `<div class="smt-roll effect-notice"><p>${formatText("SMT.Analyze.Boss", { name: target.name })}</p></div>`
      });
      return;
    }

    // In combat the contest is the power roll plus level; out of combat it is gathering
    // information, and p.102 asks for an ordinary check instead.
    let success, content;
    if (game.combat?.started) {
      const powerResult = await actor.rollPower(
        0, this.system.power, `${this.name} — ${game.i18n.localize("SMT.Power")}`
      );
      const outcome = analyzeOutcome({
        roll: powerResult.total,
        userLevel: actor.system.level,
        targetLevel: target.system.level,
        targetIsBoss: false
      });
      success = outcome.success;
      content = game.i18n.format(success ? "SMT.Analyze.Success" : "SMT.Analyze.Failed", {
        name: target.name, total: outcome.total, level: target.system.level
      });
    } else {
      const tn = this.system.customTN ? this.system.tn : actor.system[this.system.checkStat + "TN"];
      success = (await actor.rollPercentile(tn, this.name)).isSuccess;
      content = game.i18n.format(success ? "SMT.Analyze.CheckSuccess" : "SMT.Analyze.CheckFailed", { name: target.name });
    }
    // Success is read access, not a copy: the statblock goes to chat, where the user
    // who analyzed can read it, and no ownership is granted.
    if (success) content += `<br>${analyzeReport(target)}`;
    await ChatMessage.create({
      speaker: ChatMessage.getSpeaker({ actor }),
      content: `<div class="smt-roll effect-notice"><p>${content}</p></div>`
    });
  }

  // Fumble Effect Chart, Hit Check row (p.58): the attack lands on the fumbler
  // and/or their allies.
  //
  // p.64 elaborates: the attack hits either the attacker or a random ally, and an
  // "all" attack hits every ally plus the attacker. An ally may dodge as normal;
  // the attacker cannot dodge hitting themselves.
  //
  // The power roll still happens (p.58 says so for the self-hit and ally-hit cases).
  // It is rolled WITHOUT the critical flag and without Focus: a fumble is not a
  // critical, and spending a stored Focus on a self-hit would punish it twice.
  async _resolveFumbledAttack(actor, checkResult) {
    const { getAutoTargets, postAttacksToTargets } = await import("../helpers/combat.mjs");
    const { fumbleVictims, fumbleVictimPool } = await import("../helpers/fumble.mjs");

    // "Allies" here is the attacker's own side, which is the same auto-target set the
    // party-wide buffs use — and never the attack's declared targets, who are the ones
    // the fumble is precisely NOT hitting.
    const allies = getAutoTargets(actor, "All Allies").filter(t => t.actor && t.actor.id !== actor.id);
    const targetsAll = /all/i.test(String(this.system.targets ?? ""));

    let pick = 0;
    if (!targetsAll) {
      const pool = fumbleVictimPool(allies.length);
      // A pool of one is the lone-attacker case; rolling 1d1 would post a pointless card.
      if (pool > 1) pick = (await new Roll(`1d${pool}`).evaluate()).total - 1;
    }

    const victims = fumbleVictims({ targetsAll, allyCount: allies.length, pick });
    const selfToken = actor.getActiveTokens()[0];

    const basePower = this.isPhysicalSkill ? actor.system.basePhysicalPower : actor.system.baseMagicalPower;
    const powerResult = await actor.rollPower(
      basePower, this.system.power,
      `${this.name} — ${game.i18n.localize("SMT.Power")}`,
      false,
      this.isPhysicalSkill ? actor.system.physicalPowerBonusDice : actor.system.magicalPowerBonusDice,
      actor.system.boostFor(this.system.element)
    );

    // Split by dodge eligibility, because it is per-victim: the attacker's own hit is
    // posted with the dodge step skipped, the allies' are not. One combined post would
    // have to pick one rule and be wrong for the other half.
    const groups = [
      { tokens: victims.filter(v => v.target === "ally").map(v => allies[v.index]).filter(Boolean), skipDodge: false },
      { tokens: victims.some(v => v.target === "self") && selfToken ? [selfToken] : [], skipDodge: true }
    ];

    await ChatMessage.create({
      speaker: ChatMessage.getSpeaker({ actor }),
      content: `<div class="smt-roll effect-notice"><p>${formatText("SMT.Fumble.HitOwnSide", {
        name: actor.name,
        victims: victims.map(v => v.target === "self" ? actor.name : allies[v.index]?.actor?.name)
          .filter(Boolean).join(", ")
      })}</p></div>`
    });

    for (const group of groups) {
      if (!group.tokens.length) continue;
      await postAttacksToTargets({
        attacker: actor,
        targets: group.tokens,
        rawPower: powerResult.total,
        element: this.system.element,
        isPhysical: this.isPhysicalSkill,
        isCritical: false,
        skillName: this.name,
        checkMessageId: checkResult.messageId,
        ailmentType: this.system.ailment?.type ?? "none",
        ailmentRate: this.system.ailment?.rate ?? 0,
        // p.70's fumbled flee hands out free strikes that cannot be countered; the same
        // reasoning holds here — a fumble is the attacker's mistake, and letting an ally
        // Counter it would turn one error into a loop between two Counter-holders.
        noCounter: true,
        noDodge: group.skipDodge,
        riders: this.attackRiders
      });
    }
  }

  // Barrier skills (p.101). All three print "all allies", so the target set is the
  // caster's own side rather than anything selected — the same auto-target path the
  // party-wide buffs use. Routed through the relay because raising a barrier on another
  // player's actor is a cross-permission write; ids only, and the effect itself derives
  // from CONFIG on the GM side.
  async _castBarrier(actor, targetTokens = null) {
    const { getAutoTargets, getTokenUuid } = await import("../helpers/combat.mjs");
    const { runRelayed } = await import("../helpers/socket.mjs");

    const uuids = (targetTokens ?? getAutoTargets(actor, "All Allies")).map(t => t.document?.uuid).filter(Boolean);
    // The caster is an ally of themselves — "all allies" includes the one casting, and
    // a scene with no other tokens must still protect them.
    const selfUuid = getTokenUuid(actor);
    if (selfUuid && !uuids.includes(selfUuid)) uuids.push(selfUuid);
    if (!uuids.length) {
      ui.notifications.info(game.i18n.localize("SMT.Warnings.NoTargets"));
      return;
    }

    const intro = await foundry.applications.handlebars.renderTemplate(
      "systems/smt-rpg/templates/chat/auto-success.hbs",
      { name: this.name, effectDescription: this.system.effectDescription }
    );
    await ChatMessage.create({ speaker: ChatMessage.getSpeaker({ actor }), content: intro });

    await runRelayed("barrierRaise", {
      casterTokenUuid: selfUuid ?? actor.id,
      targetTokenUuids: uuids,
      kind: this.system.barrier,
      itemId: this.id
    });
  }

  // Press skills (p.96): Beast Eye and Dragon Eye. The grant was banked by spendAction
  // before any cost was paid, so this only reports it — but reporting is not cosmetic
  // here. The budget is otherwise invisible, and a table that cannot see how many
  // actions are left is back to tracking it by hand, which is what clause 2 rules out.
  async _castPress(actor) {
    const intro = await foundry.applications.handlebars.renderTemplate(
      "systems/smt-rpg/templates/chat/auto-success.hbs",
      { name: this.name, effectDescription: this.system.effectDescription }
    );
    await ChatMessage.create({ speaker: ChatMessage.getSpeaker({ actor }), content: intro });

    const { remaining } = actor.actionState();
    const { postEffectNotice } = await import("../helpers/effects.mjs");
    await postEffectNotice(actor, game.i18n.format("SMT.Press.Granted", {
      name: actor.name,
      // Outside a combat turn the budget is untracked and remaining is Infinity; the
      // grant is real either way, so report the printed figure rather than a symbol.
      remaining: Number.isFinite(remaining) ? remaining : this.system.grantsActions
    }));
  }

  // Provoke (p.105): auto-success; one 1d10 debuffs every foe (−resist, +phys/mag power).
  async _castProvoke(actor, targetTokens = null) {
    const { getAutoTargets, getTokenUuid } = await import("../helpers/combat.mjs");
    const { runRelayed } = await import("../helpers/socket.mjs");
    const uuids = (targetTokens ?? getAutoTargets(actor, "All Foes")).map(t => t.document?.uuid).filter(Boolean);
    if (!uuids.length) {
      ui.notifications.info(game.i18n.localize("SMT.Warnings.NoTargets"));
      return;
    }
    const intro = await foundry.applications.handlebars.renderTemplate(
      "systems/smt-rpg/templates/chat/auto-success.hbs",
      { name: this.name, effectDescription: this.system.effectDescription }
    );
    await ChatMessage.create({ speaker: ChatMessage.getSpeaker({ actor }), content: intro });

    // Cross-ownership: every foe gains an Active Effect, so the application routes
    // through the relay like the other buffs. The intro card above stays local — a
    // player may create chat messages.
    await runRelayed("provoke", {
      casterTokenUuid: getTokenUuid(actor) ?? actor.id,
      targetTokenUuids: uuids,
      itemId: this.id
    });
  }

  // Talk actions own their preflight and action cost; support reserves its user's round.
  async _talk(actor) {
    const { startNegotiation, useTalkSupport } = await import("../helpers/negotiation.mjs");
    if (this.isApproachSkill) {
      // Prefer the manual target; fall back to a single auto-resolved foe.
      const { resolveTargets } = await import("../helpers/combat.mjs");
      const target = game.user.targets.first()?.actor
        ?? resolveTargets(actor, "All Foes")[0]?.actor
        ?? null;
      if (!target) {
        ui.notifications.info(game.i18n.localize("SMT.Warnings.NoTargets"));
        return;
      }
      await startNegotiation({ talker: actor, target, skill: this });
      return;
    }

    await useTalkSupport(this);
  }

  // The attack riders this skill carries (p.98/p.102-103), in the shape attackData
  // and checkData store them. Null when the skill has none, so plain attacks add
  // nothing to their flags.
  get attackRiders() {
    const s = this.system;
    const riders = {};
    if (s.fractionalHP && s.fractionalHP !== "none") {
      riders.fractional = { kind: s.fractionalHP, pct: s.fractionalPercent ?? 20 };
    }
    if (s.fpImmune) riders.fpImmune = true;
    if (s.drainsHP || s.drainsMP) riders.drains = { hp: !!s.drainsHP, mp: !!s.drainsMP };
    if (s.killCondition?.ailment && s.killCondition.ailment !== "none" && s.killCondition.rate > 0) {
      riders.killCondition = { ailment: s.killCondition.ailment, rate: s.killCondition.rate };
    }
    // Pinhole (p.106). Two flags rather than one, because the printed sentence names
    // resistance and dodge separately and they are consumed at two different points in
    // resolveAttack — halving only one is the likely half-fix.
    if (s.halvesTargetResist) riders.halvesTargetResist = true;
    if (s.halvesTargetDodge) riders.halvesTargetDodge = true;
    if (s.weakensPhys) riders.weakensPhys = true;
    return Object.keys(riders).length ? riders : null;
  }

  // Post pending-attack cards; damage applied later via Dodge/Apply buttons.
  async _postPendingAttacks(attacker, powerResult, checkMessageId) {
    const { postAttacksToTargets, resolveTargets } = await import("../helpers/combat.mjs");
    await postAttacksToTargets({
      attacker,
      targets: resolveTargets(attacker, this.system.targets),
      rawPower: powerResult.total,
      element: this.system.element,
      isPhysical: this.isPhysicalSkill,
      isCritical: powerResult.isCritical,
      skillName: this.name,
      checkMessageId,
      ailmentType: this.system.ailment?.type ?? "none",
      ailmentRate: this.system.ailment?.rate ?? 0,
      riders: this.attackRiders
    });
  }

  // Use a consumable: heal, cure, revive, or attack. Charge spent only if an effect applies.
  async useConsumable(options = {}) {
    if (this._consumableBusy) return;
    this._consumableBusy = true;
    try { return await this._executeConsumable(options); }
    finally { this._consumableBusy = false; }
  }

  async _executeConsumable({ targets: suppliedTargets, relayed = false, parts = null, requestMulti = false, eligibilityTN = null, predivisionFate = 0, continuation = false } = {}) {
    const actor = this.parent;
    if (!actor) return;
    if (this.type !== "consumable") return;
    const sys = this.system;

    const grenadeItem = sys.consumableType === "grenade";
    const grenadeEscape = grenadeItem && sys.specialEffect === "escape";
    const isAttackItem = sys.attackPower > 0 || (!!sys.attackElement && sys.attackElement !== "none");
    if (parts === null && requestMulti && foundry.applications.api?.DialogV2 && sys.consumableType !== "ammo") {
      const { promptItemMultiAction } = await import("../helpers/gear.mjs");
      const choice = await promptItemMultiAction(actor, this);
      if (!choice) return;
      ({ parts, eligibilityTN, predivisionFate } = choice);
    }
    parts ??= 1;
    const { canUseFate } = await import("../helpers/fate.mjs");
    const { multiActionPlan, multiActionTn } = await import("../helpers/checks.mjs");
    if (!Number.isInteger(predivisionFate) || predivisionFate < 0 || (predivisionFate > 0 && !canUseFate(actor))
      || predivisionFate * CONFIG.SMT.fate.cost > (actor.system.fatePoints?.value ?? 0)) return;
    if (!Number.isInteger(parts) || parts < 1 || parts > 3 || (!grenadeItem && parts === 1 && predivisionFate > 0)) return;

    if (!relayed && !game.user.isGM) {
      const { getTokenUuid } = await import("../helpers/combat.mjs");
      const { runRelayed } = await import("../helpers/socket.mjs");
      return runRelayed("useConsumable", { actorTokenUuid: getTokenUuid(actor) ?? actor.id, itemId: this.id,
        targetTokenUuids: Array.from(game.user.targets).map(token => token.document?.uuid ?? token.uuid), parts, predivisionFate });
    }
    if (!grenadeItem && parts > 1 && eligibilityTN === null) {
      const { promptItemEligibilityTN } = await import("../helpers/gear.mjs");
      eligibilityTN = await promptItemEligibilityTN(this);
      if (eligibilityTN === null) return;
    }
    if (parts > 1 && !grenadeItem && (!game.user.isGM || !Number.isFinite(eligibilityTN) || eligibilityTN < 0)) return;
    const { applyStunHitCap } = await import("../helpers/combat.mjs");
    const boostedTN = (grenadeItem ? actor.system.agilityTN : eligibilityTN ?? 0) + predivisionFate * CONFIG.SMT.fate.boostTN;
    const eligibleTN = grenadeItem && isAttackItem ? applyStunHitCap(actor, boostedTN) : boostedTN;
    if (parts > Math.max(1, multiActionPlan(eligibleTN).actions)) return;
    if (sys.consumableType === "ammo") {
      const { reloadWeapon } = await import("../helpers/gear.mjs");
      return reloadWeapon(actor, actor.items.find(item => item.type === "gear" && item.system.gearType === "weapon-ranged" && item.system.equipped));
    }
    if ((["demon", "npc"].includes(actor.type) && !actor.system.isBoss && !actor.getFlag?.("smt-rpg", "canUseItems"))
      || (sys.consumableType === "grenade" && actor.type !== "human")) {
      ui.notifications.warn(game.i18n.localize("SMT.Warnings.ItemClass")); return;
    }

    if (sys.quantity <= 0) {
      ui.notifications.warn(game.i18n.localize("SMT.Warnings.NoItems"));
      return;
    }

    const { resolveTargets } = await import("../helpers/combat.mjs");
    const { validateAttackTargets } = await import("../helpers/tactical-grid.mjs");
    const manual = suppliedTargets ?? Array.from(game.user.targets);
    const attackTargets = isAttackItem ? validateAttackTargets(actor,
      sys.attackAll ? resolveTargets(actor, "All Foes") : manual.slice(0, 1), { kind: sys.consumableType === "grenade" ? "ranged" : "magic" }) : [];
    const target = manual[0]?.actor ?? actor;
    const reviveTarget = sys.revive ? target : null;

    // At least one effect must apply before spending a charge; revive only on a downed target.
    const willHeal = sys.healFull || sys.healFullHP || sys.healFullMP || sys.healHP > 0 || sys.healMP > 0;
    const willCure = sys.curesAilment && sys.curesAilment !== "none";
    const willRevive = sys.revive && reviveTarget && (reviveTarget.system.hp.value <= 0 || reviveTarget.system.deathAilment);
    const special = sys.specialEffect && sys.specialEffect !== "none";
    const barrier = sys.barrier && sys.barrier !== "none";
    const dispel = sys.buffEffect === "dekaja";
    const allies = (sys.healAllAllies || barrier) ? await this._getAllyTargets(actor) : [];
    const dispelTargets = dispel ? validateAttackTargets(actor, resolveTargets(actor, "All Foes"), { kind: "magic" }) : [];
    const noLegalTargets = isAttackItem ? !attackTargets.length : sys.healAllAllies || barrier ? !allies.length : dispel ? !dispelTargets.length
      : !validateAttackTargets(actor, manual.length ? manual.slice(0, 1)
        : [actor.token?.object ?? actor.getActiveTokens?.()[0] ?? { actor }], { kind: "magic" }).length;
    if (noLegalTargets) { ui.notifications.warn(game.i18n.localize("SMT.Warnings.NoTargets")); return; }
    if (!willHeal && !willCure && !willRevive && !isAttackItem && !special && !barrier && !dispel) {
      ui.notifications.warn(game.i18n.localize("SMT.Warnings.NoEffect"));
      return;
    }

    if ((isAttackItem && !attackTargets.length) || (sys.specialEffect === "analyze" && !manual.length)) {
      ui.notifications.warn(game.i18n.localize("SMT.Warnings.NoTargets")); return;
    }
    if (sys.specialEffect === "analyze" && target.system.isBoss) {
      ui.notifications.warn(game.i18n.localize("SMT.ItemEffect.BossImmune")); return;
    }
    if (sys.specialEffect === "escape" && game.combat?.combatants.some(c => c.actor?.system?.isBoss)) {
      ui.notifications.warn(game.i18n.localize("SMT.ItemEffect.BossImmune")); return;
    }
    if (continuation) {
      if (!actor.canAct()) return;
    } else if (!await actor.spendAction({ label: this.name, fateCost: predivisionFate * CONFIG.SMT.fate.cost })) return;

    if (!sys.reusable) {
      await this.update({ "system.quantity": sys.quantity - 1 });
    }

    const results = [];

    if (sys.statIncrease && sys.statIncrease !== "none") {
      const value = target._source?.system?.[sys.statIncrease] ?? target.system[sys.statIncrease];
      await target.update({ [`system.${sys.statIncrease}`]: Math.min(CONFIG.SMT.creation.maxStat, value + sys.statIncreaseAmount) });
    }

    // Revival lands first, so a revive-and-restore item heals the character it raised.
    if (willRevive) {
      const newHp = sys.reviveFull ? reviveTarget.system.hp.max : 1;
      await reviveTarget.update({ "system.hp.value": newHp, "system.deathAilment": false });
      results.push(`${reviveTarget.name}: ${game.i18n.localize("SMT.Revived")} (${newHp} HP)`);
    }

    if (willHeal) {
      if (sys.healAllAllies) {
        for (const ally of allies) {
          results.push(await this._applyHealing(ally, sys));
        }
      } else {
        results.push(await this._applyHealing(target, sys));
      }
    }

    if (willCure) {
      if (sys.healAllAllies) {
        for (const ally of allies) {
          await this._applyAilmentCure(ally, sys.curesAilment);
          results.push(`${ally.name}: ${game.i18n.localize("SMT.AilmentCured")}`);
        }
      } else {
        await this._applyAilmentCure(target, sys.curesAilment);
        results.push(`${target.name}: ${game.i18n.localize("SMT.AilmentCured")}`);
      }
    }

    if (special) {
      if (sys.specialEffect === "muscle") {
        let roll = await new Roll("1d10").evaluate();
        const { settleFateRoll } = await import("../helpers/fate.mjs");
        ({ roll } = await settleFateRoll(actor, roll, { label: this.name, formula: "1d10" }));
        const effect = CONFIG.SMT.muscleDrink[roll.total];
        results.push(await this._applyHealing(target, effect));
        if (effect.ailment) {
          const { inflictAilment } = await import("../helpers/combat.mjs");
          await inflictAilment(target, effect.ailment);
        }
        if (effect.curse) await target.update({ "system.curseAilment": true });
        results.push(game.i18n.format("SMT.ItemEffect.MuscleResult", { roll: roll.total }));
      } else if (sys.specialEffect === "escape") {
        const { escapeParty } = await import("../helpers/flee.mjs");
        // p.114: grenades use Agility checks. Smoke (p.118) changes their
        // effect to escape; ordinary Smoke Balls still succeed automatically.
        let succeeds = !grenadeEscape;
        if (grenadeEscape) for (let part = 0; part < parts; part++) {
          if (part > 0) {
            if (!actor.canAct() || this.system.quantity <= 0) break;
            if (!sys.reusable) await this.update({ "system.quantity": this.system.quantity - 1 });
          }
          const check = await actor.rollPercentile(multiActionTn(eligibleTN, parts), this.name);
          if (check.isSuccess) { succeeds = true; break; }
        }
        if (succeeds) await escapeParty(actor);
      } else if (sys.specialEffect === "analyze") {
        // Publish only the information the item reveals, without changing ownership.
        results.push(game.i18n.format("SMT.ItemEffect.Information", { name: target.name,
          hp: target.system.hp.value, mp: target.system.mp.value,
          affinities: Object.entries(target.system.affinities).map(([element, rating]) => `${game.i18n.localize(CONFIG.SMT.elements[element])}: ${game.i18n.localize(CONFIG.SMT.affinityRatings[rating] ?? rating)}`).join(", ") }));
      } else {
        const { applyExplorationEffect } = await import("../helpers/exploration-effects.mjs");
        await applyExplorationEffect(actor, sys.specialEffect);
      }
    }
    if (barrier) {
      const { applyBarrier } = await import("../helpers/effects.mjs");
      for (const ally of allies) await applyBarrier(ally, sys.barrier, { round: game.combat?.started ? game.combat.round : null });
    }
    if (dispel) {
      const { clearBuffGroup } = await import("../helpers/effects.mjs");
      for (const token of dispelTargets) await clearBuffGroup(token.actor, "kaja");
    }

    // Attack item (Rock): base magical power + item potency.
    if (isAttackItem) {
      const { startAttackSequence } = await import("../helpers/combat-sequence.mjs");
      const grenade = sys.consumableType === "grenade";
      const baseMagPower = grenade ? actor.system.agilityTotal : actor.system.baseMagicalPower;
      // Item Pro (p.110): "When using items, add 1d10 to the power roll." Its own
      // registry kind, not the physical/magical powerDie — an item is neither, so
      // reusing that scope would have handed the die to every spell as well.
      const { itemPowerDice } = await import("../helpers/passives.mjs");
      const extraDice = itemPowerDice(actor.items.filter(i => i.type === "skill"),
        CONFIG.SMT.passiveEffects).join("+");
      await startAttackSequence({
        actor,
        targets: attackTargets,
        tn: grenade ? multiActionTn(eligibleTN, parts) : 100,
        parts,
        consumableId: this.id,
        autoSuccess: !grenade,
        hasPowerRoll: sys.attackPower > 0,
        basePower: baseMagPower,
        skillPower: sys.attackPower,
        extraDice,
        itemMode: true,
        targetsString: sys.attackAll ? "All Foes" : "1",
        element: sys.attackElement,
        isPhysical: grenade,
        label: this.name,
        ailmentType: sys.attackAilment?.type ?? "none",
        ailmentRate: sys.attackAilment?.rate ?? 0,
        riders: { killCondition: sys.killCondition, fractional: { kind: sys.fractionalHP },
          fpImmune: sys.fpImmune, bossImmune: sys.bossImmune }
      });
      return;
    }

    const content = await foundry.applications.handlebars.renderTemplate(
      "systems/smt-rpg/templates/chat/item-use.hbs",
      { itemName: this.name, userName: actor.name, results, effect: sys.effect }
    );
    await ChatMessage.create({
      speaker: ChatMessage.getSpeaker({ actor }),
      content
    });
    if (grenadeEscape) return;
    for (let part = 1; part < parts; part++) {
      await this._executeConsumable({ targets: manual, relayed: true, parts: 1, continuation: true });
    }
  }

  // "All allies" for a party consumable: user + same-disposition tokens, deduped by actor id.
  async _getAllyTargets(actor) {
    const { getAutoTargets } = await import("../helpers/combat.mjs");
    const allyActors = getAutoTargets(actor, "All Allies")
      .map(token => token.actor)
      .filter(Boolean);

    const seen = new Set();
    const out = [];
    for (const a of [actor, ...allyActors]) {
      if (!seen.has(a.id)) {
        seen.add(a.id);
        out.push(a);
      }
    }
    const { validateAttackTargets } = await import("../helpers/tactical-grid.mjs");
    const tokens = out.map(ally => ally.token?.object ?? ally.getActiveTokens?.()[0] ?? { actor: ally });
    return validateAttackTargets(actor, tokens, { kind: "magic" }).map(token => token.actor);
  }

  // Apply HP/MP healing in a single update. Returns a per-target card line.
  async _applyHealing(target, sys) {
    // Healing restores the living; a dead character needs revival first (p.67-68).
    if (target.system.deathAilment || target.system.hp.value <= 0) {
      return `${target.name}: ${game.i18n.localize("SMT.HealNoEffectDead")}`;
    }
    let hpHealed = 0, mpHealed = 0;
    const update = {};
    if (sys.healFull || sys.healFullHP || sys.healHP > 0) {
      const hpAmount = sys.healFull || sys.healFullHP ? target.system.hp.max : sys.healHP;
      const newHp = Math.min(target.system.hp.value + hpAmount, target.system.hp.max);
      hpHealed = newHp - target.system.hp.value;
      update["system.hp.value"] = newHp;
    }
    if (sys.healFull || sys.healFullMP || sys.healMP > 0) {
      const mpAmount = sys.healFull || sys.healFullMP ? target.system.mp.max : sys.healMP;
      const newMp = Math.min(target.system.mp.value + mpAmount, target.system.mp.max);
      mpHealed = newMp - target.system.mp.value;
      update["system.mp.value"] = newMp;
    }
    if (Object.keys(update).length) await target.update(update);
    const parts = [];
    if (hpHealed > 0) parts.push(`+${hpHealed} HP`);
    if (mpHealed > 0) parts.push(`+${mpHealed} MP`);
    return `${target.name}: ${parts.join(", ") || game.i18n.localize("SMT.FullHP")}`;
  }

  async _applyAilmentCure(target, curesAilment) {
    const current = target.system.ailment;
    const { curesCurrent } = await import("../helpers/recovery.mjs");
    if (curesCurrent(curesAilment, current)) {
      await target.update({ "system.ailment": "none", "system.ailmentSaveFailed": false });
    }
  }
}

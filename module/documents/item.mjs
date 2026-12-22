import { isMuteSealed } from "../helpers/ailments.mjs";
import { gearHoldRefusal } from "../helpers/gear.mjs";
import { formatText, htmlText } from "../helpers/text.mjs";
import { warnActing } from "../helpers/notify.mjs";
import { checkedUpdate, WriteRefused } from "../helpers/write-check.mjs";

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

// Runs checked writes for one use: a refused one answers false, and the acting user is
// warned once however many are refused.
function refusalGuard(actor) {
  let told = false;
  return async write => {
    try { await write(); return true; }
    catch (error) {
      if (!(error instanceof WriteRefused)) throw error;
      if (!told) { told = true; warnActing(actor, "SMT.Write.Refused"); }
      return false;
    }
  };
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
  // A receipt the actor did not keep vetoes the deletion, so a retried award cannot
  // grant the item a second time.
  async _preDelete(options, user) {
    const allowed = await super._preDelete(options, user);
    if (allowed === false) return false;
    const receipt = this.getFlag("smt-rpg", "rewardLootReceipt"), actor = this.parent;
    const { checkedUpdate, WriteRefused } = await import("../helpers/write-check.mjs");
    const retire = async update => {
      try { await checkedUpdate(actor, update); return true; }
      catch (error) {
        if (!(error instanceof WriteRefused)) throw error;
        warnActing(actor, "SMT.Write.Refused"); return false;
      }
    };
    const recorded = actor?.getFlag("smt-rpg", "rewardLootPayments");
    if (actor && typeof receipt === "string" && /^[A-Za-z0-9_-]+:\d+$/.test(receipt)
        && !(Array.isArray(recorded) && recorded.includes(receipt))
        && !actor.getFlag("smt-rpg", "rewardLootRetired")?.[receipt]) {
      if (!await retire({ [`flags.smt-rpg.rewardLootRetired.${receipt}`]: true })) return false;
    }
    const gift = this.getFlag("smt-rpg", "levelEventGift");
    if (actor && typeof gift === "string" && /^[A-Za-z0-9_-]+$/.test(gift)
        && !actor.getFlag("smt-rpg", "levelEventGiftsRetired")?.[gift]) {
      if (!await retire({ [`flags.smt-rpg.levelEventGiftsRetired.${gift}`]: true })) return false;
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

  // Whether the skill's check is skipped. Double Tap (p.106) activates automatically,
  // but its Shoot actions still roll AG and "may be multi-actioned".
  get autoSucceedsCheck() {
    return !!this.system.autoSuccess && !this.isRangedSkill;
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
  // the grant is a number the printed rows state ("Gain two actions this round"), so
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

  // Main skill use flow: pay cost -> check -> power roll -> pending attacks. An HP cost
  // holds the action in flight from its payment (p.58); the hold ends with the use. Only
  // a use that paid releases it, and only its own: another action's hold stays.
  async use(options = {}) {
    const payment = { paid: false, holdId: null };
    try { return await this.#use(options, payment); }
    finally { if (payment.paid) await this.parent?.releaseAction?.(payment.holdId); }
  }

  async #use({ targetTokens = null } = {}, payment = {}) {
    const actor = this.parent;
    if (!actor) return;
    // This is the skill path. A consumable has its own; gear and a Magatama are not used.
    if (this.type === "consumable") return this.useConsumable(targetTokens ? { targets: targetTokens } : {});
    if (this.type !== "skill") return;

    // Recovery writes other actors' resources. Relay the entire operation before
    // spending, then let the GM validate the skill and pay exactly once.
    if (!game.user.isGM && (this.isHealSkill || this.name.trim().toLowerCase() === "makatora")) {
      const { getTokenUuid, resolveTargets } = await import("../helpers/combat.mjs");
      const { runRelayed } = await import("../helpers/socket.mjs");
      const targets = resolveTargets(actor, this.system.targets);
      if (!targets.length) { warnActing(actor, "SMT.Warnings.NoTargets"); return; }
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
      warnActing(actor, "SMT.Warnings.PassiveSkill");
      return;
    }

    // Talk validates its own target/window before spending an action.
    if (this.isTalkSkill) return this._talk(actor);

    // Mute seals magic (p.66); checked before cost so a blocked cast never burns MP.
    if (this.isMagicSkill && actor.system.ailment === "mute") {
      warnActing(actor, "SMT.Warnings.Muted");
      return;
    }

    // An escape needs a combat to leave and no boss in it; refused before any cost.
    if (this.isEscapeSkill) {
      if (!game.combat?.started) { warnActing(actor, "SMT.Flee.NotInCombat"); return; }
      if (game.combat.combatants.some(c => c.actor?.system?.isBoss)) {
        warnActing(actor, "SMT.Flee.EscapeSkillBoss"); return;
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
      warnActing(actor, "SMT.Warnings.BossSkill"); return;
    }
    const { bossSkillPlan, executeBossSkill, bossSkillAllowed } = await import("../helpers/boss-skills.mjs");
    if (!bossSkillAllowed(actor, this)) { warnActing(actor, "SMT.Warnings.NoahElement"); return; }
    const bossPlan = await bossSkillPlan(actor, this.name);
    if (bossPlan?.blocked) { warnActing(actor, "SMT.Warnings.BossUnavailable"); return; }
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
      if (!targetTokens.length) { warnActing(actor, "SMT.Warnings.NoTargets"); return; }
    }

    const nonAttack = selfEffect || this.isHealSkill || this.system.analyzes || this.name.trim().toLowerCase() === "makatora";
    if (!(await actor.spendAction({ grants: this.system.grantsActions ?? 0, label: this.name, skill: this, dryRun: true }))) return;
    const { currentTurnKey } = await import("../helpers/combat-sequence.mjs");
    // Paid on the active GM's client, whose action lock and Fate queue every client shares.
    const { payAction } = await import("../helpers/combat.mjs");
    const pay = async ({ fateCost = 0, turnKey } = {}) => {
      payment.holdId ??= foundry.utils.randomID();
      const paid = await payAction(actor, { skill: this, label: this.name, fateCost, turnKey, holdId: payment.holdId });
      if (paid) payment.paid = true;
      return paid;
    };
    let preparedPlan = null;
    if (!nonAttack) {
      const { prepareAttackPlan } = await import("../helpers/combat-sequence.mjs");
      const { applyStunHitCap } = await import("../helpers/combat.mjs");
      const { peekSetupBonuses } = await import("../helpers/effects.mjs");
      const baseTN = this.system.customTN ? this.system.tn : this.isRangedSkill ? actor.system.rangedWeapon.tn : actor.system[this.system.checkStat + "TN"];
      preparedPlan = await prepareAttackPlan(actor, applyStunHitCap(actor, baseTN + peekSetupBonuses(actor, this.name)), {
        label: this.name, autoSuccess: this.autoSucceedsCheck, noMultiAction: this.system.noMultiAction, pay
      });
      if (!preparedPlan) return;
    }
    const origin = preparedPlan?.turnKey ?? currentTurnKey();

    // The action budget (p.63) is checked first of the three deductions, because it is
    // the only one whose refusal must cost nothing at all: a skill declined for having
    // no action left this turn has not been used, so it must not burn a once-per-combat
    // use, MP, or a Poison tick. Press skills bank their grant (p.96) in the same
    // write, since "they cost one action to apply" — the grant and the charge are one
    // transaction, and splitting them lets a failed update hand out free actions.
    // An attack's action is paid by its plan above, together with the plan's own Fate.
    if (nonAttack && !(await pay({ turnKey: origin }))) return;
    // The action was paid by a character able to act, so no HP left now is its own cost's doing (p.58).
    const lethalCost = nonAttack && this.system.cost?.resource === "hp" && actor.system.hp.value <= 0;
    // Before the Conception: a skill that is not passive or talk shows the true form
    // (p.270), once its action is spent; a refused or cancelled use reveals nothing.
    { const { revealTrueForm } = await import("../helpers/pre-conception.mjs"); await revealTrueForm(actor, this); }
    if (nonAttack) {
      const { offerHimorogiBless } = await import("../helpers/reason.mjs");
      if (await offerHimorogiBless(this.name, { actor, item: this })) {
        const grants = this.system.grantsActions ?? 0;
        if (grants && actor.system.actionLedger?.key) await refusalGuard(actor)(() => checkedUpdate(actor, {
          "system.actionLedger.granted": Math.max(0, (actor.system.actionLedger.granted ?? 0) - grants)
        }));
        return;
      }
      // The reaction prompt can outlive the turn; a skill whose turn passed does not resolve.
      if (currentTurnKey() !== origin) { warnActing(actor, "SMT.Combat.ActionTurnPassed"); return; }
      // Nor does one whose caster can no longer act, unless its own HP cost took the last HP.
      if (!actor.canAct({ lethalCost })) { warnActing(actor, "SMT.Warnings.ActionUnavailable"); return; }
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
      if (target) await refusalGuard(actor)(() => checkedUpdate(target, { "system.mp.value": Math.min(target.system.mp.max, target.system.mp.value + CONFIG.SMT.makatora.recoveryMP) }));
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
    // no check is needed" — the contest is the power roll plus the user's level against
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
      tn: plan.tn, parts, hasPowerRoll: this.hasPowerRoll, turnKey: plan.turnKey ?? null,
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
  // rolled once and applied to every target (one card for the whole group, not one per ally).
  async _heal(actor, targetTokens = null) {
    const { resolveTargets } = await import("../helpers/combat.mjs");
    const targets = targetTokens ?? resolveTargets(actor, this.system.targets);
    if (!targets.length) {
      warnActing(actor, "SMT.Warnings.NoTargets");
      return;
    }
    // The paid action's turn and caster, taken before the power roll's Fate prompt.
    const stillCasting = await this._castingCheck(actor);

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
        `${this.name} — ${game.i18n.localize("SMT.Power")}`, false, actor.system.magicalPowerBonusDice ?? "",
        1, 1, stillCasting.rollOptions
      );
      if (powerResult.expired) { warnActing(actor, "SMT.Combat.ActionTurnPassed"); return; }
      if (!stillCasting()) return;
      heal = Math.max(0, Math.floor(powerResult.total));
    }

    const lines = [];
    const applied = refusalGuard(actor);
    for (const token of targets) {
      const t = token.actor;
      if (!t) continue;
      const update = {};
      // A target's lines are kept only once its write lands.
      const mark = lines.length;
      const before = t.system.hp.value;
      if ((before <= 0 || t.system.deathAilment) && !plan.revives) continue;

      // Revival first: a dead target has to come back before anything restores it (p.100).
      if (plan.revives && (before <= 0 || t.system.deathAilment)) {
        update["system.deathAilment"] = false;
        update["system.hp.value"] = plan.reviveFull ? t.system.hp.max : 0;
        lines.push(formatText("SMT.Heal.Revived", {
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
        lines.push(formatText("SMT.Heal.Line", { name: t.name, amount: restored }));
      }

      // Cures are named ailments, not "whatever is there" — Patra cannot lift Poison.
      if (curesCurrent(this.system.curesAilment, t.system.ailment)) {
        const label = game.i18n.localize(CONFIG.SMT.ailments[t.system.ailment] ?? t.system.ailment);
        update["system.ailment"] = "none";
        update["system.ailmentSaveFailed"] = false;
        lines.push(formatText("SMT.Heal.Cured", { name: t.name, ailment: label }));
      }

      if (CONFIG.SMT.debug) console.log("smt-rpg | Recovery", {
        healer: actor.name, target: t.name, plan, rolled: heal, update
      });
      if (Object.keys(update).length && !(await applied(() => checkedUpdate(t, update)))) lines.length = mark;
    }

    // Recarmdra (p.100): the caster pays for it afterwards.
    if (plan.selfKO && await applied(() => checkedUpdate(actor, { "system.hp.value": 0, "system.deathAilment": true }))) {
      lines.push(formatText("SMT.Heal.SelfKO", { name: actor.name }));
    }

    // A recovery skill that applied nothing says so. Patra on an ally carrying no
    // Restrain/Sleep/Panic, Recarm on someone still standing, Mediarahan on a party
    // already at full all legitimately do nothing, and an intro card with no result
    // after it would look like a broken skill.
    if (!lines.length) lines.push(formatText("SMT.Heal.NoEffect", { name: this.name }));

    await ChatMessage.create({
      speaker: ChatMessage.getSpeaker({ actor }),
      content: `<div class="smt-roll effect-notice"><p>${lines.join("<br>")}</p></div>`
    });
  }

  // Pay this skill's cost again for a later part of a multi-action (p.59: "the cost
  // must be paid for each time it is used"). Returns false when it cannot be paid,
  // which ends the multi-action rather than granting a free repeat (p.60).
  async _payCostAgain(actor, { turnKey = "" } = {}) {
    if (!actor.canAct()) return false;
    if (!(await actor.spendSkillUse(this, { dryRun: true }))) return false;
    const cost = this.system.cost;
    const paysCost = cost.resource !== "none" && cost.value > 0;
    const affordable = () => !paysCost || actor.system[cost.resource].value >= cost.value;
    if (!affordable()) {
      warnActing(actor, "SMT.Warnings.MultiActionCost", { resource: cost.resource.toUpperCase(), cost: cost.value });
      return false;
    }
    // Each further part is an action of its own (p.59), so Poison, Curse and Panic
    // (p.66-67) apply to it like the first part, and in the same order: before the
    // cost, which may then take HP to exactly 0 and still use the skill ("you die
    // after using the skill", p.58). A part Panic replaces costs nothing.
    const { takeActionAilments } = await import("../helpers/effects.mjs");
    if (!(await takeActionAilments(actor, { turnKey })) || !affordable()) return false;
    const update = {};
    const resourcePath = "system." + cost.resource + ".value";
    const before = paysCost ? actor.system[cost.resource].value : null;
    if (paysCost) update[resourcePath] = before - cost.value;
    const limit = this.system.useLimit;
    let key = null, priorUses;
    if (limit && limit.period !== "none") {
      const { ledgerKey } = await import("../helpers/uses.mjs");
      key = ledgerKey(limit.period, this.name);
      priorUses = actor.system.useLedger?.[key];
      update["system.useLedger"] = { ...actor.system.useLedger, [key]: (priorUses ?? 0) + 1 };
    }
    if (!Object.keys(update).length) return true;
    // An unpaid part does not run: a refused cost, or one whose turn passed while it was
    // written, gives back whatever of it landed.
    const { checkedUpdate, deletion, landed, WriteRefused } = await import("../helpers/write-check.mjs");
    const { currentTurnKey } = await import("../helpers/combat-sequence.mjs");
    const giveBack = async () => {
      const back = {};
      if (paysCost && landed(actor, { [resourcePath]: update[resourcePath] })) back[resourcePath] = before;
      if (key && actor.system.useLedger?.[key] === (priorUses ?? 0) + 1) {
        if (priorUses === undefined) Object.assign(back, deletion(`system.useLedger.${key}`));
        else back[`system.useLedger.${key}`] = priorUses;
      }
      if (Object.keys(back).length) await checkedUpdate(actor, back).catch(undo => console.error("smt-rpg | repeat cost refund failed", undo));
    };
    try { await checkedUpdate(actor, update); }
    catch (error) {
      if (!(error instanceof WriteRefused)) throw error;
      await giveBack();
      warnActing(actor, "SMT.Write.Refused");
      return false;
    }
    if (turnKey && currentTurnKey() !== turnKey) {
      await giveBack();
      warnActing(actor, "SMT.Combat.ActionTurnPassed");
      return false;
    }
    return true;
  }

  // True when a firearm is equipped and has at least one round chambered (p.63).
  _readyRangedWeapon(actor) {
    const rw = actor.system.rangedWeapon;
    const weapon = actor.items.find(i => i.type === "gear" && i.system.gearType === "weapon-ranged" && i.system.equipped);
    if (!rw || !weapon) {
      warnActing(actor, "SMT.Warnings.NoRangedWeapon");
      return false;
    }
    if (weapon.system.ammo.value <= 0) {
      warnActing(actor, "SMT.Warnings.NoAmmo");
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
      tn: plan.tn, parts, hasPowerRoll: true, turnKey: plan.turnKey ?? null,
      basePower: rw.power, skillPower: this.system.power, element: "phys", isPhysical: true,
      targetsString: this.system.targets, riders: this.attackRiders,
      // Pinhole is a physical attack (p.106): Might widens its critical (p.110).
      treatedAsPhysical: !!this.system.treatedAsPhysical,
      hasMight: !!this.system.treatedAsPhysical && !!actor.system.hasMightPassive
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
    if (!(await refusalGuard(actor)(() => checkedUpdate(actor, { "system.focusReady": true })))) return;

    const { postEffectNotice } = await import("../helpers/effects.mjs");
    await postEffectNotice(actor, game.i18n.format("SMT.Focus.Ready", { name: actor.name }));
  }

  // Analyze (p.102): "Make a power roll, adding the user's level to the roll. If this
  // roll is equal to or higher than the target demon's level, learn all info in their
  // statblock. This skill cannot be used on Bosses."
  //
  // The boss refusal is checked before the roll, because a roll that then reports
  // nothing still tells the table something — that a roll was worth making. It is
  // absolute, not a harder threshold.
  // A recovery or Analyze resolves in the turn its action was paid in, by a caster still
  // able to act (an HP cost that took the last HP excepted, p.58). Returns a check that
  // warns and answers false once either has changed; its rollOptions tie a power roll's
  // Fate prompt to that turn.
  async _castingCheck(actor) {
    const { currentTurnKey } = await import("../helpers/combat-sequence.mjs");
    const origin = currentTurnKey();
    const lethalCost = this.system.cost?.resource === "hp" && actor.system.hp.value <= 0;
    const check = () => {
      if (currentTurnKey() !== origin) { warnActing(actor, "SMT.Combat.ActionTurnPassed"); return false; }
      // The unchanged turn already says whose it is; this asks only whether the caster can still act.
      if (!actor.canAct({ reaction: true, lethalCost })) { warnActing(actor, "SMT.Warnings.ActionUnavailable"); return false; }
      return true;
    };
    check.rollOptions = origin ? { validity: { turnKey: origin } } : {};
    return check;
  }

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
      const stillCasting = await this._castingCheck(actor);
      const powerResult = await actor.rollPower(
        0, this.system.power, `${this.name} — ${game.i18n.localize("SMT.Power")}`, false, "", 1, 1, stillCasting.rollOptions
      );
      if (powerResult.expired) { warnActing(actor, "SMT.Combat.ActionTurnPassed"); return; }
      if (!stillCasting()) return;
      const outcome = analyzeOutcome({
        roll: powerResult.total,
        userLevel: actor.system.level,
        targetLevel: target.system.level,
        targetIsBoss: false
      });
      success = outcome.success;
      content = formatText(success ? "SMT.Analyze.Success" : "SMT.Analyze.Failed", {
        name: target.name, total: outcome.total, level: target.system.level
      });
    } else {
      const tn = this.system.customTN ? this.system.tn : actor.system[this.system.checkStat + "TN"];
      success = (await actor.rollPercentile(tn, this.name)).isSuccess;
      content = formatText(success ? "SMT.Analyze.CheckSuccess" : "SMT.Analyze.CheckFailed", { name: target.name });
    }
    // Success is read access, not a copy: the statblock goes to chat, where the user
    // who analyzed can read it, and no ownership is granted.
    if (success) content += `<br>${analyzeReport(target)}`;
    await ChatMessage.create({
      speaker: ChatMessage.getSpeaker({ actor }),
      content: `<div class="smt-roll effect-notice"><p>${content}</p></div>`
    });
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
    // resolveAttack, and both must be halved.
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

  async _executeConsumable({ targets: suppliedTargets, relayed = false, parts = null, requestMulti = false, predivisionFate = 0, continuation = false } = {}) {
    const actor = this.parent;
    if (!actor) return;
    if (this.type !== "consumable") return;
    const sys = this.system;

    const grenadeItem = sys.consumableType === "grenade";
    const grenadeEscape = grenadeItem && sys.specialEffect === "escape";
    const isAttackItem = sys.attackPower > 0 || (!!sys.attackElement && sys.attackElement !== "none");
    // v1.2 p.114: "Items may not be used in multi-actions." Grenades are Weapon gear
    // (p.114, "Grenade category weapons"), so only they plan one.
    if ((Number.isInteger(parts) && parts > 1) || requestMulti) {
      if (!grenadeItem) { warnActing(actor, "SMT.ItemMulti.NotAllowed"); return; }
    }
    if (parts === null && requestMulti && foundry.applications.api?.DialogV2) {
      const { promptItemMultiAction } = await import("../helpers/gear.mjs");
      const choice = await promptItemMultiAction(actor, this);
      if (!choice) return;
      ({ parts, predivisionFate } = choice);
    }
    parts ??= 1;
    const { canUseFate } = await import("../helpers/fate.mjs");
    const { multiActionPlan, multiActionTn } = await import("../helpers/checks.mjs");
    if (!Number.isInteger(predivisionFate) || predivisionFate < 0 || (predivisionFate > 0 && !canUseFate(actor))
      || predivisionFate * CONFIG.SMT.fate.cost > (actor.system.fatePoints?.value ?? 0)) return;
    if (!Number.isInteger(parts) || parts < 1 || parts > 3 || (!grenadeItem && (parts > 1 || predivisionFate > 0))) return;

    if (!relayed && !game.user.isGM) {
      const { getTokenUuid } = await import("../helpers/combat.mjs");
      const { runRelayed } = await import("../helpers/socket.mjs");
      return runRelayed("useConsumable", { actorTokenUuid: getTokenUuid(actor) ?? actor.id, itemId: this.id,
        targetTokenUuids: Array.from(game.user.targets).map(token => token.document?.uuid ?? token.uuid), parts, predivisionFate });
    }
    const { applyStunHitCap } = await import("../helpers/combat.mjs");
    const boostedTN = (grenadeItem ? actor.system.agilityTN : 0) + predivisionFate * CONFIG.SMT.fate.boostTN;
    const eligibleTN = grenadeItem && isAttackItem ? applyStunHitCap(actor, boostedTN) : boostedTN;
    if (parts > Math.max(1, multiActionPlan(eligibleTN).actions)) return;
    if (sys.consumableType === "ammo") {
      const { reloadWeapon } = await import("../helpers/gear.mjs");
      return reloadWeapon(actor, actor.items.find(item => item.type === "gear" && item.system.gearType === "weapon-ranged" && item.system.equipped));
    }
    if ((["demon", "npc"].includes(actor.type) && !actor.system.isBoss && !actor.getFlag?.("smt-rpg", "canUseItems"))
      || (sys.consumableType === "grenade" && actor.type !== "human")) {
      warnActing(actor, "SMT.Warnings.ItemClass"); return;
    }

    if (sys.quantity <= 0) {
      warnActing(actor, "SMT.Warnings.NoItems");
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
    // An Incense raises a stat; one already at the cap gains nothing.
    const raiseStat = sys.statIncrease && sys.statIncrease !== "none" ? sys.statIncrease : null;
    const raiseFrom = raiseStat ? Number(target._source?.system?.[raiseStat] ?? target.system[raiseStat]) || 0 : 0;
    const willRaise = !!raiseStat && sys.statIncreaseAmount > 0 && raiseFrom < CONFIG.SMT.creation.maxStat;
    const allies = (sys.healAllAllies || barrier) ? await this._getAllyTargets(actor) : [];
    const dispelTargets = dispel ? validateAttackTargets(actor, resolveTargets(actor, "All Foes"), { kind: "magic" }) : [];
    const noLegalTargets = isAttackItem ? !attackTargets.length : sys.healAllAllies || barrier ? !allies.length : dispel ? !dispelTargets.length
      : !validateAttackTargets(actor, manual.length ? manual.slice(0, 1)
        : [actor.token?.object ?? actor.getActiveTokens?.()[0] ?? { actor }], { kind: "magic" }).length;
    if (noLegalTargets) { warnActing(actor, "SMT.Warnings.NoTargets"); return; }
    if (!willHeal && !willCure && !willRevive && !willRaise && !isAttackItem && !special && !barrier && !dispel) {
      warnActing(actor, "SMT.Warnings.NoEffect");
      return;
    }

    if ((isAttackItem && !attackTargets.length) || (sys.specialEffect === "analyze" && !manual.length)) {
      warnActing(actor, "SMT.Warnings.NoTargets"); return;
    }
    if (sys.specialEffect === "analyze" && target.system.isBoss) {
      warnActing(actor, "SMT.ItemEffect.BossImmune"); return;
    }
    // An escape item, like an escape skill, needs a started combat to leave.
    if (sys.specialEffect === "escape" && !game.combat?.started) {
      warnActing(actor, "SMT.Flee.NotInCombat"); return;
    }
    if (sys.specialEffect === "escape" && game.combat?.combatants.some(c => c.actor?.system?.isBoss)) {
      warnActing(actor, "SMT.ItemEffect.BossImmune"); return;
    }
    const { currentTurnKey } = await import("../helpers/combat-sequence.mjs");
    const startedOn = currentTurnKey();
    // The charge is part of the payment: a refused one applies nothing, and the action
    // it came with is given back. Its answer gives the charge back when the action's
    // turn passes during the write.
    const { checkedUpdate, WriteRefused } = await import("../helpers/write-check.mjs");
    const charge = async () => {
      if (sys.reusable) return true;
      try {
        await checkedUpdate(this, { "system.quantity": this.system.quantity - 1 });
        return () => checkedUpdate(this, { "system.quantity": this.system.quantity + 1 });
      }
      catch (error) {
        if (!(error instanceof WriteRefused)) throw error;
        warnActing(actor, "SMT.Write.Refused"); return false;
      }
    };
    if (continuation) {
      if (!actor.canAct() || !(await charge())) return;
    } else if (!await actor.spendAction({ label: this.name, fateCost: predivisionFate * CONFIG.SMT.fate.cost, turnKey: startedOn, consume: charge })) return;

    const results = [];
    // An effect whose write is refused posts no line; the user is told once.
    const applied = refusalGuard(actor);
    const heal = async (who, effect) => { let line; if (await applied(async () => { line = await this._applyHealing(who, effect); })) results.push(line); };
    const cure = async who => {
      if (await applied(() => this._applyAilmentCure(who, sys.curesAilment))) results.push(`${who.name}: ${game.i18n.localize("SMT.AilmentCured")}`);
    };

    if (willRaise) {
      const to = Math.min(CONFIG.SMT.creation.maxStat, raiseFrom + sys.statIncreaseAmount);
      if (await applied(() => checkedUpdate(target, { [`system.${raiseStat}`]: to })))
        results.push(game.i18n.format("SMT.ItemEffect.StatRaised", { name: target.name,
          stat: game.i18n.localize(CONFIG.SMT.stats[raiseStat] ?? raiseStat), from: raiseFrom, to }));
    }

    // Revival lands first, so a revive-and-restore item heals the character it raised.
    if (willRevive) {
      const newHp = sys.reviveFull ? reviveTarget.system.hp.max : 1;
      if (await applied(() => checkedUpdate(reviveTarget, { "system.hp.value": newHp, "system.deathAilment": false })))
        results.push(`${reviveTarget.name}: ${game.i18n.localize("SMT.Revived")} (${newHp} HP)`);
    }

    if (willHeal) {
      if (sys.healAllAllies) {
        for (const ally of allies) await heal(ally, sys);
      } else await heal(target, sys);
    }

    if (willCure) {
      if (sys.healAllAllies) {
        for (const ally of allies) await cure(ally);
      } else await cure(target);
    }

    if (special) {
      if (sys.specialEffect === "muscle") {
        let roll = await new Roll("1d10").evaluate();
        const { settleFateRoll } = await import("../helpers/fate.mjs");
        ({ roll } = await settleFateRoll(actor, roll, { label: this.name, formula: "1d10" }));
        const effect = CONFIG.SMT.muscleDrink[roll.total];
        await heal(target, effect);
        if (effect.ailment) {
          const { inflictAilment } = await import("../helpers/combat.mjs");
          await inflictAilment(target, effect.ailment);
        }
        if (effect.curse) await applied(() => checkedUpdate(target, { "system.curseAilment": true }));
        results.push(game.i18n.format("SMT.ItemEffect.MuscleResult", { roll: roll.total }));
      } else if (sys.specialEffect === "escape") {
        const { escapeParty } = await import("../helpers/flee.mjs");
        // p.114: grenades use Agility checks. Smoke (p.118) changes their
        // effect to escape; ordinary Smoke Balls still succeed automatically.
        let succeeds = !grenadeEscape;
        // Each further attempt is an action of its own (p.59), so the per-action ailments
        // (p.66-67) come for it in the turn the throw started in. Every check belongs to
        // that turn: one settled after it passed escapes nothing.
        if (grenadeEscape) for (let part = 0; part < parts; part++) {
          if (part > 0) {
            if (!actor.canAct() || this.system.quantity <= 0) break;
            const { takeActionAilments } = await import("../helpers/effects.mjs");
            if (!(await takeActionAilments(actor, { turnKey: startedOn }))) break;
            if (!(await charge())) break;
          }
          const check = await actor.rollPercentile(multiActionTn(eligibleTN, parts), this.name,
            startedOn ? { validity: { turnKey: startedOn } } : {});
          if (check.expired || currentTurnKey() !== startedOn) break;
          if (check.isSuccess) { succeeds = true; break; }
        }
        if (currentTurnKey() !== startedOn) {
          // A player's throw runs on the GM's client, so the outcome goes to chat for the table.
          const passed = game.i18n.localize("SMT.Combat.ActionTurnPassed");
          warnActing(actor, "SMT.Combat.ActionTurnPassed");
          await ChatMessage.create({ speaker: ChatMessage.getSpeaker({ actor }),
            content: `<div class="smt-roll effect-notice"><p>${foundry.utils.escapeHTML(`${this.name}: ${passed}`)}</p></div>` });
        } else if (succeeds) await escapeParty(actor);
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
        turnKey: startedOn,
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

  // Apply HP/MP healing in a single update. Returns a per-target card line; a refused
  // write throws SMT.Write.Refused.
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
    if (Object.keys(update).length) await checkedUpdate(target, update);
    const parts = [];
    if (hpHealed > 0) parts.push(`+${hpHealed} HP`);
    if (mpHealed > 0) parts.push(`+${mpHealed} MP`);
    return `${target.name}: ${parts.join(", ") || game.i18n.localize("SMT.FullHP")}`;
  }

  async _applyAilmentCure(target, curesAilment) {
    const current = target.system.ailment;
    const { curesCurrent } = await import("../helpers/recovery.mjs");
    if (curesCurrent(curesAilment, current)) {
      await checkedUpdate(target, { "system.ailment": "none", "system.ailmentSaveFailed": false });
    }
  }
}

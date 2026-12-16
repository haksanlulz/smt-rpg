import { SMT } from "../config.mjs";
import { ELEMENTS, AILMENT_ELEMENTS, STATS } from "../data/fields.mjs";
import { formatText, htmlText } from "../helpers/text.mjs";
import { rowControlSelector } from "./row-focus.mjs";
import { guardActions } from "../helpers/action-guard.mjs";

const { HandlebarsApplicationMixin } = foundry.applications.api;
const { ActorSheetV2 } = foundry.applications.sheets;

// `rating` is the stored base the select edits; `effective` is the rating in play after a
// magatama or an effect. The cell names the effective one whenever the two differ.
function affinityEntry(key, rating, effective, labels) {
  return { key, label: SMT.elements[key], rating, effective,
    overridden: rating !== effective, effectiveLabel: labels[effective] ?? effective };
}

export default class SMTBaseActorSheet extends HandlebarsApplicationMixin(ActorSheetV2) {

  static DEFAULT_OPTIONS = {
    // No theme class: the sheet follows the user's theme (Settings > Customize Appearance),
    // or the one picked for it in Sheet Configuration, which core adds as themed theme-*.
    classes: ["smt-rpg", "actor-sheet"],
    tag: "form",
    form: {
      submitOnChange: true
    },
    window: {
      resizable: true
    },
    actions: guardActions({
      rollCheck: SMTBaseActorSheet.#onRollCheck,
      strike: SMTBaseActorSheet.#onStrike,
      npcNext: SMTBaseActorSheet.#onNPCNext,
      npcRandom: SMTBaseActorSheet.#onNPCRandom,
      doubleMove: SMTBaseActorSheet.#onDoubleMove,
      finishMove: SMTBaseActorSheet.#onFinishMove,
      prepareGrid: SMTBaseActorSheet.#onPrepareGrid,
      shoot: SMTBaseActorSheet.#onShoot,
      reload: SMTBaseActorSheet.#onReload,
      concentrate: SMTBaseActorSheet.#onConcentrate,
      aid: SMTBaseActorSheet.#onAid,
      defend: SMTBaseActorSheet.#onDefend,
      flee: SMTBaseActorSheet.#onFlee,
      basicTalk: SMTBaseActorSheet.#onBasicTalk,
      gatherInformation: SMTBaseActorSheet.#onGatherInformation,
      openParty: SMTBaseActorSheet.#onOpenParty,
      notice: SMTBaseActorSheet.#onNotice,
      levelUp: SMTBaseActorSheet.#onLevelUp,
      initializeCharacter: SMTBaseActorSheet.#onInitializeCharacter,
      toggleIngested: SMTBaseActorSheet.#onToggleIngested,
      activateMagatama: SMTBaseActorSheet.#onActivateMagatama,
      toggleItemPermission: SMTBaseActorSheet.#onToggleItemPermission,
      removeEffect: SMTBaseActorSheet.#onRemoveEffect,
      editEffect: SMTBaseActorSheet.#onEditEffect,
      toggleEffect: SMTBaseActorSheet.#onToggleEffect,
      clearAilment: SMTBaseActorSheet.#onClearAilment,
      saveAilment: SMTBaseActorSheet.#onSaveAilment,
      clearDeath: SMTBaseActorSheet.#onClearDeath,
      clearCurse: SMTBaseActorSheet.#onClearCurse,
      useSkill: SMTBaseActorSheet.#onUseSkill,
      useItem: SMTBaseActorSheet.#onUseItem,
      useItemMulti: SMTBaseActorSheet.#onUseItem,
      transferItem: SMTBaseActorSheet.#onTransferItem,
      pickupItem: SMTBaseActorSheet.#onPickupItem,
      buyItems: SMTBaseActorSheet.#onBuyItems,
      sellItems: SMTBaseActorSheet.#onSellItems,
      openFountain: SMTBaseActorSheet.#onOpenFountain,
      openSkillRecording: SMTBaseActorSheet.#onOpenSkillRecording,
      openGemExchange: SMTBaseActorSheet.#onOpenGemExchange,
      editItem: SMTBaseActorSheet.#onEditItem,
      deleteItem: SMTBaseActorSheet.#onDeleteItem,
      viewItem: SMTBaseActorSheet.#onViewItem,
      createItem: SMTBaseActorSheet.#onCreateItem,
      editImage: SMTBaseActorSheet.#onEditImage,
      toggleEquip: SMTBaseActorSheet.#onToggleEquip
    })
  };

  // An owned item's quantity is not a field of this actor, so it has no form name; it
  // saves on the input's change event (AppV2 actions fire on click only).
  _onChangeForm(formConfig, event) {
    const input = event.target;
    if (input?.matches?.("[data-quantity-input]")) {
      const item = this.document.items.get(input.closest("[data-item-id]")?.dataset.itemId);
      if (item) item.update({ "system.quantity": Math.max(0, parseInt(input.value) || 0) }); // not read back: sheet input; a refusal leaves the quantity as it was
      return;
    }
    return super._onChangeForm(formConfig, event);
  }

  static async #onNPCNext() {
    const { takeNPCAction } = await import("../helpers/npc-actions.mjs");
    return takeNPCAction(this.document);
  }

  static async #onTransferItem(event, target) {
    const { showTransferDialog } = await import("../helpers/inventory-transfer.mjs");
    return showTransferDialog(this.document, target.closest("[data-item-id]").dataset.itemId);
  }

  static async #onPickupItem() {
    const { showPickupDialog } = await import("../helpers/inventory-transfer.mjs");
    return showPickupDialog(this.document);
  }

  static async #onBuyItems() {
    const { openItemTrade } = await import("../helpers/item-trade.mjs");
    return openItemTrade(this.document, { mode: "buy" });
  }

  static async #onSellItems() {
    const { openItemTrade } = await import("../helpers/item-trade.mjs");
    return openItemTrade(this.document, { mode: "sell" });
  }

  static async #onOpenFountain() {
    const { openFountain } = await import("../helpers/shop-services.mjs");
    return openFountain(this.document);
  }

  static async #onOpenSkillRecording() {
    const { openSkillRecording } = await import("../helpers/shop-services.mjs");
    return openSkillRecording(this.document);
  }

  static async #onOpenGemExchange() {
    const { openGemExchange } = await import("../helpers/shop-services.mjs");
    return openGemExchange(this.document);
  }

  static async #onDoubleMove() {
    const { beginDoubleMove } = await import("../helpers/tactical-grid.mjs");
    return beginDoubleMove(this.document);
  }

  static async #onFinishMove() {
    const { finishDoubleMove } = await import("../helpers/tactical-grid.mjs");
    return finishDoubleMove(this.document);
  }

  static async #onPrepareGrid() {
    const { configureTacticalScene } = await import("../helpers/tactical-grid.mjs");
    return configureTacticalScene(canvas.scene);
  }

  static async #onNPCRandom() {
    const { takeNPCAction } = await import("../helpers/npc-actions.mjs");
    return takeNPCAction(this.document, { random: true });
  }

  _preSyncPartState(partId, newElement, priorElement, state) {
    super._preSyncPartState(partId, newElement, priorElement, state);
    state.focus ??= rowControlSelector(priorElement.querySelector(":focus"));
  }

  // Core opens a tooltip on pointer hover only, so a keyboard user never saw one (the stat
  // bonus breakdown lives in one). A control that takes keyboard focus opens its tooltip too,
  // or its label's when the label carries it (the stat names).
  _onRender(context, options) {
    super._onRender?.(context, options);
    if (this.element.dataset.smtFocusTips) return;
    this.element.dataset.smtFocusTips = "1";
    const tipFor = element => element.closest?.("[data-tooltip]") ?? [...(element.labels ?? [])].find(l => l.dataset.tooltip);
    this.element.addEventListener("focusin", event => {
      const target = tipFor(event.target);
      if (target && event.target.matches(":focus-visible")) game.tooltip?.activate(target);
    });
    this.element.addEventListener("focusout", event => {
      if (tipFor(event.target)) game.tooltip?.deactivate();
    });
  }

  // `base` binds to the source stat so derived/magatama mutations don't round-trip on submit.
  _prepareStatEntries() {
    const sys = this.document.system;
    const src = this.document._source.system ?? {};
    const actor = this.document;
    const favoredStat = sys.favoredStat ?? "";
    return STATS.map(key => {
      const bonus = sys.statBonuses[key];
      const bonusSources = this._getStatBonusSources(actor, key, bonus);
      return {
        key,
        fullLabel: SMT.stats[key],
        abbrLabel: SMT.statsAbbr[key],
        base: src[key] ?? sys[key],
        bonus,
        bonusTooltip: bonusSources,
        total: sys[`${key}Total`],
        tn: sys[`${key}TN`],
        isFavored: key === favoredStat
      };
    });
  }

  _getStatBonusSources(actor, stat, totalBonus) {
    if (!totalBonus) return "";
    const sources = [];
    // Magatama (Fiend)
    if (actor.type === "fiend" && actor.system.activeMagatama) {
      const mag = actor.items.get(actor.system.activeMagatama);
      if (mag?.type === "magatama") {
        const magBonus = mag.system.statBonuses[stat] ?? 0;
        if (magBonus) sources.push(`${mag.name}: +${magBonus}`);
      }
    }
    if (sources.length) return sources.join("\n");
    return `${game.i18n.localize("SMT.StatBonuses")}: +${totalBonus}`;
  }

  // `rating` binds the source affinity; `effective` only colours the cell, so a magatama
  // override shows without being written back on submit.
  _prepareAffinityEntries() {
    const affinities = this.document.system.affinities;
    const source = this.document._source.system.affinities ?? {};
    return ELEMENTS.map(key => affinityEntry(key,
      // Fall back to the prepared value if the key is absent from source (older actor).
      source[key] ?? affinities[key], affinities[key], SMT.affinityRatings));
  }

  // `rating` binds the source value; `effective` is for cell colouring.
  _prepareAilmentAffinityEntries() {
    const ailmentAffinities = this.document.system.ailmentAffinities;
    const source = this.document._source.system.ailmentAffinities ?? {};
    return AILMENT_ELEMENTS.map(key => affinityEntry(key,
      source[key] ?? ailmentAffinities[key], ailmentAffinities[key], SMT.ailmentAffinityRatings));
  }

  _prepareSkills() {
    return this.document.skills.map(s => ({
      ...s.toObject(),
      _id: s.id,
      isPassive: s.isPassive,
      costDisplay: s.costDisplay,
      tnDisplay: s.tnDisplay
    }));
  }

  // Buff/Concentrate/Defend effects as combat-tab chips. Keeps only effects with our flags,
  // so the status-only ailment-mirror effects never show here. Buff chips carry stacks (p.96).
  _prepareEffectChips() {
    const chips = [];
    for (const e of this.document.appliedEffects) {
      const f = e.flags?.["smt-rpg"];
      if (!f) continue;
      let kind = null;
      let stacks = 0;
      if (f.buff) { kind = "buff"; stacks = Number(f.buff.stacks) || 0; }
      else if (f.concentrate) kind = "concentrate";
      else if (f.defend !== undefined) kind = "defend";
      if (!kind) continue;
      // showStacks precomputed so the template needs no comparison helper.
      chips.push({ id: e.id, name: e.name, img: e.img, stacks, kind, showStacks: stacks > 1 });
    }
    return chips;
  }

  // Full active-effects list for the Effects tab: our buff/debuff/concentrate/defend effects with
  // current magnitude + stack count and a remove control. Ailments render separately from `conditions`.
  _prepareEffectsList() {
    const list = [];
    // All effects (incl. disabled) so the toggle control can re-enable them.
    for (const e of this.document.effects) {
      const f = e.flags?.["smt-rpg"];
      if (!f) continue;
      const mag = Number((e.system?.changes ?? e.changes)?.[0]?.value) || 0;
      let kind = null;
      let detail = "";
      if (f.buff) {
        const def = SMT.buffs[f.buff.effect];
        kind = (def?.sign ?? 1) < 0 ? "debuff" : "buff";
        const stacks = Number(f.buff.stacks) || 0;
        detail = `${mag >= 0 ? "+" : ""}${mag}${stacks > 1 ? ` ×${stacks}` : ""}`;
      } else if (f.concentrate) {
        kind = "concentrate";
        detail = `+${mag}%`;
      } else if (f.defend !== undefined) {
        kind = "defend";
        detail = `+${mag}%`;
      }
      if (!kind) continue;
      list.push({ id: e.id, name: e.name, img: e.img, kind, detail, disabled: !!e.disabled });
    }
    return list;
  }

  // Condition-strip data: common-ailment slot (p.68), Death/Curse flags (p.67), and buff/stance
  // icons. Ailment + flags get a clear control; the icons are display-only.
  _prepareConditions() {
    const sys = this.document.system;
    const ailmentKey = sys.ailment ?? "none";
    const ailment = ailmentKey !== "none"
      ? {
          key: ailmentKey,
          label: SMT.ailments[ailmentKey] ?? ailmentKey,
          // Save-eligible ailments (p.69) get a one-click save control on the pip. A dead
          // character takes no action (p.67), a save included, so it gets none.
          canSave: SMT.ailmentSave.eligible.includes(ailmentKey)
            && !sys.deathAilment && (Number(sys.hp?.value) || 0) > 0
        }
      : null;
    const marks = this._prepareEffectChips().map(c => ({ img: c.img, name: c.name }));
    const death = !!sys.deathAilment;
    const curse = !!sys.curseAilment;
    // `any` precomputed so the partial gates on one boolean, no `or` helper.
    const any = !!ailment || death || curse || marks.length > 0;
    return { ailment, death, curse, marks, any };
  }

  async _prepareEnrichedFields() {
    const sys = this.document.system;
    const fields = ["background1", "background2", "goal", "contacts", "bonds", "notes"];
    const enriched = {};
    for (const field of fields) {
      enriched[field] = await foundry.applications.ux.TextEditor.implementation.enrichHTML(sys[field] ?? "");
    }
    return enriched;
  }

  // Coerce blanked numeric inputs before validation: v14 drops data-dtype, so a cleared number
  // input submits "" which a non-nullable NumberField rejects. Map empty system.* NumberFields
  // to null (nullable) or initial/0 so the clear sticks.
  _prepareSubmitData(event, form, formData) {
    const obj = formData.object;
    const schema = this.document.system.schema;
    for (const key of Object.keys(obj)) {
      if (!key.startsWith("system.")) continue;
      const val = obj[key];
      if (typeof val !== "string") continue;
      const field = schema.getField(key.slice(7));
      if (!(field instanceof foundry.data.fields.NumberField)) continue;
      if (val.trim() === "") {
        obj[key] = field.nullable ? null : (field.initial ?? 0);
      }
    }
    return super._prepareSubmitData(event, form, formData);
  }

  // Skill cap and duplicate enforcement on drop
  async _onDropItem(event, item) {
    const { skillDropRefusal, skillRestriction } = await import("../helpers/character-creation.mjs");
    const refusal = skillDropRefusal(this.document, item);
    if (refusal) {
      ui.notifications.warn(game.i18n.format(refusal, { restriction: skillRestriction(item) }));
      return;
    }
    return super._onDropItem(event, item);
  }

  // Action handlers

  // Shift-click asks for a one-off TN modifier first (p.57); a cancelled prompt rolls nothing.
  static async #onRollCheck(event, target) {
    const tn = parseInt(target.dataset.tn);
    const label = target.dataset.label || game.i18n.localize("SMT.UI.Check");
    if (isNaN(tn)) return;
    let modifier = 0;
    // Before the Conception: Professional / Favorite Subject on a non-combat check (p.270).
    const { preConceptionCheck, professionalSuccess } = await import("../helpers/pre-conception.mjs");
    const extra = target.dataset.combat ? undefined : await preConceptionCheck(this.document, { label, tn });
    if (extra === null) return;
    if (extra?.profession) return professionalSuccess(this.document, label, extra.profession);
    if (extra) modifier = extra.modifier;
    else if (event?.shiftKey) {
      const esc = foundry.utils.escapeHTML;
      modifier = await foundry.applications.api.DialogV2.prompt({
        window: { title: game.i18n.localize("SMT.Check.ModifierTitle") },
        content: `<p>${esc(game.i18n.format("SMT.Check.ModifierPrompt", { label, tn }))}</p>`
          + `<label>${esc(game.i18n.localize("SMT.Check.Modifier"))}<input type="number" name="modifier" step="1" value="0" autofocus></label>`,
        ok: { label: game.i18n.localize("SMT.UI.Check"), callback: (_event, button) => button.form.elements.modifier.value }
      }).catch(() => null);
      if (modifier === null || modifier === undefined) return;
    }
    return this.document.rollPercentile(tn, label, { checkType: "other", modifier });
  }

  // Basic melee strike: percentile vs Strength TN, then power roll + pending attacks.
  static async #onStrike() {
    const actor = this.document;
    // The whole strike lives in helpers/combat.mjs so the Counter reaction (p.96)
    // runs the identical one rather than a second copy that can drift.
    const { performBasicStrike, resolveTargets } = await import("../helpers/combat.mjs");
    await performBasicStrike(actor, { targets: resolveTargets(actor, "1") });
  }

  // Firearm checks, ammunition and multi-actions share the combat sequence.
  static async #onShoot() {
    const { shootWeapon } = await import("../helpers/gear.mjs");
    await shootWeapon(this.document);
  }

  // Reload from carried reserve ammunition, spending an action (p.114).
  static async #onReload() {
    const actor = this.document;
    const weapon = actor.items.find(i => i.type === "gear" && i.system.gearType === "weapon-ranged" && i.system.equipped);
    if (!weapon) {
      ui.notifications.warn(game.i18n.localize("SMT.Warnings.NoRangedWeapon"));
      return;
    }
    const { reloadWeapon } = await import("../helpers/gear.mjs");
    if (!await reloadWeapon(actor, weapon)) return;
    await ChatMessage.create({
      speaker: ChatMessage.getSpeaker({ actor }),
      content: `<div class="smt-roll effect-notice"><p>${formatText("SMT.Reload.Done", { name: actor.name })}</p></div>`
    });
  }

  // Concentrate (p.64): pick an action via DialogV2, then hold a bonus for its next hit check.
  // The picked string must match what the attack site passes to consumeConcentrate.
  static async #onConcentrate() {
    const actor = this.document;
    const { applyConcentrate, postEffectNotice, canModifyEffects } = await import("../helpers/effects.mjs");
    if (!canModifyEffects(actor)) {
      ui.notifications.warn(game.i18n.localize("SMT.Warnings.NoPermission"));
      return;
    }

    // Actions that make a hit check: basic strike, ranged shot (if armed), non-passive skills.
    const options = [game.i18n.localize("SMT.BasicAttack")];
    if (actor.system.hasRangedWeapon) options.push(game.i18n.localize("SMT.Shoot"));
    for (const skill of actor.skills) if (!skill.isPassive) options.push(skill.name);

    const optionTags = options
      .map(o => `<option value="${foundry.utils.escapeHTML(o)}">${foundry.utils.escapeHTML(o)}</option>`)
      .join("");
    const action = await foundry.applications.api.DialogV2.prompt({
      window: { title: game.i18n.localize("SMT.Action.Concentrate") },
      content: `<p>${game.i18n.localize("SMT.Action.ConcentratePrompt")}</p>`
        + `<select name="action" style="width:100%;" aria-label="${foundry.utils.escapeHTML(game.i18n.localize("SMT.Action.Concentrate"))}">${optionTags}</select>`,
      ok: {
        label: game.i18n.localize("SMT.Action.Concentrate"),
        callback: (event, button) => button.form.elements.action.value
      }
    }).catch(() => null);
    if (!action) return;

    const result = await applyConcentrate(actor, action);
    if (result) {
      await postEffectNotice(actor, game.i18n.format("SMT.EffectMsg.Concentrated", {
        action: result.action, amount: result.amount
      }));
    }
  }

  // Aid (p.64): support one targeted ally, naming an action they have, for +20% to
  // its TN. The named string must match what that ally's attack site later passes to
  // consumeSetupBonuses, which is why the options are read off the target, not the aider.
  static async #onAid() {
    const actor = this.document;
    const { applyAid } = await import("../helpers/effects.mjs");

    const target = game.user.targets.first()?.actor;
    if (!target) {
      ui.notifications.warn(game.i18n.localize("SMT.Warnings.AidNoTarget"));
      return;
    }
    if (target === actor) {
      ui.notifications.warn(game.i18n.localize("SMT.Warnings.AidSelf"));
      return;
    }

    const options = [game.i18n.localize("SMT.BasicAttack")];
    if (target.system.hasRangedWeapon) options.push(game.i18n.localize("SMT.Shoot"));
    for (const skill of target.skills) if (!skill.isPassive) options.push(skill.name);

    const optionTags = options
      .map(o => `<option value="${foundry.utils.escapeHTML(o)}">${foundry.utils.escapeHTML(o)}</option>`)
      .join("");
    const action = await foundry.applications.api.DialogV2.prompt({
      window: { title: game.i18n.localize("SMT.Action.Aid") },
      content: `<p>${formatText("SMT.Action.AidPrompt", { name: target.name })}</p>`
        + `<select name="action" style="width:100%;" aria-label="${foundry.utils.escapeHTML(game.i18n.localize("SMT.Action.Aid"))}">${optionTags}</select>`,
      ok: {
        label: game.i18n.localize("SMT.Action.Aid"),
        callback: (event, button) => button.form.elements.action.value
      }
    }).catch(() => null);
    if (!action) return;

    await applyAid(actor, target, action);
  }

  // Defend (p.64): forego an action for a dodge bonus until the actor's next turn.
  static async #onDefend() {
    const actor = this.document;
    const { applyDefend, postEffectNotice } = await import("../helpers/effects.mjs");
    const result = await applyDefend(actor);
    if (result) {
      await postEffectNotice(actor, game.i18n.format("SMT.EffectMsg.Defended", { amount: result.amount }));
    }
  }

  // Flee (p.70). The whole flow lives in the helper because the first question — is
  // anyone blocking — is the opposing side's call and has to be asked, not derived.
  static async #onNotice() {
    const result = await foundry.applications.api.DialogV2.prompt({
      window: { title: game.i18n.localize("SMT.Encounter.Notice") },
      content: '<label><input type="checkbox" name="ambush">' + game.i18n.localize("SMT.Encounter.Awareness") + "</label>",
      ok: { label: game.i18n.localize("SMT.Talk.Begin"), callback: (_e, b) => ({ ambush: b.form.elements.ambush.checked }) }
    }).catch(() => null);
    if (!result) return;
    const { noticeCheck } = await import("../helpers/encounter.mjs");
    return noticeCheck(this.document, result);
  }

  static async #onBasicTalk() {
    const { startNegotiation } = await import("../helpers/negotiation.mjs");
    const target = game.user.targets.first()?.actor;
    if (!target) return ui.notifications.warn(game.i18n.localize("SMT.Warnings.NoTargets"));
    return startNegotiation({ talker: this.document, target });
  }

  static async #onGatherInformation() {
    const { gatherInformation } = await import("../helpers/negotiation.mjs");
    return gatherInformation(this.document);
  }

  static async #onOpenParty() {
    const { openPartyDialog } = await import("../helpers/party-ui.mjs");
    return openPartyDialog();
  }

  static async #onFlee() {
    const { attemptFlee } = await import("../helpers/flee.mjs");
    await attemptFlee(this.document);
  }

  // Level up (p.48): confirm via DialogV2, then route through actor.levelUp (gated,
  // re-checks readiness, preserves EXP + full-heals). Stat/skill choices stay the player's (p.49).
  static async #onLevelUp() {
    const actor = this.document;
    const { canModifyEffects } = await import("../helpers/effects.mjs");
    if (!canModifyEffects(actor)) {
      ui.notifications.warn(game.i18n.localize("SMT.Warnings.NoPermission"));
      return;
    }
    const { hasPendingLevelEvent, requestLevelEvent } = await import("../helpers/level-events.mjs");
    if (hasPendingLevelEvent(actor)) {
      await requestLevelEvent(actor); return;
    }
    // An advancement that stopped part-way resumes without a second confirmation.
    if (actor.pendingAdvance) { await actor.levelUp(); return; }
    if (!actor.system.canLevelUp) {
      ui.notifications.info(game.i18n.localize("SMT.LevelUp.NotReady"));
      return;
    }

    const current = actor.system.level;
    const next = current + 1;
    const confirmed = await foundry.applications.api.DialogV2.confirm({
      window: { title: game.i18n.localize("SMT.LevelUp.Title") },
      content: `<p>${formatText("SMT.LevelUp.Prompt", { name: actor.name, current, next })}</p>`
        + `<ul class="smt-levelup-effects">`
        + `<li>${game.i18n.localize("SMT.LevelUp.StatPoint")}</li>`
        + `<li>${game.i18n.localize("SMT.LevelUp.FullHeal")}</li>`
        + `<li>${game.i18n.localize("SMT.LevelUp.Recalc")}</li>`
        + `<li>${game.i18n.localize("SMT.LevelUp.SkillChance")}</li>`
        + `</ul>`,
      yes: { label: game.i18n.localize("SMT.LevelUp.Confirm") },
      no: { label: game.i18n.localize("SMT.Cancel") }
    }).catch(() => false);
    if (!confirmed) return;

    await actor.levelUp();
  }

  static async #onRemoveEffect(event, target) {
    const { canModifyEffects } = await import("../helpers/effects.mjs");
    const actor = this.document;
    if (!canModifyEffects(actor)) {
      ui.notifications.warn(game.i18n.localize("SMT.Warnings.NoPermission"));
      return;
    }
    const effectId = target.closest("[data-effect-id]")?.dataset.effectId;
    const effect = actor.effects.get(effectId);
    if (effect) await effect.delete(); // not read back: sheet button; a refused deletion leaves the effect listed
  }

  // Open the ActiveEffect config sheet (full changes/duration view).
  static #onEditEffect(event, target) {
    const effectId = target.closest("[data-effect-id]")?.dataset.effectId;
    this.document.effects.get(effectId)?.sheet.render(true);
  }

  // Enable/disable an effect without deleting it.
  static async #onToggleEffect(event, target) {
    const { canModifyEffects } = await import("../helpers/effects.mjs");
    if (!canModifyEffects(this.document)) {
      ui.notifications.warn(game.i18n.localize("SMT.Warnings.NoPermission"));
      return;
    }
    const effectId = target.closest("[data-effect-id]")?.dataset.effectId;
    const effect = this.document.effects.get(effectId);
    if (effect) await effect.update({ disabled: !effect.disabled }); // not read back: sheet toggle; a refusal leaves the effect as it was
  }

  // Clear the common-ailment slot (p.68). The write fires updateActor, re-mirroring HUD icons.
  static async #onClearAilment() {
    const { canModifyEffects } = await import("../helpers/effects.mjs");
    const actor = this.document;
    if (!canModifyEffects(actor)) {
      ui.notifications.warn(game.i18n.localize("SMT.Warnings.NoPermission"));
      return;
    }
    if (actor.system.ailment !== "none") await actor.update({ "system.ailment": "none" }); // not read back: sheet button; a refusal leaves the ailment shown
  }

  // Attempt the start-of-turn save against the common ailment (p.69). Delegates to
  // effects.attemptAilmentSave (gated, once-per-turn lock, shared percentile ladder).
  static async #onSaveAilment() {
    const { attemptAilmentSave } = await import("../helpers/effects.mjs");
    await attemptAilmentSave(this.document);
  }

  // Clear the Death flag (p.67).
  static async #onClearDeath() {
    const { canModifyEffects } = await import("../helpers/effects.mjs");
    const actor = this.document;
    if (!canModifyEffects(actor)) {
      ui.notifications.warn(game.i18n.localize("SMT.Warnings.NoPermission"));
      return;
    }
    if (actor.system.deathAilment) await actor.update({ "system.deathAilment": false }); // not read back: sheet button; a refusal leaves Death shown
  }

  // Clear the Curse flag (p.67).
  static async #onClearCurse() {
    const { canModifyEffects } = await import("../helpers/effects.mjs");
    const actor = this.document;
    if (!canModifyEffects(actor)) {
      ui.notifications.warn(game.i18n.localize("SMT.Warnings.NoPermission"));
      return;
    }
    if (actor.system.curseAilment) await actor.update({ "system.curseAilment": false }); // not read back: sheet button; a refusal leaves Curse shown
  }

  // Disables the button while use() is in-flight so a double-click can't double-spend the cost.
  static async #onUseSkill(event, target) {
    const itemId = target.closest("[data-item-id]")?.dataset.itemId;
    const item = this.document.items.get(itemId);
    if (!item) return;
    await this._useOnce(item.id, target, () => item.use());
  }

  // Disables the button while useConsumable() is in-flight so a double-click can't consume two.
  static async #onUseItem(event, target) {
    const itemId = target.closest("[data-item-id]")?.dataset.itemId;
    const item = this.document.items.get(itemId);
    if (!item) return;
    await this._useOnce(item.id, target, () => item.useConsumable({ requestMulti: target.dataset.action === "useItemMulti" }));
  }

  // One use per item at a time. Disabling the button alone does not hold: paying the cost
  // re-renders the sheet and the fresh button is enabled while the first use is still running.
  async _useOnce(itemId, target, run) {
    this._usesInFlight ??= new Set();
    if (this._usesInFlight.has(itemId)) return;
    this._usesInFlight.add(itemId);
    target.disabled = true;
    target.ariaBusy = "true";
    try {
      await run();
    } finally {
      this._usesInFlight.delete(itemId);
      target.disabled = false;
      target.ariaBusy = null;
    }
  }

  static #onEditItem(event, target) {
    const itemId = target.closest("[data-item-id]")?.dataset.itemId;
    const item = this.document.items.get(itemId);
    if (item) item.sheet.render(true);
  }

  static #onDeleteItem(event, target) {
    const itemId = target.closest("[data-item-id]")?.dataset.itemId;
    const item = this.document.items.get(itemId);
    // A deleted item cannot be restored from the sheet, so core's confirmation runs first.
    if (item) item.deleteDialog();
  }

  static #onViewItem(event, target) {
    const itemId = target.closest("[data-item-id]")?.dataset.itemId;
    const item = this.document.items.get(itemId);
    if (item) item.sheet.render(true);
  }

  static async #onCreateItem(event, target) {
    const type = target.dataset.type;
    const typeLabel = game.i18n.localize(`TYPES.Item.${type}`);
    const itemData = {
      name: `${game.i18n.localize("SMT.New")} ${typeLabel}`,
      type
    };

    if (type === "skill") {
      const currentSkills = this.document.items.filter(i => i.type === "skill");
      if (currentSkills.length >= CONFIG.SMT.skillCap) {
        ui.notifications.warn(game.i18n.localize("SMT.Warnings.SkillCap"));
        return;
      }
    }

    const created = await this.document.createEmbeddedDocuments("Item", [itemData]); // not read back: sheet create; a refusal adds nothing and opens no sheet
    if (created.length) created[0].sheet.render(true);
  }

  static async #onToggleEquip(event, target) {
    const itemId = target.closest("[data-item-id]")?.dataset.itemId;
    const item = this.document.items.get(itemId);
    if (item) {
      const { equipGear } = await import("../helpers/gear.mjs");
      const changed = await equipGear(this.document, item);
      if (!changed) target.checked = !!item.system.equipped;
    }
  }

  static async #onInitializeCharacter() {
    const { initializeCharacter } = await import("../helpers/character-creation.mjs");
    await initializeCharacter(this.document);
  }

  static async #onToggleItemPermission(event, target) {
    if (game.user.isGM) await this.document.setFlag("smt-rpg", "canUseItems", !!target.checked); // not read back: GM sheet toggle; a refusal leaves the flag as it was
  }

  static async #onToggleIngested(event, target) {
    const item = this.document.items.get(target.closest("[data-item-id]")?.dataset.itemId);
    if (!item) return;
    const { setMagatamaIngested } = await import("../helpers/gear.mjs");
    // A change that fails throws its reason; the one who clicked is told it.
    try { await setMagatamaIngested(this.document, item, !(item.system.ingested || item.id === this.document.system.activeMagatama)); }
    catch (error) {
      console.error("smt-rpg | Magatama toggle failed", error);
      ui.notifications.warn(game.i18n.localize(error?.message ?? "SMT.Change.Refused"));
    }
    this.render();
  }

  static async #onActivateMagatama(event, target) {
    const item = this.document.items.get(target.closest("[data-item-id]")?.dataset.itemId);
    if (item?.system.ingested || item?.id === this.document.system.activeMagatama) {
      await this.document.update({ "system.activeMagatama": item.id }); // not read back: sheet button; a refusal leaves the active Magatama as it was
    }
  }

  // v13+ FilePicker (replaces deprecated `new FilePicker`).
  static #onEditImage(event, target) {
    new foundry.applications.apps.FilePicker.implementation({
      type: "image",
      current: this.document.img,
      callback: (path) => this.document.update({ img: path }) // not read back: sheet image pick; a refusal leaves the image as it was
    }).browse();
  }
}

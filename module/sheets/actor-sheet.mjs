import { SMT } from "../config.mjs";
import SMTBaseActorSheet from "./base-actor-sheet.mjs";
import { hasPendingLevelEvent } from "../helpers/level-events.mjs";
import { humanClassSchedule, needsInitialization } from "../helpers/character-creation.mjs";
import { applyPendingFocus, focusAfterRender } from "./row-focus.mjs";
import { preConceptionContext } from "../helpers/pre-conception.mjs";
import { alignmentSummary } from "../helpers/alignment.mjs";
import { guardActions } from "../helpers/action-guard.mjs";

export default class SMTActorSheet extends SMTBaseActorSheet {

  static DEFAULT_OPTIONS = {
    classes: ["smt-rpg", "actor-sheet"],
    position: { width: 720, height: 720 },
    actions: guardActions({
      switchTab: SMTActorSheet.#onSwitchTab,
      addSubclassSkill: SMTActorSheet.#changeSubclassSkillRows,
      removeSubclassSkill: SMTActorSheet.#changeSubclassSkillRows,
      // Optional rules, group B (pp.35, 269-270).
      semiQuickStart: SMTActorSheet.#onSemiQuickStart,
      toggleHumanForm: SMTActorSheet.#onToggleHumanForm,
      addPreConception: SMTActorSheet.#onAddPreConception,
      removePreConception: SMTActorSheet.#onRemovePreConception,
      rollFlavor: SMTActorSheet.#onRollFlavor
    })
  };

  static PARTS = {
    sheet: {
      template: "systems/smt-rpg/templates/actor/actor-sheet.hbs",
      scrollable: [".sheet-body"]
    }
  };

  static TABS = {
    primary: {
      initial: "combat",
      tabs: [
        { id: "combat", label: "SMT.Tab.Combat" },
        { id: "skills", label: "SMT.Tab.Skills" },
        { id: "magatama", label: "SMT.Tab.Magatama" },
        { id: "gear", label: "SMT.Tab.Gear" },
        { id: "inventory", label: "SMT.Tab.Inventory" },
        { id: "effects", label: "SMT.Tab.Effects" },
        { id: "bio", label: "SMT.Tab.Bio" }
      ]
    }
  };

  _getTabsConfig(group) {
    const config = super._getTabsConfig(group);
    if (group !== "primary" || !config) return config;
    return { ...config, tabs: config.tabs.filter(tab =>
      (tab.id !== "magatama" || this._showMagatama())
      && (tab.id !== "gear" || this.document.type === "human" || this.document.items.some(item => item.type === "gear"))) };
  }

  // Fiends hold Magatama; a human holding one can ingest it and become a fiend (p.46).
  _showMagatama() {
    return this.document.type === "fiend"
      || (this.document.type === "human" && this.document.items.some(item => item.type === "magatama"));
  }

  async _prepareContext(options) {
    if (!this._getTabsConfig("primary").tabs.some(tab => tab.id === this.tabGroups.primary)) {
      this.tabGroups.primary = "combat";
    }
    const humanSchedule = this.document.type === "human" ? humanClassSchedule(this.document) : null;
    const context = {
      // Prefix for label/field ids, unique per open sheet.
      rootId: this.id,
      actor: this.document,
      system: this.document.system,
      source: this.document.toObject().system,
      actorType: this.document.type,
      isFiend: this.document.type === "fiend",
      isDemon: this.document.type === "demon",
      isHuman: this.document.type === "human",
      showMagatama: this._showMagatama(),
      showManualSubclassSkills: humanSchedule && !humanSchedule.imported,
      subclassSkillRows: humanSchedule?.rows ?? [],
      hasGear: this.document.items.some(item => item.type === "gear"),
      showGear: this.document.type === "human" || this.document.items.some(item => item.type === "gear"),
      editable: this.isEditable,
      needsInitialization: needsInitialization(this.document),
      pendingLevelEvent: hasPendingLevelEvent(this.document) || !!this.document.pendingAdvance,
      isGM: game.user.isGM,
      tacticalGrid: game.settings.get("smt-rpg", "tacticalGrid"),
      semiQuickStart: game.user.isGM && game.settings.get("smt-rpg", "semiQuickStart") === true,
      preConception: preConceptionContext(this.document),
      // Optional rules (p.88 Alignment; pp.24, 34-38 cosmetic tables).
      alignment: game.settings.get("smt-rpg", "optionalAlignment") === true ? alignmentSummary(this.document.system) : null,
      flavorTables: game.settings.get("smt-rpg", "optionalFlavorTables") === true && this.isEditable,
      showNPCActions: game.user.isGM && this.document.type === "demon",
      // The Boss trait and the Boss HP/MP List row are the GM's, as on the NPC sheet.
      bossPanel: game.user.isGM && this.document.type === "demon",
      itemUseAllowed: !!this.document.getFlag("smt-rpg", "canUseItems"),
      tabs: this._prepareTabs("primary"),
      activeTab: this.tabGroups.primary,

      // Class labels
      classLabel: SMT.actorClasses[this.document.type] ?? "",
      subclassLabel: this.document.type === "human"
        ? (SMT.humanSubclasses[this.document.system.subclass] ?? "")
        : "",

      // Item collections
      skills: this._prepareSkills(),
      magatamas: this.document.magatamas.map(m => ({ ...m.toObject(), _id: m.id,
        isIngested: m.system.ingested || m.id === this.document.system.activeMagatama })),
      gear: this.document.items.filter(i => i.type === "gear").map(g => ({ ...g.toObject(), _id: g.id })),
      consumables: this.document.consumables.map(c => ({ ...c.toObject(), _id: c.id })),

      // Stat and affinity entries
      statEntries: this._prepareStatEntries(),
      affinityEntries: this._prepareAffinityEntries(),
      ailmentAffinityEntries: this._prepareAilmentAffinityEntries(),

      // Active buff/stance chips + conditions strip + full effects-tab list
      effectChips: this._prepareEffectChips(),
      effectsList: this._prepareEffectsList(),
      conditions: this._prepareConditions(),

      // Dropdown choices
      ailmentChoices: Object.fromEntries(Object.entries(SMT.ailments).filter(([key]) => !SMT.specialAilments.includes(key))),
      affinityChoices: SMT.affinityRatings,
      ailmentAffinityChoices: SMT.ailmentAffinityRatings,
      elementLabels: SMT.elements,
      gearTypeLabels: SMT.gearTypes,
      consumableTypeLabels: SMT.consumableTypes,
      statChoices: SMT.stats,
      clanChoices: SMT.demonClans,
      subclassChoices: SMT.humanSubclasses,

      // Enriched HTML for ProseMirror bio fields
      enriched: await this._prepareEnrichedFields()
    };

    return context;
  }

  static async #onRollFlavor(_event, target) {
    const { rollFlavorTable } = await import("../helpers/flavor.mjs");
    return rollFlavorTable(this.document, target.dataset.table);
  }

  static #onSwitchTab(event, target) {
    const tab = target.dataset.tab;
    if (tab) this.changeTab(tab, target.dataset.group, { event, navElement: target });
  }

  // The section tabs are a tablist (docs: WAI-ARIA tabs). Core's changeTab moves the
  // active class and sets aria-pressed; the tab state here is aria-selected plus a roving
  // tabindex, so only the active tab sits in the Tab order.
  changeTab(tab, group, options = {}) {
    super.changeTab(tab, group, options);
    this.#syncTabs();
  }

  #syncTabs() {
    for (const button of this.element?.querySelectorAll('[role="tab"][data-group]') ?? []) {
      const selected = this.tabGroups[button.dataset.group] === button.dataset.tab;
      button.setAttribute("aria-selected", String(selected));
      button.tabIndex = selected ? 0 : -1;
      button.removeAttribute("aria-pressed");
    }
  }

  // Arrow keys, Home and End move between tabs and open the one reached.
  static TAB_KEYS = Object.freeze({ ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 });
  #onTabKey(event) {
    const current = event.target.closest?.('[role="tab"]');
    if (!current) return;
    const tabs = [...current.closest('[role="tablist"]').querySelectorAll('[role="tab"]')];
    const at = tabs.indexOf(current);
    let next = null;
    if (event.key === "Home") next = tabs[0];
    else if (event.key === "End") next = tabs.at(-1);
    else if (SMTActorSheet.TAB_KEYS[event.key]) next = tabs[(at + SMTActorSheet.TAB_KEYS[event.key] + tabs.length) % tabs.length];
    if (!next) return;
    event.preventDefault();
    this.changeTab(next.dataset.tab, next.dataset.group, { event, navElement: next });
    next.focus();
  }

  _onRender(context, options) {
    super._onRender?.(context, options);
    this.#syncTabs();
    applyPendingFocus(this);
    const list = this.element.querySelector('[role="tablist"]');
    if (list && !list.dataset.smtKeys) {
      list.dataset.smtKeys = "1";
      list.addEventListener("keydown", event => this.#onTabKey(event));
    }
  }

  // A sheet the user cannot edit disables every form control; the section tabs only
  // navigate, so observers keep them.
  _toggleDisabled(disabled) {
    super._toggleDisabled(disabled);
    for (const button of this.element?.querySelectorAll('[role="tab"][data-action="switchTab"]') ?? []) button.disabled = false;
  }

  static async #onSemiQuickStart() {
    const { semiQuickStart } = await import("../helpers/quick-start.mjs");
    return semiQuickStart(this.document);
  }

  static async #onToggleHumanForm() {
    if (!this.isEditable) return;
    const { toggleHumanForm } = await import("../helpers/pre-conception.mjs");
    return toggleHumanForm(this.document);
  }

  static async #onAddPreConception(event, target) {
    if (!this.isEditable) return;
    const { addPreConceptionSkill } = await import("../helpers/pre-conception.mjs");
    return addPreConceptionSkill(this.document, target.dataset.kind);
  }

  static async #onRemovePreConception(event, target) {
    if (!this.isEditable) return;
    const { removePreConceptionSkill } = await import("../helpers/pre-conception.mjs");
    return removePreConceptionSkill(this.document, target.dataset.kind, Number(target.dataset.index));
  }

  static async #changeSubclassSkillRows(event, target) {
    const actor = this.document;
    if (actor.type !== "human" || target.dataset.subclass !== actor.system.subclass) return;
    const schedule = humanClassSchedule(actor);
    if (!this.isEditable || schedule.imported) return;
    const rows = schedule.rows.map(row => ({...row}));
    const field = i => `[name="system.subclassSkills.${actor.system.subclass}.${i}.name"]`;
    if (target.dataset.action === "addSubclassSkill") {
      rows.push({name: "", level: 1});
      focusAfterRender(this, field(rows.length - 1));
    } else {
      const index = Number(target.dataset.index);
      if (!Number.isInteger(index) || index < 0 || index >= rows.length) return;
      rows.splice(index, 1);
      focusAfterRender(this, field(index), field(index - 1), `[id="${this.id}-add-subclass-skill"]`);
    }
    await actor.update({[`system.subclassSkills.${actor.system.subclass}`]: rows}); // not read back: sheet row edit; a refusal leaves the rows as they were
  }
}

import { SMT } from "../config.mjs";
import SMTBaseActorSheet from "./base-actor-sheet.mjs";
import { hasPendingLevelEvent } from "../helpers/level-events.mjs";
import { humanClassSchedule } from "../helpers/character-creation.mjs";

export default class SMTActorSheet extends SMTBaseActorSheet {

  static DEFAULT_OPTIONS = {
    classes: ["smt-rpg", "actor-sheet", "themed", "theme-dark"],
    position: { width: 720, height: 720 },
    actions: {
      switchTab: SMTActorSheet.#onSwitchTab,
      addSubclassSkill: SMTActorSheet.#changeSubclassSkillRows,
      removeSubclassSkill: SMTActorSheet.#changeSubclassSkillRows
    }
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
      needsInitialization: !this.document.getFlag("smt-rpg", "characterInitialized"),
      pendingLevelEvent: hasPendingLevelEvent(this.document) || !!this.document.pendingAdvance,
      isGM: game.user.isGM,
      tacticalGrid: game.settings.get("smt-rpg", "tacticalGrid"),
      showNPCActions: game.user.isGM && this.document.type === "demon",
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

  static #onSwitchTab(event, target) {
    const tab = target.dataset.tab;
    if (tab) this.changeTab(tab, target.dataset.group, { event, navElement: target });
  }

  static async #changeSubclassSkillRows(event, target) {
    const actor = this.document;
    if (actor.type !== "human" || target.dataset.subclass !== actor.system.subclass) return;
    const schedule = humanClassSchedule(actor);
    if (!this.isEditable || schedule.imported) return;
    const rows = schedule.rows.map(row => ({...row}));
    if (target.dataset.action === "addSubclassSkill") rows.push({name: "", level: 1});
    else {
      const index = Number(target.dataset.index);
      if (!Number.isInteger(index) || index < 0 || index >= rows.length) return;
      rows.splice(index, 1);
    }
    await actor.update({[`system.subclassSkills.${actor.system.subclass}`]: rows});
  }
}

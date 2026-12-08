import { SMT } from "../config.mjs";
import SMTBaseActorSheet from "./base-actor-sheet.mjs";

export default class SMTNPCSheet extends SMTBaseActorSheet {

  static DEFAULT_OPTIONS = {
    classes: ["smt-rpg", "actor-sheet", "npc-sheet", "themed", "theme-dark"],
    position: { width: 650, height: 600 },
  };

  static PARTS = {
    sheet: {
      template: "systems/smt-rpg/templates/actor/npc-sheet.hbs",
      scrollable: [".sheet-body"]
    }
  };

  async _prepareContext(options) {
    const sys = this.document.system;

    return {
      rootId: this.id,
      actor: this.document,
      system: sys,
      source: this.document.toObject().system,
      editable: this.isEditable,
      tacticalGrid: game.settings.get("smt-rpg", "tacticalGrid"),
      isGM: game.user.isGM,
      showNPCActions: game.user.isGM,
      skills: this._prepareSkills(),
      statEntries: this._prepareStatEntries(),
      affinityEntries: this._prepareAffinityEntries(),
      ailmentAffinityEntries: this._prepareAilmentAffinityEntries(),
      effectChips: this._prepareEffectChips(),
      effectsList: this._prepareEffectsList(),
      conditions: this._prepareConditions(),
      ailmentChoices: Object.fromEntries(Object.entries(SMT.ailments).filter(([key]) => !SMT.specialAilments.includes(key))),
      affinityChoices: SMT.affinityRatings,
      ailmentAffinityChoices: SMT.ailmentAffinityRatings,
      elementLabels: SMT.elements
    };
  }

}

import { SMT } from "../config.mjs";
import { ELEMENTS, AFFINITY_CATEGORIES } from "../data/fields.mjs";
import { applyPendingFocus, focusAfterRender, rowControlSelector } from "./row-focus.mjs";
import { guardActions } from "../helpers/action-guard.mjs";

const { HandlebarsApplicationMixin } = foundry.applications.api;
const { ItemSheetV2 } = foundry.applications.sheets;

export default class SMTItemSheet extends HandlebarsApplicationMixin(ItemSheetV2) {

  static DEFAULT_OPTIONS = {
    classes: ["smt-rpg", "item-sheet"],
    tag: "form",
    position: { width: 560, height: 560 },
    actions: guardActions({
      editImage: SMTItemSheet.#onEditImage,
      equipOwnedItem: SMTItemSheet.#onEquipOwnedItem,
      addSkillRow: SMTItemSheet.#onAddSkillRow,
      removeSkillRow: SMTItemSheet.#onRemoveSkillRow,
      editTalkConditions: SMTItemSheet.#onEditTalkConditions
    }),
    form: {
      submitOnChange: true
    },
    window: {
      resizable: true
    }
  };

  static PARTS = {
    sheet: {
      template: "systems/smt-rpg/templates/item/skill-sheet.hbs",
      scrollable: [".sheet-body"]
    }
  };

  static async #onEquipOwnedItem() {
    if (!this.document.parent) return;
    const { equipGear } = await import("../helpers/gear.mjs");
    await equipGear(this.document.parent, this.document);
  }

  // Template per item type.
  _configureRenderParts(options) {
    const parts = super._configureRenderParts(options);
    parts.sheet.template = `systems/smt-rpg/templates/item/${this.document.type}-sheet.hbs`;
    return parts;
  }

  // Coerce blanked numeric inputs before validation: v14 drops data-dtype, so a cleared number
  // field submits "" which a non-nullable NumberField rejects. Map empty system.* NumberFields
  // to null (nullable) or initial/0 so the clear persists.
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

  async _prepareContext(options) {
    const context = {
      // Prefix for label/field ids, unique per open sheet.
      rootId: this.id,
      item: this.document,
      system: this.document.system,
      source: this.document.toObject().system,
      editable: this.isEditable,
      humanGearOwner: this.document.parent?.type === "human",

      // Common dropdown choices
      elementChoices: SMT.elements,
      affinityChoices: SMT.affinityRatings,
      statChoices: SMT.stats,
      statLabels: SMT.stats,
      skillTypeChoices: SMT.skillTypes,
      buffEffectChoices: SMT.buffEffectChoices,
      passiveEffectChoices: SMT.passiveEffectChoices,
      gearTypeChoices: SMT.gearTypes,
      consumableTypeChoices: SMT.consumableTypes,
      itemSpecialEffectChoices: SMT.itemSpecialEffects,
      ailmentChoices: SMT.ailments,
      statKeys: ["strength", "magic", "vitality", "agility", "luck"]
    };

    context.isTalkSkill = this.document.type === "skill"
      && [SMT.talk.approachType, SMT.talk.supportType].includes(this.document.system.skillType);
    if (context.isTalkSkill) {
      const { impress, offend } = this.document.system.talk;
      context.talkConditionGroups = [
        { key: "impress", label: "SMT.Talk.ImpressType", rows: impress },
        { key: "offend", label: "SMT.Talk.OffendType", rows: offend }
      ];
    }

    // Consumable-specific display flags
    if (this.document.type === "consumable") {
      const ct = this.document.system.consumableType;
      context.showHealing = ct === "medicine" || ct === "gem" || ct === "bead";
      context.showAttack = ct === "rock" || ct === "grenade";
    }

    // Magatama-specific affinity entries
    if (this.document.type === "magatama") {
      const affinities = this.document.system.affinities;
      context.affinityEntries = ELEMENTS.map(key => ({
        key,
        label: SMT.elements[key],
        rating: affinities[key]
      }));
      // The p.65 category axes. Three printed Magatama grant one of these rather than
      // an elemental rating — Kamudo (a starter) is "Ailment Attack Weak", Muspell is
      // "Strong Ailment Attack", Kamurogi is "Magic Weak" (p.40) — and until the field
      // had an editor none of the three could be authored at all.
      const categories = this.document.system.categoryAffinities ?? {};
      context.categoryAffinityEntries = AFFINITY_CATEGORIES.map(key => ({
        key,
        label: SMT.affinityCategories[key],
        rating: categories[key] ?? "normal"
      }));
    }

    return context;
  }

  // A Magatama's skillList had no add or remove control, so the default empty array
  // rendered nothing and stayed empty forever — the whole p.42 progression (Lunge@1,
  // Hell Thrust@4, Life Bonus@6, Berserk@10, Counter@15, Last Resort@20) was
  // unreachable. Rewriting the whole array rather than splicing: ArrayField updates
  // replace wholesale, and a partial write silently drops the untouched entries.
  static async #onAddSkillRow() {
    const rows = this.document.system.skillList.map(r => ({ ...r }));
    rows.push({ skillName: "", learnLevel: 1 });
    focusAfterRender(this, `[name="system.skillList.${rows.length - 1}.skillName"]`);
    await this.document.update({ "system.skillList": rows }); // not read back: sheet row edit; a refusal leaves the rows as they were
  }

  static async #onRemoveSkillRow(event, target) {
    const index = Number(target.dataset.index);
    if (!Number.isInteger(index)) return;
    const rows = this.document.system.skillList
      .map(r => ({ ...r }))
      .filter((_, i) => i !== index);
    focusAfterRender(this, `[name="system.skillList.${index}.skillName"]`, `[name="system.skillList.${index - 1}.skillName"]`, `[id="${this.id}-add-skillrow"]`);
    await this.document.update({ "system.skillList": rows }); // not read back: sheet row edit; a refusal leaves the rows as they were
  }

  static async #onEditTalkConditions(_event, target) {
    const { group, index } = target.dataset;
    if (!this.isEditable || !["impress", "offend"].includes(group)) return;
    const rows = [...this.document.system.talk[group]];
    const field = i => `[name="system.talk.${group}.${i}.speaker"]`;
    if (index === undefined) {
      rows.push({ speaker: "", subject: "" });
      focusAfterRender(this, field(rows.length - 1));
    } else {
      if (!/^\d+$/.test(index) || Number(index) >= rows.length) return;
      rows.splice(Number(index), 1);
      focusAfterRender(this, field(Number(index)), field(Number(index) - 1), `[id="${this.id}-add-talk-${group}"]`);
    }
    await this.document.update({ [`system.talk.${group}`]: rows }); // not read back: sheet row edit; a refusal leaves the rows as they were
  }

  _preSyncPartState(partId, newElement, priorElement, state) {
    super._preSyncPartState(partId, newElement, priorElement, state);
    state.focus ??= rowControlSelector(priorElement.querySelector(":focus"));
  }

  _onRender(context, options) {
    super._onRender?.(context, options);
    applyPendingFocus(this);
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

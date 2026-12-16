// The Table Rulings menu: one form holding every rulings setting (helpers/rulings.mjs).
import { RULING_PREFIX, rulingDefs, rulingEntries } from "../helpers/rulings.mjs";

const { ApplicationV2, HandlebarsApplicationMixin } = foundry.applications.api;

export default class SMTRulingsApp extends HandlebarsApplicationMixin(ApplicationV2) {
  static DEFAULT_OPTIONS = {
    id: "smt-rulings",
    tag: "form",
    window: { title: "SMT.Rulings.Title", resizable: true, icon: "fa-solid fa-scale-balanced" },
    position: { width: 640, height: 720 },
    classes: ["smt-rulings"],
    form: { handler: SMTRulingsApp.#onSubmit, closeOnSubmit: true },
    actions: { resetDefaults: SMTRulingsApp.#onReset }
  };

  static PARTS = {
    body: { template: "systems/smt-rpg/templates/apps/rulings.hbs", scrollable: [".smt-rulings-list"] },
    footer: { template: "templates/generic/form-footer.hbs" }
  };

  async _prepareContext() {
    return {
      rulings: rulingEntries(),
      buttons: [
        { type: "button", action: "resetDefaults", icon: "fa-solid fa-rotate-left", label: "SMT.Rulings.Reset" },
        { type: "submit", icon: "fa-solid fa-floppy-disk", label: "SMT.Rulings.Save" }
      ]
    };
  }

  static async #onSubmit(_event, _form, formData) {
    if (!game.user.isGM) return;
    const data = formData.object;
    for (const [id, def] of Object.entries(rulingDefs())) {
      const value = data[RULING_PREFIX + id];
      if (Object.hasOwn(def.choices, value)) await game.settings.set("smt-rpg", RULING_PREFIX + id, value);
    }
  }

  // Puts every select back on its default; nothing is saved until Save.
  static #onReset() {
    for (const [id, def] of Object.entries(rulingDefs())) {
      const select = this.element.querySelector(`select[name="${RULING_PREFIX + id}"]`);
      if (select) select.value = def.default;
    }
  }
}

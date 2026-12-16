import SMTBaseActorData from "./base-actor.mjs";
import { bossListFor, listedToggleValues } from "../helpers/boss-list.mjs";

const { StringField, BooleanField, SchemaField, NumberField } = foundry.data.fields;

export default class NPCData extends SMTBaseActorData {

  static defineSchema() {
    return {
      ...super.defineSchema(),
      clan: new StringField({ initial: "" }),
      isBoss: new BooleanField({ initial: false }),
      behavior: new SchemaField({
        personality: new StringField({ initial: "" }),
        gender: new StringField({ initial: "" }),
        age: new StringField({ initial: "" })
      }),
      drops: new SchemaField({
        normalItems: new StringField({ initial: "" }),
        macca: new NumberField({ integer: true, min: 0, initial: 0 }),
        exp: new NumberField({ integer: true, min: 0, initial: 0 })
      }),
      negotiable: new BooleanField({ initial: true }),
      // Recruit record set on a negotiation Deal (p.75).
      recruited: new BooleanField({ initial: false }),
      recruitedBy: new StringField({ initial: "" })
    };
  }

  prepareDerivedData() {
    super.prepareDerivedData();
    this._preBossMax = { hp: this.hp.max, mp: this.mp.max };

    // Optional Boss HP/MP List (pp.124-125) replaces the Boss trait's pools.
    const listed = bossListFor(this);
    if (listed) {
      this.bossListRow = listed.row;
      this.bossListChoices = listed.matches;
      this.hp.max = listed.row.hp;
      this.mp.max = listed.row.mp;
    }
    // Boss trait: double HP and MP (p.123)
    else if (this.isBoss) {
      const boss = CONFIG.SMT.bossHpMpMultiplier;
      this.hp.max = Math.floor(this.hp.max * boss);
      this.mp.max = Math.floor(this.mp.max * boss);
    }
    this._clampCurrentValues();
  }

  // Scale current HP/MP when boss trait toggles, preserving ratio (p.123). v14: async, false vetoes.
  async _preUpdate(changed, options, user) {
    const result = await super._preUpdate(changed, options, user);
    if (result === false) return false;

    // The document forwards its whole change set, so the toggle sits under `system`.
    const system = changed.system;
    if (!system || typeof system !== "object" || !("isBoss" in system)) return;

    const wasBoss = this.isBoss;
    const willBeBoss = system.isBoss;
    if (willBeBoss === wasBoss) return;

    const listed = listedToggleValues(this, willBeBoss);
    if (listed) {
      for (const res of ["hp", "mp"]) {
        system[res] ??= {};
        if (system[res].value === undefined) system[res].value = listed[res];
      }
      return;
    }

    const boss = CONFIG.SMT.bossHpMpMultiplier;
    const scale = v => willBeBoss ? Math.floor(v * boss) : Math.floor(v / boss);
    for (const res of ["hp", "mp"]) {
      system[res] ??= {};
      // A value written in the same update is the author's own figure; leave it.
      if (system[res].value === undefined) system[res].value = scale(this[res].value);
    }
  }
}

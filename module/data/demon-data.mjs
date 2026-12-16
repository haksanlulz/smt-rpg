import SMTBaseActorData from "./base-actor.mjs";
import { makeClassSkillSchema, makeAlignmentSchema } from "./fields.mjs";
import { bossListFor, listedToggleValues } from "../helpers/boss-list.mjs";

const { StringField, BooleanField, SchemaField, NumberField, ArrayField } = foundry.data.fields;

export default class DemonData extends SMTBaseActorData {

  static defineSchema() {
    return {
      ...super.defineSchema(),
      alignment: makeAlignmentSchema(),
      clan: new StringField({ initial: "fairy" }),
      // A printed boss statblock may exceed normal advancement limits (p.215).
      level: new NumberField({ required: true, integer: true, min: 1, initial: 1 }),
      classSkills: new ArrayField(makeClassSkillSchema()),
      // favoredStat / clan are free-form strings.
      favoredStat: new StringField({
        required: false,
        blank: true,
        initial: ""
      }),
      evolvePath: new SchemaField({
        demonName: new StringField({ initial: "" }),
        level: new NumberField({ integer: true, min: 0, initial: 0 }),
        partyLevel: new NumberField({ integer: true, min: 0, initial: 0 })
      }),
      // The book prints a Behavior for every general demon (p.123: "the keywords
      // that influence the demon's speech and conduct"), in the same
      // personality/gender/age shape npc-data already declares. Without the field
      // the compendium had real printed data with nowhere to put it.
      behavior: new SchemaField({
        personality: new StringField({ initial: "" }),
        gender: new StringField({ initial: "" }),
        age: new StringField({ initial: "" })
      }),
      // Which typed skills this demon can receive in fusion (p.80), printed as a
      // space-separated list: "Mouth Eye Lunge Weapon".
      inheritTraits: new StringField({ initial: "" }),
      isBoss: new BooleanField({ initial: false }),
      drops: new SchemaField({
        normalItems: new StringField({ initial: "" }),
        macca: new NumberField({ integer: true, min: 0, initial: 0 }),
        exp: new NumberField({ integer: true, min: 0, initial: 0 })
      }),
      negotiable: new BooleanField({ initial: true }),
      // Recruit record set when a Deal is reached in negotiation (p.75).
      recruited: new BooleanField({ initial: false }),
      recruitedBy: new StringField({ initial: "" })
    };
  }

  get expMultiplier() {
    return 1.3;
  }

  // A printed boss statblock (p.213-235) already prints its doubled pools.
  get _assignedBoss() {
    return this.isBoss && !this.parent?.getFlag?.("smt-rpg", "sourceStatblock")?.boss;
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
    // The GM may give a demon the Boss trait (p.123): it doubles HP and MP.
    else if (this._assignedBoss) {
      const boss = CONFIG.SMT.bossHpMpMultiplier;
      this.hp.max = Math.floor(this.hp.max * boss);
      this.mp.max = Math.floor(this.mp.max * boss);
    }
    this._clampCurrentValues();
  }

  // Scale current HP/MP when an assigned Boss trait toggles, keeping the ratio.
  async _preUpdate(changed, options, user) {
    const result = await super._preUpdate(changed, options, user);
    if (result === false) return false;
    const system = changed.system;
    if (!system || typeof system !== "object" || !("isBoss" in system)) return;
    if (this.parent?.getFlag?.("smt-rpg", "sourceStatblock")?.boss) return;
    const wasBoss = this.isBoss, willBeBoss = system.isBoss;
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
      if (system[res].value === undefined) system[res].value = scale(this[res].value);
    }
  }
}

import SMTBaseActorData from "./base-actor.mjs";
import { makeClassSkillSchema, makeAlignmentSchema } from "./fields.mjs";
import { effectiveEquipment } from "../helpers/gear.mjs";
import { betterAffinity } from "../helpers/passives.mjs";

const { StringField, ArrayField, SchemaField } = foundry.data.fields;

export default class HumanData extends SMTBaseActorData {

  static defineSchema() {
    return {
      ...super.defineSchema(),
      alignment: makeAlignmentSchema(),
      subclass: new StringField({
        initial: "potential",
        choices: Object.keys(CONFIG.SMT.humanSubclasses)
      }),
      subclassSkills: new SchemaField(Object.fromEntries(
        Object.keys(CONFIG.SMT.humanSubclasses).map(subclass => [subclass, new ArrayField(makeClassSkillSchema())])
      ))
      // isManikin not persisted; derived from subclass below (p.47).
    };
  }

  get expMultiplier() {
    return 0.8;
  }

  prepareDerivedData() {
    super.prepareDerivedData();

    // Manikin: human subclass with extra rules (p.47).
    this.isManikin = this.subclass === "manikin";
    this._applyWeaponState();
    this._clampCurrentValues();
  }

  // Humans can't be exorcized (p.47): Light is at least Null, as it is for gear that
  // nulls Light and Dark. A better printed or granted rating stays.
  _applyInnateAffinities() {
    const atLeastNull = key => { this.affinities[key] = betterAffinity(this.affinities[key], "null"); };
    atLeastNull("light");
    if (effectiveEquipment(this.parent).some(gear => gear.system.nullLightDark)) atLeastNull("dark");
  }

  // Called by the base prepareDerivedData before buffs, so a debuff's zero floor
  // applies to the equipped total rather than to the bare stat.
  _applyEquipmentModifiers() {
    for (const gear of effectiveEquipment(this.parent)) {
      const sys = gear.system;
      switch (sys.gearType) {
        case "weapon-melee":
          this.basePhysicalPower += sys.powerBonus;
          break;
        case "armor":
        case "accessory":
          this.physicalResistance += sys.resistBonus.physical;
          this.magicalResistance += sys.resistBonus.magical;
          break;
      }
    }
  }

  // Gear that is not a stat bonus: the ranged weapon, whose TN
  // reads the agility TN after the accuracy buff.
  _applyWeaponState() {
    const equipped = effectiveEquipment(this.parent);
    let rangedWeapon = null;

    for (const gear of equipped) {
      const sys = gear.system;
      if (sys.gearType === "weapon-ranged") rangedWeapon = gear;
    }

    // Gun power = gear power + agility (no level)
    if (rangedWeapon) {
      this.hasRangedWeapon = true;
      this.rangedWeapon = {
        name: rangedWeapon.name,
        power: rangedWeapon.system.powerBonus + this.agilityTotal,
        tn: this.agilityTN + this.rangedTnBonus,
        ammo: rangedWeapon.system.ammo
      };
    } else {
      this.hasRangedWeapon = false;
      this.rangedWeapon = null;
    }
  }
}

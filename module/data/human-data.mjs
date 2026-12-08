import SMTBaseActorData from "./base-actor.mjs";
import { makeClassSkillSchema } from "./fields.mjs";
import { effectiveEquipment } from "../helpers/gear.mjs";

const { StringField, ArrayField, SchemaField } = foundry.data.fields;

export default class HumanData extends SMTBaseActorData {

  static defineSchema() {
    return {
      ...super.defineSchema(),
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

    this.affinities.light = "null"; // Humans can't be exorcized (p.47)
    // Manikin: human subclass with extra rules (p.47).
    this.isManikin = this.subclass === "manikin";
    this._applyWeaponState();
    this._clampCurrentValues();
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

  // Gear that is not a stat bonus: Light/Dark nulling and the ranged weapon, whose TN
  // reads the agility TN after the accuracy buff.
  _applyWeaponState() {
    const equipped = effectiveEquipment(this.parent);
    let rangedWeapon = null;

    for (const gear of equipped) {
      const sys = gear.system;
      if (sys.nullLightDark) { this.affinities.light = "null"; this.affinities.dark = "null"; }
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

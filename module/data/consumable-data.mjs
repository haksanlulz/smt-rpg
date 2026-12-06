const { SchemaField, NumberField, StringField, BooleanField } = foundry.data.fields;

export default class ConsumableData extends foundry.abstract.TypeDataModel {

  static defineSchema() {
    return {
      consumableType: new StringField({
        required: true,
        initial: "medicine",
        choices: Object.keys(CONFIG.SMT.consumableTypes)
      }),
      effect: new StringField({ initial: "" }),
      quantity: new NumberField({ required: true, integer: true, min: 0, initial: 1 }),
      price: new NumberField({ integer: true, min: 0, nullable: true, initial: null }),
      sellPrice: new NumberField({ integer: true, min: 0, nullable: true, initial: null }),
      priceQuantity: new NumberField({ integer: true, min: 1, initial: 1 }),
      description: new StringField({ initial: "" }),

      healHP: new NumberField({ integer: true, min: 0, initial: 0 }),
      healMP: new NumberField({ integer: true, min: 0, initial: 0 }),
      healFull: new BooleanField({ initial: false }),
      healFullHP: new BooleanField({ initial: false }),
      healFullMP: new BooleanField({ initial: false }),
      healAllAllies: new BooleanField({ initial: false }),
      curesAilment: new StringField({ initial: "none" }),
      revive: new BooleanField({ initial: false }),
      reviveFull: new BooleanField({ initial: false }),
      statIncrease: new StringField({ initial: "none", choices: ["none", ...Object.keys(CONFIG.SMT.stats)] }),
      statIncreaseAmount: new NumberField({ integer: true, min: 0, initial: 1 }),
      specialEffect: new StringField({ initial: "none", choices: Object.keys(CONFIG.SMT.itemSpecialEffects) }),
      barrier: new StringField({ initial: "none", choices: ["none", ...Object.keys(CONFIG.SMT.barriers)] }),
      buffEffect: new StringField({ initial: "none", choices: ["none", "dekaja"] }),
      fractionalHP: new StringField({ initial: "none", choices: ["none", "toOne"] }),
      fpImmune: new BooleanField({ initial: false }),
      bossImmune: new BooleanField({ initial: false }),
      killCondition: new SchemaField({
        ailment: new StringField({ initial: "none" }),
        rate: new NumberField({ integer: true, min: 0, max: 100, initial: 0 })
      }),

      // Attack items (Rocks)
      attackPower: new NumberField({ integer: true, min: 0, initial: 0 }),
      attackElement: new StringField({ initial: "none" }),
      attackAll: new BooleanField({ initial: false }),
      attackAilment: new SchemaField({
        type: new StringField({ initial: "none" }),
        rate: new NumberField({ integer: true, min: 0, max: 100, initial: 0 })
      }),

      reusable: new BooleanField({ initial: false })
    };
  }
}

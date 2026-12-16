const { SchemaField, StringField } = foundry.data.fields;

export const AFFINITY_CHOICES = ["normal", "strong", "null", "drain", "repel", "weak"];
export const AILMENT_AFFINITY_CHOICES = ["normal", "strong", "null", "weak"];
// Affinity-bearing elements (distinct from CONFIG.SMT.elements, the full label map).
export const ELEMENTS = ["phys", "fire", "ice", "elec", "force", "mind", "nerve", "ruin", "dark", "light", "almighty"];
export const AILMENT_ELEMENTS = ["mind", "nerve", "ruin", "dark"];
export const STATS = ["strength", "magic", "vitality", "agility", "luck"];

export function makeClassSkillSchema() {
  const { NumberField } = foundry.data.fields;
  return new SchemaField({
    name: new StringField({ initial: "" }),
    level: new NumberField({ integer: true, min: 1, initial: 1 })
  });
}

export function makeAffinitySchema(choices = AFFINITY_CHOICES) {
  return new SchemaField(
    Object.fromEntries(ELEMENTS.map(el => [el, new StringField({ initial: "normal", choices })]))
  );
}

// Magic and Ailment as attack categories (p.65), not elements.
export const AFFINITY_CATEGORIES = ["magic", "ailment"];

export function makeCategoryAffinitySchema(choices = AFFINITY_CHOICES) {
  return new SchemaField(
    Object.fromEntries(AFFINITY_CATEGORIES.map(c => [c, new StringField({ initial: "normal", choices })]))
  );
}

export function makeAilmentAffinitySchema() {
  return new SchemaField(
    Object.fromEntries(AILMENT_ELEMENTS.map(el => [el, new StringField({ initial: "normal", choices: AILMENT_AFFINITY_CHOICES })]))
  );
}

// Optional Alignment (p.88): points per Alignment, and the one held (the tie memory;
// see helpers/alignment.mjs). PC classes only; zero points means no Alignment yet.
export function makeAlignmentSchema() {
  const { NumberField } = foundry.data.fields;
  return new SchemaField({
    points: new SchemaField(Object.fromEntries(Object.keys(CONFIG.SMT.alignments)
      .map(key => [key, new NumberField({ required: true, integer: true, min: 0, initial: 0 })]))),
    current: new StringField({ required: true, blank: true, initial: "" })
  });
}

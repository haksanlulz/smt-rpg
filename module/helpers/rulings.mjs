// Table rulings: the places where the rulebook leaves a choice open, contradicts itself,
// or reads more than one way. Each is a world setting whose default is the system's
// reading; the alternatives are other readings a table may prefer.
// RULINGS.md in the repository explains every one.
//
// The definitions live in CONFIG.SMT.rulings (config.mjs): { page, default, choices }.
// Code asks ruling(id) and never reads the setting directly, so a missing setting (a
// test, or a world before registration) still gets the default.

export const RULING_PREFIX = "ruling-";

export function rulingDefs() {
  return CONFIG.SMT.rulings ?? {};
}

export function ruling(id) {
  const def = rulingDefs()[id];
  if (!def) throw new Error(`Unknown table ruling: ${id}`);
  let value;
  try { value = globalThis.game?.settings?.get?.("smt-rpg", RULING_PREFIX + id); }
  catch { value = undefined; }
  return Object.hasOwn(def.choices, value) ? value : def.default;
}

// A ruling marked `derived` is read while actors prepare their derived data, so a
// change re-prepares every actor in the world, unlinked token actors included.
export function refreshDerivedActors() {
  const actors = new Set(globalThis.game?.actors ?? []);
  for (const scene of globalThis.game?.scenes ?? [])
    for (const token of scene.tokens ?? []) if (token.actor) actors.add(token.actor);
  for (const actor of actors) {
    actor.reset?.();
    actor.render?.(false);
  }
}

// Registered hidden: the Table Rulings menu is their one interface.
export function registerRulings(settings) {
  for (const [id, def] of Object.entries(rulingDefs())) {
    settings.register("smt-rpg", RULING_PREFIX + id, {
      name: `SMT.Rulings.${id}.Name`,
      scope: "world",
      config: false,
      type: String,
      default: def.default,
      choices: Object.fromEntries(Object.keys(def.choices).map(key => [key, def.choices[key]])),
      ...(def.derived ? { onChange: () => refreshDerivedActors() } : {})
    });
  }
}

// What the menu shows: one entry per ruling, in definition order.
export function rulingEntries() {
  return Object.entries(rulingDefs()).map(([id, def]) => {
    const value = ruling(id);
    return {
      id,
      field: RULING_PREFIX + id,
      name: `SMT.Rulings.${id}.Name`,
      hint: `SMT.Rulings.${id}.Hint`,
      page: def.page,
      changed: value !== def.default,
      options: Object.entries(def.choices).map(([key, label]) => ({
        value: key, label, selected: key === value, isDefault: key === def.default
      }))
    };
  });
}

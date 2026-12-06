// Lasting exploration effects (p.104,117) expire at the next New phase.
export const EXPLORATION_EFFECTS = ["estoma", "riberama", "liftoma", "lightoma"];

export async function applyExplorationEffect(actor, kind) {
  if (!EXPLORATION_EFFECTS.includes(kind)) return false;
  const prior = actor.effects.filter(effect => effect.getFlag("smt-rpg", "exploration")?.kind === kind);
  if (prior.length) await actor.deleteEmbeddedDocuments("ActiveEffect", prior.map(effect => effect.id));
  await actor.createEmbeddedDocuments("ActiveEffect", [{
    name: game.i18n.localize(CONFIG.SMT.itemSpecialEffects[kind]),
    img: "icons/magic/perception/eye-ringed-glow-angry-large-teal.webp",
    changes: [], flags: { "smt-rpg": { exploration: { kind, level: actor.system.level } } }
  }]);
  return true;
}

export function explorationEffects(actors) {
  const effects = (actors ?? []).flatMap(actor => Array.from(actor.effects ?? []))
    .filter(effect => !effect.disabled).map(effect => effect.getFlag("smt-rpg", "exploration")).filter(Boolean);
  return {
    minimumEncounterLevel: Math.max(0, ...effects.filter(effect => effect.kind === "estoma").map(effect => effect.level)),
    encounterRateMultiplier: effects.some(effect => effect.kind === "riberama") ? 2 : 1,
    ignoreDamageZones: effects.some(effect => effect.kind === "liftoma"),
    ignoreDarkZones: effects.some(effect => effect.kind === "lightoma")
  };
}

export async function clearExplorationEffects(actors = game.actors.contents) {
  for (const actor of actors) {
    const ids = actor.effects.filter(effect => effect.getFlag("smt-rpg", "exploration")).map(effect => effect.id);
    if (ids.length) await actor.deleteEmbeddedDocuments("ActiveEffect", ids);
  }
}

export function encounterPermitted({ level, isBoss = false }, effects) {
  return isBoss || level >= effects.minimumEncounterLevel;
}

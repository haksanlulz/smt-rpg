import { checkedCreate, checkedDelete, WriteRefused } from "./write-check.mjs";
import { warnActing } from "./notify.mjs";

// Lasting exploration effects (p.104,117) expire at the next New phase.
export const EXPLORATION_EFFECTS = ["estoma", "riberama", "liftoma", "lightoma"];

// False when a write is refused, so the cast is not announced.
export async function applyExplorationEffect(actor, kind) {
  if (!EXPLORATION_EFFECTS.includes(kind)) return false;
  const prior = actor.effects.filter(effect => effect.getFlag("smt-rpg", "exploration")?.kind === kind);
  try {
    await checkedDelete(actor, "ActiveEffect", prior.map(effect => effect.id));
    await checkedCreate(actor, "ActiveEffect", [{
      name: game.i18n.localize(CONFIG.SMT.itemSpecialEffects[kind]),
      img: "icons/magic/perception/eye-ringed-glow-angry-large-teal.webp",
      flags: { "smt-rpg": { exploration: { kind, level: actor.system.level } } }
    }]);
  } catch (error) {
    if (!(error instanceof WriteRefused)) throw error;
    warnActing(actor, "SMT.Write.Refused"); return false;
  }
  return true;
}

// Tell the table what a cast exploration skill does until the next New phase.
export async function announceExplorationEffect(actor, source, kind) {
  if (!EXPLORATION_EFFECTS.includes(kind) || !actor) return null;
  const esc = foundry.utils.escapeHTML;
  const text = game.i18n.format("SMT.Exploration.Cast", { name: actor.name, source,
    effect: game.i18n.localize(CONFIG.SMT.itemSpecialEffects[kind]) });
  return ChatMessage.create({ speaker: ChatMessage.getSpeaker({ actor }),
    content: `<div class="smt-roll effect-notice"><p>${esc(text)}</p></div>` });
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
    // not read back: expiry; the caller reads the effects back right after, and a refused one is cleared again at the next New phase
    if (ids.length) await actor.deleteEmbeddedDocuments("ActiveEffect", ids);
  }
}

export function encounterPermitted({ level, isBoss = false }, effects) {
  return isBoss || level >= effects.minimumEncounterLevel;
}

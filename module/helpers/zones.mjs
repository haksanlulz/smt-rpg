// Damage zones and dark zones (p.240), and the exploration effects that cancel them:
// Liftoma / Float Ball (p.101, p.117) and Lightoma / Light Ball.
//
// A zone is a Scene Region carrying one of the system's Region Behaviors
// ("damageZone", "darkZone"). The GM draws the region and adds the behavior through
// Foundry's own region config; nothing else marks a zone.
//
// p.240 damage ZONES: "For each Kagutsuchi phase spent in a damage zone, a character
// loses 10% of their HP, with a 20% chance to inflict Poison on them as well."
// The clock is the Kagutsuchi phase, not movement or combat turns.
//
// p.240 DARK ZONES: "When entering such an area, unless someone in the party passes a
// Luck check, you'll waste time wandering around, lost. Even worse, should combat
// happen in a dark zone, the chance of being ambushed goes up to 50%, and enemies gain
// a +1d10 bonus to their initiative rolls."
//
// The pure half of this file reads CONFIG.SMT only; the Foundry half follows below.

import { ruling } from "./rulings.mjs";

export const ZONE_TYPES = Object.freeze({ damage: "damageZone", dark: "darkZone" });

// Whether any enabled behavior of the given zone type sits on one of these regions.
// `regions` is any iterable of RegionDocuments (TokenDocument#regions is a Set).
export function regionsHaveZone(regions, type) {
  for (const region of regions ?? []) {
    for (const behavior of region?.behaviors ?? []) {
      if (behavior?.type === type && !behavior.disabled) return true;
    }
  }
  return false;
}

// "Loses 10% of their HP" (p.240); fractions round down (p.53). The text does not say
// current or maximum: damageZoneBasis() picks the HP per the damageZoneHp table ruling.
export function damageZoneBasis(hp, mode = "current") {
  return mode === "max" ? hp?.max : hp?.value;
}

export function damageZoneLoss(maxHp) {
  const max = Number.isFinite(maxHp) && maxHp > 0 ? Math.floor(maxHp) : 0;
  return Math.floor(max * CONFIG.SMT.zones.damageHpPercent / 100);
}

// "Unless someone in the party passes a Luck check": a success or a critical from any
// one member is enough. An empty party is nobody wandering, so not lost.
export function darkZoneLost(outcomes) {
  const list = Array.isArray(outcomes) ? outcomes : [];
  if (!list.length) return false;
  return !list.some(outcome => outcome === "success" || outcome === "critical");
}

// p.240: "the chance of being ambushed goes up to 50%". The darkAmbush table ruling:
// "exactly50" (default) makes it 50% in total. One d100 decides whether the enemy has
// the jump: within 50 they do, keeping a back attack the p.70 check already gave them
// and otherwise ambushing the PCs; above 50 they do not, and an enemy result from the
// check becomes no surprise. A PC ambush or back attack from the check stands on the
// other half. "extraRoll" keeps the check's result and adds a separate 50% ambush.
export function darkZoneEncounterEffect(effect, d100, mode = "exactly50") {
  const roll = Number(d100);
  if (!Number.isFinite(roll)) return effect;
  const band = id => { const b = CONFIG.SMT.encounter.bands.find(x => x.id === id); return { id: b.id, side: b.side, severity: b.severity }; };
  if (effect?.side === "demons") return mode === "extraRoll" || roll <= CONFIG.SMT.zones.darkAmbushChance ? effect : band("none");
  return roll <= CONFIG.SMT.zones.darkAmbushChance ? band("pcsAmbushed") : effect;
}

// "Enemies gain a +1d10 bonus to their initiative rolls." Only the demon side. The
// darkInitiative table ruling: "stack" (default) adds it on top of an ambushing side's
// own +1d10 (p.71), two separate printed bonuses; "one" gives an ambushing side only
// its ambush die. A back-attacked side's "Agility alone" (p.71) is not a roll, so it
// gains no die.
export function darkZoneInitiativeFormula(formula, { side, flat = false, aggressor = false, mode = "stack" } = {}) {
  if (side !== "demons" || flat) return formula;
  if (aggressor && mode === "one") return formula;
  return `${formula} + ${CONFIG.SMT.zones.darkInitiativeBonus}`;
}

// The same treatment for an initiative rolled outside the encounter check (the combat
// tracker, a reroll): the ambush and flat formulas are recognised from the formula.
export function darkInitiativeFor(formula, side, mode = ruling("darkInitiative")) {
  const enc = CONFIG.SMT.encounter;
  return darkZoneInitiativeFormula(formula, { side, mode,
    flat: formula === enc.initiativeFlatFormula,
    aggressor: formula === `${enc.initiativeFormula} + ${enc.initiativeBonus}` });
}

// Riberama / Attract Pipe "doubles the random encounter rate" (p.101, p.117). The only
// random encounter the book rolls is the Luck check on passing New (p.56, p.301), so
// the doubled rate is that check made twice per passing. The book prints no base rate
// to double.
export function newPassingCheckCount(effects) {
  const multiplier = Number(effects?.encounterRateMultiplier);
  return Number.isFinite(multiplier) && multiplier >= 1 ? Math.floor(multiplier) : 1;
}

// ---------------------------------------------------------------- Foundry side

export const tokenInZone = (tokenDoc, type) => regionsHaveZone(tokenDoc?.regions, type);
const esc = s => (foundry.utils?.escapeHTML ?? String)(s);

// The scenes the party can be standing on: the active scene and the one being viewed.
function candidateScenes() {
  const scenes = [game.scenes?.active, globalThis.canvas?.scene].filter(Boolean);
  return [...new Set(scenes)];
}

export function actorInZone(actor, type, scenes = candidateScenes()) {
  if (!actor) return false;
  return scenes.some(scene => scene.tokens.some(token => token.actor?.id === actor.id && tokenInZone(token, type)));
}

// The actors of party members' tokens standing in a zone. An unlinked token has an actor
// of its own, and that is the one the zone acts on; each actor once.
export function partyActorsInZone(members, type, scenes = candidateScenes()) {
  const ids = new Set((members ?? []).map(a => a.id));
  const found = new Map();
  for (const scene of scenes) for (const token of scene.tokens) {
    const actor = token.actor;
    if (actor && ids.has(actor.id) && tokenInZone(token, type)) found.set(actor.uuid ?? actor.id, actor);
  }
  return [...found.values()];
}

async function partyEffects() {
  const { activePartyActors } = await import("./party.mjs");
  const { explorationEffects } = await import("./exploration-effects.mjs");
  const party = activePartyActors();
  return { party, effects: explorationEffects(party) };
}

// Whether the p.240 dark-zone combat rules apply: a combatant stands in a dark zone and
// no Lightoma / Light Ball is running for the party.
export async function darkZoneActive(combat) {
  if (!combat) return false;
  const combatants = Array.from(combat.combatants?.values?.() ?? []);
  const inDark = combatants.some(c => tokenInZone(c?.token, ZONE_TYPES.dark));
  if (!inDark) return false;
  const { effects } = await partyEffects();
  return !effects.ignoreDarkZones;
}

// One Kagutsuchi phase spent in a damage zone (p.240). `effects` is the exploration
// state that held during the phase, so a Liftoma that ends on reaching New still covers
// the phase it ran through. GM only.
export async function applyDamageZonePhase(effects) {
  if (!game.user.isGM) return [];
  const { activePartyActors } = await import("./party.mjs");
  const victims = partyActorsInZone(activePartyActors(), ZONE_TYPES.damage);
  if (!victims.length) return [];
  if (effects?.ignoreDamageZones) {
    await ChatMessage.create({ content: `<div class="smt-roll effect-notice"><p>${game.i18n.localize("SMT.Zone.DamageLifted")}</p></div>` });
    return [];
  }
  const { settleFateRoll } = await import("./fate.mjs");
  const { inflictAilment } = await import("./combat.mjs");
  const { affinityOutcome } = await import("./damage.mjs");
  const results = [];
  for (const actor of victims) {
    if ((actor.system.hp?.value ?? 0) <= 0) continue;
    const loss = damageZoneLoss(damageZoneBasis(actor.system.hp, ruling("damageZoneHp")));
    const newHp = Math.max(0, actor.system.hp.value - loss);
    // A loss the actor refused is reported, not announced, and rolls no Poison.
    const { checkedUpdate, WriteRefused } = await import("./write-check.mjs");
    try { await checkedUpdate(actor, { "system.hp.value": newHp, ...(newHp <= 0 ? { "system.deathAilment": true } : {}) }); }
    catch (error) {
      if (!(error instanceof WriteRefused)) throw error;
      const { warnActing } = await import("./notify.mjs");
      warnActing(actor, "SMT.Write.Refused"); continue;
    }

    // The 20% Poison chance has no attacking element, so only the Ailment category
    // rating (p.65) can move it.
    const outcome = affinityOutcome([actor.system.categoryAffinities?.ailment ?? "normal"]);
    const rate = outcome.absolute ? 0 : Math.clamp(CONFIG.SMT.zones.damagePoisonChance * outcome.multiplier, 0, 100);
    let poisoned = false, roll = null;
    if (rate > 0 && newHp > 0) {
      roll = await new Roll("1d100").evaluate();
      ({ roll } = await settleFateRoll(actor, roll, { label: game.i18n.format("SMT.Zone.PoisonFate", { rate }) }));
      if (roll.total <= rate) poisoned = await inflictAilment(actor, "poison");
    }
    if (CONFIG.SMT.debug) console.log("smt-rpg | Damage zone", { actor: actor.name, loss, newHp, rate, roll: roll?.total, poisoned });
    await ChatMessage.create({
      speaker: ChatMessage.getSpeaker({ actor }),
      content: `<div class="smt-roll effect-notice"><p>${esc(game.i18n.format("SMT.Zone.DamageLoss", { name: actor.name, loss }))}</p>`
        + (poisoned ? `<p>${esc(game.i18n.format("SMT.Zone.DamagePoison", { name: actor.name }))}</p>` : "") + `</div>`,
      rolls: roll ? [roll] : []
    });
    results.push({ actor, loss, newHp, poisoned });
  }
  return results;
}

// Which party tokens each dark region has seen enter and not leave. Kept on the region
// so it survives a reload, and mirrored here so that tokens entering together in one move
// see each other as the same entry: the record is read and written before any await.
const occupancy = new Map();
function partyInside(region) {
  let inside = occupancy.get(region.uuid);
  if (!inside) { inside = new Set(region.getFlag?.("smt-rpg", "partyInside") ?? []); occupancy.set(region.uuid, inside); }
  const present = new Set([...(region.tokens ?? [])].map(t => t.uuid));
  for (const uuid of inside) if (!present.has(uuid)) inside.delete(uuid);
  return inside;
}
const saveInside = (region, inside) => region.setFlag?.("smt-rpg", "partyInside", [...inside]);

// The party enters a dark zone (p.240): every member makes a Luck check, and unless one
// passes, the party is lost. Fires once per entry: a party token joining others already
// inside, or entering in the same move as another, does not re-roll. Entry by moving,
// by being placed, or by the region being drawn around the party all count. Runs on the
// active GM.
export async function onDarkZoneEntered(region, tokenDoc) {
  if (!game.user.isActiveGM || !tokenDoc?.actor || !region) return null;
  const { activePartyActors } = await import("./party.mjs");
  if (!activePartyActors().some(a => a.id === tokenDoc.actor.id)) return null;
  const inside = partyInside(region);
  // Already recorded, the entering token included: a second report of the same entry
  // (two dark-zone behaviors on one region) makes no second check.
  const alreadyInside = inside.size > 0;
  inside.add(tokenDoc.uuid);
  await saveInside(region, inside);
  if (alreadyInside) return null;
  const { party, effects } = await partyEffects();
  if (effects.ignoreDarkZones) {
    await ChatMessage.create({ content: `<div class="smt-roll effect-notice"><p>${game.i18n.localize("SMT.Zone.DarkLifted")}</p></div>` });
    return { lost: false, lifted: true };
  }
  const { outcomeFromCheck } = await import("./encounter.mjs");
  const outcomes = [];
  for (const actor of party) {
    const check = await actor.rollPercentile(actor.system.luckTN ?? 0, game.i18n.localize("SMT.Zone.DarkCheck"), { checkType: "other" });
    outcomes.push(outcomeFromCheck(check));
  }
  const lost = darkZoneLost(outcomes);
  await ChatMessage.create({
    content: `<div class="smt-roll effect-notice"><p><strong>${game.i18n.localize("SMT.Zone.DarkCheck")}</strong></p>`
      + `<p>${game.i18n.localize(lost ? "SMT.Zone.DarkLost" : "SMT.Zone.DarkFound")}</p></div>`
  });
  return { lost, lifted: false };
}

// By the time a token's exit is heard it has already left `region.tokens`, so the
// prune in partyInside has dropped it; the stored record is brought in line either way.
export async function onDarkZoneExited(region, tokenDoc) {
  if (!game.user.isActiveGM || !region || !tokenDoc) return;
  const inside = partyInside(region);
  inside.delete(tokenDoc.uuid);
  const stored = region.getFlag?.("smt-rpg", "partyInside") ?? [];
  if (stored.length !== inside.size || stored.some(uuid => !inside.has(uuid))) await saveInside(region, inside);
}

// Region Behavior types. Built lazily so the pure half above loads without Foundry.
export function registerZoneBehaviors() {
  const Base = foundry.data.regionBehaviors.RegionBehaviorType;

  class DamageZoneBehaviorType extends Base {
    static defineSchema() { return {}; }
  }

  class DarkZoneBehaviorType extends Base {
    static defineSchema() { return {}; }
    static async #onTokenEnter(event) {
      await onDarkZoneEntered(this.region, event.data.token);
    }
    static async #onTokenExit(event) {
      await onDarkZoneExited(this.region, event.data.token);
    }
    static events = { [CONST.REGION_EVENTS.TOKEN_ENTER]: this.#onTokenEnter, [CONST.REGION_EVENTS.TOKEN_EXIT]: this.#onTokenExit };
  }

  CONFIG.RegionBehavior.dataModels[ZONE_TYPES.damage] = DamageZoneBehaviorType;
  CONFIG.RegionBehavior.dataModels[ZONE_TYPES.dark] = DarkZoneBehaviorType;
  CONFIG.RegionBehavior.typeIcons[ZONE_TYPES.damage] = "fa-solid fa-biohazard";
  CONFIG.RegionBehavior.typeIcons[ZONE_TYPES.dark] = "fa-solid fa-moon";
}

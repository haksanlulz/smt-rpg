import { partyState, changeParty, activePartyActors, allegiance } from "./party.mjs";
import { formatText, htmlText } from "./text.mjs";
export function contribution(endorsements, faction, die) {
  if (!String(faction).trim() || !Number.isInteger(die) || die < 1 || die > 10) return null;
  const next = Object.fromEntries(Object.entries(endorsements ?? {}).map(([key, value]) => [key, Math.max(0, Math.floor(Number(value) || 0) - (key === faction ? 0 : 1))]));
  next[faction] = (next[faction] ?? 0) + die;
  return next;
}
export async function contributeReason(actor, faction) {
  if (!(game.user.isGM || actor.isOwner)) return null;
  if (!String(faction).trim()) return null;
  let roll = await new Roll("1d10").evaluate();
  const { settleFateRoll } = await import("./fate.mjs");
  ({ roll } = await settleFateRoll(actor, roll, { formula: "1d10", label: game.i18n.localize("SMT.Reason.Action.contribute") }));
  const next = contribution(actor.system.endorsements, faction.trim(), roll.total);
  if (!next) return null;
  await actor.update({ "system.endorsements": next });
  await ChatMessage.create({ speaker: ChatMessage.getSpeaker({ actor }), rolls: [roll],
    content: "<p>" + formatText("SMT.Reason.Contributed", { name: actor.name, faction, points: roll.total }) + "</p>" });
  return next;
}
export const magatsuhiForDefeat = exp => Math.floor(Math.max(0, Number(exp) || 0) * CONFIG.SMT.himorogi.defeatFraction);
export const grantHimorogi = () => changeParty(state => {
  const item = { id: foundry.utils.randomID(), name: game.i18n.localize("SMT.Himorogi.Title"),
    magatsuhi: CONFIG.SMT.himorogi.startingMagatsuhi, usedSession: -1 };
  state.himorogi.push(item); return item;
});
export async function startNewSession() {
  await changeParty(state => { state.session++; });
  for (const actor of activePartyActors()) {
    const max = actor.system.fatePoints.max ?? Math.floor(Number(actor.system.luckTotal ?? actor.system.luck ?? 0) / CONFIG.SMT.fate.maxLuckDivisor) + CONFIG.SMT.fate.maxBase;
    // HP and MP are "completely recovered at the end of a session" (p.66). The dead
    // stay dead: Instant Kill ends only through resurrection (p.67).
    const dead = actor.system.deathAilment || actor.system.hp.value <= 0;
    await actor.update({ "system.fatePoints.value": max,
      ...(dead ? {} : { "system.hp.value": actor.system.hp.max, "system.mp.value": actor.system.mp.max }) });
  }
}
export async function gatherMagatsuhi(combat, foes, himorogiId = "") {
  if (!game.user.isGM || !partyState().himorogi.length) return 0;
  return changeParty(state => {
    const recipient = state.himorogi.find(h => h.id === himorogiId) ?? state.himorogi[0];
    let total = 0;
    for (const foe of foes) {
      const id = (combat.uuid ?? combat.id) + ":" + (foe.uuid ?? foe.id);
      if (state.magatsuhiPaid.includes(id)) continue;
      total += magatsuhiForDefeat(foe.system.drops?.exp);
      state.magatsuhiPaid.push(id);
    }
    recipient.magatsuhi += total; return total;
  });
}
export function canSummonGod(actor, himorogi) {
  const influence = Math.max(0, ...Object.values(actor?.system?.endorsements ?? {}).map(n => Number(n) || 0));
  return influence >= CONFIG.SMT.himorogi.endorsementRequirement && himorogi?.magatsuhi >= CONFIG.SMT.himorogi.summoningMagatsuhi;
}
export async function summonOuterGod(actor, id, name, { holyGround = false } = {}) {
  if (!game.user.isGM || !holyGround || !CONFIG.SMT.himorogi.gods.includes(name)) return null;
  const h = partyState().himorogi.find(item => item.id === id);
  if (!canSummonGod(actor, h)) return null;
  // p.62: the PC "use[s] the Magatsuhi they've stored up in their himorogi to summon",
  // and "That quantity is 50,000". The cost is reserved before the god is created and
  // returned if creation fails.
  const cost = CONFIG.SMT.himorogi.summoningMagatsuhi;
  const paid = await changeParty(state => {
    const stored = state.himorogi.find(item => item.id === id);
    if (!stored || !(stored.magatsuhi >= cost)) return false;
    stored.magatsuhi -= cost; return true;
  });
  if (!paid) return null;
  const { createDemonActor } = await import("./compendium.mjs");
  let god = null;
  try { god = await createDemonActor(name); } finally {
    if (!god) await changeParty(state => {
      const stored = state.himorogi.find(item => item.id === id);
      if (stored) stored.magatsuhi += cost;
    });
  }
  if (god) await ChatMessage.create({ speaker: ChatMessage.getSpeaker({ actor }),
    content: `<div class="smt-roll effect-notice"><p>${formatText("SMT.Himorogi.Summoned", { god: name, cost })}</p></div>` });
  return god;
}
export async function useHimorogi(id, effect, { target = null, message = null } = {}) {
  if (!game.user.isGM || !CONFIG.SMT.himorogi.effects.includes(effect)) return false;
  if (effect === "restore" && !target) return false;
  if (effect === "bless") {
    const { canCancelPendingAttack } = await import("./combat-sequence.mjs");
    if (!message || !canCancelPendingAttack(message)) return false;
  }
  const paid = await changeParty(state => {
    const h = state.himorogi.find(item => item.id === id);
    if (!h || h.usedSession === state.session || h.magatsuhi < CONFIG.SMT.himorogi.effectCost) return false;
    const reservation = { session: state.session, previousUsed: h.usedSession };
    h.magatsuhi -= CONFIG.SMT.himorogi.effectCost; h.usedSession = state.session; return reservation;
  });
  if (!paid) return false;
  if (effect === "restore") await target.update({ "system.hp.value": target.system.hp.max, "system.mp.value": target.system.mp.max, "system.deathAilment": false });
  if (effect === "release") {
    const allies = new Map(activePartyActors().map(a => [a.uuid, a]));
    for (const c of game.combat?.combatants ?? []) if (c.actor && allegiance(c.actor, c) === "pcs") allies.set(c.actor.uuid, c.actor);
    // Release removes ailments (p.62); revival is Restore's, so Death stays.
    for (const actor of allies.values()) await actor.update({
      "system.ailment": "none", "system.ailmentSaveFailed": false, "system.curseAilment": false
    });
  }
  if (effect === "balance") {
    const actors = new Map(activePartyActors().map(a => [a.uuid, a]));
    for (const c of game.combat?.combatants ?? []) if (c.actor) actors.set(c.actor.uuid, c.actor);
    for (const actor of actors.values()) {
      // Balance removes both signs and mixed effects such as Provoke.
      const ids = actor.effects.filter(effect => effect.getFlag("smt-rpg", "buff")).map(effect => effect.id);
      if (ids.length) await actor.deleteEmbeddedDocuments("ActiveEffect", ids);
    }
  }
  if (effect === "bless") {
    const { cancelPendingAttack } = await import("./combat-sequence.mjs");
    if (!await cancelPendingAttack(message)) {
      await changeParty(state => {
        const h = state.himorogi.find(item => item.id === id);
        if (h && h.usedSession === paid.session) {
          h.magatsuhi += CONFIG.SMT.himorogi.effectCost; h.usedSession = paid.previousUsed;
        }
      });
      return false;
    }
  }
  return true;
}

// Non-attacking skills have no attack card. Offer the same reaction before their
// effect is applied, after the skill's ordinary cost, when a himorogi can pay.
export async function offerHimorogiBless(label, { actor, item } = {}) {
  const state = partyState();
  const eligible = state.himorogi.filter(h => h.usedSession !== state.session && h.magatsuhi >= CONFIG.SMT.himorogi.effectCost);
  if (!eligible.length) return false;
  if (!game.user.isGM) {
    if (!actor || !item) return false;
    const { runRelayedAwait } = await import("./socket.mjs");
    const { getTokenUuid } = await import("./combat.mjs");
    return runRelayedAwait("himorogiReaction", { actorTokenUuid: getTokenUuid(actor) ?? actor.id, itemId: item.id });
  }
  const esc = value => foundry.utils.escapeHTML(String(value));
  const id = await foundry.applications.api.DialogV2.wait({
    window: { title: game.i18n.localize("SMT.Himorogi.Effect.bless") },
    content: "<p>" + formatText("SMT.Himorogi.BlessPrompt", { skill: label }) + '</p><select name="himorogi" aria-label="' + esc(game.i18n.localize("SMT.Himorogi.Title")) + '">'
      + eligible.map(h => '<option value="' + h.id + '">' + esc(h.name) + " (" + h.magatsuhi + ")</option>").join("") + "</select>",
    buttons: [
      { action: "decline", label: game.i18n.localize("SMT.Himorogi.AllowSkill"), default: true },
      { action: "bless", label: game.i18n.localize("SMT.Himorogi.Effect.bless"), callback: (_e,b) => b.form.elements.himorogi.value }
    ], rejectClose: false
  }).catch(() => null);
  if (!id || id === "decline") return false;
  return changeParty(current => {
    const h = current.himorogi.find(item => item.id === id);
    if (!h || h.usedSession === current.session || h.magatsuhi < CONFIG.SMT.himorogi.effectCost) return false;
    h.magatsuhi -= CONFIG.SMT.himorogi.effectCost; h.usedSession = current.session; return true;
  });
}

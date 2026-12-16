// Shared party and demon cards (pp.73,79,85-86). All mutations run on the GM.
import { withInventoryTransaction } from "./inventory-queue.mjs";
import { checkedDelete, checkedSetFlag, checkedUpdate, WriteRefused } from "./write-check.mjs";
import { actionHolds } from "./uses.mjs";
export const PARTY_SETTING = "partyState";
const clone = value => structuredClone(value);
export function partyState() {
  return normalizedParty(game.settings.get("smt-rpg", PARTY_SETTING) ?? {});
}
function normalizedParty(raw) {
  return { memberIds: [...(raw.memberIds ?? [])], cards: clone(raw.cards ?? []),
    records: clone(raw.records ?? {}), purchased: { ...(raw.purchased ?? {}) }, cycle: raw.cycle ?? 0,
    himorogi: clone(raw.himorogi ?? []), session: raw.session ?? 0, magatsuhiPaid: [...(raw.magatsuhiPaid ?? [])] };
}
let pending = Promise.resolve();

async function savePartyState(state) {
  const landed = () => JSON.stringify(partyState()) === JSON.stringify(normalizedParty(state));
  try {
    await game.settings.set("smt-rpg", PARTY_SETTING, state);
  } catch (error) {
    // The world setting is JSON. If Foundry already published this exact
    // write, rolling back the Actor would separate it from its spent cards.
    if (!landed()) throw error;
  }
  // A refused setting write resolves without changing the stored state.
  if (!landed()) throw new WriteRefused(PARTY_SETTING);
}

// Evolution changes an Actor without spending a card. It shares this queue
// with fusion so a failed transformation can restore the form it started from.
export async function withPartyTransaction(operation, { onError } = {}) {
  if (!game.user.isGM) throw new Error("SMT.Warnings.NoPermission");
  // The queue lives in one client. Only the active GM changes the party, so a second
  // GM cannot spend the same card or overwrite the active GM's change.
  const active = game.users?.activeGM;
  if (active && !active.isSelf) {
    globalThis.ui?.notifications?.warn(game.i18n.localize("SMT.Party.ActiveGMOnly"));
    throw new Error("SMT.Party.ActiveGMOnly");
  }
  const job = pending.then(async () => {
    try {
      return await operation(partyState());
    } catch (error) {
      // Actor and ledger repairs must finish before the next party operation.
      await onError?.(error);
      throw error;
    }
  });
  pending = job.catch(() => {});
  return job;
}
export function changeParty(fn, options = {}) {
  return withPartyTransaction(async state => {
    const result = await fn(state);
    await savePartyState(state);
    return result;
  }, options);
}
export const speciesKey = actor => String(actor?.system?.species || actor?.getFlag?.("smt-rpg", "species")
  || actor?.getFlag?.("smt-rpg", "sourceStatblock")?.name || actor?.flags?.["smt-rpg"]?.sourceStatblock?.name
  || actor?.name || "").normalize("NFKD").replace(/\p{Diacritic}/gu, "").trim().toLowerCase();
export function activePartyActors() {
  const ids = new Set(partyState().memberIds);
  return Array.from(game.actors?.values?.() ?? []).filter(a => ids.has(a.id));
}
export const activePartyLevel = () => Math.max(0, ...activePartyActors().map(a => Number(a.system.level) || 0));
export function partyHasSpecies(actor) {
  const species = speciesKey(actor);
  return partyState().cards.some(c => c.species === species)
    || activePartyActors().some(a => a.type === "demon" && speciesKey(a) === species);
}
export const setPartyMembers = ids => changeParty(state => { state.memberIds = [...new Set(ids)].filter(id => game.actors.get(id)); });
export function cardSnapshot(actor) {
  const data = typeof actor.toObject === "function" ? actor.toObject() : clone(actor);
  delete data._id; delete data.folder; delete data.ownership;
  data.type = "demon";
  data.system = { ...data.system, exp: 0, macca: 0, actionLedger: {}, useLedger: {},
    ailment: "none", deathAilment: false, curseAilment: false, recruited: false, recruitedBy: "" };
  data.items = (data.items ?? []).filter(i => i.type === "skill").map(i => {
    const item = clone(i); delete item._id; return item;
  });
  data.effects = [];
  return data;
}
async function starterActor(actor) {
  const pack = game.packs.get("world.smt-demons");
  if (pack) {
    const index = await pack.getIndex();
    const rows = [...index].filter(r => speciesKey(r) === speciesKey(actor));
    const documents = (await Promise.all(rows.map(row => pack.getDocument(row._id)))).filter(Boolean);
    // The chapter can print both an encounter boss and the ordinary species.
    // Recruitment yields the ordinary starter, never the boss's encounter state.
    const source = documents.find(document => !document.system.isBoss) ?? documents[0];
    if (source) return source;
  }
  // A custom demon may have no printed pack entry; its own base document defines it.
  return actor;
}
// id: a fixed card id makes the add safe to retry: a card that already landed is returned.
export async function addDemonCard(actor, { starter = true, allowOverflow = false, ownerId = "", id = null } = {}) {
  const source = starter ? await starterActor(actor) : actor;
  return changeParty(state => {
    const landed = id && state.cards.find(c => c.id === id);
    if (landed) return landed;
    if (!allowOverflow && state.cards.length >= CONFIG.SMT.party.cardLimit) throw new Error("SMT.Party.CapReached");
    const card = { id: id ?? foundry.utils.randomID(), species: speciesKey(source), name: source.name,
      ownerId, actorData: cardSnapshot(source) };
    state.cards.push(card);
    return card;
  });
}
export const consumeDemonCards = ids => changeParty(state => {
  const unique = new Set(ids);
  if (unique.size !== ids.length || ids.some(id => !state.cards.some(c => c.id === id))) throw new Error("SMT.Party.CardMissing");
  const cards = state.cards.filter(c => unique.has(c.id));
  state.cards = state.cards.filter(c => !unique.has(c.id));
  return cards;
});
export const recordDemonCard = id => changeParty(state => {
  const card = state.cards.find(c => c.id === id);
  if (!card) throw new Error("SMT.Party.CardMissing");
  state.records[card.species] = { ...clone(card), actorData: cardSnapshot(card.actorData) };
  return state.records[card.species];
});
export const reconstructionPrice = level => Math.max(level * CONFIG.SMT.party.reconstructionLevelRate, level ** 3);
export const reconstructCard = (species, payer) => {
  // The macca leaves before the card is saved; a save that fails hands it back. The purse
  // is read and written in the inventory queue that shops and services use, so a purchase
  // at the same time cannot overwrite the debit (inventory first, then party).
  let paid = 0;
  return withInventoryTransaction(() => changeParty(async state => {
    const record = state.records[species];
    if (!record) throw new Error("SMT.Party.RecordMissing");
    if (record.actorData.system.clan === "mitama") throw new Error("SMT.Party.NoMitamaRecord");
    if (state.purchased[species] === state.cycle) throw new Error("SMT.Party.AlreadyPurchased");
    const price = reconstructionPrice(Number(record.actorData.system.level));
    if (!Number.isFinite(price) || !payer || payer.system.macca < price) throw new Error("SMT.Party.CannotAfford");
    const before = payer.system.macca;
    await checkedUpdate(payer, { "system.macca": before - price });
    paid = price;
    const card = { ...clone(record), id: foundry.utils.randomID(), ownerId: payer.id ?? "" };
    state.cards.push(card); state.purchased[species] = state.cycle;
    return card;
  }, { onError: async () => {
    // not read back: refund after a failed save, which the caller reports; a refused refund cannot itself be undone
    if (paid) await payer.update({ "system.macca": payer.system.macca + paid });
  } }));
};
export const advancePartyCycle = () => changeParty(state => { state.cycle++; });

// Allegiance is distinct from PC participation: a friendly GM-owned ally shares
// the party side, but never supplies a PC's encounter Luck roll.
export function allegiance(actor, combatant) {
  const token = combatant?.token ?? actor?.token ?? actor?.getActiveTokens?.()[0]?.document;
  const disposition = token?.disposition ?? actor?.prototypeToken?.disposition;
  if (disposition === 1) return "pcs";
  if (disposition === -1) return "demons";
  return actor?.hasPlayerOwner || activePartyActors().some(a => a.id === actor?.id) ? "pcs" : "demons";
}
export async function departActors(actors, { combat = game.combat } = {}) {
  if (!game.user.isGM) throw new Error("SMT.Warnings.NoPermission");
  const ids = new Set(actors.map(a => a.uuid ?? a.id));
  const departing = combat?.combatants?.filter(c => c.actor && ids.has(c.actor.uuid ?? c.actor.id)) ?? [];
  if (departing.length) {
    const { recordRewardParticipants } = await import("./rewards.mjs");
    await recordRewardParticipants(combat);
  }
  for (const actor of actors) {
    await actor.setFlag?.("smt-rpg", "departed", true);
    // A combatant's own token is hidden, so a linked actor's other tokens stay put.
    // An actor with no combatant in this combat hides its active tokens.
    const key = actor.uuid ?? actor.id;
    const own = departing.filter(c => (c.actor.uuid ?? c.actor.id) === key).map(c => c.token).filter(Boolean);
    const tokens = own.length ? own : (actor.getActiveTokens?.() ?? []).map(token => token.document);
    // not read back: token visibility only; leaving the combat is the combatant removal below
    for (const token of tokens) await token?.update?.({ hidden: true });
  }
  if (combat && departing.length) {
    const prior = combat.getFlag?.("smt-rpg", "departedActors") ?? [];
    await checkedSetFlag(combat, "smt-rpg", "departedActors", [...new Set([...prior, ...actors.map(a => a.uuid)])]);
  }
  await checkedDelete(combat, "Combatant", departing.map(c => c.id));
  await endCombatIfDecided(combat, { excluding: departing });
  return departing.length;
}

// A combatant who has died: tracker Defeated, the Death ailment, or 0 HP (pp.63, 67).
export function combatantFallen(combatant) {
  const actor = combatant?.actor;
  if (!actor || combatant.isDefeated || actor.system?.deathAilment) return true;
  const hp = actor.system?.hp?.value;
  return typeof hp === "number" && hp <= 0;
}

// "Combat ends once all opponents on one side have died, fled, or retreated due to
// negotiation" (p.63). Flight and negotiation remove the combatant; death leaves it
// in the tracker, so the fallen are skipped here. Foundry endCombat() opens an extra
// confirmation; the outcome is already decided, so delete through the document API.
// Several deaths from one "all" attack each ask; the first deletion answers for the rest.
//
// The ending waits for the action that decided it: while an attack card from this fight
// still has a row to resolve, or an attack's check is still in flight, the combat is
// marked to end once they settle (a Last Resort that drops its user can still kill the
// last foe). With automatic rewards off the GM pays from the tracker, so the combat is
// left for them to end and the chat says the fight is decided.
const endingCombats = new Set();
export async function endCombatIfDecided(combat, { excluding = [] } = {}) {
  if (!combat?.started || endingCombats.has(combat.id)) return false;
  const standing = [...(combat.combatants ?? [])]
    .filter(c => !excluding.some(d => d.id === c.id) && !combatantFallen(c));
  if (new Set(standing.map(c => allegiance(c.actor, c))).size >= 2) return false;
  endingCombats.add(combat.id);
  try {
    if (await actionsInFlight(combat)) {
      // not read back: a refusal leaves the decided fight running in the tracker, where the GM can end it
      if (!combat.getFlag?.("smt-rpg", "endWhenSettled")) await combat.setFlag("smt-rpg", "endWhenSettled", true);
      return false;
    }
    if (game.settings?.get?.("smt-rpg", "autoGrantRewards") === false) {
      if (!combat.getFlag?.("smt-rpg", "decidedNotice")) {
        // not read back: only stops a repeat of the notice below; a refusal repeats it
        await combat.setFlag("smt-rpg", "decidedNotice", true);
        await ChatMessage.create({ content: `<div class="smt-roll effect-notice"><p>${game.i18n.localize("SMT.Combat.DecidedManual")}</p></div>` });
      }
      return false;
    }
    // not read back: a refused deletion leaves the fight in the tracker for the GM; no caller acts on the result
    await combat.delete();
    return true;
  } finally { endingCombats.delete(combat.id); }
}

// Whether an attack from this fight can still change who is standing: a pending attack
// card with an unresolved row, or an attack check not yet committed. A committed check
// whose cards are all resolved only waits for "Finish part / continue action", and a
// further part has nobody left to fight once a side has fallen, so it does not hold the
// ending. Only cards made since the combat began, by or against one of its combatants,
// count. So does an action whose cost a combatant has paid in the current turn and whose
// check card does not exist yet (p.58: a skill paid with the last HP is still used).
export async function actionsInFlight(combat, messages = game.messages ?? []) {
  const turn = combat?.started ? `${combat.id}:${combat.round}:${combat.turn}` : null;
  if (turn && [...(combat.combatants ?? [])].some(c => actionHolds(c.actor).some(hold => hold.turn === turn))) return true;
  const since = Number(combat?._stats?.createdTime) || 0;
  const refs = new Set([...(combat?.combatants ?? [])].flatMap(c => [c.token?.uuid, c.actor?.uuid, c.actor?.id].filter(Boolean)));
  const ours = ref => !!ref && (refs.has(ref) || (String(ref).startsWith("Actor.") && refs.has(String(ref).slice(6))));
  for (const message of messages) {
    if ((Number(message.timestamp) || 0) < since) continue;
    const attack = message.getFlag?.("smt-rpg", "attackData");
    if (attack && !attack.resolved && (attack.targets ?? []).some(t => !t.resolved)
      && (ours(attack.attackerTokenUuid) || attack.targets.some(t => ours(t.targetTokenUuid)))) return true;
    const check = message.getFlag?.("smt-rpg", "checkData");
    if (check?.deferred && !check.cancelled && (!check.resolved || check.finalizing) && ours(check.actorTokenUuid)) return true;
  }
  return false;
}

// Shared party and demon cards (pp.73,79,85-86). All mutations run on the GM.
export const PARTY_SETTING = "partyState";
const clone = value => structuredClone(value);
export function partyState() {
  const raw = game.settings.get("smt-rpg", PARTY_SETTING) ?? {};
  return { memberIds: [...(raw.memberIds ?? [])], cards: clone(raw.cards ?? []),
    records: clone(raw.records ?? {}), purchased: { ...(raw.purchased ?? {}) }, cycle: raw.cycle ?? 0,
    himorogi: clone(raw.himorogi ?? []), session: raw.session ?? 0, magatsuhiPaid: [...(raw.magatsuhiPaid ?? [])] };
}
let pending = Promise.resolve();

async function savePartyState(state) {
  try {
    await game.settings.set("smt-rpg", PARTY_SETTING, state);
  } catch (error) {
    // The world setting is JSON. If Foundry already published this exact
    // write, rolling back the Actor would separate it from its spent cards.
    if (JSON.stringify(partyState()) !== JSON.stringify(state)) throw error;
  }
}

// Evolution changes an Actor without spending a card. It shares this queue
// with fusion so a failed transformation can restore the form it started from.
export async function withPartyTransaction(operation, { onError } = {}) {
  if (!game.user.isGM) throw new Error("SMT.Warnings.NoPermission");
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
export async function addDemonCard(actor, { starter = true, allowOverflow = false, ownerId = "" } = {}) {
  const source = starter ? await starterActor(actor) : actor;
  return changeParty(state => {
    if (!allowOverflow && state.cards.length >= CONFIG.SMT.party.cardLimit) throw new Error("SMT.Party.CapReached");
    const card = { id: foundry.utils.randomID(), species: speciesKey(source), name: source.name,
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
  // The macca leaves before the card is saved; a save that fails hands it back.
  let paid = 0;
  return changeParty(async state => {
    const record = state.records[species];
    if (!record) throw new Error("SMT.Party.RecordMissing");
    if (record.actorData.system.clan === "mitama") throw new Error("SMT.Party.NoMitamaRecord");
    if (state.purchased[species] === state.cycle) throw new Error("SMT.Party.AlreadyPurchased");
    const price = reconstructionPrice(Number(record.actorData.system.level));
    if (!Number.isFinite(price) || !payer || payer.system.macca < price) throw new Error("SMT.Party.CannotAfford");
    const before = payer.system.macca;
    await payer.update({ "system.macca": before - price });
    paid = price;
    const card = { ...clone(record), id: foundry.utils.randomID(), ownerId: payer.id ?? "" };
    state.cards.push(card); state.purchased[species] = state.cycle;
    return card;
  }, { onError: async () => {
    if (paid) await payer.update({ "system.macca": payer.system.macca + paid });
  } });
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
    for (const token of actor.getActiveTokens?.() ?? []) await token.document?.update({ hidden: true });
  }
  if (combat && departing.length) {
    const prior = combat.getFlag?.("smt-rpg", "departedActors") ?? [];
    await combat.setFlag("smt-rpg", "departedActors", [...new Set([...prior, ...actors.map(a => a.uuid)])]);
  }
  if (departing.length) await combat.deleteEmbeddedDocuments("Combatant", departing.map(c => c.id));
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
const endingCombats = new Set();
export async function endCombatIfDecided(combat, { excluding = [] } = {}) {
  if (!combat?.started || endingCombats.has(combat.id)) return false;
  const standing = [...(combat.combatants ?? [])]
    .filter(c => !excluding.some(d => d.id === c.id) && !combatantFallen(c));
  if (new Set(standing.map(c => allegiance(c.actor, c))).size >= 2) return false;
  endingCombats.add(combat.id);
  try { await combat.delete(); } finally { endingCombats.delete(combat.id); }
  return true;
}

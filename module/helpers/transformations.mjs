// Fusion, evolution, and manifestation (pp.79–86). Card changes are serialized
// by the party setting; all prerequisites and choices resolve before mutation.
import { loadDemonStats, demonStatsFor, allDemonStats, buildDemonSystem, buildDemonSkills } from "./compendium.mjs";
import { fusionKey, demonSpecies, elementKey, mitamaResultFor, specialFusionResult, specialInheritanceAllowed,
  computeFusionLevel, crossClanFusion, elementClanFor, rankShiftFusion, resultDemonFor, rankShiftResult,
  inheritedSkillCount, selectInheritedSkills } from "./fusion.mjs";
import { partyState, activePartyActors, activePartyLevel, changeParty, withPartyTransaction, cardSnapshot, speciesKey } from "./party.mjs";
import { statGrowthFor, expThresholdForLevel, cappedGrowthStat } from "./advancement.mjs";
import { chooseValue } from "./character-creation.mjs";
import { snapshotLevelEvents, restoreLevelEvents } from "./level-events.mjs";
import { resolvePassiveEffect } from "./passives.mjs";
import { ruling } from "./rulings.mjs";
import { checkedCreate, checkedDelete, checkedUpdate, checkedUpdateEmbedded, landed, WriteRefused } from "./write-check.mjs";

const clone = value => structuredClone(value);
const skills = demon => [...(demon?.items ?? [])].filter(item => item.type === "skill");
const sourceObject = value => value.toObject ? value.toObject() : clone(value);
const fail = key => { throw new Error(key); };
const requireGM = () => { if (!game.user.isGM) fail("SMT.Warnings.FusionGM"); };
const statNames = () => Object.keys(CONFIG.SMT.stats);
const sourceFor = name => allDemonStats().find(row => !row.boss && fusionKey(row.name) === fusionKey(name)) ?? null;
const cursedParty = () => activePartyActors().some(actor => actor.system.curseAilment || actor.system.ailment === "curse");

export function resolveFusionIngredients({ cardIds = [], pcId = "" }, state = partyState()) {
  const pc = pcId ? game.actors.get(pcId) : null;
  if (pcId && (!pc || pc.type !== "demon" || !state.memberIds.includes(pcId))) fail("SMT.Transform.InvalidPC");
  if (new Set(cardIds).size !== cardIds.length || cardIds.length + (pc ? 1 : 0) < 2
      || cardIds.length + (pc ? 1 : 0) > 3) fail("SMT.Warnings.FusionTwoDemons");
  const cards = cardIds.map(id => state.cards.find(card => card.id === id) ?? fail("SMT.Party.CardMissing"));
  const demons = [...(pc ? [pc] : []), ...cards.map(card => card.actorData)];
  if (demons.some(demon => demon.type !== "demon" || demon.system.isBoss)) fail("SMT.Warnings.FusionDemonsOnly");
  return { pc, cards, demons };
}

// Resolve the result before offering inheritance. No free clan/name override.
export function fusionRecipe(demons, { cursed = false, full = false } = {}) {
  const [a, b, sacrifice] = demons;
  if (!a || !b || demons.length > 3) fail("SMT.Warnings.FusionTwoDemons");
  // A third demon: p.80 allows sacrificial fusion only while Kagutsuchi is Full, and p.84
  // selects a starred recipe's third demon "like in sacrificial fusion". The
  // specialFusionPhase table ruling: "full" (default) carries the Full requirement to the
  // starred triples; "any" lets them fuse at any phase. Some triples are known only from
  // the ordinary result and the sacrifice's clan, so under "any" the check waits for it.
  const anyPhase = ruling("specialFusionPhase") === "any";
  const needsFull = !!sacrifice && !full;
  if (needsFull && !anyPhase) fail("SMT.Transform.FullRequired");
  if (sacrifice && demons.some(d => d.system.clan === "mitama")) fail("SMT.Transform.NoMitamaSacrifice");
  const mitama = b.system.clan === "mitama" ? b : a.system.clan === "mitama" ? a : null;
  if (mitama && !sacrifice) {
    const target = mitama === a ? b : a;
    const bonuses = CONFIG.SMT.fusion.mitamaStats[fusionKey(demonSpecies(mitama))];
    if (!bonuses) fail("SMT.Transform.NoResult");
    return { kind: "mitama", name: demonSpecies(target), target, mitama, bonuses, level: target.system.level };
  }
  const explicit = specialFusionResult(demons) ?? (sacrifice ? specialFusionResult([a, b]) : null);
  let name = explicit?.name, kind = explicit ? "special" : "normal";
  const ae = elementKey(a), be = elementKey(b);
  if (!name && ae && be) { name = mitamaResultFor(ae, be); kind = "mitamaCreation"; }
  else if (!name && (ae || be)) {
    const target = ae ? b : a;
    const direction = rankShiftFusion(ae || a.system.clan, be || b.system.clan);
    name = rankShiftResult(target.system.clan, target.system.level, direction, { cursed, roster: allDemonStats() })?.name;
    kind = "rankshift";
  } else if (!name) {
    const element = elementClanFor(a.system.clan, b.system.clan);
    if (element) { name = sourceFor(element)?.name; kind = "element"; }
    else {
      const clan = crossClanFusion(a.system.clan, b.system.clan, { cursed });
      name = resultDemonFor(clan, computeFusionLevel(a.system.level, b.system.level), { roster: allDemonStats() })?.name;
    }
  }
  const special = name ? explicit ?? (sacrifice ? specialFusionResult(demons, name) : null) : null;
  if (needsFull && !special?.triple) fail("SMT.Transform.FullRequired");
  if (!name) fail("SMT.Transform.NoResult");
  if (special) { name = special.name; kind = "special"; }
  const stats = sourceFor(name);
  if (!stats) fail("SMT.Transform.ImportRequired");
  const level = sacrifice && !special?.triple ? Math.max(stats.level, sacrifice.system.level) : stats.level;
  return { kind, name: stats.name, stats, level, sacrifice: !!sacrifice, triple: !!special?.triple, cursed };
}

// Luck Smiles and Once a Snake may be learned more than once (p.110), so a second copy
// is a real choice rather than a duplicate.
const repeatableSkill = name => CONFIG.SMT.creation.repeatableSkills.some(value => fusionKey(value) === fusionKey(name));

export function inheritanceOptions(candidates, result, initial, { count, mitama = false, hasWings = false } = {}) {
  const seen = new Set(initial.map(item => fusionKey(item.name)));
  return candidates.filter(item => {
    const key = fusionKey(item.name);
    if ((seen.has(key) && !repeatableSkill(item.name)) || !specialInheritanceAllowed(item, result, { mitama, hasWings })) return false;
    const valid = selectInheritedSkills([{ name: item.name, inheritanceType: item.system?.inheritanceType ?? "" }],
      { count: 1, resultInheritance: result.inheritTraits ?? result.system?.inheritTraits ?? "" }).length;
    if (valid) seen.add(key);
    return valid;
  });
}

export function validateInheritance(names, candidates, result, initial, options) {
  const eligible = inheritanceOptions(candidates, result, initial, options);
  // Each pick takes its own eligible copy, so a repeatable skill can be taken twice
  // only when two copies are on offer.
  const chosen = names.map(name => {
    const at = eligible.findIndex(item => fusionKey(item.name) === fusionKey(name));
    return at < 0 ? fail("SMT.Transform.InvalidInheritance") : eligible.splice(at, 1)[0];
  });
  const once = chosen.filter(item => !repeatableSkill(item.name)).map(item => fusionKey(item.name));
  if (new Set(once).size !== once.length
      || chosen.length > Math.min(options.count, CONFIG.SMT.fusion.skillCap - initial.length)) fail("SMT.Transform.InvalidInheritance");
  return chosen.map(item => { const data = sourceObject(item); delete data._id; return data; });
}

export async function increaseDemonStats(system, targetLevel, { sacrifice = false, chooseStat, rollD10, fateActor = null } = {}) {
  const out = clone(system), start = out.level;
  const choose = chooseStat ?? ((list = statNames()) => chooseValue("SMT.Creation.Growth", list.map(stat => ({ value: stat, label: game.i18n.localize(CONFIG.SMT.stats[stat]) }))));
  // A free choice is among the stats still below the cap (p.49).
  const pickOpen = async open => {
    const stat = await choose(open);
    if (!open.includes(stat)) fail("SMT.Transform.Cancelled");
    return stat;
  };
  const roll = rollD10 ?? (async () => {
    let result = await new Roll("1d10").evaluate();
    if (fateActor) {
      const { settleFateRoll } = await import("./fate.mjs");
      ({ roll: result } = await settleFateRoll(fateActor, result, {
        label: game.i18n.localize("SMT.LevelUp.StatGrowth"), formula: "1d10"
      }));
    }
    return result.total;
  });
  const add = (stat, amount = 1) => { if (!statNames().includes(stat)) fail("SMT.Transform.Cancelled"); out[stat] = Math.min(CONFIG.SMT.statCap, Number(out[stat]) + amount); };
  let remaining = Math.max(0, targetLevel - start);
  if (sacrifice) {
    const rule = CONFIG.SMT.fusion.sacrificeGrowth;
    while (remaining >= rule.levels) {
      for (const stat of statNames()) add(stat, rule.all);
      const favored = statNames().includes(out.favoredStat) ? out.favoredStat : await choose();
      add(favored, rule.favored);
      for (let i = 0; i < rule.chosen; i++) add(await choose());
      remaining -= rule.levels;
    }
  }
  while (remaining-- > 0) {
    const growth = statGrowthFor(await roll(), out.favoredStat);
    const open = statNames().filter(stat => Number(out[stat]) < CONFIG.SMT.statCap);
    // Every stat at the cap: the level still comes, with nothing left to raise.
    if (!open.length) continue;
    const capped = cappedGrowthStat(growth.stat, open, ruling("cappedGrowth"));
    if (capped.lost) continue;
    add(capped.stat ?? await pickOpen(open));
  }
  out.level = targetLevel;
  return out;
}

function printedPayload(stats) {
  const { system } = buildDemonSystem(stats);
  return { name: stats.name, type: "demon", system, items: buildDemonSkills(stats),
    flags: { "smt-rpg": { sourceStatblock: clone(stats), characterInitialized: true } } };
}

export async function prepareFusion(options) {
  requireGM();
  await loadDemonStats();
  const resolved = resolveFusionIngredients(options);
  const recipe = fusionRecipe(resolved.demons, { cursed: cursedParty(), full: game.settings.get("smt-rpg", "kagutsuchiPhase") === 8 });
  // A demon PC who fuses becomes the result, so the manifestation cap applies:
  // no level above the party level (pp.85, 87). Cards may exceed it until manifested.
  if (resolved.pc && recipe.level > activePartyLevel()) fail("SMT.Transform.PartyLevel");
  let payload, candidates, allowed;
  if (recipe.kind === "mitama") {
    payload = cardSnapshot(recipe.target);
    // p.84 changes stats, one skill and Fate; the demon's own state carries over.
    const held = recipe.target.system ?? {};
    for (const key of ["exp", "ailment", "deathAilment", "curseAilment", "ailmentSaveFailed", "actionLedger", "useLedger"]) {
      if (held[key] !== undefined) payload.system[key] = clone(held[key]);
    }
    for (const res of ["hp", "mp"]) {
      if (Number.isFinite(held[res]?.value)) payload.system[res] = { ...payload.system[res], value: held[res].value };
    }
    for (const stat of recipe.bonuses) payload.system[stat] = Math.min(CONFIG.SMT.statCap, payload.system[stat] + CONFIG.SMT.fusion.mitamaStatIncrease);
    payload.system.fateMaxPenalty = (payload.system.fateMaxPenalty ?? 0) + CONFIG.SMT.fusion.mitamaFatePenalty;
    candidates = skills(recipe.mitama); allowed = 1;
  } else {
    payload = printedPayload(recipe.stats);
    candidates = resolved.demons.flatMap(skills);
    allowed = inheritedSkillCount(candidates.length);
  }
  const initial = skills(payload);
  return { ...resolved, recipe, payload, candidates, initial, allowed,
    fingerprints: resolved.cards.map(card => JSON.stringify(card)),
    pcFingerprint: resolved.pc ? JSON.stringify(resolved.pc.toObject()) : null };
}

// The UI supplies chosen names; omitting the list opens the same choice dialog.
export async function fusePartyDemons(options) {
  const prepared = await prepareFusion(options);
  let selected = options.inheritNames;
  if (selected === undefined) {
    const { chooseInheritance } = await import("./transformation-ui.mjs");
    selected = await chooseInheritance(prepared);
    if (!selected) return null;
  }
  const { recipe, payload, candidates, initial, allowed, pc, cards } = prepared;
  // A real PC can spend its existing session Fate on sacrifice growth (p.59).
  // Future cards have no such pool. Track only this operation's exact debits;
  // unrelated edits during a Fate dialog must still invalidate the preview.
  const expectedPC = pc ? JSON.parse(prepared.pcFingerprint) : null;
  const fateActor = pc ? {
    id: pc.id, type: pc.type, hasPlayerOwner: pc.hasPlayerOwner,
    getFlag: (...args) => pc.getFlag?.(...args),
    get system() { return pc.system; },
    async update(changes) {
      const value = changes["system.fatePoints.value"];
      if (JSON.stringify(pc.toObject()) !== JSON.stringify(expectedPC)
          || Object.keys(changes).length !== 1 || value < 0
          || value !== pc.system.fatePoints.value - CONFIG.SMT.fate.cost) fail("SMT.Transform.Stale");
      // A refused debit is no payment: the Fate spender reads the balance back and
      // grants nothing, and the expected snapshot keeps the balance that is really there.
      try { await checkedUpdate(pc, changes); }
      catch (error) { if (error instanceof WriteRefused) return; throw error; }
      expectedPC.system.fatePoints.value = value;
      // Foundry stamps its own modification metadata on this authorized debit.
      // Copy that metadata only; every gameplay field keeps its expected value.
      const metadata = pc.toObject()._stats;
      if (metadata) expectedPC._stats = clone(metadata);
    }
  } : null;
  const names = Array.isArray(selected) ? selected : selected.names;
  const hasWings = options.hasWings ?? selected.hasWings ?? false;
  payload.items = [...initial, ...validateInheritance(names, candidates, payload.system, initial,
    { count: allowed, mitama: recipe.kind === "mitama", hasWings })];
  if (recipe.level > payload.system.level) payload.system = await increaseDemonStats(payload.system, recipe.level, { ...options, sacrifice: true, fateActor });
  if (pc) prepared.pcFingerprint = JSON.stringify(expectedPC);
  let before, eventBefore;
  return changeParty(async state => {
    const fresh = resolveFusionIngredients(options, state);
    if (fresh.cards.some((card, i) => JSON.stringify(card) !== prepared.fingerprints[i])
        || (pc && JSON.stringify(pc.toObject()) !== prepared.pcFingerprint)) fail("SMT.Transform.Stale");
    const currentRecipe = fusionRecipe(fresh.demons, { cursed: cursedParty(), full: game.settings.get("smt-rpg", "kagutsuchiPhase") === 8 });
    if (currentRecipe.name !== recipe.name || currentRecipe.level !== recipe.level
        || (pc && currentRecipe.level > activePartyLevel())) fail("SMT.Transform.Stale");
    if (pc) {
      // Start rollback coverage only when this request owns the write.
      before = pc.toObject();
      eventBefore = snapshotLevelEvents(pc);
      await replaceDemonForm(pc, payload, { resetLevelEvents: recipe.kind !== "mitama", refresh: recipe.kind !== "mitama" });
    }
    state.cards = state.cards.filter(card => !cards.some(used => used.id === card.id));
    if (!pc) {
      const actorData = recipe.kind === "mitama" ? clone(payload) : cardSnapshot(payload);
      const card = { id: foundry.utils.randomID(), name: payload.name, species: speciesKey(payload), actorData, ownerId: "" };
      state.cards.push(card); return card;
    }
    return pc;
  }, { onError: async error => { if (before) await restoreFormTransaction(pc, before, eventBefore, error); } });
}

async function restoreActor(actor, before) {
  const { items, effects, _id, ...data } = before;
  const saved = new Map(items.map(item => [item._id, item]));
  const current = new Map(actor.toObject().items.map(item => [item._id, item]));
  const added = [...current.keys()].filter(id => !saved.has(id));
  if (added.length) await checkedDelete(actor, "Item", added);
  // not read back: confirmed below by type and form; derived values on the live system differ from the snapshot
  await actor.update(data, { recursive: false });
  const form = ["level", "species", ...statNames()].filter(key => data.system?.[key] !== undefined);
  if (actor.type !== data.type || !landed(actor, Object.fromEntries(form.map(key => [`system.${key}`, data.system[key]]))))
    throw new WriteRefused(actor.uuid ?? actor.id ?? "");
  const missing = items.filter(item => !current.has(item._id));
  const changed = items.filter(item => current.has(item._id)
    && JSON.stringify(current.get(item._id)) !== JSON.stringify(item));
  if (missing.length) {
    const restored = await checkedCreate(actor, "Item", missing, { keepId: true, keepEmbeddedIds: true });
    // Foundry may add creator ownership on creation, including for owned Items.
    for (const doc of restored) {
      const original = saved.get(doc.id);
      if (original.ownership && JSON.stringify(doc.ownership) !== JSON.stringify(original.ownership)) {
        changed.push({ _id: doc.id, ownership: original.ownership });
      }
    }
  }
  // A refused put-back leaves item text, not a payment: it is logged, not thrown.
  await checkedUpdateEmbedded(actor, "Item", changed, { recursive: false })
    .catch(error => console.error("smt-rpg | item contents not put back", error));
}

// The per-form limits live in a GM-owned world setting, outside the Actor's
// snapshot. Restore that one entry as well if a later card write/growth fails.
// Attempt both repairs and retain the triggering error even if a repair fails.
async function restoreFormTransaction(actor, before, eventBefore, originalError) {
  const failures = [];
  try {
    if (JSON.stringify(actor.toObject()) !== JSON.stringify(before)) await restoreActor(actor, before);
  } catch (error) { failures.push(error); }
  try { await restoreLevelEvents(actor, eventBefore); } catch (error) { failures.push(error); }
  if (failures.length) {
    console.error("smt-rpg | Form rollback incomplete", { originalError, failures });
    ui.notifications.error(game.i18n.localize("SMT.Transform.RollbackFailed"));
  }
}

// `refresh: false` keeps the actor's current HP, MP, ailments and ledgers (Mitama, p.84).
// What a character keeps through a form change. p.85 says to "Recalculate Values" and
// grants no recovery. formChangeResources: "keep" (default) — current HP and MP
// (within the new maxima) and ailments stay; "refill" — the new form starts full with
// the card's condition. formChangeUses: "keep" (default) — limited-use skills stay
// spent for their period (p.96); "fresh" — the new form's copies start unused.
// A form change is not a new turn: the action budget (p.63) and the round's markers
// stay whichever reading is chosen. Endure (p.110) is a once-per-combat use, so it
// follows the limited uses; a kept Freeze or Shock keeps its failed save (p.68).
export function formChangeCarry(prior, { resources = ruling("formChangeResources"), uses = ruling("formChangeUses") } = {}) {
  const keep = {};
  for (const key of ["actionLedger", "catchFailedRound"])
    if (prior?.[key] !== undefined) keep[key] = clone(prior[key]);
  // "Fresh" overrides whatever the incoming form carries, so a stored card or payload
  // cannot bring a spent Endure or a used ledger with it.
  if (uses !== "fresh") {
    keep.useLedger = clone(prior?.useLedger ?? {});
    if (prior?.endureUsed !== undefined) keep.endureUsed = !!prior.endureUsed;
  } else {
    keep.useLedger = {};
    keep.endureUsed = false;
  }
  const holdResources = resources !== "refill";
  if (holdResources) for (const key of ["ailment", "deathAilment", "curseAilment", "ailmentSaveFailed"])
    if (prior?.[key] !== undefined) keep[key] = prior[key];
  return { keep, holdResources, hp: Number(prior?.hp?.value), mp: Number(prior?.mp?.value) };
}

export async function replaceDemonForm(actor, payload, { resetLevelEvents = true, refresh = true } = {}) {
  const previousLevel = actor.system.level;
  const prior = sourceObject(actor);
  const keep = Object.fromEntries(["macca", "reason", "gender", "age", "endorsements", "background1", "background2", "goal", "contacts", "bonds", "notes", "alignment"]
    .filter(key => prior.system[key] !== undefined).map(key => [key, prior.system[key]]));
  // p.59 grants Fate at session start. A new form recalculates its maximum,
  // without refunding points already spent (including these growth rerolls).
  if (Number.isFinite(actor.system.fatePoints?.value)) keep.fatePoints = { value: actor.system.fatePoints.value };
  const carry = formChangeCarry(prior.system);
  Object.assign(keep, carry.keep);
  // Identity, currency, narrative and equipment survive; every demon combat stat
  // comes from the card. Gear cannot grant human bonuses after the type change.
  const system = { hpMaxOverride: 0, mpMaxOverride: 0, fateMaxOverride: 0, fateMaxPenalty: 0,
    inheritTraits: "", favoredStat: "", evolvePath: { demonName: "", level: 0, partyLevel: 0 },
    ...clone(payload.system), ...keep };
  // EXP never goes down (p.49). A form that changes the level starts at the demon curve's
  // floor for it ("as though they'd just then reached"); one that keeps the level keeps
  // its EXP, raised to that floor when a human's EXP sits below the demon curve.
  const floor = expThresholdForLevel(system.level, CONFIG.SMT.expMultipliers?.demon ?? 1.3);
  system.exp = previousLevel === system.level ? Math.max(Number(actor.system.exp) || 0, floor) : floor;
  const oldSkills = [...actor.items].filter(item => item.type === "skill");
  await checkedDelete(actor, "Item", oldSkills.map(item => item.id));
  const flags = clone(prior.flags ?? {});
  flags["smt-rpg"] = { ...(flags["smt-rpg"] ?? {}), sourceStatblock: payload.flags?.["smt-rpg"]?.sourceStatblock ?? null,
    classSkillsLearned: payload.flags?.["smt-rpg"]?.classSkillsLearned ?? [], characterInitialized: true };
  if (resetLevelEvents) flags["smt-rpg"].levelEventState = {};
  await actor.update({ type: "demon", system, flags }, { recursive: false }); // not read back: confirmed below by type and form
  // Derived fields (maxima) differ from the stored payload, so the form is read back by
  // its type, level, clan, species and stats.
  const formKeys = ["level", "clan", "species", ...statNames()].filter(key => system[key] !== undefined);
  if (actor.type !== "demon" || !landed(actor, Object.fromEntries(formKeys.map(key => [`system.${key}`, system[key]]))))
    throw new WriteRefused(actor.uuid ?? actor.id ?? "");
  await checkedCreate(actor, "Item", skills(payload));
  if (carry.holdResources) {
    const held = (value, max) => Number.isFinite(value) ? Math.max(0, Math.min(value, max)) : max;
    await checkedUpdate(actor, { "system.hp.value": held(carry.hp, actor.system.hp.max), "system.mp.value": held(carry.mp, actor.system.mp.max),
      "system.fatePoints.value": actor.system.fatePoints.value });
  } else if (refresh) await checkedUpdate(actor, { "system.hp.value": actor.system.hp.max, "system.mp.value": actor.system.mp.max,
    "system.fatePoints.value": actor.system.fatePoints.value });
  if (resetLevelEvents) {
    const { resetLevelEvents: resetEvents } = await import("./level-events.mjs");
    await resetEvents(actor);
  }
  return actor;
}

export async function manifestDemon({ actor, cardId, inheritNames, hasWings = false }) {
  requireGM();
  if (!actor || !["human", "demon"].includes(actor.type) || !activePartyActors().some(pc => pc.id === actor.id)) fail("SMT.Transform.InvalidPC");
  const card = partyState().cards.find(row => row.id === cardId) ?? fail("SMT.Party.CardMissing");
  if (card.actorData.system.level > activePartyLevel()) fail("SMT.Transform.PartyLevel");
  const previewActor = JSON.stringify(actor.toObject());
  const payload = clone(card.actorData), initial = skills(payload), candidates = inheritableSkills(actor);
  const allowed = Math.floor(payload.system.level / CONFIG.SMT.fusion.manifestInheritanceDivisor) + 1;
  let selected = inheritNames;
  if (selected === undefined) {
    const { chooseInheritance } = await import("./transformation-ui.mjs");
    selected = await chooseInheritance({ payload, initial, candidates, allowed });
    if (!selected) return null;
    hasWings = selected.hasWings;
  }
  payload.items = [...initial, ...validateInheritance(Array.isArray(selected) ? selected : selected.names,
    candidates, payload.system, initial, { count: allowed, hasWings })];
  let before, eventBefore;
  return changeParty(async state => {
    const current = state.cards.find(row => row.id === cardId);
    if (JSON.stringify(current) !== JSON.stringify(card) || !state.memberIds.includes(actor.id)
        || game.actors.get(actor.id) !== actor || JSON.stringify(actor.toObject()) !== previewActor
        || payload.system.level > activePartyLevel()) fail("SMT.Transform.Stale");
    before = actor.toObject();
    eventBefore = snapshotLevelEvents(actor);
    await replaceDemonForm(actor, payload);
    state.cards = state.cards.filter(row => row.id !== cardId);
    return actor;
  }, { onError: async error => { if (before) await restoreFormTransaction(actor, before, eventBefore, error); } });
}

export function evolutionAvailable(actor, { starterException = false } = {}) {
  if (actor?.type !== "demon") return false;
  const path = actor.system.evolvePath;
  if (!path?.demonName || !path.level || actor.system.level < path.level) return false;
  if (starterException && ((fusionKey(demonSpecies(actor)) === "pixie" && fusionKey(path.demonName) === "highpixie")
      || (fusionKey(demonSpecies(actor)) === "minifrost" && fusionKey(path.demonName) === "jackfrost"))) return true;
  return activePartyLevel() >= (path.partyLevel || sourceFor(path.demonName)?.level || Infinity);
}

export async function evolveDemon({ actor, inheritNames, hasWings = false, starterException = false, ...growthOptions }) {
  requireGM(); await loadDemonStats();
  if (!activePartyActors().some(pc => pc.id === actor?.id) || !evolutionAvailable(actor, { starterException })) fail("SMT.Transform.CannotEvolve");
  const stats = sourceFor(actor.system.evolvePath.demonName) ?? fail("SMT.Transform.ImportRequired");
  return commitEvolution(actor, printedPayload(stats), { inheritNames, hasWings, growthOptions,
    stillAvailable: () => evolutionAvailable(actor, { starterException }) });
}

// Shared by demon evolution and the Manikin's Sakahagi evolution: choose inheritance,
// change form, then advance a regressed level by the normal level-up rules (p.85).
async function commitEvolution(actor, payload, { inheritNames, hasWings = false, growthOptions = {}, stillAvailable }) {
  const previewActor = JSON.stringify(actor.toObject());
  const initial = skills(payload), candidates = inheritableSkills(actor), allowed = CONFIG.SMT.fusion.evolutionInherited;
  let selected = inheritNames;
  if (selected === undefined) {
    const { chooseInheritance } = await import("./transformation-ui.mjs");
    selected = await chooseInheritance({ payload, initial, candidates, allowed });
    if (!selected) return null;
    hasWings = selected.hasWings;
  }
  payload.items = [...initial, ...validateInheritance(Array.isArray(selected) ? selected : selected.names,
    candidates, payload.system, initial, { count: allowed, hasWings })];
  let before, eventBefore;
  return withPartyTransaction(async () => {
    if (!activePartyActors().includes(actor) || JSON.stringify(actor.toObject()) !== previewActor
        || !stillAvailable()) fail("SMT.Transform.Stale");
    before = actor.toObject();
    eventBefore = snapshotLevelEvents(actor);
    const oldLevel = actor.system.level;
    await replaceDemonForm(actor, payload);
    // Regression advances normally, including player choices and class/extra
    // skills. Sacrificial growth deliberately follows a separate path above.
    while (actor.system.level < oldLevel) {
      await checkedUpdate(actor, { "system.exp": expThresholdForLevel(actor.system.level + 1, 1.3) });
      const levelBefore = actor.system.level;
      await actor.levelUp({ ...growthOptions, offerEvolution: false });
      if (actor.system.level <= levelBefore) fail("SMT.Transform.Cancelled");
    }
    // A demon keeping its level keeps its EXP; a human moves to the demon curve (p.85).
    if (actor.system.level === oldLevel && before.type === "demon") await checkedUpdate(actor, { "system.exp": before.system.exp });
    return actor;
  }, { onError: async error => { if (before) await restoreFormTransaction(actor, before, eventBefore, error); } });
}

// Manikins (p.47) are demons under the human rules. They keep Null Dark only while
// they are Manikins, so a Null Dark skill never carries into a new form.
export const isManikin = actor => actor?.type === "human" && actor.system?.subclass === "manikin";
const grantsNullDark = item => resolvePassiveEffect(item, CONFIG.SMT.passiveEffects)?.id === "nullDark";
function inheritableSkills(actor) {
  return skills(actor).filter(item => !(isManikin(actor) && grantsNullDark(item)));
}

// p.47: "When the party level is 60 or higher, if their evil tendency is strong, they
// can evolve to Sakahagi". The tendency is the GM's reading of the character, so the
// caller states it; the party level is checked here.
export function sakahagiAvailable(actor) {
  return isManikin(actor) && activePartyActors().some(pc => pc.id === actor.id)
    && activePartyLevel() >= CONFIG.SMT.manikin.sakahagiPartyLevel;
}

export async function evolveManikin({ actor, evilTendency = false, inheritNames, hasWings = false, ...growthOptions }) {
  requireGM(); await loadDemonStats();
  if (!sakahagiAvailable(actor)) fail("SMT.Transform.CannotEvolve");
  if (evilTendency !== true) fail("SMT.Transform.SakahagiTendency");
  const stats = allDemonStats().find(row => fusionKey(row.name) === fusionKey(CONFIG.SMT.manikin.evolution))
    ?? fail("SMT.Transform.ImportRequired");
  // Sakahagi is printed as a boss (p.221) with doubled HP and MP (p.275). A PC is not a
  // boss: drop the trait and the printed pool overrides so the PC formula applies.
  const payload = printedPayload(stats);
  delete payload.system.isBoss; delete payload.system.bossProfile;
  Object.assign(payload.system, { hpMaxOverride: 0, mpMaxOverride: 0, fateMaxOverride: 0 });
  delete payload.system.hp; delete payload.system.mp; delete payload.system.fatePoints;
  return commitEvolution(actor, payload, { inheritNames, hasWings, growthOptions,
    stillAvailable: () => sakahagiAvailable(actor) });
}

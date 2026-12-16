// rewards.mjs — combat-end EXP / macca / loot payout (p.46, p.48)

import { SMT } from "../config.mjs";
import { heldItemsAllowed } from "./gear.mjs";
import { foeDrops } from "./boss-list.mjs";
import { withInventoryTransaction } from "./inventory-queue.mjs";
import { checkedUpdate, checkedSetFlag, readPath, WriteRefused } from "./write-check.mjs";

const FLAG_SCOPE = "smt-rpg";
const PAID_KEY = "rewardsPaid";
const PARTICIPANTS_KEY = "rewardParticipants";
const PENDING_KEY = "rewardPending";
const PAYMENTS_KEY = "rewardPayments";
const LOOT_KEY = "rewardLootPayments";
const GROUND_KEY = "rewardGroundPayments";

// Reward recipients; npc is the foe sheet and never gets paid.
const RECIPIENT_TYPES = ["human", "fiend", "demon"];

// In-flight guard (keyed by combat id) closing the await window the persisted
// rewardsPaid flag leaves open between the auto-hook and manual-tracker payouts.
const _inFlight = new Map();

// Floor nonnegative source amounts. No printed rule caps rewards at a million.
export function sanitizeRewardValue(value) {
  if (!Number.isFinite(value)) return 0;
  const amount = Math.max(0, Math.floor(value));
  return Number.isSafeInteger(amount) ? amount : 0;
}

function checkedTotal(value) {
  if (!Number.isSafeInteger(value) || value < 0) throw new RangeError("SMT.Rewards.UnsafeTotal");
  return value;
}

// EXP multiplier for a foe `gap` levels above the party (p.48): factor^floor(gap/step).
export function expMultiplierForGap(gap) {
  const g = Number(gap) || 0;
  const { threshold, step, factor } = CONFIG.SMT.rewards.expBonus;
  if (g < threshold || step <= 0) return 1;
  return Math.pow(factor, Math.floor(g / step));
}

// EXP one foe grants after the gap doubling (p.48).
export function expForDefeat(baseExp, foeLevel, partyLevel) {
  const base = sanitizeRewardValue(baseExp);
  if (base <= 0) return 0;
  const gap = (Number(foeLevel) || 0) - (Number(partyLevel) || 0);
  return checkedTotal(base * expMultiplierForGap(gap));
}

// Party level for the gap bonus (p.48): the highest level among the levels given.
export function partyLevelOf(levels) {
  let max = 0;
  for (const lvl of levels ?? []) {
    const n = Number(lvl) || 0;
    if (n > max) max = n;
  }
  return max;
}

// Per-recipient macca: "per-pc" gives each the full total, else an even floored split.
export function maccaShares(total, recipientCount, mode) {
  const t = sanitizeRewardValue(total);
  const n = Math.max(0, Math.floor(Number(recipientCount) || 0));
  if (t <= 0 || n <= 0) return 0;
  if (mode === "per-pc") return t;
  return Math.floor(t / n);
}

// Clean one author-typed drop name: strip HTML-significant chars, collapse, cap.
export function sanitizeDropName(name) {
  if (typeof name !== "string") return "";
  return name
    .replace(/[<>&"'`]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 100);
}

// Printed placeholders and annotated absence remain on the source stat block;
// they are not names of loot the system may manufacture.
const unresolvedDrop = name => /^(?:none\b|drop items$|\?+$)/i.test(name);
function dropNotes(value) {
  return String(value ?? "").split(/[,\n]/).map(sanitizeDropName)
    .filter(name => unresolvedDrop(name) && name.toLowerCase() !== "none");
}

// Parse one foe's drops (comma/newline separated) into clean, deduped names.
export function parseDropItems(dropsString) {
  if (typeof dropsString !== "string" || !dropsString.trim()) return [];
  const seen = new Set();
  const out = [];
  for (const raw of dropsString.split(/[,\n]/)) {
    const name = sanitizeDropName(raw);
    if (!name || unresolvedDrop(name)) continue;
    const key = name.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(name);
  }
  return out;
}

// Orchestration (GM-gated)

export function canGrantRewards() {
  return game.user.isGM;
}

// Configured macca distribution mode, validated against config; falls back to default.
export function maccaDistributionMode() {
  let mode;
  try {
    mode = game.settings.get(FLAG_SCOPE, "maccaDistribution");
  } catch (_err) {
    mode = null;
  }
  return mode in CONFIG.SMT.rewards.maccaDistributionModes
    ? mode
    : CONFIG.SMT.rewards.maccaDistributionDefault;
}

// Whether a disposition is excluded from the harvest (friendly casualties, p.48).
function _isExcludedFoeDisposition(disposition) {
  const D = foundry.CONST.TOKEN_DISPOSITIONS;
  return CONFIG.SMT.rewards.excludedFoeDispositions.some(name => D[name] === disposition);
}

// Participation is a PC identity, not the complement of the defeated-foe list.
// A charmed PC remains a recipient; an undefeated enemy is never a recipient.
function _isParticipatingPC(combatant) {
  const actor = combatant.actor;
  if (!actor || !RECIPIENT_TYPES.includes(actor.type)) return false;
  const members = game.settings?.get("smt-rpg", "partyState")?.memberIds ?? [];
  if (actor.hasPlayerOwner || members.includes(actor.id) || actor.getFlag?.(FLAG_SCOPE, "characterInitialized")) return true;
  const disposition = combatant.token?.disposition ?? actor.prototypeToken?.disposition;
  return ["human", "fiend"].includes(actor.type) && disposition !== foundry.CONST.TOKEN_DISPOSITIONS.HOSTILE;
}

// A combatant's species, ignoring case and a copy number ("Ose Hallel 2").
const speciesKey = actor => String(actor?.system?.species || actor?.flags?.[FLAG_SCOPE]?.sourceStatblock?.name || actor?.name || "")
  .trim().replace(/\s+\d+$/, "").toLowerCase();

// Defeated foes (p.48): distinct combatants at 0 HP OR flagged Defeated in the tracker, minus friendly casualties.
export function harvestFoes(combat) {
  const foes = [];
  const seen = new Set();
  const present = new Set([...(combat?.combatants ?? [])].map(c => speciesKey(c.actor)));
  const aides = Object.fromEntries(Object.entries(CONFIG.SMT.rewards?.aidesWithoutReward ?? {})
    .map(([aide, master]) => [aide.toLowerCase(), master.toLowerCase()]));
  for (const combatant of combat?.combatants ?? []) {
    const actor = combatant.actor;
    if (!actor || seen.has(combatant.id) || _isParticipatingPC(combatant)) continue;
    // Downed = 0 HP, the Death ailment, or the combat tracker's Defeated flag (skull); the
    // same test that ends a combat (p.63), so a foe that ends the fight is also paid for.
    const downed = (Number(actor.system?.hp?.value) || 0) <= 0 || combatant.isDefeated === true || actor.system?.deathAilment === true;
    if (!downed) continue;
    const disposition = combatant.token?.disposition
      ?? actor.prototypeToken?.disposition
      ?? foundry.CONST.TOKEN_DISPOSITIONS.HOSTILE;
    if (_isExcludedFoeDisposition(disposition)) continue;
    seen.add(combatant.id);
    // Synthetic token actors may share a base Actor id. The combatant, not the
    // base document, identifies this particular defeated enemy and its payout.
    foes.push({ id: combatant.id, uuid: combatant.uuid, actorId: actor.id, name: actor.name, system: actor.system,
      raised: raisedDemonSteps(actor), printedBoss: isPrintedBoss(actor),
      unrewarded: present.has(aides[speciesKey(actor)]) });
  }
  return foes;
}

// Recipients (p.69): distinct participating PCs; downed PCs are kept.
export function rewardRecipients(combat, foes) {
  const recipients = [];
  const seen = new Set();
  for (const combatant of combat?.combatants ?? []) {
    const actor = combatant.actor;
    if (!actor || seen.has(actor.id)) continue;
    if (!_isParticipatingPC(combatant)) continue;
    seen.add(actor.id);
    recipients.push(actor);
  }
  // A PC who fled still participated (p.69). Departure removes the combatant,
  // so retain its document reference for the eventual combat-end payout.
  for (const uuid of combat?.getFlag?.(FLAG_SCOPE, PARTICIPANTS_KEY) ?? []) {
    const actor = globalThis.fromUuidSync?.(uuid) ?? game.actors?.get(uuid.replace(/^Actor\./, ""));
    if (!actor || seen.has(actor.id)) continue;
    seen.add(actor.id);
    recipients.push(actor);
  }
  return recipients;
}

export async function recordRewardParticipants(combat) {
  if (!game.user.isGM || !combat) return;
  const prior = combat.getFlag(FLAG_SCOPE, PARTICIPANTS_KEY) ?? [];
  const participants = [...combat.combatants].filter(_isParticipatingPC).map(c => c.actor.uuid ?? `Actor.${c.actor.id}`);
  await checkedSetFlag(combat, FLAG_SCOPE, PARTICIPANTS_KEY, [...new Set([...prior, ...participants])]);
}

// A Boss trait the GM gives (p.123) adds about ten times the boss's level to both EXP
// and macca. An imported printed boss already prints its rewards, so it adds nothing.
export function assignedBossBonus(foe) {
  // A boss on the optional Boss HP/MP List (pp.124-125) is paid the list's figures instead.
  if (foe?.system?.bossListRow) return 0;
  if (!foe?.system?.isBoss || (foe.printedBoss ?? isPrintedBoss(foe))) return 0;
  return CONFIG.SMT.bossRewardPerLevel * Math.max(0, Number(foe.system.level) || 0);
}
const isPrintedBoss = actor => !!(actor?.getFlag?.("smt-rpg", "sourceStatblock") ?? actor?.flags?.["smt-rpg"]?.sourceStatblock)?.boss;

// Who holds the shared loot, and what they receive. p.34: a fiend cannot hold Gear, so
// the stash is the first sorted recipient who can hold all of it. With only fiends, the
// Gear they cannot hold is `ground`: set down where the fight was, for anyone to pick up
// (p.115), not lost.
export function lootStash(sortedRecipients, loot) {
  const holdsAll = actor => heldItemsAllowed(actor.type, loot).length === loot.length;
  const holder = sortedRecipients.find(holdsAll) ?? sortedRecipients[0];
  if (!holder) return { holders: [], loot, ground: [] };
  const held = heldItemsAllowed(holder.type, loot);
  return { holders: [holder], loot: held, ground: loot.filter(item => !held.includes(item)) };
}

// Set the Gear nobody could hold down on the combat's scene, once per payment. The
// scene keeps the payment's receipt beside the rows in one write, so a retry after
// someone picked the Gear up does not set it down again.
async function setDownRewardLoot(combat, plan) {
  if (!plan.ground?.length) return;
  const scene = combat.scene ?? globalThis.canvas?.scene;
  if (!scene) return;
  const { groundItems } = await import("./inventory-transfer.mjs");
  await withInventoryTransaction(async () => {
    const ground = groundItems(scene), delivered = scene.getFlag(FLAG_SCOPE, GROUND_KEY) ?? [];
    if (delivered.includes(plan.id) || ground.some(row => row.rewardPayment === plan.id)) return;
    const rows = plan.ground.map(itemData => ({ id: foundry.utils.randomID(), itemData: structuredClone(itemData),
      x: null, y: null, rewardPayment: plan.id }));
    await checkedUpdate(scene, { [`flags.${FLAG_SCOPE}.droppedItems`]: [...ground, ...rows],
      [`flags.${FLAG_SCOPE}.${GROUND_KEY}`]: [...delivered, plan.id] });
  });
}

// Demons raised like a PC grant 10% more EXP and macca "per special effect added or
// per level increased" (p.275): 10 levels and 3 skills is +130%. Counted against the
// imported stat block: levels above its printed level, skills it does not list, and
// Mitama fusions (each leaves one Fate penalty, p.84). A hand-built foe has no
// printed baseline and stays as entered.
export function raisedDemonSteps(actor) {
  const printed = actor?.getFlag?.(FLAG_SCOPE, "sourceStatblock") ?? actor?.flags?.[FLAG_SCOPE]?.sourceStatblock;
  if (!printed) return 0;
  const key = name => String(name ?? "").normalize("NFKD").replace(/[^a-z0-9]/gi, "").toLowerCase();
  const listed = new Set((printed.skills ?? []).map(skill => key(skill.name)));
  const levels = Math.max(0, (Number(actor.system?.level) || 0) - (Number(printed.level) || 0));
  const skills = [...(actor.items ?? [])].filter(item => item.type === "skill" && !listed.has(key(item.name))).length;
  const perMitama = CONFIG.SMT.fusion?.mitamaFatePenalty || 1;
  const mitama = Math.floor(Math.max(0, Number(actor.system?.fateMaxPenalty) || 0) / perMitama);
  return levels + skills + mitama;
}
export function raisedReward(value, steps) {
  const base = sanitizeRewardValue(value);
  return checkedTotal(Math.floor(base * (100 + CONFIG.SMT.rewards.raisedPercentPerStep * sanitizeRewardValue(steps)) / 100));
}

// The macca a defeated foe pays: its drop (or Boss List figure) raised per step, plus
// any assigned Boss bonus. Negotiation rewards "as if defeated" use the same figure.
export function foeDefeatMacca(foe) {
  return raisedReward(foeDrops(foe?.system).macca, sanitizeRewardValue(foe?.raised ?? 0)) + assignedBossBonus(foe);
}
export const actorDefeatMacca = actor => foeDefeatMacca({ system: actor?.system,
  raised: raisedDemonSteps(actor), printedBoss: isPrintedBoss(actor) });

// Total EXP/macca/loot of the foes (p.46, p.48); EXP summed in full, not divided.
export function tallyFoeRewards(foes, partyLevel) {
  let exp = 0;
  let macca = 0;
  const items = [];
  const breakdown = [];

  for (const foe of foes ?? []) {
    const drops = foeDrops(foe.system);
    const bonus = assignedBossBonus(foe);
    const raised = sanitizeRewardValue(foe.raised ?? 0);
    const foeExp = foe.unrewarded ? 0 : expForDefeat(raisedReward(drops.exp, raised) + bonus, foe.system?.level, partyLevel);
    const foeMacca = foe.unrewarded ? 0 : foeDefeatMacca(foe);
    exp += foeExp;
    macca += foeMacca;

    items.push(...parseDropItems(drops.normalItems));
    breakdown.push({ name: foe.name, level: Number(foe.system?.level) || 0, exp: foeExp, macca: foeMacca,
      dropNote: dropNotes(drops.normalItems).join(", ") });
  }

  return {
    exp: checkedTotal(exp),
    macca: checkedTotal(macca),
    items,
    breakdown
  };
}

// A balance write carries its receipt. When only part of it lands, every field goes
// back to what it held, so a retry neither skips the balance nor pays it twice.
async function landRewardUpdate(actor, update) {
  const prior = Object.fromEntries(Object.keys(update).map(path => [path, structuredClone(readPath(actor, path) ?? null)]));
  try { await checkedUpdate(actor, update); }
  catch (error) {
    const back = Object.fromEntries(Object.entries(prior)
      .filter(([path, value]) => JSON.stringify(readPath(actor, path) ?? null) !== JSON.stringify(value)));
    if (Object.keys(back).length) await checkedUpdate(actor, back).catch(undo => console.error("smt-rpg | reward write rollback", undo));
    throw error;
  }
}

// Stage every balance before writing any recipient, including safe-number checks.
function _actorRewardUpdate(actor, exp, maccaShare) {
  const update = {};
  if (exp > 0) {
    const banked = Number(actor.system.exp);
    update["system.exp"] = checkedTotal(Math.max(0, Number.isFinite(banked) ? Math.floor(banked) : 0) + exp);
  }
  if (maccaShare > 0) {
    const banked = Number(actor.system.macca);
    update["system.macca"] = checkedTotal(Math.max(0, Number.isFinite(banked) ? Math.floor(banked) : 0) + maccaShare);
  }
  return update;
}

// Read all imported definitions before the first reward write. A pack I/O error
// must not leave paid currency with an unpaid ledger, or a blank healing item.
export async function resolveLootPayloads(names, { requireRock = false, requireDefined = false } = {}) {
  const key = name => String(name ?? "").trim().replace(/\s+/g, " ").toLowerCase();
  const rank = pack => pack.collection === "world.smt-gear" ? 0 : pack.collection === "world.smt-magatama" ? 1 : 2;
  const packs = [...(game.packs?.values() ?? [])].filter(p => p.documentName === "Item" && p.visible !== false)
    .sort((a,b) => rank(a)-rank(b) || a.collection.localeCompare(b.collection));
  const indexes = new Map(), definitions = new Map(), payloads = [];
  for (const name of names) {
    if (!definitions.has(name)) {
      const magatama = /^magatama\s*\(([^)]+)\)$/i.exec(name);
      const wanted = key(magatama?.[1] ?? name);
      const matches = row => key(row.name) === wanted
        && (requireRock ? row.type === "consumable" && row.system?.consumableType === "rock"
          : magatama ? row.type === "magatama" : ["consumable", "gear", "magatama"].includes(row.type));
      let source;
      for (const pack of packs) {
        if (!indexes.has(pack.collection)) indexes.set(pack.collection, await pack.getIndex({ fields: requireRock ? ["type", "system.consumableType"] : ["type"] }));
        const row = [...indexes.get(pack.collection).values()].find(matches);
        if (!row) continue;
        source = (await pack.getDocument(row._id))?.toObject();
        if (!source || source.type !== row.type || !matches(source)) throw new Error(`Invalid loot document ${pack.collection}.${row._id}`);
        break;
      }
      let payload;
      if (!source) source = [...(game.items?.values() ?? [])].find(matches)?.toObject();
      // A normal drop is one item, regardless of the template's stock.
      if (source?.system?.quantity !== undefined) source.system.quantity = 1;
      if (source) {
        payload = { name: source.name, type: source.type, system: source.system, flags: source.flags ?? {} };
        if (source.img) payload.img = source.img;
        if (source.effects) payload.effects = source.effects.map(({ _id, _stats, ...effect }) => effect);
        payload = structuredClone(payload);
        if (payload.type === "gear") payload.system.equipped = false;
        if (payload.type === "magatama") payload.system.ingested = false;
      }
      if ((requireRock || requireDefined) && !payload) continue;
      // Gems and hand-authored treasures need no executable mechanic. The raw
      // name stays usable even in a world with no supplied PDF or matching pack.
      payload ??= { name, type: "consumable", flags: {} };
      payload.flags[FLAG_SCOPE] = { ...payload.flags[FLAG_SCOPE], combatLoot: true };
      definitions.set(name, payload);
    }
    payloads.push(structuredClone(definitions.get(name)));
  }
  return payloads;
}

const receipts = (actor, key) => {
  const value = actor.getFlag?.(FLAG_SCOPE, key);
  return Array.isArray(value) ? value : [];
};

// The same Item receipt protects a normal or bonus drop through a failed save,
// including an item used or sold before its payout was retried.
export async function deliverRewardLoot(actor, paymentId, loot) {
  const prior = receipts(actor, LOOT_KEY), received = new Set(prior);
  const collectReceipts = () => {
    for (const [receipt, retired] of Object.entries(actor.getFlag?.(FLAG_SCOPE, "rewardLootRetired") ?? {})) {
      if (retired && receipt.startsWith(`${paymentId}:`)) received.add(receipt);
    }
    for (const item of actor.items?.values() ?? []) {
      const receipt = item.getFlag?.(FLAG_SCOPE, "rewardLootReceipt") ?? item.flags?.[FLAG_SCOPE]?.rewardLootReceipt;
      if (typeof receipt === "string" && receipt.startsWith(`${paymentId}:`)) received.add(receipt);
    }
  };
  collectReceipts();
  const missing = loot.map((source, index) => {
    const receipt = `${paymentId}:${index}`;
    if (received.has(receipt)) return null;
    const data = structuredClone(source);
    data.flags = { ...data.flags, [FLAG_SCOPE]: { ...data.flags?.[FLAG_SCOPE], rewardLootReceipt: receipt } };
    return data;
  }).filter(Boolean);
  let creationError;
  try {
    // not read back: partial creations are kept; collectReceipts below confirms what landed
    if (missing.length) await actor.createEmbeddedDocuments("Item", missing);
  } catch (error) { creationError = error; }
  // Record partial successes too. Persisted holder receipts survive use or sale
  // of the granted Item while a later ledger write is being recovered.
  collectReceipts();
  if (received.size !== prior.length) await checkedUpdate(actor, { [`flags.${FLAG_SCOPE}.${LOOT_KEY}`]: [...received] });
  if (creationError) throw creationError;
  if (loot.some((_source, index) => !received.has(`${paymentId}:${index}`))) throw new Error("Incomplete reward loot creation");
}

// Foundry cannot atomically update several Actors and a Combat. Keep a durable
// plan, and put each balance receipt in the same update as its EXP/macca. A retry
// can then finish a failed payout, including a lost server acknowledgement.
async function _finishRewardPayout(combat, plan) {
  const paid = new Set(combat.getFlag(FLAG_SCOPE, PAID_KEY) ?? []);
  if (plan.foes.every(foe => paid.has(foe.id))) {
    await checkedSetFlag(combat, FLAG_SCOPE, PENDING_KEY, null);
    return;
  }
  // Gear nobody can hold goes on the scene; with no scene the payment waits, so the
  // Gear is never lost. Checked before the first write.
  if (plan.ground?.length && !(combat.scene ?? globalThis.canvas?.scene)) throw new Error("SMT.Rewards.NoSceneForGear");
  const actors = plan.recipients.map(ref => {
    const actor = [...combat.combatants].find(c => (c.actor?.uuid ?? `Actor.${c.actor?.id}`) === ref.uuid)?.actor
      ?? globalThis.fromUuidSync?.(ref.uuid) ?? game.actors?.get(ref.id);
    if (!actor) throw new Error(`Reward recipient unavailable: ${ref.uuid}`);
    return actor;
  });
  // Balances are read and written in the purse queue shops and services use, so neither
  // overwrites the other. Validate every not-yet-paid balance before writing the first
  // one; a write that did not land throws, leaving the plan pending and the foes unpaid.
  // Ground delivery takes the queue itself and runs after this job.
  await withInventoryTransaction(async () => {
    const updates = actors.filter(actor => !receipts(actor, PAYMENTS_KEY).includes(plan.id))
      .map(actor => [actor, { ..._actorRewardUpdate(actor, plan.exp, plan.macca),
        [`flags.${FLAG_SCOPE}.${PAYMENTS_KEY}`]: [...receipts(actor, PAYMENTS_KEY), plan.id] }]);
    for (const [actor, update] of updates) await landRewardUpdate(actor, update);
  });

  for (const actor of actors.filter(actor => plan.holders.includes(actor.id))) {
    await deliverRewardLoot(actor, plan.id, plan.loot);
  }
  await setDownRewardLoot(combat, plan);
  const { gatherMagatsuhi } = await import("./reason.mjs");
  await gatherMagatsuhi(combat, plan.foes);
  // The plan is cleared only after the paid ledger reads back; a refused ledger
  // leaves the same plan for the retry to resume.
  await checkedSetFlag(combat, FLAG_SCOPE, PAID_KEY, [...new Set([...paid, ...plan.foes.map(foe => foe.id)])]);
  await checkedSetFlag(combat, FLAG_SCOPE, PENDING_KEY, null);
  // A failed chat render occurs after the durable paid ledger, never before it.
  await postRewardCard(plan.card);
}

// Pay out whatever is currently marked defeated (p.46, p.48). GM-only.
//
// p.69 pays rewards "at the end of combat"; when the GM presses the button is the GM's
// call (RULINGS.md, "Paying rewards"). The button never refuses and never locks the
// encounter.
//
// The old whole-encounter `rewardsPaid` boolean did two wrong things. It blocked every
// later click, and — worse — it stamped itself even when nothing was owed, so a single
// mis-click with no corpses on the field permanently killed the payout and the only way
// back was deleting the encounter and rebuilding it.
//
// Replaced with a ledger of foe ids already paid. Clicking pays whatever is defeated
// and not yet in the ledger, so the GM can click after every kill, or once at the end,
// or by mistake, and always get exactly what is owed. Nothing is refused and nothing is
// double-granted. If the GM genuinely wants to re-pay a foe, clearing the flag is one
// line in a macro — but that is their call to make, not this function's to prevent.
export async function grantCombatRewards(combat, { notifyEmpty = false, resumeOnly = false } = {}) {
  if (!canGrantRewards()) {
    ui.notifications.warn(game.i18n.localize("SMT.Warnings.RewardsGM"));
    return false;
  }
  if (!combat) return false;
  // One GM client pays. The payout lock and the payment plan live in that client, so
  // a second connected GM hands the request over instead of harvesting the same foes.
  const activeGM = game.users?.activeGM;
  if (activeGM && !activeGM.isSelf) {
    const { runOnActiveGM } = await import("./socket.mjs");
    return runOnActiveGM("grantRewards", { combatId: combat.id, notify: notifyEmpty, resumeOnly });
  }

  if (_inFlight.has(combat.id)) return false;
  let resolvePayment, rejectPayment;
  const payment = new Promise((resolve, reject) => { resolvePayment = resolve; rejectPayment = reject; });
  payment.catch(() => {}); // A manual caller receives the original error below.
  _inFlight.set(combat.id, payment);
  try {
    const pending = combat.getFlag(FLAG_SCOPE, PENDING_KEY);
    const resumed = !!pending?.id;
    if (resumed) await _finishRewardPayout(combat, pending);
    if (resumeOnly) return resumed;
    const alreadyPaid = new Set(combat.getFlag(FLAG_SCOPE, PAID_KEY) ?? []);
    const foes = harvestFoes(combat).filter(f => !alreadyPaid.has(f.id) && !alreadyPaid.has(f.actorId));
    const recipients = rewardRecipients(combat, foes);

    if (!foes.length) {
      if (notifyEmpty && !resumed) ui.notifications.info(game.i18n.localize("SMT.Rewards.NothingNew"));
      return resumed;
    }
    if (!recipients.length) {
      if (notifyEmpty) ui.notifications.warn(game.i18n.localize("SMT.Warnings.RewardsNoRecipients"));
      return false;
    }

    // p.19: the party's highest level, which includes roster members who sat this fight out.
    const { activePartyActors } = await import("./party.mjs");
    const partyLevel = partyLevelOf([...recipients, ...activePartyActors()].map(r => r.system?.level));
    const tally = tallyFoeRewards(foes, partyLevel);

    const hasRewards = tally.exp > 0 || tally.macca > 0 || tally.items.length > 0;
    if (!hasRewards && !tally.breakdown.some(f => f.dropNote)) {
      // Nothing owed. Record nothing — stamping here is what made a mis-click fatal.
      if (notifyEmpty) ui.notifications.info(game.i18n.localize("SMT.Rewards.Nothing"));
      return false;
    }

    const mode = maccaDistributionMode();
    const perRecipientMacca = maccaShares(tally.macca, recipients.length, mode);

    // Lowest-id recipient is the party stash for shared-mode loot.
    const sortedRecipients = [...recipients].sort((a, b) => a.id.localeCompare(b.id));
    // The foes drop one set of loot whatever the macca mode; it goes to the stash.
    const { holders: lootHolders, loot: lootPayloads, ground: groundPayloads } = lootStash(sortedRecipients, await resolveLootPayloads(tally.items));
    const card = {
      foes: tally.breakdown,
      recipients: recipients.map(r => r.name),
      exp: tally.exp,
      maccaTotal: tally.macca,
      maccaPerRecipient: perRecipientMacca,
      mode,
      items: tally.items,
      lootHolders: lootHolders.map(h => h.name),
      groundItems: groundPayloads.map(item => item.name)
    };
    if (hasRewards) {
      // Snapshot only the source fields Magatsuhi needs, not a live DataModel.
      const plan = { id: foundry.utils.randomID(),
        // p.62 takes Magatsuhi from the printed drop EXP, before any Boss List figure.
        foes: foes.map(foe => ({ id: foe.id, uuid: foe.uuid, system: { drops: { exp: Number(foe.system?.drops?.exp) || 0 } } })),
        recipients: sortedRecipients.map(actor => ({ id: actor.id, uuid: actor.uuid ?? `Actor.${actor.id}` })),
        holders: lootHolders.map(actor => actor.id), exp: tally.exp, macca: perRecipientMacca, loot: lootPayloads,
        ground: groundPayloads, card };
      for (const actor of sortedRecipients) _actorRewardUpdate(actor, tally.exp, perRecipientMacca);
      // Nothing is delivered until the plan, the retry's receipt, reads back.
      await checkedSetFlag(combat, FLAG_SCOPE, PENDING_KEY, plan);
      await _finishRewardPayout(combat, plan);
    } else await postRewardCard(card);

    if (CONFIG.SMT.debug) console.log("smt-rpg | Combat Rewards", {
      foes: tally.breakdown, recipients: recipients.map(r => r.name),
      partyLevel, exp: tally.exp, maccaTotal: tally.macca,
      maccaPerRecipient: perRecipientMacca, mode, items: tally.items
    });

    return hasRewards;
  } catch (error) {
    rejectPayment(error);
    // Once the plan is saved a refusal can land after some recipients were paid; the
    // plan stays for a retry, which pays only those still owed.
    const key = error.message === "SMT.Write.Refused" && combat.getFlag(FLAG_SCOPE, PENDING_KEY)?.id
      ? "SMT.Rewards.PayoutStalled" : error.message;
    if (["SMT.Rewards.UnsafeTotal", "SMT.Rewards.NoSceneForGear", "SMT.Write.Refused", "SMT.Rewards.PayoutStalled"].includes(key)) {
      globalThis.ui?.notifications?.warn(game.i18n.localize(key));
    }
    throw error;
  } finally {
    resolvePayment();
    _inFlight.delete(combat.id);
  }
}

// Deletion must wait for any manual payout and preserve unfinished manual plans
// even when automatic rewards are disabled. Only auto mode harvests new foes.
// A payout handed to the active GM answers only true or false, so the Combat's own
// state decides: a plan still pending, or (in auto mode) a defeated foe still owed,
// keeps the Combat. A fight that owes nothing closes.
export async function finishCombatRewardsBeforeDelete(combat, { autoGrant = false } = {}) {
  while (_inFlight.has(combat.id)) await _inFlight.get(combat.id);
  await grantCombatRewards(combat, { resumeOnly: !autoGrant });
  if (combat.getFlag(FLAG_SCOPE, PENDING_KEY)?.id || (autoGrant && rewardsOwed(combat))) {
    globalThis.ui?.notifications?.warn(game.i18n.localize("SMT.Rewards.PayoutUnfinished"));
    return false;
  }
  const { finishCombatBonus } = await import("./bonus-drop.mjs");
  return finishCombatBonus(combat, { autoGrant });
}

// Whether a defeated, unpaid foe still owes a recipient something.
function rewardsOwed(combat) {
  const paid = new Set(combat.getFlag(FLAG_SCOPE, PAID_KEY) ?? []);
  const foes = harvestFoes(combat).filter(f => !paid.has(f.id) && !paid.has(f.actorId));
  if (!foes.length) return false;
  const recipients = rewardRecipients(combat, foes);
  if (!recipients.length) return false;
  try {
    const tally = tallyFoeRewards(foes, partyLevelOf(recipients.map(r => r.system?.level)));
    return tally.exp > 0 || tally.macca > 0 || tally.items.length > 0;
  } catch { return true; }
}

// Post the reward summary card (p.46, p.48).
export async function postRewardCard({ foes, recipients, exp, maccaTotal, maccaPerRecipient, mode, items, lootHolders, groundItems = [] }) {
  const modeLabel = game.i18n.localize(
    CONFIG.SMT.rewards.maccaDistributionModes[mode] ?? CONFIG.SMT.rewards.maccaDistributionModes.shared
  );
  const content = await foundry.applications.handlebars.renderTemplate(
    "systems/smt-rpg/templates/chat/reward-result.hbs",
    {
      foes,
      recipients,
      recipientCount: recipients.length,
      exp,
      maccaTotal,
      maccaPerRecipient,
      isShared: mode !== "per-pc",
      modeLabel,
      items,
      lootHolders,
      groundItems,
      hasItems: items.length > 0
    }
  );
  await ChatMessage.create({
    speaker: ChatMessage.getSpeaker({ alias: game.i18n.localize("SMT.Rewards.Title") }),
    content
  });
}

// Scenario EXP (pp.48, 54, 88): Party Level x 10 for each PC who was with the story
// to the end, handed out at the Cooldown. Banked like combat EXP; a PC with enough
// may then level up as usual.
export function scenarioExp(partyLevel) {
  const level = sanitizeRewardValue(Number(partyLevel));
  return checkedTotal(level * CONFIG.SMT.rewards.scenarioExpPerLevel);
}

const SCENARIO_KEY = "scenarioExpSession";
export const scenarioExpPaidFor = (actor, session) => actor?.getFlag?.(FLAG_SCOPE, SCENARIO_KEY) === session;

// The GM names who stayed to the end. A repeat is never refused; the session mark
// only lets the dialog leave already-paid PCs unticked.
export async function grantScenarioExp(actors, { partyLevel, session }) {
  if (!canGrantRewards()) {
    ui.notifications.warn(game.i18n.localize("SMT.Warnings.RewardsGM"));
    return 0;
  }
  const exp = scenarioExp(partyLevel);
  if (!actors?.length || exp <= 0) return 0;
  // A second GM hands the award to the active GM, whose purse queue the combat payout
  // uses; the active GM writes and announces it, and answers whether any of it landed.
  const activeGM = game.users?.activeGM;
  if (activeGM && !activeGM.isSelf && activeGM.id !== game.user?.id) {
    const { runOnActiveGM } = await import("./socket.mjs");
    // The party level is read on the active GM's side, not sent.
    const result = await runOnActiveGM("scenarioExp", { actorUuids: actors.map(actor => actor.uuid ?? actor.id),
      session: Number(session) || 0 });
    if (result !== true) { ui.notifications.warn(game.i18n.localize("SMT.Cooldown.RelayFailed")); return 0; }
    return exp;
  }
  // Balances are staged and written in the purse queue the combat payout uses, so
  // neither award overwrites the other. Each grant carries the session mark in the same
  // write and reads back; only grants that landed are announced, and a refused PC keeps
  // no mark, so the dialog offers them again.
  const granted = [];
  let refused = false;
  await withInventoryTransaction(async () => {
    const updates = actors.map(actor => [actor, { ..._actorRewardUpdate(actor, exp, 0),
      [`flags.${FLAG_SCOPE}.${SCENARIO_KEY}`]: session }]);
    for (const [actor, update] of updates) {
      try {
        await landRewardUpdate(actor, update);
        granted.push(actor);
      } catch (error) {
        if (!(error instanceof WriteRefused)) throw error;
        refused = true;
      }
    }
  });
  if (refused) ui.notifications.warn(game.i18n.localize("SMT.Write.Refused"));
  if (!granted.length) return 0;
  await ChatMessage.create({
    speaker: ChatMessage.getSpeaker({ alias: game.i18n.localize("SMT.Cooldown.Title") }),
    content: `<p>${foundry.utils.escapeHTML(game.i18n.format("SMT.Cooldown.Awarded",
      { exp, level: partyLevel, names: granted.map(actor => actor.name).join(", ") }))}</p>`
  });
  return exp;
}

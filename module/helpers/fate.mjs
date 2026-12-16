import { displayTn, evaluatePercentile } from "./checks.mjs";
import { allegiance } from "./party.mjs";
import { warnActing } from "./notify.mjs";
import { checkedUpdate, WriteRefused } from "./write-check.mjs";

// NPCs gain permission to spend Fate from the Boss trait (p.69). A demon
// controlled as a PC may instead be identified by ownership, creation, or roster.
export function isPlayerCharacter(actor) {
  if (!actor) return false;
  if (actor.hasPlayerOwner || !["demon", "npc"].includes(actor.type)
      || actor.getFlag?.("smt-rpg", "characterInitialized")) return true;
  const members = game.settings?.get("smt-rpg", "partyState")?.memberIds ?? [];
  return members.includes(actor.id);
}

export function canUseFate(actor) {
  return !!actor && (actor.system.isBoss || isPlayerCharacter(actor));
}

// A Fate Point changes a TN by 20 in either direction (p.59 "Changing the TN ...
// by 20%", p.298 "increase or decrease"). Anything else is not a direction.
export const FATE_TN_DIRECTIONS = Object.freeze({ raise: 1, lower: -1 });
export function fateShiftedTn(tn, direction) {
  if (typeof direction !== "string" || !Object.hasOwn(FATE_TN_DIRECTIONS, direction)) return null;
  return (Number(tn) || 0) + FATE_TN_DIRECTIONS[direction] * CONFIG.SMT.fate.boostTN;
}

// What a check card shows once Fate has changed its roll or TN. `was` keeps the
// first roll through any number of later changes.
export function fateShownAfter(checkData, result, tn, evaluated) {
  return { result, tn, outcomeKey: evaluated.outcomeKey, cssClass: evaluated.cssClass,
    was: checkData?.fateShown?.was ?? { result: checkData?.rollResult, tn: checkData?.currentTN } };
}

const OUTCOME_CLASSES = ["critical", "success", "failure", "fumble", "auto-fail"];
// The check card is rendered once, at the first roll. After a Fate change it shows
// the roll and TN now in force, its outcome, and a line naming the first roll.
export function applyFateChangeToCard(html, checkData) {
  const shown = checkData?.fateShown;
  const card = html?.querySelector?.(".smt-roll");
  if (!shown || !card || card.querySelector(".fate-change-note")) return false;
  const value = card.querySelector(".roll-value");
  const tnText = card.querySelector(".roll-result .roll-tn");
  const outcome = card.querySelector(".roll-outcome");
  if (value) value.textContent = String(shown.result);
  if (tnText) tnText.textContent = `/ ${displayTn(shown.tn)}%`;
  card.classList.remove(...OUTCOME_CLASSES);
  card.classList.add(shown.cssClass);
  if (outcome) {
    outcome.textContent = game.i18n.localize(shown.outcomeKey);
    outcome.classList.remove(...OUTCOME_CLASSES);
    outcome.classList.add(shown.cssClass);
  }
  if (shown.cssClass !== "fumble") card.querySelector(".fumble-note")?.remove();
  const note = card.ownerDocument.createElement("p");
  note.className = "fate-change-note";
  note.textContent = game.i18n.format("SMT.FateChanged", { result: shown.was.result, tn: displayTn(shown.was.tn) });
  const buttons = card.querySelector(".fate-buttons");
  if (buttons) card.insertBefore(note, buttons); else card.append(note);
  return true;
}

// p.123: "Bosses can use fate points. If they have minions, they can use fate points
// on their minions." A minion is a non-PC combatant on a living boss's side of the
// current combat; the boss with the most Fate pays. Sides are the ones combat uses.
const sideOf = combatant => allegiance(combatant?.actor, combatant);
// Fallen as combat counts it (pp.63, 67): tracker Defeated, the Death ailment, or 0 HP.
const fallen = combatant => {
  const system = combatant?.actor?.system;
  return !!combatant?.isDefeated || !!system?.deathAilment || (typeof system?.hp?.value === "number" && system.hp.value <= 0);
};
export function minionBossFor(actor, combatants = globalThis.game?.combat?.combatants ?? []) {
  if (!actor || canUseFate(actor)) return null;
  const list = [...(combatants ?? [])];
  const same = c => c.actor === actor || (!!actor.uuid && c.actor?.uuid === actor.uuid);
  const own = list.find(same);
  if (!own) return null;
  const bosses = list.filter(c => !same(c) && c.actor?.system?.isBoss && !isPlayerCharacter(c.actor)
    && !fallen(c) && sideOf(c) === sideOf(own)).map(c => c.actor);
  bosses.sort((a, b) => (Number(b.system.fatePoints?.value) || 0) - (Number(a.system.fatePoints?.value) || 0));
  return bosses[0] ?? null;
}

// Spend Fate from one payer, one spend at a time: the balance is read again when the
// spend runs, so two minions of one boss cannot both spend its last point. Resolves
// false, spending nothing, when the payer no longer has enough, and says so: the other
// prompt may have shown the same last point.
const fateQueues = new Map();

// What a debit must still match when it runs, on whichever client runs it: the combat
// turn its roll belongs to and, for a save, the ailment the save was offered against.
// An empty field is not checked. It travels with a relayed debit, where a closure cannot.
export function validityHolds(validity) {
  if (!validity) return true;
  if (validity.turnKey) {
    const combat = game.combat;
    if ((combat?.started ? `${combat.id}:${combat.round}:${combat.turn}` : "") !== validity.turnKey) return false;
  }
  if (validity.ailment) {
    let doc = null;
    try { doc = validity.actorUuid ? globalThis.fromUuidSync?.(validity.actorUuid) : null; } catch { doc = null; }
    const actor = doc?.actor ?? doc;
    if ((actor?.system?.ailment ?? "none") !== validity.ailment) return false;
  }
  return true;
}

// One payer's Fate writes run one at a time on this client. An action that pays Fate
// together with its ledger (a grenade's split, p.60) writes inside the same queue.
export function withFateLock(payer, operation) {
  const key = payer?.uuid ?? payer?.id;
  const job = (fateQueues.get(key) ?? Promise.resolve()).then(operation);
  fateQueues.set(key, job.catch(() => false));
  return job;
}

// stillValid and validity are checked when the debit's turn in the queue comes, so a
// roll that expired while an earlier write was pending spends nothing.
export function spendFate(payer, points = 1, { stillValid, validity } = {}) {
  // The queue lives in one client. Any client other than the active GM (a player, or a
  // second GM) hands the debit to the active GM, whose queue orders every spend.
  const active = game.users?.activeGM;
  if (active && !active.isSelf && payer && points > 0) {
    if ((stillValid && !stillValid()) || !validityHolds(validity)) return Promise.resolve(false);
    return import("./socket.mjs").then(({ runOnActiveGM }) =>
      runOnActiveGM("fateSpend", { actorTokenUuid: payer.uuid ?? payer.id, points,
        turnKey: validity?.turnKey ?? "", forUuid: validity?.actorUuid ?? "", ailment: validity?.ailment ?? "" }))
      .then(done => done === true);
  }
  return withFateLock(payer, async () => {
    if ((stillValid && !stillValid()) || !validityHolds(validity)) return false;
    const cost = CONFIG.SMT.fate.cost * points;
    const have = Number(payer?.system?.fatePoints?.value) || 0;
    if (!payer || !(points > 0)) return false;
    if (have < cost) {
      warnActing(payer, "SMT.FateNoneLeft", { name: payer.name, have });
      return false;
    }
    // A debit a hook refuses returns without it: no payment, no benefit.
    try { await checkedUpdate(payer, { "system.fatePoints.value": have - cost }); }
    catch (error) {
      if (!(error instanceof WriteRefused)) throw error;
      warnActing(payer, "SMT.FateNotSpent", { name: payer.name });
      return false;
    }
    return true;
  });
}

// Whose Fate pays for this actor's roll: its own, or its boss's (p.123).
export function fatePayer(actor, combatants) {
  if (!actor) return null;
  return canUseFate(actor) ? actor : minionBossFor(actor, combatants);
}

// Immediate checks (dodge, save, Aid, flee) must settle Fate before their caller
// changes the world. Attack checks use the persisted chat sequence instead.
// The Fate choice belongs to the character's player (p.59). A player's click is often
// resolved on the GM's client (the relay), and a dialog opened there asked the GM to spend
// the player's Fate. When the GM's client runs the roll and the character has an active
// player owner, that player is asked through a Foundry user query; if they cannot be
// reached, the dialog opens here as before.
export const FATE_CHOICE_QUERY = "smt-rpg.fateChoice";
const FATE_CHOICES = ["accept", "reroll", "boost", "lower"];
const FATE_CHOICE_TIMEOUT = 5 * 60 * 1000;

export function fateChoiceOwner(actor) {
  if (!game.user?.isGM || !actor) return null;
  const users = typeof game.users?.[Symbol.iterator] === "function" ? [...game.users] : [];
  const owners = users.filter(u => u.active && !u.isGM && u.id !== game.user.id
    && (actor.testUserPermission?.(u, "OWNER") ?? false));
  return owners.find(u => u.character?.id === actor.id) ?? owners[0] ?? null;
}

async function fateChoiceDialog({ title, content, actions }) {
  const labels = { accept: "SMT.Combat.AcceptCheck", reroll: "SMT.FateReroll", boost: "SMT.FateBoostTN", lower: "SMT.FateLowerTN" };
  const buttons = actions.map(action => ({ action, label: game.i18n.localize(labels[action]), default: action === "accept" }));
  return foundry.applications.api.DialogV2.wait({ window: { title }, content, buttons, close: () => "accept" }).catch(() => "accept");
}

// The query handler, run on the player's client. Only the known choices come back.
export async function answerFateChoice(data) {
  const actions = Array.isArray(data?.actions) ? data.actions.filter(a => FATE_CHOICES.includes(a)) : [];
  if (!actions.includes("accept") || typeof data?.content !== "string") return "accept";
  const action = await fateChoiceDialog({ title: String(data.title ?? ""), content: data.content, actions });
  return FATE_CHOICES.includes(action) ? action : "accept";
}

async function askFateChoice(actor, prompt) {
  const owner = fateChoiceOwner(actor);
  if (owner) {
    try {
      const action = await owner.query(FATE_CHOICE_QUERY, prompt, { timeout: FATE_CHOICE_TIMEOUT });
      if (FATE_CHOICES.includes(action) && prompt.actions.includes(action)) return action;
    } catch (_error) { /* the player could not be reached: decide here */ }
  }
  return fateChoiceDialog(prompt);
}

// stillValid: checked after each answer, before any Fate is spent; when it fails the
// roll no longer counts and { expired: true } comes back with nothing spent.
export async function settleFateRoll(actor, roll, { label, tn = null, hasMight = false, formula = "1d100", stillValid, validity } = {}) {
  const payer = fatePayer(actor);
  const guarded = stillValid || validity;
  const valid = () => (!stillValid || stillValid()) && validityHolds(validity);
  if (!payer || !foundry.applications?.api?.DialogV2?.wait) return { roll, tn };
  while (payer.system.fatePoints.value >= CONFIG.SMT.fate.cost) {
    const evaluated = tn === null ? null : evaluatePercentile(roll.total, tn, { hasMight, cursed: !!actor.system.curseAilment });
    const esc = foundry.utils.escapeHTML ?? (s => s);
    // A roll with no TN (an ailment or zone chance) has no outcome to name.
    const text = tn === null
      ? game.i18n.format("SMT.Combat.SettleFateNoTn", { actor: actor.name, name: label, result: roll.total })
      : game.i18n.format("SMT.Combat.SettleFate", { actor: actor.name, name: label, result: roll.total,
        outcome: game.i18n.localize(evaluated.outcomeKey), tn: displayTn(tn) });
    const paidBy = payer === actor ? ""
      : `<p>${esc(game.i18n.format("SMT.FateMinion.BossPays", { boss: payer.name, points: payer.system.fatePoints.value }))}</p>`;
    const actions = tn === null ? ["accept", "reroll"] : ["accept", "reroll", "boost", "lower"];
    const action = await askFateChoice(actor, { title: String(label ?? ""), content: `<p>${esc(text)}</p>${paidBy}`, actions });
    if (guarded && !valid()) return { roll, tn, expired: true };
    const direction = action === "boost" ? "raise" : action;
    if (action !== "reroll" && (tn === null || fateShiftedTn(tn, direction) === null)) break;
    if (!await spendFate(payer, 1, { stillValid, validity })) {
      if (guarded && !valid()) return { roll, tn, expired: true };
      break;
    }
    if (action === "reroll") roll = await new Roll(formula).evaluate();
    else tn = fateShiftedTn(tn, direction);
  }
  return { roll, tn };
}

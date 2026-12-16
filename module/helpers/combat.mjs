import { displayTn, evaluatePercentile, cascadePlan, multiActionPlan, multiActionTn } from "./checks.mjs";
import { halveDamageResult, affinityOutcome, killConditionMet, magicApplies } from "./damage.mjs";
import { canDodge, shatterPctFor } from "./ailments.mjs";
import { nullifyAttackEffect, attackAllApplies, drainOnStrike, drainStrikeFraction } from "./passives.mjs";
import { pinholeResistance, pinholeDodgeTn } from "./named-skills.mjs";
import { spendUse, ledgerKey, withUseLedger } from "./uses.mjs";
import { checkedCreate, checkedSetFlag, checkedUpdate, checkedUpdateOrRestore, landed, WriteRefused } from "./write-check.mjs";
import { fatePayer, fateShiftedTn, fateShownAfter, settleFateRoll, spendFate, withFateLock } from "./fate.mjs";
import { tacticalGridEnabled } from "./tactical-grid.mjs";
import { hitReceipt, withHitReceipt } from "./hit-receipts.mjs";
import { formatText, htmlText } from "./text.mjs";
import { ruling } from "./rulings.mjs";
import { warnActing } from "./notify.mjs";

// Resolvers claim a message id here before their first await, guarding double-click/concurrent re-entry on top of the persisted `resolved` flag.
export const combatLocks = new Set();
const _inFlight = combatLocks;

// Stun caps an attacker's hit TN at CONFIG.SMT.stun.hitCapPct (p.66).
export function applyStunHitCap(actor, tn) {
  if (actor?.system?.ailment === "stun") return Math.min(tn, CONFIG.SMT.stun.hitCapPct);
  return tn;
}

// Best token UUID for an actor on the current scene
export function getTokenUuid(actor) {
  if (actor.token) return actor.token.uuid;
  const token = actor.getActiveTokens()[0];
  return token?.document.uuid ?? null;
}

// Resolve token UUID to actor. Falls back to world actor ID.
export function getActorFromTokenUuid(uuid) {
  if (!uuid) return null;
  const worldActor = game.actors.get(uuid);
  if (worldActor) return worldActor;
  try {
    const doc = fromUuidSync(uuid);
    return doc?.actor ?? (doc?.documentName === "Actor" ? doc : null);
  } catch { return null; }
}

// Flag validation: ChatMessage flags are author-forgeable, so coerce before use.

const MAX_FLAG_VALUE = 1_000_000;

function _sanitizeAmount(value) {
  if (!Number.isFinite(value)) return 0;
  return Math.clamp(Math.floor(value), 0, MAX_FLAG_VALUE);
}

// A TN may sit below zero after a Fate Point lowers it (p.298); keep the sign.
function _sanitizeTn(value) {
  if (!Number.isFinite(value)) return 0;
  return Math.clamp(Math.floor(value), -MAX_FLAG_VALUE, MAX_FLAG_VALUE);
}

function _sanitizeElement(element) {
  return element in CONFIG.SMT.elements ? element : "none";
}

function _sanitizeAilmentType(ailmentType) {
  return ailmentType in CONFIG.SMT.ailments ? ailmentType : "none";
}

// 0 stays 0 so the rate>0 gate can short-circuit.
function _sanitizeAilmentRate(rate) {
  if (!Number.isFinite(rate) || rate <= 0) return 0;
  const { min, max } = CONFIG.SMT.ailmentRate;
  return Math.clamp(Math.floor(rate), min, max);
}

// Attack riders off a flag (p.98/p.102-103). Flags are author-forgeable, so every
// leg is whitelisted: an unknown fractional kind or ailment key drops the rider
// entirely rather than doing something almost right.
export function _sanitizeRiders(riders) {
  if (!riders || typeof riders !== "object") return null;
  const out = {};
  const kind = riders.fractional?.kind;
  if (kind === "half" || kind === "toPercent" || kind === "toOne") {
    const pct = Number.isFinite(riders.fractional.pct)
      ? Math.clamp(Math.floor(riders.fractional.pct), 1, 99) : 20;
    out.fractional = { kind, pct };
  }
  if (riders.fpImmune === true) out.fpImmune = true;
  if (riders.halvesTargetResist === true) out.halvesTargetResist = true;
  if (riders.halvesTargetDodge === true) out.halvesTargetDodge = true;
  if (riders.weakensPhys === true) out.weakensPhys = true;
  if (riders.bossImmune === true) out.bossImmune = true;
  if (riders.drains && (riders.drains.hp === true || riders.drains.mp === true)) {
    out.drains = { hp: riders.drains.hp === true, mp: riders.drains.mp === true };
  }
  const kc = riders.killCondition;
  if (kc && kc.ailment in CONFIG.SMT.ailments && kc.ailment !== "none") {
    // A conditional kill is not an effect-rate roll: Eternal Rest's "certain kill" on a
    // sleeping target is 100%, so the 5-95% effect-rate band does not apply (p.104).
    const rate = Number.isFinite(kc.rate) && kc.rate > 0 ? Math.clamp(Math.floor(kc.rate), 1, 100) : 0;
    if (rate > 0) out.killCondition = { ailment: kc.ailment, rate };
  }
  return Object.keys(out).length ? out : null;
}

// Whether a target may roll a dodge at all: an ailment that forbids it (p.66-68),
// Defenseless (p.71), or a failed catch, which leaves the catcher "unable to act for
// the rest of the round" (p.115). A dodge is an act in that sense, as the Freeze and
// Restrain rows treat it.
export function dodgeDenied(target, combat = game.combat) {
  if (!canDodge(target.system.ailment ?? "none")) return true;
  if (target.effects.find(e => e.getFlag("smt-rpg", "defenseless"))) return true;
  return !!combat?.started && !!target.system.catchFailedRound
    && target.system.catchFailedRound === `${combat.id}:${combat.round}`;
}

// Targeting

// Auto-resolve targets from skill target string ("All Foes", "All Allies", etc.)
export function getAutoTargets(actor, targetString) {
  const ts = (targetString ?? "").toLowerCase().trim();

  if (!ts || /^\d+$/.test(ts)) return [];

  const actorToken = actor.getActiveTokens()[0];
  if (!actorToken) return [];
  if (ts === "self") return [actorToken];
  const actorDisp = actorToken.document.disposition;

  const mode = game.settings.get("smt-rpg", "targetingMode");
  let candidates;
  if (mode === "combat" && game.combat && !tacticalGridEnabled()) {
    candidates = game.combat.combatants
      .map(c => c.token?.object)
      .filter(t => t);
  } else {
    candidates = canvas.tokens.placeables;
  }
  if (ts === "everyone") return candidates;

  // "foe" matched first so "All Foes" never falls through to the ally branch.
  if (ts.includes("foe") || ts.includes("enem")) {
    return candidates.filter(t => {
      const d = t.document.disposition;
      if (actorDisp === foundry.CONST.TOKEN_DISPOSITIONS.FRIENDLY) return d === foundry.CONST.TOKEN_DISPOSITIONS.HOSTILE;
      if (actorDisp === foundry.CONST.TOKEN_DISPOSITIONS.HOSTILE) return d === foundry.CONST.TOKEN_DISPOSITIONS.FRIENDLY;
      return d !== actorDisp;
    });
  }

  if (ts.includes("ally") || ts.includes("allies")) {
    const allies = candidates.filter(t => t.document.disposition === actorDisp);
    if (!allies.some(t => t.id === actorToken.id)) allies.unshift(actorToken);
    return allies;
  }

  return [];
}

// Scope-defined areas cannot be widened by stale manual selections. Numeric scopes
// require an unambiguous selection; refusing over-selection avoids applying a
// single-target effect several times while charging only once.
export function resolveTargets(actor, targetString) {
  const scope = String(targetString ?? "1").trim();
  if (/self|everyone|all (?:allies|foes|enemies)/i.test(scope)) return getAutoTargets(actor, scope);
  const manual = Array.from(game.user.targets ?? []);
  const limit = /^\d+$/.test(scope) ? Number(scope) : 1;
  if (manual.length > limit) {
    globalThis.ui?.notifications?.warn(game.i18n?.format("SMT.Warnings.TargetLimit", { count: limit }));
    return [];
  }
  return manual;
}

// Attack / Dodge

// Render the consolidated pending-attack card (one card, one row per target).
async function _renderPendingCard(attackData) {
  return foundry.applications.handlebars.renderTemplate(
    "systems/smt-rpg/templates/chat/attack-pending.hbs",
    {
      skillName: attackData.skillName,
      rawPower: attackData.rawPower,
      isCritical: attackData.isCritical,
      element: attackData.element,
      isPhysical: attackData.isPhysical,
      noDodge: !!attackData.noDodge,
      targets: attackData.targets
    }
  );
}

// Post one pending-attack card covering every target (one power roll applied to all, p.96).
// Each target is a row with its own Dodge/Apply buttons; single-target is just a 1-row card.
// `damageMultiplier` is Retaliate/Avenge's ×2/×3 on the damage dealt (p.110), and
// `noCounter` marks a hit that must not itself provoke a counterattack — the free
// strikes from a fumbled flee (p.70) and a counterattack itself.
// `noDodge` suppresses the dodge step for every row on the card. Only the Fumble
// Effect Chart's hit row uses it (p.64: the attacker cannot dodge hitting themselves),
// which is why it is a property of the card rather than of the click — the same
// fumbled attack posts a second card for the allies, who may dodge as normal.
// `group` names the card within its check's commit, so a resumed commit can find it.
export async function postAttacksToTargets({ group = null, attacker, attackerTokenUuid = null, targets, rawPower, element, isPhysical, isCritical, skillName, checkMessageId = null, ailmentType = "none", ailmentRate = 0, damageMultiplier = 1, noCounter = false, noDodge = false, drainsStrike = false, riders = null }) {
  const valid = (targets ?? []).filter(t => t.actor);
  if (!valid.length) {
    ui.notifications.info(game.i18n.localize("SMT.Warnings.NoTargets"));
    return 0;
  }

  const attackData = {
    attackerTokenUuid: attackerTokenUuid ?? getTokenUuid(attacker) ?? attacker.id,
    rawPower, element, isPhysical, isCritical, skillName,
    ailmentType, ailmentRate, damageMultiplier, noCounter, noDodge, drainsStrike,
    riders: riders ?? null,
    checkMessageId: checkMessageId ?? null,
    ...(group === null ? {} : { group }),
    targets: valid.map(t => ({
      targetTokenUuid: t.document.uuid,
      name: t.actor.name,
      resolved: false,
      outcome: null
    })),
    resolved: false
  };

  const content = await _renderPendingCard(attackData);
  const message = await ChatMessage.create({
    speaker: ChatMessage.getSpeaker({ actor: attacker }),
    content
  });
  // A card without its rows resolves nothing: a refusal throws, so the commit stops.
  await checkedSetFlag(message, "smt-rpg", "attackData", attackData);
  return valid.length;
}

// Offer a multi-action (p.59-60). The book says "you MAY choose", so this asks rather
// than taking the maximum; declining is picking 1. Returns the parts taken.
//
// The per-option TN is shown because it is the whole trade — three actions at 70% is
// a different bet from one at 210%, and the player is the one making it.
export async function promptMultiAction(tn, plan, label) {
  if (!plan.eligible || plan.actions < 2) return 1;

  const options = [];
  for (let n = 1; n <= plan.actions; n++) {
    const each = multiActionTn(tn, n);
    const text = n === 1
      ? game.i18n.format("SMT.MultiAction.Single", { tn: each })
      : game.i18n.format("SMT.MultiAction.Repeat", { count: n, tn: each });
    options.push(`<option value="${n}">${foundry.utils.escapeHTML(text)}</option>`);
  }

  const picked = await foundry.applications.api.DialogV2.prompt({
    window: { title: game.i18n.localize("SMT.MultiAction.Title") },
    content: `<p>${formatText("SMT.MultiAction.Prompt", { action: label, tn })}</p>`
      + `<select name="parts" style="width:100%;" aria-label="${foundry.utils.escapeHTML(game.i18n.localize("SMT.MultiAction.Title"))}">${options.join("")}</select>`,
    ok: {
      label: game.i18n.localize("SMT.MultiAction.Confirm"),
      callback: (event, button) => button.form.elements.parts.value
    }
  }).catch(() => null);

  const parts = Number(picked);
  return Number.isFinite(parts) && parts >= 1 ? Math.min(parts, plan.actions) : 1;
}

// Whether a hit may give its target a Counter-family chance. p.70's flee-fumble strikes
// "cannot trigger the Counter skill"; nothing else is excluded in print. The
// counterChains table ruling: "printed" (default) — only that exclusion; "noChains" —
// reactions (a counterattack, a failed-talk strike) and fumble-redirected attacks
// cannot provoke one either.
export function suppressesCounter({ printed = false, reaction = false, fumbled = false } = {}, mode = ruling("counterChains")) {
  if (printed) return true;
  return mode === "noChains" && (reaction || fumbled);
}

// A basic strike (p.63), shared by the sheet button and the Counter reaction so the
// two cannot drift apart.
//
// A counterattack is not an action — p.96 calls it "one free opportunity" — so a
// reaction pays none of the per-action costs (poison drain, Curse mishap) and spends
// no Concentrate bonus. Whether it may itself provoke a counterattack is
// suppressesCounter's call; `noCounter: true` marks p.70's printed exclusion.
//
// The action's lock and ledger live on one client. A strike taken anywhere but the
// active GM's client asks its plan (and so its Fate) on the clicking client, then runs
// on the active GM's, which pays the action and posts the check; `plan` and `turnKey`
// carry that answer and the turn it was given in.
export async function performBasicStrike(actor, {
  targets, sourceToken = null, damageMultiplier = 1, isReaction = false, label: labelOverride = null, parentCheckId = null, noCounter = false,
  plan: chosen = null, turnKey = null
} = {}) {
  const { consumeSetupBonuses, peekSetupBonuses } = await import("./effects.mjs");
  const { startAttackSequence, askAttackPlan, resolveAttackPlan, currentTurnKey } = await import("./combat-sequence.mjs");
  const skillName = labelOverride ?? game.i18n.localize("SMT.BasicAttack");
  const widens = attackAllApplies(actor.items.filter(i => i.type === "skill"),
    CONFIG.SMT.passiveEffects, { isBasicStrike: true, isCounter: isReaction });
  const { validateAttackTargets } = await import("./tactical-grid.mjs");
  // A relayed strike's targets come from another client: Attack All's foes are found
  // again here, and otherwise the strike takes a single target.
  let picked = widens ? resolveTargets(actor, "All Foes") : (targets ?? resolveTargets(actor, "1"));
  if (chosen && !widens) {
    const unique = [...new Map((targets ?? []).map(t => [t.document?.uuid ?? t.actor?.id, t])).values()];
    if (unique.length > 1) { warnActing(actor, "SMT.Warnings.TargetLimit", { count: 1 }); return; }
    picked = unique;
  }
  const finalTargets = validateAttackTargets(actor, picked ?? [], { kind: "basic", source: sourceToken });
  if (!finalTargets.length) { warnActing(actor, "SMT.Warnings.NoTargets"); return; }
  if (!(await actor.spendAction({ label: skillName, reaction: isReaction, dryRun: true }))) return;
  const tn = applyStunHitCap(actor, actor.system.strengthTN + (isReaction ? 0 : peekSetupBonuses(actor, skillName)));
  const origin = turnKey ?? currentTurnKey();
  const expired = () => {
    if (currentTurnKey() === origin) return false;
    warnActing(actor, "SMT.Combat.ActionTurnPassed"); return true;
  };
  let selection = chosen;
  if (!isReaction && !selection) {
    selection = await askAttackPlan(actor, tn, { label: skillName });
    if (!selection || expired()) return;
    const { relayRoute, runRelayed } = await import("./socket.mjs");
    const route = relayRoute({ isGM: !!game.user?.isGM, hasActiveGM: !!game.users?.activeGM,
      isActiveGM: game.users?.activeGM?.isSelf === true });
    if (route !== "local") return runRelayed("basicStrike", {
      actorTokenUuid: getTokenUuid(actor) ?? actor.id,
      targetTokenUuids: finalTargets.map(t => t.document?.uuid ?? t.actor?.id).filter(Boolean),
      points: selection.points, direction: selection.direction, parts: selection.parts, turnKey: origin
    });
  }
  const plan = isReaction ? { tn, parts: 1, points: 0 } : resolveAttackPlan(actor, tn, selection);
  if (!plan || expired()) return;
  // A striker paying its own Fate pays it in the action's write; a minion's boss pays
  // through the boss's Fate queue once the action has landed (p.123), and a boss debit
  // that does not land leaves the strike without the Fate.
  const payer = fatePayer(actor);
  const ownFate = plan.points > 0 && payer === actor;
  if (!(await actor.spendAction({ label: skillName, reaction: isReaction,
    fateCost: ownFate ? plan.points * CONFIG.SMT.fate.cost : 0, turnKey: origin }))) return;
  let final = plan;
  if (plan.points > 0 && !ownFate && !await spendFate(payer, plan.points, { validity: { turnKey: origin } })) {
    final = resolveAttackPlan(actor, tn, { ...selection, points: 0 });
    if (!final) return;
  }
  if (!isReaction) await consumeSetupBonuses(actor, skillName);
  // The strike belongs to the turn it was planned in (p.59), not the one current
  // when its payment finished.
  if (expired()) return;
  const parts = final.parts;
  return startAttackSequence({
    actor, actorTokenUuid: sourceToken?.uuid, targets: finalTargets, label: skillName, tn: final.tn, parts, turnKey: origin,
    hasPowerRoll: true, basePower: actor.system.basePhysicalPower, element: "phys", isPhysical: true,
    hasMight: actor.system.hasMightPassive, damageMultiplier, noCounter: suppressesCounter({ printed: noCounter, reaction: isReaction }), parentCheckId,
    targetsString: widens ? "All Foes" : "1",
    drainsStrike: drainStrikeFraction(actor.items.filter(i => i.type === "skill"), CONFIG.SMT.passiveEffects) > 0
  });
}

// A skill's or a Shoot's payment: its action, resource cost and planning Fate (p.59,
// p.63). The action lock and Fate queue live on one client, so the payment runs on the
// active GM's; any other client, a second GM included, asks that client and waits for its
// answer. Without `skill` the payment is a Shoot action's.
// `holdId` names the hold an HP cost places (p.58); the caller releases it.
export async function payAction(actor, { skill = null, label = "", fateCost = 0, turnKey = null, holdId = "" } = {}) {
  const { relayRoute, runRelayedAwait } = await import("./socket.mjs");
  const route = relayRoute({ isGM: !!game.user?.isGM, hasActiveGM: !!game.users?.activeGM,
    isActiveGM: game.users?.activeGM?.isSelf === true });
  if (route === "local") return actor.spendAction({ grants: skill?.system?.grantsActions ?? 0, label, skill, fateCost, turnKey, holdId });
  if (route === "blocked") { warnActing(actor, "SMT.Warnings.NoActiveGM"); return false; }
  const points = fateCost / CONFIG.SMT.fate.cost;
  if (!Number.isInteger(points) || points < 0) return false;
  return runRelayedAwait("payAction", { actorTokenUuid: getTokenUuid(actor) ?? actor.id,
    kind: skill ? "skill" : "shoot", itemId: skill?.id ?? "", points, turnKey: turnKey ?? "", holdId: holdId ?? "" });
}

// Counter / Retaliate / Avenge (p.96, p.110). Rolls the chance and, on a hit, posts
// an offer rather than resolving it — the book is explicit that counterattacking is
// not mandatory: p.97 lets the attacker decline, e.g. against a target holding Tetrakarn.
export async function offerCounter({ defender, attacker, element, dodged, suppressed, parentCheckId = null }) {
  const { counterEffect, counterTriggers } = await import("./passives.mjs");
  if (!attacker || !defender) return false;
  if (defender.canAct && !defender.canAct({ reaction: true })) return false;
  if (!counterTriggers({ element, dodged, suppressed })) return false;
  // An attack's counterattack offer lapses when its fight ends, so an
  // attack that finishes resolving afterwards offers none (finishSequencesOfCombat).
  const fightOver = () => !!game.messages?.get?.(parentCheckId)?.getFlag?.("smt-rpg", "checkData")?.sequence?.closeWhenSettled;
  if (parentCheckId && fightOver()) return false;

  const effect = counterEffect(
    defender.items.filter(i => i.type === "skill" && i.system?.skillType === "passive"),
    CONFIG.SMT.passiveEffects
  );
  if (!effect) return false;

  let roll = await new Roll("1d100").evaluate();
  // A reroll answered after the fight ended is not charged: the offer has lapsed.
  let expired;
  ({ roll, expired } = await settleFateRoll(defender, roll, { formula: "1d100", label: game.i18n.localize("SMT.Counter.Strike"),
    ...(parentCheckId ? { stillValid: () => !fightOver() } : {}) }));
  if (expired || (parentCheckId && fightOver())) return false;
  const fires = roll.total <= CONFIG.SMT.counter.chancePct;

  if (CONFIG.SMT.debug) console.log("smt-rpg | Counter Chance", {
    defender: defender.name, attacker: attacker.name, effect,
    pct: CONFIG.SMT.counter.chancePct, roll: roll.total, fires
  });
  if (!fires) return false;

  const counterData = {
    defenderTokenUuid: getTokenUuid(defender) ?? defender.id,
    attackerTokenUuid: getTokenUuid(attacker) ?? attacker.id,
    effectId: effect.id,
    damageMultiplier: effect.multiplier,
    parentCheckId,
    resolved: false
  };
  const label = game.i18n.localize(CONFIG.SMT.passiveEffects[effect.id]?.label ?? effect.id);
  const content = await foundry.applications.handlebars.renderTemplate(
    "systems/smt-rpg/templates/chat/counter-offer.hbs",
    { defenderName: defender.name, attackerName: attacker.name, effectLabel: label, resolved: false }
  );
  const message = await ChatMessage.create({
    speaker: ChatMessage.getSpeaker({ actor: defender }),
    content, rolls: [roll]
  });
  try { await checkedSetFlag(message, "smt-rpg", "counterData", counterData); }
  catch (error) {
    if (!(error instanceof WriteRefused)) throw error;
    warnActing(defender, "SMT.Write.Refused"); return false;
  }
  return true;
}

// Take up a counterattack offer: one basic strike back at the original attacker.
// The offer is claimed under its lock, and a claim that does not land starts no strike.
export async function resolveCounterAttack(message, counterData) {
  const lockKey = `counter:${message.id}`;
  if (_inFlight.has(lockKey)) return;
  _inFlight.add(lockKey);
  try { await _resolveCounterAttack(message); }
  finally { _inFlight.delete(lockKey); }
}

async function _resolveCounterAttack(message) {
  const live = message.getFlag("smt-rpg", "counterData");
  if (!live || live.resolved) return;

  const defender = getActorFromTokenUuid(live.defenderTokenUuid);
  const attacker = getActorFromTokenUuid(live.attackerTokenUuid);
  if (!defender || !attacker) return;

  const token = fromUuidSync(live.attackerTokenUuid)?.object;
  const targets = token ? [token] : [];
  if (!targets.length) {
    warnActing(defender, "SMT.Warnings.NoTargets");
    return;
  }

  try { await checkedSetFlag(message, "smt-rpg", "counterData", { ...live, resolved: true }); }
  catch (error) {
    if (!(error instanceof WriteRefused)) throw error;
    warnActing(defender, "SMT.Write.Refused"); return;
  }
  const label = game.i18n.localize(CONFIG.SMT.passiveEffects[live.effectId]?.label ?? live.effectId);
  await performBasicStrike(defender, {
    targets,
    damageMultiplier: _sanitizeAmount(live.damageMultiplier) || 1,
    isReaction: true,
    label,
    parentCheckId: live.parentCheckId
  });
}

// Luck Smiles (p.110): "Completely nullify the effects of an attack on you, 1/scenario
// only." Spends the use, then closes the row without resolving anything else.
//
// "the EFFECTS" is broader than the damage, which is why this short-circuits the whole
// row rather than zeroing a number: no dodge, no damage, no ailment roll, no rider, no
// counterattack. Rejecting after the spend would be worse than not offering it, so the
// budget is checked and spent before the row is touched.
//
// The row is held under the same lock resolveAttack takes, so a row already resolving
// is not nullified as well, and the use is debited in the target's use queue, so two
// rows cannot share one remaining use. A debit that does not land nullifies nothing.
export async function resolveLuckSmiles(message, index) {
  const lockKey = `${message.id}:${index}`;
  if (_inFlight.has(lockKey)) return;
  _inFlight.add(lockKey);
  try { await _resolveLuckSmiles(message, index); }
  finally { _inFlight.delete(lockKey); }
}

async function _resolveLuckSmiles(message, index) {
  const open = () => {
    const live = message.getFlag("smt-rpg", "attackData");
    const row = live?.targets?.[index];
    return row && !row.resolved && !live.resolved ? row : null;
  };
  const row = open();
  if (!row) return;

  const target = getActorFromTokenUuid(row.targetTokenUuid);
  if (!target) return;

  const skills = target.items.filter(i => i.type === "skill");
  const effect = nullifyAttackEffect(skills, CONFIG.SMT.passiveEffects);
  if (!effect) return;

  // Runs through the ordinary p.96 ledger — `copies` is p.110's "may be learned
  // multiple times, allowing you to use it an additional time per scenario each",
  // which useBudget already means.
  const key = ledgerKey(effect.period, effect.id);
  const paid = await withUseLedger(target, async () => {
    if (!open()) return false;
    const ledger = foundry.utils.deepClone(target.system.useLedger ?? {});
    const spend = spendUse({
      period: effect.period, count: effect.count, copies: effect.copies, spent: ledger[key] ?? 0
    });
    if (!spend.allowed) {
      warnActing(target, "SMT.Warnings.UseLimit", {
        skill: game.i18n.localize(CONFIG.SMT.passiveEffects[effect.id].label),
        period: game.i18n.localize(`SMT.UsePeriod.${effect.period}`)
      });
      return false;
    }
    ledger[key] = spend.spent;
    try { await checkedUpdate(target, { "system.useLedger": ledger }); }
    catch (error) {
      if (!(error instanceof WriteRefused)) throw error;
      warnActing(target, "SMT.Write.Refused"); return false;
    }
    return true;
  });
  if (!paid) return;

  const { postEffectNotice } = await import("./effects.mjs");
  await postEffectNotice(target, game.i18n.format("SMT.Passive.LuckSmiles", { name: target.name }));
  await _markTargetResolved(message, index, game.i18n.localize("SMT.LuckSmilesButton"));
}

// Whether a target may still spend Luck Smiles. Synchronous because the render gate
// cannot await — passives.mjs is imported statically at the top of this file for that
// reason; the dynamic imports elsewhere here exist to break a cycle with item.mjs,
// which passives.mjs has no part in.
export function luckSmilesAvailable(actor) {
  if (!actor) return false;
  const effect = nullifyAttackEffect(actor.items.filter(i => i.type === "skill"), CONFIG.SMT.passiveEffects);
  if (!effect) return false;
  const spent = Number(actor.system.useLedger?.[ledgerKey(effect.period, effect.id)]) || 0;
  return spent < effect.count * effect.copies;
}

// A card's rows and text in one write, confirmed on the rows: stored text is trimmed.
// A refused write throws, so the row stays open and Apply can be pressed again.
async function _writeAttackData(message, value, extra = {}) {
  await message.update({ ...extra, "flags.smt-rpg.attackData": value }); // not read back: confirmed on its rows below
  if (!landed({ value: message.getFlag("smt-rpg", "attackData") }, { value })) throw new WriteRefused(`${message.id ?? ""} flag attackData`);
}

// Mark one target row resolved with a brief outcome string, then re-render the card in place.
async function _markTargetResolved(message, index, outcome) {
  const fresh = message.getFlag("smt-rpg", "attackData");
  if (!fresh || !Array.isArray(fresh.targets)) return;
  const targets = fresh.targets.map((t, i) => (i === index ? { ...t, resolved: true, outcome } : t));
  const attackData = { ...fresh, targets, resolved: targets.every(t => t.resolved) };
  const content = await _renderPendingCard(attackData);
  await _writeAttackData(message, attackData, { content });
}

// Records that one stage of a row has run, so a retry after a later failure skips it.
async function _markTargetStage(message, index, stage) {
  const fresh = message.getFlag("smt-rpg", "attackData");
  if (!fresh?.targets?.[index]) return;
  const targets = fresh.targets.map((t, i) => (i === index ? { ...t, stages: [...(t.stages ?? []), stage] } : t));
  await _writeAttackData(message, { ...fresh, targets });
}

// Resolve one target row of a consolidated pending card: optional dodge, apply damage, ailment on hit.
// Detailed dodge/damage cards still post; a brief outcome folds into the row, which re-renders in place.
export async function resolveAttack(message, index, skipDodge = false) {
  const live = message.getFlag("smt-rpg", "attackData");
  if (!live || !Array.isArray(live.targets)) return;
  // A card marked noDodge skips it whatever the click said (p.64) — the flag is the
  // rule, and the button it belongs to is not rendered in the first place.
  if (live.noDodge) skipDodge = true;
  const row = live.targets[index];
  if (!row || row.resolved || live.resolved) return;

  const lockKey = `${message.id}:${index}`;
  if (_inFlight.has(lockKey)) return;
  _inFlight.add(lockKey);
  try {
    // A cancellation writes its check first. A card it could not close afterwards is
    // closed now instead of resolving an attack that was cancelled.
    if (live.checkMessageId && game.messages.get(live.checkMessageId)?.getFlag("smt-rpg", "checkData")?.cancelled) {
      const { closeWaitingRows } = await import("./combat-sequence.mjs");
      await closeWaitingRows(message).catch(error => {
        if (!(error instanceof WriteRefused)) throw error;
        warnActing(getActorFromTokenUuid(live.attackerTokenUuid), "SMT.Write.Refused");
      });
      return;
    }
    const attacker = getActorFromTokenUuid(live.attackerTokenUuid);
    const target = getActorFromTokenUuid(row.targetTokenUuid);
    if (!attacker || !target) return;

    let rawPower = _sanitizeAmount(live.rawPower);
    const element = _sanitizeElement(live.element);
    const ailmentType = _sanitizeAilmentType(live.ailmentType);
    const ailmentRate = _sanitizeAilmentRate(live.ailmentRate);
    const riders = _sanitizeRiders(live.riders);
    if (riders?.bossImmune && target.system.isBoss) {
      await _markTargetResolved(message, index, game.i18n.localize("SMT.Combat.BossImmune")); return;
    }
    const isPhysical = !!live.isPhysical;
    let isCritical = !!live.isCritical;
    let dodgeFumble = false;
    let dodgeOutcome = null;
    // A retry after a later stage failed: the hit already landed. Its receipt rode the
    // target's HP write, so resume from the stored outcome instead of rolling again.
    const receiptKey = `${message.id}:${index}`;
    const prior = hitReceipt(target, receiptKey);
    const done = new Set(row.stages ?? []);
    // The kill condition reads the ailment the hit found (p.98) — captured before
    // damage resolves, because the hit itself may wake a sleeper.
    const ailmentBefore = prior ? prior.ailmentBefore : (target.system.ailment ?? "none");
    let dmgResult, shatterPct;
    if (prior) {
      ({ isCritical, dodgeFumble, shatterPct } = prior);
      dmgResult = prior;
      // A reflection or drain whose attacker write was refused is still owed.
      const { payAttackerOwed } = await import("../documents/actor.mjs");
      const paid = await payAttackerOwed(target, attacker, receiptKey, { fpImmune: !!riders?.fpImmune });
      if (paid?.reflectedAmount !== undefined) {
        const { postEffectNotice } = await import("./effects.mjs");
        await postEffectNotice(attacker, [paid.fateMitigation,
          game.i18n.format("SMT.Damage.ReflectedNotice", { name: attacker.name, amount: paid.reflectedAmount }),
          paid.endured].filter(Boolean).join(" "));
      }
    } else {
      // p.68's Dodge column reads N for Stone, Restrain, Freeze, Sleep and Shock —
      // those targets never get the roll, so the button must not offer them one.
      //
      // An ambushed combatant is defenseless until its first turn (p.71: "cannot take any
      // actions, dodging included"), which lands in the same place: no roll. The lost
      // dodge IS the mechanical cost of being ambushed, since nothing else could have
      // happened before their turn anyway.
      const denied = dodgeDenied(target);

      // Pinhole (p.106): "Your target treats their resistance and dodge rate as being
      // halved for this attack." Per-attack arguments, never stored effects — the card
      // carries the two flags and both halvings are applied at the point of use.
      const dodgeTN = pinholeDodgeTn(target.system.dodgeTN, { halves: !!live.riders?.halvesTargetDodge });

      if (!skipDodge && denied) {
        await _postDodgeResult(attacker, target, live.skillName, "cannot");
      } else if (!skipDodge) {
        // A dodge is not an action (p.63), so Curse rolls no mishap for it (RULINGS.md, p.67).
        const dodgeResult = await target.rollPercentile(
          dodgeTN,
          `${target.name} — ${game.i18n.localize("SMT.DodgeLabel")}`
        );

        dodgeOutcome = _resolveDodgeOutcome(isCritical, dodgeResult);

        if (CONFIG.SMT.debug) console.log("smt-rpg | Dodge Resolution", {
          target: target.name, dodgeTN,
          dodgeRoll: dodgeResult.result, dodgeOutcome,
          hitWasCritical: isCritical
        });

        switch (dodgeOutcome) {
          case "miss":
            await _postDodgeResult(attacker, target, live.skillName, "miss");
            await _markTargetResolved(message, index, game.i18n.localize("SMT.DodgeDodged"));
            return;

          case "downgrade":
            rawPower = Math.floor(rawPower / 2);
            isCritical = false;
            await _postDodgeResult(attacker, target, live.skillName, "downgrade");
            break;

          case "fumble":
            dodgeFumble = true;
            await _postDodgeResult(attacker, target, live.skillName, "fumble");
            break;

          case "fail":
            await _postDodgeResult(attacker, target, live.skillName, "fail");
            break;
        }
      }

      // Phys hit on a Restrain/Freeze/Shock/Stone target is forced crit (p.66).
      if (element === "phys" && _forcesCritOnPhys(target)) {
        if (!isCritical) rawPower *= 2;
        isCritical = true;
        if (CONFIG.SMT.debug) console.log("smt-rpg | Crit-on-Phys forced", {
          target: target.name, ailment: target.system.ailment
        });
      }

      // p.66 Stone: "when struck with a Phys element attack, you have a 30% chance to
      // shatter and die." Read before the hit resolves so nothing can clear the slot first.
      shatterPct = shatterPctFor(target.system.ailment ?? "none", element);

      // A refused write throws out of here to the relay, which reports it to whoever
      // pressed the button. The row stays open, so Apply can be pressed again.
      dmgResult = await target.applyDamage({
        rawPower,
        element,
        isPhysical,
        isCritical,
        attacker,
        skillName: live.skillName,
        dodgeFumble,
        damageMultiplier: _sanitizeAmount(live.damageMultiplier) || 1,
        fractional: riders?.fractional ?? null,
        fpImmune: !!riders?.fpImmune,
        drains: riders?.drains ?? null,
        // Pinhole's other half (p.106). Passed as a resolved number rather than a flag so
        // applyDamage keeps one resistance input; the halving belongs to this attack.
        resistanceOverride: riders?.halvesTargetResist
          ? pinholeResistance(isPhysical ? target.system.physicalResistance : target.system.magicalResistance, { halves: true })
          : null,
        receipt: { key: receiptKey, ailmentBefore, shatterPct, isCritical, dodgeFumble }
      });
    }

    // Drain Attack (p.110): "recover HP equal to 25% of the damage dealt to the
    // target." Paid here rather than at the strike, because "dealt" is the HP the
    // target actually lost — applyDamage floors at 0, so an overkill on a 5 HP target
    // deals 5 and drains 1, not a quarter of the raw hit.
    if (live.drainsStrike && attacker && dmgResult?.hpDealt > 0 && !hitReceipt(attacker, `${receiptKey}:drain`)) {
      const healed = drainOnStrike(
        attacker.items.filter(i => i.type === "skill"),
        CONFIG.SMT.passiveEffects,
        { hpDealt: dmgResult.hpDealt, isBasicStrike: true }
      );
      if (healed > 0) {
        const hp = attacker.system.hp;
        const newHp = Math.min(hp.value + healed, hp.max);
        if (newHp !== hp.value) {
          await checkedUpdateOrRestore(attacker, { "system.hp.value": newHp, ...withHitReceipt(attacker, { key: `${receiptKey}:drain` }) });
          const { postEffectNotice } = await import("./effects.mjs");
          await postEffectNotice(attacker, game.i18n.format("SMT.Passive.DrainAttack", {
            name: attacker.name, amount: newHp - hp.value
          }));
        }
      }
    }

    if (shatterPct > 0 && !done.has("shatter")) {
      if (await _resolveStoneShatter(target, shatterPct)) {
        await _markTargetResolved(message, index, game.i18n.localize("SMT.Stone.Shattered"));
        return;
      }
      await _markTargetStage(message, index, "shatter");
    }

    if (CONFIG.SMT.debug) console.log("smt-rpg | Ailment Pre-Check", {
      dmgResult: { isNull: dmgResult?.isNull, isDrain: dmgResult?.isDrain, isRepel: dmgResult?.isRepel },
      ailmentType, ailmentRate,
      dmgResultExists: !!dmgResult
    });
    // Conditional instant kill (Zan group p.98, Eternal Rest): fires only when the
    // hit landed and the target's pre-hit ailment matches the printed condition.
    // Instant Kill is an ailment (p.67), so a printed chance is an effect rate and takes
    // the critical, dodge-fumble and affinity modifiers within 5-95%. Eternal Rest
    // prints no chance: its kill on a sleeper is certain (p.104).
    const killRate = dmgResult && !dmgResult.isNull && !dmgResult.isDrain && !dmgResult.isRepel
        && killConditionMet(riders?.killCondition, ailmentBefore)
        && target.system.hp.value > 0 && !done.has("kill")
      ? conditionalKillRate({ target, element, rate: riders.killCondition.rate, isCritical, dodgeFumble })
      : null;
    if (killRate === 0) await _markTargetStage(message, index, "kill");
    if (killRate > 0) {
      let roll = await new Roll("1d100").evaluate();
      ({ roll } = await settleFateRoll(target, roll, { formula: "1d100", label: game.i18n.localize("SMT.Ailment.Death") }));
      const killed = roll.total <= killRate;
      await roll.toMessage({
        speaker: ChatMessage.getSpeaker({ actor: target }),
        flavor: game.i18n.format(killed ? "SMT.KillCondition.Killed" : "SMT.KillCondition.Resisted", {
          target: target.name,
          ailment: game.i18n.localize(CONFIG.SMT.ailments[riders.killCondition.ailment]),
          rate: killRate
        })
      });
      if (killed) {
        await checkedUpdate(target, { "system.hp.value": 0, "system.deathAilment": true });
        await _markTargetResolved(message, index, game.i18n.localize("SMT.KillCondition.Note"));
        return;
      }
      await _markTargetStage(message, index, "kill");
    }

    if (dmgResult && !dmgResult.isNull && !dmgResult.isDrain && !dmgResult.isRepel
        && ailmentType && ailmentType !== "none" && ailmentRate > 0 && !done.has("ailment")) {
      // A refused infliction leaves the row open, so the ailment is rolled again on retry.
      if (await resolveAilment({
        target, attacker,
        ailmentType,
        baseRate: ailmentRate,
        element,
        isPhysical,
        isCritical,
        dodgeFumble,
        targetTokenUuid: row.targetTokenUuid
      }) === false) return;
      await _markTargetStage(message, index, "ailment");
    }
    if (riders?.weakensPhys && dmgResult && !dmgResult.isNull && !dmgResult.isDrain && !dmgResult.isRepel && !done.has("weak")) {
      await checkedCreate(target, "ActiveEffect", [{
        name: game.i18n.localize("SMT.Combat.WeakPhys"),
        flags: { "smt-rpg": { combatTemporary: true, combatModifier: { weakPhys: true } } }
      }]);
      await _markTargetStage(message, index, "weak");
    }

    // Counter / Retaliate / Avenge (p.96). A dodged attack never reaches here, which
    // is correct — the passives read "when hit".
    if (!done.has("counter")) {
      await offerCounter({
        defender: target, attacker, element,
        dodged: false, suppressed: !!live.noCounter
        , parentCheckId: live.checkMessageId
      });
      await _markTargetStage(message, index, "counter");
    }

    await _markTargetResolved(message, index, _damageOutcomeLabel(dmgResult, isCritical));
  } finally {
    _inFlight.delete(lockKey);
  }
}

// Brief per-row outcome for the consolidated card (the full damage card still posts separately).
function _damageOutcomeLabel(dmgResult, isCritical) {
  if (!dmgResult) return "—";
  if (dmgResult.isNull) return "Null";
  if (dmgResult.isDrain) return `Drain +${dmgResult.drainedAmount ?? 0}`;
  if (dmgResult.isRepel) return `Repel ${dmgResult.reflectedDamage ?? 0}`;
  return `−${dmgResult.finalDamage ?? 0}${isCritical ? " ★" : ""}`;
}

// p.66 Stone's shatter roll. Separate from damage on purpose: it kills outright and
// is not reduced by resistance, affinity or a Fate Point.
async function _resolveStoneShatter(target, pct) {
  let roll = await new Roll("1d100").evaluate();
  ({ roll } = await settleFateRoll(target, roll, { formula: "1d100", label: game.i18n.localize("SMT.Ailment.Stone") }));
  const shattered = roll.total <= pct;

  if (CONFIG.SMT.debug) console.log("smt-rpg | Stone Shatter", {
    target: target.name, pct, roll: roll.total, shattered
  });

  // The death lands before the card says so; a refused one throws and posts nothing.
  if (shattered) await checkedUpdate(target, { "system.hp.value": 0, "system.deathAilment": true });
  const key = shattered ? "SMT.Stone.Shatters" : "SMT.Stone.Holds";
  const content = `<div class="smt-roll effect-notice"><p>${formatText(key, { name: target.name, pct })}</p></div>`;
  await ChatMessage.create({
    speaker: ChatMessage.getSpeaker({ actor: target }),
    content,
    rolls: [roll]
  });
  return shattered;
}

// p.66
function _forcesCritOnPhys(target) {
  const ailment = target?.system?.ailment ?? "none";
  return ailment !== "none" && CONFIG.SMT.critOnPhysAilments.includes(ailment);
}

function _resolveDodgeOutcome(hitIsCritical, dodgeResult) {
  // rollPercentile omits isFumble, so detect it from the raw roll.
  if (dodgeResult.result === CONFIG.SMT.check.fumble) return "fumble";
  if (dodgeResult.isCritical) return "miss";
  if (dodgeResult.isSuccess && !hitIsCritical) return "miss";
  if (dodgeResult.isSuccess && hitIsCritical) return "downgrade";
  return "fail";
}

async function _postDodgeResult(attacker, target, skillName, outcome) {
  const outcomeKey = {
    miss: "SMT.DodgeDodged",
    downgrade: "SMT.DodgeDowngraded",
    fumble: "SMT.DodgeFumbled",
    fail: "SMT.DodgeFailed",
    cannot: "SMT.DodgeCannot"
  }[outcome];

  const content = await foundry.applications.handlebars.renderTemplate(
    "systems/smt-rpg/templates/chat/dodge-result.hbs",
    {
      targetName: target.name,
      skillName,
      outcome,
      outcomeText: game.i18n.localize(outcomeKey)
    }
  );
  await ChatMessage.create({
    speaker: ChatMessage.getSpeaker({ actor: target }),
    content
  });
}

// Ailment Resolution

// Forced table effects do not roll an effect rate (p.67 Panic, p.117 drinks).
// Returns whether the ailment landed: false, with a warning, when the write was refused.
export async function inflictAilment(target, ailmentType) {
  if (!target || !(ailmentType in CONFIG.SMT.ailments) || ailmentType === "none") return false;
  let update;
  if (CONFIG.SMT.specialAilments.includes(ailmentType)) {
    update = { [`system.${ailmentType}Ailment`]: true, ...(ailmentType === "death" ? { "system.hp.value": 0 } : {}) };
  } else {
    const current = target.system.ailment ?? "none", priority = CONFIG.SMT.ailmentPriority;
    if (current !== "none" && (priority[ailmentType] ?? 99) >= (priority[current] ?? 99)) return false;
    update = { "system.ailment": ailmentType, "system.ailmentSaveFailed": false };
  }
  try { await checkedUpdate(target, update); return true; }
  catch (error) {
    if (!(error instanceof WriteRefused)) throw error;
    warnActing(target, "SMT.Write.Refused"); return false;
  }
}

// Ailment effect rate (p.67): the printed rate scaled by the target's ratings,
// doubled by a critical and by a fumbled dodge, all stacking, then held within
// 5-95%. `outcome.absolute` names a Null/Drain/Repel that stops the ailment outright.
// A conditional Instant Kill's chance (p.67, p.98, p.104). A printed rate is an effect
// rate; Eternal Rest's certain kill skips the 5-95% band, but an absolute protection
// (Null, Drain or Repel to the element, Mind's ailment rating or the Ailment category)
// still stops it.
export function conditionalKillRate({ target, element, rate, isCritical = false, dodgeFumble = false }) {
  const effect = ailmentEffectRate({ target, element, baseRate: Math.min(Number(rate) || 0, 100), isCritical, dodgeFumble });
  if (effect.outcome?.absolute) return 0;
  // A kill printed with no chance (Eternal Rest, p.104) is certain by default; the
  // other reading treats it as a 100% effect rate, modified and bounded like any other.
  return rate >= 100 && ruling("certainKill") === "certain" ? 100 : effect.rate;
}

export function ailmentEffectRate({ target, element, baseRate, isCritical = false, dodgeFumble = false }) {
  // The element's own rating scales the effect rate (p.65: Strong/Weak modify "the
  // ailment effect rate" as well as damage). Mind, Nerve, Ruin and Dark also carry a
  // separate ailment rating, which stacks with it like the category ratings below.
  const affinity = target.system.affinities?.[element] ?? "normal";
  const ailmentRating = CONFIG.SMT.ailmentElements.has(element)
    ? (target.system.ailmentAffinities?.[element] ?? "normal") : "normal";

  // Category ratings stack with the element one (p.65): the worked example gives a
  // demon weak to Ice, Magic and Ailments a 32x effect-rate bonus, which is 2*2*2
  // for the ratings times 2 for the crit and 2 for the dodge fumble. Unlike damage,
  // the Ailment rating does apply here -- that is the whole of its effect.
  const cat = target.system.categoryAffinities ?? {};
  const magic = magicApplies(element) ? (cat.magic ?? "normal") : "normal";
  const outcome = affinityOutcome([
    affinity,
    ailmentRating,
    magic,
    cat.ailment ?? "normal"
  ]);
  const ratings = { outcome, affinity, ailmentRating, magic, cat };
  if (outcome.absolute) return { rate: 0, ...ratings };
  let rate = baseRate * outcome.multiplier;
  if (isCritical) rate *= 2;
  if (dodgeFumble) rate *= 2;
  return { rate: _sanitizeAilmentRate(rate), ...ratings };
}

// Ailment infliction roll (p.67). Death/Curse set their own flags; others contend for the single system.ailment slot.
// False, with a warning and no result card, when the infliction was refused.
export async function resolveAilment({ target, attacker, ailmentType, baseRate, element, isPhysical = false, isCritical, dodgeFumble, targetTokenUuid }) {
  ailmentType = _sanitizeAilmentType(ailmentType);
  element = _sanitizeElement(element);
  if (ailmentType === "none") return;

  const { rate, outcome, affinity, ailmentRating, magic, cat } = ailmentEffectRate({ target, element, baseRate, isCritical, dodgeFumble });
  if (outcome.absolute) {
    if (outcome.absolute === "null" && ["light", "dark"].includes(element) && affinity === "null"
        && ![ailmentRating, cat.ailment, magic].some(a => ["null", "drain", "repel"].includes(a))) {
      const { consumeBarrierCharge } = await import("./effects.mjs");
      await consumeBarrierCharge(target, { baseRating: target.system.baseAffinities?.[element] ?? "normal", effectiveRating: "null" });
    }
    return;
  }
  if (rate <= 0) return;

  let roll = await new Roll("1d100").evaluate();
  ({roll} = await settleFateRoll(target, roll, { label: game.i18n.format("SMT.Combat.AilmentFate", { rate }) }));
  const success = roll.total <= rate;

  if (CONFIG.SMT.debug) console.log("smt-rpg | Ailment Check", {
    target: target.name, ailmentType, baseRate, element, affinity,
    isCritical, dodgeFumble, effectiveRate: rate,
    roll: roll.total, success
  });

  if (success) {
    const targetActor = getActorFromTokenUuid(targetTokenUuid) ?? target;

    let update = null;
    if (CONFIG.SMT.specialAilments.includes(ailmentType)) {
      // Death / Curse: dedicated flag, stacks alongside the common slot (p.67).
      update = { [`system.${ailmentType}Ailment`]: true, ...(ailmentType === "death" ? { "system.hp.value": 0 } : {}) };
    } else {
      // Lower priority number wins the single slot (p.68).
      const currentAilment = target.system.ailment ?? "none";
      const priorities = CONFIG.SMT.ailmentPriority;
      const newPriority = priorities[ailmentType] ?? 99;
      const currentPriority = currentAilment === "none" ? 99 : (priorities[currentAilment] ?? 99);

      if (currentAilment === "none" || newPriority < currentPriority) {
        // A new ailment is a fresh save clock: the p.68 "can only fail once" allowance
        // belongs to the ailment that earned it, not to whatever replaces it.
        update = { "system.ailment": ailmentType, "system.ailmentSaveFailed": false };
      }
    }
    if (update) {
      try { await checkedUpdate(targetActor, update); }
      catch (error) {
        if (!(error instanceof WriteRefused)) throw error;
        warnActing(attacker ?? targetActor, "SMT.Write.Refused"); return false;
      }
    }
  }

  const ailmentLabel = game.i18n.localize(CONFIG.SMT.ailments[ailmentType] ?? ailmentType);
  const content = await foundry.applications.handlebars.renderTemplate(
    "systems/smt-rpg/templates/chat/ailment-result.hbs",
    {
      targetName: target.name,
      ailmentLabel,
      rate,
      roll: roll.total,
      success
    }
  );
  await ChatMessage.create({
    speaker: ChatMessage.getSpeaker({ actor: attacker }),
    content,
    rolls: [roll]
  });
}

// Fate Point Resolution

// Build the checkData flag payload. Numeric inputs are trusted here; reroll/boost re-sanitize on read.
export function buildCheckData({ actor, actorTokenUuid = null, checkResult, tn, hasPowerRoll, basePower, skillPower = 0, element, isPhysical, skillName, targetTokenUuids = null, targetsString = "1", ailmentType = "none", ailmentRate = 0, hasMight = false, riders = null }) {
  return {
    actorTokenUuid: actorTokenUuid ?? getTokenUuid(actor) ?? actor.id,
    rollResult: checkResult.result,
    isSuccess: checkResult.isSuccess,
    isCritical: checkResult.isCritical,
    currentTN: tn,
    originalTN: tn,
    hasPowerRoll,
    basePower,
    skillPower,
    element,
    isPhysical,
    skillName,
    targetTokenUuids: targetTokenUuids ?? resolveTargets(actor, targetsString).map(t => t.document?.uuid).filter(Boolean),
    targetsString,
    ailmentType,
    ailmentRate,
    hasMight,
    riders: riders ?? null,
    resolved: false
  };
}

// An uncommitted attack check belongs to its turn and its attacker (p.59). One whose
// turn passed, or whose attacker can no longer act, is cancelled as committing it
// would, before any Fate is spent on it: returns { stale } naming the reason.
// Otherwise returns the debit's validity.
function _openCheckValidity(checkData, actor, turnKey) {
  const origin = checkData.sequence?.turnKey ?? "";
  if (!origin) return {};
  if (origin !== turnKey) return { stale: "SMT.Combat.ActionTurnPassed" };
  const fallen = !!actor && !checkData.sequence?.lethalCost && (actor.canAct
    ? !actor.canAct({ reaction: true }) : (actor.system?.deathAilment || actor.system?.hp?.value <= 0));
  return fallen ? { stale: "SMT.Warnings.ActionUnavailable" } : { validity: { turnKey: origin } };
}
// Runs after the check's in-flight lock is released, since cancelling takes that lock.
async function _cancelStaleCheck(message, checkData, stale, cancelPendingAttack) {
  warnActing(getActorFromTokenUuid(checkData.actorTokenUuid), stale);
  if (checkData.deferred) await cancelPendingAttack(message, { reason: stale });
}

// FP reroll: spend cost, roll a fresh d100, re-evaluate, cascade if the outcome flipped.
export async function resolveCheckReroll(message, checkData) {
  const live = message.getFlag("smt-rpg", "checkData");
  if (!live || live.resolved) return;
  checkData = live;

  const { currentTurnKey, cancelPendingAttack } = await import("./combat-sequence.mjs");
  if (_inFlight.has(message.id)) return;
  _inFlight.add(message.id);
  let stale = null;
  try {
    const actor = getActorFromTokenUuid(checkData.actorTokenUuid);
    // A minion's roll is paid from its boss's Fate (p.123).
    const payer = fatePayer(actor);
    if (!payer || payer.system.fatePoints.value < CONFIG.SMT.fate.cost) return;
    const open = _openCheckValidity(checkData, actor, currentTurnKey());
    if (open.stale) { stale = open.stale; return; }

    if (!await spendFate(payer, 1, open)) return;

    // Re-cap: attacker may have become stunned since use time (p.66).
    const currentTN = applyStunHitCap(actor, _sanitizeTn(checkData.currentTN));
    const roll = new Roll("1d100");
    await roll.evaluate();
    const newResult = roll.total;
    const evaluated = evaluatePercentile(newResult, currentTN, { hasMight: !!checkData.hasMight, cursed: !!actor.system.curseAilment });
    if (evaluated.isFumble && !checkData.deferred && !actor.system.curseAilment) {
      await checkedUpdate(actor, { "system.curseAilment": true }).catch(error => {
        if (!(error instanceof WriteRefused)) throw error;
        warnActing(actor, "SMT.Write.Refused");
      });
    }
    const outcome = game.i18n.localize(evaluated.outcomeKey);

    const content = await foundry.applications.handlebars.renderTemplate(
      "systems/smt-rpg/templates/chat/percentile-roll.hbs",
      { label: `${checkData.skillName} — ${game.i18n.localize("SMT.FateReroll")}`, result: newResult, tn: displayTn(currentTN), outcome, cssClass: evaluated.cssClass }
    );
    await ChatMessage.create({
      speaker: ChatMessage.getSpeaker({ actor }),
      content, rolls: [roll], sound: CONFIG.sounds.dice
    });

    const oldSuccess = checkData.isSuccess;
    const newCheckData = { ...checkData, currentTN, rollResult: newResult, isSuccess: evaluated.isSuccess, isCritical: evaluated.isCritical, isFumble: evaluated.isFumble,
      fateShown: fateShownAfter(checkData, newResult, currentTN, evaluated) };

    if (CONFIG.SMT.debug) console.log("smt-rpg | Fate Reroll", {
      actor: actor.name, skill: checkData.skillName,
      oldRoll: checkData.rollResult, newRoll: newResult,
      tn: currentTN, oldSuccess, newSuccess: evaluated.isSuccess,
      payer: payer.name, fpRemaining: payer.system.fatePoints.value
    });

    await _cascadeCheckChange(message, checkData, newCheckData, oldSuccess, evaluated.isSuccess, actor, payer);
  } finally {
    _inFlight.delete(message.id);
    if (stale) await _cancelStaleCheck(message, checkData, stale, cancelPendingAttack);
  }
}

// FP TN change: spend cost, raise or lower the TN by boostTN (p.59, p.298), re-evaluate the same roll.
export async function resolveCheckBoost(message, direction = "raise") {
  if (fateShiftedTn(0, direction) === null) return;
  const checkData = message.getFlag("smt-rpg", "checkData");
  if (!checkData || checkData.resolved) return;

  const { currentTurnKey, cancelPendingAttack } = await import("./combat-sequence.mjs");
  if (_inFlight.has(message.id)) return;
  _inFlight.add(message.id);
  let stale = null;
  try {
    const actor = getActorFromTokenUuid(checkData.actorTokenUuid);
    // A minion's TN is changed with its boss's Fate (p.123).
    const payer = fatePayer(actor);
    if (!payer || payer.system.fatePoints.value < CONFIG.SMT.fate.cost) return;
    const open = _openCheckValidity(checkData, actor, currentTurnKey());
    if (open.stale) { stale = open.stale; return; }

    if (!await spendFate(payer, 1, open)) return;

    const rollResult = _sanitizeAmount(checkData.rollResult);
    // Stun cap clamps the changed TN (p.66).
    const newTN = applyStunHitCap(actor, fateShiftedTn(_sanitizeTn(checkData.currentTN), direction));
    const evaluated = evaluatePercentile(rollResult, newTN, { hasMight: !!checkData.hasMight, cursed: !!actor.system.curseAilment });
    const outcome = game.i18n.localize(evaluated.outcomeKey);

    const content = await foundry.applications.handlebars.renderTemplate(
      "systems/smt-rpg/templates/chat/percentile-roll.hbs",
      { label: `${checkData.skillName} — ${game.i18n.localize(direction === "lower" ? "SMT.FateLowerTN" : "SMT.FateBoostTN")}`, result: rollResult, tn: displayTn(newTN), outcome, cssClass: evaluated.cssClass }
    );
    await ChatMessage.create({
      speaker: ChatMessage.getSpeaker({ actor }),
      content
    });

    const oldSuccess = checkData.isSuccess;
    const newCheckData = { ...checkData, currentTN: newTN, isSuccess: evaluated.isSuccess, isCritical: evaluated.isCritical, isFumble: evaluated.isFumble,
      fateShown: fateShownAfter(checkData, rollResult, newTN, evaluated) };

    if (CONFIG.SMT.debug) console.log("smt-rpg | Fate Boost TN", {
      actor: actor.name, skill: checkData.skillName,
      roll: rollResult, oldTN: checkData.currentTN, newTN, direction,
      oldSuccess, newSuccess: evaluated.isSuccess,
      payer: payer.name, fpRemaining: payer.system.fatePoints.value
    });

    await _cascadeCheckChange(message, checkData, newCheckData, oldSuccess, evaluated.isSuccess, actor, payer);
  } finally {
    _inFlight.delete(message.id);
    if (stale) await _cancelStaleCheck(message, checkData, stale, cancelPendingAttack);
  }
}

// Shared by reroll and boost: persist the new check state, then trigger power roll on fail->success or cancel attacks on
// success->fail. Left unresolved so more fate points can be spent on the same roll (reroll repeatedly, stack +20% TN; p.59);
// the per-spend FP-balance check caps it, and _inFlight still guards double-click races. currentTN carries across rerolls.
// A new check state the card refused is no change: the Fate Point is given back.
async function _cascadeCheckChange(message, oldCheckData, newCheckData, oldSuccess, newSuccess, actor, payer) {
  try { await checkedSetFlag(message, "smt-rpg", "checkData", { ...newCheckData, resolved: false }); }
  catch (error) {
    if (!(error instanceof WriteRefused)) throw error;
    warnActing(actor, "SMT.Write.Refused");
    if (payer) await withFateLock(payer, async () => {
      const have = Number(payer.system?.fatePoints?.value) || 0;
      await checkedUpdate(payer, { "system.fatePoints.value": have + CONFIG.SMT.fate.cost });
    }).catch(undo => console.error("smt-rpg | check Fate refund failed", payer.name, undo));
    return;
  }
  if (newCheckData.deferred) return;

  const plan = cascadePlan(newCheckData, { oldSuccess, newSuccess });
  if (CONFIG.SMT.debug) console.log("smt-rpg | Fate Cascade", {
    skill: newCheckData.skillName, oldSuccess, newSuccess,
    hasPowerRoll: !!newCheckData.hasPowerRoll,
    ailmentType: newCheckData.ailmentType, ailmentRate: newCheckData.ailmentRate,
    plan
  });

  if (plan === "powerRoll") await _continueSkillFlow(newCheckData, actor, message.id);
  else if (plan === "fractionalAttack") await _continueFractionalAttack(newCheckData, actor, message.id);
  else if (plan === "ailmentOnly") await _continueAilmentOnly(newCheckData, actor);
  else if (plan === "cancel") await _cancelPendingAttacks(message.id);
}

// A skill whose whole effect is its ailment has no power roll and no pending-attack
// card, so a Fate Point that flips it to a success has to roll the ailment here —
// the same branch SMTItem#use takes on an un-rerolled success. isCritical carries,
// which is what doubles the effect rate when the reroll lands a critical (p.67).
async function _continueAilmentOnly(checkData, actor) {
  const targets = (checkData.targetTokenUuids ?? [])
    .map(uuid => ({ uuid, actor: getActorFromTokenUuid(uuid) }))
    .filter(t => t.actor);

  for (const t of targets) {
    await resolveAilment({
      target: t.actor,
      attacker: actor,
      ailmentType: checkData.ailmentType,
      baseRate: checkData.ailmentRate,
      element: checkData.element,
      isPhysical: !!checkData.isPhysical,
      isCritical: !!checkData.isCritical,
      dodgeFumble: false,
      targetTokenUuid: t.uuid
    });
  }
}

// After an FP flips a check fail->success: roll power and post the pending attacks.
async function _continueSkillFlow(checkData, actor, checkMessageId) {
  const basePower = _sanitizeAmount(checkData.basePower);
  const skillPower = _sanitizeAmount(checkData.skillPower);
  const powerResult = await actor.rollPower(
    basePower, skillPower,
    `${checkData.skillName} — ${game.i18n.localize("SMT.Power")}`,
    checkData.isCritical,
    checkData.isPhysical ? actor.system.physicalPowerBonusDice : actor.system.magicalPowerBonusDice,
    actor.system.boostFor(checkData.element)
  );

  const targetUuids = checkData.targetTokenUuids ?? [];
  const targets = targetUuids
    .map(uuid => fromUuidSync(uuid)?.object)
    .filter(Boolean);

  await postAttacksToTargets({
    attacker: actor,
    targets,
    rawPower: powerResult.total,
    element: checkData.element,
    isPhysical: checkData.isPhysical,
    isCritical: powerResult.isCritical,
    skillName: checkData.skillName,
    checkMessageId,
    ailmentType: checkData.ailmentType ?? "none",
    ailmentRate: checkData.ailmentRate ?? 0,
    riders: _sanitizeRiders(checkData.riders)
  });
}

// After an FP flips a fractional-HP skill fail->success: no power to roll — the
// pending attack card IS the effect (p.102-103).
async function _continueFractionalAttack(checkData, actor, checkMessageId) {
  const targets = (checkData.targetTokenUuids ?? [])
    .map(uuid => fromUuidSync(uuid)?.object)
    .filter(Boolean);
  await postAttacksToTargets({
    attacker: actor,
    targets,
    rawPower: 0,
    element: checkData.element,
    isPhysical: checkData.isPhysical,
    isCritical: !!checkData.isCritical,
    skillName: checkData.skillName,
    checkMessageId,
    ailmentType: checkData.ailmentType ?? "none",
    ailmentRate: checkData.ailmentRate ?? 0,
    riders: _sanitizeRiders(checkData.riders)
  });
}

// Cancel pending attacks when a check is retroactively failed via FP
async function _cancelPendingAttacks(checkMessageId) {
  for (const msg of game.messages) {
    const attackData = msg.getFlag("smt-rpg", "attackData");
    if (attackData && attackData.checkMessageId === checkMessageId && !attackData.resolved) {
      const closed = { ...attackData, resolved: true, targets: attackData.targets.map(t => ({ ...t, resolved: true })) };
      // A card the failed check could not close is reported; its rows stay open.
      try { await checkedSetFlag(msg, "smt-rpg", "attackData", closed); }
      catch (error) {
        if (!(error instanceof WriteRefused)) throw error;
        warnActing(getActorFromTokenUuid(attackData.attackerTokenUuid), "SMT.Write.Refused"); continue;
      }
      await msg.update({ content: await _renderPendingCard(closed) }); // not read back: card text; the flag above closes the rows
    }
  }
}

// Damage mitigation is committed before HP, Endure and drains. Old retrospective
// cards are closed instead of rewinding changes made after their hit (p.59).
export async function resolveHalveDamage(message) {
  const data = message?.getFlag("smt-rpg", "damageData");
  if (!data || data.resolved) return;
  try { await checkedSetFlag(message, "smt-rpg", "damageData", { ...data, resolved: true }); }
  catch (error) {
    if (!(error instanceof WriteRefused)) throw error;
    ui.notifications.warn(game.i18n.localize("SMT.Write.Refused")); return;
  }
  ui.notifications.info(game.i18n.localize("SMT.Combat.DamageCommitted"));
}

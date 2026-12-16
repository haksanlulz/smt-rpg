// GM-proxy relay for remote play.
//
// The multi-phase combat pipeline mutates documents the clicking user often cannot
// touch: the attack card's flags belong to the attacker's author, a repelled hit
// updates the attacker from the defender's click, a cast buff creates Active Effects
// on the whole other side, and negotiation moves items between two actors. On a solo
// GM client every one of those succeeds silently; on a player client every one is a
// permission error. This module routes them: a GM runs the handler locally —
// byte-for-byte today's behavior — and a player emits the action to the active GM's
// client, which executes the same handler.
//
// The payload rule, load-bearing: an emitted payload carries ids and enum keys only —
// message ids, token uuids, config keys, a row index. Never a damage number, never a
// power, never an HP value. The GM-side handler re-reads everything numeric from the
// message flags and documents it already trusts, which is the same author-forgeable-
// flags discipline the sanitizers in combat.mjs exist for. The trusted sender must
// also own the actor whose decision is being requested; identifiers alone confer
// no permission to press another character's button.
//
// The pure core (routes, registry, validation) has no Foundry access. Tests:
// test/socket-relay.test.mjs (core), test/socket-authorization.test.mjs (receiver
// and dispatch).

export const SOCKET_NAME = "system.smt-rpg";
const pendingReplies = new Map();

// A reaction window must keep the initiating action suspended until the GM
// answers. Responses carry one boolean; action inputs retain the ids-only rule.
// Routed like runRelayed: only the active GM runs it here; a player or a second GM asks
// the active GM and waits for its answer (false when there is none).
export async function runRelayedAwait(action, data) {
  if (!validRelayPayload(action, data)) return false;
  const route = relayRoute({
    isGM: game.user.isGM,
    hasActiveGM: !!game.users?.activeGM,
    isActiveGM: game.users?.activeGM?.isSelf === true
  });
  if (route === "local") return !!await dispatchRelay(action, data);
  return requestActiveGM(action, data);
}

// Hands a GM-side action from a second GM client to the active GM and waits for its
// answer, so work that must run once (reward payouts) has a single owner.
export async function runOnActiveGM(action, data) {
  if (!validRelayPayload(action, data)) return false;
  return requestActiveGM(action, data);
}

function requestActiveGM(action, data) {
  const requestedGM = game.users.activeGM;
  if (!requestedGM) return false;
  const requestId = foundry.utils.randomID();
  return new Promise(resolve => {
    const timeout = setTimeout(() => { pendingReplies.delete(requestId); resolve(false); }, 300000);
    pendingReplies.set(requestId, { gmId: requestedGM.id,
      resolve: value => { clearTimeout(timeout); resolve(value); } });
    game.socket.emit(SOCKET_NAME, { type: "request", requestId, action, data });
  });
}

// Every relayable action and the exact payload keys it accepts. `types` are checked
// by validRelayPayload; extra keys reject the payload outright.
export const RELAY_ACTIONS = {
  levelEvent: { actorTokenUuid: "string" },
  transferItem: { actorTokenUuid: "string", targetTokenUuid: "string", itemId: "string", quantity: "number", kind: "string" },
  pickupItem: { actorTokenUuid: "string", sceneId: "string", groundId: "string" },
  useRecoverySkill: { actorTokenUuid: "string", itemId: "string", targetTokenUuids: "string[]" },
  useConsumable: { actorTokenUuid: "string", itemId: "string", targetTokenUuids: "string[]", parts: "number", predivisionFate: "number" },
  finalizeAttackCheck: { messageId: "string" },
  advanceAttackSequence: { messageId: "string" },
  declineCounter: { messageId: "string" },
  rerollCheck: { messageId: "string" },
  // direction: "raise" or "lower" (p.298); the GM applies the printed 20 itself.
  boostCheck: { messageId: "string", direction: "string" },
  resolveAttack: { messageId: "string", index: "number", skipDodge: "boolean" },
  halveDamage: { messageId: "string" },
  luckSmiles: { messageId: "string", index: "number" },
  counterAttack: { messageId: "string" },
  negotiationDemand: { messageId: "string", kind: "string" },
  negotiationOutcome: { messageId: "string", outcome: "string" },
  grantRewards: { combatId: "string", notify: "boolean", resumeOnly: "boolean" },
  grantBonus: { combatId: "string" },
  alignmentRoll: { actorUuids: "string[]", keys: "string[]", session: "number", hasSession: "boolean" },
  scenarioExp: { actorUuids: "string[]", session: "number" },
  negotiationStart: { talkerTokenUuid: "string", targetTokenUuid: "string", skillId: "string", relation: "string", sudden: "boolean" },
  negotiationPay: { messageId: "string", met: "boolean" },
  negotiationConfirm: { messageId: "string" },
  negotiationFate: { messageId: "string", action: "string" },
  negotiationSupport: { messageId: "string", supporterTokenUuid: "string", skillId: "string" },
  fleeAttempt: { actorTokenUuid: "string" },
  // A start-of-turn save (p.69); turnKey and ailment: what it was offered for ("" = no combat).
  ailmentSave: { actorTokenUuid: "string", turnKey: "string", ailment: "string" },
  // points, direction and parts: the striker's planning answer (p.59-60); turnKey: the
  // turn it was given in.
  basicStrike: { actorTokenUuid: "string", targetTokenUuids: "string[]", points: "number", direction: "string", parts: "number", turnKey: "string" },
  // A skill's or a Shoot's payment, run in the active GM's action lock and Fate queue.
  // kind: "skill" (itemId: the actor's skill) or "shoot" (itemId ""); points: the
  // planning Fate it pays with; turnKey: the turn it was planned in.
  // holdId: the id of the hold an HP cost places (p.58), which the requester releases.
  payAction: { actorTokenUuid: "string", kind: "string", itemId: "string", points: "number", turnKey: "string", holdId: "string" },
  // A limited skill's use spent on its own (p.96), debited in the active GM's use queue.
  spendUse: { actorTokenUuid: "string", itemId: "string" },
  // Reload (itemId: the equipped gun) and Gear Change (kind: "equip" or "unequip"),
  // paid and written in the active GM's action lock and inventory queue (p.114).
  reloadWeapon: { actorTokenUuid: "string", itemId: "string" },
  gearChange: { actorTokenUuid: "string", itemId: "string", kind: "string" },
  escapeSkill: { actorTokenUuid: "string", itemId: "string" },
  himorogiReaction: { actorTokenUuid: "string", itemId: "string" },
  buffCast: { casterTokenUuid: "string", targetTokenUuids: "string[]", key: "string", itemId: "string" },
  buffClear: { casterTokenUuid: "string", targetTokenUuids: "string[]", key: "string", itemId: "string" },
  provoke: { casterTokenUuid: "string", targetTokenUuids: "string[]", itemId: "string" },
  // action: "basic", "shoot" or one of the target's skill ids (p.64).
  aid: { actorTokenUuid: "string", targetTokenUuid: "string", action: "string" },
  // No `round` key, and that is a decision rather than an omission. p.101's clock
  // starts when the barrier is cast, so carrying the caster's round would be very
  // slightly more correct than re-reading it GM-side — but the payload allowlist is
  // the constraint this whole module exists to hold, and widening it permanently to
  // close a window measured in milliseconds is the wrong trade. The GM re-reads
  // game.combat.round like it re-reads every other number.
  barrierRaise: { casterTokenUuid: "string", targetTokenUuids: "string[]", kind: "string", itemId: "string" },
  // A player's Fate debit, run in the active GM's single per-payer queue.
  // turnKey, forUuid and ailment: what the debit must still match ("" = not checked).
  fateSpend: { actorTokenUuid: "string", points: "number", turnKey: "string", forUuid: "string", ailment: "string" }
};

// Words that must never appear as payload keys: if one does, someone is trying to
// carry a computed number across the wire instead of letting the GM re-read it.
export const FORBIDDEN_PAYLOAD_KEYS =
  ["rawPower", "power", "damage", "hp", "mp", "total", "amount", "rate", "tn"];

// Where a call runs. The active GM runs locally (identical to the solo behavior); a
// player, or a second GM, relays to the active GM, whose client holds the locks every
// action relies on; with no GM connected the action is refused rather than half-run.
export function relayRoute({ isGM, hasActiveGM, isActiveGM = isGM }) {
  if (isGM && (isActiveGM || !hasActiveGM)) return "local";
  if (hasActiveGM) return "emit";
  return "blocked";
}

export function validRelayPayload(action, data) {
  if (typeof action !== "string" || !Object.hasOwn(RELAY_ACTIONS, action)) return false;
  const spec = RELAY_ACTIONS[action];
  if (!spec || typeof data !== "object" || data === null) return false;
  const keys = Object.keys(data);
  if (keys.length !== Object.keys(spec).length) return false;
  for (const [key, type] of Object.entries(spec)) {
    const v = data[key];
    if (type === "string" && typeof v !== "string") return false;
    if (type === "number" && (!Number.isInteger(v) || v < 0)) return false;
    if (type === "boolean" && typeof v !== "boolean") return false;
    if (type === "string[]" && (!Array.isArray(v) || v.some(s => typeof s !== "string"))) return false;
  }
  return true;
}

// ---------------------------------------------------------------- Foundry side

function relayDocument(uuid) {
  try { return globalThis.fromUuidSync?.(uuid) ?? null; } catch { return null; }
}

function relayActor(uuid) {
  if (!uuid) return null;
  const worldActor = game.actors.get(uuid);
  if (worldActor) return worldActor;
  const document = relayDocument(uuid);
  return document?.actor ?? (document?.documentName === "Actor" ? document : null);
}

// The skill a cast relay must name, and what it must be, per action.
const CAST_SKILL_CHECKS = {
  buffCast: (item, data) => item.system?.buffEffect === data.key && !CONFIG.SMT.buffDispels[data.key]
    && !!CONFIG.SMT.buffs[data.key],
  buffClear: (item, data) => item.system?.buffEffect === data.key && !!CONFIG.SMT.buffDispels[data.key],
  provoke: item => item.system?.buffEffect === "provoke" || String(item.name ?? "").trim().toLowerCase() === "provoke",
  barrierRaise: (item, data) => item.system?.barrier === data.kind && !!CONFIG.SMT.barriers[data.kind]
};

// Closed by default. A target may be unowned: ownership is required for the
// caster/talker/supporter or the defender making the persisted card's decision.
export function authorizedRelay(action, data, senderId) {
  if (!validRelayPayload(action, data)) return false;
  const sender = game.users.get(senderId);
  if (!sender) return false;
  if (sender.isGM) return true;
  if (["negotiationDemand", "negotiationOutcome", "grantRewards", "grantBonus", "alignmentRoll", "scenarioExp"].includes(action)) return false;
  const message = "messageId" in data ? game.messages.get(data.messageId) : null;
  if ("messageId" in data && !message) return false;
  const owns = uuid => relayActor(uuid)?.testUserPermission?.(sender, "OWNER") === true;
  const actorKeys = ["actorTokenUuid", "casterTokenUuid", "talkerTokenUuid", "supporterTokenUuid"].filter(key => key in data);
  if (actorKeys.length && !actorKeys.every(key => owns(data[key]))) return false;
  if (action in CAST_SKILL_CHECKS) {
    // Owning the caster is not enough: the effect must be one of the caster's own skills.
    const item = relayActor(data.casterTokenUuid)?.items?.get?.(data.itemId);
    return item?.type === "skill" && CAST_SKILL_CHECKS[action](item, data);
  }
  if (actorKeys.length) return true;
  switch (action) {
    case "finalizeAttackCheck": case "advanceAttackSequence": case "rerollCheck": case "boostCheck":
      return owns(message?.getFlag("smt-rpg", "checkData")?.actorTokenUuid);
    case "resolveAttack": case "luckSmiles":
      return owns(message?.getFlag("smt-rpg", "attackData")?.targets?.[data.index]?.targetTokenUuid);
    case "halveDamage":
      return owns(message?.getFlag("smt-rpg", "damageData")?.targetTokenUuid);
    case "counterAttack": case "declineCounter":
      return owns(message?.getFlag("smt-rpg", "counterData")?.defenderTokenUuid);
    case "negotiationPay":
      return owns(message?.getFlag("smt-rpg", "negotiationData")?.talkerTokenUuid);
    case "negotiationConfirm": case "negotiationFate": {
      const negotiation = message?.getFlag("smt-rpg", "negotiationData");
      return owns(negotiation?.supportPending?.supporterTokenUuid ?? negotiation?.talkerTokenUuid);
    }
    default: return false;
  }
}

// A relayed action whose write was refused (write-check.mjs) is reported on this client
// and, when another user asked for it, on theirs. Other failures stay in the console.
// Notices a GM's client has sent this one. A GM sends its notice before its answer, so a
// request that saw the count move was already explained and needs no warning of its own.
let noticesReceived = 0;
export const noticeCount = () => noticesReceived;

export function reportRelayFailure(error, sender) {
  if (error?.message !== "SMT.Write.Refused") return;
  globalThis.ui?.notifications?.warn(game.i18n.localize("SMT.Write.Refused"));
  if (sender && !sender.isSelf && sender.id !== game.user?.id) {
    game.socket?.emit(SOCKET_NAME, { type: "notify", key: "SMT.Write.Refused" }, { recipients: [sender.id] });
  }
}

export function registerRelay() {
  // Foundry v14 server handleCustomSocket supplies this second callback argument
  // from its authenticated socket user (dist/server/sockets.mjs), not the packet.
  game.socket.on(SOCKET_NAME, async (packet, senderId) => {
    if (!packet || typeof packet !== "object" || Array.isArray(packet)) return;
    const { action, data, type, requestId, result } = packet;
    const sender = game.users.get(senderId);
    if (!sender) return;
    // A GM's client telling this player why their relayed action stopped (notify.mjs).
    if (type === "notify") {
      if (sender.isGM && typeof packet.key === "string" && /^SMT\.[\w.]+$/.test(packet.key)) {
        noticesReceived++;
        const { notifyData } = await import("./notify.mjs");
        const values = notifyData(packet.data);
        if (values) globalThis.ui?.notifications?.warn(packet.data ? game.i18n.format(packet.key, values) : game.i18n.localize(packet.key));
      }
      return;
    }
    if (type === "response") {
      const pending = pendingReplies.get(requestId);
      if (!pending || !sender.isGM || sender.id !== pending.gmId || typeof result !== "boolean") return;
      pending.resolve(result); pendingReplies.delete(requestId); return;
    }
    // Exactly one client executes: the active GM's.
    if (!game.users.activeGM?.isSelf) return;
    const allowed = authorizedRelay(action, data, senderId);
    if (!allowed) console.warn("smt-rpg | relay refused an unauthorized or malformed request", { action, senderId });
    // A failed action answers false, so the requester is told instead of timing out.
    let value = false;
    if (allowed) {
      try { value = await dispatchRelay(action, data); }
      catch (error) {
        console.error("smt-rpg | relayed action failed", { action, error }); value = false;
        reportRelayFailure(error, sender);
      }
    }
    if (type === "request" && typeof requestId === "string") {
      game.socket.emit(SOCKET_NAME, { type: "response", requestId, result: !!value }, { recipients: [sender.id] });
    }
  });
}

// The one client that runs actor-update automation. With a GM connected it is the
// active GM, the same client the relay receiver elects, so two connected GMs never
// both drain, save or clear; with none, the lowest-id active owner.
export function isResponsibleClient(actor) {
  const gm = game.users.activeGM;
  if (gm) return gm.isSelf === true;
  const owner = game.users
    .filter(u => u.active && actor.testUserPermission(u, "OWNER"))
    .sort((a, b) => a.id.localeCompare(b.id))[0];
  return owner?.id === game.user.id;
}

// Route a UI action. GM → run now; player → hand it to the GM; nobody → refuse loudly.
// As runRelayed, but it answers false when nothing was done (refused, unauthorized,
// failed), whether the active GM ran it here or answered a request.
export async function runRelayedSettled(action, data) {
  const route = relayRoute({ isGM: game.user.isGM, hasActiveGM: !!game.users.activeGM,
    isActiveGM: game.users.activeGM?.isSelf === true });
  if (route === "blocked") return runRelayed(action, data);
  if (!validRelayPayload(action, data)) throw new Error(`smt-rpg relay: malformed payload for ${action}`);
  return route === "local" ? runLocal(action, data, false) : requestActiveGM(action, data);
}

// A refused write warns here and answers `refused`; any other error propagates.
async function runLocal(action, data, refused) {
  try { return await dispatchRelay(action, data); }
  catch (error) {
    if (error?.message !== "SMT.Write.Refused") throw error;
    console.error("smt-rpg | action refused", { action, error });
    reportRelayFailure(error, game.user);
    return refused;
  }
}

export async function runRelayed(action, data) {
  if (!validRelayPayload(action, data)) {
    throw new Error(`smt-rpg relay: malformed payload for ${action}`);
  }
  const route = relayRoute({
    isGM: game.user.isGM,
    hasActiveGM: !!game.users.activeGM,
    isActiveGM: game.users.activeGM?.isSelf === true
  });
  if (route === "local") return runLocal(action, data, null);
  if (route === "blocked") {
    ui.notifications.warn(game.i18n.localize("SMT.Warnings.NoActiveGM"));
    return null;
  }
  game.socket.emit(SOCKET_NAME, { action, data });
  return null;
}

// The handlers. Ids in, documents re-read, existing helpers run — nothing here
// computes a number the flags do not already carry.
async function dispatchRelay(action, data) {
  const combat = () => import("./combat.mjs");
  const message = "messageId" in data ? game.messages.get(data.messageId) : null;
  if ("messageId" in data && !message) return;

  switch (action) {
    case "transferItem": {
      const { getActorFromTokenUuid } = await combat();
      const { executeItemTransfer } = await import("./inventory-transfer.mjs");
      return executeItemTransfer({ giver: getActorFromTokenUuid(data.actorTokenUuid),
        receiver: getActorFromTokenUuid(data.targetTokenUuid), itemId: data.itemId,
        quantity: data.quantity, kind: data.kind });
    }
    case "levelEvent": {
      const { resolveLevelEvent } = await import("./level-events.mjs");
      return resolveLevelEvent(relayActor(data.actorTokenUuid));
    }
    case "pickupItem": {
      const { getActorFromTokenUuid } = await combat();
      const { executePickup } = await import("./inventory-transfer.mjs");
      return executePickup({ actor: getActorFromTokenUuid(data.actorTokenUuid),
        scene: game.scenes.get(data.sceneId), groundId: data.groundId });
    }
    case "useRecoverySkill": {
      const { getActorFromTokenUuid, getAutoTargets } = await combat();
      const actor = getActorFromTokenUuid(data.actorTokenUuid), item = actor?.items.get(data.itemId);
      if (!item || (!item.isHealSkill && item.name.trim().toLowerCase() !== "makatora")) return;
      let targets;
      if (/^\d+$/.test(item.system.targets)) {
        const ids = [...new Set(data.targetTokenUuids)];
        if (ids.length > Number(item.system.targets)) return;
        targets = ids.map(uuid => {
          const doc = relayDocument(uuid);
          return doc?.object ?? (doc?.actor ? { actor: doc.actor, document: doc } :
            game.actors.get(uuid) ? { actor: game.actors.get(uuid) } : null);
        }).filter(Boolean);
      } else targets = getAutoTargets(actor, item.system.targets);
      if (!targets.length) return;
      return item.use({ targetTokens: targets });
    }
    case "himorogiReaction": {
      const { offerHimorogiBless } = await import("./reason.mjs");
      const { getActorFromTokenUuid } = await combat();
      const actor = getActorFromTokenUuid(data.actorTokenUuid), item = actor?.items.get(data.itemId);
      return item ? offerHimorogiBless(item.name, { actor, item }) : false;
    }
    case "rerollCheck":
    case "boostCheck": {
      const handlers = await combat();
      return action === "rerollCheck" ? handlers.resolveCheckReroll(message) : handlers.resolveCheckBoost(message, data.direction);
    }
    case "negotiationStart": {
      const { startNegotiation } = await import("./negotiation.mjs");
      const { getActorFromTokenUuid } = await combat();
      const talker = getActorFromTokenUuid(data.talkerTokenUuid), target = getActorFromTokenUuid(data.targetTokenUuid);
      return startNegotiation({ talker, target, skill: talker?.items.get(data.skillId), relation: data.relation, configured: true });
    }
    case "negotiationPay": {
      const { payNegotiationDemand } = await import("./negotiation.mjs");
      return payNegotiationDemand(message, data.met);
    }
    case "negotiationConfirm": {
      const { confirmNegotiation } = await import("./negotiation.mjs");
      return confirmNegotiation(message);
    }
    case "negotiationFate": {
      const { adjustNegotiationFate } = await import("./negotiation.mjs");
      return adjustNegotiationFate(message, data.action);
    }
    case "negotiationSupport": {
      const { useTalkSupport } = await import("./negotiation.mjs");
      const { getActorFromTokenUuid } = await combat();
      const actor = getActorFromTokenUuid(data.supporterTokenUuid), item = actor?.items.get(data.skillId);
      if (item?.system.skillType === CONFIG.SMT.talk.supportType) return useTalkSupport(item, message);
      return null;
    }
    case "escapeSkill": {
      const { escapeSkillEscape } = await import("./flee.mjs");
      const { getActorFromTokenUuid } = await combat();
      const actor = getActorFromTokenUuid(data.actorTokenUuid);
      return escapeSkillEscape(actor, actor?.items.get(data.itemId));
    }
    case "fleeAttempt": {
      const { attemptFlee } = await import("./flee.mjs");
      const { getActorFromTokenUuid } = await combat();
      return attemptFlee(getActorFromTokenUuid(data.actorTokenUuid));
    }
    case "ailmentSave": {
      const { attemptAilmentSave } = await import("./effects.mjs");
      const { getActorFromTokenUuid } = await combat();
      const actor = getActorFromTokenUuid(data.actorTokenUuid);
      if (!actor) return null;
      return attemptAilmentSave(actor, { turnKey: data.turnKey || undefined, ailment: data.ailment });
    }
    case "basicStrike": {
      const { getActorFromTokenUuid, performBasicStrike } = await combat();
      const actor = getActorFromTokenUuid(data.actorTokenUuid);
      if (!actor) return null;
      const targets = data.targetTokenUuids.map(uuid => {
        const target = getActorFromTokenUuid(uuid);
        const document = relayDocument(uuid);
        return document?.object ?? target?.getActiveTokens?.()[0] ?? (target ? { actor: target, document: { uuid } } : null);
      }).filter(Boolean);
      if (!targets.length) return null;
      return performBasicStrike(actor, { targets, turnKey: data.turnKey,
        plan: { points: data.points, direction: data.direction, parts: data.parts } });
    }
    case "payAction": {
      const { getActorFromTokenUuid } = await combat();
      const actor = getActorFromTokenUuid(data.actorTokenUuid);
      if (typeof actor?.spendAction !== "function") return false;
      const fateCost = data.points * CONFIG.SMT.fate.cost;
      if (data.kind === "shoot" && !data.itemId) {
        return actor.spendAction({ label: game.i18n.localize("SMT.Shoot"), fateCost, turnKey: data.turnKey });
      }
      const skill = data.kind === "skill" ? actor.items?.get?.(data.itemId) : null;
      if (skill?.type !== "skill") return false;
      return actor.spendAction({ grants: skill.system.grantsActions ?? 0, label: skill.name, skill, fateCost, turnKey: data.turnKey, holdId: data.holdId || null });
    }
    case "spendUse": {
      const { getActorFromTokenUuid } = await combat();
      const actor = getActorFromTokenUuid(data.actorTokenUuid);
      const skill = actor?.items?.get?.(data.itemId);
      if (skill?.type !== "skill" || typeof actor.spendSkillUse !== "function") return false;
      return actor.spendSkillUse(skill);
    }
    case "reloadWeapon":
    case "gearChange": {
      const { getActorFromTokenUuid } = await combat();
      const actor = getActorFromTokenUuid(data.actorTokenUuid);
      if (!actor?.items?.get?.(data.itemId)) return false;
      const { executeReload, executeGearChange } = await import("./gear.mjs");
      if (action === "reloadWeapon") return executeReload(actor, data.itemId);
      if (!["equip", "unequip"].includes(data.kind)) return false;
      return executeGearChange(actor, data.itemId, data.kind === "equip");
    }
    case "useConsumable": {
      const { getActorFromTokenUuid } = await combat();
      const actor = getActorFromTokenUuid(data.actorTokenUuid);
      const item = actor?.items.get(data.itemId);
      if (item?.type !== "consumable") return null;
      const targets = data.targetTokenUuids.map(uuid => {
        const target = getActorFromTokenUuid(uuid);
        const document = relayDocument(uuid);
        return document?.object ?? target?.getActiveTokens?.()[0] ?? (target ? { actor: target, document: { uuid } } : null);
      }).filter(Boolean);
      return item.useConsumable({ targets, relayed: true, parts: data.parts, predivisionFate: data.predivisionFate });
    }
    case "finalizeAttackCheck":
    case "advanceAttackSequence":
    case "declineCounter": {
      const sequence = await import("./combat-sequence.mjs");
      return sequence[action](message);
    }
    case "resolveAttack": {
      const { resolveAttack } = await combat();
      return resolveAttack(message, data.index, data.skipDodge);
    }
    case "halveDamage": {
      const { resolveHalveDamage } = await combat();
      const damageData = message.getFlag("smt-rpg", "damageData");
      if (damageData) return resolveHalveDamage(message, damageData);
      return null;
    }
    case "luckSmiles": {
      const { resolveLuckSmiles } = await combat();
      return resolveLuckSmiles(message, data.index);
    }
    case "counterAttack": {
      const { resolveCounterAttack } = await combat();
      const counterData = message.getFlag("smt-rpg", "counterData");
      if (counterData) return resolveCounterAttack(message, counterData);
      return null;
    }
    case "negotiationDemand": {
      const { resolveDemand } = await import("./negotiation.mjs");
      return resolveDemand(message, data.kind);
    }
    case "negotiationOutcome": {
      const { resolveNegotiationOutcome } = await import("./negotiation.mjs");
      return resolveNegotiationOutcome(message, data.outcome);
    }
    case "fateSpend": {
      const actor = relayActor(data.actorTokenUuid);
      if (!actor || data.points < 1) return false;
      const { spendFate } = await import("./fate.mjs");
      return spendFate(actor, data.points, { validity: { turnKey: data.turnKey, actorUuid: data.forUuid, ailment: data.ailment } });
    }
    case "scenarioExp": {
      const { grantScenarioExp } = await import("./rewards.mjs");
      const { activePartyLevel } = await import("./party.mjs");
      const actors = data.actorUuids.map(uuid => relayActor(uuid)).filter(Boolean);
      return (await grantScenarioExp(actors, { partyLevel: activePartyLevel(), session: data.session })) > 0;
    }
    case "alignmentRoll": {
      const { rollAlignments } = await import("./alignment.mjs");
      const picks = data.actorUuids.map((uuid, i) => ({ actor: relayActor(uuid), key: data.keys[i] })).filter(p => p.actor);
      // Done means evaluated, or already evaluated this session; a failure throws.
      await rollAlignments(picks, data.hasSession ? { session: data.session } : {});
      return true;
    }
    case "grantRewards": {
      const combat = game.combats.get(data.combatId);
      if (!combat) return false;
      const { grantCombatRewards } = await import("./rewards.mjs");
      return grantCombatRewards(combat, { notifyEmpty: data.notify, resumeOnly: data.resumeOnly });
    }
    case "grantBonus": {
      const combat = game.combats.get(data.combatId);
      if (!combat) return false;
      const { grantCombatBonus } = await import("./bonus-drop.mjs");
      return grantCombatBonus(combat);
    }
    case "buffCast": {
      const { applyBuff, postBuffCard } = await import("./effects.mjs");
      const { getActorFromTokenUuid } = await combat();
      const caster = getActorFromTokenUuid(data.casterTokenUuid);
      const shared = {};
      for (const uuid of data.targetTokenUuids) {
        const target = getActorFromTokenUuid(uuid);
        if (!target) continue;
        const summary = await applyBuff(target, data.key, { source: caster, shared });
        await postBuffCard(caster, summary);
      }
      return null;
    }
    case "buffClear": {
      const { clearBuffGroup, postEffectNotice } = await import("./effects.mjs");
      const { getActorFromTokenUuid } = await combat();
      const caster = getActorFromTokenUuid(data.casterTokenUuid);
      const group = CONFIG.SMT.buffDispels[data.key];
      if (!group) return null;
      let cleared = 0;
      for (const uuid of data.targetTokenUuids) {
        const target = getActorFromTokenUuid(uuid);
        if (target) cleared += await clearBuffGroup(target, group);
      }
      const label = game.i18n.localize(CONFIG.SMT.buffEffectChoices[data.key]);
      await postEffectNotice(caster,
        game.i18n.format("SMT.EffectMsg.Dispelled", { skill: label, count: cleared }));
      return null;
    }
    case "barrierRaise": {
      const { applyBarrier, postEffectNotice } = await import("./effects.mjs");
      const { getActorFromTokenUuid } = await combat();
      if (!CONFIG.SMT.barriers[data.kind]) return null;
      const caster = getActorFromTokenUuid(data.casterTokenUuid);
      // Outside a started combat there is no round for p.101's clock to count from,
      // and the barrier then stands until combat end. See the payload note above for
      // why this is re-read here rather than carried.
      const round = game.combat?.started ? game.combat.round : null;
      const names = [];
      for (const uuid of data.targetTokenUuids) {
        const ally = getActorFromTokenUuid(uuid);
        if (!ally) continue;
        if (await applyBarrier(ally, data.kind, { round })) names.push(ally.name);
      }
      if (names.length) {
        await postEffectNotice(caster, game.i18n.format("SMT.Barrier.Raised", {
          barrier: game.i18n.localize(CONFIG.SMT.barriers[data.kind].label),
          names: names.join(", ")
        }));
      }
      return null;
    }
    case "aid": {
      const { applyAid, aidActionName } = await import("./effects.mjs");
      const { getActorFromTokenUuid } = await combat();
      const aider = getActorFromTokenUuid(data.actorTokenUuid), target = getActorFromTokenUuid(data.targetTokenUuid);
      const name = aidActionName(target, data.action);
      if (!aider || !target || aider === target || !name) return null;
      return applyAid(aider, target, name);
    }
    case "provoke": {
      const { applyProvoke } = await import("./effects.mjs");
      const { getActorFromTokenUuid } = await combat();
      const caster = getActorFromTokenUuid(data.casterTokenUuid);
      const lines = [], shared = {};
      for (const uuid of data.targetTokenUuids) {
        const foe = getActorFromTokenUuid(uuid);
        if (!foe) continue;
        const res = await applyProvoke(foe, { source: caster, shared });
        if (res?.capped) lines.push(`${foundry.utils.escapeHTML(foe.name)}: ${game.i18n.localize("SMT.Buff.Capped")}`);
        else if (res) lines.push(game.i18n.format("SMT.EffectMsg.Provoked", {
          name: foundry.utils.escapeHTML(foe.name), amount: res.amount
        }));
      }
      if (lines.length) {
        await ChatMessage.create({
          speaker: ChatMessage.getSpeaker({ actor: caster }),
          content: `<div class="smt-roll effect-notice"><p>${lines.join("<br>")}</p></div>`
        });
      }
      return null;
    }
  }
  return null;
}

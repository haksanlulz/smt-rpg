// A check remains editable with Fate until the player commits it (p.59). Each
// multi-action part then waits for its attacks and counter offers before advancing
// (p.60). All continuation data lives on chat documents, so a reload loses nothing.
import { attackInFlight } from "./attack-state.mjs";
import { applyStunHitCap, buildCheckData, combatLocks, getActorFromTokenUuid, getAutoTargets, getTokenUuid, postAttacksToTargets } from "./combat.mjs";
import { fumbleVictims, fumbleVictimPool } from "./fumble.mjs";
import { godsCurseAilment } from "./named-skills.mjs";
import { multiActionPlan, multiActionTn } from "./checks.mjs";
import { fatePayer, fateShiftedTn, settleFateRoll, spendFate } from "./fate.mjs";

const locks = combatLocks;
const tokenFor = uuid => fromUuidSync(uuid)?.object ?? (() => {
  const actor = getActorFromTokenUuid(uuid);
  return actor ? { actor, document: { uuid } } : null;
})();

export async function prepareAttackPlan(actor, tn, { label, autoSuccess = false, noMultiAction = false } = {}) {
  if (autoSuccess) return { tn, parts: 1 };
  // A minion's pre-roll Fate comes from its boss (p.123).
  const payer = fatePayer(actor);
  const available = payer ? Math.floor((payer.system.fatePoints?.value ?? 0) / CONFIG.SMT.fate.cost) : 0;
  const natural = multiActionPlan(tn);
  if ((!available && (!natural.eligible || noMultiAction)) || !foundry.applications.api?.DialogV2) return { tn, parts: 1 };
  const esc = foundry.utils.escapeHTML ?? (s => s);
  const selected = await foundry.applications.api.DialogV2.prompt({
    window: { title: game.i18n.localize("SMT.MultiAction.Title") },
    content: `<p>${esc(game.i18n.format("SMT.Combat.PlanAttack", { name: label, tn }))}</p>`
      + `<label>${esc(game.i18n.localize("SMT.Combat.FateCount"))}<input type="number" name="points" min="0" max="${available}" value="0" step="1"></label>`
      + `<label>${esc(game.i18n.localize("SMT.FateTn.Direction"))}<select name="direction"><option value="raise">${esc(game.i18n.localize("SMT.FateTn.Raise"))}</option><option value="lower">${esc(game.i18n.localize("SMT.FateTn.Lower"))}</option></select></label>`
      + (payer && payer !== actor ? `<p>${esc(game.i18n.format("SMT.FateMinion.BossPays", { boss: payer.name, points: payer.system.fatePoints?.value ?? 0 }))}</p>` : "")
      + `<label>${esc(game.i18n.localize("SMT.Combat.Parts"))}<select name="parts"><option value="1">1</option>${noMultiAction ? "" : '<option value="2">2</option><option value="3">3</option>'}</select></label>`,
    ok: { label: game.i18n.localize("SMT.MultiAction.Confirm"), callback: (event,button) => ({ points: Number(button.form.elements.points.value),
      direction: button.form.elements.direction?.value ?? "raise", parts: Number(button.form.elements.parts.value) }) }
  }).catch(() => null);
  if (!selected) return null;
  // The dialog waited on the GM or a player; another roll may have spent Fate meanwhile.
  const live = Math.floor((payer?.system.fatePoints?.value ?? 0) / CONFIG.SMT.fate.cost);
  const points = Math.min(Math.max(0, Math.floor(Number(selected?.points) || 0)), available, live);
  // Each point raises or lowers the TN by 20 before division (p.59, p.60, p.298).
  const direction = selected?.direction ?? "raise";
  if (fateShiftedTn(0, direction) === null) return null;
  const boosted = applyStunHitCap(actor, tn + points * fateShiftedTn(0, direction));
  const plan = multiActionPlan(boosted);
  const asked = noMultiAction ? 1 : Math.max(1, Math.floor(Number(selected?.parts) || 1));
  const parts = Math.min(asked, noMultiAction ? 1 : plan.actions);
  if (parts < asked) ui.notifications.warn(game.i18n.format("SMT.MultiAction.Reduced", { asked, parts, tn: boosted }));
  if (points && !await spendFate(payer, points)) return null;
  return { tn: multiActionTn(boosted, parts), parts };
}

export async function startAttackSequence({ actor, targets = [], label, tn, parts = 1, part = 0,
  skillId = null, consumableId = null, weaponId = null, ammoCost = 1, shots = 1, shot = 0, parentCheckId = null,
  hasPowerRoll = true, basePower = 0, skillPower = 0, element = "phys", isPhysical = true,
  ailmentType = "none", ailmentRate = 0, hasMight = false, riders = null,
  targetsString = "1", randomAilment = false, selfKO = false, damageMultiplier = 1,
  noCounter = false, drainsStrike = false, autoSuccess = false, itemMode = false, extraDice = null } = {}) {
  if (!actor || !targets.length) { ui.notifications.warn(game.i18n.localize("SMT.Warnings.NoTargets")); return null; }
  if (weaponId) {
    const weapon = actor.items.get?.(weaponId) ?? actor.items.find(i => i.id === weaponId);
    if (!weapon || weapon.system.ammo.value < ammoCost) { ui.notifications.warn(game.i18n.localize("SMT.Warnings.NoAmmo")); return null; }
    await weapon.update({ "system.ammo.value": weapon.system.ammo.value - ammoCost });
  }
  const suffix = parts > 1 || shots > 1 ? ` — ${part + 1}/${parts}, ${shot + 1}/${shots}` : "";
  const check = autoSuccess
    ? { result: 1, isSuccess: true, isCritical: false, isFumble: false,
        messageId: (await ChatMessage.create({ speaker: ChatMessage.getSpeaker({ actor }), content:
          await foundry.applications.handlebars.renderTemplate("systems/smt-rpg/templates/chat/auto-success.hbs", { name: label }) })).id }
    : await actor.rollPercentile(tn, label + suffix, { hasMight, deferEffects: true });
  const message = game.messages.get(check.messageId);
  const data = buildCheckData({ actor, checkResult: check, tn, hasPowerRoll, basePower, skillPower,
    element, isPhysical, skillName: label, targetTokenUuids: targets.map(t => t.document.uuid),
    targetsString, ailmentType, ailmentRate, hasMight, riders });
  await message.setFlag("smt-rpg", "checkData", {
    ...data, deferred: true, isFumble: check.isFumble, randomAilment, selfKO,
    damageMultiplier, noCounter, drainsStrike, autoSuccess, itemMode, extraDice,
    sequence: { skillId, consumableId, weaponId, ammoCost, shots, shot, parts, part, parentCheckId, done: false }
  });
  if (autoSuccess) await finalizeAttackCheck(message);
  return message;
}

export async function finalizeAttackCheck(message) {
  const data = message?.getFlag("smt-rpg", "checkData");
  // `finalizing` is the record of a finalize that began and has not finished. A check
  // carrying it is closed to rerolls and boosts but can be committed again, and the
  // retry resumes from what the record says already happened.
  if (!data?.deferred || data.cancelled || (data.resolved && !data.finalizing) || locks.has(message.id)) return;
  locks.add(message.id);
  try {
    const actor = getActorFromTokenUuid(data.actorTokenUuid);
    if (!actor) return;
    let stage = data.finalizing && typeof data.finalizing === "object" ? data.finalizing : {};
    const save = async patch => {
      stage = { ...stage, ...patch };
      await message.setFlag("smt-rpg", "checkData", { ...data, resolved: true, finalizing: stage });
    };
    const complete = () => message.setFlag("smt-rpg", "checkData", { ...data, resolved: true, finalizing: false });
    // Lock before rolling power: neither a stale click nor a relayed reroll may
    // revisit this check once the next stage has begun.
    if (!data.finalizing) await save({});
    const fumbled = data.isFumble || data.rollResult === CONFIG.SMT.check.fumble;
    if (fumbled && !actor.system.curseAilment) await actor.update({ "system.curseAilment": true });
    // Focus (p.105) is spent by the next eligible attack whether it hits, misses or
    // fumbles; only a landed, unfumbled one doubles its power. The multiplier is
    // recorded before Focus is cleared, so a retry neither loses nor keeps it.
    const fixedEquipment = data.itemMode || data.sequence.weaponId;
    if (stage.focusMultiplier === undefined) {
      const focus = fixedEquipment ? { multiplier: 1 } : actor.focusFor?.(data.isPhysical) ?? { multiplier: 1 };
      await save({ focusMultiplier: focus.multiplier ?? 1, focusToClear: !!(data.hasPowerRoll && focus.consumed) });
    }
    if (stage.focusToClear) { await actor.clearFocus(); await save({ focusToClear: false }); }
    if (!data.isSuccess && !fumbled) {
      if (data.selfKO) await actor.update({ "system.hp.value": 0, "system.deathAilment": true });
      await complete();
      return;
    }
    if (stage.ailmentType === undefined) {
      let ailmentType = data.ailmentType ?? null;
      if (data.randomAilment) {
        let roll = await new Roll("1d10").evaluate();
        ({ roll } = await settleFateRoll(actor, roll, { formula: "1d10", label: data.skillName }));
        ailmentType = godsCurseAilment(roll.total);
      }
      await save({ ailmentType });
    }
    const ailmentType = stage.ailmentType ?? undefined;
    if (!stage.power) {
      const power = data.hasPowerRoll ? await actor.rollPower(
        data.basePower, data.skillPower, `${data.skillName} — ${game.i18n.localize("SMT.Power")}`,
        fumbled ? false : data.isCritical,
        data.extraDice ?? (fixedEquipment ? "" : data.isPhysical ? actor.system.physicalPowerBonusDice : actor.system.magicalPowerBonusDice),
        fixedEquipment ? 1 : actor.system.boostFor?.(data.element) ?? 1, fumbled ? 1 : stage.focusMultiplier
      ) : { total: 0, isCritical: !fumbled && data.isCritical };
      await save({ power: { total: power.total, isCritical: !!power.isCritical } });
    }
    const power = stage.power;
    if (!stage.groups) {
      let groups = [{ uuids: [...data.targetTokenUuids], noDodge: false }];
      if (fumbled) {
        const uuidOf = token => token?.document?.uuid ?? token?.uuid ?? null;
        const allies = getAutoTargets(actor, "All Allies").filter(t => t.actor?.id !== actor.id);
        const targetsAll = /all|everyone/i.test(data.targetsString);
        const pool = fumbleVictimPool(allies.length);
        const pick = !targetsAll && pool > 1 ? (await new Roll(`1d${pool}`).evaluate()).total - 1 : 0;
        const victims = fumbleVictims({ targetsAll, allyCount: allies.length, pick });
        groups = [
          { uuids: victims.filter(v => v.target === "ally").map(v => uuidOf(allies[v.index])).filter(Boolean), noDodge: false },
          { uuids: victims.some(v => v.target === "self") ? [getTokenUuid(actor) ?? actor.id] : [], noDodge: true }
        ];
      }
      await save({ groups, posted: [] });
    }
    for (const [index, group] of stage.groups.entries()) {
      if (stage.posted?.includes(index)) continue;
      const tokens = group.uuids.map(tokenFor).filter(Boolean);
      if (tokens.length) await postAttacksToTargets({
        attacker: actor, targets: tokens, rawPower: power.total, element: data.element,
        isPhysical: data.isPhysical, isCritical: power.isCritical, skillName: data.skillName,
        checkMessageId: message.id, ailmentType, ailmentRate: data.ailmentRate,
        riders: data.riders, noDodge: group.noDodge, noCounter: fumbled || data.noCounter,
        damageMultiplier: data.damageMultiplier, drainsStrike: data.drainsStrike
      });
      await save({ posted: [...(stage.posted ?? []), index] });
    }
    if (data.selfKO) await actor.update({ "system.hp.value": 0, "system.deathAilment": true });
    await complete();
  } finally { locks.delete(message.id); }
}

// Counter offers and their resulting check are descendants of the original part.
// A declined offer closes immediately; an accepted one waits for its own attacks.
export function sequenceHasPending(checkId, seen = new Set()) {
  if (seen.has(checkId)) return false;
  seen.add(checkId);
  for (const message of game.messages) {
    const attack = message.getFlag("smt-rpg", "attackData");
    if (attack?.checkMessageId === checkId && !attack.resolved) return true;
    const counter = message.getFlag("smt-rpg", "counterData");
    if (counter?.parentCheckId === checkId && !counter.resolved) return true;
    const check = message.getFlag("smt-rpg", "checkData");
    if (check?.sequence?.parentCheckId === checkId
        && (!check.resolved || check.finalizing || sequenceHasPending(message.id, seen))) return true;
  }
  return false;
}

export async function advanceAttackSequence(message) {
  const data = message?.getFlag("smt-rpg", "checkData");
  const seq = data?.sequence;
  if (!data?.resolved || data.finalizing || !seq || seq.done || locks.has(message.id)) return;
  if (sequenceHasPending(message.id)) { ui.notifications.info(game.i18n.localize("SMT.Combat.ResolvePending")); return; }
  locks.add(message.id);
  try {
    const actor = getActorFromTokenUuid(data.actorTokenUuid);
    await message.setFlag("smt-rpg", "checkData", { ...data, sequence: { ...seq, done: true } });
    if (!actor || !actor.canAct({ reaction: !!data.noCounter })) return;
    const shot = seq.shot + 1 < seq.shots ? seq.shot + 1 : 0;
    const part = shot ? seq.part : seq.part + 1;
    if (part >= seq.parts) return;
    const skill = actor.items.get?.(seq.skillId) ?? actor.items.find(i => i.id === seq.skillId);
    if (!shot && skill && !(await skill._payCostAgain(actor))) return;
    if (!shot && seq.consumableId) {
      const item = actor.items.get?.(seq.consumableId) ?? actor.items.find(i => i.id === seq.consumableId);
      if (!item || item.system.quantity <= 0) return;
      if (!item.system.reusable) await item.update({ "system.quantity": item.system.quantity - 1 });
    }
    return startAttackSequence({
      actor, targets: data.targetTokenUuids.map(tokenFor).filter(Boolean), label: data.skillName,
      tn: data.originalTN, ...seq, part, shot,
      hasPowerRoll: data.hasPowerRoll, basePower: data.basePower, skillPower: data.skillPower,
      element: data.element, isPhysical: data.isPhysical, ailmentType: data.ailmentType,
      ailmentRate: data.ailmentRate, hasMight: data.hasMight, riders: data.riders,
      targetsString: data.targetsString, randomAilment: data.randomAilment, selfKO: data.selfKO,
      damageMultiplier: data.damageMultiplier, noCounter: data.noCounter, drainsStrike: data.drainsStrike,
      itemMode: data.itemMode, extraDice: data.extraDice, autoSuccess: data.autoSuccess
    });
  } finally { locks.delete(message.id); }
}

// A fight that ends finishes its combatants' attacks: a committed attack whose cards are
// all resolved only had further parts left, and there is no fight left to take them in.
// Without this the attacker stays held ("Resolve this part's attacks") until someone
// finds the old card and presses Finish. An attack whose cards are still being resolved
// (a Fate prompt can be open when the fight ends) is marked, and finishes once they settle.
export async function finishSequencesOfCombat(combat, messages = game.messages ?? []) {
  const since = Number(combat?._stats?.createdTime) || 0;
  const refs = new Set([...(combat?.combatants ?? [])].flatMap(c => [c.token?.uuid, c.actor?.uuid, c.actor?.id, c.actorId].filter(Boolean)));
  const ours = ref => !!ref && (refs.has(ref) || (String(ref).startsWith("Actor.") && refs.has(String(ref).slice(6))));
  const finished = [];
  for (const message of messages) {
    if ((Number(message.timestamp) || 0) < since) continue;
    const check = message.getFlag?.("smt-rpg", "checkData");
    if (!attackInFlight(check) || !check.resolved || check.finalizing || !ours(check.actorTokenUuid)) continue;
    const pending = sequenceHasPending(message.id);
    await message.setFlag("smt-rpg", "checkData", { ...check,
      sequence: { ...check.sequence, ...(pending ? { closeWhenSettled: true } : { done: true }) } });
    if (!pending) finished.push(message.id);
  }
  return finished;
}

// Attacks whose fight ended while their cards were still being resolved finish once
// nothing in them is left to resolve. GM only; run as chat cards change.
export async function finishSettledSequences(messages = game.messages ?? []) {
  const finished = [];
  for (const message of messages) {
    const check = message.getFlag?.("smt-rpg", "checkData");
    if (!check?.sequence?.closeWhenSettled || !attackInFlight(check) || !check.resolved || check.finalizing) continue;
    if (sequenceHasPending(message.id)) continue;
    await message.setFlag("smt-rpg", "checkData", { ...check, sequence: { ...check.sequence, done: true } });
    finished.push(message.id);
  }
  return finished;
}

// Whether a card carries a sequence control: Commit, Finish part / continue, or Decline.
export function needsSequenceControl(message) {
  const check = message?.getFlag?.("smt-rpg", "checkData");
  const counter = message?.getFlag?.("smt-rpg", "counterData");
  return !!((check?.deferred && !check.cancelled && (!check.resolved || check.finalizing))
    || (attackInFlight(check) && check.resolved) || (counter && !counter.resolved));
}

// The controls are added as cards render, and the chat log renders before the hook that
// adds them is registered, so after a reload every open card lacked its button. Re-render
// the cards already shown that need one; a card not shown is left alone, since asking
// the log to update it would insert it.
export async function refreshSequenceControls(messages = game.messages ?? []) {
  const refreshed = [];
  for (const message of messages) {
    if (!needsSequenceControl(message)) continue;
    if (!document.querySelector(`.message[data-message-id="${message.id}"]`)) continue;
    await ui.chat?.updateMessage?.(message);
    refreshed.push(message.id);
  }
  return refreshed;
}

export async function declineCounter(message) {
  const data = message?.getFlag("smt-rpg", "counterData");
  if (data && !data.resolved) await message.setFlag("smt-rpg", "counterData", { ...data, resolved: true });
}

export function canCancelPendingAttack(message) {
  if (!message || locks.has(message.id)) return false;
  const attack = message.getFlag("smt-rpg", "attackData");
  const check = message.getFlag("smt-rpg", "checkData");
  const checkId = attack?.checkMessageId ?? (check?.deferred ? message.id : null);
  if (check?.cancelled || (check && !check.deferred)) return false;
  const cards = attack ? [message] : [...game.messages].filter(m => m.getFlag("smt-rpg", "attackData")?.checkMessageId === checkId);
  if (!cards.length) return !!check && !check.resolved;
  return cards.every(m => {
    const data = m.getFlag("smt-rpg", "attackData");
    return !data.resolved && data.targets.every((t,i) => !t.resolved && !locks.has(`${m.id}:${i}`));
  });
}

export async function cancelPendingAttack(message) {
  if (!canCancelPendingAttack(message)) return false;
  const attack = message.getFlag("smt-rpg", "attackData");
  const checkId = attack?.checkMessageId ?? message.id;
  const checkMessage = game.messages.get(checkId);
  const check = checkMessage?.getFlag("smt-rpg", "checkData");
  locks.add(checkId);
  try {
    if (check) {
      await checkMessage.setFlag("smt-rpg", "checkData", { ...check, resolved: true, cancelled: true, isSuccess: false, finalizing: null,
        sequence: { ...(check.sequence ?? {}), done: true } });
      if (check.selfKO) await getActorFromTokenUuid(check.actorTokenUuid)?.update({ "system.hp.value": 0, "system.deathAilment": true });
    }
    for (const card of game.messages) {
      const data = card.getFlag("smt-rpg", "attackData");
      if (!data || (card.id !== message.id && data.checkMessageId !== checkId)) continue;
      const closed = { ...data, resolved: true, targets: data.targets.map(t => ({ ...t, resolved: true, outcome: game.i18n.localize("SMT.Combat.Cancelled") })) };
      await card.update({ "flags.smt-rpg.attackData": closed,
        content: await foundry.applications.handlebars.renderTemplate("systems/smt-rpg/templates/chat/attack-pending.hbs", closed) });
    }
    return true;
  } finally { locks.delete(checkId); }
}

export function registerCombatSequenceControls() {
  Hooks.on("renderChatMessageHTML", (message, html) => {
    const check = message.getFlag("smt-rpg", "checkData");
    const counter = message.getFlag("smt-rpg", "counterData");
    const actor = getActorFromTokenUuid(check?.actorTokenUuid ?? counter?.defenderTokenUuid);
    if (!actor || (!game.user.isGM && !actor.isOwner)) return;
    let action, label;
    if (check?.deferred && !check.cancelled && (!check.resolved || check.finalizing)) { action = "finalizeAttackCheck"; label = "SMT.Combat.CommitCheck"; }
    else if (attackInFlight(check) && check.resolved) { action = "advanceAttackSequence"; label = "SMT.Combat.ContinueAction"; }
    else if (counter && !counter.resolved) { action = "declineCounter"; label = "SMT.Combat.DeclineCounter"; }
    if (!action) return;
    const button = document.createElement("button"); button.type = "button"; button.dataset.action = action;
    button.textContent = game.i18n.localize(label);
    const container = html.querySelector(".smt-roll");
    if (action === "advanceAttackSequence" && sequenceHasPending(message.id)) {
      button.disabled = true;
      const note = document.createElement("p");
      note.className = "sequence-note";
      note.id = `smt-sequence-note-${message.id}`;
      note.textContent = game.i18n.localize("SMT.Combat.ResolvePending");
      button.setAttribute("aria-describedby", note.id);
      container?.append(button, note);
      return;
    }
    button.addEventListener("click", async () => { const { runRelayed } = await import("./socket.mjs"); await runRelayed(action, { messageId: message.id }); });
    container?.append(button);
  });
  Hooks.on("updateChatMessage", message => {
    const ancestors = [];
    let parentId = sequenceParentId(message);
    while (parentId && !ancestors.some(m => m.id === parentId)) {
      const parent = game.messages.get(parentId);
      if (!parent) break;
      ancestors.push(parent);
      parentId = sequenceParentId(parent);
    }
    if (ancestors.length) refreshSequenceControls(ancestors);
  });
}

function sequenceParentId(message) {
  return message.getFlag("smt-rpg", "attackData")?.checkMessageId
    ?? message.getFlag("smt-rpg", "counterData")?.parentCheckId
    ?? message.getFlag("smt-rpg", "checkData")?.sequence?.parentCheckId ?? null;
}

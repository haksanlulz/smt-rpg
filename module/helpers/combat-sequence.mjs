// A check remains editable with Fate until the player commits it (p.59). Each
// multi-action part then waits for its attacks and counter offers before advancing
// (p.60). All continuation data lives on chat documents, so a reload loses nothing.
import { attackInFlight } from "./attack-state.mjs";
import { applyStunHitCap, buildCheckData, combatLocks, getActorFromTokenUuid, getAutoTargets, getTokenUuid, postAttacksToTargets, suppressesCounter } from "./combat.mjs";
import { fumbleVictims, fumbleVictimPool } from "./fumble.mjs";
import { godsCurseAilment } from "./named-skills.mjs";
import { multiActionPlan, multiActionTn } from "./checks.mjs";
import { fatePayer, fateShiftedTn, settleFateRoll, spendFate, withFateLock } from "./fate.mjs";
import { ruling } from "./rulings.mjs";
import { checkedSetFlag, checkedUpdate, WriteRefused } from "./write-check.mjs";
import { warnActing } from "./notify.mjs";
import { actionHolds } from "./uses.mjs";
import { guardListener } from "./action-guard.mjs";

// An all-HP cost (p.108) is paid when the skill is used, so every way out of the
// commit, a miss or a cancellation, pays it. A refused write is reported, not assumed.
async function paySelfKO(actor) {
  if (!actor) return;
  try { await checkedUpdate(actor, { "system.hp.value": 0, "system.deathAilment": true }); }
  catch (error) { if (!(error instanceof WriteRefused)) throw error; warnActing(actor, "SMT.Write.Refused"); }
}

const locks = combatLocks;
// The combat turn an action belongs to; "" outside a started combat.
export const currentTurnKey = () => { const c = game.combat; return c?.started ? `${c.id}:${c.round}:${c.turn}` : ""; };
const tokenFor = uuid => fromUuidSync(uuid)?.object ?? (() => {
  const actor = getActorFromTokenUuid(uuid);
  return actor ? { actor, document: { uuid } } : null;
})();

// Attackers whose plan dialog is open on this client; a second click while it waits
// is ignored.
const planning = new WeakSet();

// Asks for an attack's plan: Fate points, their direction and the parts. Nothing is
// spent here. null when the dialog is dismissed or is already open for this attacker.
export async function askAttackPlan(actor, tn, options = {}) {
  if (options.autoSuccess) return { points: 0, direction: "raise", parts: 1 };
  if (!actor) return askAttackPlanOnce(actor, tn, options);
  if (planning.has(actor)) return null;
  planning.add(actor);
  try { return await askAttackPlanOnce(actor, tn, options); }
  finally { planning.delete(actor); }
}

async function askAttackPlanOnce(actor, tn, { label, noMultiAction = false } = {}) {
  const none = { points: 0, direction: "raise", parts: 1 };
  // A minion's pre-roll Fate comes from its boss (p.123).
  const payer = fatePayer(actor);
  const available = payer ? Math.floor((payer.system.fatePoints?.value ?? 0) / CONFIG.SMT.fate.cost) : 0;
  const natural = multiActionPlan(tn);
  if ((!available && (!natural.eligible || noMultiAction)) || !foundry.applications.api?.DialogV2) return none;
  const esc = foundry.utils.escapeHTML ?? (s => s);
  const selected = await foundry.applications.api.DialogV2.prompt({
    window: { title: game.i18n.localize("SMT.MultiAction.Title") },
    // The thresholds stated are the ones this world's multiAction200 ruling uses.
    content: `<p>${esc(game.i18n.format(ruling("multiAction200") === "three" ? "SMT.Combat.PlanAttack200" : "SMT.Combat.PlanAttack", { name: label, tn }))}</p>`
      + `<label>${esc(game.i18n.localize("SMT.Combat.FateCount"))}<input type="number" name="points" min="0" max="${available}" value="0" step="1"></label>`
      + `<label>${esc(game.i18n.localize("SMT.FateTn.Direction"))}<select name="direction"><option value="raise">${esc(game.i18n.localize("SMT.FateTn.Raise"))}</option><option value="lower">${esc(game.i18n.localize("SMT.FateTn.Lower"))}</option></select></label>`
      + (payer && payer !== actor ? `<p>${esc(game.i18n.format("SMT.FateMinion.BossPays", { boss: payer.name, points: payer.system.fatePoints?.value ?? 0 }))}</p>` : "")
      + `<label>${esc(game.i18n.localize("SMT.Combat.Parts"))}<select name="parts"><option value="1">1</option>${noMultiAction ? "" : '<option value="2">2</option><option value="3">3</option>'}</select></label>`,
    ok: { label: game.i18n.localize("SMT.MultiAction.Confirm"), callback: (event,button) => ({ points: Number(button.form.elements.points.value),
      direction: button.form.elements.direction?.value ?? "raise", parts: Number(button.form.elements.parts.value) }) }
  }).catch(() => null);
  if (!selected) return null;
  return { points: Math.min(Math.max(0, Math.floor(Number(selected.points) || 0)), available),
    direction: typeof selected.direction === "string" ? selected.direction : "raise",
    parts: Math.max(1, Math.floor(Number(selected.parts) || 1)) };
}

// The TN and parts a plan gives, and the Fate points it costs. Spends nothing.
export function resolveAttackPlan(actor, tn, selection, { noMultiAction = false } = {}) {
  const payer = fatePayer(actor);
  // The dialog waited on the GM or a player; another roll may have spent Fate meanwhile.
  const live = Math.floor((payer?.system.fatePoints?.value ?? 0) / CONFIG.SMT.fate.cost);
  const points = Math.min(Math.max(0, Math.floor(Number(selection?.points) || 0)), live);
  // Each point raises or lowers the TN by 20 before division (p.59, p.60, p.298).
  const direction = selection?.direction ?? "raise";
  if (fateShiftedTn(0, direction) === null) return null;
  const boosted = applyStunHitCap(actor, tn + points * fateShiftedTn(0, direction));
  const plan = multiActionPlan(boosted);
  const asked = noMultiAction ? 1 : Math.max(1, Math.floor(Number(selection?.parts) || 1));
  const parts = Math.min(asked, noMultiAction ? 1 : plan.actions);
  if (parts < asked) warnActing(actor, "SMT.MultiAction.Reduced", { asked, parts, tn: boosted });
  return { tn: multiActionTn(boosted, parts), parts, points };
}

// Gives a planning debit back to its payer, in the payer's Fate queue.
async function refundPlanFate(payer, points) {
  if (!payer || !(points > 0)) return false;
  if (!(game.user?.isGM || payer.isOwner)) { console.error("smt-rpg | planning Fate refund needs the payer's owner", payer.name); return false; }
  return withFateLock(payer, async () => {
    const have = Number(payer.system?.fatePoints?.value) || 0;
    await checkedUpdate(payer, { "system.fatePoints.value": have + CONFIG.SMT.fate.cost * points });
    return true;
  }).catch(error => { console.error("smt-rpg | planning Fate refund failed", error); return false; });
}

// The plan belongs to the turn it was asked in: an answer given after that turn passed
// plans nothing and spends no Fate.
// With `pay` (the action's payment, given { fateCost, turnKey }), the actor's own planning
// Fate is paid in the action's write, and a boss pays for its minion only once the
// action is paid; the plan then carries its turn. Without it the Fate is spent here, and
// given back if the turn passed during the debit.
export async function prepareAttackPlan(actor, tn, options = {}) {
  const { pay } = options;
  const origin = currentTurnKey();
  if (options.autoSuccess) {
    if (!pay) return { tn, parts: 1 };
    return await pay({ fateCost: 0, turnKey: origin }) ? { tn, parts: 1, turnKey: origin } : null;
  }
  const selection = await askAttackPlan(actor, tn, options);
  if (!selection) return null;
  if (currentTurnKey() !== origin) { warnActing(actor, "SMT.Combat.ActionTurnPassed"); return null; }
  const plan = resolveAttackPlan(actor, tn, selection, options);
  if (!plan) return null;
  const payer = fatePayer(actor);
  if (pay) {
    const own = plan.points > 0 && payer === actor;
    if (!(await pay({ fateCost: own ? plan.points * CONFIG.SMT.fate.cost : 0, turnKey: origin }))) return null;
    // A boss's debit that does not land leaves its minion's attack without the Fate.
    if (plan.points > 0 && !own && !await spendFate(payer, plan.points, { validity: { turnKey: origin } })) {
      const bare = resolveAttackPlan(actor, tn, { ...selection, points: 0 }, options);
      return bare ? { tn: bare.tn, parts: bare.parts, turnKey: origin } : null;
    }
    return { tn: plan.tn, parts: plan.parts, turnKey: origin };
  }
  if (plan.points && !await spendFate(payer, plan.points, { validity: { turnKey: origin } })) return null;
  if (plan.points && currentTurnKey() !== origin) {
    warnActing(actor, "SMT.Combat.ActionTurnPassed");
    await refundPlanFate(payer, plan.points);
    return null;
  }
  return { tn: plan.tn, parts: plan.parts };
}

export async function startAttackSequence({ actor, actorTokenUuid = null, targets = [], label, tn, parts = 1, part = 0,
  skillId = null, consumableId = null, weaponId = null, ammoCost = 1, shots = 1, shot = 0, parentCheckId = null,
  hasPowerRoll = true, basePower = 0, skillPower = 0, element = "phys", isPhysical = true,
  ailmentType = "none", ailmentRate = 0, hasMight = false, riders = null,
  targetsString = "1", randomAilment = false, selfKO = false, damageMultiplier = 1,
  noCounter = false, drainsStrike = false, autoSuccess = false, itemMode = false, extraDice = null,
  treatedAsPhysical = false, turnKey = null, lethalCost = null } = {}) {
  if (!actor || !targets.length) { warnActing(actor, "SMT.Warnings.NoTargets"); return null; }
  // The turn the multi-action started in; every later part carries it (p.59).
  const combat = game.combat;
  const origin = turnKey ?? (combat?.started ? `${combat.id}:${combat.round}:${combat.turn}` : "");
  // p.58: a skill paid with the user's last HP is still used; the user dies after it.
  const paidWithLife = lethalCost ?? actionHolds(actor).some(hold => hold.lethal && hold.turn === origin);
  if (weaponId) {
    const weapon = actor.items.get?.(weaponId) ?? actor.items.find(i => i.id === weaponId);
    if (!weapon || weapon.system.ammo.value < ammoCost) { warnActing(actor, "SMT.Warnings.NoAmmo"); return null; }
    // A shot whose rounds were not taken is not fired.
    try { await checkedUpdate(weapon, { "system.ammo.value": weapon.system.ammo.value - ammoCost }); }
    catch (error) {
      if (!(error instanceof WriteRefused)) throw error;
      warnActing(actor, "SMT.Write.Refused"); return null;
    }
  }
  const suffix = parts > 1 || shots > 1 ? ` — ${part + 1}/${parts}, ${shot + 1}/${shots}` : "";
  const check = autoSuccess
    ? { result: 1, isSuccess: true, isCritical: false, isFumble: false,
        messageId: (await ChatMessage.create({ speaker: ChatMessage.getSpeaker({ actor }), content:
          await foundry.applications.handlebars.renderTemplate("systems/smt-rpg/templates/chat/auto-success.hbs", { name: label }) })).id }
    : await actor.rollPercentile(tn, label + suffix, { hasMight, deferEffects: true });
  const message = game.messages.get(check.messageId);
  const data = buildCheckData({ actor, actorTokenUuid, checkResult: check, tn, hasPowerRoll, basePower, skillPower,
    element, isPhysical, skillName: label, targetTokenUuids: targets.map(t => t.document.uuid),
    targetsString, ailmentType, ailmentRate, hasMight, riders });
  // A check card without its record can never be committed: the shot's rounds go back.
  try {
    await checkedSetFlag(message, "smt-rpg", "checkData", {
      ...data, deferred: true, isFumble: check.isFumble, randomAilment, selfKO,
      damageMultiplier, noCounter, drainsStrike, autoSuccess, itemMode, extraDice, treatedAsPhysical,
      sequence: { skillId, consumableId, weaponId, ammoCost, shots, shot, parts, part, parentCheckId, turnKey: origin, lethalCost: paidWithLife, done: false }
    });
  } catch (error) {
    if (!(error instanceof WriteRefused)) throw error;
    warnActing(actor, "SMT.Write.Refused");
    const weapon = weaponId ? actor.items.get?.(weaponId) ?? actor.items.find(i => i.id === weaponId) : null;
    if (weapon) await checkedUpdate(weapon, { "system.ammo.value": weapon.system.ammo.value + ammoCost })
      .catch(undo => console.error("smt-rpg | ammunition refund failed", undo));
    return null;
  }
  if (autoSuccess) await finalizeAttackCheck(message);
  return message;
}

export async function finalizeAttackCheck(message) {
  const data = message?.getFlag("smt-rpg", "checkData");
  // `finalizing` is the record of a finalize that began and has not finished. A check
  // carrying it is closed to rerolls and boosts but can be committed again, and the
  // retry resumes from what the record says already happened.
  if (!data?.deferred || data.cancelled || (data.resolved && !data.finalizing) || locks.has(message.id)) return;
  // The attack belongs to its turn and its attacker (p.59): a check committed after that
  // turn passed, or after its attacker fell, is cancelled. A skill whose own cost took
  // the user's last HP still resolves (p.58).
  const origin = data.sequence?.turnKey ?? "";
  const fresh = !data.finalizing;
  const expired = () => !!origin && origin !== currentTurnKey();
  const fallen = () => {
    const attacker = getActorFromTokenUuid(data.actorTokenUuid);
    return !!attacker && !data.sequence?.lethalCost && (attacker.canAct
      ? !attacker.canAct({ reaction: true }) : (attacker.system?.deathAilment || attacker.system?.hp?.value <= 0));
  };
  // Why the attack can no longer go ahead, or null.
  const stale = () => expired() ? "SMT.Combat.ActionTurnPassed" : fallen() ? "SMT.Warnings.ActionUnavailable" : null;
  if (fresh) {
    const reason = stale();
    if (reason) {
      warnActing(getActorFromTokenUuid(data.actorTokenUuid), reason);
      await cancelPendingAttack(message, { reason });
      return;
    }
  }
  locks.add(message.id);
  try {
    const actor = getActorFromTokenUuid(data.actorTokenUuid);
    if (!actor) return;
    let stage = data.finalizing && typeof data.finalizing === "object" ? data.finalizing : {};
    // A fight that ends during the commit marks the attack to close; every write here
    // carries that mark forward instead of restoring the sequence read at the start.
    const current = () => {
      const marked = message.getFlag("smt-rpg", "checkData")?.sequence?.closeWhenSettled;
      return marked && data.sequence ? { ...data, sequence: { ...data.sequence, closeWhenSettled: true } } : data;
    };
    // Every checkpoint is a checked write; a refused one stops the commit where it is,
    // so a retry resumes from the last stage that landed.
    const checkpoint = async value => {
      try { await checkedSetFlag(message, "smt-rpg", "checkData", value); return true; }
      catch (error) {
        if (!(error instanceof WriteRefused)) throw error;
        warnActing(getActorFromTokenUuid(data.actorTokenUuid), "SMT.Write.Refused"); return false;
      }
    };
    const save = async patch => {
      stage = { ...stage, ...patch };
      return checkpoint({ ...current(), resolved: true, finalizing: stage });
    };
    const complete = () => checkpoint({ ...current(), resolved: true, finalizing: false });
    // Cancels a commit whose turn passed or whose attacker fell before any attack card
    // was posted. Once one exists the attack has reached its targets and is completed.
    const posted = () => (stage.posted?.length ?? 0) > 0
      || [...game.messages].some(m => m.getFlag?.("smt-rpg", "attackData")?.checkMessageId === message.id);
    // The cancellation lands first; only then is the skill's all-HP cost paid.
    const cancelCommit = async reason => {
      const closed = await checkpoint({ ...current(), resolved: true, cancelled: true, cancelReason: reason,
        isSuccess: false, finalizing: null, sequence: { ...(current().sequence ?? {}), done: true } });
      if (closed && data.selfKO) await paySelfKO(actor);
    };
    const cancelIfStale = async () => {
      const reason = stale();
      if (!reason || posted()) return false;
      warnActing(actor, reason);
      await cancelCommit(reason);
      return true;
    };
    // A commit resumed after a refused write is held to the same turn and attacker.
    if (!fresh && await cancelIfStale()) return;
    // Lock before rolling power: neither a stale click nor a relayed reroll may
    // revisit this check once the next stage has begun.
    if (!data.finalizing && !(await save({}))) return;
    const fumbled = data.isFumble || data.rollResult === CONFIG.SMT.check.fumble;
    // A refused Curse stops the commit here; the retry tries it again.
    if (fumbled && !actor.system.curseAilment) {
      try { await checkedUpdate(actor, { "system.curseAilment": true }); }
      catch (error) {
        if (!(error instanceof WriteRefused)) throw error;
        warnActing(actor, "SMT.Write.Refused"); return;
      }
    }
    // Focus (p.105) is spent by the next eligible attack whether it hits, misses or
    // fumbles. A landed attack doubles its power, and so does a fumble turned on the
    // user's own side; a miss rolls no power. The multiplier is recorded before Focus
    // is cleared, so a retry neither loses nor keeps it.
    // A firearm's power is fixed, except for a firearm attack treated as a physical
    // attack (Pinhole, p.106), which takes Focus and the physical power dice.
    const fixedEquipment = data.itemMode || (data.sequence.weaponId && !data.treatedAsPhysical);
    if (stage.focusMultiplier === undefined) {
      const focus = fixedEquipment ? { multiplier: 1 } : actor.focusFor?.(data.isPhysical) ?? { multiplier: 1 };
      if (!(await save({ focusMultiplier: focus.multiplier ?? 1, focusToClear: !!(data.hasPowerRoll && focus.consumed) }))) return;
    }
    if (stage.focusToClear) { if ((await actor.clearFocus()) === false || !(await save({ focusToClear: false }))) return; }
    if (!data.isSuccess && !fumbled) {
      if (data.selfKO) await paySelfKO(actor);
      await complete();
      return;
    }
    if (stage.ailmentType === undefined) {
      let ailmentType = data.ailmentType ?? null;
      if (data.randomAilment) {
        let roll = await new Roll("1d10").evaluate();
        let expiredRoll;
        ({ roll, expired: expiredRoll } = await settleFateRoll(actor, roll, { formula: "1d10", label: data.skillName,
          ...(origin ? { validity: { turnKey: origin } } : {}) }));
        if (expiredRoll) {
          warnActing(actor, "SMT.Combat.ActionTurnPassed");
          await cancelCommit("SMT.Combat.ActionTurnPassed");
          return;
        }
        if (await cancelIfStale()) return;
        ailmentType = godsCurseAilment(roll.total);
      }
      if (!(await save({ ailmentType }))) return;
    }
    const ailmentType = stage.ailmentType ?? undefined;
    if (!stage.power) {
      const power = data.hasPowerRoll ? await actor.rollPower(
        data.basePower, data.skillPower, `${data.skillName} — ${game.i18n.localize("SMT.Power")}`,
        fumbled ? false : data.isCritical,
        data.extraDice ?? (fixedEquipment ? "" : data.isPhysical ? actor.system.physicalPowerBonusDice : actor.system.magicalPowerBonusDice),
        fixedEquipment ? 1 : actor.system.boostFor?.(data.element) ?? 1, stage.focusMultiplier,
        origin ? { validity: { turnKey: origin } } : {}
      ) : { total: 0, isCritical: !fumbled && data.isCritical };
      // The power roll can wait on a Fate prompt; an attack whose turn passed, or whose
      // attacker fell, meanwhile posts nothing and spends no Fate in that prompt (p.59).
      if (power.expired) {
        warnActing(actor, "SMT.Combat.ActionTurnPassed");
        await cancelCommit("SMT.Combat.ActionTurnPassed");
        return;
      }
      if (await cancelIfStale()) return;
      if (!(await save({ power: { total: power.total, isCritical: !!power.isCritical } }))) return;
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
          { uuids: victims.some(v => v.target === "self") ? [data.actorTokenUuid ?? getTokenUuid(actor) ?? actor.id] : [], noDodge: true }
        ];
      }
      if (!(await save({ groups, posted: [] }))) return;
    }
    for (const [index, group] of stage.groups.entries()) {
      if (stage.posted?.includes(index)) continue;
      const tokens = group.uuids.map(tokenFor).filter(Boolean);
      // A card posted before a refused checkpoint is found again rather than posted twice.
      const posted = [...game.messages].some(m => {
        const attack = m.getFlag?.("smt-rpg", "attackData");
        return attack?.checkMessageId === message.id && attack.group === index;
      });
      if (tokens.length && !posted) await postAttacksToTargets({ group: index,
        attacker: actor, attackerTokenUuid: data.actorTokenUuid, targets: tokens, rawPower: power.total, element: data.element,
        isPhysical: data.isPhysical, isCritical: power.isCritical, skillName: data.skillName,
        checkMessageId: message.id, ailmentType, ailmentRate: data.ailmentRate,
        riders: data.riders, noDodge: group.noDodge, noCounter: data.noCounter || suppressesCounter({ fumbled }),
        damageMultiplier: data.damageMultiplier, drainsStrike: data.drainsStrike
      });
      if (!(await save({ posted: [...(stage.posted ?? []), index] }))) return;
    }
    if (data.selfKO) await paySelfKO(actor);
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
  // The turn the next part belongs to. Its ailment prompts can wait; a part whose turn or
  // fight ended meanwhile does not start (p.59: the parts run within the action).
  const turnOf = () => { const c = game.combat; return c?.started ? `${c.id}:${c.round}:${c.turn}` : ""; };
  const startedOn = turnOf();
  let reserved = false;
  try {
    const actor = getActorFromTokenUuid(data.actorTokenUuid);
    // Marking this part done claims its continuation; a refused claim starts nothing.
    try { await checkedSetFlag(message, "smt-rpg", "checkData", { ...data, sequence: { ...seq, done: true } }); }
    catch (error) {
      if (!(error instanceof WriteRefused)) throw error;
      warnActing(actor, "SMT.Write.Refused"); return;
    }
    // The parts run in the turn that started them (p.59); once it has passed, the rest are
    // lost, and the player is told only when some remained.
    if (seq.turnKey && seq.turnKey !== startedOn) {
      const remain = seq.part + 1 < seq.parts || seq.shot + 1 < seq.shots;
      if (remain) warnActing(actor, "SMT.Combat.SequenceTurnPassed");
      return;
    }
    if (!actor || !actor.canAct({ reaction: !!data.noCounter })) return;
    // A multi-action's parts run consecutively (p.59), so each shot of a several-shot
    // skill (Double Tap, p.106) finishes its own parts before the next shot begins.
    const part = seq.part + 1 < seq.parts ? seq.part + 1 : 0;
    const shot = part ? seq.shot : seq.shot + 1;
    if (shot >= seq.shots) return;
    const repeat = part > 0;
    const skill = actor.items.get?.(seq.skillId) ?? actor.items.find(i => i.id === seq.skillId);
    // Double Tap's cost buys the activation; what repeats is its Shoot action.
    const paysAgain = repeat && skill && !skill.system.autoSuccess;
    // An HP cost can take the user's last HP and still be used (p.58); the part is held
    // in flight from before its payment until its check exists, so the fight waits for it.
    const paysHp = paysAgain && skill.system.cost?.resource === "hp" && skill.system.cost.value > 0;
    if (paysHp && actor.reserveAction && !(reserved = await actor.reserveAction(startedOn))) return;
    if (paysAgain && !(await skill._payCostAgain(actor, { turnKey: startedOn }))) return;
    const lethalCost = paysHp && actor.system.hp.value <= 0;
    const item = repeat && seq.consumableId
      ? actor.items.get?.(seq.consumableId) ?? actor.items.find(i => i.id === seq.consumableId) : null;
    if (item === undefined || (item && item.system.quantity <= 0)) return;
    // A later part of a basic strike, shot or item use is an action too (p.59), and so
    // is each further Shoot of a several-shot skill (p.106 "Perform 2 Shoot actions"),
    // so the per-action ailments (p.66-67) apply to it as they do to a skill's parts.
    if ((repeat || shot > seq.shot) && !paysAgain) {
      const { takeActionAilments } = await import("./effects.mjs");
      if (!(await takeActionAilments(actor, { turnKey: startedOn }))) return;
    }
    if (turnOf() !== startedOn) return;
    // The item's charge is this part's payment: a refused one starts nothing.
    if (item && !item.system.reusable) {
      try { await checkedUpdate(item, { "system.quantity": item.system.quantity - 1 }); }
      catch (error) {
        if (!(error instanceof WriteRefused)) throw error;
        warnActing(actor, "SMT.Write.Refused"); return;
      }
    }
    return startAttackSequence({
      actor, actorTokenUuid: data.actorTokenUuid, targets: data.targetTokenUuids.map(tokenFor).filter(Boolean), label: data.skillName,
      tn: data.originalTN, ...seq, part, shot,
      hasPowerRoll: data.hasPowerRoll, basePower: data.basePower, skillPower: data.skillPower,
      element: data.element, isPhysical: data.isPhysical, ailmentType: data.ailmentType,
      ailmentRate: data.ailmentRate, hasMight: data.hasMight, riders: data.riders,
      targetsString: data.targetsString, randomAilment: data.randomAilment, selfKO: data.selfKO,
      damageMultiplier: data.damageMultiplier, noCounter: data.noCounter, drainsStrike: data.drainsStrike,
      itemMode: data.itemMode, extraDice: data.extraDice, autoSuccess: data.autoSuccess,
      treatedAsPhysical: !!data.treatedAsPhysical, lethalCost: !!lethalCost
    });
  } finally {
    locks.delete(message.id);
    if (reserved) await getActorFromTokenUuid(data.actorTokenUuid)?.releaseAction?.(reserved);
  }
}

// A fight that ends finishes its combatants' attacks: a committed attack whose cards are
// all resolved only had further parts left, and there is no fight left to take them in.
// Without this the attacker stays held ("Resolve this part's attacks") until someone
// finds the old card and presses Finish. An attack whose cards are still being resolved
// (a Fate prompt can be open when the fight ends) is marked, and finishes once they settle.
// When a fight ends, an attack target still waiting on Dodge or Apply
// Damage is cancelled, and an unanswered counterattack offer lapses, so the attacker is not
// held by a card from a fight that is over. A target being resolved at that moment (its
// lock is held) is left to finish, and a resolved target keeps its result.
async function cancelWaiting(checkId, messages) {
  for (const card of messages) {
    const counter = card.getFlag?.("smt-rpg", "counterData");
    if (counter?.parentCheckId === checkId && !counter.resolved) await checkedSetFlag(card, "smt-rpg", "counterData", { ...counter, resolved: true });
    const data = card.getFlag?.("smt-rpg", "attackData");
    if (!data || data.checkMessageId !== checkId) continue;
    await closeWaitingRows(card, { spareResolving: true });
  }
}

// Marks a card's unanswered rows cancelled; a resolved row keeps its result. With
// spareResolving, a row being resolved right now is left to finish, and the card is
// resolved once that row is. Throws SMT.Write.Refused when the card refuses the write.
export async function closeWaitingRows(card, { spareResolving = false } = {}) {
  const data = card.getFlag?.("smt-rpg", "attackData");
  if (!data || data.resolved || !Array.isArray(data.targets)) return false;
  const spared = i => spareResolving && locks.has(`${card.id}:${i}`);
  const targets = data.targets.map((t, i) => t.resolved || spared(i) ? t
    : { ...t, resolved: true, outcome: game.i18n.localize("SMT.Combat.Cancelled") });
  if (targets.every((t, i) => t === data.targets[i])) return false;
  const closed = { ...data, resolved: targets.every(t => t.resolved), targets };
  const content = await foundry.applications?.handlebars?.renderTemplate?.("systems/smt-rpg/templates/chat/attack-pending.hbs", closed);
  // not read back: confirmed below row by row, since a spared row may resolve meanwhile
  await card.update({ "flags.smt-rpg.attackData": closed, ...(content === undefined ? {} : { content }) });
  const after = card.getFlag("smt-rpg", "attackData");
  if (!targets.every((t, i) => !t.resolved || after?.targets?.[i]?.resolved)) throw new WriteRefused(`${card.id} flag attackData`);
  return true;
}

export async function finishSequencesOfCombat(combat, messages = game.messages ?? []) {
  const since = Number(combat?._stats?.createdTime) || 0;
  const refs = new Set([...(combat?.combatants ?? [])].flatMap(c => [c.token?.uuid, c.actor?.uuid, c.actor?.id, c.actorId].filter(Boolean)));
  const ours = ref => !!ref && (refs.has(ref) || (String(ref).startsWith("Actor.") && refs.has(String(ref).slice(6))));
  const finished = [];
  for (const message of messages) {
    if ((Number(message.timestamp) || 0) < since) continue;
    const check = message.getFlag?.("smt-rpg", "checkData");
    if (!attackInFlight(check) || !ours(check.actorTokenUuid)) continue;
    // A check never committed belongs to a fight that is over: it is cancelled, as the
    // card's Cancel would, so it neither holds the attacker nor resolves afterwards.
    if (!check.resolved && !check.finalizing) {
      // One refused cancellation leaves that check open; the rest still close.
      try { if (await cancelPendingAttack(message, { reason: "SMT.Combat.CheckFightEnded" })) finished.push(message.id); }
      catch (error) { if (!(error instanceof WriteRefused)) throw error; console.error("smt-rpg | fight-end cancel refused", error); }
      continue;
    }
    if (!check.resolved) continue;
    if (!check.finalizing) {
      try { await cancelWaiting(message.id, [...messages]); }
      catch (error) { if (!(error instanceof WriteRefused)) throw error; console.error("smt-rpg | fight-end attack cancel refused", error); }
    }
    // A commit still in progress closes once it completes, like a card still resolving.
    const pending = !!check.finalizing || sequenceHasPending(message.id);
    // A refused close leaves that attack open and unlisted; the rest still close.
    try {
      await checkedSetFlag(message, "smt-rpg", "checkData", { ...check,
        sequence: { ...check.sequence, ...(pending ? { closeWhenSettled: true } : { done: true }) } });
    } catch (error) {
      if (!(error instanceof WriteRefused)) throw error;
      console.error("smt-rpg | fight-end close refused", error); continue;
    }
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
    // Rows still waiting belong to the fight that ended: cancel them
    // again, for a write refused at the end or cards a commit posted after it.
    try { await cancelWaiting(message.id, [...messages]); }
    catch (error) { if (!(error instanceof WriteRefused)) throw error; console.error("smt-rpg | settled attack cancel refused", error); }
    if (sequenceHasPending(message.id)) continue;
    try { await checkedSetFlag(message, "smt-rpg", "checkData", { ...check, sequence: { ...check.sequence, done: true } }); }
    catch (error) {
      if (!(error instanceof WriteRefused)) throw error;
      console.error("smt-rpg | settled attack close refused", error); continue;
    }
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

// A refused decline leaves the offer open, and says so.
export async function declineCounter(message) {
  const data = message?.getFlag("smt-rpg", "counterData");
  if (!data || data.resolved) return false;
  try { await checkedSetFlag(message, "smt-rpg", "counterData", { ...data, resolved: true }); return true; }
  catch (error) {
    if (!(error instanceof WriteRefused)) throw error;
    warnActing(getActorFromTokenUuid(data.defenderTokenUuid), "SMT.Write.Refused"); return false;
  }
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

// The note a cancelled check card shows. The reason is stored on the card, since the
// client that cancelled it (often the GM's, for a player's click) is not the only viewer.
export function cancelledCheckNote(check) {
  if (!check?.cancelled) return null;
  return check.cancelReason || "SMT.Combat.CheckCancelled";
}

export async function cancelPendingAttack(message, { reason = null } = {}) {
  if (!canCancelPendingAttack(message)) return false;
  const attack = message.getFlag("smt-rpg", "attackData");
  const checkId = attack?.checkMessageId ?? message.id;
  const checkMessage = game.messages.get(checkId);
  const check = checkMessage?.getFlag("smt-rpg", "checkData");
  locks.add(checkId);
  try {
    // Checked writes: a cancellation a hook refuses throws SMT.Write.Refused, so a
    // caller that paid for it (Bless) knows the attack is still live.
    if (check) {
      await checkedSetFlag(checkMessage, "smt-rpg", "checkData", { ...check, resolved: true, cancelled: true, cancelReason: reason, isSuccess: false, finalizing: null,
        sequence: { ...(check.sequence ?? {}), done: true } });
      if (check.selfKO) await paySelfKO(getActorFromTokenUuid(check.actorTokenUuid));
    }
    // The check, written first, records the cancellation: a card whose write is refused
    // here cannot resolve afterwards, and its next Apply finishes closing it.
    for (const card of game.messages) {
      const data = card.getFlag("smt-rpg", "attackData");
      if (!data || (card.id !== message.id && data.checkMessageId !== checkId)) continue;
      await closeWaitingRows(card);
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
    button.addEventListener("click", guardListener(async () => { const { runRelayed } = await import("./socket.mjs"); await runRelayed(action, { messageId: message.id }); }));
    container?.append(button);
  });
  // A card that changes or goes away can settle its parent: redraw the parent's controls.
  const refreshAncestors = message => {
    const ancestors = [];
    let parentId = sequenceParentId(message);
    while (parentId && !ancestors.some(m => m.id === parentId)) {
      const parent = game.messages.get(parentId);
      if (!parent) break;
      ancestors.push(parent);
      parentId = sequenceParentId(parent);
    }
    if (ancestors.length) return refreshSequenceControls(ancestors);
  };
  Hooks.on("updateChatMessage", refreshAncestors);
  Hooks.on("deleteChatMessage", refreshAncestors);
}

function sequenceParentId(message) {
  return message.getFlag("smt-rpg", "attackData")?.checkMessageId
    ?? message.getFlag("smt-rpg", "counterData")?.parentCheckId
    ?? message.getFlag("smt-rpg", "checkData")?.sequence?.parentCheckId ?? null;
}

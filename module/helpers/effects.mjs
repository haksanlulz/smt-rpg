// Buff/debuff and setup-action effect helpers (p.96, p.64). Effects are stored as
// ActiveEffects whose `changes` add into the system.buffs.* / concentrate.amount /
// defend.amount accumulators that the actor folds into derived stats each prepare.

import { SMT } from "../config.mjs";
import { displayTn, evaluatePercentile } from "./checks.mjs";
import { turnStartPlan, fumbledSaveResources } from "./ailments.mjs";
import { barrierExpiry, barrierActive, barrierConsumed } from "./barriers.mjs";
import { fateChoiceOwner, settleFateRoll } from "./fate.mjs";
import { sameActor } from "./actions.mjs";
import { warnActing } from "./notify.mjs";
import { checkedCreate, checkedDelete, checkedUpdate, landed, WriteRefused } from "./write-check.mjs";
import { formatText, htmlText } from "./text.mjs";
import { ruling } from "./rulings.mjs";
import { chargeAction, refundAction } from "./action-charge.mjs";
import { regenerate } from "./resources.mjs";

const FLAG_SCOPE = "smt-rpg";
const BUFF_KEY = "buff";
const CONCENTRATE_KEY = "concentrate";
const AID_KEY = "aid";
const DEFEND_KEY = "defend";
const BARRIER_KEY = "barrier";
const DEFENSELESS_KEY = "defenseless";

// Once-per-turn ailment-save lock (p.69), keyed "<combatId>:<round>:<actorId>" so the
// turn automation and a manual Save can't re-roll the same turn.
const _saveLocks = new Set();

// The live save-lock keys, for inspection.
export const saveLockKeys = () => [..._saveLocks];

// Active Effect change rows in the running core's shape: v14 moved them to `system.changes`
// with a string `type`; v13 keeps top-level `changes` with the numeric add mode (2).
const modernEffects = () => (globalThis.game?.release?.generation ?? 14) >= 14;
export function addChange(key, value) {
  return modernEffects() ? { key, type: "add", value: String(value) } : { key, mode: 2, value: String(value) };
}
export function effectChanges(rows) {
  return modernEffects() ? { system: { changes: rows } } : { changes: rows };
}
export function changeRows(effect) {
  return effect?.system?.changes ?? effect?.changes ?? [];
}

export function canModifyEffects(actor) {
  return game.user.isGM || actor.canUserModify(game.user, "update");
}

// Runs a checked write; a refusal warns the acting user. Returns whether it landed.
async function landedOrWarn(actor, write) {
  try { await write(); return true; }
  catch (error) {
    if (!(error instanceof WriteRefused)) throw error;
    warnActing(actor, "SMT.Write.Refused"); return false;
  }
}

// Change rows read back with schema defaults (phase, priority), so an effect update is
// confirmed on everything else it writes, its flag included.
async function updateEffect(effect, update) {
  await effect.update(update); // not read back: confirmed below on all but its change rows
  const { system: _system, changes: _changes, ...rest } = update;
  if (!landed(effect, rest)) throw new WriteRefused(effect.uuid ?? effect.id ?? "");
}

const deleteEffects = (actor, ids) => checkedDelete(actor, "ActiveEffect", ids);

// Existing stacks across same-sign effects whose axes overlap def's; they share
// one buffMaxStacks cap (p.96), so room is measured against the axis not the name.
// The cap is per axis: the fullest of def's axes decides, so two Tarunda and two
// Sukunda (different axes) still leave Debilitate room, while four Tarunda do not.
// Provoke is in the Debuff Group and counts against the debuff limits (p.105); it is
// counted on the axis it lowers. A disabled effect counts for nothing.
const PROVOKE_DEF = { axes: ["resist"], sign: -1 };
// Stacks on one axis. An effect that landed on only some of its axes (debuffAxisCap
// "perAxis") records per-axis counts in `axisStacks`.
function stacksOnAxis(actor, sign, axis) {
  let onAxis = 0;
  for (const effect of actor.effects ?? []) {
    if (effect.disabled) continue;
    const data = effect.getFlag(FLAG_SCOPE, BUFF_KEY);
    if (!data) continue;
    const otherDef = data.effect === "provoke" ? PROVOKE_DEF : SMT.buffs[data.effect];
    if (!otherDef || otherDef.sign !== sign || !otherDef.axes.includes(axis)) continue;
    onAxis += Number(data.axisStacks?.[axis] ?? data.stacks) || 0;
  }
  return onAxis;
}
function stacksOnSharedAxes(actor, def) {
  return Math.max(0, ...def.axes.map(axis => stacksOnAxis(actor, def.sign, axis)));
}

// Room for a cast on each of def's axes. p.96: "the same effect may only stack up to
// four times", and similar effects count toward it. With an axis full and another not,
// the debuffAxisCap table ruling: "perAxis" (default) — the cast lands on the axes with
// room, each up to its own room; "refuse" — the fullest axis decides for all of them.
export function buffAxisRoom(def, onAxis, requested, mode = "perAxis") {
  const want = Math.max(1, Number(requested) || 1);
  const room = Object.fromEntries(def.axes.map(axis => [axis, Math.max(0, SMT.buffMaxStacks - (Number(onAxis[axis]) || 0))]));
  const shared = Math.min(...Object.values(room));
  const perAxis = Object.fromEntries(def.axes.map(axis => [axis, Math.min(want, mode === "refuse" ? shared : room[axis])]));
  return { added: Math.max(0, ...Object.values(perAxis)), perAxis };
}

// Signed value of one axis's change on an effect.
function axisMagnitude(effect, axis) {
  const row = changeRows(effect).find(change => change.key === `system.buffs.${axis}`);
  return Number(row?.value ?? changeRows(effect)[0]?.value) || 0;
}

// Signed magnitude off the effect's first change. Coerced — values are forgeable.
function magnitudeOf(effect) {
  return Number(changeRows(effect)[0]?.value) || 0;
}

// One non-exploding buffDie per stack, summed (p.96).
async function rollBuffMagnitude(stacks, source, label) {
  const formula = `${stacks}${SMT.buffDie}`;
  let roll = await new Roll(formula).evaluate();
  if (source) {
    const { settleFateRoll } = await import("./fate.mjs");
    ({roll} = await settleFateRoll(source, roll, { label, formula }));
  }
  const rolls = roll.dice[0]?.results?.map(r => r.result) ?? [roll.total];
  return { total: roll.total, rolls };
}

// Buff, debuff, Provoke and dispel writes on one target run one at a time on this
// client (casts are relayed to the active GM), so each reads the target's stacks after
// the one before it has written: two casts landing together cannot both take the last
// room under the four-stack cap, nor overwrite each other's rolled increase.
const buffQueues = new Map();
function onBuffQueue(actor, fn) {
  const id = actor?.uuid ?? actor?.id;
  const job = (buffQueues.get(id) ?? Promise.resolve()).then(fn);
  const settled = job.catch(() => null);
  buffQueues.set(id, settled);
  settled.then(() => { if (buffQueues.get(id) === settled) buffQueues.delete(id); });
  return job;
}

// Apply a -kaja/-nda buff (p.96): roll buffDie per new stack, honour the shared
// per-axis cap, accumulate the signed magnitude into one add change per moved axis.
//
// `shared` ({}), when given, makes one cast roll once: the first target's roll is kept
// on it and reused for every later target that adds the same number of stacks (p.96:
// one skill, one effect roll, like the healing spells' one power roll).
export async function applyBuff(actor, key, { stacks = 1, source = null, shared = null, axisCap = ruling("debuffAxisCap"), aoeRoll = ruling("aoeBuffRoll") } = {}) {
  // aoeBuffRoll table ruling: "shared" (default) — one cast, one roll for every
  // target; "each" — every target rolls its own.
  if (aoeRoll === "each") shared = null;
  const def = SMT.buffs[key];
  if (!actor || !def) return null;
  if (!canModifyEffects(actor)) {
    ui.notifications.warn(game.i18n.localize("SMT.Warnings.NoPermission"));
    return null;
  }
  return onBuffQueue(actor, () => applyBuffNow(actor, key, def, { stacks, source, shared, axisCap }));
}
async function applyBuffNow(actor, key, def, { stacks, source, shared, axisCap }) {
  const existing = actor.effects.find(
    e => !e.disabled && e.getFlag(FLAG_SCOPE, BUFF_KEY)?.effect === key
  );
  const priorData = existing?.getFlag(FLAG_SCOPE, BUFF_KEY) ?? {};
  const prior = Number(priorData.stacks) || 0;

  const onAxis = Object.fromEntries(def.axes.map(axis => [axis, stacksOnAxis(actor, def.sign, axis)]));
  const { added, perAxis } = buffAxisRoom(def, onAxis, stacks, axisCap);
  if (added <= 0) {
    return { capped: true, key, label: def.label, sign: def.sign, targetName: actor.name };
  }

  const reuse = shared?.roll && shared.roll.added === added ? shared.roll : null;
  const { total: rolled, rolls } = reuse ?? await rollBuffMagnitude(added, source, game.i18n.localize(def.label));
  if (shared && !reuse) shared.roll = { added, total: rolled, rolls };
  const newStacks = prior + added;

  // Each axis takes the first of the rolled dice up to its own room.
  const dice = rolls.length === added ? rolls : [rolled, ...Array(Math.max(0, added - 1)).fill(0)];
  const axisValue = axis => (existing ? axisMagnitude(existing, axis) : 0)
    + dice.slice(0, perAxis[axis]).reduce((sum, die) => sum + (Number(die) || 0), 0) * def.sign;
  const magnitude = axisValue(def.axes[0]);
  const uneven = def.axes.some(axis => perAxis[axis] !== added) || !!priorData.axisStacks;

  if (CONFIG.SMT.debug) console.log("smt-rpg | Buff Applied", {
    actor: actor.name, key, addedStacks: added, perAxis, rolled, rolls,
    totalStacks: newStacks, magnitude, axes: def.axes, formula: `${added}${SMT.buffDie}`
  });
  const changes = def.axes.map(axis => addChange(`system.buffs.${axis}`, axisValue(axis)));

  const flagData = { effect: key, group: def.group, stacks: newStacks };
  if (uneven) flagData.axisStacks = Object.fromEntries(def.axes.map(axis =>
    [axis, (Number(priorData.axisStacks?.[axis] ?? prior) || 0) + perAxis[axis]]));
  const name = `${game.i18n.localize(def.label)} ×${newStacks}`;

  // A refused buff is no buff: no summary, so no card.
  const wrote = await landedOrWarn(actor, () => existing
    ? updateEffect(existing, {
      name,
      ...effectChanges(changes),
      [`flags.${FLAG_SCOPE}.${BUFF_KEY}`]: flagData
    })
    : checkedCreate(actor, "ActiveEffect", [{
      name,
      img: def.icon,
      ...effectChanges(changes),
      statuses: [def.statusId],
      disabled: false,
      flags: { [FLAG_SCOPE]: { [BUFF_KEY]: flagData } }
    }]));
  if (!wrote) return null;

  return {
    key, label: def.label, sign: def.sign, group: def.group,
    rolls, rolled, total: Math.abs(magnitude), stacks: newStacks, max: SMT.buffMaxStacks, perAxis,
    targetName: actor.name, casterName: source?.name ?? actor.name, capped: false
  };
}

// Provoke (p.105): a foe loses 1d10 resistance but gains the same amount to both physical and
// magical power (one non-exploding roll, the "reckless" debuff). Stored as a removable smt-rpg effect.
export async function applyProvoke(actor, { source = null, shared = null, aoeRoll = ruling("aoeBuffRoll") } = {}) {
  if (aoeRoll === "each") shared = null;
  if (!actor) return null;
  if (!canModifyEffects(actor)) {
    ui.notifications.warn(game.i18n.localize("SMT.Warnings.NoPermission"));
    return null;
  }
  return onBuffQueue(actor, () => applyProvokeNow(actor, { source, shared }));
}
async function applyProvokeNow(actor, { source, shared }) {
  // The four-application limit covers every buff and debuff (p.96); Provoke shares it
  // with the debuffs on the axis it lowers (p.105).
  if (stacksOnSharedAxes(actor, PROVOKE_DEF) >= SMT.buffMaxStacks) return { capped: true, targetName: actor.name };
  let amount = shared?.amount;
  if (amount === undefined) {
    let roll = await new Roll("1d10").evaluate();
    if (source) {
      const { settleFateRoll } = await import("./fate.mjs");
      ({roll} = await settleFateRoll(source, roll, { label: game.i18n.localize("SMT.Buff.Provoke"), formula: "1d10" }));
    }
    amount = Math.max(1, Number(roll.total) || 1);
    if (shared) shared.amount = amount;
  }
  const label = game.i18n.localize("SMT.Buff.Provoke");
  if (!await landedOrWarn(actor, () => checkedCreate(actor, "ActiveEffect", [{
    name: `${label} (−${amount} resist / +${amount} power)`,
    img: "icons/svg/downgrade.svg",
    ...effectChanges([
      addChange("system.buffs.resist", -amount),
      addChange("system.buffs.physicalPower", amount),
      addChange("system.buffs.magicalPower", amount)
    ]),
    disabled: false,
    flags: { [FLAG_SCOPE]: { [BUFF_KEY]: { effect: "provoke", group: "provoke", stacks: 1 } } }
  }]))) return null;
  if (CONFIG.SMT.debug) console.log("smt-rpg | Provoke", { caster: source?.name, target: actor.name, amount });
  return { amount, targetName: actor.name };
}

// What a dispel removes. Dekaja removes "all '-kaja' buff spells" and Dekunda "all
// '-nda' debuff spells" (p.101). Fog Breath, War Cry, Debilitate and Provoke lower
// stats too but are not '-nda' spells. The dekundaScope table ruling: "named"
// (default) — only the '-nda' spells; "debuffs" — every debuff but Provoke;
// "provoke" — every debuff, Provoke included.
export const NDA_SPELLS = ["tarunda", "sukunda", "rakunda"];
export function dispelRemoves(data, group, mode = "named") {
  if (!data) return false;
  if (group !== "nda") return data.group === group;
  if (data.effect === "provoke") return mode === "provoke";
  if (data.group !== "nda") return false;
  return mode === "named" ? NDA_SPELLS.includes(data.effect) : true;
}

// Clear every buff/debuff of a group (Dekaja → "kaja", Dekunda → "nda"; p.101).
export async function clearBuffGroup(actor, group, mode = ruling("dekundaScope")) {
  if (!actor) return 0;
  if (!canModifyEffects(actor)) {
    ui.notifications.warn(game.i18n.localize("SMT.Warnings.NoPermission"));
    return 0;
  }
  return onBuffQueue(actor, async () => {
    const ids = actor.effects
      .filter(e => dispelRemoves(e.getFlag(FLAG_SCOPE, BUFF_KEY), group, mode))
      .map(e => e.id);
    if (ids.length && !await landedOrWarn(actor, () => deleteEffects(actor, ids))) return 0;
    return ids.length;
  });
}

export function concentrateEffect(actor) {
  return actor?.effects.find(e => e.getFlag(FLAG_SCOPE, CONCENTRATE_KEY));
}

// Apply/extend a Concentrate bonus for a named action (p.64). Each cast adds one
// bonusPct; naming a different action starts fresh.
export async function applyConcentrate(actor, action) {
  if (!actor) return null;
  if (!canModifyEffects(actor)) {
    ui.notifications.warn(game.i18n.localize("SMT.Warnings.NoPermission"));
    return null;
  }
  const def = SMT.actionEffects.concentrate;
  const receipt = await chargeAction(actor, game.i18n.localize(def.label));
  if (!receipt) return null;
  const bonus = SMT.concentrate.bonusPct;
  const existing = concentrateEffect(actor);
  // Stacks accumulate only on the same named action.
  const heldAction = existing?.getFlag(FLAG_SCOPE, CONCENTRATE_KEY)?.action;
  const sameAction = !heldAction || heldAction === action;
  const priorAmount = sameAction ? magnitudeOf(existing) : 0;
  const amount = priorAmount + bonus;
  const stacks = amount / bonus;

  const changes = [addChange("system.concentrate.amount", amount)];
  // Held from the next round on ("on any round following", p.64), so the cast's round
  // is kept with it; a further cast restarts the wait.
  const flagData = { action, combatId: game.combat?.id ?? null, round: game.combat?.started ? game.combat.round : null };
  const name = `${game.i18n.localize(def.label)} (${action}) +${amount}%`;

  const wrote = await landedOrWarn(actor, () => existing
    ? updateEffect(existing, {
      name, ...effectChanges(changes),
      [`flags.${FLAG_SCOPE}.${CONCENTRATE_KEY}`]: flagData
    })
    : checkedCreate(actor, "ActiveEffect", [{
      name, img: def.icon, ...effectChanges(changes), statuses: [def.statusId], disabled: false,
      flags: { [FLAG_SCOPE]: { [CONCENTRATE_KEY]: flagData } }
    }]));
  if (!wrote) { await refundAction(receipt); return null; }
  return { action, amount, stacks, targetName: actor.name };
}

// A Concentrate bonus is usable in any round after the one it was cast in (p.64).
// Out of combat, or once that combat is gone, there is no round to wait out.
function concentrateReady(effect) {
  const { combatId = null, round = null } = effect.getFlag(FLAG_SCOPE, CONCENTRATE_KEY) ?? {};
  if (round === null || !game.combat?.started || game.combat.id !== combatId) return true;
  return game.combat.round > round;
}

// Spend the Concentrate bonus for an action (whole bonus spent regardless of
// outcome, p.64); nothing consumed if the held action differs. Returns the +%.
export async function consumeConcentrate(actor, action) {
  const effect = concentrateEffect(actor);
  // A disabled setup effect grants nothing and is not spent.
  if (!effect || effect.disabled || !concentrateReady(effect)) return 0;
  const held = effect.getFlag(FLAG_SCOPE, CONCENTRATE_KEY)?.action;
  if (held && action && held !== action) return 0;
  const amount = magnitudeOf(effect);
  // A bonus whose removal was refused is still held, so it is not counted now.
  if (canModifyEffects(actor) && !await landedOrWarn(actor, () => deleteEffects(actor, [effect.id]))) return 0;
  return amount;
}

// Concentrate and Aid both hold a flat +% for one named action (p.64) and both are
// spent by taking it. Consumed through this single call so a future setup action
// cannot end up wired into three of the four sites that need it.
export async function consumeSetupBonuses(actor, action) {
  const concentrate = await consumeConcentrate(actor, action);
  const aid = await consumeAid(actor, action);
  return { total: concentrate + aid, concentrate, aid };
}

export function peekSetupBonuses(actor, action) {
  const concentrate = concentrateEffect(actor);
  const held = concentrate?.getFlag(FLAG_SCOPE, CONCENTRATE_KEY)?.action;
  let total = concentrate && !concentrate.disabled && concentrateReady(concentrate) && (!held || held === action)
    ? magnitudeOf(concentrate) : 0;
  for (const effect of aidEffects(actor)) {
    if (effect.disabled) continue;
    const named = effect.getFlag(FLAG_SCOPE, AID_KEY)?.action;
    if (!named || named === action) total += magnitudeOf(effect);
  }
  return total;
}

// Whether an actor update afflicts it, which costs a held Concentrate or Aid (p.64:
// "any ailments"). Death and Curse are ailments too (p.67), held in their own flags.
export function setupLostOnUpdate(changed) {
  const system = changed?.system ?? {};
  return (system.ailment !== undefined && system.ailment !== "none")
    || system.deathAilment === true || system.curseAilment === true;
}

// Drop a Concentrate bonus when its holder is afflicted (p.64). Aid goes with it —
// p.64 says the same thing about Aid in the same words: "if the target is inflicted
// with any ailments after being aided, the aid effect is lost."
export async function dropConcentrateOnAilment(actor) {
  if (!canModifyEffects(actor)) return;
  for (const effect of [concentrateEffect(actor), ...aidEffects(actor)]) {
    if (effect) await landedOrWarn(actor, () => deleteEffects(actor, [effect.id]));
  }
}

// The relay key for an Aid action name: "basic", "shoot", or the target's skill id.
export function aidActionKey(target, action) {
  if (action === game.i18n.localize("SMT.BasicAttack")) return "basic";
  if (action === game.i18n.localize("SMT.Shoot")) return "shoot";
  return target?.items?.find?.(i => i.type === "skill" && i.name === action)?.id ?? null;
}

// The GM side of aidActionKey: re-reads the name from the target's own documents.
export function aidActionName(target, key) {
  if (key === "basic") return game.i18n.localize("SMT.BasicAttack");
  if (key === "shoot") return target?.system?.hasRangedWeapon ? game.i18n.localize("SMT.Shoot") : null;
  const skill = target?.items?.get?.(key);
  return skill?.type === "skill" && !skill.isPassive ? skill.name : null;
}

// Every Aid effect on this actor. Plural by design: p.64 says "Aiding from multiple
// sources stacks", so each aider leaves its own, unlike Concentrate's single stack.
export function aidEffects(actor) {
  return actor?.effects.filter(e => e.getFlag(FLAG_SCOPE, AID_KEY)) ?? [];
}

// One character aids another (p.64): name a skill the target has, or their basic
// strike, and give +bonusPct to that action's TN. The aider rolls Luck; on a failure
// nothing is applied.
//
// Aid usually names another player's character, whose effects a player cannot write.
// The aider's owner then relays the request to the GM with the named action as an
// enum key or skill id; the GM spends the aider's action and rolls.
export async function applyAid(aider, target, action) {
  if (!aider || !target) return null;
  if (!canModifyEffects(target)) {
    const actionKey = !game.user.isGM && canModifyEffects(aider) ? aidActionKey(target, action) : null;
    if (actionKey) {
      const { getTokenUuid } = await import("./combat.mjs");
      const { runRelayed } = await import("./socket.mjs");
      await runRelayed("aid", {
        actorTokenUuid: getTokenUuid(aider) ?? aider.id,
        targetTokenUuid: getTokenUuid(target) ?? target.id,
        action: actionKey
      });
      return { relayed: true };
    }
    ui.notifications.warn(game.i18n.localize("SMT.Warnings.NoPermission"));
    return null;
  }

  const stat = SMT.aid.checkStat;
  const receipt = await chargeAction(aider, game.i18n.localize(SMT.actionEffects.aid.label));
  if (!receipt) return null;
  const tn = Number(aider.system[`${stat}TN`]) || 0;
  const label = `${game.i18n.localize(SMT.actionEffects.aid.label)} (${action})`;
  const check = await aider.rollPercentile(tn, `${label} — ${aider.name}`, { checkType: "other" });
  if (!check.isSuccess) {
    await postEffectNotice(aider, game.i18n.format("SMT.Aid.Failed", { name: aider.name, target: target.name }));
    return { applied: false };
  }

  const def = SMT.actionEffects.aid;
  const bonus = SMT.aid.bonusPct;
  if (!await landedOrWarn(aider, () => checkedCreate(target, "ActiveEffect", [{
    name: `${game.i18n.localize(def.label)} (${action}) +${bonus}%`,
    img: def.icon,
    ...effectChanges([addChange("system.aid.amount", bonus)]),
    statuses: [def.statusId],
    disabled: false,
    flags: { [FLAG_SCOPE]: { [AID_KEY]: { action, aiderId: aider.id } } }
  }]))) { await refundAction(receipt); return null; }

  await postEffectNotice(aider, game.i18n.format("SMT.Aid.Applied", {
    name: aider.name, target: target.name, action, bonus
  }));
  return { applied: true, action, bonus };
}

// Spend every Aid held for this action (p.64: "Once the named action is taken, all
// aid falls off afterward, regardless of whether the action succeeds or fails").
// Aid named for a different action is untouched. Returns the total +%.
export async function consumeAid(actor, action) {
  const effects = aidEffects(actor);
  if (!effects.length) return 0;

  let amount = 0;
  const spent = [];
  for (const effect of effects) {
    if (effect.disabled) continue;
    const held = effect.getFlag(FLAG_SCOPE, AID_KEY)?.action;
    if (held && action && held !== action) continue;
    amount += magnitudeOf(effect);
    spent.push(effect.id);
  }
  if (spent.length && canModifyEffects(actor)) {
    if (!await landedOrWarn(actor, () => deleteEffects(actor, spent))) return 0;
  }
  return amount;
}

// Combat-end passives (p.110): Life Aid 20% max HP, Mana Aid 20% max MP, Victory Cry
// both in full. Also resets the once-per-combat trackers, since "once per combat" is
// only true if something clears them — Endure's is the one that matters.
export async function applyCombatEndRecovery(actor) {
  if (!actor || !canModifyEffects(actor)) return null;
  const temporary = actor.effects.filter(e => e.getFlag("smt-rpg", "combatTemporary")).map(e => e.id);
  if (temporary.length) await landedOrWarn(actor, () => deleteEffects(actor, temporary));

  const { hpPct, mpPct } = actor.system.combatEndRecoveryPct ?? { hpPct: 0, mpPct: 0 };
  const update = {};
  if (actor.system.endureUsed) update["system.endureUsed"] = false;
  if (actor.system.ailmentSaveFailed) update["system.ailmentSaveFailed"] = false;

  let hpGain = 0;
  let mpGain = 0;
  if (hpPct > 0 && actor.system.hp.value > 0 && !actor.system.deathAilment) {
    const target = Math.min(actor.system.hp.value + Math.floor(actor.system.hp.max * hpPct / 100), actor.system.hp.max);
    hpGain = target - actor.system.hp.value;
    if (hpGain > 0) update["system.hp.value"] = target;
  }
  if (mpPct > 0) {
    const target = Math.min(actor.system.mp.value + Math.floor(actor.system.mp.max * mpPct / 100), actor.system.mp.max);
    mpGain = target - actor.system.mp.value;
    if (mpGain > 0) update["system.mp.value"] = target;
  }

  if (!Object.keys(update).length) return null;
  if (!await landedOrWarn(actor, () => checkedUpdate(actor, update))) return null;

  if (CONFIG.SMT.debug) console.log("smt-rpg | Combat-End Recovery", {
    actor: actor.name, hpPct, mpPct, hpGain, mpGain
  });
  if (hpGain > 0 || mpGain > 0) {
    await postEffectNotice(actor, game.i18n.format("SMT.Passive.CombatEndRecovery", {
      name: actor.name, hp: hpGain, mp: mpGain
    }));
  }
  return { hpGain, mpGain };
}

// Curse mishap (p.67): "Whenever you take any action, there is a 30% chance that
// something bad befalls you. The GM will tell you what happens." Rolled for every
// action through takeActionAilments, and before a dodge in resolveAttack. Posts the
// prompt and stops there — what the mishap IS is the GM's call, so nothing is applied.
export async function rollCurseMishap(actor, { validity } = {}) {
  if (!actor?.system?.curseAilment) return false;
  if (!canModifyEffects(actor)) return false;

  let roll = await new Roll("1d100").evaluate();
  const settled = await settleFateRoll(actor, roll, { formula: "1d100", label: game.i18n.localize("SMT.Ailment.Curse"), validity });
  // An action whose turn ended while this was open does not happen; neither does its mishap.
  if (settled.expired) return false;
  ({ roll } = settled);
  const mishap = roll.total <= SMT.curse.mishapPct;

  if (CONFIG.SMT.debug) console.log("smt-rpg | Curse Mishap", {
    actor: actor.name, pct: SMT.curse.mishapPct, roll: roll.total, mishap
  });
  if (!mishap) return false;

  await ChatMessage.create({
    speaker: ChatMessage.getSpeaker({ actor }),
    content: `<div class="smt-roll effect-notice"><p>${formatText("SMT.Curse.Mishap", { name: actor.name })}</p></div>`,
    rolls: [roll]
  });
  return true;
}

// Poison drain (p.66): a poisoned actor loses poison.die HP per non-reactive
// action. No-op if not poisoned. Call once at the start of such an action.
// validity: the action's turn. A prompt answered after it ended spends no Fate and takes no HP.
export async function applyPoisonDrain(actor, { validity } = {}) {
  if (!actor || actor.system.ailment !== "poison") return null;
  if (!canModifyEffects(actor)) return null;

  let roll = await new Roll(SMT.poison.die).evaluate();
  const settled = await settleFateRoll(actor, roll, { formula: SMT.poison.die, label: game.i18n.localize("SMT.Ailment.Poison"), validity });
  if (settled.expired) return null;
  ({ roll } = settled);
  const damage = Math.max(0, Math.floor(Number(roll.total) || 0));
  const newHp = Math.max(0, actor.system.hp.value - damage);
  if (!await landedOrWarn(actor, () => checkedUpdate(actor, { "system.hp.value": newHp, ...(newHp <= 0 ? { "system.deathAilment": true } : {}) }))) return null;

  if (CONFIG.SMT.debug) console.log("smt-rpg | Poison Action Drain", {
    actor: actor.name, damage, newHp
  });

  const content = `<div class="smt-roll effect-notice"><p>${formatText("SMT.Poison.Drain", { name: actor.name, damage })}</p></div>`;
  await ChatMessage.create({
    speaker: ChatMessage.getSpeaker({ actor }),
    content,
    rolls: [roll]
  });
  return { damage, newHp };
}

// The ailments that key on taking an action (p.66-67), in one order for every kind
// of action: Poison's HP loss for a non-reactive action, Curse's mishap chance, then
// Panic's chance to replace the action. Returns false when the action does not go
// ahead because the actor is down or Panic took its place. Poison's per-action loss
// is its combat clock; outside combat it drains per Kagutsuchi phase instead (p.66),
// which advanceKagutsuchi applies.
// turnKey: the combat turn the action belongs to. Prompts answered after it ended spend
// no Fate, and the action stops. So does an actor who can no longer act once a prompt
// is answered (down, Death, an ailment that forfeits the turn, Defenseless).
export async function takeActionAilments(actor, { reaction = false, turnKey = "" } = {}) {
  const validity = turnKey ? { turnKey } : null;
  const live = () => !turnKey || combatTurnKey() === turnKey;
  // The turn is checked by live(); canAct's reaction form leaves out whose turn it is.
  const able = () => actor.system.hp.value > 0 && (typeof actor.canAct !== "function" || actor.canAct({ reaction: true }));
  if (!live()) return false;
  if (!reaction && game.combat?.started) await applyPoisonDrain(actor, { validity });
  if (!live() || !able()) return false;
  await rollCurseMishap(actor, { validity });
  if (!live() || !able()) return false;
  if (actor.system.ailment === "panic" && await resolvePanicAction(actor, { validity })) return false;
  return live() && able();
}

// Sleep restores up to (regenStat + level) HP and MP (p.66). Each pool gains what it
// has room for; a pool with no room is not written, and a turn that restores nothing
// says only that the actor sleeps.
export async function applySleepRegen(actor) {
  const stat = SMT.sleep.regenStat;
  const amount = (Number(actor.system[`${stat}Total`]) || 0) + (Number(actor.system.level) || 0);
  const hpBefore = actor.system.hp.value;
  const mpBefore = actor.system.mp.value;
  const healed = regenerate(hpBefore, actor.system.hp.max, amount) - hpBefore;
  const recovered = regenerate(mpBefore, actor.system.mp.max, amount) - mpBefore;
  if (healed === 0 && recovered === 0) {
    await postEffectNotice(actor, game.i18n.format("SMT.Sleep.NoRegen", { name: actor.name }));
    return;
  }
  const changes = {};
  if (healed) changes["system.hp.value"] = hpBefore + healed;
  if (recovered) changes["system.mp.value"] = mpBefore + recovered;
  if (!await landedOrWarn(actor, () => checkedUpdate(actor, changes))) return;
  await postEffectNotice(actor, game.i18n.format("SMT.Sleep.Regen", { name: actor.name, healed, recovered }));
}

// Resolve start-of-turn ailment effects (p.66-68): auto-recovery, sleep regen,
// panic, then can't-act forfeit, in that order.
const combatTurnKey = () => {
  const c = game.combat;
  return c?.started ? `${c.id}:${c.round}:${c.turn}` : "";
};

export async function processAilmentTurnStart(actor) {
  if (!actor || actor.system.hp.value <= 0 || actor.system.deathAilment) return;
  let ailment = actor.system.ailment ?? "none";
  if (ailment === "none") return;
  if (!canModifyEffects(actor)) return;

  let label = game.i18n.localize(SMT.ailments[ailment] ?? ailment);

  // Freeze/Shock: the free recovery is owed only once a save has already been failed
  // (p.66, p.68). On the first turn start the plan is "save", so the forfeit below is
  // what happens if that save misses — which is the turn the ailment is supposed to cost.
  if (turnStartPlan(ailment, { saveFailed: !!actor.system.ailmentSaveFailed }) === "autoRecover") {
    if (await landedOrWarn(actor, () => checkedUpdate(actor, { "system.ailment": "none", "system.ailmentSaveFailed": false }))) {
      await postEffectNotice(actor, game.i18n.format("SMT.Ailment.Recovered", { name: actor.name, ailment: label }));
    }
    return;
  }

  // The optional save comes at the start of the turn (p.69), before the ailment costs
  // anything: a character who recovers neither forfeits the turn nor sleeps through it.
  // The prompt can wait on a player; if the turn moves on meanwhile, this turn's
  // effects are over and none of them land late.
  const turnKey = combatTurnKey();
  await offerAilmentSave(actor);
  if (combatTurnKey() !== turnKey) return;
  ailment = actor.system.ailment ?? "none";
  if (ailment === "none" || actor.system.hp.value <= 0 || actor.system.deathAilment) return;
  label = game.i18n.localize(SMT.ailments[ailment] ?? ailment);

  // Sleep regen: up to (regenStat + level) HP and MP each turn (p.66).
  if (ailment === "sleep") await applySleepRegen(actor);

  // Panic: chance to act randomly off the table (p.67).
  if (ailment === "panic") return; // rolled for each attempted action, including press actions

  // Incapacitating ailments forfeit the turn (p.66, p.68).
  if (SMT.cannotActAilments.includes(ailment)) {
    await postEffectNotice(actor, game.i18n.format("SMT.Ailment.CannotAct", { name: actor.name, ailment: label }));
  }
}

// Panic turn (p.67): chancePct% to roll panic.die off the table, post it, and
// apply its `inflicts` ailment; otherwise act normally.
export async function resolvePanicAction(actor, { validity } = {}) {
  if (actor.system.ailment !== "panic") return false;
  let chanceRoll = await new Roll("1d100").evaluate();
  const chance = await settleFateRoll(actor, chanceRoll, { formula: "1d100", label: game.i18n.localize("SMT.Ailment.Panic"), validity });
  // An expired turn takes no Panic action and spends no more Fate.
  if (chance.expired) return true;
  ({ roll: chanceRoll } = chance);
  if (chanceRoll.total > SMT.panic.chancePct) {
    await postEffectNotice(actor, game.i18n.format("SMT.Panic.Steady", { name: actor.name }));
    return false;
  }

  let roll = await new Roll(SMT.panic.die).evaluate();
  const table = await settleFateRoll(actor, roll, { formula: SMT.panic.die, label: game.i18n.localize("SMT.Ailment.Panic"), validity });
  if (table.expired) return true;
  ({ roll } = table);
  const entry = SMT.panic.table.find(e => roll.total >= e.min && roll.total <= e.max)
    ?? SMT.panic.table[SMT.panic.table.length - 1];
  const effectText = game.i18n.localize(entry.label);

  const content = `<div class="smt-roll effect-notice"><p>${formatText("SMT.Panic.Acts", { name: actor.name, effect: effectText })}</p></div>`;
  await ChatMessage.create({
    speaker: ChatMessage.getSpeaker({ actor }),
    content,
    rolls: [roll]
  });

  // The table's sleep result (p.67) inflicts Sleep on the panicker.
  if (entry.inflicts) {
    await landedOrWarn(actor, () => checkedUpdate(actor, { "system.ailment": entry.inflicts, "system.ailmentSaveFailed": false }));
  }
  if (roll.total <= 2) {
    if (actor.system.macca > 0) await landedOrWarn(actor, () => checkedUpdate(actor, { "system.macca": actor.system.macca - Math.floor(actor.system.macca / 10) }));
    else {
      const cheapest = actor.items.filter(i => i.type === "skill" && i.system.skillType !== "passive" && i.system.cost?.resource !== "none")
        .sort((a,b) => a.system.cost.value - b.system.cost.value)[0];
      if (cheapest) {
        const c = cheapest.system.cost;
        await landedOrWarn(actor, () => checkedUpdate(actor, { [`system.${c.resource}.value`]: Math.max(0, actor.system[c.resource].value - c.value) }));
      }
    }
  } else if (roll.total >= 5 && roll.total <= 6) {
    const { resolvePanicNegotiation } = await import("./negotiation.mjs");
    await resolvePanicNegotiation(actor);
  }
  return true;
}

// Whether an ailment accepts a start-of-turn save (p.69, p.68 Save column). Pure;
// reads only SMT.ailmentSave.eligible (Charm/Restrain/Sleep/Panic). Exported so the
// sheet (which control to show) and the tests share one definition.
export function isSaveEligibleAilment(ailment) {
  return SMT.ailmentSave.eligible.includes(ailment);
}

// The start-of-turn save is optional (p.69: "you may choose to make a save"), and a
// fumbled one costs HP, MP and a Curse (p.58), so it is offered before it is rolled.
// The character's player answers through a user query, as Fate prompts do; with no
// player to reach, the client running the turn (the GM's, for an NPC) decides.
export const SAVE_CHOICE_QUERY = "smt-rpg.saveChoice";
const SAVE_CHOICES = ["save", "decline"];
const SAVE_CHOICE_TIMEOUT = 5 * 60 * 1000;

async function saveChoiceDialog({ title, content }) {
  const DialogV2 = foundry.applications.api?.DialogV2;
  if (!DialogV2?.wait) return "decline";
  return DialogV2.wait({ window: { title }, content, close: () => "decline", buttons: [
    { action: "save", label: game.i18n.localize("SMT.Save.Make"), default: true },
    { action: "decline", label: game.i18n.localize("SMT.Save.Decline") }
  ] }).catch(() => "decline");
}

// The query handler, run on the player's client. Only the known choices come back.
export async function answerSaveChoice(data) {
  if (typeof data?.content !== "string") return "decline";
  const choice = await saveChoiceDialog({ title: String(data.title ?? ""), content: data.content });
  return SAVE_CHOICES.includes(choice) ? choice : "decline";
}

export async function offerAilmentSave(actor) {
  const ailment = actor?.system?.ailment ?? "none";
  if (ailment === "none" || !isSaveEligibleAilment(ailment) || !canModifyEffects(actor)) return null;
  if (game.combat?.started && !sameActor(game.combat.combatant?.actor, actor)) return null;
  // The answer can come minutes later; a save chosen after this turn ended rolls nothing.
  const turnKey = combatTurnKey();
  const prompt = {
    title: game.i18n.localize("SMT.Save.Title"),
    content: `<p>${formatText("SMT.Save.Offer", { name: actor.name, ailment: game.i18n.localize(SMT.ailments[ailment] ?? ailment) })}</p>`
  };
  let choice = null;
  const owner = fateChoiceOwner(actor);
  if (owner) {
    try { choice = await owner.query(SAVE_CHOICE_QUERY, prompt, { timeout: SAVE_CHOICE_TIMEOUT }); }
    catch (_error) { /* the player could not be reached: decide here */ }
  }
  if (!SAVE_CHOICES.includes(choice)) choice = await saveChoiceDialog(prompt);
  if (combatTurnKey() !== turnKey) return null;
  return choice === "save" ? attemptAilmentSave(actor, { turnKey, ailment }) : null;
}

// Start-of-turn save against the common ailment (p.69): a percentile check on the save
// stat's TN (Vitality, via the shared saveTN) through evaluatePercentile; clears the slot
// on success. One attempt per turn, locked on "<combatId>:<round>:<actorId>". Posts a card.
export async function attemptAilmentSave(actor, { turnKey = combatTurnKey() || undefined, ailment: offeredFor } = {}) {
  if (!actor) return null;
  // A save belongs to its turn (p.69) and to the ailment it was offered for: once that
  // turn or combat is over, or the ailment is cured or replaced, it changes nothing.
  const offered = offeredFor ?? actor.system.ailment ?? "none";
  // A dead character takes no action (p.67), a save included.
  const alive = () => !actor.system.deathAilment && (Number(actor.system.hp?.value) || 0) > 0;
  const current = () => (turnKey === undefined || combatTurnKey() === turnKey) && (actor.system.ailment ?? "none") === offered && alive();
  const ailment = actor.system.ailment ?? "none";
  if (ailment === "none" || !isSaveEligibleAilment(ailment) || !alive()) return null;
  if (!canModifyEffects(actor)) {
    ui.notifications.warn(game.i18n.localize("SMT.Warnings.NoPermission"));
    return null;
  }
  // The once-per-turn lock lives on the active GM's client, where the turn-start save is
  // also rolled; any other client hands its save to that one.
  const { relayRoute, runRelayed } = await import("./socket.mjs");
  if (relayRoute({ isGM: !!game.user?.isGM, hasActiveGM: !!game.users?.activeGM,
    isActiveGM: game.users?.activeGM?.isSelf === true }) === "emit") {
    const { getTokenUuid } = await import("./combat.mjs");
    return runRelayed("ailmentSave", { actorTokenUuid: getTokenUuid(actor) ?? actor.id, turnKey: turnKey ?? "", ailment: offered });
  }

  // One save per turn (p.69). No active combat -> no lock (a free out-of-combat attempt).
  // Keyed by uuid so two unlinked tokens of one actor keep separate locks.
  const roundPrefix = game.combat ? `${game.combat.id}:${game.combat.round}:` : null;
  const lockKey = roundPrefix ? `${roundPrefix}${actor.uuid ?? actor.id}` : null;
  // Locks only matter for the current round; earlier ones are retired here so the
  // set does not grow for the length of the session.
  if (roundPrefix) for (const key of _saveLocks) if (!key.startsWith(roundPrefix)) _saveLocks.delete(key);
  if (game.combat?.started && !sameActor(game.combat.combatant?.actor, actor)) return null;
  if (lockKey !== null && (_saveLocks.has(lockKey) || actor.system.actionLedger?.saveKey === lockKey)) {
    warnActing(actor, "SMT.Save.AlreadyTried");
    return null;
  }
  if (lockKey !== null) {
    _saveLocks.add(lockKey);
    // A save never rolled is still owed: a failed lock write releases the lock.
    try { await checkedUpdate(actor, { "system.actionLedger.saveKey": lockKey }); }
    catch (error) {
      _saveLocks.delete(lockKey);
      if (!(error instanceof WriteRefused)) throw error;
      warnActing(actor, "SMT.Write.Refused"); return null;
    }
  }
  if (!current()) return null;

  let tn = Number(actor.system.saveTN) || 0;
  let roll = await new Roll("1d100").evaluate();
  const { settleFateRoll } = await import("./fate.mjs");
  const settled = await settleFateRoll(actor, roll, { label: game.i18n.localize("SMT.SaveTN"), tn, stillValid: current,
    validity: { turnKey: turnKey ?? "", actorUuid: actor.uuid ?? "", ailment: offered } });
  ({ roll, tn } = settled);
  // A Fate prompt can also outlast the turn: nothing lands, and no Fate is spent.
  if (settled.expired || !current()) return null;
  const result = roll.total;
  const evaluated = evaluatePercentile(result, tn, { cursed: !!actor.system.curseAilment });
  const recovered = evaluated.isSuccess;
  const label = game.i18n.localize(SMT.ailments[ailment] ?? ailment);

  if (CONFIG.SMT.debug) console.log("smt-rpg | Ailment Save", {
    actor: actor.name, ailment, tn, roll: result, recovered
  });

  // A failed save is remembered only for the two ailments the book gives a free
  // recovery to; for everyone else it would just be dead state (p.68).
  // A result the actor refused is reported instead of announced.
  let update = {};
  if (recovered) {
    update = { "system.ailment": "none", "system.ailmentSaveFailed": false };
  } else {
    if (SMT.autoRecoverAtTurnStart.includes(ailment)) update["system.ailmentSaveFailed"] = true;

    // p.58 Fumble Effect Chart: a fumbled save keeps the ailment and halves HP and MP.
    if (evaluated.isFumble) {
      update["system.curseAilment"] = true;
      const halved = fumbledSaveResources({ hp: actor.system.hp.value, mp: actor.system.mp.value });
      update["system.hp.value"] = halved.hp;
      update["system.mp.value"] = halved.mp;
    }
  }
  if (Object.keys(update).length && !await landedOrWarn(actor, () => checkedUpdate(actor, update))) return null;
  if (!recovered && evaluated.isFumble) {
    await postEffectNotice(actor, game.i18n.format("SMT.Save.FumbleHalved", {
      name: actor.name, hp: update["system.hp.value"], mp: update["system.mp.value"]
    }));
  }

  const content = await foundry.applications.handlebars.renderTemplate(
    "systems/smt-rpg/templates/chat/ailment-save.hbs",
    {
      name: actor.name,
      ailmentLabel: label,
      statLabel: game.i18n.localize(SMT.stats[SMT.ailmentSave.stat] ?? SMT.ailmentSave.stat),
      tn: displayTn(tn),
      roll: result,
      outcomeText: game.i18n.localize(evaluated.outcomeKey),
      cssClass: evaluated.cssClass,
      recovered
    }
  );
  await ChatMessage.create({
    speaker: ChatMessage.getSpeaker({ actor }),
    content,
    rolls: [roll]
  });

  return { recovered, roll: result, tn };
}

export function defendEffect(actor) {
  return actor?.effects.find(e => e.getFlag(FLAG_SCOPE, DEFEND_KEY));
}

// Apply +defend.dodgeBonus until the actor's next turn (p.64). Does not stack.
export async function applyDefend(actor) {
  if (!actor) return null;
  if (!canModifyEffects(actor)) {
    ui.notifications.warn(game.i18n.localize("SMT.Warnings.NoPermission"));
    return null;
  }
  const def = SMT.actionEffects.defend;
  const receipt = await chargeAction(actor, game.i18n.localize(def.label));
  if (!receipt) return null;
  const bonus = SMT.defend.dodgeBonus;
  const existing = defendEffect(actor);
  const changes = [addChange("system.defend.amount", bonus)];
  const name = `${game.i18n.localize(def.label)} +${bonus}%`;
  if (!existing && !await landedOrWarn(actor, () => checkedCreate(actor, "ActiveEffect", [{
    name, img: def.icon, ...effectChanges(changes), statuses: [def.statusId], disabled: false,
    flags: { [FLAG_SCOPE]: { [DEFEND_KEY]: true } }
  }]))) { await refundAction(receipt); return null; }
  return { amount: bonus, targetName: actor.name };
}

// Remove Defend at the actor's turn start — it lasts only until then (p.64).
export async function clearDefend(actor) {
  const effect = defendEffect(actor);
  if (effect && canModifyEffects(actor)) await landedOrWarn(actor, () => deleteEffects(actor, [effect.id]));
}

// -------------------------------------------------- defenseless (p.71, ambush)

export function defenselessEffect(actor) {
  return actor?.effects.find(e => e.getFlag(FLAG_SCOPE, DEFENSELESS_KEY));
}

// p.71: "During the first round of combat, characters on the side being ambushed are
// considered to be defenseless right up until they act for the first time. While
// defenseless, characters cannot take any actions, dodging included."
//
// Read AS: it ends when their first turn arrives. Taken literally the sentence is
// circular — you are defenseless until you act, and while defenseless you cannot act,
// which would never end. The only reading that terminates is that the initiative order
// reaching you is the moment, and it is also the one that matches what the rule is for:
// being ambushed means the enemy acts before you can respond, so what it actually costs
// you is the dodge against everything that lands before your first turn. That is why
// this clears in the same turn-start hook as Defend.
export async function applyDefenseless(actor) {
  if (!actor || !canModifyEffects(actor)) return null;
  if (defenselessEffect(actor)) return null;

  const def = SMT.defenseless;
  if (!await landedOrWarn(actor, () => checkedCreate(actor, "ActiveEffect", [{
    name: game.i18n.localize(def.label), img: def.icon, disabled: false,
    statuses: [def.statusId],
    flags: { [FLAG_SCOPE]: { [DEFENSELESS_KEY]: true } }
  }]))) return null;
  return { targetName: actor.name };
}

export async function clearDefenseless(actor) {
  const effect = defenselessEffect(actor);
  if (effect && canModifyEffects(actor)) await landedOrWarn(actor, () => deleteEffects(actor, [effect.id]));
}

// End-of-combat recovery for the ailments that only last the fight (p.66-67).
export async function clearCombatEndAilments(actor) {
  if (!actor || !SMT.combatEndAilments.includes(actor.system?.ailment) || !canModifyEffects(actor)) return false;
  return landedOrWarn(actor, () => checkedUpdate(actor, { "system.ailment": "none", "system.ailmentSaveFailed": false }));
}

// ------------------------------------------------------------- barriers (p.101)

export function barrierEffect(actor, kind) {
  return actor?.effects.find(e => e.getFlag(FLAG_SCOPE, BARRIER_KEY)?.kind === kind);
}

// Raise a barrier on one ally (p.101). Re-casting refreshes rather than stacking: the
// printed sentences describe a state ("all allies Repel Phys"), not a magnitude, so
// there is nothing for a second copy to add. Refreshing IS the useful behaviour —
// Makarakarn cast again on the last round should carry the ally another round.
export async function applyBarrier(actor, kind, { round = null } = {}) {
  const def = SMT.barriers[kind];
  if (!actor || !def) return null;
  if (!canModifyEffects(actor)) {
    ui.notifications.warn(game.i18n.localize("SMT.Warnings.NoPermission"));
    return null;
  }

  const data = {
    kind,
    expiresAfterRound: barrierExpiry(kind, round),
    charges: def.charges
  };
  const name = game.i18n.localize(def.label);
  const existing = barrierEffect(actor, kind);

  // No `changes`: an affinity is a string on a nested schema field, which no add or
  // Override mode can reach usefully. The fold happens in derived data off this flag.
  const wrote = await landedOrWarn(actor, () => existing
    ? checkedUpdate(existing, { [`flags.${FLAG_SCOPE}.${BARRIER_KEY}`]: data })
    : checkedCreate(actor, "ActiveEffect", [{
      name, img: def.icon, disabled: false,
      flags: { [FLAG_SCOPE]: { [BARRIER_KEY]: data } }
    }]));
  if (!wrote) return null;

  if (SMT.debug) console.log("smt-rpg | Barrier raised", { actor: actor.name, ...data });
  return { kind, label: def.label, targetName: actor.name, ...data };
}

// Spend one charge after a barrier nullified a hit (p.101: Tetraja "returns to their
// normal affinity" once used). Called from the damage pipeline, which is the only place
// that can see both the base rating and the resolved one. No-op for the -karn pair,
// whose clock is rounds.
export async function consumeBarrierCharge(actor, { baseRating, effectiveRating } = {}) {
  if (!actor || !canModifyEffects(actor)) return null;

  for (const effect of actor.effects) {
    const data = effect.getFlag(FLAG_SCOPE, BARRIER_KEY);
    if (!data?.kind) continue;
    if (!barrierConsumed({ kind: data.kind, baseRating, effectiveRating })) continue;

    const charges = Math.max(0, (Number(data.charges) || 0) - 1);
    // At zero the effect is deleted rather than left disabled: a spent barrier that
    // still shows on the token reads as protection the ally does not have.
    // A charge the barrier refused to spend is not announced as spent.
    const spent = await landedOrWarn(actor, () => charges > 0
      ? checkedUpdate(effect, { [`flags.${FLAG_SCOPE}.${BARRIER_KEY}.charges`]: charges })
      : deleteEffects(actor, [effect.id]));
    if (!spent) return null;

    await postEffectNotice(actor, game.i18n.format("SMT.Barrier.Spent", {
      name: actor.name, barrier: game.i18n.localize(SMT.barriers[data.kind].label)
    }));
    return { kind: data.kind, charges };
  }
  return null;
}

// p.101 gives Tetraja a spent-charge lifetime, independent of encounters. Combat
// end retires only the round-clocked barriers; explicit removal can clear all.
export async function clearBarriers(actor, { timedOnly = false } = {}) {
  if (!actor || !canModifyEffects(actor)) return 0;
  const ids = actor.effects.filter(e => {
    const barrier = e.getFlag(FLAG_SCOPE, BARRIER_KEY);
    return barrier && (!timedOnly || Number.isFinite(SMT.barriers[barrier.kind]?.rounds));
  }).map(e => e.id);
  if (ids.length && !await landedOrWarn(actor, () => deleteEffects(actor, ids))) return 0;
  return ids.length;
}

// Retire round-clocked barriers whose last round has passed (p.101). Round-boundary
// housekeeping only — derived data already stops reading an expired barrier, so this
// removes the token icon rather than the effect.
export async function expireBarriers(actor, round) {
  if (!actor || !canModifyEffects(actor)) return 0;
  const ids = [];
  for (const effect of actor.effects) {
    const data = effect.getFlag(FLAG_SCOPE, BARRIER_KEY);
    if (data?.kind && !barrierActive(data, round)) ids.push(effect.id);
  }
  // not read back: derived data already ignores an expired barrier; a refusal leaves only its icon, retried next round
  if (ids.length) await actor.deleteEmbeddedDocuments("ActiveEffect", ids);
  return ids.length;
}

export async function postBuffCard(caster, summary) {
  if (!summary) return;
  const content = await foundry.applications.handlebars.renderTemplate(
    "systems/smt-rpg/templates/chat/buff-result.hbs",
    {
      label: game.i18n.localize(summary.label),
      targetName: summary.targetName,
      isBuff: summary.sign > 0,
      rolls: summary.rolls,
      rolled: summary.rolled,
      total: summary.total,
      stacks: summary.stacks,
      max: summary.max,
      capped: summary.capped
    }
  );
  await ChatMessage.create({
    speaker: ChatMessage.getSpeaker({ actor: caster }),
    content
  });
}

// text must be already localized.
// text is plain text (names included); it is escaped here, at the HTML boundary.
export async function postEffectNotice(actor, text) {
  const content = `<div class="smt-roll effect-notice"><p>${htmlText(text)}</p></div>`;
  await ChatMessage.create({
    speaker: ChatMessage.getSpeaker({ actor }),
    content
  });
}

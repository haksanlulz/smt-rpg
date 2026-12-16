// Equipment slots, requirements and reserve ammunition (p.114,118).
import { guardFormValidity } from "./dialog-validity.mjs";
import { warnActing } from "./notify.mjs";
// p.34: "Fiends cannot hold onto Gear." Lang key when an actor of this type may not hold
// an item of this type, else null. Demons carry gear without equipping it (p.114).
export const gearHoldRefusal = (actorType, itemType) =>
  actorType === "fiend" && itemType === "gear" ? "SMT.Gear.FiendCannotHold" : null;
// Embedded item rows a new fiend may not hold, for document creation paths.
export const heldItemsAllowed = (actorType, items = []) =>
  items.filter(item => !gearHoldRefusal(actorType, item?.type));
const isWeapon = item => item.system.gearType?.startsWith("weapon-");
export function armorSlots(item) {
  return String(item.system.slot ?? "").toLowerCase().split(/[\/,+]/).map(s => s.trim()).filter(Boolean);
}
export function gearConflicts(a, b) {
  if (isWeapon(a) && isWeapon(b)) return true;
  const slots = armorSlots(a);
  return slots.some(slot => armorSlots(b).includes(slot));
}
export function gearAllowed(actor, item) {
  return actor.type === "human" && item.type === "gear"
    && (actor.system.strengthTotal ?? actor.system.strength) >= (item.system.minStrength ?? 0)
    && actor.system.level >= (item.system.minLevel ?? 0)
    && (actor.system.influence ?? 0) >= (item.system.minInfluence ?? 0);
}
// Invalid legacy/manual loadouts never stack multiple weapons or overlapping armor.
export function effectiveEquipment(actor) {
  const chosen = [];
  for (const item of actor.items.filter(item => item.type === "gear" && item.system.equipped)) {
    if (gearAllowed(actor, item) && !chosen.some(prior => gearConflicts(prior, item))) chosen.push(item);
  }
  return chosen;
}
// Social gear (p.118): Frost Hood and Manikin Clothes give "+10% when negotiating with"
// their species. A numbered copy ("Manikin 2") is still that species, and a human
// of the Manikin subclass (p.47) is a Manikin.
const speciesOf = actor => String(actor?.system?.species || actor?.flags?.["smt-rpg"]?.sourceStatblock?.name || actor?.name || "")
  .normalize("NFKD").replace(/\p{Diacritic}/gu, "").trim().toLowerCase();
export function negotiationGearBonus(talker, target) {
  if (!talker || !target || talker.type !== "human") return 0;
  const species = speciesOf(target);
  let bonus = 0;
  for (const item of effectiveEquipment(talker)) {
    const key = String(item.system.negotiationSpecies ?? "").trim().toLowerCase();
    const value = Number(item.system.negotiationBonus) || 0;
    if (!key || value <= 0) continue;
    const matches = species === key || species.startsWith(`${key} `)
      || (target.type === "human" && String(target.system?.subclass ?? "").toLowerCase() === key);
    if (matches) bonus += value;
  }
  return bonus;
}
// Reload and Gear Change pay an action and rewrite inventory (p.114). Like a skill's
// payment they run on the active GM's client, which holds the action lock and the
// inventory queue; any other client asks it and waits for its answer.
async function onActiveGM(actor, action, data, run) {
  const { relayRoute, runRelayedAwait } = await import("./socket.mjs");
  const route = relayRoute({ isGM: !!game.user?.isGM, hasActiveGM: !!game.users?.activeGM,
    isActiveGM: game.users?.activeGM?.isSelf === true });
  if (route === "local") return run();
  if (route === "blocked") { warnActing(actor, "SMT.Warnings.NoActiveGM"); return false; }
  const { getTokenUuid } = await import("./combat.mjs");
  return runRelayedAwait(action, { actorTokenUuid: getTokenUuid(actor) ?? actor.id, ...data });
}
// The rows of `changes` that landed, restored to `prior`; then the refused write is reported.
async function writeItemsOrRestore(actor, changes) {
  const { landed, WriteRefused } = await import("./write-check.mjs");
  const prior = changes.map(change => Object.fromEntries(Object.keys(change)
    .map(key => [key, key === "_id" ? change._id : foundry.utils.deepClone(key.split(".").reduce((v, k) => v?.[k], actor.items.get(change._id)))])));
  const held = () => changes.filter(change => {
    const item = actor.items.get(change._id);
    return item && landed(item, Object.fromEntries(Object.entries(change).filter(([key]) => key !== "_id")));
  });
  let error = null;
  // not read back: each row is confirmed by held() below and the landed ones restored
  try { await actor.updateEmbeddedDocuments("Item", changes); }
  catch (caught) { error = caught; }
  const done = held();
  if (!error && done.length === changes.length) return true;
  const undo = prior.filter(row => done.some(change => change._id === row._id));
  // not read back: rollback of a refused gear change, which the caller reports; a failure is logged
  if (undo.length) await actor.updateEmbeddedDocuments("Item", undo).catch(failure => console.error("smt-rpg | gear restore failed", failure));
  if (error && !(error instanceof WriteRefused)) throw error;
  return false;
}
export async function equipGear(actor, item, equipped = !item.system.equipped, { creation = false } = {}) {
  if (equipped && !gearAllowed(actor, item)) {
    warnActing(actor, "SMT.Gear.Requirements");
    return false;
  }
  if (item.type !== "gear") return false;
  if (creation) return executeGearChange(actor, item.id, equipped, { creation });
  return onActiveGM(actor, "gearChange", { itemId: item.id, kind: equipped ? "equip" : "unequip" },
    () => executeGearChange(actor, item.id, equipped));
}
// On the active GM: the action is paid before the inventory queue is taken (paying can
// resolve Panic, whose gift takes that queue), and the gear is read again inside it.
export async function executeGearChange(actor, itemId, equipped, { creation = false } = {}) {
  const item = actor?.items.get(itemId);
  if (item?.type !== "gear") return false;
  if (equipped && !gearAllowed(actor, item)) { warnActing(actor, "SMT.Gear.Requirements"); return false; }
  const { chargeAction, refundAction, participantsGone, withInventoryTransaction } = await import("./inventory-transfer.mjs");
  const { currentTurnKey } = await import("./combat-sequence.mjs");
  const origin = currentTurnKey();
  // Putting a weapon away is free; anything else is the Change Equipment action.
  const free = creation || (isWeapon(item) && !equipped);
  if (!creation && free && !actor.canAct()) return false;
  const receipt = free ? null : await chargeAction(actor, game.i18n.localize("SMT.Gear.Change"));
  if (!free && !receipt) return false;
  return withInventoryTransaction(async () => {
    const current = actor.items.get(itemId);
    const gone = creation ? null : participantsGone(origin, [actor]);
    if (gone || current?.type !== "gear" || (equipped && !gearAllowed(actor, current))) {
      await refundAction(receipt);
      if (gone) warnActing(actor, gone);
      return false;
    }
    const updates = [{ _id: current.id, "system.equipped": equipped }];
    if (equipped) for (const other of actor.items.filter(other => other.id !== current.id && other.type === "gear"
      && other.system.equipped && gearConflicts(other, current))) updates.push({ _id: other.id, "system.equipped": false });
    try {
      if (await writeItemsOrRestore(actor, updates)) return true;
    } catch (error) { await refundAction(receipt); throw error; }
    await refundAction(receipt);
    warnActing(actor, "SMT.Write.Refused"); return false;
  });
}
export async function reloadWeapon(actor, weapon) {
  if (actor.type !== "human" || weapon?.system.gearType !== "weapon-ranged" || !weapon.system.equipped) return false;
  return onActiveGM(actor, "reloadWeapon", { itemId: weapon.id }, () => executeReload(actor, weapon.id));
}
const ammoReserves = actor => actor.items.filter(item => item.type === "consumable" && item.system.consumableType === "ammo" && item.system.quantity > 0);
// Ammunition a reload would move now; a reason key when it cannot.
function reloadNeed(actor, weapon) {
  if (actor.type !== "human" || weapon?.system.gearType !== "weapon-ranged" || !weapon.system.equipped) return { reason: null };
  const needed = Math.max(0, weapon.system.ammo.max - weapon.system.ammo.value);
  if (!needed) return { reason: "SMT.Reload.Full" };
  const reserves = ammoReserves(actor);
  const available = reserves.reduce((sum, item) => sum + item.system.quantity, 0);
  if (!available) return { reason: "SMT.Warnings.NoAmmo" };
  return { loaded: Math.min(needed, available), reserves };
}
function reloadRefusal(actor, reason) {
  if (reason === "SMT.Reload.Full") ui.notifications.info(game.i18n.localize(reason));
  else if (reason) warnActing(actor, reason);
}
// On the active GM. The gun and its reserves are read again once the action is paid and
// the inventory queue is held, so two reloads at once cannot both fill from one count.
// Both halves land or neither does; a refused write gives the action back.
export async function executeReload(actor, weaponId) {
  const first = reloadNeed(actor, actor?.items.get(weaponId));
  if (!first.loaded) { reloadRefusal(actor, first.reason); return false; }
  const { chargeAction, refundAction, participantsGone, withInventoryTransaction } = await import("./inventory-transfer.mjs");
  const { currentTurnKey } = await import("./combat-sequence.mjs");
  const origin = currentTurnKey();
  const receipt = await chargeAction(actor, game.i18n.localize("SMT.Reload.Label"));
  if (!receipt) return false;
  return withInventoryTransaction(async () => {
    const gone = participantsGone(origin, [actor]);
    if (gone) { await refundAction(receipt); warnActing(actor, gone); return false; }
    const weapon = actor.items.get(weaponId), need = reloadNeed(actor, weapon);
    if (!need.loaded) { await refundAction(receipt); reloadRefusal(actor, need.reason); return false; }
    let remaining = need.loaded;
    const changes = [{ _id: weapon.id, "system.ammo.value": weapon.system.ammo.value + need.loaded }];
    for (const item of need.reserves) {
      const used = Math.min(remaining, item.system.quantity);
      if (used) changes.push({ _id: item.id, "system.quantity": item.system.quantity - used });
      remaining -= used;
    }
    try {
      if (await writeItemsOrRestore(actor, changes)) return need.loaded;
    } catch (error) { await refundAction(receipt); throw error; }
    await refundAction(receipt);
    warnActing(actor, "SMT.Write.Refused"); return false;
  });
}

export async function shootWeapon(actor, { mode } = {}) {
  const weapon = effectiveEquipment(actor).find(item => item.system.gearType === "weapon-ranged");
  if (!weapon) return null;
  const { chooseValue } = await import("./character-creation.mjs");
  if (mode === undefined && weapon.system.fireMode !== "single") mode = await chooseValue("SMT.Gear.FireMode", [
    { value: "single", label: game.i18n.localize("SMT.Gear.Single") },
    { value: weapon.system.fireMode, label: game.i18n.localize(`SMT.Gear.${weapon.system.fireMode}`) }
  ]);
  if (mode === null) return null;
  mode ??= "single";
  if (!["single", weapon.system.fireMode].includes(mode)) return null;
  const ammoCost = mode === "all" ? weapon.system.burstAmmo : 1;
  if (weapon.system.ammo.value < ammoCost) { warnActing(actor, "SMT.Warnings.NoAmmo"); return null; }
  const { resolveTargets, applyStunHitCap, payAction } = await import("./combat.mjs");
  const targetsString = mode === "all" ? "All Foes" : mode === "two" ? "2" : "1";
  const { validateAttackTargets } = await import("./tactical-grid.mjs");
  const targets = validateAttackTargets(actor, resolveTargets(actor, targetsString), { kind: "ranged" });
  if (!targets.length) { warnActing(actor, "SMT.Warnings.NoTargets"); return null; }
  const label = game.i18n.localize("SMT.Shoot");
  if (!await actor.spendAction({ label, dryRun: true })) return null;
  const { consumeSetupBonuses, peekSetupBonuses } = await import("./effects.mjs");
  const setup = peekSetupBonuses(actor, label);
  const tn = applyStunHitCap(actor, actor.system.rangedWeapon.tn + setup);
  const { startAttackSequence, prepareAttackPlan } = await import("./combat-sequence.mjs");
  // Planning Fate is paid in the action's own write, so a refused action keeps it. The
  // payment runs on the active GM's client, like a skill's.
  const plan = await prepareAttackPlan(actor, tn, { label, pay: options => payAction(actor, { label, ...options }) });
  if (!plan) return null;
  await consumeSetupBonuses(actor, label);
  return startAttackSequence({ actor, targets, targetsString, label, tn: plan.tn, parts: plan.parts, turnKey: plan.turnKey,
    weaponId: weapon.id, ammoCost, basePower: actor.system.rangedWeapon.power, hasPowerRoll: true,
    element: "phys", isPhysical: true, itemMode: true, extraDice: "" });
}

// Grenade multi-action planner. Grenades use Agility for their checks (p.114);
// ordinary items may not multi-action at all (v1.2 p.114).
export async function promptItemMultiAction(actor, item) {
  const { canUseFate } = await import("./fate.mjs");
  const { applyStunHitCap } = await import("./combat.mjs");
  const attack = item.system.attackPower > 0 || (!!item.system.attackElement && item.system.attackElement !== "none");
  const grenadeTN = attack ? applyStunHitCap(actor, actor.system.agilityTN) : actor.system.agilityTN;
  return foundry.applications.api.DialogV2.prompt({
    render: guardFormValidity,
    window: { title: game.i18n.localize("SMT.MultiAction.Title") },
    content: `<p>${game.i18n.localize("SMT.ItemMulti.GrenadeRule")}</p>`
      + `<p>${game.i18n.localize(CONFIG.SMT.stats.agility)}: ${grenadeTN}%</p>`
      + `<label>${game.i18n.localize("SMT.Combat.FateCount")}<input type="number" name="predivisionFate" min="0" max="${canUseFate(actor) ? Math.floor((actor.system.fatePoints?.value ?? 0) / CONFIG.SMT.fate.cost) : 0}" value="0"></label>`
      + `<label>${game.i18n.localize("SMT.ItemMulti.Count")}<input type="number" name="parts" min="1" max="3" value="1"></label>`,
    ok: { label: game.i18n.localize("SMT.MultiAction.Confirm"), callback: (event, button) => ({
      parts: Number(button.form.elements.parts.value),
      predivisionFate: Number(button.form.elements.predivisionFate.value)
    }) }
  }).catch(() => null);
}

export async function setMagatamaIngested(actor, item, ingested) {
  if (!["fiend", "human"].includes(actor.type) || item.type !== "magatama") return false;
  if (actor.type === "human" && !ingested) return false;
  if (game.combat?.started && game.combat.combatants.some(c => c.actor?.id === actor.id)) {
    ui.notifications.warn(game.i18n.localize("SMT.Warnings.MagatamaInCombat")); return false;
  }
  // A human who ingests a Magatama becomes a fiend (p.46).
  if (actor.type === "human") {
    const { becomeFiend } = await import("./class-change.mjs");
    return becomeFiend(actor, item);
  }
  const current = actor.items.filter(other => other.type === "magatama"
    && (other.system.ingested || other.id === actor.system.activeMagatama));
  if (ingested && !current.some(other => other.id === item.id) && current.length >= CONFIG.SMT.magatama.maxIngested) {
    ui.notifications.warn(game.i18n.localize("SMT.Magatama.IngestedCap")); return false;
  }
  const { checkedUpdate, WriteRefused } = await import("./write-check.mjs");
  const was = item.system.ingested;
  try {
    await checkedUpdate(item, { "system.ingested": ingested });
    if (!ingested && actor.system.activeMagatama === item.id) {
      // The Magatama set aside stays ingested while it is still the active one.
      try { await checkedUpdate(actor, { "system.activeMagatama": "" }); }
      catch (error) { await checkedUpdate(item, { "system.ingested": was }).catch(undo => console.error("smt-rpg | magatama rollback", undo)); throw error; }
    }
  } catch (error) {
    if (!(error instanceof WriteRefused)) throw error;
    warnActing(actor, "SMT.Write.Refused"); return false;
  }
  return true;
}

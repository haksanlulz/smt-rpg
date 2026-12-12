// Equipment slots, requirements and reserve ammunition (p.114,118).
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
export async function equipGear(actor, item, equipped = !item.system.equipped, { creation = false } = {}) {
  if (equipped && !gearAllowed(actor, item)) {
    ui.notifications.warn(game.i18n.localize("SMT.Gear.Requirements"));
    return false;
  }
  if (item.type !== "gear") return false;
  if (!creation && !(isWeapon(item) && !equipped)
    && !await actor.spendAction({ label: game.i18n.localize("SMT.Gear.Change") })) return false;
  if (!creation && isWeapon(item) && !equipped && !actor.canAct()) return false;
  const updates = [{ _id: item.id, "system.equipped": equipped }];
  if (equipped) for (const other of actor.items.filter(other => other.id !== item.id && other.type === "gear"
    && other.system.equipped && gearConflicts(other, item))) updates.push({ _id: other.id, "system.equipped": false });
  await actor.updateEmbeddedDocuments("Item", updates);
  return true;
}
export async function reloadWeapon(actor, weapon) {
  if (actor.type !== "human" || weapon?.system.gearType !== "weapon-ranged" || !weapon.system.equipped) return false;
  const needed = Math.max(0, weapon.system.ammo.max - weapon.system.ammo.value);
  if (!needed) { ui.notifications.info(game.i18n.localize("SMT.Reload.Full")); return false; }
  const reserves = actor.items.filter(item => item.type === "consumable" && item.system.consumableType === "ammo" && item.system.quantity > 0);
  const available = reserves.reduce((sum, item) => sum + item.system.quantity, 0);
  if (!available) { ui.notifications.warn(game.i18n.localize("SMT.Warnings.NoAmmo")); return false; }
  if (!await actor.spendAction({ label: game.i18n.localize("SMT.Reload.Label") })) return false;
  const loaded = Math.min(needed, available);
  let remaining = loaded;
  const changes = [{ _id: weapon.id, "system.ammo.value": weapon.system.ammo.value + loaded }];
  for (const item of reserves) {
    const used = Math.min(remaining, item.system.quantity);
    if (used) changes.push({ _id: item.id, "system.quantity": item.system.quantity - used });
    remaining -= used;
  }
  await actor.updateEmbeddedDocuments("Item", changes);
  return loaded;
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
  if (weapon.system.ammo.value < ammoCost) { ui.notifications.warn(game.i18n.localize("SMT.Warnings.NoAmmo")); return null; }
  const { resolveTargets, applyStunHitCap } = await import("./combat.mjs");
  const targetsString = mode === "all" ? "All Foes" : mode === "two" ? "2" : "1";
  const { validateAttackTargets } = await import("./tactical-grid.mjs");
  const targets = validateAttackTargets(actor, resolveTargets(actor, targetsString), { kind: "ranged" });
  if (!targets.length) { ui.notifications.warn(game.i18n.localize("SMT.Warnings.NoTargets")); return null; }
  const label = game.i18n.localize("SMT.Shoot");
  if (!await actor.spendAction({ label, dryRun: true })) return null;
  const { consumeSetupBonuses, peekSetupBonuses } = await import("./effects.mjs");
  const setup = peekSetupBonuses(actor, label);
  const tn = applyStunHitCap(actor, actor.system.rangedWeapon.tn + setup);
  const { startAttackSequence, prepareAttackPlan } = await import("./combat-sequence.mjs");
  const plan = await prepareAttackPlan(actor, tn, { label });
  if (!plan || !await actor.spendAction({ label })) return null;
  await consumeSetupBonuses(actor, label);
  return startAttackSequence({ actor, targets, targetsString, label, tn: plan.tn, parts: plan.parts,
    weaponId: weapon.id, ammoCost, basePower: actor.system.rangedWeapon.power, hasPowerRoll: true,
    element: "phys", isPhysical: true, itemMode: true, extraDice: "" });
}

// p.114 permits item multi-actions but gives no ordinary-item eligibility TN.
// Only the GM supplies that missing ruling; grenades explicitly use Agility.
export async function promptItemMultiAction(actor, item) {
  const { canUseFate } = await import("./fate.mjs");
  const grenade = item.system.consumableType === "grenade";
  const { applyStunHitCap } = await import("./combat.mjs");
  const attack = item.system.attackPower > 0 || (!!item.system.attackElement && item.system.attackElement !== "none");
  const grenadeTN = attack ? applyStunHitCap(actor, actor.system.agilityTN) : actor.system.agilityTN;
  return foundry.applications.api.DialogV2.prompt({
    window: { title: game.i18n.localize("SMT.MultiAction.Title") },
    content: `<p>${game.i18n.localize(grenade ? "SMT.ItemMulti.GrenadeRule" : "SMT.ItemMulti.Rule")}</p>`
      + (grenade ? `<p>${game.i18n.localize(CONFIG.SMT.stats.agility)}: ${grenadeTN}%</p>`
        : game.user.isGM ? `<label>${game.i18n.localize("SMT.ItemMulti.GMTN")}<input type="number" name="eligibilityTN" min="0" required></label>` : "")
      + `<label>${game.i18n.localize("SMT.Combat.FateCount")}<input type="number" name="predivisionFate" min="0" max="${canUseFate(actor) ? Math.floor((actor.system.fatePoints?.value ?? 0) / CONFIG.SMT.fate.cost) : 0}" value="0"></label>`
      + `<label>${game.i18n.localize("SMT.ItemMulti.Count")}<input type="number" name="parts" min="1" max="3" value="1"></label>`,
    ok: { label: game.i18n.localize("SMT.MultiAction.Confirm"), callback: (event, button) => ({
      parts: Number(button.form.elements.parts.value),
      eligibilityTN: button.form.elements.eligibilityTN?.value.trim() ? Number(button.form.elements.eligibilityTN.value) : null,
      predivisionFate: Number(button.form.elements.predivisionFate.value)
    }) }
  }).catch(() => null);
}

export async function promptItemEligibilityTN(item) {
  if (!game.user.isGM) return null;
  return foundry.applications.api.DialogV2.prompt({
    window: { title: item.name },
    content: `<p>${game.i18n.localize("SMT.ItemMulti.Rule")}</p><label>${game.i18n.localize("SMT.ItemMulti.GMTN")}<input type="number" name="tn" min="0" required></label>`,
    ok: { label: game.i18n.localize("SMT.MultiAction.Confirm"), callback: (_event, button) => button.form.elements.tn.value.trim() ? Number(button.form.elements.tn.value) : null }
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
  await item.update({ "system.ingested": ingested });
  if (!ingested && actor.system.activeMagatama === item.id) await actor.update({ "system.activeMagatama": "" });
  return true;
}

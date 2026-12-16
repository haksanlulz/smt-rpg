// p.69: one party bonus drop after combat, separate from each foe's normal loot.
// The corrected printings fix the 2-10 result (tier "rock") to a Life Stone; a 1 or a
// Lucky Find critical is a high value item of the GM's choice.
import { chooseValue } from "./character-creation.mjs";
import { resolvePassiveEffect } from "./passives.mjs";
import { deliverRewardLoot, resolveLootPayloads, rewardRecipients, sanitizeDropName } from "./rewards.mjs";
import { gearHoldRefusal } from "./gear.mjs";
import { checkedSetFlag } from "./write-check.mjs";

const scope = "smt-rpg";
const stateKey = "rewardBonusDrop";
const resolving = new Map();
const loc = key => game.i18n.localize(key);

export function gmBonusTier(roll) {
  if (roll === 1) return "high";
  return roll >= 2 && roll <= 10 ? "rock" : "none";
}

function hasLuckyFind(actor) {
  return actor.system.hp.value > 0 && !actor.system.deathAilment
    && [...actor.items.values()].some(i => i.type === "skill"
      && resolvePassiveEffect(i, CONFIG.SMT.passiveEffects)?.id === "luckyFind");
}

const LIFE_STONE = "Life Stone";

async function chooseAward(tier, recipients, preferred) {
  const esc = foundry.utils.escapeHTML;
  const options = recipients.map(a => `<option value="${esc(a.uuid)}" ${a.uuid === preferred ? "selected" : ""}>${esc(a.name)}</option>`).join("");
  const fixed = tier === "rock";
  return foundry.applications.api.DialogV2.wait({
    window: { title: loc(fixed ? "SMT.Rewards.DropRock" : "SMT.Rewards.DropHigh") },
    content: `${fixed ? "" : `<label>${loc("SMT.Rewards.DropName")}<input name="itemName" maxlength="100"></label>`}
      <label>${loc("SMT.Rewards.DropRecipient")}<select name="recipient">${options}</select></label>`,
    buttons: [
      { action: "award", label: loc("SMT.Creation.Choose"), default: true, callback: (_event, button) => ({
        name: fixed ? LIFE_STONE : sanitizeDropName(button.form.elements.namedItem("itemName").value),
        recipient: button.form.elements.namedItem("recipient").value
      }) },
      { action: "skip", label: loc("SMT.Rewards.SkipBonus"), callback: () => ({ skip: true }) }
    ], close: () => null
  });
}

// Store the result on the GM's roll message as well as the Combat. A rejected
// Combat write after publishing the roll can then be retried without a new roll.
function publishedRoll(combat) {
  return game.messages.find(m => m.author?.isGM && m.flags?.[scope]?.bonusDropRoll?.combatId === combat.id)
    ?.flags[scope].bonusDropRoll;
}

async function makeRoll(combat, recipients) {
  const candidates = recipients.filter(hasLuckyFind);
  let finder = candidates[0];
  if (candidates.length > 1) {
    const uuid = await chooseValue("SMT.Rewards.Finder", candidates.map(a => ({ value: a.uuid, label: a.name })));
    finder = candidates.find(a => a.uuid === uuid);
    if (!finder) return null;
  }
  const record = (roll, tier) => ({ combatId: combat.id, roll, tier, finder: finder?.uuid ?? "" });
  if (finder) {
    const result = await finder.rollPercentile(finder.system.luckTN, loc("SMT.Rewards.Bonus"), {
      resultFlags: (roll, check) => ({ [scope]: { bonusDropRoll: record(roll,
        check.isCritical ? "high" : check.isSuccess ? "rock" : "none") } })
    });
    return record(result.result, result.isCritical ? "high" : result.isSuccess ? "rock" : "none");
  }
  const roll = await new Roll("1d100").evaluate();
  const outcome = record(roll.total, gmBonusTier(roll.total));
  await roll.toMessage({ flavor: loc("SMT.Rewards.Bonus"), flags: { [scope]: { bonusDropRoll: outcome } } });
  return outcome;
}

export function hasPendingBonusDrop(combat) {
  if (!combat?.started) return false;
  const state = combat.getFlag(scope, stateKey);
  return state ? !state.done : !!publishedRoll(combat);
}

async function resolve(combat) {
  const recipients = rewardRecipients(combat);
  let state = combat.getFlag(scope, stateKey);
  if (state?.done) return true;
  if (!state) {
    state = publishedRoll(combat);
    if (!state && !recipients.length) return true;
    state ??= await makeRoll(combat, recipients);
    if (!state) return false;
    state = { ...state, done: state.tier === "none" };
    await checkedSetFlag(combat, scope, stateKey, state);
    if (state.done) { ui.notifications.info(loc("SMT.Rewards.DropNone")); return true; }
  }
  if (!state.item) {
    const choice = await chooseAward(state.tier, recipients, state.finder);
    if (choice?.skip) {
      await checkedSetFlag(combat, scope, stateKey, { ...state, done: true, skipped: true });
      return true;
    }
    if (!choice?.name || !recipients.some(a => a.uuid === choice.recipient)) {
      ui.notifications.info(loc("SMT.Rewards.DropLater")); return false;
    }
    const name = state.tier === "rock" ? LIFE_STONE : choice.name;
    // A Life Stone heals (p.69): only a defined one is handed out, never a bare name.
    const [item] = await resolveLootPayloads([name], { requireDefined: name === LIFE_STONE });
    if (!item) { ui.notifications.warn(loc(name === LIFE_STONE ? "SMT.Rewards.MissingLifeStone" : "SMT.Rewards.MissingRock")); return false; }
    // p.34: a fiend cannot hold Gear; the award stays open for another choice.
    const holder = recipients.find(a => a.uuid === choice.recipient);
    if (gearHoldRefusal(holder?.type, item.type)) { ui.notifications.warn(loc("SMT.Rewards.FiendGear")); return false; }
    state = { ...state, item, recipient: choice.recipient };
    await checkedSetFlag(combat, scope, stateKey, state);
  }
  const actor = recipients.find(a => a.uuid === state.recipient) ?? fromUuidSync(state.recipient);
  if (!actor) {
    const skip = await foundry.applications.api.DialogV2.confirm({
      window: { title: loc("SMT.Rewards.Bonus") }, content: loc("SMT.Rewards.MissingHolder"), defaultYes: false
    });
    if (skip) await checkedSetFlag(combat, scope, stateKey, { ...state, done: true, skipped: true });
    return !!skip;
  }
  await deliverRewardLoot(actor, `bonus-${combat.id}`, [state.item]);
  await checkedSetFlag(combat, scope, stateKey, { ...state, done: true });
  ui.notifications.info(game.i18n.format("SMT.Rewards.DropReceived", { actor: actor.name, item: state.item.name }));
  return true;
}

export function grantCombatBonus(combat) {
  if (!game.user.isGM || !combat?.started) return Promise.resolve(true);
  if (combat.getFlag(scope, stateKey)?.done) return Promise.resolve(true);
  const primary = game.users?.activeGM;
  if (primary && primary.id !== game.user.id) {
    // The active GM rolls and awards it, so a second GM ending the fight asks it
    // to and waits for its answer instead of leaving the combat stuck.
    ui.notifications.info(game.i18n.format("SMT.Rewards.PrimaryGM", { name: primary.name }));
    return import("./socket.mjs").then(({ runOnActiveGM }) => runOnActiveGM("grantBonus", { combatId: combat.id }));
  }
  if (!resolving.has(combat.id)) {
    resolving.set(combat.id, resolve(combat).finally(() => resolving.delete(combat.id)));
  }
  return resolving.get(combat.id);
}

export async function finishCombatBonus(combat, { autoGrant }) {
  if (resolving.has(combat.id)) return resolving.get(combat.id);
  if (!autoGrant && !hasPendingBonusDrop(combat)) return true;
  return grantCombatBonus(combat);
}

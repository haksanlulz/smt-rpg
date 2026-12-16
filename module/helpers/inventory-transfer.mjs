// Giving items (p.114) and optional throwing/pickup (p.115).
// The GM serializes inventory writes, including requests from different players.
import { getTokenUuid } from "./combat.mjs";
import { noticeCount, runRelayed, runRelayedAwait } from "./socket.mjs";
import { gearHoldRefusal } from "./gear.mjs";
import { withInventoryTransaction } from "./inventory-queue.mjs";
import { checkedCreate, checkedDelete, checkedSetFlag, checkedUpdate, WriteRefused } from "./write-check.mjs";
import { warnActing } from "./notify.mjs";
import { currentTurnKey } from "./combat-sequence.mjs";
import { chargeAction, refundAction } from "./action-charge.mjs";

// Failed document writes must not consume the receiving/pickup action.
export { chargeAction, refundAction };
export { withInventoryTransaction };
const clone = structuredClone;
// Named with the character acting, a warning also reaches its player: a give or pickup
// a player asked for runs on the active GM's client (notify.mjs).
const warn = (key, actor = null) => actor ? warnActing(actor, key) : ui.notifications.warn(game.i18n.localize(key));
const token = actor => actor?.token ?? actor?.getActiveTokens?.()[0]?.document;
const actorRef = actor => getTokenUuid(actor) ?? actor.id;
export const groundItems = scene => clone(scene?.getFlag("smt-rpg", "droppedItems") ?? []);
export const itemQuantity = item => item?.type === "consumable" ? item.system.quantity : 1;
export function transferableItem(actor, item, quantity = 1) {
  return !!item && ["gear", "consumable", "magatama"].includes(item.type)
    && Number.isInteger(quantity) && quantity > 0 && quantity <= itemQuantity(item)
    && !item.system.equipped && !item.system.ingested && actor.system.activeMagatama !== item.id;
}
export function transferItemData(item, quantity) {
  const data = item.toObject(); delete data._id; delete data.ownership; delete data.folder;
  if (item.type === "consumable") data.system.quantity = quantity;
  return data;
}
// Foundry refuses a write a hook vetoes by returning without it; a removal that did not
// land throws, so no caller counts it as paid or handed over.
export async function removeItemQuantity(actor, item, quantity) {
  const left = itemQuantity(item) - quantity;
  try {
    if (left <= 0) await checkedDelete(actor, "Item", [item.id]);
    else await checkedUpdate(item, { "system.quantity": left });
  } catch (error) {
    if (error instanceof WriteRefused) throw new Error(game.i18n.localize("SMT.Inventory.NotRemoved"));
    throw error;
  }
}
async function undoCreated(actor, items) {
  // not read back: rollback of a failed transfer the caller reports; a refusal here cannot itself be undone
  if (items?.length) await actor.deleteEmbeddedDocuments("Item", items.map(item => item.id));
}
// A request that waited for the queue still belongs to the turn it was paid in, and its
// participants must still be able to take part. Lang key when it may not go ahead.
export function participantsGone(origin, actors) {
  if (currentTurnKey() !== origin) return "SMT.Combat.ActionTurnPassed";
  return actors.every(actor => actor.canAct({ reaction: true })) ? null : "SMT.Warnings.ActionUnavailable";
}
// The inventory has already moved: a failed notice is reported as that alone.
async function notice(actor, key, data) {
  const esc = foundry.utils.escapeHTML ?? (value => String(value));
  try {
    await ChatMessage.create({ speaker: ChatMessage.getSpeaker({ actor }),
      content: `<p>${esc(game.i18n.format(key, data))}</p>` });
  } catch (error) {
    console.error("smt-rpg | inventory notice failed", error);
    warn("SMT.Inventory.NoticeFailed", actor);
  }
}

// Only ids and the player's selection cross the relay; all documents and counts
// are re-read on the GM. A receiver may be owned by another player.
// A client that is not the active GM waits for its answer, so a refusal there
// reaches the user who asked, unless the GM's client already sent it the reason.
async function relayInventory(action, data) {
  const gm = game.users?.activeGM;
  if (!gm || gm.isSelf === true) return runRelayed(action, data);
  const seen = noticeCount();
  const done = await runRelayedAwait(action, data);
  if (!done && noticeCount() === seen) warn("SMT.Inventory.NotDone");
  return done;
}

export async function transferItem({ giver, receiver, itemId, quantity = 1, kind = "give" }) {
  if (!giver || !receiver || (!game.user.isGM && !giver.isOwner)) return false;
  return relayInventory("transferItem", { actorTokenUuid: actorRef(giver), targetTokenUuid: actorRef(receiver),
    itemId, quantity, kind });
}

// Paying the receiving or pickup action can resolve Panic, whose talk gift takes the
// inventory queue; the catch roll can wait on Fate. Both happen before the queue is
// taken, and the inventory is read again inside it. A request that finds it changed
// gives its action back.
export async function executeItemTransfer({ giver, receiver, itemId, quantity = 1, kind = "give" }) {
  if (!game.user.isGM) return false;
  const item = giver?.items.get(itemId), scene = token(receiver)?.parent ?? globalThis.canvas?.scene;
  if (!giver || !receiver || giver.id === receiver.id || receiver.type === "npc"
      || !["give", "throw"].includes(kind) || !transferableItem(giver, item, quantity)) {
    warn("SMT.Inventory.InvalidTransfer", giver); return false;
  }
  const refusal = gearHoldRefusal(receiver.type, item.type);
  if (refusal) { warn(refusal, giver); return false; }
  if (!giver.canAct({ reaction: true })) return false;
  if (kind === "throw" && !scene) { warn("SMT.Inventory.NoScene", giver); return false; }
  const label = game.i18n.localize("SMT.Inventory.Receive");
  if (kind === "give" && !await receiver.spendAction({ label, dryRun: true })) return false;
  if (kind === "throw" && !receiver.canAct({ reaction: true })) return false;
  const fingerprint = JSON.stringify(item.toObject()), origin = currentTurnKey();
  let caught = true;
  if (kind === "throw") {
    const check = await receiver.rollPercentile(receiver.system.agilityTN, game.i18n.localize("SMT.Inventory.Catch"),
      { checkType: "other", ...(origin ? { validity: { turnKey: origin } } : {}) });
    if (check.expired) return false;
    caught = check.isSuccess;
  }
  const receipt = kind === "give" ? await chargeAction(receiver, label) : null;
  if (kind === "give" && !receipt) return false;
  return withInventoryTransaction(async () => {
    // Fate decisions, the action's ailments and earlier requests can leave this one
    // waiting: refuse stale inventory.
    const current = giver.items.get(itemId);
    if (!current || JSON.stringify(current.toObject()) !== fingerprint || !transferableItem(giver, current, quantity)) {
      await refundAction(receipt);
      warn("SMT.Inventory.Changed", giver); return false;
    }
    const gone = participantsGone(origin, [giver, receiver]);
    if (gone) { await refundAction(receipt); warn(gone, giver); return false; }
    const data = transferItemData(current, quantity), previousGround = groundItems(scene);
    const priorCatch = receiver.system.catchFailedRound ?? "";
    let created = [], dropped = false, marked = false;
    try {
      // The giver's stock leaves only once its copy is held by the receiver or the ground.
      if (caught) created = await checkedCreate(receiver, "Item", [data]);
      else {
        const position = token(receiver);
        dropped = true;
        await checkedSetFlag(scene, "smt-rpg", "droppedItems", [...previousGround, {
          id: foundry.utils.randomID(), itemData: data, x: position?.x ?? null, y: position?.y ?? null
        }]);
        // p.115: the missed catcher cannot act for the rest of the round. The mark is
        // part of the throw, so a refused mark undoes it.
        if (game.combat?.started) {
          marked = true;
          await checkedUpdate(receiver, { "system.catchFailedRound": `${game.combat.id}:${game.combat.round}` });
        }
      }
      await removeItemQuantity(giver, current, quantity);
    } catch (error) {
      await undoCreated(receiver, created);
      // not read back: rollback of a failed throw, reported below; a refusal here cannot itself be undone
      if (dropped) await scene.setFlag("smt-rpg", "droppedItems", previousGround).catch(() => {});
      // not read back: rollback of a failed throw, reported below; a refusal here cannot itself be undone
      if (marked) await receiver.update({ "system.catchFailedRound": priorCatch }).catch(() => {});
      await refundAction(receipt);
      console.error("smt-rpg | item transfer rolled back", error);
      warn("SMT.Inventory.Failed", giver); return false;
    }
    await notice(giver, caught ? "SMT.Inventory.Transferred" : "SMT.Inventory.Dropped", {
      giver: giver.name, receiver: receiver.name, item: item.name, quantity
    });
    return true;
  });
}

export async function pickupItem({ actor, scene = globalThis.canvas?.scene, groundId }) {
  if (!actor || !scene || (!game.user.isGM && !actor.isOwner)) return false;
  return relayInventory("pickupItem", { actorTokenUuid: actorRef(actor), sceneId: scene.id, groundId });
}
export async function executePickup({ actor, scene, groundId }) {
  if (!game.user.isGM) return false;
  const here = () => !(token(actor)?.parent && token(actor).parent.id !== scene.id);
  const seen = groundItems(scene).find(row => row.id === groundId);
  if (!actor || !scene || !seen || !here()) return false;
  const refusal = gearHoldRefusal(actor.type, seen.itemData?.type);
  if (refusal) { warn(refusal, actor); return false; }
  const origin = currentTurnKey();
  const receipt = await chargeAction(actor, game.i18n.localize("SMT.Inventory.Pickup"));
  if (!receipt) return false;
  return withInventoryTransaction(async () => {
    // Someone else may have picked it up while this action was paid for.
    const prior = groundItems(scene), row = prior.find(row => row.id === groundId);
    if (!row || !here()) { await refundAction(receipt); return false; }
    const gone = participantsGone(origin, [actor]);
    if (gone) { await refundAction(receipt); warn(gone, actor); return false; }
    let created = [];
    try {
      // Both halves must land: a copy with the row still down could be picked up again.
      created = await checkedCreate(actor, "Item", [clone(row.itemData)]);
      await checkedSetFlag(scene, "smt-rpg", "droppedItems", prior.filter(item => item.id !== groundId));
    } catch (error) {
      await undoCreated(actor, created);
      // not read back: rollback of a failed pickup, reported below; a refusal here cannot itself be undone
      if (!groundItems(scene).some(item => item.id === groundId)) await scene.setFlag("smt-rpg", "droppedItems", prior).catch(() => {});
      await refundAction(receipt);
      console.error("smt-rpg | pickup rolled back", error);
      warn("SMT.Inventory.Failed", actor); return false;
    }
    await notice(actor, "SMT.Inventory.PickedUp", { name: actor.name, item: row.itemData.name });
    return true;
  });
}

export async function showTransferDialog(giver, itemId) {
  const item = giver.items.get(itemId);
  if (!transferableItem(giver, item)) { warn("SMT.Inventory.InvalidTransfer"); return; }
  const { activePartyActors } = await import("./party.mjs");
  const party = new Set(activePartyActors().map(actor => actor.id));
  const recipients = game.actors.filter(actor => actor.id !== giver.id && actor.type !== "npc"
    && !gearHoldRefusal(actor.type, item.type)
    && (party.has(actor.id) || actor.hasPlayerOwner || actor.getFlag("smt-rpg", "characterInitialized")));
  if (!recipients.length) { warn("SMT.Inventory.NoRecipient"); return; }
  const esc = foundry.utils.escapeHTML;
  const choice = await foundry.applications.api.DialogV2.prompt({
    window: { title: game.i18n.localize("SMT.Inventory.Transfer") },
    content: `<p>${esc(game.i18n.localize("SMT.Inventory.TransferRule"))}</p>`
      + `<label>${game.i18n.localize("SMT.Inventory.Recipient")}<select name="recipient">${recipients.map(actor => `<option value="${actor.id}">${esc(actor.name)}</option>`).join("")}</select></label>`
      + `<label>${game.i18n.localize("SMT.Quantity")}<input type="number" name="quantity" value="1" min="1" max="${itemQuantity(item)}" step="1"></label>`
      + `<label><input type="checkbox" name="throwItem">${game.i18n.localize("SMT.Inventory.Throw")}</label>`,
    ok: { label: game.i18n.localize("SMT.Inventory.Transfer"), callback: (event, button) => ({
      receiver: button.form.elements.recipient.value, quantity: Number(button.form.elements.quantity.value),
      kind: button.form.elements.throwItem.checked ? "throw" : "give"
    }) }
  }).catch(() => null);
  if (choice) return transferItem({ giver, receiver: game.actors.get(choice.receiver), itemId, quantity: choice.quantity, kind: choice.kind });
}
export async function showPickupDialog(actor) {
  const scene = token(actor)?.parent ?? globalThis.canvas?.scene, rows = groundItems(scene);
  if (!rows.length) { warn("SMT.Inventory.NoGroundItems"); return; }
  const { chooseValue } = await import("./character-creation.mjs");
  const groundId = await chooseValue("SMT.Inventory.Pickup", rows.map(row => ({ value: row.id,
    label: `${row.itemData.name} ×${row.itemData.system.quantity ?? 1}` })));
  if (groundId) return pickupItem({ actor, scene, groundId });
}

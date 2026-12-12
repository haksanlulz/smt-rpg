// Giving items (p.114) and optional throwing/pickup (p.115).
// The GM serializes inventory writes, including requests from different players.
import { getTokenUuid } from "./combat.mjs";
import { runRelayed } from "./socket.mjs";
import { gearHoldRefusal } from "./gear.mjs";

let pending = Promise.resolve();
export function withInventoryTransaction(fn) {
  const job = pending.then(fn);
  pending = job.catch(() => {});
  return job;
}
const clone = structuredClone;
const warn = key => ui.notifications.warn(game.i18n.localize(key));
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
export async function removeItemQuantity(actor, item, quantity) {
  if (quantity === itemQuantity(item)) await actor.deleteEmbeddedDocuments("Item", [item.id]);
  else await item.update({ "system.quantity": itemQuantity(item) - quantity });
}
async function undoCreated(actor, items) {
  if (items?.length) await actor.deleteEmbeddedDocuments("Item", items.map(item => item.id));
}
async function chargeAction(actor, label) {
  const before = clone(actor.system.actionLedger ?? {});
  if (!await actor.spendAction({ label })) return null;
  return { actor, before, after: clone(actor.system.actionLedger ?? {}) };
}
// Failed document writes must not consume the receiving/pickup action. Refund
// only this charge in its original turn; never restore an entire actor snapshot
// over later actions, movement, a changed turn, or unrelated resource changes.
async function refundAction(receipt) {
  if (!receipt) return;
  const { actor, before, after } = receipt, current = actor.system.actionLedger ?? {};
  if (!after.key || current.key !== after.key) return;
  const charge = (after.spent ?? 0) - (before.key === after.key ? before.spent ?? 0 : 0);
  if (charge <= 0 || (current.spent ?? 0) < charge) return;
  const remaining = current.spent - charge;
  const changes = { "system.actionLedger.spent": remaining };
  if (!remaining && current.actedRound === after.actedRound && before.actedRound !== after.actedRound) {
    if (before.actedRound === undefined) changes["system.actionLedger.-=actedRound"] = null;
    else changes["system.actionLedger.actedRound"] = before.actedRound;
  }
  await actor.update(changes);
}
async function notice(actor, key, data) {
  const esc = foundry.utils.escapeHTML ?? (value => String(value));
  await ChatMessage.create({ speaker: ChatMessage.getSpeaker({ actor }),
    content: `<p>${esc(game.i18n.format(key, data))}</p>` });
}

// Only ids and the player's selection cross the relay; all documents and counts
// are re-read on the GM. A receiver may be owned by another player.
export async function transferItem({ giver, receiver, itemId, quantity = 1, kind = "give" }) {
  if (!giver || !receiver || (!game.user.isGM && !giver.isOwner)) return false;
  return runRelayed("transferItem", { actorTokenUuid: actorRef(giver), targetTokenUuid: actorRef(receiver),
    itemId, quantity, kind });
}

export async function executeItemTransfer({ giver, receiver, itemId, quantity = 1, kind = "give" }) {
  if (!game.user.isGM) return false;
  return withInventoryTransaction(async () => {
    const item = giver?.items.get(itemId), scene = token(receiver)?.parent ?? globalThis.canvas?.scene;
    if (!giver || !receiver || giver.id === receiver.id || receiver.type === "npc"
        || !["give", "throw"].includes(kind) || !transferableItem(giver, item, quantity)) {
      warn("SMT.Inventory.InvalidTransfer"); return false;
    }
    const refusal = gearHoldRefusal(receiver.type, item.type);
    if (refusal) { warn(refusal); return false; }
    if (!giver.canAct({ reaction: true })) return false;
    if (kind === "throw" && !scene) { warn("SMT.Inventory.NoScene"); return false; }
    const label = game.i18n.localize("SMT.Inventory.Receive");
    if (kind === "give" && !await receiver.spendAction({ label, dryRun: true })) return false;
    if (kind === "throw" && !receiver.canAct({ reaction: true })) return false;
    const fingerprint = JSON.stringify(item.toObject());
    let caught = true;
    if (kind === "throw") caught = (await receiver.rollPercentile(receiver.system.agilityTN,
      game.i18n.localize("SMT.Inventory.Catch"), { checkType: "other" })).isSuccess;
    // Fate decisions can leave this request waiting: refuse stale inventory.
    const current = giver.items.get(itemId);
    if (!current || JSON.stringify(current.toObject()) !== fingerprint) { warn("SMT.Inventory.Changed"); return false; }
    const receipt = kind === "give" ? await chargeAction(receiver, label) : null;
    if (kind === "give" && !receipt) return false;
    const data = transferItemData(current, quantity), previousGround = groundItems(scene);
    let created = [], dropped = false;
    try {
      if (caught) created = await receiver.createEmbeddedDocuments("Item", [data]);
      else {
        const position = token(receiver);
        await scene.setFlag("smt-rpg", "droppedItems", [...previousGround, {
          id: foundry.utils.randomID(), itemData: data, x: position?.x ?? null, y: position?.y ?? null
        }]);
        dropped = true;
      }
      await removeItemQuantity(giver, current, quantity);
    } catch (error) {
      await undoCreated(receiver, created);
      if (dropped) await scene.setFlag("smt-rpg", "droppedItems", previousGround);
      await refundAction(receipt);
      console.error("smt-rpg | item transfer rolled back", error);
      warn("SMT.Inventory.Failed"); return false;
    }
    if (!caught && game.combat?.started) await receiver.update({
      "system.catchFailedRound": `${game.combat.id}:${game.combat.round}`
    });
    await notice(giver, caught ? "SMT.Inventory.Transferred" : "SMT.Inventory.Dropped", {
      giver: giver.name, receiver: receiver.name, item: item.name, quantity
    });
    return true;
  });
}

export async function pickupItem({ actor, scene = globalThis.canvas?.scene, groundId }) {
  if (!actor || !scene || (!game.user.isGM && !actor.isOwner)) return false;
  return runRelayed("pickupItem", { actorTokenUuid: actorRef(actor), sceneId: scene.id, groundId });
}
export async function executePickup({ actor, scene, groundId }) {
  if (!game.user.isGM) return false;
  return withInventoryTransaction(async () => {
    const prior = groundItems(scene), row = prior.find(row => row.id === groundId);
    if (!actor || !scene || !row || (token(actor)?.parent && token(actor).parent.id !== scene.id)) return false;
    const refusal = gearHoldRefusal(actor.type, row.itemData?.type);
    if (refusal) { warn(refusal); return false; }
    const label = game.i18n.localize("SMT.Inventory.Pickup");
    const receipt = await chargeAction(actor, label);
    if (!receipt) return false;
    let created = [];
    try {
      created = await actor.createEmbeddedDocuments("Item", [clone(row.itemData)]);
      await scene.setFlag("smt-rpg", "droppedItems", prior.filter(item => item.id !== groundId));
    } catch (error) {
      await undoCreated(actor, created);
      await refundAction(receipt);
      console.error("smt-rpg | pickup rolled back", error);
      warn("SMT.Inventory.Failed"); return false;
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

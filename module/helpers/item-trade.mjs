// Junk Shop transactions (pp.115-118). The GM selects and approves availability;
// imported buy/sell prices remain independent, and a dash never becomes free.
import { withInventoryTransaction, transferableItem, removeItemQuantity } from "./inventory-transfer.mjs";
import { gearHoldRefusal } from "./gear.mjs";
import { guardFormValidity } from "./dialog-validity.mjs";
import { tradeCurrency, preConceptionStock } from "./pre-conception.mjs";
import { checkedCreate, checkedUpdate } from "./write-check.mjs";

const TYPES = ["gear", "consumable", "magatama"];
const warn = key => ui.notifications.warn(game.i18n.localize(key));
// Each GM client keeps its own purse queue, so only the active GM runs the shop.
function serviceGM() {
  if (!game.user?.isGM) { warn("SMT.Shop.GMApproval"); return false; }
  const active = game.users?.activeGM;
  if (active && !active.isSelf) { warn("SMT.Shop.ActiveGMOnly"); return false; }
  return true;
}
const validAmount = value => Number.isSafeInteger(value) && value >= 0;
const lotSize = item => item.system.priceQuantity ?? 1;
export function tradePrice(item, mode) {
  const value = item?.system?.[mode === "buy" ? "price" : "sellPrice"];
  return TYPES.includes(item?.type) && validAmount(value) ? value : null;
}

// Prices never cross a player relay or come from a form. Re-read the GM-selected
// compendium definition or owned item inside the shared inventory transaction.
export async function tradeItem({ actor, mode, packId, itemId, quantity = 1, approved = false }) {
  if (!serviceGM()) return false;
  if (approved !== true) { warn("SMT.Shop.GMApproval"); return false; }
  return withInventoryTransaction(async () => {
    if (!actor || actor.type === "npc" || !["buy", "sell"].includes(mode)
        || !Number.isSafeInteger(quantity) || quantity <= 0) { warn("SMT.Shop.Invalid"); return false; }
    let item, data;
    try {
      if (mode === "buy") {
        const pack = game.packs.get(packId);
        if (!pack || pack.documentName !== "Item" || pack.visible === false) { warn("SMT.Shop.Invalid"); return false; }
        data = (await pack.getDocument(itemId))?.toObject();
        item = data;
      } else item = actor.items.get(itemId);
    } catch (_error) { warn("SMT.Shop.Failed"); return false; }
    const price = tradePrice(item, mode), lot = item ? lotSize(item) : 0;
    // Before the Conception, purchases are paid in yen (p.269).
    const purse = tradeCurrency(actor, mode);
    const units = lot * quantity, cost = price * quantity * purse.rate, balance = purse.balance;
    if (price === null || !Number.isSafeInteger(lot) || lot < 1 || !Number.isSafeInteger(units)
        || !validAmount(cost) || !validAmount(balance) || (item.type !== "consumable" && lot !== 1)) {
      warn("SMT.Shop.Invalid"); return false;
    }
    if (mode === "buy" && !preConceptionStock(item, purse.yen)) { warn("SMT.Optional.PreConception.MedicineOnly"); return false; }
    if (mode === "buy" && gearHoldRefusal(actor.type, item.type)) { warn(gearHoldRefusal(actor.type, item.type)); return false; }
    if (mode === "buy" && balance < cost) { warn(purse.yen ? "SMT.Optional.PreConception.CannotAfford" : "SMT.Shop.CannotAfford"); return false; }
    if (mode === "sell" && (!transferableItem(actor, item, units) || !validAmount(balance + cost))) {
      warn("SMT.Shop.Invalid"); return false;
    }
    let created = [];
    if (mode === "buy") {
      data = structuredClone(data);
      delete data._id; delete data._stats; delete data.folder; delete data.ownership;
      if (data.effects) data.effects = data.effects.map(({_id, _stats, ...effect}) => effect);
      if (data.type === "gear") data.system.equipped = false;
      if (data.type === "magatama") data.system.ingested = false;
      if (data.type === "consumable") data.system.quantity = units;
      const rows = data.type === "consumable" ? [data] : Array.from({length: quantity}, () => structuredClone(data));
      try {
        created = await checkedCreate(actor, "Item", rows);
        await checkedUpdate(actor, { [purse.path]: balance - cost });
      } catch (_error) {
        // not read back: rollback of a purchase whose debit failed, reported below; a refusal here cannot itself be undone
        if (created.length) await actor.deleteEmbeddedDocuments("Item", created.map(row => row.id));
        warn("SMT.Shop.Failed"); return false;
      }
    } else {
      let credited = false;
      try {
        // Stock leaves only after the credit reads back.
        credited = true;
        await checkedUpdate(actor, { "system.macca": balance + cost });
        await removeItemQuantity(actor, item, units);
      } catch (_error) {
        // not read back: rollback of a sale whose stock did not leave, reported below; a refusal here cannot itself be undone
        if (credited && actor.system.macca === balance + cost) await actor.update({ "system.macca": balance }).catch(() => {});
        warn("SMT.Shop.Failed"); return false;
      }
    }
    // The receipt counts lots, the unit the price is quoted in; a lot of more than one
    // item names its size and the total, so two ten-bullet lots never read as two bullets.
    const key = purse.yen ? "SMT.Optional.PreConception.Purchased" + (lot > 1 ? "Lots" : "")
      : (mode === "buy" ? "SMT.Shop.Purchased" : "SMT.Shop.Sold") + (lot > 1 ? "Lots" : "");
    const summary = game.i18n.format(key, { actor: actor.name, item: item.name, quantity, lot, units, cost });
    await ChatMessage.create({ speaker: ChatMessage.getSpeaker({ actor }),
      content: `<p>${foundry.utils.escapeHTML(summary)}</p>` }).catch(() => warn("SMT.Shop.NoticeFailed"));
    return true;
  });
}

export async function openItemTrade(actor, { mode = "buy" } = {}) {
  if (!serviceGM()) return false;
  if (!["buy", "sell"].includes(mode)) return false;
  const rows = [];
  if (mode === "buy") {
    const yen = tradeCurrency(actor, mode).yen;
    for (const pack of game.packs.values()) {
      if (pack.documentName !== "Item" || pack.visible === false) continue;
      const index = await pack.getIndex({ fields: ["type", "system.price", "system.priceQuantity"] });
      for (const row of index.values()) if (tradePrice(row, mode) !== null && preConceptionStock(row, yen)) rows.push({ item: row, packId: pack.collection, id: row._id });
    }
  } else {
    for (const item of actor.items.values()) if (tradePrice(item, mode) !== null && transferableItem(actor, item, lotSize(item))) {
      rows.push({ item, id: item.id });
    }
  }
  if (!rows.length) { warn("SMT.Shop.NoItems"); return false; }
  rows.sort((a, b) => a.item.name.localeCompare(b.item.name));
  const esc = foundry.utils.escapeHTML, local = key => game.i18n.localize(key);
  const purse = tradeCurrency(actor, mode);
  const choice = await foundry.applications.api.DialogV2.prompt({
    render: guardFormValidity,
    window: { title: local(mode === "buy" ? "SMT.Shop.Buy" : "SMT.Shop.Sell") },
    content: `<p>${esc(local("SMT.Shop.Rule"))}</p><label>${local("SMT.Shop.Item")}<select name="item">`
      + rows.map((row, index) => `<option value="${index}">${esc(game.i18n.format(purse.yen ? "SMT.Optional.PreConception.PriceLabel" : "SMT.Shop.PriceLabel", {
        name: row.item.name, price: tradePrice(row.item, mode) * purse.rate, quantity: lotSize(row.item)
      }))}</option>`).join("") + `</select></label>`
      + `<label>${local("SMT.Shop.Lots")}<input name="quantity" type="number" min="1" step="1" value="1"></label>`
      + `<label><input type="checkbox" name="available" required>${local("SMT.Shop.Available")}</label>`,
    ok: { label: local(mode === "buy" ? "SMT.Shop.Buy" : "SMT.Shop.Sell"), callback: (_event, button) => ({
      row: rows[Number(button.form.elements.namedItem("item").value)], quantity: Number(button.form.elements.namedItem("quantity").value),
      approved: button.form.elements.namedItem("available").checked
    }) }
  }).catch(() => null);
  if (!choice?.row) return false;
  return tradeItem({ actor, mode, packId: choice.row.packId, itemId: choice.row.id, quantity: choice.quantity, approved: choice.approved });
}

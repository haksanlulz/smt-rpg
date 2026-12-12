// A human becomes a fiend by ingesting a Magatama (p.46): "With a Magatama, humans can
// become fiends ... once a human changes to either a fiend or a demon, they can never
// be a human again."
//
// What carries over: stats, level and EXP ("Even when performing fusion, gaining a new
// Magatama, or changing your class, PCs remain at the same level of EXP", p.49), owned
// skills, Fate, macca and biography. What goes: the human-only subclass data and the
// human's innate Null Light (p.46), which is derived from the class and needs no write.
// The Magatama becomes the fiend's ingested, active Magatama.
//
// Gear: "Fiends cannot hold onto Gear" (p.34). The new fiend sets every Gear item down
// on the scene it stands on, as a dropped item any character can pick up (p.115), so
// nothing is destroyed and nothing is handed to someone who did not choose it. With no
// scene to set it on, the Gear stays on the sheet, unequipped, and the chat says so.

export const HUMAN_ONLY_FIELDS = Object.freeze(["subclass", "subclassSkills"]);

export const canBecomeFiend = (actor, item) => actor?.type === "human" && item?.type === "magatama";

// The fiend's system source built from the human's. Pure.
export function fiendSystemFromHuman(humanSystem, magatamaId) {
  const system = structuredClone(humanSystem ?? {});
  for (const key of HUMAN_ONLY_FIELDS) delete system[key];
  system.activeMagatama = String(magatamaId ?? "");
  return system;
}

// Changing a Document's type needs the whole system replaced, not merged. v14 takes a
// ForcedReplacement operator; v13 takes the "==system" key.
export function typeChangeUpdate(type, system) {
  const Replace = foundry.data?.operators?.ForcedReplacement;
  return Replace ? { type, system: Replace.create(system) } : { type, "==system": system };
}

export async function becomeFiend(actor, item, { confirm = true } = {}) {
  if (!canBecomeFiend(actor, item)) return false;
  if (!game.user.isGM) { ui.notifications.warn(game.i18n.localize("SMT.Change.GMOnly")); return false; }
  const names = { name: actor.name, magatama: item.name };
  if (confirm) {
    const esc = foundry.utils.escapeHTML ?? String;
    const proceed = await foundry.applications.api.DialogV2.confirm({
      window: { title: game.i18n.localize("SMT.Change.Title") },
      content: `<p>${esc(game.i18n.format("SMT.Change.Confirm", names))}</p>`
    }).catch(() => false);
    if (!proceed) return false;
  }

  const system = fiendSystemFromHuman(actor.toObject().system, item.id);
  await item.update({ "system.ingested": true });
  await actor.update(typeChangeUpdate("fiend", system));
  await setDownGear(actor);

  await ChatMessage.create({
    speaker: ChatMessage.getSpeaker({ actor }),
    content: `<div class="smt-roll effect-notice"><p>${game.i18n.format("SMT.Change.Done", names)}</p></div>`
  });
  return true;
}

async function setDownGear(actor) {
  const gear = actor.items.filter(i => i.type === "gear");
  if (!gear.length) return;
  const esc = foundry.utils.escapeHTML ?? String;
  const items = gear.map(i => i.name).join(", ");
  const token = actor.token ?? actor.getActiveTokens?.()[0]?.document;
  const scene = token?.parent ?? globalThis.canvas?.scene;
  if (!scene) {
    await actor.updateEmbeddedDocuments("Item", gear.map(i => ({ _id: i.id, "system.equipped": false })));
    await ChatMessage.create({ content: `<p>${esc(game.i18n.format("SMT.Change.GearKept", { name: actor.name, items }))}</p>` });
    return;
  }
  const { withInventoryTransaction, groundItems, transferItemData } = await import("./inventory-transfer.mjs");
  await withInventoryTransaction(async () => {
    const rows = gear.map(i => {
      const itemData = transferItemData(i, 1);
      itemData.system.equipped = false;
      return { id: foundry.utils.randomID(), itemData, x: token?.x ?? null, y: token?.y ?? null };
    });
    await scene.setFlag("smt-rpg", "droppedItems", [...groundItems(scene), ...rows]);
    await actor.deleteEmbeddedDocuments("Item", gear.map(i => i.id));
  });
  await ChatMessage.create({ speaker: ChatMessage.getSpeaker({ actor }),
    content: `<p>${esc(game.i18n.format("SMT.Change.GearDropped", { name: actor.name, items }))}</p>` });
}

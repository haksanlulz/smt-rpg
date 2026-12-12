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
// Gear: "Fiends cannot hold onto Gear" (p.34). Before the change, every Gear item is set
// down on the scene the character stands on, as a dropped item any character can pick up
// (p.115), so nothing is destroyed and nothing is handed to someone who did not choose
// it. With Gear and no scene to set it on, the change waits until there is one.
//
// Manikins "Cannot use Magatama" (p.47), so a Manikin never takes this change.

export const HUMAN_ONLY_FIELDS = Object.freeze(["subclass", "subclassSkills"]);

export const canBecomeFiend = (actor, item) => actor?.type === "human" && actor.system?.subclass !== "manikin" && item?.type === "magatama";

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

const warn = key => ui.notifications.warn(game.i18n.localize(key));
const gearToken = actor => actor.token ?? actor.getActiveTokens?.()[0]?.document;

export async function becomeFiend(actor, item, { confirm = true } = {}) {
  if (actor?.type === "human" && actor.system?.subclass === "manikin" && item?.type === "magatama") { warn("SMT.Change.Manikin"); return false; }
  if (!canBecomeFiend(actor, item)) return false;
  if (!game.user.isGM) { warn("SMT.Change.GMOnly"); return false; }
  const esc = foundry.utils.escapeHTML ?? String;
  const names = { name: actor.name, magatama: item.name };
  const token = gearToken(actor);
  const scene = token?.parent ?? globalThis.canvas?.scene ?? null;
  if (!scene && actor.items.some(i => i.type === "gear")) {
    ui.notifications.warn(game.i18n.format("SMT.Change.NoScene", { name: actor.name })); return false;
  }
  if (confirm) {
    const proceed = await foundry.applications.api.DialogV2.confirm({
      window: { title: game.i18n.localize("SMT.Change.Title") },
      content: `<p>${esc(game.i18n.format("SMT.Change.Confirm", names))}</p>`
    }).catch(() => false);
    if (!proceed) return false;
  }

  // The Gear goes first, while the character is still a human: a retry after a later
  // failure finds it already on the ground and carries on from there.
  if (scene) await setDownGear(actor, scene, token);
  const system = fiendSystemFromHuman(actor.toObject().system, item.id);
  await item.update({ "system.ingested": true });
  await actor.update(typeChangeUpdate("fiend", system));

  await ChatMessage.create({
    speaker: ChatMessage.getSpeaker({ actor }),
    content: `<div class="smt-roll effect-notice"><p>${esc(game.i18n.format("SMT.Change.Done", names))}</p></div>`
  });
  return true;
}

// Each dropped row names the item it came from, so a retry never sets the same Gear down twice.
async function setDownGear(actor, scene, token) {
  const { withInventoryTransaction, groundItems, transferItemData } = await import("./inventory-transfer.mjs");
  const dropped = await withInventoryTransaction(async () => {
    const gear = actor.items.filter(i => i.type === "gear");
    if (!gear.length) return [];
    const ground = groundItems(scene);
    const already = new Set(ground.map(r => r.sourceItem).filter(Boolean));
    const rows = gear.filter(i => !already.has(i.uuid)).map(i => {
      const itemData = transferItemData(i, 1);
      itemData.system.equipped = false;
      return { id: foundry.utils.randomID(), itemData, x: token?.x ?? null, y: token?.y ?? null, sourceItem: i.uuid };
    });
    if (rows.length) await scene.setFlag("smt-rpg", "droppedItems", [...ground, ...rows]);
    await actor.deleteEmbeddedDocuments("Item", gear.map(i => i.id));
    return gear.map(i => i.name);
  });
  if (!dropped.length) return;
  const esc = foundry.utils.escapeHTML ?? String;
  await ChatMessage.create({ speaker: ChatMessage.getSpeaker({ actor }),
    content: `<p>${esc(game.i18n.format("SMT.Change.GearDropped", { name: actor.name, items: dropped.join(", ") }))}</p>` });
}

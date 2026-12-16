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

import { checkedCreate, checkedDelete, checkedSetFlag, checkedUpdate, WriteRefused } from "./write-check.mjs";

// A refused write fails the change with the message that names what did not happen.
const refusedAs = key => error => { throw error instanceof WriteRefused ? new Error(game.i18n.localize(key)) : error; };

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

// Who may change, checked before the confirmation and again after it: the character or
// the fight can change while the dialog is open.
function changeRefusal(actor, item) {
  if (actor?.type === "human" && actor.system?.subclass === "manikin" && item?.type === "magatama") return "SMT.Change.Manikin";
  if (!canBecomeFiend(actor, item) || (actor.items?.get && !actor.items.get(item.id))) return "";
  if (!game.user.isGM) return "SMT.Change.GMOnly";
  // The Gear is set down through this client's inventory queue: only the active GM's
  // client holds the one every ground-item write shares.
  const active = game.users?.activeGM;
  if (active && !active.isSelf) return "SMT.Change.ActiveGMOnly";
  if (game.combat?.started && [...(game.combat.combatants ?? [])].some(c => c.actor?.id === actor.id)) return "SMT.Warnings.MagatamaInCombat";
  return null;
}

export async function becomeFiend(actor, item, { confirm = true } = {}) {
  const refused = changeRefusal(actor, item);
  if (refused !== null) { if (refused) warn(refused); return false; }
  const esc = foundry.utils.escapeHTML ?? String;
  const names = { name: actor.name, magatama: item.name };
  if (confirm) {
    const proceed = await foundry.applications.api.DialogV2.confirm({
      window: { title: game.i18n.localize("SMT.Change.Title") },
      content: `<p>${esc(game.i18n.format("SMT.Change.Confirm", names))}</p>`
    }).catch(() => false);
    if (!proceed) return false;
  }
  return oneChangeAtATime(actor, () => changeToFiend(actor, item, { names, esc }));
}

// Changes asked for on one character run one after the other, and each checks again
// inside its turn: the second finds a fiend and stops, so only one Magatama is ingested.
const changing = new Map();
function oneChangeAtATime(actor, fn) {
  const key = actor.uuid ?? actor.id;
  const job = (changing.get(key) ?? Promise.resolve()).then(fn);
  const settled = job.catch(() => {});
  changing.set(key, settled);
  settled.then(() => { if (changing.get(key) === settled) changing.delete(key); });
  return job;
}

async function changeToFiend(actor, item, { names, esc }) {
  const late = changeRefusal(actor, item);
  if (late !== null) { if (late) warn(late); return false; }
  // The Gear goes first, while the character is still a human: a retry after a later
  // failure finds it already on the ground and carries on from there.
  if (!await setDownGear(actor, item)) return false;
  const system = fiendSystemFromHuman(actor.toObject().system, item.id);
  // A human never holds an ingested Magatama: if the change itself fails, the ingestion
  // is undone, and a retry carries on from the Gear already set down. Foundry refuses an
  // update a hook vetoes by returning without it, so each write is checked as it landed.
  try {
    await checkedUpdate(item, { "system.ingested": true }).catch(refusedAs("SMT.Change.Refused"));
    // not read back: confirmed on the next line by type; the new system holds derived values the payload does not
    await actor.update(typeChangeUpdate("fiend", system));
    if (actor.type !== "fiend") throw new Error(game.i18n.localize("SMT.Change.Refused"));
  }
  catch (error) {
    await checkedUpdate(item, { "system.ingested": false }).catch(undo => console.error("smt-rpg | Magatama rollback", undo));
    throw error;
  }

  await ChatMessage.create({
    speaker: ChatMessage.getSpeaker({ actor }),
    content: `<div class="smt-roll effect-notice"><p>${esc(game.i18n.format("SMT.Change.Done", names))}</p></div>`
  });
  return true;
}

// Each dropped row names the item it came from, so a retry never sets the same Gear down twice.
async function setDownGear(actor, item) {
  const { withInventoryTransaction, groundItems, transferItemData } = await import("./inventory-transfer.mjs");
  const dropped = await withInventoryTransaction(async () => {
    const refused = changeRefusal(actor, item);
    if (refused !== null) { if (refused) warn(refused); return null; }
    const gear = actor.items.filter(i => i.type === "gear");
    if (!gear.length) return [];
    // Resolve placement after the confirmation and after waiting on the inventory queue.
    const token = gearToken(actor);
    const scene = token?.parent;
    const viewed = globalThis.canvas?.scene;
    if (!scene || (viewed && viewed !== scene && (!viewed.id || viewed.id !== scene.id))) {
      ui.notifications.warn(game.i18n.format("SMT.Change.NoScene", { name: actor.name }));
      return null;
    }
    const snapshots = new Map(gear.map(i => [i.id, i.toObject()]));
    const ground = groundItems(scene);
    const already = new Set(ground.map(r => r.sourceItem).filter(Boolean));
    const rows = gear.filter(i => !already.has(i.uuid)).map(i => {
      const itemData = transferItemData(i, 1);
      itemData.system.equipped = false;
      return { id: foundry.utils.randomID(), itemData, x: token?.x ?? null, y: token?.y ?? null, sourceItem: i.uuid };
    });
    // The Gear leaves the character only once every dropped row reads back on the scene.
    if (rows.length) {
      try { await checkedSetFlag(scene, "smt-rpg", "droppedItems", [...ground, ...rows]); }
      catch (error) { warn("SMT.Write.Refused"); throw error; }
    }
    // If the Gear cannot be removed, take the dropped copies back up, so it is never
    // both held and on the ground.
    // A deletion refused by a hook returns without the item instead of throwing; that is
    // a failure too.
    try { await checkedDelete(actor, "Item", gear.map(i => i.id)).catch(refusedAs("SMT.Change.GearKept")); }
    catch (error) {
      // Gear a partial deletion did remove goes back to the character first; the ground
      // copy of any Gear that could not be put back stays, so nothing is lost.
      const lost = gear.filter(i => !actor.items.get?.(i.id));
      if (lost.length) await checkedCreate(actor, "Item", lost.map(i => snapshots.get(i.id)), { keepId: true })
        .catch(undo => console.error("smt-rpg | Gear restore", undo));
      const keep = new Set(gear.filter(i => !actor.items.get?.(i.id)).map(i => i.uuid));
      if (rows.length) {
        const added = new Set(rows.filter(r => !keep.has(r.sourceItem)).map(r => r.id));
        await checkedSetFlag(scene, "smt-rpg", "droppedItems", groundItems(scene).filter(r => !added.has(r.id)))
          .catch(undo => console.error("smt-rpg | Gear set-down rollback", undo));
      }
      throw error;
    }
    return gear.map(i => i.name);
  });
  if (dropped === null) return false;
  if (!dropped.length) return true;
  const esc = foundry.utils.escapeHTML ?? String;
  await ChatMessage.create({ speaker: ChatMessage.getSpeaker({ actor }),
    content: `<p>${esc(game.i18n.format("SMT.Change.GearDropped", { name: actor.name, items: dropped.join(", ") }))}</p>` });
  return true;
}

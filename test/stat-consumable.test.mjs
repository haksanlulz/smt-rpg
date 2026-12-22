// A hand-built consumable whose only effect is a stat increase raises the stat, spends one,
// and says so on its card. At the stat cap (40, p.39) it has no effect, so it is refused
// before anything is spent. The printed Incense (p.117) also restores all HP.
import { SMT } from "../module/config.mjs";
globalThis.CONFIG = { SMT, sounds: { dice: "" } };
Math.clamp = (value, min, max) => Math.min(Math.max(value, min), max);
globalThis.Actor = class {};
globalThis.Item = class {};
const warned = [], cards = [];
globalThis.game = {
  user: { isGM: true, targets: new Set() }, packs: new Map(), actors: [], combat: null,
  i18n: { localize: key => key, format: (key, data) => `${key} ${JSON.stringify(data)}` },
  settings: { get: () => ({}) }
};
globalThis.ui = { notifications: { warn: message => warned.push(message), info() {} } };
globalThis.ChatMessage = { getSpeaker: () => ({}), create: async data => { cards.push(data); return data; } };
globalThis.foundry = {
  utils: { deepClone: structuredClone, escapeHTML: String },
  applications: { api: { DialogV2: { prompt: async () => null, wait: async () => "accept" } },
    handlebars: { renderTemplate: async (path, data) => JSON.stringify(data) } }
};
globalThis.Roll = class { constructor() { this.total = 3; this.dice = []; } async evaluate() { return this; } };
const { default: SMTActor } = await import("../module/documents/actor.mjs");
const { default: SMTItem } = await import("../module/documents/item.mjs");

let passed = 0, failed = 0;
function eq(actual, expected, label) {
  if (JSON.stringify(actual) === JSON.stringify(expected)) passed++;
  else { failed++; console.error(`${label}: expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`); }
}
function setPath(object, path, value) {
  const keys = path.split(".");
  const last = keys.pop();
  let target = object;
  for (const key of keys) target = target[key] ??= {};
  target[last] = value;
}
function incense(strength) {
  const actor = new SMTActor();
  Object.assign(actor, { id: "a", name: "Synthetic", type: "human",
    system: { level: 1, strength, magic: 2, agility: 2, luck: 2, agilityTN: 50, hp: { value: 10, max: 12 }, mp: { value: 1, max: 6 },
      fatePoints: { value: 0 }, curseAilment: false },
    items: [], effects: [], canUserModify: () => true, getFlag: () => false, canAct: () => true, actions: 0,
    async update(changes) { for (const [key, value] of Object.entries(changes)) setPath(this, key, value); return this; } });
  actor.items.get = id => actor.items.find(item => item.id === id);
  actor.spendAction = async options => {
    const spent = await SMTActor.prototype.spendAction.call(actor, options);
    if (spent && !options?.dryRun) actor.actions++;
    return spent;
  };
  const item = new SMTItem();
  Object.assign(item, { id: "incense", parent: actor, name: "Strength Incense", type: "consumable",
    system: { quantity: 1, consumableType: "medicine", specialEffect: "none", statIncrease: "strength", statIncreaseAmount: 1 },
    async update(changes) { for (const [key, value] of Object.entries(changes)) setPath(this, key, value); } });
  actor.items.push(item);
  return item;
}

{
  const item = incense(2);
  warned.length = 0; cards.length = 0;
  await item.useConsumable();
  eq(warned, [], "a stat-only consumable is not refused as having no effect");
  eq([item.parent.system.strength, item.system.quantity], [3, 0], "a stat-only consumable raises the stat and spends one");
  eq(cards.some(card => String(card.content).includes("SMT.ItemEffect.StatRaised")), true, "a stat-only consumable's card names the raise");
}
{
  const item = incense(SMT.creation.maxStat);
  warned.length = 0; cards.length = 0;
  await item.useConsumable();
  eq([item.parent.system.strength, item.system.quantity, item.parent.actions], [SMT.creation.maxStat, 1, 0], "a stat-only consumable at the cap spends nothing");
  eq(warned, ["SMT.Warnings.NoEffect"], "a stat-only consumable at the cap is refused as having no effect");
}

console.log(`Stat-only consumable: ${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);

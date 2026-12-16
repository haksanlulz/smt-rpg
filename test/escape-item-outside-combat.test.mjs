// An escape item (Smoke Ball, a Smoke grenade) needs a started combat to leave, as the
// escape skills do (p.101, p.118). Outside one it is refused before the action or the
// item is spent.
import { SMT } from "../module/config.mjs";
globalThis.CONFIG = { SMT, sounds: { dice: "" } };
Math.clamp = (value, min, max) => Math.min(Math.max(value, min), max);
globalThis.Actor = class {};
globalThis.Item = class {};
const warned = [];
globalThis.game = {
  user: { isGM: true, targets: new Set() }, packs: new Map(), actors: [], combat: null,
  i18n: { localize: key => key, format: key => key },
  settings: { get: () => ({}) }
};
globalThis.ui = { notifications: { warn: message => warned.push(message), info() {} } };
globalThis.ChatMessage = { getSpeaker: () => ({}), create: async () => ({}) };
globalThis.foundry = {
  utils: { deepClone: structuredClone, escapeHTML: String },
  applications: { api: { DialogV2: { prompt: async () => null, wait: async () => "accept" } },
    handlebars: { renderTemplate: async () => "" } }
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
function user() {
  const actor = new SMTActor();
  Object.assign(actor, { id: "a", name: "Synthetic", type: "human",
    system: { level: 1, agility: 2, luck: 2, agilityTN: 50, hp: { value: 10, max: 12 }, mp: { value: 1, max: 6 },
      fatePoints: { value: 0 }, curseAilment: false },
    items: [], effects: [], canUserModify: () => true, getFlag: () => false, canAct: () => true, actions: 0,
    async update(changes) { for (const [key, value] of Object.entries(changes)) setPath(this, key, value); return this; } });
  actor.items.get = id => actor.items.find(item => item.id === id);
  actor.spendAction = async options => {
    const spent = await SMTActor.prototype.spendAction.call(actor, options);
    if (spent && !options?.dryRun) actor.actions++;
    return spent;
  };
  return actor;
}
function smoke(consumableType) {
  const actor = user();
  const item = new SMTItem();
  Object.assign(item, { id: "smoke", parent: actor, name: "Smoke", type: "consumable",
    system: { quantity: 1, consumableType, specialEffect: "escape" },
    async update(changes) { for (const [key, value] of Object.entries(changes)) setPath(this, key, value); } });
  actor.items.push(item);
  return item;
}

for (const [label, combat] of [["no combat", null], ["an unstarted combat", { started: false, combatants: [], delete: async () => {} }]]) {
  for (const type of ["special", "grenade"]) {
    const item = smoke(type);
    game.combat = combat; warned.length = 0;
    await item.useConsumable();
    eq([item.parent.actions, item.system.quantity], [0, 1], `${type} escape item in ${label}: nothing is spent`);
    eq(warned, ["SMT.Flee.NotInCombat"], `${type} escape item in ${label}: the user is told why`);
  }
}

console.log(`Escape item outside combat: ${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);

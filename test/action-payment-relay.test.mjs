// An action's payment for one character runs on one client: the active GM's. A player's
// skill or Shoot and the GM's own click for the same character then share one action
// lock and one Fate queue, so two clients cannot both pay out of the same balance.
// Each client here holds its own copy of the actor, as Foundry clients do, and sees the
// other's writes only once the server has passed them on.
// `node test/action-payment-relay.test.mjs` (exit 0 pass, 1 fail).

import assert from "node:assert/strict";
import { AsyncLocalStorage } from "node:async_hooks";
import { SMT } from "../module/config.mjs";

Math.clamp ??= (n, a, b) => Math.min(b, Math.max(a, n));
function setProperty(obj, path, value) {
  const keys = path.split("."); let o = obj;
  for (const k of keys.slice(0, -1)) o = o[k] ??= {};
  if (keys.at(-1).startsWith("-=")) delete o[keys.at(-1).slice(2)];
  else o[keys.at(-1)] = value;
}
const tick = () => new Promise(resolve => setImmediate(resolve));

// ------------------------------------------------------------------ two clients
const client = new AsyncLocalStorage();
const PLAYER = { id: "p1", isGM: false, active: true, targets: new Set() };
const GM = { id: "gm", isGM: true, active: true, targets: new Set() };
const GM2 = { id: "gm2", isGM: true, active: true, targets: new Set() };
const stores = { p1: { user: PLAYER, actors: new Map() }, gm: { user: GM, actors: new Map() }, gm2: { user: GM2, actors: new Map() } };
const here = () => client.getStore() ?? stores.gm;
const users = Object.assign([PLAYER, GM, GM2], {
  activeGM: { id: "gm", isGM: true, get isSelf() { return here().user.id === "gm"; } },
  get(id) { return this.find(u => u.id === id); }
});
let receiver = null;
const sent = [];
globalThis.CONFIG = { SMT, sounds: {} };
globalThis.CONST = { ACTIVE_EFFECT_MODES: { ADD: 2 }, GRID_TYPES: { SQUARE: 1 } };
globalThis.Actor = class { async _preUpdate() { return undefined; } };
globalThis.Item = class {};
globalThis.Hooks = { on() {}, once() {}, callAll() {} };
globalThis.canvas = { tokens: { placeables: [] }, scene: null };
globalThis.game = {
  combat: null, messages: Object.assign([], { get(id) { return this.find(m => m.id === id); } }), packs: new Map(), users,
  get user() { return here().user; },
  get actors() { return here().actors; },
  i18n: { localize: s => s, format: s => s },
  settings: { get: () => undefined, set: async () => undefined },
  socket: {
    on(_name, fn) { receiver = fn; },
    // The server hands a packet on later, on the receiving client.
    emit(_name, packet, { recipients } = {}) {
      const from = here().user.id;
      sent.push({ from, packet });
      const to = packet.type === "response" || packet.type === "notify" ? recipients ?? [] : ["gm", "gm2", "p1"].filter(id => id !== from);
      for (const id of to) setImmediate(() => client.run(stores[id], () => receiver?.(packet, from)));
    }
  }
};
globalThis.ui = { notifications: { warn() {}, info() {}, error() {} } };
globalThis.foundry = {
  utils: { deepClone: structuredClone, isEmpty: o => !Object.keys(o ?? {}).length, escapeHTML: s => String(s),
    randomID: () => `id${Math.random().toString(36).slice(2, 8)}`, setProperty },
  applications: { handlebars: { renderTemplate: async () => "" } },
  data: { fields: new Proxy({}, { get: () => class {} }) },
  abstract: { TypeDataModel: class { async _preUpdate() { return undefined; } } }
};
globalThis.ChatMessage = { getSpeaker: () => ({}), create: async data => { const m = { ...data, id: `m${game.messages.length}`, flags: data.flags ?? {},
  getFlag(_s, k) { return this.flags["smt-rpg"]?.[k] ?? this.flags[k]; }, async setFlag(_s, k, v) { this.flags[k] = v; } }; game.messages.push(m); return m; } };
globalThis.fromUuidSync = () => null;
globalThis.Roll = class { constructor(formula) { this.formula = formula; } async evaluate() { this.total = 50; this.dice = []; return this; } async toMessage() { return {}; } };

const { default: SMTActor } = await import("../module/documents/actor.mjs");
const { default: SMTItem } = await import("../module/documents/item.mjs");
const socket = await import("../module/helpers/socket.mjs");
const gear = await import("../module/helpers/gear.mjs");
socket.registerRelay();

// One copy of the character per client. A write lands on the writer's copy at once and
// on every other copy a moment later, as the server broadcasts it.
const copies = new Map();
function character(id, clients = ["p1", "gm", "gm2"]) {
  const list = clients.map(clientId => {
    const a = Object.assign(new SMTActor(), {
      id, uuid: `Actor.${id}`, name: id, type: "human", effects: [], flags: {},
      getActiveTokens: () => [], getFlag(_s, k) { return this.flags[k]; },
      testUserPermission: () => true, canUserModify: () => true,
      system: { level: 10, hp: { value: 100, max: 100 }, mp: { value: 50, max: 50 }, fatePoints: { value: 3, max: 5 },
        ailment: "none", deathAilment: false, curseAilment: false, actionLedger: {}, useLedger: {},
        affinities: {}, ailmentAffinities: {}, categoryAffinities: {}, physicalResistance: 0, magicalResistance: 0,
        strengthTotal: 10, strengthTN: 60, agilityTN: 60, magicTN: 60, rangedWeapon: { tn: 60, power: 20 } }
    });
    a.update = async changes => {
      for (const [path, value] of Object.entries(changes)) setProperty(a, path, structuredClone(value));
      for (const other of copies.get(id)) if (other !== a) setImmediate(() => {
        for (const [path, value] of Object.entries(changes)) setProperty(other, path, structuredClone(value));
      });
    };
    a.setFlag = async (_s, k, v) => a.update({ [`flags.${k}`]: v });
    const agi = Object.assign(new SMTItem(), { id: "agi", name: "Agi", type: "skill", parent: a,
      system: { skillType: "magic", cost: { resource: "mp", value: 10 }, useLimit: { period: "none" }, grantsActions: 0,
        targets: "1", checkStat: "magic", power: 10, element: "fire", effectDescription: "" } });
    a.items = Object.assign([agi], { get(itemId) { return this.find(i => i.id === itemId); } });
    stores[clientId].actors.set(id, a);
    return a;
  });
  copies.set(id, list);
  return Object.fromEntries(clients.map((c, i) => [c, list[i]]));
}
const foe = () => { const f = character(`foe${Math.random()}`).gm; return { id: f.id, actor: f, document: { uuid: f.id } }; };
const on = (clientId, fn) => client.run(stores[clientId], fn);
const settle = async () => { for (let i = 0; i < 20; i++) await tick(); };

let passed = 0, failed = 0;
async function check(name, fn) {
  sent.length = 0; game.messages.length = 0;
  try { await fn(); passed++; }
  catch (error) { failed++; console.error(`FAIL ${name}\n    ${error.message.replace(/\s+/g, " ").slice(0, 500)}`); }
  finally { game.combat = null; }
}
const inCombat = a => { game.combat = { id: "c", started: true, round: 1, turn: 0, combatant: { actor: a }, combatants: [] }; };

// A player's and the GM's click for one character land together: one action is paid.
await check("a skill used on a player's and the GM's client at once is paid once", async () => {
  const hero = character("hero"); inCombat(hero.gm);
  const target = foe();
  await Promise.all([
    on("p1", () => hero.p1.items.get("agi").use({ targetTokens: [target] })),
    on("gm", () => hero.gm.items.get("agi").use({ targetTokens: [target] }))
  ]);
  await settle();
  const checks = game.messages.filter(m => m.getFlag("smt-rpg", "checkData")).length;
  assert.deepEqual([checks, hero.gm.system.mp.value, hero.p1.system.mp.value], [1, 40, 40]);
});
// The click that comes second waits for the first payment, then is told why it was
// refused, instead of being dropped without a word.
await check("the second of two payments at once is told why it was refused", async () => {
  const hero = character("told"); inCombat(hero.gm);
  const target = foe(), warned = [];
  // The first payment's write is slow, so the second arrives while it is still paying.
  const write = hero.gm.update;
  hero.gm.update = async changes => { await new Promise(r => setTimeout(r, 20)); return write(changes); };
  const prior = globalThis.ui;
  globalThis.ui = { notifications: { warn: m => warned.push(`${here().user.id}:${m}`), info() {}, error() {} } };
  try {
    await Promise.all([
      on("p1", () => hero.p1.items.get("agi").use({ targetTokens: [target] })),
      on("gm", () => hero.gm.items.get("agi").use({ targetTokens: [target] }))
    ]);
    await settle();
  } finally { globalThis.ui = prior; }
  const told = sent.filter(s => s.packet.type === "notify").map(s => s.packet.key);
  assert.equal(hero.gm.system.mp.value, 40);
  const reasons = ["SMT.Warnings.NoActionsLeft", "SMT.Combat.ResolvePending"];
  assert.ok(warned.some(w => reasons.some(r => w.endsWith(r))) || told.some(k => reasons.includes(k)),
    `nobody was told: ${JSON.stringify([warned, told])}`);
});
// The player's client writes nothing itself: the payment is asked of the active GM.
await check("a player's skill is paid on the active GM's client", async () => {
  const hero = character("payer"); inCombat(hero.gm);
  const update = hero.p1.update; let local = 0;
  hero.p1.update = async changes => { local++; return update(changes); };
  await on("p1", () => hero.p1.items.get("agi").use({ targetTokens: [foe()] }));
  await settle();
  const asked = sent.filter(s => s.from === "p1" && s.packet.type === "request").map(s => s.packet.action);
  assert.deepEqual([local, asked, hero.gm.system.mp.value], [0, ["payAction"], 40]);
});
// A second GM is not the one whose lock and queue the payments share: it asks too.
await check("a second GM's skill is paid on the active GM's client", async () => {
  const hero = character("gm2payer"); inCombat(hero.gm2);
  await Promise.all([
    on("gm2", () => hero.gm2.items.get("agi").use({ targetTokens: [foe()] })),
    on("gm", () => hero.gm.items.get("agi").use({ targetTokens: [foe()] }))
  ]);
  await settle();
  const asked = sent.filter(s => s.from === "gm2" && s.packet.type === "request").map(s => s.packet.action);
  assert.deepEqual([asked, hero.gm.system.mp.value, hero.gm2.system.mp.value], [["payAction"], 40, 40]);
});
// Planning Fate is part of the payment: a player's and the GM's plan for one character
// cannot both spend the last point.
await check("planning Fate from two clients cannot both spend the last point", async () => {
  const hero = character("fateplanner"); inCombat(hero.gm);
  for (const copy of [hero.p1, hero.gm, hero.gm2]) copy.system.fatePoints.value = 1;
  foundry.applications.api = { DialogV2: { prompt: async () => ({ points: 1, direction: "raise", parts: 1 }) } };
  try {
    await Promise.all([
      on("p1", () => hero.p1.items.get("agi").use({ targetTokens: [foe()] })),
      on("gm", () => hero.gm.items.get("agi").use({ targetTokens: [foe()] }))
    ]);
    await settle();
  } finally { delete foundry.applications.api; }
  const checks = game.messages.filter(m => m.getFlag("smt-rpg", "checkData")).length;
  assert.deepEqual([checks, hero.gm.system.fatePoints.value, hero.gm.system.mp.value], [1, 0, 40]);
});
// A Shoot action is paid the same way.
await check("a player's Shoot is paid on the active GM's client", async () => {
  const hero = character("gunner"); inCombat(hero.gm);
  for (const copy of [hero.p1, hero.gm]) {
    const gun = { id: "gun", type: "gear", system: { gearType: "weapon-ranged", equipped: true, fireMode: "single", burstAmmo: 10, ammo: { value: 5, max: 5 } },
      update: async d => { gun.system.ammo.value = d["system.ammo.value"]; } };
    copy.items.push(gun);
  }
  const target = foe(); hero.p1.system.rangedWeapon = { tn: 60, power: 20 };
  PLAYER.targets = new Set([target]);
  const update = hero.p1.update; let local = 0;
  hero.p1.update = async changes => { local++; return update(changes); };
  try { await on("p1", () => gear.shootWeapon(hero.p1, { mode: "single" })); await settle(); }
  finally { PLAYER.targets = new Set(); }
  const asked = sent.filter(s => s.from === "p1" && s.packet.type === "request").map(s => s.packet.action);
  assert.deepEqual([local, asked, hero.gm.system.actionLedger.actedRound], [0, ["payAction"], "c:1"]);
});
// The payload names the payment: ids, an enum and a count of Fate points, never a cost.
await check("the payment request carries ids only", () => {
  assert.equal(socket.validRelayPayload("payAction", { actorTokenUuid: "a", kind: "skill", itemId: "agi", points: 0, turnKey: "", holdId: "" }), true);
  assert.equal(socket.validRelayPayload("payAction", { actorTokenUuid: "a", kind: "skill", itemId: "agi", points: 0, turnKey: "", holdId: "", mp: 10 }), false);
});
// Reload and Gear Change pay an action and rewrite inventory: they run on the active GM's
// client too, so a player's and the GM's click share one action lock and one queue.
function armed(copy, { loaded = 0, reserve = 10, refuse = null } = {}) {
  const row = (id, type, system) => {
    const item = { id, name: id, type, parent: copy, system: structuredClone(system) };
    item.update = async d => { for (const [k, v] of Object.entries(d)) setProperty(item, k, structuredClone(v)); };
    copy.items.push(item); return item;
  };
  const gun = row("gun", "gear", { gearType: "weapon-ranged", equipped: true, fireMode: "single", ammo: { value: loaded, max: 10 } });
  const ammo = row("ammo", "consumable", { consumableType: "ammo", quantity: reserve });
  const helm = row("helm", "gear", { gearType: "armor", slot: "Head", equipped: true });
  const hood = row("hood", "gear", { gearType: "armor", slot: "Head", equipped: false });
  copy.localWrites = 0;
  copy.updateEmbeddedDocuments = async (_type, rows) => {
    copy.localWrites++;
    await new Promise(r => setTimeout(r, 5));
    for (const change of rows) {
      if (refuse?.(change)) continue;
      const item = copy.items.get(change._id);
      for (const [k, v] of Object.entries(change)) if (k !== "_id") setProperty(item, k, structuredClone(v));
    }
    return rows;
  };
  return { gun, ammo, helm, hood };
}
await check("a player's Reload and Gear Change are paid on the active GM's client", async () => {
  // One action each turn: each click belongs to its own character.
  const hero = character("reloader"), other = character("swapper"); inCombat(hero.gm);
  const p = armed(hero.p1), g = armed(hero.gm), p2 = armed(other.p1), g2 = armed(other.gm);
  let local = 0;
  for (const copy of [hero.p1, other.p1]) { const update = copy.update; copy.update = async changes => { local++; return update(changes); }; }
  await on("p1", () => gear.reloadWeapon(hero.p1, p.gun)); await settle();
  game.combat.combatant = { actor: other.gm };
  await on("p1", () => gear.equipGear(other.p1, p2.hood, true)); await settle();
  const asked = sent.filter(s => s.from === "p1" && s.packet.type === "request").map(s => s.packet.action);
  assert.deepEqual([local, hero.p1.localWrites + other.p1.localWrites, asked], [0, 0, ["reloadWeapon", "gearChange"]]);
  assert.deepEqual([g.gun.system.ammo.value, g.ammo.system.quantity, g2.hood.system.equipped, g2.helm.system.equipped], [10, 0, true, false]);
  assert.deepEqual([hero.gm.system.actionLedger.actedRound, other.gm.system.actionLedger.actedRound], ["c:1", "c:1"]);
});
await check("two reloads at once cannot load more ammunition than the reserve held", async () => {
  const hero = character("doubleload"); const g = armed(hero.gm);
  const results = await on("gm", () => Promise.all([gear.reloadWeapon(hero.gm, g.gun), gear.reloadWeapon(hero.gm, g.gun)]));
  await settle();
  assert.deepEqual([g.gun.system.ammo.value, g.ammo.system.quantity, results.filter(Boolean).length], [10, 0, 1]);
});
await check("a reload or gear change whose writes land only in part is undone and refunded", async () => {
  {
    const hero = character("halfload"); inCombat(hero.gm);
    const g = armed(hero.gm, { refuse: change => change._id === "gun" });
    assert.equal(await on("gm", () => gear.reloadWeapon(hero.gm, g.gun)), false); await settle();
    assert.deepEqual([g.gun.system.ammo.value, g.ammo.system.quantity, hero.gm.system.actionLedger.spent ?? 0], [0, 10, 0]);
  }
  {
    const hero = character("halfswap"); inCombat(hero.gm);
    const g = armed(hero.gm, { refuse: change => change._id === "helm" });
    assert.equal(await on("gm", () => gear.equipGear(hero.gm, g.hood, true)), false); await settle();
    assert.deepEqual([g.hood.system.equipped, g.helm.system.equipped, hero.gm.system.actionLedger.spent ?? 0], [false, true, 0]);
  }
});
await check("the Reload and Gear Change requests carry ids only", () => {
  assert.equal(socket.validRelayPayload("reloadWeapon", { actorTokenUuid: "a", itemId: "gun" }), true);
  assert.equal(socket.validRelayPayload("gearChange", { actorTokenUuid: "a", itemId: "hood", kind: "equip" }), true);
  assert.equal(socket.validRelayPayload("reloadWeapon", { actorTokenUuid: "a", itemId: "gun", ammo: 10 }), false);
});
// A limited use paid on its own (Once a Snake, p.110) is debited on the active GM's
// client too: two clients reading their own copy of the ledger cannot both spend the
// last use.
function snake(copies) {
  for (const copy of copies) copy.items.push(Object.assign(new SMTItem(), { id: "snake", name: "Once a Snake", type: "skill", parent: copy,
    system: { skillType: "passive", cost: { resource: "none", value: 0 }, useLimit: { period: "scenario", count: 1 }, effectDescription: "" } }));
}
const snakeCards = () => game.messages.filter(m => String(m.content ?? "").includes("SMT.Passive.OnceASnake")).length;
await check("a standalone limited use from a player's and the GM's client spends one use once", async () => {
  const hero = character("snakeplayer"); snake([hero.p1, hero.gm, hero.gm2]);
  await Promise.all([
    on("p1", () => hero.p1.items.get("snake").use()),
    on("gm", () => hero.gm.items.get("snake").use())
  ]);
  await settle();
  const asked = sent.filter(s => s.from === "p1" && s.packet.type === "request").map(s => s.packet.action);
  assert.deepEqual([snakeCards(), hero.gm.system.useLedger, asked], [1, { "scenario:once a snake": 1 }, ["spendUse"]]);
});
await check("a standalone limited use from two GMs at once spends one use once", async () => {
  const hero = character("snakegms"); snake([hero.p1, hero.gm, hero.gm2]);
  await Promise.all([
    on("gm2", () => hero.gm2.items.get("snake").use()),
    on("gm", () => hero.gm.items.get("snake").use())
  ]);
  await settle();
  assert.deepEqual([snakeCards(), hero.gm.system.useLedger], [1, { "scenario:once a snake": 1 }]);
});
await check("a player's standalone limited use with no GM online is refused and spends nothing", async () => {
  const hero = character("snakealone"); snake([hero.p1, hero.gm, hero.gm2]);
  const active = users.activeGM; users.activeGM = null;
  try { await on("p1", () => hero.p1.items.get("snake").use()); await settle(); }
  finally { users.activeGM = active; }
  assert.deepEqual([snakeCards(), hero.p1.system.useLedger, hero.gm.system.useLedger], [0, {}, {}]);
});
await check("the standalone use request carries ids only", () => {
  assert.equal(socket.validRelayPayload("spendUse", { actorTokenUuid: "a", itemId: "snake" }), true);
  assert.equal(socket.validRelayPayload("spendUse", { actorTokenUuid: "a", itemId: "snake", spent: 0 }), false);
});
console.log(`${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);

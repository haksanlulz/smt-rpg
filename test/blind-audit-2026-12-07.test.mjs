// Regression cases from an independent code review (2026-12-07). Each case names the
// printed rule (page) or the runtime contract it pins.
// `node test/blind-audit-2026-12-07.test.mjs` (exit 0 pass, 1 fail).

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { SMT } from "../module/config.mjs";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const source = path => readFileSync(join(ROOT, path), "utf8");

// ------------------------------------------------------------------ harness
Math.clamp ??= (n, a, b) => Math.min(b, Math.max(a, n));
const settings = new Map();
const rolls = [];
const rolledFormulas = [];
function getProperty(obj, path) { return path.split(".").reduce((o, k) => o?.[k], obj); }
function setProperty(obj, path, value) {
  const keys = path.split("."); let o = obj;
  for (const k of keys.slice(0, -1)) o = o[k] ??= {};
  o[keys.at(-1)] = value;
}
const users = Object.assign([], { activeGM: null, get(id) { return this.find(u => u.id === id); } });
globalThis.CONFIG = { SMT, sounds: {} };
globalThis.CONST = { ACTIVE_EFFECT_MODES: { ADD: 2 }, GRID_TYPES: { SQUARE: 1 } };
globalThis.Actor = class { async _preUpdate() { return undefined; } };
globalThis.Item = class {};
globalThis.Combat = class {};
globalThis.Hooks = { on() {}, once() {}, callAll() {} };
globalThis.canvas = { tokens: { placeables: [] }, scene: null };
globalThis.game = {
  combat: null, messages: [], actors: new Map(), packs: new Map(),
  user: { id: "gm", isGM: true, targets: new Set() }, users,
  i18n: { localize: s => s, format: s => s },
  settings: { get: (_s, k) => settings.get(k), set: async (_s, k, v) => { settings.set(k, structuredClone(v)); return v; } },
  socket: { emitted: [], emit(_n, packet) { this.emitted.push(packet); }, on() {} }
};
game.actors.filter = fn => [...game.actors.values()].filter(fn);
globalThis.ui = { notifications: { warn() {}, info() {}, error() {} } };
globalThis.foundry = {
  utils: { deepClone: structuredClone, isEmpty: o => !Object.keys(o ?? {}).length, escapeHTML: s => String(s),
    randomID: () => `id${Math.random().toString(36).slice(2, 8)}`, getProperty, setProperty },
  applications: { handlebars: { renderTemplate: async () => "" } },
  data: { fields: new Proxy({}, { get: () => class {} }) },
  abstract: { TypeDataModel: class { async _preUpdate() { return undefined; } } }
};
globalThis.ChatMessage = { getSpeaker: () => ({}), create: async data => ({ ...data, id: "msg", setFlag: async () => {} }) };
globalThis.fromUuidSync = () => null;
globalThis.Roll = class {
  constructor(formula) { this.formula = formula; }
  async evaluate() {
    rolledFormulas.push(this.formula);
    this.total = rolls.length ? rolls.shift() : 5;
    this.dice = [{ results: [{ result: this.total }] }];
    return this;
  }
  async toMessage() { return {}; }
};

function effect(flags, extra = {}) {
  return { id: extra.id ?? `e${Math.random()}`, disabled: false, ...extra,
    flags: { "smt-rpg": flags },
    getFlag(_s, k) { return this.flags["smt-rpg"]?.[k]; },
    async delete() { this.deleted = true; } };
}
function actor(id = "hero", extra = {}) {
  const a = Object.assign(new SMTActor(), {
    id, uuid: `Actor.${id}`, name: id, type: "fiend", items: [], effects: [], flags: {},
    getActiveTokens: () => [], getFlag(_s, k) { return this.flags[k]; },
    testUserPermission: () => true, canUserModify: () => true,
    system: { level: 10, hp: { value: 100, max: 100 }, mp: { value: 50, max: 50 }, fatePoints: { value: 0, max: 5 },
      ailment: "none", deathAilment: false, curseAilment: false, actionLedger: {}, useLedger: {},
      affinities: { phys: "normal", mind: "normal", nerve: "normal", dark: "normal", fire: "normal" },
      ailmentAffinities: { mind: "normal", nerve: "normal", ruin: "normal", dark: "normal" },
      categoryAffinities: {}, physicalResistance: 0, magicalResistance: 0, macca: 0 },
    ...extra
  });
  a.update = async changes => { for (const [path, value] of Object.entries(changes)) setProperty(a, path, value); };
  a.createEmbeddedDocuments = async (_type, docs) => docs.map(d => {
    const e = effect(d.flags?.["smt-rpg"] ?? {}, { ...d, id: `e${a.effects.length}` });
    a.effects.push(e); return e;
  });
  a.deleteEmbeddedDocuments = async (_type, ids) => { a.effects = a.effects.filter(e => !ids.includes(e.id)); };
  game.actors.set(a.id, a);
  return a;
}

const { default: SMTActor } = await import("../module/documents/actor.mjs");
const { default: SMTItem } = await import("../module/documents/item.mjs");
const { buildSkillSystem } = await import("../module/helpers/skill-compendium.mjs");
const combat = await import("../module/helpers/combat.mjs");
const damage = await import("../module/helpers/damage.mjs");
const effects = await import("../module/helpers/effects.mjs");
const recovery = await import("../module/helpers/recovery.mjs");
const encounter = await import("../module/helpers/encounter.mjs");
const fusion = await import("../module/helpers/fusion.mjs");
const socket = await import("../module/helpers/socket.mjs");
const gear = await import("../module/helpers/gear.mjs");
const creation = await import("../module/helpers/character-creation.mjs");

let passed = 0, failed = 0;
async function check(name, fn) {
  const saved = { user: game.user, combat: game.combat };
  rolls.length = 0; rolledFormulas.length = 0;
  try { await fn(); passed++; }
  catch (error) { failed++; console.error(`FAIL ${name}\n    ${error.message.split("\n")[0]}`); }
  finally { game.user = saved.user; game.combat = saved.combat; }
}
const skill = (name, system) => Object.assign(new SMTItem(), { name, type: "skill", system });
const player = { id: "p1", isGM: false, targets: new Set() };
const warnings = [];
ui.notifications.warn = message => warnings.push(message);

// ------------------------------------------- relay: an unplaced player actor
await check("a player's consumable from an actor with no token relays by actor id", async () => {
  const owner = actor("unplaced");
  const tonic = Object.assign(new SMTItem(), { id: "tonic", name: "Medicine", type: "consumable", parent: owner,
    system: { consumableType: "healing", quantity: 2, hpRestore: 10, attackPower: 0, attackElement: "none" } });
  game.user = player; users.activeGM = { id: "gm" };
  game.socket.emitted.length = 0;
  try { await tonic.useConsumable(); } finally { users.activeGM = null; }
  const packet = game.socket.emitted.at(-1);
  assert.equal(packet?.action, "useConsumable");
  assert.equal(packet.data.actorTokenUuid, "unplaced");
});

// ---------------------------------- relay: a GM-only effect with no GM connected
for (const [name, system] of [
  ["Tarukaja", { buffEffect: "tarukaja" }],
  ["Tetraja", { barrier: "tetraja" }],
  ["Provoke", { buffEffect: "provoke" }],
  ["Trafuri", { effectDescription: "Escapes from combat." }]
]) {
  await check(`${name} with no GM connected is refused before any cost is paid`, async () => {
    const caster = actor(`c-${name}`);
    let spent = 0;
    caster.spendAction = async () => { spent++; return true; };
    caster.payCost = async () => { spent++; return true; };
    const item = Object.assign(new SMTItem(), { id: "s", name, type: "skill", parent: caster,
      system: { targets: "1", cost: 0, costType: "mp", grantsActions: 0, skillType: "magic", ...system } });
    const ally = actor(`ally-${name}`);
    const token = { id: "t", actor: ally, document: { uuid: `Actor.ally-${name}` } };
    game.user = player;
    warnings.length = 0;
    game.combat = { started: true, combatants: [] };
    await item.use({ targetTokens: [token] });
    assert.equal(spent, 0, "no action or cost spent");
    assert.ok(warnings.includes("SMT.Warnings.NoActiveGM"), "the player is told why");
  });
}

console.log(`${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);

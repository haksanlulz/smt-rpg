// An action whose own write was refused hands the action back (p.64 setup actions, p.71
// double movement): nothing happened, so the turn is not spent. A failed Aid roll
// still spends it.
import assert from "node:assert/strict";
import { SMT } from "../module/config.mjs";

Math.clamp ??= (n, a, b) => Math.min(b, Math.max(a, n));
const warned = [];
globalThis.CONFIG = { SMT, sounds: {} };
globalThis.CONST = { GRID_TYPES: { SQUARE: 1 } };
globalThis.Actor = class {};
globalThis.game = { combat: null, messages: [], actors: new Map(), user: { id: "gm", isGM: true, targets: new Set() },
  users: Object.assign([], { activeGM: null }), i18n: { localize: s => s, format: s => s }, settings: { get: () => true } };
globalThis.ui = { notifications: { warn: key => warned.push(key), info() {} } };
globalThis.foundry = { utils: { deepClone: structuredClone, escapeHTML: String, randomID: () => "rid" },
  applications: { handlebars: { renderTemplate: async () => "" } } };
globalThis.ChatMessage = { getSpeaker: () => ({}), create: async data => ({ id: "m", ...data }) };
globalThis.fromUuidSync = () => null;
const scene = { id: "map", grid: { type: 1, size: 100 }, tokens: [] };
globalThis.canvas = { scene };

const effects = await import("../module/helpers/effects.mjs");
const grid = await import("../module/helpers/tactical-grid.mjs");

let passed = 0, failed = 0;
async function check(name, fn) {
  warned.length = 0;
  game.combat = { id: "c", started: true, round: 2, turn: 0, combatant: null };
  try { await fn(); passed++; } catch (e) { failed++; console.error(`FAIL ${name}\n   `, e.message); }
}

// The actor's own ledger writes land; its effect writes, and any write whose path
// `refuse` matches, are dropped as a vetoing hook leaves them.
function actor(id, { refuse = () => false } = {}) {
  const a = {
    id, uuid: `Actor.${id}`, name: id, type: "npc", items: [], effects: [],
    canUserModify: () => true, canAct: () => true,
    system: { actionLedger: { key: "c:2:0", spent: 0 }, agilityTotal: 3, luckTN: 90, hp: { value: 20 } },
    actionState() { return { spent: this.system.actionLedger.spent ?? 0, remaining: 1 - (this.system.actionLedger.spent ?? 0) }; },
    async spendAction() {
      this.system.actionLedger = { ...this.system.actionLedger, spent: (this.system.actionLedger.spent ?? 0) + 1, actedRound: "c:2" };
      return true;
    },
    async update(changes) {
      for (const [path, value] of Object.entries(changes)) {
        if (refuse(path)) continue;
        const parts = path.split(".");
        let at = this;
        for (const part of parts.slice(0, -1)) at = at[part] ??= {};
        const last = parts.at(-1);
        if (last.startsWith("-=")) delete at[last.slice(2)];
        else if (value === globalThis._del) delete at[last];
        else at[last] = value;
      }
      return this;
    },
    async createEmbeddedDocuments() { return []; },
    async deleteEmbeddedDocuments() { return []; }
  };
  const doc = { id, uuid: `Scene.map.Token.${id}`, actor: a, parent: scene, x: 0, y: 0, width: 1, height: 1 };
  doc.object = { id, actor: a, document: doc };
  a.getActiveTokens = () => [doc.object];
  a.token = doc;
  scene.tokens = [doc];
  game.combat.combatant = { actor: a };
  game.actors.set(id, a);
  return a;
}
const ledger = a => ({ spent: a.system.actionLedger.spent, acted: "actedRound" in a.system.actionLedger });

await check("a refused Concentrate hands the action back", async () => {
  const a = actor("hero");
  assert.equal(await effects.applyConcentrate(a, "Agi"), null);
  assert.deepEqual(ledger(a), { spent: 0, acted: false });
  assert.deepEqual(warned, ["SMT.Write.Refused"]);
});
await check("a refused Defend hands the action back", async () => {
  const a = actor("hero");
  assert.equal(await effects.applyDefend(a), null);
  assert.deepEqual(ledger(a), { spent: 0, acted: false });
});
await check("an Aid the target refused hands the aider's action back", async () => {
  const aider = actor("aider"), target = actor("target");
  game.combat.combatant = { actor: aider };
  aider.rollPercentile = async () => ({ isSuccess: true });
  assert.equal(await effects.applyAid(aider, target, "Agi"), null);
  assert.deepEqual(ledger(aider), { spent: 0, acted: false });
});
await check("a failed Aid roll still spends the action", async () => {
  const aider = actor("aider"), target = actor("target");
  game.combat.combatant = { actor: aider };
  aider.rollPercentile = async () => ({ isSuccess: false });
  assert.deepEqual(await effects.applyAid(aider, target, "Agi"), { applied: false });
  assert.deepEqual(ledger(aider), { spent: 1, acted: true });
});
await check("a refused double move hands the action back", async () => {
  const a = actor("runner", { refuse: path => path.endsWith(".grid") });
  assert.equal(await grid.beginDoubleMove(a), false);
  assert.deepEqual(ledger(a), { spent: 0, acted: false });
  assert.equal(a.system.actionLedger.grid, undefined);
});
await check("a refund keeps a round the actor had already acted in", async () => {
  const a = actor("hero");
  a.system.actionLedger = { key: "c:2:0", spent: 0, actedRound: "c:1" };
  assert.equal(await effects.applyDefend(a), null);
  assert.deepEqual(a.system.actionLedger, { key: "c:2:0", spent: 0, actedRound: "c:1" });
});

console.log(`action-refund: ${passed} passed, ${failed} failed`);
if (failed) process.exit(1);

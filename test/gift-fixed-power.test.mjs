// A demon's HP gift heals by a power roll plus its magical power. Under the optional
// fixed power rule (p.59) that power roll is fixed for the giving demon, as an attack's
// is; otherwise it rolls 1d10x10.
import { SMT } from "../module/config.mjs";
globalThis.CONFIG = { SMT, sounds: {} };
let rolls = [], formulas = [], serial = 0, saved = {}, mode = "none", diceRuling = "whole";
const collection = items => Object.assign(items, { get(id) { return this.find(i => i.id === id); } });
function actor(id, type, system = {}) {
  return { id, uuid: "Actor." + id, name: id, type, items: collection([]), flags: {}, hasPlayerOwner: type !== "demon",
    system: { level: 3, hp: { value: 30, max: 200 }, mp: { value: 10, max: 10 }, macca: 0, fatePoints: { value: 0 }, ...system },
    getActiveTokens: () => [], getFlag(_s, k) { return this.flags[k]; }, async setFlag(_s, k, v) { this.flags[k] = v; },
    async update(updates) { for (const [key, value] of Object.entries(updates)) {
      const parts = key.split("."); let obj = this; for (const p of parts.slice(0, -1)) obj = obj[p] ??= {}; obj[parts.at(-1)] = value;
    } } };
}
const actors = collection([]);
globalThis.game = { user: { isGM: true }, users: {}, actors, messages: collection([]), packs: new Map(), combat: null,
  settings: { get: (_s, k) => k === "fixedPowerMode" ? mode : k === "partyState" ? saved : k === "ruling-fixedPowerDice" ? diceRuling : 0,
    set: async (_s, k, v) => { if (k === "partyState") saved = structuredClone(v); } },
  i18n: { localize: k => k, format: k => k } };
globalThis.ui = { notifications: { warn: () => {} } };
globalThis.fromUuidSync = uuid => actors.find(a => a.uuid === uuid);
globalThis.foundry = { data: { operators: { ForcedReplacement: { create: v => v } } }, utils: { randomID: () => String(++serial) },
  applications: { handlebars: { renderTemplate: async (_p, data) => JSON.stringify(data) },
    api: { DialogV2: { prompt: async () => null, confirm: async () => false } } } };
globalThis.ChatMessage = { getSpeaker: () => ({}), create: async data => ({ id: String(++serial), ...data }) };
globalThis.Roll = class {
  constructor(formula) { this.formula = formula; formulas.push(formula); }
  async evaluate() { this.total = rolls.shift(); return this; }
};
const n = await import("../module/helpers/negotiation.mjs");

let passed = 0, failed = 0;
function eq(actual, expected, label) {
  if (JSON.stringify(actual) === JSON.stringify(expected)) passed++;
  else { failed++; console.error(`${label}: expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`); }
}
const hpBand = SMT.talk.giftTable.find(e => e.kind === "hp").min;
async function gift() {
  const giver = actor("giver", "demon", { baseMagicalPower: 11 });
  const taker = actor("taker", "fiend");
  formulas = []; rolls = [hpBand, 73];
  await n.resolveGift(null, taker, giver);
  return { healed: taker.system.hp.value - 30, formulas };
}

mode = "none";
eq(await gift(), { healed: 84, formulas: ["1d10", "1d10x10"] }, "without the rule the heal rolls 1d10x10");
for (const setting of ["all", "npc"]) {
  mode = setting;
  eq(await gift(), { healed: SMT.fixedPower.dieValue + 11, formulas: ["1d10"] }, `fixed power (${setting}): the heal is fixed, with no power die`);
}

console.log(`Gift fixed power: ${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);

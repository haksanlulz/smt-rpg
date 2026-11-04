import assert from "node:assert/strict";
import { SMT } from "../module/config.mjs";
globalThis.CONFIG = { SMT, sounds: {} };
let rolls = [], serial = 0, saved = {}, actionCount = 0;
const collection = items => Object.assign(items, { get(id) { return this.find(i => i.id === id); } });
function actor(id, system = {}) {
  const result = { id, uuid: "Actor." + id, name: id, type: "fiend", items: collection([]), flags: {},
    system: { level: 3, negotiationTN: 30, hp: { value: 30, max: 100 }, mp: { value: 10, max: 10 }, macca: 200, fatePoints: { value: 3 }, reason: "Example", ...system },
    getActiveTokens: () => [], getFlag(_s,k) { return this.flags[k]; }, async setFlag(_s,k,v) { this.flags[k] = v; },
    async update(updates) { for (const [key,value] of Object.entries(updates)) {
      const parts = key.split("."); let obj = this; for (const p of parts.slice(0,-1)) obj = obj[p]; obj[parts.at(-1)] = value;
    } },
    async spendAction() { actionCount++; return true; },
    async createEmbeddedDocuments(_type, payloads) { this.items.push(...payloads.map(p => ({...p,id:String(++serial)}))); },
    toObject() { return { name: this.name, type: this.type, system: structuredClone(this.system), items: structuredClone([...this.items]) }; }
  }; return result;
}
const talker = actor("speaker"), target = actor("subject", { negotiable: true, clan: "fairy", baseMagicalPower: 11 });
target.type = "demon";
const skill = { id: "jive", name: "Jive Talk", type: "skill", system: { talk: { modifier: 10, impress: [], offend: [] } } };
talker.items.push(skill);
const actors = collection([talker,target]);
globalThis.game = { user: { isGM: true }, users: {}, actors, messages: collection([]), packs: new Map(), combat: null,
  settings: { get: (_s,k) => k === "partyState" ? saved : 0, set: async (_s,k,v) => { if (k === "partyState") saved = structuredClone(v); } },
  i18n: { localize: k => k, format: k => k } };
globalThis.ui = { notifications: { warn: () => {} } };
globalThis.fromUuidSync = uuid => actors.find(a => a.uuid === uuid);
globalThis.Roll = class { async evaluate() { assert.ok(rolls.length, "unexpected roll"); this.total = rolls.shift(); return this; } };
globalThis.foundry = { utils: { randomID: () => String(++serial) }, applications: {
  handlebars: { renderTemplate: async (_path, data) => JSON.stringify(data) },
  api: { DialogV2: { prompt: async () => "Example", confirm: async () => false } }
} };
globalThis.ChatMessage = { getSpeaker: () => ({}), create: async data => {
  const message = { id: String(++serial), ...data, getFlag(_s,k) { return this.flags?.["smt-rpg"]?.[k]; },
    async setFlag(_s,k,v) { this.flags ??= {}; this.flags["smt-rpg"] ??= {}; this.flags["smt-rpg"][k] = structuredClone(v); },
    async update(updates) { Object.assign(this, updates); } };
  game.messages.push(message); return message;
} };
const n = await import("../module/helpers/negotiation.mjs");
let passed = 0; const eq = (a,b) => { assert.deepEqual(a,b); passed++; };
rolls = [2]; // Demand is rolled first; the check is not.
const message = await n.startNegotiation({ talker, target, skill, relation: "neutral", configured: true });
eq(message.getFlag("smt-rpg","negotiationData").phase, "demand");
eq(actionCount, 1);
eq(rolls.length, 0);
eq(message.getFlag("smt-rpg","negotiationData").demand.amount, 50);
rolls = [50];
await n.payNegotiationDemand(message, true);
eq(talker.system.macca, 150);
eq(message.getFlag("smt-rpg","negotiationData").check.tn, 40);
eq(message.getFlag("smt-rpg","negotiationData").pending.node, "NR");
await n.payNegotiationDemand(message, true);
eq(talker.system.macca, 150);
await n.adjustNegotiationFate(message, "boost");
eq(talker.system.fatePoints.value, 2);
eq(message.getFlag("smt-rpg","negotiationData").pending.node, "IM");
await n.adjustNegotiationFate(message, "boost");
eq(talker.system.fatePoints.value, 1);
eq(message.getFlag("smt-rpg","negotiationData").check.tn, 80);
await n.confirmNegotiation(message);
eq(message.getFlag("smt-rpg","negotiationData").demand.kind, "question");
rolls = [20];
await n.payNegotiationDemand(message, true);
eq(talker.system.endorsements, { Example: 1 });
eq(saved.cards, undefined); // No irreversible result until support/Fate window closes.
await n.confirmNegotiation(message);
eq(saved.cards.length, 1);
eq(target.flags.departed, true);
await n.confirmNegotiation(message);
eq(saved.cards.length, 1);
rolls = [4, 7];
await n.resolveGift(null, talker, target);
eq(talker.system.hp.value, 48); // effect die 7 + demon Spell Effect 11.
eq(rolls.length, 0);
// Basic Talk has no +20 skill modifier.
saved = {};
rolls = [1];
const basic = await n.startNegotiation({ talker, target, relation: "neutral", configured: true });
rolls = [25];
await n.payNegotiationDemand(basic, false);
eq(basic.getFlag("smt-rpg","negotiationData").check.tn, 30);
eq(basic.getFlag("smt-rpg","negotiationData").pending.terminal, null);
saved = {};
rolls = [2];
const supported = await n.startNegotiation({ talker, target, relation: "neutral", configured: true });
const helper = actor("helper", { negotiationTN: 40 });
actors.push(helper);
let supportAction = false;
helper.spendAction = async options => { supportAction = options.support; return true; };
const haggle = { id: "haggle", name: "Haggle", actor: helper, system: { skillType: "talk-support", talk: { modifier: 20 } } };
helper.items.push(haggle);
rolls = [65];
await n.useTalkSupport(haggle, supported);
eq(supportAction, true);
eq(supported.getFlag("smt-rpg","negotiationData").demand.amount, 50);
eq(supported.getFlag("smt-rpg","negotiationData").phase, "support");
await n.adjustNegotiationFate(supported, "boost");
eq(helper.system.fatePoints.value, 2);
await n.confirmNegotiation(supported);
eq(supported.getFlag("smt-rpg","negotiationData").demand.amount, 25);
eq(supported.getFlag("smt-rpg","negotiationData").phase, "demand");
await n.useTalkSupport(haggle, supported);
eq(supported.getFlag("smt-rpg","negotiationData").demand.amount, 25);
console.log(passed + " passed, 0 failed");

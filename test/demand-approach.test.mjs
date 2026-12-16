// A failed demand approach follows the talk flowchart (pp.74-76) instead of always
// turning the demon Angry. p.76: an approach skill that demands macca or items makes
// only one Negotiation check; p.75: when the talk Breaks, the Break field of the
// current space applies, and any fumble makes the Break Angry. Also covers the
// negotiation card's Fate "lower" choice (p.298).
// `node test/demand-approach.test.mjs` (exit 0 pass, 1 fail).

import assert from "node:assert/strict";
import { SMT } from "../module/config.mjs";
globalThis.CONFIG = { SMT, sounds: {} };
let rolls = [], serial = 0, saved = {};
const collection = items => Object.assign(items, { get(id) { return this.find(i => i.id === id); } });
function actor(id, system = {}) {
  return { id, uuid: "Actor." + id, name: id, type: "fiend", items: collection([]), flags: {},
    system: { level: 3, negotiationTN: 30, hp: { value: 30, max: 100 }, mp: { value: 10, max: 10 }, macca: 200,
      fatePoints: { value: 3 }, reason: "", drops: { macca: 40, normalItems: "" }, ...system },
    getActiveTokens: () => [], getFlag(_s, k) { return this.flags[k]; }, async setFlag(_s, k, v) { this.flags[k] = v; },
    async unsetFlag(_s, k) { delete this.flags[k]; },
    async update(updates) { for (const [key, value] of Object.entries(updates)) {
      const parts = key.split("."); let obj = this; for (const p of parts.slice(0, -1)) obj = obj[p] ??= {}; obj[parts.at(-1)] = value;
    } },
    async spendAction() { return true; },
    async createEmbeddedDocuments(_type, payloads) { const docs = payloads.map(p => ({ ...p, id: String(++serial) })); this.items.push(...docs); return docs; },
    toObject() { return { name: this.name, type: this.type, system: structuredClone(this.system) }; } };
}
const actors = collection([]);
globalThis.game = { user: { isGM: true }, users: {}, actors, messages: collection([]), packs: new Map(), combat: null,
  settings: { get: (_s, k) => k === "partyState" ? saved : 0, set: async (_s, k, v) => { if (k === "partyState") saved = structuredClone(v); } },
  i18n: { localize: k => k, format: k => k } };
globalThis.ui = { notifications: { warn: () => {} } };
globalThis.fromUuidSync = uuid => actors.find(a => a.uuid === uuid);
globalThis.Roll = class { async evaluate() { assert.ok(rolls.length, "unexpected roll"); this.total = rolls.shift(); return this; } };
// These stand-ins replace a flag on every setFlag, as ForcedReplacement does.
globalThis.foundry = { data: { operators: { ForcedReplacement: { create: v => v } } }, utils: { randomID: () => String(++serial) }, applications: {
  handlebars: { renderTemplate: async (_path, data) => JSON.stringify(data) },
  api: { DialogV2: { prompt: async () => "macca", confirm: async () => false } }
} };
globalThis.ChatMessage = { getSpeaker: () => ({}), create: async data => {
  const message = { id: String(++serial), ...data, getFlag(_s, k) { return this.flags?.["smt-rpg"]?.[k]; },
    async setFlag(_s, k, v) { this.flags ??= {}; this.flags["smt-rpg"] ??= {}; this.flags["smt-rpg"][k] = structuredClone(v); },
    async update(updates) { Object.assign(this, updates); } };
  game.messages.push(message); return message;
} };
const rules = await import("../module/helpers/negotiation-rules.mjs");
const n = await import("../module/helpers/negotiation.mjs");

let passed = 0, failed = 0;
async function check(name, fn) {
  try { await fn(); passed++; } catch (e) { failed++; console.error("FAIL", name, "\n ", e.message); }
}
const chart = SMT.talk.chart;
const OUTCOMES = ["critical", "success", "failure", "autoFail", "fumble"];

// ------------------------------------------------------------------ the rule itself
await check("sweep: every space x met/not met x outcome follows pp.75-76", () => {
  for (const node of Object.keys(chart)) for (const met of [true, false]) for (const outcome of OUTCOMES) {
    const got = rules.demandApproachOutcome(node, met, outcome, "break");
    const want = outcome === "fumble" ? "angry"
      : ["success", "critical"].includes(outcome) ? "deal" : chart[node][1];
    assert.deepEqual(got, { node, terminal: want }, `${node} met=${met} ${outcome}`);
  }
  assert.equal(rules.demandApproachOutcome("XX", true, "success"), null);
});
await check("demandFailure: default break; arrow follows a met demand's black arrow to its Break", () => {
  for (const node of Object.keys(chart)) for (const met of [true, false]) {
    assert.deepEqual(rules.demandApproachOutcome(node, met, "failure"), { node, terminal: chart[node][1] }, `default ${node} ${met}`);
    const next = chart[node][3];
    const want = met && next && next !== "deal" && chart[next] ? { node: next, terminal: chart[next][1] } : { node, terminal: chart[node][1] };
    assert.deepEqual(rules.demandApproachOutcome(node, met, "failure", "arrow"), want, `arrow ${node} ${met}`);
    assert.deepEqual(rules.demandApproachOutcome(node, met, "fumble", "arrow"), { node, terminal: "angry" });
  }
  assert.ok(Object.keys(chart).some(node => chart[node][3] && chart[node][3] !== "deal" && chart[chart[node][3]]?.[1] !== chart[node][1]), "some arrow changes the Break");
});
await check("a failed demand approach is not always Angry: Leave and Gift spaces exist", () => {
  const breaks = new Set(Object.keys(chart).map(node => rules.demandApproachOutcome(node, false, "failure").terminal));
  assert.ok(breaks.has("leave") && breaks.has("gift") && breaks.has("angry"), [...breaks].join());
});

// ------------------------------------------------------------------ the card flow
let run = 0;
async function demandTalk({ relation, met, checkRoll, skillName = "Pester" }) {
  run++;
  saved = {};
  const talker = actor("talker" + run), target = actor("demon" + run, { negotiable: true, clan: "fairy" });
  target.type = "demon";
  const skill = { id: "s" + run, name: skillName, type: "skill", system: { talk: { impress: [], offend: [] } } };
  talker.items.push(skill); actors.push(talker, target);
  rolls = [2];
  const message = await n.startNegotiation({ talker, target, skill, relation, rewardChoice: "macca", configured: true });
  const data = () => message.getFlag("smt-rpg", "negotiationData");
  assert.equal(data().mode, "demand");
  assert.equal(data().phase, "demand", "the space's demand comes first (p.74)");
  assert.equal(data().check, null, "no check before the demand is answered");
  assert.equal(rolls.length, 0);
  if (data().demand.kind === "item") talker.items.push({ id: "gift" + run, name: data().demand.itemName,
    type: "consumable", system: { quantity: 1 }, async update(u) { this.system.quantity = u["system.quantity"]; } });
  rolls = [checkRoll];
  await n.payNegotiationDemand(message, met);
  assert.equal(rolls.length, 0, "exactly one Negotiation check (p.76)");
  assert.equal(data().phase, "check");
  return { talker, target, message, data };
}
// NM (normal, neutral): demand macca, Break "leave". NR (opposed): demand item, Break "angry".
// TN = 30 + 20 approach bonus = 50; 3 is a critical, 40 a success, 70 a failure, 100 a fumble.
for (const met of [true, false]) {
  await check(`NM, met=${met}: a failure Breaks to Leave, not Angry`, async () => {
    const { talker, target, message, data } = await demandTalk({ relation: "neutral", met, checkRoll: 70 });
    if (met) assert.equal(talker.system.macca, 200 - 50, "the met macca demand is paid");
    assert.deepEqual(data().pending, { node: "NM", terminal: "leave" });
    await n.confirmNegotiation(message);
    assert.equal(data().outcome, "leave");
    assert.equal(target.flags.talkAngry, undefined);
  });
  await check(`NM, met=${met}: a success is the Deal with defeat macca`, async () => {
    const { talker, message, data } = await demandTalk({ relation: "neutral", met, checkRoll: 40 });
    const before = talker.system.macca;
    assert.equal(data().pending.terminal, "deal");
    await n.confirmNegotiation(message);
    assert.equal(talker.system.macca, before + 40);
  });
  await check(`NM, met=${met}: a critical doubles the defeat macca`, async () => {
    const { talker, message } = await demandTalk({ relation: "neutral", met, checkRoll: 3 });
    const before = talker.system.macca;
    await n.confirmNegotiation(message);
    assert.equal(talker.system.macca, before + 80);
  });
  await check(`NM, met=${met}: a fumble's Break is Angry`, async () => {
    const { target, message, data } = await demandTalk({ relation: "neutral", met, checkRoll: 100 });
    assert.equal(data().pending.terminal, "angry");
    await n.confirmNegotiation(message);
    assert.equal(target.flags.talkAngry, true);
  });
  await check(`NR, met=${met}: a failure on an Angry space stays Angry`, async () => {
    const { data } = await demandTalk({ relation: "opposed", met, checkRoll: 70 });
    assert.deepEqual(data().pending, { node: "NR", terminal: "angry" });
  });
}
await check("Fate on the one check re-reads the Break: raising turns Leave into the Deal", async () => {
  const { talker, data, message } = await demandTalk({ relation: "neutral", met: false, checkRoll: 60 });
  assert.equal(data().pending.terminal, "leave");
  await n.adjustNegotiationFate(message, "boost");
  assert.equal(data().check.tn, 70);
  assert.equal(data().pending.terminal, "deal");
  assert.equal(talker.system.fatePoints.value, 2);
});

// ------------------------------------------------------------------ p.298 on the talk card
await check("negotiation Fate may lower the TN by 20, repeatedly", async () => {
  const { talker, data, message } = await demandTalk({ relation: "neutral", met: false, checkRoll: 45 });
  assert.equal(data().pending.terminal, "deal");
  await n.adjustNegotiationFate(message, "lower");
  assert.equal(data().check.tn, 30);
  assert.equal(data().pending.terminal, "leave");
  await n.adjustNegotiationFate(message, "lower");
  assert.equal(data().check.tn, 10);
  assert.equal(talker.system.fatePoints.value, 1);
  assert.equal(data().fateUsed.lower, 2);
  await n.adjustNegotiationFate(message, "sideways");
  assert.equal(data().check.tn, 10);
  assert.equal(talker.system.fatePoints.value, 1);
});

console.log(`demand-approach: ${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);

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
      const parts = key.split("."); let obj = this; for (const p of parts.slice(0,-1)) obj = obj[p] ??= {}; obj[parts.at(-1)] = value;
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
// p.76 optional high-level demands retain an explicit GM choice, not an
// invented multiplier. Later payment uses the adjusted amount exactly once.
foundry.applications.api.DialogV2.prompt = async () => 83;
await n.adjustNegotiationDemand(supported);
eq(supported.getFlag("smt-rpg", "negotiationData").demand.amount, 83);
for (const value of [-1, 2.5, Infinity, null]) {
  foundry.applications.api.DialogV2.prompt = async () => value;
  await n.adjustNegotiationDemand(supported);
  eq(supported.getFlag("smt-rpg", "negotiationData").demand.amount, 83);
}
game.user.isGM = false;
foundry.applications.api.DialogV2.prompt = async () => { throw Error("player must not edit demand"); };
await n.adjustNegotiationDemand(supported);
eq(supported.getFlag("smt-rpg", "negotiationData").demand.amount, 83);
game.user.isGM = true;
const beforePayment = talker.system.macca;
rolls = [25];
await n.payNegotiationDemand(supported, true);
eq(talker.system.macca, beforePayment - 83);
foundry.applications.api.DialogV2.prompt = async () => 999;
await n.adjustNegotiationDemand(supported); // Already paid: cannot alter a check.
eq(supported.getFlag("smt-rpg", "negotiationData").demand.amount, 83);
// Real HTMLFormControlsCollection has an item() method: a field named "item"
// must use namedItem(), otherwise Trade discards a valid selected offer.
saved = {};
target.system.drops = { macca: 70, normalItems: "Medicine, Chakra Drop" };
const offered = { id: "offered", name: "Life Stone", type: "consumable", system: { quantity: 2 },
  async update(data) { this.system.quantity = data["system.quantity"]; } };
talker.items.push(offered, { id: "spare", name: "Chakra Drop", type: "consumable", system: { quantity: 1 },
  async update(data) { this.system.quantity = data["system.quantity"]; } });
let choices = [offered.id, "1"];
foundry.applications.api.DialogV2.prompt = async options => options.ok.callback(null, { form: { elements: {
  item() {}, namedItem: name => { assert.equal(name, "item"); return { value: choices.shift() }; }
} } });
rolls = [2];
const trade = await n.startNegotiation({ talker, target, skill: { name: "Trade", system: { talk: { modifier: 20 } } }, relation: "neutral", configured: true });
eq(trade?.getFlag("smt-rpg", "negotiationData").tradeItemId, "offered");
eq(trade?.getFlag("smt-rpg", "negotiationData").tradeRewardName, "Chakra Drop");
// A demand approach answers the space's demand, then makes its one check (p.74-76).
rolls = [25];
await n.payNegotiationDemand(trade, false);
await n.confirmNegotiation(trade);
eq(offered.system.quantity, 1);
eq(talker.items.get("spare").system.quantity, 2);
eq(game.messages.at(-1).content.includes("SMT.Talk.Outcome.RewardDeal"), true);
const adjusted = structuredClone(supported.getFlag("smt-rpg", "negotiationData"));
Object.assign(adjusted, { phase: "demand", demand: { kind: "item", itemName: "Life Stone", gmChoice: true } });
await supported.setFlag("smt-rpg", "negotiationData", adjusted);
foundry.applications.api.DialogV2.prompt = async () => "  Chakra Drop  ";
await n.adjustNegotiationDemand(supported);
eq(supported.getFlag("smt-rpg", "negotiationData").demand, { kind: "item", itemName: "Chakra Drop", gmChoice: false });
foundry.applications.api.DialogV2.prompt = async () => " ";
await n.adjustNegotiationDemand(supported);
eq(supported.getFlag("smt-rpg", "negotiationData").demand.itemName, "Chakra Drop");
// A failed card write after a paid demand: the retry does not charge again.
{
  const payer = actor("speaker26"), demon = actor("subject26", { negotiable: true, clan: "fairy", baseMagicalPower: 11 });
  demon.type = "demon"; payer.items.push(skill); actors.push(payer, demon);
  rolls = [2];
  const card = await n.startNegotiation({ talker: payer, target: demon, skill, relation: "neutral", configured: true });
  const setFlag = card.setFlag; let fail = true;
  card.setFlag = async (...a) => { if (fail) { fail = false; throw new Error("card write failed"); } return setFlag.apply(card, a); };
  rolls = [50];
  await assert.rejects(n.payNegotiationDemand(card, true), /card write failed/);
  rolls = [50];
  await n.payNegotiationDemand(card, true);
  eq(payer.system.macca, 150);
  eq(card.getFlag("smt-rpg", "negotiationData").phase, "check");
}
// An item demand whose grant to the demon failed: the retry neither takes a second
// item from the talker nor loses the first.
{
  const payer = actor("speaker26b"), demon = actor("subject26b", { negotiable: true, clan: "fairy", baseMagicalPower: 11 });
  demon.type = "demon"; actors.push(payer, demon);
  payer.items.push({ id: "gem26", name: "Chakra Drop", type: "consumable", system: { quantity: 2 },
    async update(u) { this.system.quantity = u["system.quantity"]; }, toObject() { return { name: this.name, type: this.type, system: { ...this.system } }; } });
  const card = await ChatMessage.create({ flags: { "smt-rpg": { negotiationData: {
    mode: "ordinary", node: "NR", phase: "demand", demand: { kind: "item", itemName: "Chakra Drop" },
    talkerTokenUuid: "speaker26b", targetTokenUuid: "subject26b", modifier: 0, bonus: 0, fateUsed: {} } } } });
  const prompt = foundry.applications.api.DialogV2.prompt;
  foundry.applications.api.DialogV2.prompt = async () => "gem26";
  const create = demon.createEmbeddedDocuments; let fail = true;
  demon.createEmbeddedDocuments = async (...a) => { if (fail) { fail = false; throw new Error("grant failed"); } return create.apply(demon, a); };
  try {
    await assert.rejects(n.payNegotiationDemand(card, true), /grant failed/);
    rolls = [50];
    await n.payNegotiationDemand(card, true);
  } finally { foundry.applications.api.DialogV2.prompt = prompt; }
  eq(payer.items.get("gem26").system.quantity, 1);
  eq(demon.items.filter(i => i.name === "Chakra Drop").length, 1);
  eq(card.getFlag("smt-rpg", "negotiationData").phase, "check");
}
// A deal whose reward delivery failed stays open, and the retry delivers it once.
{
  const payer = actor("speaker27"), demon = actor("subject27", { negotiable: true, clan: "fairy" });
  demon.type = "demon"; actors.push(payer, demon);
  const card = await ChatMessage.create({ flags: { "smt-rpg": { negotiationData: {
    mode: "demand", node: "NR", phase: "check", skillName: "Trade", tradeRewardName: "Soma", met: true,
    check: { isSuccess: true, isCritical: false, isFumble: false, outcome: "success" },
    talkerTokenUuid: "speaker27", targetTokenUuid: "subject27", modifier: 0, bonus: 0, fateUsed: {} } } } });
  const create = payer.createEmbeddedDocuments; let fail = true;
  payer.createEmbeddedDocuments = async (...a) => { if (fail) { fail = false; throw new Error("reward write failed"); } return create.apply(payer, a); };
  await assert.rejects(n.confirmNegotiation(card), /reward write failed/);
  eq(!!card.getFlag("smt-rpg", "negotiationData").resolved, false);
  await n.confirmNegotiation(card);
  eq(payer.items.filter(i => i.name === "Soma").length, 1);
  eq(card.getFlag("smt-rpg", "negotiationData").resolved, true);
  eq(card.getFlag("smt-rpg", "negotiationData").outcome, "deal");
  await n.confirmNegotiation(card);
  eq(payer.items.filter(i => i.name === "Soma").length, 1);
}
// The deal card names what the demon handed over, even when its first write failed.
// Seen live: a met demand paid 22 macca and the card only said "fulfills your request".
{
  const strings = JSON.parse((await import("node:fs")).readFileSync(new URL("../lang/en.json", import.meta.url), "utf8"));
  const format = game.i18n.format, localize = game.i18n.localize;
  game.i18n.localize = k => strings[k] ?? k;
  game.i18n.format = (k, d = {}) => (strings[k] ?? k).replace(/\{(\w+)\}/g, (_m, key) => String(d[key] ?? `{${key}}`));
  const lastNotice = () => game.messages.filter(m => typeof m.content === "string" && m.content.includes("effect-notice")).at(-1)?.content ?? "";
  for (const [skillName, drops, isCritical, expect] of [
    ["Loan", { macca: 22 }, false, "You receive 22 macca."],
    ["Loan", { macca: 22 }, true, "You receive 44 macca."],
    ["Trade", { macca: 0 }, true, "You receive Soma ×2."]
  ]) {
    const payer = actor("speaker" + skillName + isCritical, { macca: 0 }), demon = actor("subject" + skillName + isCritical, { negotiable: true, clan: "fairy", drops });
    demon.type = "demon"; actors.push(payer, demon);
    const card = await ChatMessage.create({ flags: { "smt-rpg": { negotiationData: {
      mode: "demand", node: "NR", phase: "check", skillName, met: true, ...(skillName === "Trade" ? { tradeRewardName: "Soma" } : {}),
      check: { isSuccess: true, isCritical, isFumble: false, outcome: isCritical ? "critical" : "success" },
      talkerTokenUuid: payer.id, targetTokenUuid: demon.id, modifier: 0, bonus: 0, fateUsed: {} } } } });
    // The departure fails once after the reward landed; the retry skips the reward and must still name it.
    const setFlag = demon.setFlag; let fail = skillName === "Loan" && !isCritical;
    demon.setFlag = async (...a) => { if (fail) { fail = false; throw new Error("depart failed"); } return setFlag.apply(demon, a); };
    const before = game.messages.length;
    try { await n.confirmNegotiation(card); } catch { await n.confirmNegotiation(card); }
    eq(fail, false);
    eq(card.getFlag("smt-rpg", "negotiationData").resolved, true);
    eq(game.messages.length > before && lastNotice().includes(expect), true);
  }
  // Gift cards name the gem and the HP recovered (seen live: "gives you a gem." with an Agate received).
  const giver = actor("giftGiver", { baseMagicalPower: 11 }), taker = actor("giftTaker", { hp: { value: 30, max: 100 } });
  const band = kind => SMT.talk.giftTable.find(e => e.kind === kind).min;
  const gemName = strings[SMT.talk.gemTable.find(e => 1 >= e.min && 1 <= e.max).label];
  rolls = [band("gem"), 1];
  await n.resolveGift(null, taker, giver);
  eq(lastNotice().includes("You receive " + gemName + "."), true);
  eq(taker.items.some(i => i.name === gemName), true);
  rolls = [band("hp"), 7];
  await n.resolveGift(null, taker, giver);
  eq(lastNotice().includes("giftTaker recovers 18 HP."), true);
  taker.system.hp.value = 95;
  rolls = [band("hp"), 7];
  await n.resolveGift(null, taker, giver);
  eq(lastNotice().includes("giftTaker recovers 5 HP."), true);
  game.i18n.format = format; game.i18n.localize = localize;
}
console.log(passed + " passed, 0 failed");

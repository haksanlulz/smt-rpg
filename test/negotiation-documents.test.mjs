import assert from "node:assert/strict";
import { SMT } from "../module/config.mjs";
globalThis.CONFIG = { SMT, sounds: {} };
let rolls = [], serial = 0, saved = {}, actionCount = 0;
// An item stand-in keeps every path it is given, as a document update does.
const writeInto = (doc, updates) => { for (const [key, value] of Object.entries(updates)) { const parts = key.split("."); let obj = doc; for (const p of parts.slice(0, -1)) obj = obj[p] ??= {}; obj[parts.at(-1)] = value; } };
const collection = items => Object.assign(items, { get(id) { return this.find(i => i.id === id); } });
function actor(id, system = {}) {
  const result = { id, uuid: "Actor." + id, name: id, type: "fiend", items: collection([]), flags: {},
    system: { level: 3, negotiationTN: 30, hp: { value: 30, max: 100 }, mp: { value: 10, max: 10 }, macca: 200, fatePoints: { value: 3 }, reason: "Example", ...system },
    getActiveTokens: () => [], getFlag(_s,k) { return this.flags[k]; }, async setFlag(_s,k,v) { this.flags[k] = v; },
    async update(updates) { for (const [key,value] of Object.entries(updates)) {
      const parts = key.split("."); let obj = this; for (const p of parts.slice(0,-1)) obj = obj[p] ??= {}; obj[parts.at(-1)] = value;
    } },
    async spendAction() { actionCount++; return true; },
    async createEmbeddedDocuments(_type, payloads) { const docs = payloads.map(p => ({...p,id:String(++serial)})); this.items.push(...docs); return docs; },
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
// Foundry stores a flag's object with every dotted key expanded into nested objects.
function expandKeys(value) {
  if (!value || typeof value !== "object" || Array.isArray(value)) return value;
  const out = {};
  for (const [key, inner] of Object.entries(value)) {
    const parts = key.split("."), last = parts.pop(); let node = out;
    for (const part of parts) node = node[part] ??= {};
    node[last] = expandKeys(inner);
  }
  return out;
}
globalThis.Roll = class { async evaluate() { assert.ok(rolls.length, "unexpected roll"); this.total = rolls.shift(); return this; } };
// These stand-ins replace a flag on every setFlag, as ForcedReplacement does.
globalThis.foundry = { data: { operators: { ForcedReplacement: { create: v => v } } }, utils: { randomID: () => String(++serial) }, applications: {
  handlebars: { renderTemplate: async (_path, data) => JSON.stringify(data) },
  api: { DialogV2: { prompt: async () => "Example", confirm: async () => false } }
} };
globalThis.ChatMessage = { getSpeaker: () => ({}), create: async data => {
  const message = { id: String(++serial), ...data, getFlag(_s,k) { return this.flags?.["smt-rpg"]?.[k]; },
    async setFlag(_s,k,v) { this.flags ??= {}; this.flags["smt-rpg"] ??= {}; this.flags["smt-rpg"][k] = expandKeys(structuredClone(v)); },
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
  async update(data) { writeInto(this, data); } };
talker.items.push(offered, { id: "spare", name: "Chakra Drop", type: "consumable", system: { quantity: 1 },
  async update(data) { writeInto(this, data); } });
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
    async update(u) { writeInto(this, u); }, toObject() { return { name: this.name, type: this.type, system: { ...this.system } }; } });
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
// A met demand's card names what was paid (22 macca), beyond "fulfills your request".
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
  // Gift cards name the gem and the HP recovered (never a bare "gives you a gem.").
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
// p.113 Wine Party, used on a failed Negotiation check, gives later checks +10% TN.
// Nothing printed turns the failed check itself into a success.
{
  const speakerW = actor("speakerWine"), demon = actor("subjectWine", { negotiable: true, clan: "brute" });
  demon.type = "demon"; actors.push(speakerW, demon);
  const host = actor("hostWine", { negotiationTN: 60 }); actors.push(host);
  const wine = { id: "wine", name: "Wine Party", actor: host, system: { skillType: "talk-support", talk: { modifier: 20 } } };
  host.items.push(wine);
  const card = await ChatMessage.create({ flags: { "smt-rpg": { negotiationData: {
    mode: "ordinary", node: "NM", phase: "check", skillName: "", met: true, supportUsed: [],
    check: { isSuccess: false, isCritical: false, isFumble: false, outcome: "failure", result: 80, tn: 30 },
    pending: { node: "NR", terminal: null },
    talkerTokenUuid: speakerW.id, targetTokenUuid: demon.id, modifier: 0, bonus: 0, fateUsed: {} } } } });
  rolls = [10];
  await n.useTalkSupport(wine, card);
  eq(card.getFlag("smt-rpg", "negotiationData").phase, "support");
  await n.confirmNegotiation(card);
  const after = card.getFlag("smt-rpg", "negotiationData");
  eq(after.bonus, 10);
  eq(after.phase, "check");
  eq(after.check.outcome, "failure");
  eq(after.check.isSuccess, false);
  eq(after.pending, { node: "NR", terminal: null });
}
// p.73 sudden approach: talk even when Kagutsuchi is Full, with a demon that does
// not normally converse, and past the card limit. The other stoppers still apply.
{
  const confirm = foundry.applications.api.DialogV2.confirm;
  let shown = [];
  foundry.applications.api.DialogV2.confirm = async options => { shown.push(options.content); return false; };
  const speakerS = actor("speakerSudden"); actors.push(speakerS);
  const mute = actor("muteSudden", { negotiable: false, clan: "vile" }); mute.type = "demon"; actors.push(mute);
  rolls = [2];
  const talk = await n.startNegotiation({ talker: speakerS, target: mute, sudden: true, relation: "neutral", configured: true });
  eq(!!talk, true);
  eq(shown.length, 0);
  for (const system of [{ isBoss: true }, { ailment: "sleep" }, { deathAilment: true }]) {
    const blocked = actor("blockedSudden" + serial, { negotiable: true, clan: "fairy", ailment: "none", ...system });
    blocked.type = "demon"; actors.push(blocked);
    shown = [];
    eq(await n.startNegotiation({ talker: speakerS, target: blocked, sudden: true, relation: "neutral", configured: true }), null);
    eq(shown.length, 1);
  }
  foundry.applications.api.DialogV2.confirm = confirm;
}
// pp.73, 76: macca "you would've gotten by defeating the demon" is the defeat
// payout, with the Boss trait bonus (p.123), a raised demon's +10% per step
// (p.275) and the Boss HP/MP List figures (pp.124-125), not the raw drop.
{
  const cases = [
    [{ level: 10, isBoss: true, drops: { macca: 22 } }, {}, 22 + 10 * 10],
    [{ level: 7, drops: { macca: 100 } }, { sourceStatblock: { level: 5, skills: [] } }, 120],
    [{ level: 10, isBoss: true, drops: { macca: 22 }, bossListRow: { macca: 500, exp: 9 } }, {}, 500]
  ];
  for (const [system, flags, expected] of cases) {
    const payer = actor("speakerAsIf" + serial, { macca: 0 }), demon = actor("subjectAsIf" + serial, { negotiable: true, clan: "fairy", ...system });
    demon.type = "demon"; Object.assign(demon.flags, flags); actors.push(payer, demon);
    const card = await ChatMessage.create({ flags: { "smt-rpg": { negotiationData: {
      mode: "demand", node: "NR", phase: "check", skillName: "Loan", met: true,
      check: { isSuccess: true, isCritical: false, isFumble: false, outcome: "success" },
      talkerTokenUuid: payer.id, targetTokenUuid: demon.id, modifier: 0, bonus: 0, fateUsed: {} } } } });
    await n.confirmNegotiation(card);
    eq(payer.system.macca, expected);
  }
}
// p.76: an HP demand paid down to 0 HP is Death, and a dead PC cannot go on talking
// (p.67): the talk ends there, with no Negotiation check rolled for the dead.
{
  const payer = actor("hpPayer" + serial, { hp: { value: 4, max: 40 } }), demon = actor("hpDemon" + serial, { negotiable: true, clan: "fairy", hp: { value: 60, max: 60 } });
  demon.type = "demon"; actors.push(payer, demon);
  const card = await ChatMessage.create({ flags: { "smt-rpg": { negotiationData: {
    mode: "ordinary", node: "NL", phase: "demand", demand: { kind: "hp", amount: 6, id: "hpd" }, skillName: "Talk",
    talkerTokenUuid: payer.id, targetTokenUuid: demon.id, modifier: 0, bonus: 0, fateUsed: {}, supportUsed: [] } } } });
  rolls = [];
  let threw = null;
  try { await n.payNegotiationDemand(card, true); } catch (error) { threw = error.message; }
  const after = card.getFlag("smt-rpg", "negotiationData");
  eq([threw, payer.system.hp.value, payer.system.deathAilment], [null, 0, true]);
  eq([after.resolved, after.phase, after.check ?? null], [true, "resolved", null]);
}
// The lethal payment and the card's end are two writes. A retry after the card write
// fails must still end the talk: the dead do not roll another Negotiation check.
{
  const payer = actor("hpRetry" + serial, { hp: { value: 4, max: 40 } }), demon = actor("hpRetryDemon" + serial, { negotiable: true, clan: "fairy", hp: { value: 60, max: 60 } });
  demon.type = "demon"; actors.push(payer, demon);
  const card = await ChatMessage.create({ flags: { "smt-rpg": { negotiationData: {
    mode: "ordinary", node: "NL", phase: "demand", demand: { kind: "hp", amount: 6, id: "hpr" }, skillName: "Talk",
    talkerTokenUuid: payer.id, targetTokenUuid: demon.id, modifier: 0, bonus: 0, fateUsed: {}, supportUsed: [] } } } });
  const write = card.setFlag; let refuse = true;
  card.setFlag = async function (...args) { if (refuse) { refuse = false; throw new Error("card write failed"); } return write.apply(this, args); };
  rolls = [];
  try { await n.payNegotiationDemand(card, true); } catch { /* the first write fails */ }
  eq([payer.system.hp.value, payer.system.deathAilment], [0, true]);
  let threw = null;
  try { await n.payNegotiationDemand(card, true); } catch (error) { threw = error.message; }
  const after = card.getFlag("smt-rpg", "negotiationData");
  eq([threw, after.resolved, after.phase, after.check ?? null, after.pending?.terminal], [null, true, "resolved", null, "payerDied"]);
}
// A dead talker takes no action at all (p.67): a retry that refuses the demand after
// the lethal payment landed ends the talk too.
{
  const payer = actor("hpRefuse" + serial, { hp: { value: 4, max: 40 } }), demon = actor("hpRefuseDemon" + serial, { negotiable: true, clan: "fairy", hp: { value: 60, max: 60 } });
  demon.type = "demon"; actors.push(payer, demon);
  const card = await ChatMessage.create({ flags: { "smt-rpg": { negotiationData: {
    mode: "ordinary", node: "NL", phase: "demand", demand: { kind: "hp", amount: 6, id: "hpz" }, skillName: "Talk",
    talkerTokenUuid: payer.id, targetTokenUuid: demon.id, modifier: 0, bonus: 0, fateUsed: {}, supportUsed: [] } } } });
  const write = card.setFlag; let refuse = true;
  card.setFlag = async function (...args) { if (refuse) { refuse = false; throw new Error("card write failed"); } return write.apply(this, args); };
  rolls = [];
  try { await n.payNegotiationDemand(card, true); } catch { /* the first write fails */ }
  let threw = null;
  try { await n.payNegotiationDemand(card, false); } catch (error) { threw = error.message; }
  const after = card.getFlag("smt-rpg", "negotiationData");
  eq([threw, after.resolved, after.phase, after.check ?? null, after.pending?.terminal], [null, true, "resolved", null, "payerDied"]);
}
// A talker who died before answering (another attack, a damage zone) takes no action:
// refusing the demand ends the talk too, without a check (p.67).
{
  const payer = actor("deadRefuse" + serial, { hp: { value: 0, max: 40 }, deathAilment: true }), demon = actor("deadRefuseDemon" + serial, { negotiable: true, clan: "fairy", hp: { value: 60, max: 60 } });
  demon.type = "demon"; actors.push(payer, demon);
  const card = await ChatMessage.create({ flags: { "smt-rpg": { negotiationData: {
    mode: "ordinary", node: "NL", phase: "demand", demand: { kind: "macca", amount: 5, id: "mz" }, skillName: "Talk",
    talkerTokenUuid: payer.id, targetTokenUuid: demon.id, modifier: 0, bonus: 0, fateUsed: {}, supportUsed: [] } } } });
  rolls = [];
  let threw = null;
  try { await n.payNegotiationDemand(card, false); } catch (error) { threw = error.message; }
  const after = card.getFlag("smt-rpg", "negotiationData");
  eq([threw, after.resolved, after.check ?? null, after.pending?.terminal], [null, true, null, "talkerDied"]);
}
// A paid macca demand whose card write failed, then a talker who died before the retry:
// the dead take no action, paid or not.
{
  const payer = actor("deadPaid" + serial, { hp: { value: 0, max: 40 }, deathAilment: true, macca: 50 }), demon = actor("deadPaidDemon" + serial, { negotiable: true, clan: "fairy", hp: { value: 60, max: 60 } });
  demon.type = "demon"; actors.push(payer, demon);
  const card = await ChatMessage.create({ flags: { "smt-rpg": { negotiationData: {
    mode: "ordinary", node: "NL", phase: "demand", demand: { kind: "macca", amount: 5, id: "mp", paid: true }, skillName: "Talk",
    talkerTokenUuid: payer.id, targetTokenUuid: demon.id, modifier: 0, bonus: 0, fateUsed: {}, supportUsed: [] } } } });
  rolls = [];
  let threw = null;
  try { await n.payNegotiationDemand(card, true); } catch (error) { threw = error.message; }
  const after = card.getFlag("smt-rpg", "negotiationData");
  eq([threw, after.resolved, after.check ?? null, after.pending?.terminal], [null, true, null, "talkerDied"]);
}
// A delivery step whose effect landed but whose record on the card failed is not run
// again on the retry: the step is claimed on the card before it runs.
{
  const getter = actor("stoneTaker" + serial), stone = actor("stoneDemon" + serial, { negotiable: true, clan: "fairy" });
  stone.type = "demon"; actors.push(getter, stone);
  getter.createEmbeddedDocuments = async function (_t, payloads) {
    this.items.push(...payloads.map(p => ({ ...structuredClone(p), id: String(++serial),
      async update(u) { for (const [k, v] of Object.entries(u)) { const parts = k.split("."); let o = this; for (const s of parts.slice(0, -1)) o = o[s] ??= {}; o[parts.at(-1)] = v; } } })));
  };
  const card = await ChatMessage.create({ flags: { "smt-rpg": { negotiationData: {
    mode: "stone", node: "NL", phase: "delivering", delivered: [], pending: { terminal: "deal" }, skillName: "Talk",
    check: { isSuccess: true, isCritical: false }, talkerTokenUuid: getter.id, targetTokenUuid: stone.id,
    modifier: 0, bonus: 0, fateUsed: {}, supportUsed: [] } } } });
  const setFlag = card.setFlag; let writes = 0;
  card.setFlag = async function (...args) { if (!writes && getter.items.length) { writes++; throw new Error("card write failed"); } return setFlag.apply(this, args); };
  rolls = [1, 1];
  const first = await n.confirmNegotiation(card).catch(e => "threw " + e.message);
  card.setFlag = setFlag;
  rolls = [1, 1];
  const second = await n.confirmNegotiation(card).catch(e => "threw " + e.message);
  rolls = [];
  void first;
  eq(typeof second === "string" ? second : second?.phase, "resolved");
  const beads = getter.items.filter(i => i.name === "SMT.Talk.Item.Bead");
  eq(beads.reduce((sum, i) => sum + (i.system?.quantity ?? 1), 0) <= 1, true);
}
// A reward step that fails part-way gives, on retry, only what had not landed: each
// write carries its own receipt.
{
  const payer = actor("partial" + serial, { macca: 0 }), demon = actor("partialDemon" + serial, { negotiable: true, clan: "fairy", drops: { macca: 10, normalItems: "Alpha, Beta" } });
  demon.type = "demon"; actors.push(payer, demon);
  const create = payer.createEmbeddedDocuments; let fail = true;
  payer.createEmbeddedDocuments = async function (t, payloads) {
    if (fail && payloads.some(p => p.name === "Beta")) { fail = false; throw new Error("Beta write failed"); }
    return create.call(this, t, payloads);
  };
  const card = await ChatMessage.create({ flags: { "smt-rpg": { negotiationData: {
    mode: "demand", node: "NR", phase: "delivering", delivered: [], pending: { terminal: "deal" }, skillName: "Plead", rewardChoice: "both", met: true,
    check: { isSuccess: true, isCritical: false }, talkerTokenUuid: payer.id, targetTokenUuid: demon.id, modifier: 0, bonus: 0, fateUsed: {}, supportUsed: [] } } } });
  await assert.rejects(n.confirmNegotiation(card), /Beta write failed/);
  await n.confirmNegotiation(card);
  const count = name => payer.items.filter(i => i.name === name).reduce((s, i) => s + (i.system?.quantity ?? 1), 0);
  eq([payer.system.macca, count("Alpha"), count("Beta"), card.getFlag("smt-rpg", "negotiationData").resolved], [10, 1, 1, true]);
}
// A gift whose notice failed after it was given is not given again; the retry gives the
// same rolled gift once.
{
  const band = SMT.talk.giftTable.find(e => e.kind === "macca");
  const run = async (breakCard) => {
    const payer = actor("gift" + serial, { macca: 0 }), demon = actor("giftDemon" + serial, { negotiable: true, clan: "fairy", drops: { macca: 10 } });
    demon.type = "demon"; actors.push(payer, demon);
    const card = await ChatMessage.create({ flags: { "smt-rpg": { negotiationData: {
      mode: "ordinary", node: "NL", phase: "delivering", delivered: [], pending: { terminal: "gift" }, skillName: "Talk",
      check: { isSuccess: true, isCritical: false }, talkerTokenUuid: payer.id, targetTokenUuid: demon.id, modifier: 0, bonus: 0, fateUsed: {}, supportUsed: [] } } } });
    breakCard(card);
    rolls = [band.min];
    await n.confirmNegotiation(card).catch(() => null);
    rolls = [];
    await n.confirmNegotiation(card);
    return [payer.system.macca, card.getFlag("smt-rpg", "negotiationData").resolved];
  };
  // The notice after the macca fails once.
  eq(await run(() => {
    const create = ChatMessage.create; let fail = true;
    ChatMessage.create = async data => {
      if (fail && String(data?.content ?? "").includes("effect-notice")) { fail = false; ChatMessage.create = create; throw new Error("notice failed"); }
      return create(data);
    };
  }), [10, true]);
  // The card's first write lands but its acknowledgement is lost.
  eq(await run(card => {
    const setFlag = card.setFlag; let fail = true;
    card.setFlag = async function (...args) { await setFlag.apply(this, args); if (fail) { fail = false; throw new Error("ack lost"); } };
  }), [10, true]);
}
// A rolled gift is kept on the card before it is given. When the card refuses that
// write, nothing is given, so the retry's roll is the only gift.
{
  const band = SMT.talk.giftTable.find(e => e.kind === "macca"), gemBand = SMT.talk.giftTable.find(e => e.kind === "gem");
  const payer = actor("planGift" + serial, { macca: 0 }), demon = actor("planDemon" + serial, { negotiable: true, clan: "fairy", drops: { macca: 10 } });
  demon.type = "demon"; actors.push(payer, demon);
  const card = await ChatMessage.create({ flags: { "smt-rpg": { negotiationData: {
    mode: "ordinary", node: "NL", phase: "delivering", delivered: [], pending: { terminal: "gift" }, skillName: "Talk",
    check: { isSuccess: true, isCritical: false }, talkerTokenUuid: payer.id, targetTokenUuid: demon.id, modifier: 0, bonus: 0, fateUsed: {}, supportUsed: [] } } } });
  const setFlag = card.setFlag; let refuse = true;
  card.setFlag = async function (...args) { if (!refuse) return setFlag.apply(this, args); };
  rolls = [band.min];
  await assert.rejects(n.confirmNegotiation(card), /SMT\.Write\.Refused/);
  eq([payer.system.macca, payer.items.length], [0, 0]);
  refuse = false; rolls = [gemBand.min, 1];
  await n.confirmNegotiation(card);
  eq([payer.system.macca, payer.items.length, card.getFlag("smt-rpg", "negotiationData").resolved], [0, 1, true]);
}
// A talker who died before the check was confirmed takes no action (p.67).
{
  const payer = actor("deadTalker" + serial, { macca: 0, deathAilment: true, hp: { value: 0, max: 100 } }), demon = actor("deadDemon" + serial, { negotiable: true, clan: "fairy", drops: { macca: 20 } });
  demon.type = "demon"; actors.push(payer, demon);
  const card = await ChatMessage.create({ flags: { "smt-rpg": { negotiationData: {
    mode: "demand", node: "NR", phase: "check", skillName: "Loan", met: true,
    check: { isSuccess: true, isCritical: false, isFumble: false, outcome: "success" },
    talkerTokenUuid: payer.id, targetTokenUuid: demon.id, modifier: 0, bonus: 0, fateUsed: {} } } } });
  await n.confirmNegotiation(card);
  const after = card.getFlag("smt-rpg", "negotiationData");
  eq([payer.system.macca, after.resolved, after.pending?.terminal], [0, true, "talkerDied"]);
}
// An item demand whose record failed after the demon received the item: the retry does
// not hand the demon a second one.
{
  const payer = actor("speakerPaidItem"), demon = actor("subjectPaidItem", { negotiable: true, clan: "fairy", baseMagicalPower: 11 });
  demon.type = "demon"; actors.push(payer, demon);
  payer.items.push({ id: "gemPaid", name: "Chakra Drop", type: "consumable", system: { quantity: 2 },
    async update(u) { writeInto(this, u); }, toObject() { return { name: this.name, type: this.type, system: { ...this.system } }; } });
  const card = await ChatMessage.create({ flags: { "smt-rpg": { negotiationData: {
    mode: "ordinary", node: "NR", phase: "demand", demand: { kind: "item", itemName: "Chakra Drop" },
    talkerTokenUuid: payer.id, targetTokenUuid: demon.id, modifier: 0, bonus: 0, fateUsed: {} } } } });
  const prompt = foundry.applications.api.DialogV2.prompt;
  foundry.applications.api.DialogV2.prompt = async () => "gemPaid";
  const setFlag = card.setFlag; let fail = true;
  card.setFlag = async function (...args) { if (fail && args[2]?.demand?.paid) { fail = false; throw new Error("card write failed"); } return setFlag.apply(this, args); };
  try {
    await assert.rejects(n.payNegotiationDemand(card, true), /card write failed/);
    rolls = [50];
    await n.payNegotiationDemand(card, true);
  } finally { foundry.applications.api.DialogV2.prompt = prompt; card.setFlag = setFlag; }
  eq(payer.items.get("gemPaid").system.quantity, 1);
  eq(demon.items.filter(i => i.name === "Chakra Drop").reduce((sum, i) => sum + (i.system?.quantity ?? 1), 0), 1);
}
// A target that died before the deal was confirmed cannot act (p.67): the talk closes
// and no card is made from the dead demon.
{
  const speakerD = actor("speakerDeadTarget"), demon = actor("deadTarget", { negotiable: true, clan: "fairy", hp: { value: 0, max: 40 }, deathAilment: true });
  demon.type = "demon"; actors.push(speakerD, demon);
  const before = structuredClone(saved?.cards ?? []).length;
  const card = await ChatMessage.create({ flags: { "smt-rpg": { negotiationData: {
    mode: "ordinary", node: "IM", phase: "check", skillName: "", met: true, supportUsed: [],
    check: { isSuccess: true, isCritical: false, isFumble: false, outcome: "success", result: 10, tn: 30 },
    talkerTokenUuid: speakerD.id, targetTokenUuid: demon.id, modifier: 0, bonus: 0, fateUsed: {} } } } });
  await n.confirmNegotiation(card);
  const after = card.getFlag("smt-rpg", "negotiationData");
  eq([after.resolved, after.pending?.terminal, (saved?.cards ?? []).length], [true, "targetDied", before]);
  // The same holds for a demand answered after the target died.
  const demandCard = await ChatMessage.create({ flags: { "smt-rpg": { negotiationData: {
    mode: "ordinary", node: "NR", phase: "demand", demand: { kind: "macca", amount: 10 },
    talkerTokenUuid: speakerD.id, targetTokenUuid: demon.id, modifier: 0, bonus: 0, fateUsed: {} } } } });
  const macca = speakerD.system.macca;
  await n.payNegotiationDemand(demandCard, true);
  const closed = demandCard.getFlag("smt-rpg", "negotiationData");
  eq([closed.resolved, closed.pending?.terminal, speakerD.system.macca], [true, "targetDied", macca]);
}
// Negotiation Fate goes through the shared per-payer queue, so two cards changed at
// once cannot both spend one remaining point.
{
  const src = (await import("node:fs")).readFileSync(new URL("../module/helpers/negotiation.mjs", import.meta.url), "utf8");
  const at = src.indexOf("export async function adjustNegotiationFate");
  const body = src.slice(at, at + 1200);
  eq([/await spendFate\(owner, 1\)/.test(body), /fatePoints\.value - cost/.test(body)], [true, false]);
}
// Documents that keep every write and can refuse one, as a hook-vetoed write resolves
// without changing anything.
const setAt = (obj, key, value) => { const parts = key.split("."); for (const p of parts.slice(0, -1)) obj = obj[p] ??= {}; obj[parts.at(-1)] = structuredClone(value); };
function keeper(id, system = {}) {
  const a = actor(id, system);
  a.refuse = false; a.refuseCreate = false;
  a.update = async function (updates) { if (this.refuse) return; for (const [k, v] of Object.entries(updates)) setAt(this, k, v); };
  a.createEmbeddedDocuments = async function (_t, payloads) {
    if (this.refuseCreate) return [];
    const docs = payloads.map(p => stock(this, { ...structuredClone(p), id: String(++serial) }));
    return docs;
  };
  a.deleteEmbeddedDocuments = async function (_t, ids) { for (const i of ids) { const at = this.items.findIndex(d => d.id === i); if (at >= 0) this.items.splice(at, 1); } };
  actors.push(a); return a;
}
function stock(owner, data) {
  const item = { flags: {}, ...data, refuse: false,
    getFlag(_s, k) { return this.flags?.["smt-rpg"]?.[k]; },
    async update(u) { if (this.refuse) return; for (const [k, v] of Object.entries(u)) setAt(this, k, v); },
    async delete() { if (this.refuse) return; await owner.deleteEmbeddedDocuments("Item", [this.id]); },
    toObject() { return structuredClone({ name: this.name, type: this.type, system: this.system, flags: this.flags }); } };
  owner.items.push(item); return item;
}
const demandCard = (payer, demon, demand) => ChatMessage.create({ flags: { "smt-rpg": { negotiationData: {
  mode: "ordinary", node: "NR", phase: "demand", demand: { id: "d" + serial, ...demand }, skillName: "Talk",
  talkerTokenUuid: payer.id, targetTokenUuid: demon.id, modifier: 0, bonus: 0, fateUsed: {}, supportUsed: [] } } } });
const dealCard = (payer, demon, extra = {}) => ChatMessage.create({ flags: { "smt-rpg": { negotiationData: {
  mode: "demand", node: "NR", phase: "check", skillName: "Plead", met: true, rewardChoice: "item",
  check: { isSuccess: true, isCritical: false, isFumble: false, outcome: "success" },
  talkerTokenUuid: payer.id, targetTokenUuid: demon.id, modifier: 0, bonus: 0, fateUsed: {}, supportUsed: [], ...extra } } } });
const settle = promise => promise.then(value => value, error => error);
// A refused payment is not a met demand: the card stays on the demand, nothing is paid.
{
  const payer = keeper("refusedMacca" + serial), demon = keeper("refusedMaccaDemon" + serial, { negotiable: true, clan: "fairy" });
  const card = await demandCard(payer, demon, { kind: "macca", amount: 50 });
  payer.refuse = true; rolls = [50];
  await settle(n.payNegotiationDemand(card, true));
  rolls = [];
  eq([payer.system.macca, card.getFlag("smt-rpg", "negotiationData").phase], [200, "demand"]);
  payer.refuse = false; rolls = [50];
  await n.payNegotiationDemand(card, true);
  eq([payer.system.macca, card.getFlag("smt-rpg", "negotiationData").phase], [150, "check"]);
}
{
  const payer = keeper("refusedHp" + serial, { hp: { value: 30, max: 40 } }), demon = keeper("refusedHpDemon" + serial, { negotiable: true, clan: "fairy" });
  const card = await demandCard(payer, demon, { kind: "hp", amount: 10 });
  payer.refuse = true; rolls = [50];
  await settle(n.payNegotiationDemand(card, true));
  rolls = [];
  eq([payer.system.hp.value, card.getFlag("smt-rpg", "negotiationData").phase], [30, "demand"]);
}
{
  const payer = keeper("refusedItem" + serial), demon = keeper("refusedItemDemon" + serial, { negotiable: true, clan: "fairy" });
  const gem = stock(payer, { id: "gemRefused", name: "Chakra Drop", type: "consumable", system: { quantity: 2 } });
  const card = await demandCard(payer, demon, { kind: "item", itemName: "Chakra Drop" });
  gem.refuse = true; rolls = [50];
  await settle(n.payNegotiationDemand(card, true));
  rolls = [];
  eq([gem.system.quantity, demon.items.length, card.getFlag("smt-rpg", "negotiationData").phase], [2, 0, "demand"]);
}
// A refused reward is not delivered: the deal stays open and its reward step unrecorded.
{
  const payer = keeper("refusedGift" + serial), demon = keeper("refusedGiftDemon" + serial, { negotiable: true, clan: "fairy", drops: { normalItems: "Medicine" } });
  const card = await dealCard(payer, demon);
  payer.refuseCreate = true;
  await settle(n.confirmNegotiation(card));
  const data = card.getFlag("smt-rpg", "negotiationData");
  eq([!!data.resolved, (data.delivered ?? []).includes("reward"), !!demon.flags.departed], [false, false, false]);
  payer.refuseCreate = false;
  await n.confirmNegotiation(card);
  eq([payer.items.filter(i => i.name === "Medicine").length, card.getFlag("smt-rpg", "negotiationData").resolved], [1, true]);
}
{
  const payer = keeper("refusedStack" + serial), demon = keeper("refusedStackDemon" + serial, { negotiable: true, clan: "fairy", drops: { normalItems: "Medicine" } });
  const medicine = stock(payer, { id: "med" + serial, name: "Medicine", type: "consumable", system: { quantity: 1 } });
  const card = await dealCard(payer, demon);
  medicine.refuse = true;
  await settle(n.confirmNegotiation(card));
  eq([medicine.system.quantity, !!card.getFlag("smt-rpg", "negotiationData").resolved], [1, false]);
}
{
  const payer = keeper("refusedPurse" + serial, { macca: 0 }), demon = keeper("refusedPurseDemon" + serial, { negotiable: true, clan: "fairy", drops: { macca: 30 } });
  const card = await dealCard(payer, demon, { skillName: "Loan", rewardChoice: "macca" });
  payer.refuse = true;
  await settle(n.confirmNegotiation(card));
  eq([payer.system.macca, !!card.getFlag("smt-rpg", "negotiationData").resolved], [0, false]);
}
// A gift's receipt outlives the gifted item: once used, sold or handed on, a retried
// gift does not give it again.
{
  const taker = keeper("consumedGift" + serial);
  await n.grantTalkItem(taker, "Agate", 1, null, "consumed-r1");
  eq(taker.items.filter(i => i.name === "Agate").length, 1);
  taker.items.splice(taker.items.findIndex(i => i.name === "Agate"), 1);
  await n.grantTalkItem(taker, "Agate", 1, null, "consumed-r1");
  eq(taker.items.filter(i => i.name === "Agate").length, 0);
}
// Negotiation purse and stock writes share the inventory queue with shops and payouts.
{
  const { withInventoryTransaction } = await import("../module/helpers/inventory-queue.mjs");
  const payer = keeper("queuedPurse" + serial), demon = keeper("queuedPurseDemon" + serial, { negotiable: true, clan: "fairy" });
  const card = await demandCard(payer, demon, { kind: "macca", amount: 50 });
  let release;
  const service = withInventoryTransaction(async () => {
    const balance = payer.system.macca;
    await new Promise(resolve => { release = resolve; });
    await payer.update({ "system.macca": balance - 10 });
  });
  rolls = [50];
  const paying = n.payNegotiationDemand(card, true);
  await new Promise(resolve => setTimeout(resolve, 10));
  release(); await service; await paying;
  eq(payer.system.macca, 140);
}
{
  const taker = keeper("queuedStack" + serial);
  const gem = stock(taker, { id: "agate" + serial, name: "Agate", type: "consumable", system: { quantity: 1 } });
  const slow = gem.update;
  gem.update = async function (u) { const snapshot = structuredClone(u); await new Promise(r => setTimeout(r, 5)); return slow.call(this, snapshot); };
  await Promise.all([n.grantTalkItem(taker, "Agate", 1, null, "both-r1"), n.grantTalkItem(taker, "Agate", 1, null, "both-r2")]);
  eq(gem.system.quantity, 3);
  eq((gem.flags["smt-rpg"]?.talkReceipts ?? []).map(r => r.key).sort(), ["both-r1", "both-r2"]);
}
// A purse or stack write that lands only in part is put back, so the retry pays or
// gives once and records it with the same write.
{
  const taker = keeper("halfStack" + serial);
  const medicine = stock(taker, { id: "halfMed" + serial, name: "Medicine", type: "consumable", system: { quantity: 1 } });
  const write = medicine.update; let partial = true;
  medicine.update = async function (u) {
    if (!partial) return write.call(this, u);
    partial = false; return write.call(this, { "system.quantity": u["system.quantity"] });
  };
  await assert.rejects(n.grantTalkItem(taker, "Medicine", 1, null, "half-r1"), /SMT\.Write\.Refused/);
  eq(medicine.system.quantity, 1);
  await n.grantTalkItem(taker, "Medicine", 1, null, "half-r1");
  eq(medicine.system.quantity, 2);
}
{
  const payer = keeper("halfPurse" + serial), demon = keeper("halfPurseDemon" + serial, { negotiable: true, clan: "fairy" });
  const card = await demandCard(payer, demon, { kind: "macca", amount: 50 });
  const write = payer.update; let partial = true;
  payer.update = async function (u) {
    if (!partial) return write.call(this, u);
    partial = false; return write.call(this, { "system.macca": u["system.macca"] });
  };
  rolls = [50];
  await settle(n.payNegotiationDemand(card, true));
  eq([payer.system.macca, card.getFlag("smt-rpg", "negotiationData").phase], [200, "demand"]);
  rolls = [50];
  await n.payNegotiationDemand(card, true);
  eq([payer.system.macca, card.getFlag("smt-rpg", "negotiationData").phase], [150, "check"]);
}
// Seen when the chosen stack is used elsewhere between a failed payment and its retry:
// the smaller stack is not proof the demand was paid. Only the payment's own record is.
{
  const payer = keeper("usedStack" + serial), demon = keeper("usedStackDemon" + serial, { negotiable: true, clan: "fairy" });
  const gem = stock(payer, { id: "usedGem" + serial, name: "Chakra Drop", type: "consumable", system: { quantity: 4 } });
  const card = await demandCard(payer, demon, { kind: "item", itemName: "Chakra Drop" });
  const data = card.getFlag("smt-rpg", "negotiationData");
  data.demand.paying = { itemId: gem.id, name: gem.name, source: gem.toObject(), before: 5, removed: false };
  await card.setFlag("smt-rpg", "negotiationData", data);
  rolls = [50];
  await n.payNegotiationDemand(card, true);
  eq([gem.system.quantity, demon.items.filter(i => i.name === "Chakra Drop").length], [3, 1]);
}
{
  const payer = keeper("soldGear" + serial), demon = keeper("soldGearDemon" + serial, { negotiable: true, clan: "fairy" });
  payer.type = demon.type = "human";
  const card = await demandCard(payer, demon, { kind: "item", itemName: "Sword" });
  const data = card.getFlag("smt-rpg", "negotiationData");
  data.demand.paying = { itemId: "goneSword", name: "Sword", source: { name: "Sword", type: "gear", system: {} }, before: 1, removed: false };
  await card.setFlag("smt-rpg", "negotiationData", data);
  rolls = [];
  eq(await n.payNegotiationDemand(card, true), null);
  const after = card.getFlag("smt-rpg", "negotiationData");
  eq([demon.items.length, after.phase, !!after.demand.paid, after.demand.paying ?? null], [0, "demand", false, null]);
}
{
  const payer = keeper("lostAckGear" + serial), demon = keeper("lostAckGearDemon" + serial, { negotiable: true, clan: "fairy" });
  payer.type = demon.type = "human";
  const sword = stock(payer, { id: "ackSword" + serial, name: "Sword", type: "gear", system: { powerBonus: 3 } });
  const card = await demandCard(payer, demon, { kind: "item", itemName: "Sword" });
  const prompt = foundry.applications.api.DialogV2.prompt;
  foundry.applications.api.DialogV2.prompt = async () => sword.id;
  const setFlag = card.setFlag; let fail = true;
  card.setFlag = async function (...args) { if (fail && args[2]?.demand?.paying?.removed) { fail = false; throw new Error("card write failed"); } return setFlag.apply(this, args); };
  try {
    await assert.rejects(n.payNegotiationDemand(card, true), /card write failed/);
    rolls = [50];
    await n.payNegotiationDemand(card, true);
  } finally { foundry.applications.api.DialogV2.prompt = prompt; card.setFlag = setFlag; }
  eq([payer.items.length, demon.items.filter(i => i.name === "Sword").length, card.getFlag("smt-rpg", "negotiationData").phase], [0, 1, "check"]);
}
// A delivery retried after the talker or the demon died closes the talk: nothing more
// is given and the dead demon does not walk away. What already landed stays.
for (const who of ["talker", "target"]) {
  const payer = keeper("deadDeliver" + serial, { macca: 100 }), demon = keeper("deadDeliverDemon" + serial, { negotiable: true, clan: "fairy", drops: { macca: 30 } });
  demon.type = "demon";
  const dead = who === "talker" ? payer : demon;
  dead.system.hp.value = 0; dead.system.deathAilment = true;
  const card = await ChatMessage.create({ flags: { "smt-rpg": { negotiationData: {
    mode: "demand", node: "NR", phase: "delivering", delivered: [], pending: { terminal: "deal" }, skillName: "Pester", rewardChoice: "macca", met: true,
    check: { isSuccess: true, isCritical: false }, talkerTokenUuid: payer.id, targetTokenUuid: demon.id, modifier: 0, bonus: 0, fateUsed: {}, supportUsed: [] } } } });
  await n.confirmNegotiation(card);
  const after = card.getFlag("smt-rpg", "negotiationData");
  eq([payer.system.macca, !!demon.flags.departed, after.resolved, after.pending?.terminal], [100, false, true, who + "Died"]);
}
// The offered piece is what arrives, even when the receiver already owns one by that
// name with other numbers; a consumable with other numbers starts its own stack.
{
  const taker = keeper("ownSword" + serial); taker.type = "human";
  stock(taker, { id: "bigSword" + serial, name: "Sword", type: "gear", system: { powerBonus: 100 } });
  await n.grantTalkItem(taker, "Sword", 1, { toObject: () => ({ name: "Sword", type: "gear", system: { powerBonus: 10 } }) }, "own-sword");
  eq(taker.items.filter(i => i.name === "Sword").map(i => i.system.powerBonus).sort((a, b) => a - b), [10, 100]);
  const med = stock(taker, { id: "bigMed" + serial, name: "Medicine", type: "consumable", system: { quantity: 1, power: 50 } });
  await n.grantTalkItem(taker, "Medicine", 1, { toObject: () => ({ name: "Medicine", type: "consumable", system: { quantity: 3, power: 20 } }) }, "own-med");
  eq([med.system.quantity, taker.items.filter(i => i.name === "Medicine" && i.system.power === 20).map(i => i.system.quantity)], [1, [1]]);
  await n.grantTalkItem(taker, "Medicine", 1, { toObject: () => ({ name: "Medicine", type: "consumable", system: { quantity: 1, power: 50 } }) }, "own-med2");
  eq(med.system.quantity, 2);
}
// A card write a hook refuses is not a step taken: the answer throws, so the relay
// reports it, and nothing is taken from the talker before the card holds the step.
{
  const payer = keeper("refusedCard" + serial), demon = keeper("refusedCardDemon" + serial, { negotiable: true, clan: "fairy" });
  const card = await demandCard(payer, demon, { kind: "macca", amount: 50 });
  const setFlag = card.setFlag; let refuse = true;
  card.setFlag = async function (...args) { if (!refuse) return setFlag.apply(this, args); };
  rolls = [50];
  await assert.rejects(n.payNegotiationDemand(card, false), /SMT\.Write\.Refused/);
  eq(card.getFlag("smt-rpg", "negotiationData").phase, "demand");
  refuse = false; rolls = [50];
  await n.payNegotiationDemand(card, false);
  eq(card.getFlag("smt-rpg", "negotiationData").phase, "check");
  const itemPayer = keeper("refusedStage" + serial), itemDemon = keeper("refusedStageDemon" + serial, { negotiable: true, clan: "fairy" });
  const gem = stock(itemPayer, { id: "gemStage" + serial, name: "Chakra Drop", type: "consumable", system: { quantity: 2 } });
  const itemCard = await demandCard(itemPayer, itemDemon, { kind: "item", itemName: "Chakra Drop" });
  itemCard.setFlag = async () => {};
  await assert.rejects(n.payNegotiationDemand(itemCard, true), /SMT\.Write\.Refused/);
  eq([gem.system.quantity, itemDemon.items.length], [2, 0]);
}
// A fumble's Curse and a demon's anger are part of the outcome: when a hook refuses
// either, the talk stays open for the retry.
{
  const payer = keeper("refusedCurse" + serial), demon = keeper("refusedCurseDemon" + serial, { negotiable: true, clan: "fairy" });
  const card = await dealCard(payer, demon, { met: false, check: { isSuccess: false, isCritical: false, isFumble: true, outcome: "fumble" } });
  payer.refuse = true;
  await assert.rejects(n.confirmNegotiation(card), /SMT\.Write\.Refused/);
  eq(!!card.getFlag("smt-rpg", "negotiationData").resolved, false);
  const helper = keeper("refusedSupportCurse" + serial), talker2 = keeper("supportTalker" + serial), demon2 = keeper("supportDemon" + serial, { negotiable: true, clan: "fairy" });
  const supported = await dealCard(talker2, demon2, { phase: "support", supportPending: { key: "haggle", plan: { bonus: 0 }, impress: false,
    supporterTokenUuid: helper.id, resume: "check", fateUsed: {}, check: { isSuccess: false, isCritical: false, isFumble: true, outcome: "fumble" } } });
  helper.refuse = true;
  await assert.rejects(n.confirmNegotiation(supported), /SMT\.Write\.Refused/);
  eq(supported.getFlag("smt-rpg", "negotiationData").phase, "support");
  const angryPayer = keeper("refusedAnger" + serial), angryDemon = keeper("refusedAngerDemon" + serial, { negotiable: true, clan: "fairy" });
  angryDemon.setFlag = async () => {};
  const angry = await ChatMessage.create({ flags: { "smt-rpg": { negotiationData: {
    mode: "ordinary", node: "NR", phase: "delivering", delivered: [], pending: { terminal: "angry" }, skillName: "Talk",
    check: { isSuccess: false, isCritical: false }, talkerTokenUuid: angryPayer.id, targetTokenUuid: angryDemon.id, modifier: 0, bonus: 0, fateUsed: {}, supportUsed: [] } } } });
  await assert.rejects(n.confirmNegotiation(angry), /SMT\.Write\.Refused/);
  const after = angry.getFlag("smt-rpg", "negotiationData");
  eq([!!after.resolved, (after.delivered ?? []).includes("angry")], [false, false]);
}
// A card write replaces the stored talk data: a key the new data leaves out, such as a
// paid demand's `paid` or a dropped `paying`, must not survive from the old card.
{
  const { writeCard } = await import("../module/helpers/negotiation.mjs");
  const REPLACE = Symbol("replace"), saved = foundry.data;
  const merge = (into, from) => { for (const [k, v] of Object.entries(from)) { if (v && typeof v === "object" && !Array.isArray(v) && into[k] && typeof into[k] === "object") merge(into[k], v); else into[k] = structuredClone(v); } return into; };
  const card = { id: "card", flags: {}, getFlag(_s, k) { return this.flags[k]; },
    async setFlag(_s, k, v) { this.flags[k] = v?.[REPLACE] ? structuredClone(v[REPLACE]) : merge(this.flags[k] ?? {}, v); } };
  foundry.data = { operators: { ForcedReplacement: { create: v => ({ [REPLACE]: v }) } } };
  try {
    await writeCard(card, { demand: { kind: "item", paid: true }, paying: { itemId: "x" } });
    await writeCard(card, { demand: { kind: "macca" } });
  } finally { foundry.data = saved; }
  eq([card.flags.negotiationData.demand.paid, card.flags.negotiationData.paying], [undefined, undefined]);
}
console.log(passed + " passed, 0 failed");

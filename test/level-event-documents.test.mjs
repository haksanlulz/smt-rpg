import assert from "node:assert/strict";
import { SMT } from "../module/config.mjs";
const stateKey = "levelEventState";
import { resolveLevelEvent, resetLevelEvents, levelEventsReady, hasPendingLevelEvent } from "../module/helpers/level-events.mjs";
const scope = "smt-rpg";
let prompts = [], rolls = [], confirms = [], notices = [], passed = 0, nextId = 0;
const table = { gifts: { a: [{ min: 1, max: 95, name: "Synthetic Gift" }, { min: 96, max: 100, name: "table-b" }],
  b: [{ min: 1, max: 100, name: "Synthetic Rare" }] },
  rampages: { Synthetic: [{ min: 1, max: 5, effect: { kind: "recover", all: true } },
    { min: 6, max: 9, effect: { kind: "ailment", ailment: "curse" } }, { min: 10, max: 10, effect: { kind: "stat", stat: "strength" } }] },
  changes: [{ min: 1, max: 50, skills: ["Synthetic", "x", "x"], powered: ["Synthetic Power", "x", "x"] },
    { min: 51, max: 100, skills: ["Synthetic Change", "x", "x"], powered: ["x", "x", "x"] }], affinities: [] };
const payloads = ["Synthetic", "Synthetic Power", "Synthetic Change"].map(name => ({ name, type: "skill", system: { skillType: "spell", inheritanceType: "" } }))
  .concat(["Synthetic Gift", "Synthetic Rare"].map(name => ({ name, type: "consumable", system: { consumableType: "hp-heal", quantity: 1 } })));
const values = { characterOptions: { levelEvents: table }, humanLevelEvents: true, fiendLevelEvents: true, demonLevelEvents: true, levelEventLedger: {}, partyState: { memberIds: [] } };
globalThis.CONFIG = { SMT };
globalThis.foundry = { utils: { escapeHTML: String, randomID: () => `id${++nextId}` }, applications: { api: { DialogV2: {
  prompt: async () => prompts.shift(), confirm: async () => confirms.shift()
} } } };
globalThis.game = { user: { isGM: true }, users: { activeGM: {} }, actors: [],
  settings: { get: (_s, key) => values[key], set: async (_s, key, value) => { values[key] = structuredClone(value); } },
  i18n: { localize: key => key, format: (key, data) => `${key}:${JSON.stringify(data)}` },
  packs: new Map([["world.smt-skills", { collection: "world.smt-skills", documentName: "Item", visible: true,
    getIndex: async () => new Map(payloads.map((row, i) => [String(i), { ...row, _id: String(i) }])),
    getDocument: async id => ({ toObject: () => structuredClone(payloads[Number(id)]) }),
    getDocuments: async ({ _id__in: ids }) => ids.map(id => ({ _id: id, toObject: () => structuredClone(payloads[Number(id)]) })) }]]) };
globalThis.ChatMessage = { getSpeaker: () => ({}), create: async data => notices.push(data) };
globalThis.ui = { notifications: { warn: () => {} } };
globalThis.Roll = class { async evaluate() { this.total = rolls.shift(); assert.ok(Number.isFinite(this.total)); return this; } async toMessage() {} };
function update(object, values) {
  for (const [path, value] of Object.entries(values)) {
    const parts = path.split("."), last = parts.pop(); let node = object;
    for (const part of parts) node = node[part] ??= {};
    node[last] = structuredClone(value);
  }
}
function actor(type = "demon") {
  const a = { id: `actor${++nextId}`, uuid: `Actor.${nextId}`, type, name: "Synthetic PC", items: [], flags: { [scope]: {} },
    system: { level: 7, hp: { value: 1, max: 30 }, mp: { value: 2, max: 20 }, strength: 4,
      fatePoints: { value: 0 }, inheritTraits: "", activeMagatama: "mag" },
    getFlag(s, k) { return this.flags[s]?.[k]; },
    async setFlag(s, k, v) { this.flags[s][k] = { ...this.flags[s][k], ...structuredClone(v) }; },
    async update(v) { update(this, v); }, async rollPercentile() { return { isSuccess: true, isCritical: false }; },
    async createEmbeddedDocuments(_type, rows) { return rows.map(row => addItem(this, row)); }
  };
  a._source = a; a.items.get = id => a.items.find(item => item.id === id);
  a.flags[scope].levelEventState = { pending: true, level: 7 };
  game.actors.push(a); return a;
}
function addItem(a, row) {
  const item = { id: row.id ?? `item${++nextId}`, ...structuredClone(row), getFlag: (s, k) => item.flags?.[s]?.[k],
    async update(v) { update(this, v); } };
  a.items.push(item); return item;
}
async function check(name, fn) {
  prompts = []; rolls = []; confirms = []; notices = []; values.levelEventLedger = {};
  await fn(); passed++; console.log(`PASS ${name}`);
}
await check("p89 normal human gift; completed retry cannot grant twice", async () => {
  const a = actor("human"); a.system.luckTN = 42;
  a.rollPercentile = async (tn, label) => { assert.equal(tn, 42); assert.equal(label, "SMT.LevelEvent.Title"); return { isSuccess: true }; };
  rolls = [20]; await resolveLevelEvent(a);
  assert.equal(a.items[0].name, "Synthetic Gift");
  a.flags[scope].levelEventState.pending = true; assert.equal(await resolveLevelEvent(a), false); assert.equal(a.items.length, 1);
});
await check("p91 Gift A 96-100 rolls B; critical directly uses B", async () => {
  const a = actor("human"); rolls = [100, 5]; await resolveLevelEvent(a); assert.equal(a.items[0].name, "Synthetic Rare");
  const b = actor("human"); b.rollPercentile = async () => ({ isSuccess: true, isCritical: true }); rolls = [5];
  await resolveLevelEvent(b); assert.equal(b.items[0].name, "Synthetic Rare");
});
await check("lost gift creation acknowledgement retries the persisted receipt once", async () => {
  const a = actor("human"), create = a.createEmbeddedDocuments;
  a.createEmbeddedDocuments = async (...args) => { const result = await create.apply(a, args); throw new Error("ack lost"); };
  rolls = [20]; await assert.rejects(resolveLevelEvent(a), /ack lost/);
  a.createEmbeddedDocuments = create; await resolveLevelEvent(a);
  assert.equal(a.items.length, 1); assert.deepEqual(rolls, []);
});
await check("consumed gift keeps its receipt while a pending event is retried", async () => {
  globalThis.Item = class { async _preDelete() {} };
  const { default: SMTItem } = await import("../module/documents/item.mjs");
  const a = actor("human"), create = a.createEmbeddedDocuments;
  a.createEmbeddedDocuments = async (...args) => { await create.apply(a, args); throw new Error("ack lost"); };
  rolls = [20]; await assert.rejects(resolveLevelEvent(a), /ack lost/);
  const item = Object.assign(new SMTItem(), a.items[0], { parent: a });
  await item._preDelete({}, game.user); a.items.splice(0, 1); a.createEmbeddedDocuments = create;
  await resolveLevelEvent(a); assert.equal(a.items.length, 0);
});
await check("a gift whose retirement receipt is refused is not deleted", async () => {
  globalThis.Item = class { async _preDelete() {} };
  const { default: SMTItem } = await import("../module/documents/item.mjs");
  const a = actor("human"), create = a.createEmbeddedDocuments, update = a.update;
  a.createEmbeddedDocuments = async (...args) => { await create.apply(a, args); throw new Error("ack lost"); };
  rolls = [20]; await assert.rejects(resolveLevelEvent(a), /ack lost/);
  a.createEmbeddedDocuments = create;
  a.update = async function (changes) { if (Object.keys(changes).some(k => k.includes("levelEventGiftsRetired"))) return undefined; return update.call(this, changes); };
  const item = Object.assign(new SMTItem(), a.items[0], { parent: a });
  try { assert.equal(await item._preDelete({}, game.user), false); }
  finally { a.update = update; }
});
// p.91 Gift Table A prints "Dis-Para"; the item list (p.116) has only Dis-Stun, which
// cures Stun as Paraladi does. The gift awards Dis-Stun and the event completes.
await check("p91 the Dis-Para gift awards Dis-Stun", async () => {
  const name = table.gifts.a[0].name;
  table.gifts.a[0].name = "Dis-Para";
  payloads.push({ name: "Dis-Stun", type: "consumable", system: { consumableType: "ailment-cure", quantity: 1 } });
  try {
    const a = actor("human"); rolls = [20];
    assert.equal(await resolveLevelEvent(a), true);
    assert.deepEqual(a.items.map(item => item.name), ["Dis-Stun"]);
    assert.equal(a.flags[scope].levelEventState.pending, false);
  } finally { table.gifts.a[0].name = name; payloads.pop(); }
});
await check("p89 failed human check grants nothing", async () => {
  const a = actor("human"); a.rollPercentile = async () => ({ isSuccess: false });
  await resolveLevelEvent(a); assert.equal(a.items.length, 0);
});
const fiend = () => { const a = actor("fiend"); addItem(a, { id: "mag", name: "Synthetic", type: "magatama", system: { skillList: [{ learnLevel: 8, skillName: "Final" }] } }); return a; };
await check("p89 suppressed/mastered rampage does nothing", async () => {
  const a = fiend(); confirms = [false]; await resolveLevelEvent(a); assert.equal(a.system.strength, 4);
  const b = fiend(); addItem(b, { name: "Final", type: "skill", system: {} }); await resolveLevelEvent(b); assert.equal(b.system.strength, 4);
});
await check("p92 rampage recovers party HP/MP, preserves Fate", async () => {
  const a = fiend(), ally = actor(); values.partyState.memberIds = [a.id, ally.id]; confirms = [true]; rolls = [1];
  await resolveLevelEvent(a); assert.deepEqual([ally.system.hp.value, ally.system.mp.value, ally.system.fatePoints.value], [30, 20, 0]);
});
await check("partial party recovery retry never heals an acknowledged target again", async () => {
  const a = fiend(), ally = actor(); values.partyState.memberIds = [a.id, ally.id];
  const original = ally.update; ally.update = async () => { throw new Error("ally unavailable"); };
  confirms = [true]; rolls = [1]; await assert.rejects(resolveLevelEvent(a), /ally unavailable/);
  a.system.hp.value = 3; ally.update = original; await resolveLevelEvent(a);
  assert.equal(a.system.hp.value, 3); assert.equal(ally.system.hp.value, 30);
});
await check("p92 stat rampage once; owner flags cannot select a cached effect", async () => {
  const a = fiend(); a.flags[scope].levelEventState.rampage = { kind: "recover", all: true };
  confirms = [true]; rolls = [10]; await resolveLevelEvent(a); assert.equal(a.system.strength, 5);
  a.flags[scope].levelEventState.pending = true; await resolveLevelEvent(a); assert.equal(a.system.strength, 5);
});
await check("lost stat acknowledgement cannot repeat the rampage increase", async () => {
  const a = fiend(), original = a.update; let lost = false;
  a.update = async changes => { await original.call(a, changes); if (!lost && "system.strength" in changes) { lost = true; throw new Error("ack lost"); } };
  confirms = [true]; rolls = [10]; await assert.rejects(resolveLevelEvent(a), /ack lost/);
  await resolveLevelEvent(a); assert.equal(a.system.strength, 5); assert.equal(rolls.length, 0);
});
await check("p92 Curse uses independent ailment axis", async () => {
  const a = fiend(); a.system.ailment = "stone"; confirms = [true]; rolls = [6];
  await resolveLevelEvent(a); assert.equal(a.system.curseAilment, true); assert.equal(a.system.ailment, "stone");
});
await check("p89 no skill event on a level that learned a skill", async () => {
  const a = actor(); a.flags[scope].levelEventState.learnedSkill = true; const item = addItem(a, payloads[0]);
  prompts = ["power", item.id]; await resolveLevelEvent(a);
  assert.equal(a.items[0].name, "Synthetic"); assert.equal(prompts.length, 2);
});
await check("p89-90 successful power-up replaces one Item and uses per-form limit", async () => {
  const a = actor(); const item = addItem(a, payloads[0]); prompts = ["power", item.id]; await resolveLevelEvent(a);
  assert.equal(item.name, "Synthetic Power"); assert.equal(a.items.length, 1);
  assert.equal(values.levelEventLedger[a.uuid].power, true);
  await resetLevelEvents(a); assert.equal(values.levelEventLedger[a.uuid], undefined);
});
await check("p90 already-owned upgrades are absent from the power-up choices", async () => {
  const a = actor(); addItem(a, payloads[0]); addItem(a, payloads[1]);
  const original = foundry.applications.api.DialogV2.prompt;
  foundry.applications.api.DialogV2.prompt = async options => { assert.ok(!options.content.includes('value="power"')); return ""; };
  await resolveLevelEvent(a); foundry.applications.api.DialogV2.prompt = original;
  assert.equal(a.items.length, 2);
});
await check("lost skill replacement acknowledgement still spends its per-form use", async () => {
  const a = actor(), item = addItem(a, payloads[0]), original = item.update;
  item.update = async changes => { await original.call(item, changes); throw new Error("ack lost"); };
  prompts = ["power", item.id]; await assert.rejects(resolveLevelEvent(a), /ack lost/);
  item.update = original; await resolveLevelEvent(a);
  assert.equal(item.name, "Synthetic Power"); assert.equal(values.levelEventLedger[a.uuid].power, true);
});
// p.89: the fiend's player chooses whether the rampage goes ahead, and the demon's player
// whether to power up or change a skill. The event resolves on the GM's client, so an
// online owning player is asked through a user query and the GM sees no dialog; the GM
// decides only when no owner can be reached.
await check("p89 the owning player makes the rampage and skill-event choices", async () => {
  const player = { id: "p1", isGM: false, active: true, character: null, queries: [], answers: [],
    async query(name, data) { this.queries.push({ name, data }); const a = this.answers.shift(); if (a instanceof Error) throw a; return a; } };
  const prior = game.users;
  game.users = Object.assign([player], { activeGM: {} });
  const owned = a => { a.testUserPermission = (u, level) => u.id === "p1" && level === "OWNER"; return a; };
  try {
    const f = owned(fiend()); player.answers = [false]; confirms = [true]; rolls = [1];
    assert.equal(await resolveLevelEvent(f), true);
    assert.equal(player.queries[0]?.name, "smt-rpg.levelEventChoice");
    assert.equal(player.queries[0]?.data.kind, "confirm");
    assert.deepEqual(confirms, [true], "no rampage dialog opened on the GM's client");
    assert.equal(f.system.hp.value, 1, "the player suppressed the rampage");

    player.queries = [];
    const d = owned(actor()), item = addItem(d, payloads[0]); player.answers = ["power", item.id];
    prompts = ["", ""];
    assert.equal(await resolveLevelEvent(d), true);
    assert.deepEqual(player.queries.map(q => q.data.kind), ["choose", "choose"]);
    assert.deepEqual(prompts, ["", ""], "no skill-event dialog opened on the GM's client");
    assert.equal(item.name, "Synthetic Power");

    // An answer that was not offered is a decline, never a choice.
    player.queries = [];
    const e = owned(actor()), other = addItem(e, payloads[0]); player.answers = ["change", "not-offered"];
    assert.equal(await resolveLevelEvent(e), true);
    assert.equal(other.name, "Synthetic");

    // An owner who cannot be reached leaves the choice to the GM's dialog.
    const g = owned(fiend()); player.answers = [new Error("timed out")]; confirms = [false];
    assert.equal(await resolveLevelEvent(g), true);
    assert.deepEqual(confirms, []);
  } finally { game.users = prior; }
});
await check("p90 failed inheritance leaves skill, allows next-level attempt", async () => {
  payloads[2].system.inheritanceType = "eye";
  const a = actor(); const item = addItem(a, payloads[0]); prompts = ["change", item.id]; rolls = [70]; await resolveLevelEvent(a);
  assert.equal(item.name, "Synthetic"); assert.equal(values.levelEventLedger[a.uuid].change, false);
  payloads[2].system.inheritanceType = "";
});
await check("p90 successful change uses rolled row at original grade", async () => {
  const a = actor(); const item = addItem(a, payloads[0]); prompts = ["change", item.id]; rolls = [70]; await resolveLevelEvent(a);
  assert.equal(item.name, "Synthetic Change"); assert.equal(values.levelEventLedger[a.uuid].change, true);
});
await check("optional level events refuse missing import before advancement", async () => {
  const a = actor(); const previous = values.characterOptions; values.characterOptions = {};
  assert.equal(levelEventsReady(a), false); values.characterOptions = previous;
});
await check("disabled or stale pending events never trap the Level Up control", async () => {
  const a = actor(); assert.equal(hasPendingLevelEvent(a), true);
  values.demonLevelEvents = false; assert.equal(hasPendingLevelEvent(a), false); values.demonLevelEvents = true;
  a.system.level++; assert.equal(hasPendingLevelEvent(a), false);
});
// A gift creation a hook refuses returns no Item: the event stays pending and a retry
// grants the gift once.
await check("a refused level-event gift leaves the event pending for a retry", async () => {
  const a = actor("human"), create = a.createEmbeddedDocuments;
  a.createEmbeddedDocuments = async () => [];
  rolls = [20]; await assert.rejects(resolveLevelEvent(a), /SMT\.Write\.Refused/);
  assert.equal(a.items.length, 0);
  assert.equal(values.levelEventLedger[a.uuid]?.completed?.includes(7) ?? false, false, "the level is not completed");
  a.createEmbeddedDocuments = create;
  assert.equal(await resolveLevelEvent(a), true);
  assert.deepEqual(a.items.map(item => item.name), ["Synthetic Gift"]);
  assert.equal(a.flags[scope].levelEventState.pending, false);
});
// The request that hit the refusal says the event is still pending, on the GM's own
// client (the refusal throws there) and on a player's (the relay answers false).
await check("an unfinished level-event request says the event is still pending", async () => {
  const { requestLevelEvent } = await import("../module/helpers/level-events.mjs");
  const warned = [], warn = ui.notifications.warn;
  ui.notifications.warn = m => warned.push(m);
  const users = game.users, finish = [];
  try {
    const a = actor("human");
    a.flags[scope].levelEventState = { level: 7, pending: true };
    a.createEmbeddedDocuments = async () => [];
    const actors = game.actors; game.actors = { get: uuid => uuid === a.uuid ? a : null };
    finish.push(() => { game.actors = actors; });
    game.users = { activeGM: { isSelf: true } };
    rolls = [20]; assert.equal(await requestLevelEvent(a), false);
    assert.ok(warned.includes("SMT.LevelEvent.StillPending"), "the GM is told");
    warned.length = 0;
    game.user.isGM = false;
    let emitted = null;
    game.users = { activeGM: { id: "gm", isSelf: false }, get: () => null };
    game.socket = { emit: (_n, packet) => { emitted = packet; } };
    const { registerRelay } = await import("../module/helpers/socket.mjs");
    let receive = null; game.socket.on = (_n, fn) => { receive = fn; }; registerRelay();
    game.users.get = id => id === "gm" ? { id: "gm", isGM: true } : null;
    const relayed = requestLevelEvent(a);
    await new Promise(resolve => setImmediate(resolve));
    await receive({ type: "response", requestId: emitted.requestId, result: false }, "gm");
    assert.equal(await relayed, false);
    assert.ok(warned.includes("SMT.LevelEvent.StillPending"), "the player is told");
    // A refusal the GM already reported to this player is not reported twice.
    warned.length = 0;
    const explained = requestLevelEvent(a);
    await new Promise(resolve => setImmediate(resolve));
    receive({ type: "notify", key: "SMT.Write.Refused" }, "gm");
    await receive({ type: "response", requestId: emitted.requestId, result: false }, "gm");
    assert.equal(await explained, false);
    await new Promise(resolve => setImmediate(resolve));
    assert.deepEqual(warned, ["SMT.Write.Refused"], "the player sees the GM's reason once");
  } finally { ui.notifications.warn = warn; game.users = users; game.user.isGM = true; delete game.socket; for (const f of finish) f(); }
});
await check("a refused stat rampage write leaves the event pending", async () => {
  const a = fiend(), original = a.update; let refuse = true;
  a.update = async changes => { if (!refuse) return original.call(a, changes); };
  confirms = [true]; rolls = [10]; await assert.rejects(resolveLevelEvent(a), /SMT\.Write\.Refused/);
  assert.equal(a.system.strength, 4);
  assert.equal(values.levelEventLedger[a.uuid]?.completed?.includes(7) ?? false, false);
  refuse = false; await resolveLevelEvent(a); assert.equal(a.system.strength, 5);
});
// Seen when a hook keeps only part of the write: the half that landed is put back,
// so the retry grants the benefit and its receipt together, once.
await check("a half-landed stat rampage is undone and granted once on retry", async () => {
  for (const kept of ["system.strength", `flags.${scope}.levelEventStatReceipt`]) {
    const a = fiend(), original = a.update; let partial = true;
    a.update = async function (changes) {
      if (!partial) return original.call(this, changes);
      partial = false; return original.call(this, Object.fromEntries(Object.entries(changes).filter(([k]) => k === kept)));
    };
    confirms = [true]; rolls = [10]; await assert.rejects(resolveLevelEvent(a), /SMT\.Write\.Refused/);
    assert.equal(a.system.strength, 4, `${kept}: the landed half is undone`);
    await resolveLevelEvent(a);
    assert.equal(a.system.strength, 5, `${kept}: the retry raises the stat exactly once`);
    assert.equal(hasPendingLevelEvent(a), false);
  }
});
await check("a half-landed rampage recovery is undone and healed on retry", async () => {
  for (const kept of ["system.hp.value", `flags.${scope}.levelEventRecoveries`]) {
    const a = fiend(), original = a.update; let partial = true;
    values.partyState.memberIds = [a.id];
    a.update = async function (changes) {
      if (!partial) return original.call(this, changes);
      partial = false; return original.call(this, Object.fromEntries(Object.entries(changes).filter(([k]) => k === kept)));
    };
    confirms = [true]; rolls = [1]; await assert.rejects(resolveLevelEvent(a), /SMT\.Write\.Refused/);
    assert.equal(a.system.hp.value, 1, `${kept}: the landed half is undone`);
    await resolveLevelEvent(a);
    assert.deepEqual([a.system.hp.value, a.system.mp.value], [30, 20], `${kept}: the retry heals`);
  }
});
await check("a refused skill change leaves the event pending", async () => {
  const a = actor(), item = addItem(a, payloads[0]); let refuse = true;
  const original = item.update; item.update = async function (v) { if (!refuse) return original.call(this, v); };
  prompts = ["power", item.id]; await assert.rejects(resolveLevelEvent(a), /SMT\.Write\.Refused/);
  assert.equal(item.name, "Synthetic");
  assert.equal(values.levelEventLedger[a.uuid]?.completed?.includes(7) ?? false, false);
  refuse = false; await resolveLevelEvent(a); assert.equal(item.name, "Synthetic Power");
});
// RULINGS "A dead character's level-up and session recovery": recovery skips the dead.
await check("p92 rampage recovery skips dead party members", async () => {
  const a = fiend(), dead = actor(), zero = actor(), ally = actor();
  dead.system.deathAilment = true; dead.system.hp.value = 5;
  zero.system.hp.value = 0;
  values.partyState.memberIds = [a.id, dead.id, zero.id, ally.id]; confirms = [true]; rolls = [1];
  await resolveLevelEvent(a);
  assert.deepEqual([dead.system.hp.value, dead.system.mp.value, dead.system.deathAilment], [5, 2, true]);
  assert.deepEqual([zero.system.hp.value, zero.system.mp.value], [0, 2]);
  assert.deepEqual([ally.system.hp.value, ally.system.mp.value], [30, 20]);
  assert.equal(a.system.hp.value, 30);
});
// A recovery whose write does not land leaves the event pending; the retry heals.
await check("a refused rampage recovery leaves the event pending", async () => {
  const a = fiend(), original = a.update; let refuse = true;
  values.partyState.memberIds = [a.id];
  a.update = async function (changes) { if (!refuse) return original.call(this, changes); };
  confirms = [true]; rolls = [1]; await assert.rejects(resolveLevelEvent(a), /SMT\.Write\.Refused/);
  assert.equal(a.system.hp.value, 1);
  assert.equal(values.levelEventLedger[a.uuid]?.completed?.includes(7) ?? false, false);
  assert.equal(hasPendingLevelEvent(a), true);
  refuse = false; await resolveLevelEvent(a);
  assert.deepEqual([a.system.hp.value, a.system.mp.value], [30, 20]);
  assert.equal(values.levelEventLedger[a.uuid].completed.includes(7), true);
});
// The replacement is the new skill's mechanics, not only its name.
await check("a skill replacement that kept the old mechanics leaves the event pending", async () => {
  const power = payloads[1].system;
  payloads[1].system = { ...power, cost: { resource: "mp", value: 9 } };
  try {
    const a = actor(), item = addItem(a, { ...payloads[0], system: { ...payloads[0].system, cost: { resource: "mp", value: 3 } } });
    let refuse = true;
    const original = item.update;
    item.update = async function (v) { return original.call(this, refuse ? { name: v.name } : v); };
    prompts = ["power", item.id]; await assert.rejects(resolveLevelEvent(a), /SMT\.Write\.Refused/);
    assert.equal(values.levelEventLedger[a.uuid]?.completed?.includes(7) ?? false, false);
    assert.equal(values.levelEventLedger[a.uuid]?.power ?? false, false);
    refuse = false; await resolveLevelEvent(a);
    assert.deepEqual([item.name, item.system.cost.value, values.levelEventLedger[a.uuid].power], ["Synthetic Power", 9, true]);
  } finally { payloads[1].system = power; }
});
// The world ledger holds the event's rolls and limits: an event goes no further
// than a ledger write that reads back.
await check("a refused level-event ledger write delivers nothing", async () => {
  const set = game.settings.set; let refuse = true;
  game.settings.set = async (s, key, value) => { if (!(refuse && key === "levelEventLedger")) return set(s, key, value); };
  try {
    const a = actor("human"); rolls = [20];
    await assert.rejects(resolveLevelEvent(a), /SMT\.Write\.Refused/);
    assert.equal(a.items.length, 0); assert.equal(hasPendingLevelEvent(a), true);
    refuse = false; rolls = [20]; await resolveLevelEvent(a);
    assert.equal(a.items.length, 1); assert.equal(hasPendingLevelEvent(a), false);
  } finally { game.settings.set = set; }
});
// The request flag mirrors the GM ledger. A write to it a hook refuses is a refused
// event, reported to whoever asked, not a finished one with the request left open.
await check("a refused request-flag write is reported, not finished", async () => {
  const a = actor("human"); rolls = [20];
  const refuses = changes => Object.keys(changes).some(key => key.includes(stateKey));
  const setFlag = a.setFlag, update = a.update;
  a.setFlag = async function (s, k, v) { if (k !== stateKey) return setFlag.call(this, s, k, v); };
  a.update = async function (changes) { if (!refuses(changes)) return update.call(this, changes); };
  await assert.rejects(resolveLevelEvent(a), /SMT.Write.Refused/);
  const done = actor("human"); done.flags[scope][stateKey] = { pending: true, level: 7 };
  values.levelEventLedger = { [done.uuid]: { completed: [7] } };
  done.setFlag = a.setFlag; done.update = a.update;
  await assert.rejects(resolveLevelEvent(done), /SMT.Write.Refused/);
});
console.log(`${passed} passed, 0 failed`);

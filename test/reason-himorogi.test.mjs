import assert from "node:assert/strict";
import { SMT } from "../module/config.mjs";
globalThis.CONFIG = { SMT };
let stored = {}, serial = 0;
const actor = { id: "pc", uuid: "Actor.pc", system: { endorsements: { Example: 200 }, hp: { value: 0, max: 100 }, mp: { value: 2, max: 30 }, fatePoints: { value: 1 }, deathAilment: true, ailment: "stone", curseAilment: true },
  async update(updates) { for (const [path, value] of Object.entries(updates)) {
    const keys = path.split("."); let obj = this; for (const key of keys.slice(0,-1)) obj = obj[key]; obj[keys.at(-1)] = value;
  } }
};
globalThis.game = { user: { isGM: true }, i18n: { localize: k => k }, actors: [actor], settings: {
  get: () => stored, set: async (_s,_k,v) => { stored = structuredClone(v); }
} };
globalThis.foundry = { utils: { randomID: () => String(++serial) } };
const r = await import("../module/helpers/reason.mjs");
const { changeParty } = await import("../module/helpers/party.mjs");
let passed = 0; const eq = (a,b) => { assert.deepEqual(a,b); passed++; };
eq(r.contribution({ A: 4, B: 1, C: 0 }, "A", 7), { A: 11, B: 0, C: 0 });
eq(r.contribution({}, "New faction", 10), { "New faction": 10 });
eq(r.contribution({}, "A", 0), null);
eq(r.magatsuhiForDefeat(99), 9);
const h = await r.grantHimorogi();
eq(h.magatsuhi, 100);
const foes = [{ id: "foe", system: { drops: { exp: 123 } } }];
eq(await r.gatherMagatsuhi({ id: "combat" }, foes), 12);
eq(stored.himorogi[0].magatsuhi, 112);
eq(await r.gatherMagatsuhi({ id: "combat" }, foes), 0);
eq(r.canSummonGod(actor, { magatsuhi: 49999 }), false);
eq(r.canSummonGod(actor, { magatsuhi: 50000 }), true);
actor.system.endorsements.Example = 199;
eq(r.canSummonGod(actor, { magatsuhi: 50000 }), false);
await changeParty(s => { s.memberIds = ["pc"]; });
eq(await r.useHimorogi(h.id, "restore", { target: actor }), true);
eq(actor.system.hp.value, 100); eq(actor.system.mp.value, 30);
eq(actor.system.deathAilment, false); eq(actor.system.fatePoints.value, 1);
eq(stored.himorogi[0].magatsuhi, 92);
eq(await r.useHimorogi(h.id, "release"), false);
await r.startNewSession();
eq(await r.useHimorogi(h.id, "release"), true);
eq(actor.system.ailment, "none"); eq(actor.system.curseAilment, false);
eq(stored.himorogi[0].magatsuhi, 72);
const buff = (id, group) => ({ id, getFlag: () => ({ group }) });
actor.effects = [buff("good", "kaja"), buff("bad", "nda"), buff("mixed", "provoke"), { id: "unrelated", getFlag: () => null }];
actor.deleteEmbeddedDocuments = async (_kind, ids) => { actor.effects = actor.effects.filter(e => !ids.includes(e.id)); };
const enemy = { uuid: "Actor.enemy", effects: [buff("enemy-buff", "kaja")],
  async deleteEmbeddedDocuments(_kind, ids) { this.effects = this.effects.filter(e => !ids.includes(e.id)); } };
game.combat = { combatants: [{ actor }, { actor: enemy }] };
const balance = await r.grantHimorogi();
eq(await r.useHimorogi(balance.id, "balance"), true);
eq(actor.effects.map(e => e.id), ["unrelated"]);
eq(enemy.effects.length, 0);
const message = { id: "check", flags: { checkData: { deferred: true, resolved: false } },
  getFlag(_s,k) { return this.flags[k]; }, async setFlag(_s,k,v) { this.flags[k] = v; } };
game.messages = Object.assign([message], { get: id => id === message.id ? message : null });
const blessing = await r.grantHimorogi();
eq(await r.useHimorogi(blessing.id, "bless", { message }), true);
eq(message.flags.checkData.cancelled, true);
eq(stored.himorogi.find(h => h.id === blessing.id).magatsuhi, 80);
const unavailable = await r.grantHimorogi();
eq(await r.useHimorogi(unavailable.id, "bless", { message }), false);
eq(stored.himorogi.find(h => h.id === unavailable.id).magatsuhi, 100);
foundry.data = { fields: new Proxy({}, { get: () => class {} }) };
foundry.abstract = { TypeDataModel: class {} };
const { default: BaseActorData } = await import("../module/data/base-actor.mjs");
// An effect whose writes fail hands back its Magatsuhi and the session's use.
{
  const failing = { id: "f", uuid: "Actor.f", system: { hp: { value: 1, max: 50 }, mp: { value: 1, max: 5 }, deathAilment: false },
    async update() { throw new Error("target write failed"); } };
  await r.startNewSession();
  const h2 = await r.grantHimorogi();
  const before = structuredClone(stored.himorogi.find(x => x.id === h2.id));
  await assert.rejects(r.useHimorogi(h2.id, "restore", { target: failing }), /target write failed/);
  const after = stored.himorogi.find(x => x.id === h2.id);
  eq([after.magatsuhi, after.usedSession], [before.magatsuhi, before.usedSession]);
}
// Release that fails part way leaves no actor changed, since its Magatsuhi comes back.
{
  await r.startNewSession();
  const h3 = await r.grantHimorogi();
  const mk = (id, fail) => ({ id, uuid: "Actor." + id, system: { ailment: "poison", ailmentSaveFailed: true, curseAilment: true },
    async update(u) { if (fail) throw new Error("ally write failed"); for (const [p, v] of Object.entries(u)) this.system[p.replace("system.", "")] = v; } });
  const first = mk("first", false), second = mk("second", true);
  const savedActors = game.actors; game.actors = [first, second];
  game.combat = { combatants: [{ actor: first, token: { disposition: 1 } }, { actor: second, token: { disposition: 1 } }] };
  await changeParty(s => { s.memberIds = ["first", "second"]; });
  try { await assert.rejects(r.useHimorogi(h3.id, "release"), /ally write failed/); }
  finally { game.actors = savedActors; game.combat = null; }
  eq([first.system.ailment, first.system.curseAilment, first.system.ailmentSaveFailed], ["poison", true, true]);
  eq(stored.himorogi.find(x => x.id === h3.id).magatsuhi, 100);
}
// A GM who is not the active GM hands the Bless reaction to the active GM, whose
// client runs the party write; no prompt opens locally.
{
  await r.startNewSession();
  await r.grantHimorogi();
  const socket = await import("../module/helpers/socket.mjs");
  const sent = [], handlers = [];
  const activeGM = { id: "gm1", isGM: true, isSelf: false };
  const saved = { users: game.users, socket: game.socket, apps: foundry.applications };
  let prompted = 0;
  game.i18n.format ??= k => k; foundry.utils.escapeHTML ??= String;
  game.users = { activeGM, get: id => id === "gm1" ? activeGM : null };
  game.socket = { on: (_n, fn) => handlers.push(fn), emit: (_n, packet) => sent.push(packet) };
  foundry.applications = { api: { DialogV2: { wait: async () => { prompted++; return "decline"; } } } };
  try {
    socket.registerRelay();
    const skill = { id: "skill1", name: "Dia" };
    const caster = { id: "pc", uuid: "Actor.pc", items: new Map([["skill1", skill]]), getActiveTokens: () => [] };
    const answer = r.offerHimorogiBless("Dia", { actor: caster, item: skill });
    for (let i = 0; i < 20 && !sent.length; i++) await new Promise(resolve => setTimeout(resolve, 0));
    eq(prompted, 0);
    eq(sent.map(p => [p.type, p.action]), [["request", "himorogiReaction"]]);
    for (const fn of handlers) await fn({ type: "response", requestId: sent[0].requestId, result: true }, "gm1");
    eq(await answer, true);
  } finally { Object.assign(game, { users: saved.users, socket: saved.socket }); foundry.applications = saved.apps; }
}
// A refused write (a vetoed update resolves without changing anything) is a failed
// effect: no Magatsuhi or session use is spent and nothing stays half-applied.
{
  const warned = [];
  const savedUi = globalThis.ui; globalThis.ui = { notifications: { warn: m => warned.push(m), error: () => {} } };
  const slot = async () => { await r.startNewSession(); const h = await r.grantHimorogi(); return { h, before: structuredClone(stored.himorogi.find(x => x.id === h.id)) }; };
  const spent = (h, before) => { const after = stored.himorogi.find(x => x.id === h.id); return [after.magatsuhi - before.magatsuhi, after.usedSession === before.usedSession]; };
  try {
    // Restore whose target update is vetoed.
    {
      const { h, before } = await slot();
      const vetoed = { id: "v", uuid: "Actor.v", system: { hp: { value: 1, max: 50 }, mp: { value: 1, max: 5 }, deathAilment: false }, async update() {} };
      await assert.rejects(r.useHimorogi(h.id, "restore", { target: vetoed }), /SMT.Write.Refused/);
      eq(spent(h, before), [0, true]); eq(vetoed.system.hp.value, 1);
    }
    // Release where the second ally's update is vetoed: the first ally is put back.
    {
      const { h, before } = await slot();
      const mk = (id, veto) => ({ id, uuid: "Actor." + id, system: { ailment: "poison", ailmentSaveFailed: true, curseAilment: true },
        async update(u) { if (veto && u["system.ailment"] === "none") return; for (const [p, v] of Object.entries(u)) this.system[p.replace("system.", "")] = v; } });
      const first = mk("first", false), second = mk("second", true);
      const savedActors = game.actors; game.actors = [first, second];
      await changeParty(s => { s.memberIds = ["first", "second"]; });
      try { await assert.rejects(r.useHimorogi(h.id, "release"), /SMT.Write.Refused/); }
      finally { game.actors = savedActors; }
      eq(spent(h, before), [0, true]);
      eq([first.system.ailment, first.system.curseAilment, first.system.ailmentSaveFailed], ["poison", true, true]);
    }
    // Balance whose deletion is vetoed, and one whose deletion removes one effect and then throws.
    for (const mode of ["veto", "partial"]) {
      const { h, before } = await slot();
      const effect = id => ({ id, getFlag: () => ({ group: "kaja" }), toObject: () => ({ _id: id, name: id }) });
      const holder = { id: "b", uuid: "Actor.b", effects: [effect("one"), effect("two")],
        async deleteEmbeddedDocuments(_k, ids) {
          if (mode === "veto") return [];
          this.effects = this.effects.filter(e => e.id !== ids[0]); throw new Error("deletion broke");
        },
        async createEmbeddedDocuments(_k, rows) { this.effects.push(...rows.map(row => effect(row._id))); return rows; } };
      const savedActors = game.actors; game.actors = [holder];
      await changeParty(s => { s.memberIds = ["b"]; });
      try { await assert.rejects(r.useHimorogi(h.id, "balance"), mode === "veto" ? /SMT.Write.Refused/ : /deletion broke/); }
      finally { game.actors = savedActors; }
      eq(spent(h, before), [0, true]);
      eq(holder.effects.map(e => e.id).sort(), ["one", "two"]);
    }
    eq(warned.includes("SMT.Write.Refused"), true);
  } finally { globalThis.ui = savedUi; }
}
const influence = Object.getOwnPropertyDescriptor(BaseActorData.prototype, "influence").get;
eq(influence.call({ endorsements: { A: 49, B: 200 } }), 200);
eq(influence.call({ endorsements: {} }), 0);
// A skill cancelled by Bless says so in chat, or the table sees its cost spent and
// nothing else (p.62).
{
  const posted = [];
  const saved = { users: game.users, apps: foundry.applications, chat: globalThis.ChatMessage };
  globalThis.ChatMessage = { create: async data => { posted.push(data); return data; }, getSpeaker: () => ({}) };
  game.i18n.format ??= k => k; foundry.utils.escapeHTML ??= String;
  game.users = { activeGM: { id: "gm0", isGM: true, isSelf: true }, get: () => null };
  await r.startNewSession();
  const h = await r.grantHimorogi();
  foundry.applications = { api: { DialogV2: { wait: async () => h.id } } };
  try {
    const skill = { id: "skill1", name: "Dia" };
    const caster = { id: "pc", uuid: "Actor.pc", name: "Example", items: new Map([["skill1", skill]]), getActiveTokens: () => [] };
    eq(await r.offerHimorogiBless("Dia", { actor: caster, item: skill }), true);
    eq(posted.length, 1);
    assert.match(posted[0].content, /SMT\.Himorogi\.Blessed/); passed++;
  } finally { Object.assign(game, { users: saved.users }); foundry.applications = saved.apps; globalThis.ChatMessage = saved.chat; }
}
// A Bless whose cancellation throws before anything landed hands back its Magatsuhi
// and the session's use.
{
  await r.startNewSession();
  const h = await r.grantHimorogi();
  const before = structuredClone(stored.himorogi.find(x => x.id === h.id));
  const card = { id: "check2", flags: { checkData: { deferred: true, resolved: false } },
    getFlag(_s, k) { return this.flags[k]; }, async setFlag() { throw new Error("cancel write failed"); } };
  const savedMessages = game.messages;
  game.messages = Object.assign([card], { get: id => id === card.id ? card : null });
  try { await assert.rejects(r.useHimorogi(h.id, "bless", { message: card }), /cancel write failed/); }
  finally { game.messages = savedMessages; }
  const after = stored.himorogi.find(x => x.id === h.id);
  eq([after.magatsuhi, after.usedSession], [before.magatsuhi, before.usedSession]);
}
// A Bless whose cancellation a hook silently refuses has cancelled nothing: the attack
// stays live, so the Magatsuhi and the session's use come back.
{
  await r.startNewSession();
  const h = await r.grantHimorogi();
  const before = structuredClone(stored.himorogi.find(x => x.id === h.id));
  const card = { id: "check3", flags: { checkData: { deferred: true, resolved: false } },
    getFlag(_s, k) { return this.flags[k]; }, async setFlag() { return undefined; } };
  const savedMessages = game.messages;
  game.messages = Object.assign([card], { get: id => id === card.id ? card : null });
  globalThis.ui ??= { notifications: { warn() {} } };
  let outcome;
  try { outcome = await r.useHimorogi(h.id, "bless", { message: card }).then(v => v, e => e.message); }
  finally { game.messages = savedMessages; }
  const after = stored.himorogi.find(x => x.id === h.id);
  eq([outcome, card.flags.checkData.cancelled, after.magatsuhi, after.usedSession],
    ["SMT.Write.Refused", undefined, before.magatsuhi, before.usedSession]);
}
// A refused undo of a failed Himorogi effect is reported, not dropped: the first ally's
// Release would otherwise stay applied with nothing said.
{
  await r.startNewSession();
  const h = await r.grantHimorogi();
  const mk = (id, veto) => ({ id, uuid: "Actor." + id, system: { ailment: "poison", ailmentSaveFailed: true, curseAilment: true },
    async update(u) { if (veto(u)) return; for (const [p, v] of Object.entries(u)) this.system[p.replace("system.", "")] = v; } });
  const first = mk("first", u => u["system.ailment"] === "poison"), second = mk("second", u => u["system.ailment"] === "none");
  const savedActors = game.actors; game.actors = [first, second];
  await changeParty(s => { s.memberIds = ["first", "second"]; });
  const logged = [], error = console.error, savedUi = globalThis.ui;
  console.error = (...args) => logged.push(args[0]);
  globalThis.ui = { notifications: { warn() {}, error() {} } };
  try { await assert.rejects(r.useHimorogi(h.id, "release"), /SMT.Write.Refused/); }
  finally { game.actors = savedActors; console.error = error; globalThis.ui = savedUi; }
  eq(logged.includes("smt-rpg | Himorogi undo"), true);
}
// A session-start recovery a hook refuses is not passed over in silence.
{
  const vetoed = { id: "tired", uuid: "Actor.tired", system: { hp: { value: 1, max: 50 }, mp: { value: 1, max: 5 }, fatePoints: { value: 0, max: 3 }, deathAilment: false }, async update() {} };
  const savedActors = game.actors; game.actors = [vetoed];
  await changeParty(s => { s.memberIds = ["tired"]; });
  const warned = [], savedUi = globalThis.ui;
  globalThis.ui = { notifications: { warn: m => warned.push(m), error() {} } };
  try { await r.startNewSession(); }
  finally { game.actors = savedActors; globalThis.ui = savedUi; }
  eq(warned, ["SMT.Write.Refused"]);
}
// A Reason contribution a hook refuses posts no card.
{
  const posted = [], warned = [];
  const saved = { chat: globalThis.ChatMessage, roll: globalThis.Roll, ui: globalThis.ui };
  globalThis.ChatMessage = { create: async data => { posted.push(data); return data; }, getSpeaker: () => ({}) };
  globalThis.Roll = class { async evaluate() { this.total = 4; return this; } };
  globalThis.ui = { notifications: { warn: m => warned.push(m), error() {} } };
  game.i18n.format ??= k => k;
  const contributor = { id: "c", uuid: "Actor.c", name: "C", isOwner: true, type: "demon", system: { endorsements: {} }, async update() {} };
  let result;
  try { result = await r.contributeReason(contributor, "Order"); }
  finally { Object.assign(globalThis, { ChatMessage: saved.chat, Roll: saved.roll, ui: saved.ui }); }
  eq([result, posted.length, warned], [null, 0, ["SMT.Write.Refused"]]);
}
console.log(passed + " passed, 0 failed");

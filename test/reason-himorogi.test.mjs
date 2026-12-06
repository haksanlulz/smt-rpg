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
const influence = Object.getOwnPropertyDescriptor(BaseActorData.prototype, "influence").get;
eq(influence.call({ endorsements: { A: 49, B: 200 } }), 200);
eq(influence.call({ endorsements: {} }), 0);
console.log(passed + " passed, 0 failed");

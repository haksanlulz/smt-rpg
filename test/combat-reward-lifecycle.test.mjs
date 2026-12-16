import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { SMT } from "../module/config.mjs";
import { grantCombatRewards } from "../module/helpers/rewards.mjs";
let enabled = true, denied = false, serial = 0;
globalThis.Combat = class {
  async _preDelete() { return denied ? false : undefined; }
  async delete() { if (await this._preDelete({}, game.user) === false) return false; this.deleted = true; return this; }
};
globalThis.CONFIG = { SMT };
globalThis.game = { user: { isGM: true }, actors: new Map(), packs: new Map(),
  i18n: { localize: key => key }, settings: {
    get: (_scope, key) => key === "autoGrantRewards" ? enabled : key === "partyState" ? {} : "shared",
    set: async () => {}
  } };
globalThis.foundry = { utils: { randomID: () => `tx${++serial}` },
  CONST: { TOKEN_DISPOSITIONS: { FRIENDLY: 1, HOSTILE: -1 } },
  applications: { handlebars: { renderTemplate: async () => "" } } };
globalThis.ChatMessage = { getSpeaker: () => ({}), create: async () => {} };
const { default: SMTCombat } = await import("../module/documents/combat.mjs");
function fixture() {
  enabled = true; denied = false;
  const pc = { id: "pc", uuid: "Actor.pc", type: "fiend", name: "PC", flags: {}, items: new Map(),
    system: { level: 1, hp: { value: 10 }, exp: 0, macca: 0 },
    getFlag(scope, key) { return this.flags[scope]?.[key]; },
    async update(changes) { for (const [path, value] of Object.entries(changes)) {
      const parts = path.split("."); let row = this;
      for (const key of parts.slice(0,-1)) row = row[key] ??= {};
      row[parts.at(-1)] = structuredClone(value);
    } }
  };
  const foe = { id: "foe", type: "npc", name: "Foe", system: { level: 1, hp: { value: 0 }, drops: { exp: 100, macca: 20 } } };
  const c = Object.assign(new SMTCombat(), { id: `combat${++serial}`, flags: {}, deleted: false,
    combatants: [{ id:"pcToken",actor:pc,token:{disposition:1} }, { id:"foeToken",actor:foe,token:{disposition:-1} }],
    getFlag(_scope,key) { return this.flags[key]; },
    async setFlag(_scope,key,value) { if (this.deleted) throw Error("Cannot update deleted Combat"); this.flags[key] = structuredClone(value); }
  });
  game.actors.set(pc.id,pc);
  return { pc, c };
}
let passed = 0, failed = 0;
async function test(name, fn) { try { await fn(); passed++; } catch (err) { failed++; console.error(name,err.message); } }
await test("End Combat releases its modal before starting a payout dialog", async () => {
  const {c} = fixture();
  const api = foundry.applications.api;
  let accepted = false, waiting = false, deletes = 0;
  foundry.applications.api = { DialogV2: { confirm: async options => {
    assert.equal(options.modal,true); waiting = true;
    if (accepted) await options.yes?.callback?.();
    waiting = false; return accepted;
  } } };
  try {
    c.delete = async () => { assert.equal(waiting,false,"the End Combat modal must no longer own pointer input"); deletes++; };
    assert.equal(await c.endCombat(),c); assert.equal(deletes,0);
    accepted = true; assert.equal(await c.endCombat(),c); assert.equal(deletes,1);
  } finally { foundry.applications.api = api; }
});
await test("automatic rewards persist before Combat deletion", async () => {
  const {pc,c} = fixture(); await c.delete();
  assert.equal(pc.system.exp,100); assert.equal(pc.system.macca,20);
  assert.deepEqual(c.flags.rewardsPaid,["foeToken"]); assert.equal(c.deleted,true);
});
await test("disabled automatic rewards do not pay", async () => {
  const {pc,c} = fixture(); enabled = false; await c.delete();
  assert.equal(pc.system.exp,0); assert.equal(c.deleted,true);
});
await test("a refused base deletion does not pay", async () => {
  const {pc,c} = fixture(); denied = true; assert.equal(await c.delete(),false);
  assert.equal(pc.system.exp,0); assert.equal(c.deleted,false);
});
await test("payout failure preserves Combat for retry", async () => {
  const {pc,c} = fixture(), update = pc.update;
  pc.update = async () => { throw Error("write failed"); };
  await assert.rejects(() => c.delete(),/write failed/); assert.equal(c.deleted,false);
  pc.update = update; await c.delete(); assert.equal(pc.system.exp,100); assert.equal(c.deleted,true);
});
await test("deletion waits for an already-running manual payout", async () => {
  const {pc,c} = fixture(), update = pc.update;
  let entered, release;
  const writing = new Promise(resolve => { entered = resolve; });
  const continueWrite = new Promise(resolve => { release = resolve; });
  pc.update = async function(changes) { entered(); await continueWrite; return update.call(this,changes); };
  const payout = grantCombatRewards(c); await writing;
  const deletion = c.delete();
  await new Promise(resolve => setImmediate(resolve));
  const deletedDuringWrite = c.deleted;
  release();
  const outcomes = await Promise.allSettled([payout,deletion]);
  assert.equal(deletedDuringWrite,false); assert.ok(outcomes.every(result => result.status === "fulfilled"));
  assert.equal(pc.system.exp,100); assert.equal(c.deleted,true);
});
await test("pending manual payout survives disabling automatic rewards", async () => {
  const {pc,c} = fixture(), update = pc.update;
  pc.update = async () => { throw Error("write failed"); };
  await assert.rejects(() => grantCombatRewards(c),/write failed/);
  pc.update = update; enabled = false;
  await c.delete(); assert.equal(pc.system.exp,100); assert.equal(c.deleted,true);
  assert.equal(c.flags.rewardPending,null);
});
await test("post-delete cleanup never writes a payout ledger", () => {
  const source = readFileSync(new URL("../smt-rpg.mjs",import.meta.url),"utf8");
  const hook = source.slice(source.indexOf('Hooks.on("deleteCombat"'),source.indexOf('Hooks.on("renderCombatTracker"'));
  assert.ok(!hook.includes("await grantCombatRewards("));
});
await test("a second GM client hands the payout to the active GM instead of paying", async () => {
  const {pc,c} = fixture();
  const socket = await import("../module/helpers/socket.mjs");
  const gm2 = { id: "gm2", isGM: true, isSelf: false };
  let emitted = null, receive = null;
  game.users = { activeGM: gm2, get: id => id === "gm2" ? gm2 : null };
  game.socket = { emit: (_n, packet) => { emitted = packet; }, on: (_n, handler) => { receive = handler; } };
  try {
    socket.registerRelay();
    const payout = grantCombatRewards(c);
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(pc.system.exp, 0, "the non-active GM must not pay");
    assert.equal(emitted?.action, "grantRewards");
    assert.deepEqual(emitted?.data, { combatId: c.id, notify: false, resumeOnly: false });
    await receive({ type: "response", requestId: emitted.requestId, result: true }, "gm2");
    assert.equal(await payout, true);
  } finally { delete game.users; delete game.socket; }
});
// p.34: a fiend cannot hold Gear, so an all-fiend party's Gear drop is set on the
// ground. With no scene to set it on, the payout waits instead of losing the Gear.
await test("Gear for an all-fiend party waits for a scene instead of vanishing", async () => {
  const { pc, c } = fixture();
  c.combatants[1].actor.system.drops.normalItems = "Boots";
  const boots = { name: "Boots", type: "gear", system: { equipped: false }, toObject() { return structuredClone({ name: this.name, type: this.type, system: this.system }); } };
  game.items = new Map([["boots", boots]]);
  const warned = [];
  globalThis.ui = { notifications: { warn: m => warned.push(m), info: () => {} } };
  try {
    await grantCombatRewards(c).catch(() => null);
    assert.equal(c.flags.rewardPending?.ground?.length, 1);
    assert.ok(warned.includes("SMT.Rewards.NoSceneForGear"));
    const store = {};
    c.scene = { flags: { "smt-rpg": store }, getFlag: (_s, k) => store[k], setFlag: async (_s, k, v) => { store[k] = structuredClone(v); },
      update: async changes => { for (const [k, v] of Object.entries(changes)) store[k.split(".").at(-1)] = structuredClone(v); } };
    await grantCombatRewards(c, { resumeOnly: true });
    assert.equal(store.droppedItems?.[0]?.itemData?.name, "Boots");
    assert.equal(c.flags.rewardPending, null);
    assert.equal(pc.system.exp, 100);
  } finally { delete game.items; delete globalThis.ui; }
});
await test("a refused recipient write keeps the plan pending and the foes unpaid", async () => {
  const { pc, c } = fixture(), update = pc.update;
  pc.update = async () => undefined;
  // The GM is told why the fight did not close.
  const warned = [], prior = globalThis.ui;
  globalThis.ui = { notifications: { warn: m => warned.push(m), info: () => {} } };
  await assert.rejects(() => grantCombatRewards(c));
  globalThis.ui = prior;
  assert.ok(warned.includes("SMT.Rewards.PayoutStalled"));
  assert.equal(pc.system.exp, 0); assert.ok(c.flags.rewardPending?.id);
  assert.ok(!(c.flags.rewardsPaid ?? []).includes("foeToken"));
  pc.update = update; await grantCombatRewards(c, { resumeOnly: true });
  assert.equal(pc.system.exp, 100); assert.equal(pc.system.macca, 20);
  assert.deepEqual(c.flags.rewardsPaid, ["foeToken"]); assert.equal(c.flags.rewardPending, null);
});
await test("combat payout waits for a purse write already queued", async () => {
  const { pc, c } = fixture(); pc.system.macca = 500;
  const { withInventoryTransaction } = await import("../module/helpers/inventory-queue.mjs");
  let release;
  const fountain = withInventoryTransaction(async () => {
    const balance = pc.system.macca;
    await new Promise(resolve => { release = resolve; });
    await pc.update({ "system.macca": balance - 10 });
  });
  const payout = grantCombatRewards(c);
  await new Promise(resolve => setTimeout(resolve, 10));
  release(); await fountain; await payout;
  assert.equal(pc.system.macca, 510); assert.equal(pc.system.exp, 100);
});
await test("Gear set down once is not set down again after someone picked it up", async () => {
  const { c } = fixture();
  c.combatants[1].actor.system.drops.normalItems = "Boots";
  const boots = { name: "Boots", type: "gear", system: { equipped: false }, toObject() { return structuredClone({ name: this.name, type: this.type, system: this.system }); } };
  game.items = new Map([["boots", boots]]);
  globalThis.ui = { notifications: { warn: () => {}, info: () => {} } };
  const store = {}, setFlag = c.setFlag;
  const write = (k, v) => { const parts = k.split("."); store[parts.at(-1)] = structuredClone(v); };
  c.scene = { flags: { "smt-rpg": store }, getFlag: (_s, k) => store[k], setFlag: async (_s, k, v) => { store[k] = structuredClone(v); },
    update: async changes => { for (const [k, v] of Object.entries(changes)) write(k, v); } };
  c.setFlag = async function(scope, key, value) { if (key === "rewardsPaid") throw Error("ledger failed"); return setFlag.call(this, scope, key, value); };
  try {
    await assert.rejects(() => grantCombatRewards(c), /ledger failed/);
    assert.equal(store.droppedItems.length, 1);
    store.droppedItems = [];
    c.setFlag = setFlag;
    await grantCombatRewards(c, { resumeOnly: true });
    assert.equal(store.droppedItems.length, 0); assert.deepEqual(c.flags.rewardsPaid, ["foeToken"]);
  } finally { delete game.items; delete globalThis.ui; }
});
// The payment plan is the receipt a retry needs. A refused plan write pays nothing,
// even when a recipient write would have landed with a lost acknowledgement.
await test("a refused payment plan delivers nothing and a retry pays once", async () => {
  const { pc, c } = fixture(), setFlag = c.setFlag, update = pc.update;
  c.setFlag = async function(scope, key, value) { if (key === "rewardPending") return; return setFlag.call(this, scope, key, value); };
  pc.update = async function(changes) { await update.call(this, changes); throw Error("lost acknowledgement"); };
  globalThis.ui = { notifications: { warn: () => {}, info: () => {} } };
  try {
    await assert.rejects(() => grantCombatRewards(c), /SMT\.Write\.Refused/);
    assert.equal(pc.system.exp, 0); assert.equal(pc.system.macca, 0);
    c.setFlag = setFlag; pc.update = update;
    assert.equal(await grantCombatRewards(c), true);
    assert.deepEqual([pc.system.exp, pc.system.macca, c.flags.rewardsPaid], [100, 20, ["foeToken"]]);
  } finally { delete globalThis.ui; }
});
// The plan is cleared only once the paid ledger reads back, so a refused ledger leaves
// the same plan to resume instead of a fresh plan that pays the foe again.
await test("a refused paid ledger keeps the plan and a retry pays once", async () => {
  const { pc, c } = fixture(), setFlag = c.setFlag;
  let refuse = true;
  c.setFlag = async function(scope, key, value) { if (key === "rewardsPaid" && refuse) { refuse = false; return; } return setFlag.call(this, scope, key, value); };
  globalThis.ui = { notifications: { warn: () => {}, info: () => {} } };
  try {
    await assert.rejects(() => grantCombatRewards(c), /SMT\.Write\.Refused/);
    assert.ok(c.flags.rewardPending?.id);
    await grantCombatRewards(c);
    assert.deepEqual([pc.system.exp, pc.system.macca, c.flags.rewardsPaid, c.flags.rewardPending], [100, 20, ["foeToken"], null]);
  } finally { delete globalThis.ui; }
});
// A second GM hands deletion's payout to the active GM. A failed answer, or a plan
// still pending, keeps the Combat; a fight with nothing owed still closes.
await test("a second GM cannot delete a Combat whose payout did not finish", async () => {
  const socket = await import("../module/helpers/socket.mjs");
  const gm2 = { id: "gm2", isGM: true, isSelf: false };
  let emitted = null, receive = null;
  game.users = { activeGM: gm2, get: id => id === "gm2" ? gm2 : null };
  game.socket = { emit: (_n, packet) => { emitted = packet; }, on: (_n, handler) => { receive = handler; } };
  const answer = async (result, run) => {
    emitted = null; const pending = run();
    for (let i = 0; i < 20 && !emitted; i++) await new Promise(resolve => setImmediate(resolve));
    if (emitted) await receive({ type: "response", requestId: emitted.requestId, result }, "gm2");
    return pending;
  };
  try {
    socket.registerRelay();
    // A manual plan left pending, automatic rewards off.
    let { pc, c } = fixture(); enabled = false;
    c.flags.rewardPending = { id: "unfinished", foes: [{ id: "foeToken" }], recipients: [], holders: [], exp: 100, macca: 0, loot: [] };
    assert.equal(await answer(false, () => c.delete()), false);
    assert.deepEqual([c.deleted, pc.system.exp], [false, 0]);
    // Automatic rewards on, defeated foe unpaid, the active GM's payout failed.
    ({ pc, c } = fixture());
    assert.equal(await answer(false, () => c.delete()), false);
    assert.equal(c.deleted, false);
    // Nothing owed: the Combat closes.
    ({ c } = fixture()); c.combatants.pop();
    await answer(false, () => c.delete());
    assert.equal(c.deleted, true);
  } finally { delete game.users; delete game.socket; }
});
// A recipient write that lands only in part is put back before the plan is retried,
// so the retry pays exactly once whichever field was refused.
await test("a recipient write refused in part is undone and a retry pays once", async () => {
  for (const omit of ["system.exp", "system.macca", "flags.smt-rpg.rewardPayments"]) {
    const { pc, c } = fixture(), update = pc.update;
    let refuse = true;
    pc.update = async function(changes) {
      const kept = { ...changes };
      if (refuse && omit in kept) { refuse = false; delete kept[omit]; }
      return update.call(this, kept);
    };
    globalThis.ui = { notifications: { warn: () => {}, info: () => {} } };
    try {
      await assert.rejects(() => grantCombatRewards(c), /SMT\.Write\.Refused/);
      assert.deepEqual([pc.system.exp, pc.system.macca, pc.flags["smt-rpg"]?.rewardPayments ?? []], [0, 0, []], omit);
      await grantCombatRewards(c, { resumeOnly: true });
      assert.deepEqual([pc.system.exp, pc.system.macca, c.flags.rewardsPaid], [100, 20, ["foeToken"]], omit);
    } finally { delete globalThis.ui; }
  }
});
console.log(`Combat reward lifecycle: ${passed} passed, ${failed} failed`);
if (failed) process.exit(1);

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
console.log(`Combat reward lifecycle: ${passed} passed, ${failed} failed`);
if (failed) process.exit(1);

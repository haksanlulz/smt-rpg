// A refused Foundry write resolves without changing anything; these helpers must
// tell it apart from a write that landed.
import assert from "node:assert/strict";
globalThis.CONFIG = {};
const wc = await import("../module/helpers/write-check.mjs");
let passed = 0, failed = 0;
async function check(name, fn) {
  try { await fn(); passed++; } catch (e) { failed++; console.log("FAIL", name, e?.message ?? e); }
}
const doc = (refuse = false) => ({
  id: "a", uuid: "Actor.a", system: { hp: { value: 5 }, macca: 10 }, flags: {},
  async update(u) { if (refuse) return undefined; for (const [k, v] of Object.entries(u)) { const p = k.split("."); let o = this; for (const s of p.slice(0, -1)) o = o[s] ??= {}; o[p.at(-1)] = v; } return this; },
  async setFlag(s, k, v) { if (refuse) return undefined; (this.flags[s] ??= {})[k] = v; return this; },
  async unsetFlag(s, k) { if (refuse) return undefined; delete this.flags[s]?.[k]; return this; },
  getFlag(s, k) { return this.flags[s]?.[k]; }
});
await check("a landed update passes", async () => {
  const d = doc(); await wc.checkedUpdate(d, { "system.macca": 3, "system.hp.value": 7 });
  assert.deepEqual([d.system.macca, d.system.hp.value], [3, 7]);
});
await check("a refused update throws", async () => {
  await assert.rejects(wc.checkedUpdate(doc(true), { "system.macca": 3 }), /SMT\.Write\.Refused/);
});
await check("nested update objects are checked path by path", async () => {
  const d = doc(); d.update = async () => { d.system.macca = 3; return d; };
  await assert.rejects(wc.checkedUpdate(d, { system: { macca: 3, hp: { value: 9 } } }), /SMT\.Write\.Refused/);
});
await check("a refused flag write throws; a landed one passes", async () => {
  await assert.rejects(wc.checkedSetFlag(doc(true), "s", "k", { a: 1 }), /SMT\.Write\.Refused/);
  const d = doc(); await wc.checkedSetFlag(d, "s", "k", { a: [1, 2] });
  assert.deepEqual(d.getFlag("s", "k"), { a: [1, 2] });
  await wc.checkedUnsetFlag(d, "s", "k"); assert.equal(d.getFlag("s", "k"), undefined);
  const r = doc(true); r.flags.s = { k: 1 };
  await assert.rejects(wc.checkedUnsetFlag(r, "s", "k"), /SMT\.Write\.Refused/);
});
await check("a half-landed paired update is put back; a whole one with a lost answer is kept", async () => {
  const d = doc(), write = d.update; let partial = true;
  d.update = async function (u) { if (!partial) return write.call(this, u); partial = false; return write.call(this, { "system.macca": u["system.macca"] }); };
  await assert.rejects(wc.checkedUpdateOrRestore(d, { "system.macca": 3, "flags.s.r": "k" }), /SMT\.Write\.Refused/);
  assert.equal(d.system.macca, 10);
  const e = doc(); e.update = async function (u) { await write.call(this, u); throw new Error("ack lost"); };
  await assert.rejects(wc.checkedUpdateOrRestore(e, { "system.macca": 3, "flags.s.r": "k" }), /ack lost/);
  assert.deepEqual([e.system.macca, e.flags.s.r], [3, "k"]);
});
await check("a partial create is deleted again and throws", async () => {
  const deleted = [];
  const parent = { items: new Map(), async createEmbeddedDocuments(_t, data) { return data.slice(0, 1).map((d, i) => ({ id: `n${i}` })); },
    async deleteEmbeddedDocuments(_t, ids) { deleted.push(...ids); } };
  await assert.rejects(wc.checkedCreate(parent, "Item", [{}, {}]), /SMT\.Write\.Refused/);
  assert.deepEqual(deleted, ["n0"]);
  const empty = { async createEmbeddedDocuments() { return []; } };
  await assert.rejects(wc.checkedCreate(empty, "Item", [{}]), /SMT\.Write\.Refused/);
});
await check("a delete that leaves any document behind throws", async () => {
  const items = new Map([["x", { id: "x" }], ["y", { id: "y" }]]);
  const parent = { items, async deleteEmbeddedDocuments(_t, ids) { items.delete(ids[0]); } };
  await assert.rejects(wc.checkedDelete(parent, "Item", ["x", "y"]), /SMT\.Write\.Refused/);
  const ok = { items: new Map([["z", {}]]), async deleteEmbeddedDocuments(_t, ids) { for (const id of ids) this.items.delete(id); } };
  assert.deepEqual(await wc.checkedDelete(ok, "Item", ["z"]), ["z"]);
});
await check("an object-valued forced replacement that landed passes; a different one does not", async () => {
  assert.equal(wc.landed({ system: { a: 1 } }, { "==system": { a: 1 } }), true);
  assert.equal(wc.landed({ system: { a: 1, b: 2 } }, { "==system": { a: 1 } }), false);
  assert.equal(wc.landed({ system: { hp: { value: 3 } } }, { system: { "==hp": { value: 3 } } }), true);
  assert.equal(wc.landed({ system: { hp: { value: 3 } } }, { "system.==hp": { value: 4 } }), false);
  assert.equal(wc.landed({ system: {} }, { system: { "-=hp": null } }), true);
});
// Foundry's merge keeps a stored object's key order, which can differ from the order of
// the value written. A write that landed with its keys in another order has landed.
await check("a landed write whose keys came back in another order passes", async () => {
  const d = doc();
  d.setFlag = async (s, k, v) => { (d.flags[s] ??= {})[k] = { finalizing: v.finalizing, cancelled: v.cancelled, sequence: { done: v.sequence.done, part: v.sequence.part } }; return d; };
  await wc.checkedSetFlag(d, "s", "k", { cancelled: true, sequence: { part: 0, done: true }, finalizing: null });
  const u = doc();
  u.update = async () => { u.system.hp = { max: 9, value: 7 }; return u; };
  await wc.checkedUpdate(u, { "system.hp": { value: 7, max: 9 } });
  await assert.rejects(wc.checkedSetFlag(doc(true), "s", "k", { b: 1, a: 2 }), /SMT\.Write\.Refused/);
  assert.equal(wc.landed({ a: { x: [1, 2] } }, { a: { x: [2, 1] } }), false, "array order still counts");
});
// v14 deletes a key with the `_del` operator; v13 has no `_del` and takes "-=key": null.
await check("a key deletion uses _del where it exists and -= where it does not", async () => {
  const had = Object.hasOwn(globalThis, "_del"), was = globalThis._del;
  try {
    delete globalThis._del;
    assert.deepEqual(wc.deletion("flags.s.holds.x"), { "flags.s.holds.-=x": null });
    globalThis._del = Object.freeze({});
    assert.deepEqual(Object.keys(wc.deletion("flags.s.holds.x")), ["flags.s.holds.x"]);
    assert.equal(wc.deletion("flags.s.holds.x")["flags.s.holds.x"], globalThis._del);
  } finally { if (had) globalThis._del = was; else delete globalThis._del; }
});
await check("a _del deletion that landed passes; one refused throws", async () => {
  globalThis._del = Object.freeze({});
  try {
    const d = doc(); d.flags.s = { holds: { x: 1, y: 2 } };
    d.update = async u => { for (const k of Object.keys(u)) { const p = k.split("."); delete p.slice(0, -1).reduce((o, s) => o[s], d)[p.at(-1)]; } return d; };
    await wc.checkedUpdate(d, wc.deletion("flags.s.holds.x"));
    assert.deepEqual(d.flags.s.holds, { y: 2 });
    const r = doc(true); r.flags.s = { holds: { x: 1 } };
    await assert.rejects(wc.checkedUpdate(r, wc.deletion("flags.s.holds.x")), /SMT\.Write\.Refused/);
  } finally { delete globalThis._del; }
});
// setFlag merges an object into the stored one; a replacement must not leave old keys.
await check("a replacing flag write uses ForcedReplacement where it exists and == where it does not", async () => {
  const saved = globalThis.foundry, calls = [];
  const doc = { async setFlag(...a) { calls.push(a); } };
  try {
    globalThis.foundry = {};
    await wc.setFlagReplacing(doc, "s", "card", { a: 1 });
    globalThis.foundry = { data: { operators: { ForcedReplacement: { create: v => ({ replaced: v }) } } } };
    await wc.setFlagReplacing(doc, "s", "card", { a: 1 });
    assert.deepEqual(calls, [["s", "==card", { a: 1 }], ["s", "card", { replaced: { a: 1 } }]]);
  } finally { globalThis.foundry = saved; }
});
await check("a flag write is checked for what it set, not for keys it left alone", async () => {
  // Foundry's setFlag merges an object into the stored one.
  const d = doc(); d.flags.s = { k: { kept: 1, a: 0 } };
  const merge = (target, value) => { for (const [k, v] of Object.entries(value)) {
    if (v && typeof v === "object" && !Array.isArray(v)) merge(target[k] ??= {}, v); else target[k] = v; } };
  d.setFlag = async (s, k, v) => { const flags = d.flags[s] ??= {};
    if (v && typeof v === "object" && !Array.isArray(v)) merge(flags[k] ??= {}, v); else flags[k] = v; return d; };
  await wc.checkedSetFlag(d, "s", "k", { a: 2, nested: { b: [1] } });
  assert.deepEqual(d.getFlag("s", "k"), { kept: 1, a: 2, nested: { b: [1] } });
  const r = doc(); r.flags.s = { k: { a: 1 } }; r.setFlag = async () => r;
  await assert.rejects(wc.checkedSetFlag(r, "s", "k", { a: 2 }), /SMT\.Write\.Refused/);
});
await check("an embedded update is read back row by row", async () => {
  const rows = new Map([["x", { id: "x", initiative: 1 }], ["y", { id: "y", initiative: 1 }]]);
  const parent = { combatants: rows, async updateEmbeddedDocuments(type, updates) {
    for (const { _id, ...rest } of updates) if (_id !== "y" && rows.has(_id)) Object.assign(rows.get(_id), rest); return []; } };
  await wc.checkedUpdateEmbedded(parent, "Combatant", [{ _id: "x", initiative: 7 }]);
  assert.equal(rows.get("x").initiative, 7);
  await assert.rejects(wc.checkedUpdateEmbedded(parent, "Combatant", [{ _id: "x", initiative: 8 }, { _id: "y", initiative: 9 }]),
    /SMT\.Write\.Refused/);
  await assert.rejects(wc.checkedUpdateEmbedded(parent, "Combatant", [{ _id: "gone", initiative: 1 }]), /SMT\.Write\.Refused/);
});
console.log(`write-check: ${passed} passed, ${failed} failed`);
if (failed) process.exit(1);

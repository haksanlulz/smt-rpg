// Fountain of Life / heal spots and Skill Recording / Relearning (pp.119-120, p.303),
// exercised through the real service functions with document stand-ins.
import assert from "node:assert/strict";
import { SMT } from "../module/config.mjs";
globalThis.CONFIG = { SMT };
const warnings = [];
globalThis.game = { user: { isGM: true }, i18n: { localize: k => k, format: k => k } };
globalThis.ui = { notifications: { warn: k => warnings.push(k) } };
globalThis.foundry = { utils: { escapeHTML: s => String(s) } };
globalThis.ChatMessage = { getSpeaker: () => ({}), create: async () => ({}) };
let svc;
try { svc = await import("../module/helpers/shop-services.mjs"); }
catch { svc = {}; }
const need = name => svc[name] ?? (() => { throw new Error(`${name} missing`); });

let passed = 0, failed = 0;
async function test(name, fn) {
  try { await fn(); passed++; } catch (e) { failed++; console.error(`FAIL ${name}: ${e.message}`); }
}
function setPath(object, path, value) {
  const keys = path.split("."), last = keys.pop();
  for (const key of keys) object = object[key] ??= {};
  object[last] = structuredClone(value);
}
let serial = 0;
function actor({ id = `a${++serial}`, type = "human", level = 5, macca = 5000, hp = 10, hpMax = 50, mp = 4, mpMax = 20,
  dead = false, cursed = false, ailment = "none", skills = [] } = {}) {
  const a = { id, name: id, type, flags: {}, failUpdate: false,
    system: { level, macca, hp: { value: hp, max: hpMax }, mp: { value: mp, max: mpMax },
      deathAilment: dead, curseAilment: cursed, ailment, ailmentSaveFailed: false },
    items: new Map(),
    getFlag(scope, key) { return this.flags[scope]?.[key]; },
    async setFlag(scope, key, value) { if (a.failFlag) throw Error("flag failed"); (a.flags[scope] ??= {})[key] = structuredClone(value); },
    async update(data) { if (a.failUpdate) throw Error("update failed"); for (const [k, v] of Object.entries(data)) setPath(a, k, v); },
    async createEmbeddedDocuments(_type, rows) { if (a.failCreate) throw Error("create failed"); return rows.map(add); }
  };
  a.items.filter = fn => [...a.items.values()].filter(fn);
  function add(row) {
    const item = structuredClone(row); item.id = `i${++serial}`;
    item.toObject = () => ({ _id: item.id, name: item.name, type: item.type, system: structuredClone(item.system), effects: [] });
    a.items.set(item.id, item); return item;
  }
  for (const name of skills) add({ name, type: "skill", system: { cost: 3 } });
  return a;
}

// --- printed numbers ----------------------------------------------------------------
await test("p.119-120 printed prices are the configured defaults", () => {
  assert.deepEqual(SMT.shopServices.fountain, { hp: 1, mp: 2, revive: 400, curse: 400, ailment: 100 });
  assert.equal(SMT.shopServices.skillRecord, 200);
  assert.equal(SMT.shopServices.skillRelearnPerLevel, 200);
});

// --- Fountain quote: property sweeps -------------------------------------------------
await test("p.119 HP and MP charged per point actually healed, across every start and ask", () => {
  const quote = need("fountainQuote"), rates = SMT.shopServices.fountain;
  for (let hp = 1; hp <= 12; hp++) for (let ask = 0; ask <= 15; ask++) for (let mp = 0; mp <= 6; mp++) {
    const mpAsk = (ask + mp) % 8;
    const q = quote({ hp, hpMax: 12, mp, mpMax: 6, dead: false, cursed: false, ailment: "none" }, { hp: ask, mp: mpAsk }, rates);
    if (ask === 0 && mpAsk === 0) { assert.equal(q.ok, false); continue; }
    const healedHp = Math.min(ask, 12 - hp), healedMp = Math.min(mpAsk, 6 - mp);
    assert.equal(q.ok, true);
    assert.equal(q.cost, healedHp * 1 + healedMp * 2, `hp ${hp} ask ${ask} mp ${mp} ask ${mpAsk}`);
    assert.equal(q.result.hp, hp + healedHp); assert.equal(q.result.mp, mp + healedMp);
    assert.ok(q.result.hp <= 12 && q.result.mp <= 6);
  }
});
await test("p.119 revive 400, Curse 400, other ailment 100, and every combination adds up", () => {
  const quote = need("fountainQuote");
  for (const dead of [false, true]) for (const cursed of [false, true]) for (const ailment of ["none", "poison", "stun", "mute"]) {
    for (const revive of [false, true]) for (const curse of [false, true]) for (const cure of [false, true]) {
      const target = { hp: dead ? 0 : 5, hpMax: 30, mp: 3, mpMax: 10, dead, cursed, ailment };
      const q = quote(target, { revive, curse, ailment: cure, hp: 0, mp: 0 });
      const legal = (revive || curse || cure) && revive === dead && (!curse || cursed) && (!cure || ailment !== "none");
      assert.equal(q.ok, legal, JSON.stringify({ dead, cursed, ailment, revive, curse, cure }));
      if (!legal) continue;
      assert.equal(q.cost, (revive ? 400 : 0) + (curse ? 400 : 0) + (cure ? 100 : 0));
      assert.equal(q.result.cursed, cursed && !curse);
      assert.equal(q.result.ailment, cure ? "none" : ailment);
    }
  }
});
await test("p.119 revival returns at 1 HP and further HP is bought at the HP rate", () => {
  const q = need("fountainQuote")({ hp: 0, hpMax: 30, mp: 0, mpMax: 10, dead: true, cursed: false, ailment: "none" }, { revive: true, hp: 100 });
  assert.equal(q.ok, true); assert.equal(q.healedHp, 29); assert.equal(q.cost, 400 + 29); assert.equal(q.result.hp, 30);
});
await test("p.119 heal spot: an unoffered service refuses and a changed price is charged", () => {
  const quote = need("fountainQuote"), rates = need("fountainRates");
  const target = { hp: 5, hpMax: 30, mp: 0, mpMax: 10, dead: false, cursed: true, ailment: "none" };
  assert.equal(quote(target, { curse: true }, rates({}), { curse: false }).error, "SMT.Services.NotOffered");
  assert.equal(quote(target, { hp: 10, curse: true }, rates({ hp: 3, curse: 250 })).cost, 30 + 250);
  for (const bad of [-1, 1.5, "x", NaN]) assert.equal(rates({ hp: bad }), null);
});

// --- Fountain purchase on documents --------------------------------------------------
await test("Fountain clears Curse, the ailment and Death, heals, and debits the payer once", async () => {
  const payer = actor({ macca: 2000 }), friend = actor({ hp: 0, dead: true, cursed: true, ailment: "poison", mp: 0 });
  const ok = await need("purchaseFountain")({ payer, approved: true, orders: [
    { actor: payer, request: { hp: 40, mp: 16 } },
    { actor: friend, request: { revive: true, curse: true, ailment: true, hp: 9, mp: 1 } }] });
  assert.equal(ok, true);
  assert.equal(payer.system.hp.value, 50); assert.equal(payer.system.mp.value, 20);
  assert.equal(friend.system.deathAilment, false); assert.equal(friend.system.curseAilment, false);
  assert.equal(friend.system.ailment, "none"); assert.equal(friend.system.hp.value, 10); assert.equal(friend.system.mp.value, 1);
  assert.equal(payer.system.macca, 2000 - (40 + 32) - (400 + 400 + 100 + 9 + 2));
});
await test("Fountain refuses short funds, unapproved or player use, and changes nothing", async () => {
  const purchase = need("purchaseFountain");
  const payer = actor({ macca: 39, cursed: true });
  assert.equal(await purchase({ payer, approved: true, orders: [{ actor: payer, request: { hp: 40 } }] }), false);
  assert.equal(await purchase({ payer, approved: false, orders: [{ actor: payer, request: { hp: 1 } }] }), false);
  game.user.isGM = false;
  assert.equal(await purchase({ payer, approved: true, orders: [{ actor: payer, request: { hp: 1 } }] }), false);
  game.user.isGM = true;
  assert.equal(payer.system.macca, 39); assert.equal(payer.system.hp.value, 10);
});
await test("Fountain restores every written actor when a later write fails", async () => {
  const payer = actor({ macca: 1000 }), friend = actor({ cursed: true });
  friend.failUpdate = true;
  assert.equal(await need("purchaseFountain")({ payer, approved: true, orders: [
    { actor: payer, request: { hp: 5 } }, { actor: friend, request: { curse: true } }] }), false);
  assert.equal(payer.system.macca, 1000); assert.equal(payer.system.hp.value, 10); assert.equal(friend.system.curseAilment, true);
});

// Foundry returns without a write a hook refuses: no payment that did not land buys service.
await test("Fountain refuses a payment a hook refused, and undoes the healing", async () => {
  const payer = actor({ macca: 1000 }), friend = actor({ hp: 5 });
  payer.update = async () => undefined;
  assert.equal(await need("purchaseFountain")({ payer, approved: true, orders: [{ actor: friend, request: { hp: 5 } }] }), false);
  assert.equal(payer.system.macca, 1000); assert.equal(friend.system.hp.value, 5);
});
await test("Skill Recording refuses a payment a hook refused", async () => {
  const a = actor({ macca: 1000, skills: ["Agi"] });
  const update = a.update; a.update = async data => ("system.macca" in data ? undefined : update.call(a, data));
  assert.equal(await need("recordSkill")({ actor: a, itemId: a.items.filter(() => true)[0].id, approved: true }), false);
  assert.equal(a.system.macca, 1000); assert.equal(a.getFlag("smt-rpg", "recordedSkill"), undefined);
});

await test("Skill Recording refunds the fee when the record write is refused", async () => {
  const a = actor({ macca: 1000, skills: ["Agi"] });
  a.setFlag = async () => undefined;
  assert.equal(await need("recordSkill")({ actor: a, itemId: a.items.filter(() => true)[0].id, approved: true }), false);
  assert.equal(a.system.macca, 1000); assert.equal(a.getFlag("smt-rpg", "recordedSkill"), undefined);
});
// --- Skill Recording / Relearning -----------------------------------------------------
await test("p.120 relearning costs level x 200 at every level", () => {
  const cost = need("relearnCost");
  for (let level = 1; level <= 100; level++) assert.equal(cost(level), level * 200);
  for (const bad of [0, -1, 1.5, NaN]) assert.equal(cost(bad), null);
});
await test("p.119 recording costs 200, and a new record replaces the old one (p.120)", async () => {
  const a = actor({ macca: 500, skills: ["Agi", "Dia"] });
  const [agi, dia] = a.items.filter(i => true);
  assert.equal(await need("recordSkill")({ actor: a, itemId: agi.id, approved: true }), true);
  assert.equal(a.system.macca, 300); assert.equal(svc.recordedSkill(a).name, "Agi");
  assert.equal(await svc.recordSkill({ actor: a, itemId: dia.id, approved: true }), true);
  assert.equal(a.system.macca, 100); assert.equal(svc.recordedSkill(a).name, "Dia");
  assert.equal(await svc.recordSkill({ actor: a, itemId: dia.id, approved: true }), false, "100 macca cannot pay 200");
  assert.equal(a.system.macca, 100);
});
await test("p.120 relearn restores the recorded skill, charges level x 200, keeps the 8-skill cap", async () => {
  const a = actor({ level: 7, macca: 5000, skills: ["Agi"] });
  await need("recordSkill")({ actor: a, itemId: a.items.filter(() => true)[0].id, approved: true });
  assert.equal(await need("relearnSkill")({ actor: a, approved: true }), false, "still known");
  a.items.clear();
  assert.equal(await svc.relearnSkill({ actor: a, approved: true }), true);
  assert.equal(a.system.macca, 5000 - 200 - 1400);
  assert.deepEqual(a.items.filter(() => true).map(i => i.name), ["Agi"]);
  a.items.clear();
  for (let i = 0; i < SMT.skillCap; i++) a.items.set(`s${i}`, { id: `s${i}`, name: `Skill ${i}`, type: "skill" });
  assert.equal(await svc.relearnSkill({ actor: a, approved: true }), false, "cap");
  assert.equal(a.items.size, SMT.skillCap);
});
await test("pp.119-120 a repeatable skill is relearned only after a recorded copy is discarded", async () => {
  // Property over copies known at recording (1-3) and copies left (0-4): relearning
  // restores a discarded copy and never adds one beyond what was recorded.
  for (let recorded = 1; recorded <= 3; recorded++) {
    for (let left = 0; left <= 4; left++) {
      for (const name of ["Luck Smiles", "Once a Snake"]) {
        const a = actor({ level: 2, macca: 99999, skills: Array(recorded).fill(name) });
        await need("recordSkill")({ actor: a, itemId: a.items.filter(() => true)[0].id, approved: true });
        a.items.clear();
        for (let i = 0; i < left; i++) a.items.set(`k${i}`, { id: `k${i}`, name, type: "skill" });
        const allowed = left < recorded;
        assert.equal(await need("relearnSkill")({ actor: a, approved: true }), allowed, `${name} recorded ${recorded}, left ${left}`);
        assert.equal(a.items.size, allowed ? left + 1 : left);
      }
    }
  }
});
await test("p.120 nobody learns another character's record", async () => {
  const owner = actor({ skills: ["Agi"] }), other = actor({ macca: 99999 });
  await need("recordSkill")({ actor: owner, itemId: owner.items.filter(() => true)[0].id, approved: true });
  assert.equal(await need("relearnSkill")({ actor: other, approved: true }), false);
  assert.equal(other.items.size, 0); assert.equal(other.system.macca, 99999);
});
await test("relearn refunds the macca when the skill cannot be created", async () => {
  const a = actor({ level: 3, macca: 1000, skills: ["Agi"] });
  await need("recordSkill")({ actor: a, itemId: a.items.filter(() => true)[0].id, approved: true });
  a.items.clear(); a.failCreate = true;
  assert.equal(await need("relearnSkill")({ actor: a, approved: true }), false);
  assert.equal(a.system.macca, 800);
});

// Two GM clients each have their own purse queue, so only the active GM sells services.
await test("a second GM is refused every service before anything is spent", async () => {
  const payer = actor({ macca: 1000, cursed: true });
  game.users = { activeGM: { isSelf: false } };
  try {
    assert.equal(await need("purchaseFountain")({ payer, approved: true, orders: [{ actor: payer, request: { hp: 1 } }] }), false);
    assert.equal(await need("openFountain")(payer), false);
    assert.equal(await need("openSkillRecording")(payer), false);
    assert.equal(await need("openGemExchange")(payer), false);
  } finally { delete game.users; }
  assert.equal(payer.system.macca, 1000);
});

console.log(`shop-services: ${passed} passed, ${failed} failed`);
if (failed) process.exit(1);

// Table rulings: the world settings for places where the rulebook leaves a choice open.
// `node test/rulings.test.mjs` (exit 0 pass, 1 fail).
//
// Every ruling must have a default among its choices, a page, a name, a hint and a
// label for each choice, and an entry in RULINGS.md. ruling() falls back to the
// default when the setting is missing or holds an unknown value.

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { SMT } from "../module/config.mjs";

globalThis.CONFIG = { SMT };
let stored = {};
globalThis.game = { settings: { get: (_ns, key) => { if (!(key in stored)) throw new Error(`unregistered ${key}`); return stored[key]; } } };

const { ruling, rulingEntries, registerRulings, RULING_PREFIX } = await import("../module/helpers/rulings.mjs");
const { flyPoolStats } = await import("../module/helpers/ailments.mjs");
const lang = JSON.parse(readFileSync(new URL("../lang/en.json", import.meta.url), "utf8"));
const doc = readFileSync(new URL("../RULINGS.md", import.meta.url), "utf8");

let passed = 0, failed = 0;
async function check(name, fn) {
  try { await fn(); passed++; } catch (e) { failed++; console.error(`FAIL ${name}: ${e.message}`); }
}

const ids = Object.keys(SMT.rulings);

await check("every ruling is complete: default among choices, page, lang keys", () => {
  assert.ok(ids.length > 0);
  for (const id of ids) {
    const def = SMT.rulings[id];
    assert.ok(Object.hasOwn(def.choices, def.default), `${id} default`);
    assert.match(String(def.page), /^\d/, `${id} page`);
    for (const key of [`SMT.Rulings.${id}.Name`, `SMT.Rulings.${id}.Hint`, ...Object.values(def.choices)])
      assert.ok(lang[key], `${id} lang ${key}`);
  }
});

await check("every ruling is explained in RULINGS.md under its setting id", () => {
  for (const id of ids) assert.ok(doc.includes(`\`${id}\``), `${id} missing from RULINGS.md`);
});

await check("ruling() falls back to the default when unset or unknown", () => {
  stored = {};
  for (const id of ids) assert.equal(ruling(id), SMT.rulings[id].default);
  for (const id of ids) stored[RULING_PREFIX + id] = "no-such-choice";
  for (const id of ids) assert.equal(ruling(id), SMT.rulings[id].default);
  assert.throws(() => ruling("noSuchRuling"), /Unknown table ruling/);
});

await check("ruling() returns a stored choice", () => {
  for (const id of ids) {
    const other = Object.keys(SMT.rulings[id].choices).find(k => k !== SMT.rulings[id].default);
    stored = { [RULING_PREFIX + id]: other };
    assert.equal(ruling(id), other);
  }
  stored = {};
});

await check("registration makes one hidden world setting per ruling", () => {
  const made = {};
  registerRulings({ register: (ns, key, data) => { made[key] = { ns, ...data }; } });
  assert.deepEqual(Object.keys(made).sort(), ids.map(id => RULING_PREFIX + id).sort());
  for (const [key, data] of Object.entries(made)) {
    assert.equal(data.ns, "smt-rpg"); assert.equal(data.scope, "world"); assert.equal(data.config, false);
    assert.equal(data.default, SMT.rulings[key.slice(RULING_PREFIX.length)].default);
  }
});

await check("menu entries mark the default and flag a changed ruling", () => {
  const id = ids[0], other = Object.keys(SMT.rulings[id].choices).find(k => k !== SMT.rulings[id].default);
  stored = { [RULING_PREFIX + id]: other };
  const entry = rulingEntries().find(e => e.id === id);
  assert.equal(entry.changed, true);
  assert.equal(entry.options.find(o => o.selected).value, other);
  assert.equal(entry.options.find(o => o.isDefault).value, SMT.rulings[id].default);
  stored = {};
});

// p.66 Fly: "All stats other than Agility are treated as though they are 1."
await check("flyPools: the default keeps HP/MP maxima on the normal Vitality and Magic", () => {
  const normal = { vitality: 12, magic: 9 }, flattened = { vitality: 1, magic: 1 };
  assert.deepEqual(flyPoolStats(normal, flattened, "keep"), normal);
  assert.deepEqual(flyPoolStats(normal, flattened), normal);
  assert.deepEqual(flyPoolStats(normal, flattened, "recompute"), flattened);
});

// p.97: a skill that does not say "Deals damage" or "Drains" "does not deal damage at
// all", and p.65's Null/Drain/Repel speak of damage and ailments. fractionalAffinity:
// "apply" (default) lets the HP reduction land, "block" stops it, "ask" puts it to the GM.
await check("fractionalAffinity: apply by default, block, or ask the GM", async () => {
  const { adjudicateFractionalAffinity } = await import("../module/helpers/fractional-affinity.mjs");
  let asked = 0, posted = 0;
  globalThis.foundry = { utils: { escapeHTML: s => s }, applications: { api: { DialogV2: { wait: async () => { asked++; return "apply"; } } } } };
  globalThis.ChatMessage = { create: async () => { posted++; }, getSpeaker: () => ({}) };
  game.user = { isGM: true };
  game.i18n = { localize: k => k, format: k => k };
  const target = { name: "Pixie" };
  assert.equal(await adjudicateFractionalAffinity(target, { affinity: "null", skillName: "Godly Light" }), true);
  assert.equal(asked, 0, "default does not ask");
  stored = { [RULING_PREFIX + "fractionalAffinity"]: "block" };
  assert.equal(await adjudicateFractionalAffinity(target, { affinity: "null", skillName: "Godly Light" }), false);
  assert.equal(asked, 0, "block does not ask");
  stored = { [RULING_PREFIX + "fractionalAffinity"]: "ask" };
  assert.equal(await adjudicateFractionalAffinity(target, { affinity: "null", skillName: "Godly Light" }), true);
  assert.equal(asked, 1, "ask puts it to the GM");
  assert.ok(posted >= 3, "every outcome is recorded in chat");
  stored = {};
});

// p.64 Concentrate and Aid, p.105 Focus: each ends when the named or next action is
// taken (or on an ailment); none names the end of combat. setupAtCombatEnd: "keep"
// (default) leaves them standing, "clear" retires them with the fight.
await check("setupAtCombatEnd: combat end clears Focus and Concentrate/Aid only under clear", () => {
  const main = readFileSync(new URL("../smt-rpg.mjs", import.meta.url), "utf8");
  const hook = main.slice(main.indexOf('Hooks.on("deleteCombat"'), main.indexOf('Hooks.on("renderCombatTracker"'));
  assert.match(hook, /if \(clearSetup\) await actor\.clearFocus\(\)/);
  assert.match(hook, /if \(clearSetup\) await dropConcentrateOnAilment\(actor\)/);
  assert.match(hook, /const clearSetup = ruling\("setupAtCombatEnd"\) === "clear"/);
  assert.equal(SMT.rulings.setupAtCombatEnd.default, "keep");
});

// p.101 Dekunda removes "-nda" debuff spells. dekundaScope: named (default) | debuffs | provoke.
await check("dekundaScope: what Dekunda and Dekaja remove under each choice", async () => {
  globalThis.game ??= {};
  const { dispelRemoves } = await import("../module/helpers/effects.mjs");
  const row = (effect, group) => ({ effect, group });
  const want = {
    named: { tarunda: true, sukunda: true, rakunda: true, fogBreath: false, warCry: false, debilitate: false, provoke: false },
    debuffs: { tarunda: true, sukunda: true, rakunda: true, fogBreath: true, warCry: true, debilitate: true, provoke: false },
    provoke: { tarunda: true, sukunda: true, rakunda: true, fogBreath: true, warCry: true, debilitate: true, provoke: true }
  };
  for (const [mode, map] of Object.entries(want)) for (const [effect, removed] of Object.entries(map)) {
    const group = effect === "provoke" ? "provoke" : SMT.buffs[effect].group;
    assert.equal(dispelRemoves(row(effect, group), "nda", mode), removed, `${mode} ${effect}`);
    assert.equal(dispelRemoves(row(effect, group), "kaja", mode), false, `Dekaja never takes ${effect}`);
  }
  for (const effect of ["tarukaja", "makakaja", "rakukaja", "sukukaja"]) {
    assert.equal(dispelRemoves(row(effect, "kaja"), "kaja", "named"), true);
    assert.equal(dispelRemoves(row(effect, "kaja"), "nda", "provoke"), false);
  }
  assert.equal(SMT.rulings.dekundaScope.default, "named");
});

// p.110 Endure "when hit with an attack from an enemy". endureReflect: no (default) | yes.
await check("endureReflect: reflected damage is not endured by default", async () => {
  const { endureApplies } = await import("../module/helpers/passives.mjs");
  assert.equal(endureApplies(true, { reflected: true, reflectMode: "no" }), false);
  assert.equal(endureApplies(true, { reflected: true, reflectMode: "yes" }), true);
  assert.equal(endureApplies(true, { reflected: false, reflectMode: "no" }), true, "a direct hit is still endured");
  assert.equal(endureApplies(true, { reflected: true }), false, "default is no");
  const src = readFileSync(new URL("../module/documents/actor.mjs", import.meta.url), "utf8");
  assert.ok(src.includes("alreadyUsed: !!attacker.system.endureUsed, reflected: true }"), "the Repel path marks the damage reflected");
});

// A ruling read while an actor's derived data is prepared (flyPools) takes effect at
// once: changing it re-prepares world actors and unlinked token actors.
await check("changing a ruling read in derived data re-prepares actors", async () => {
  const made = {};
  registerRulings({ register: (ns, key, data) => { made[key] = data; } });
  const seen = [];
  const doc = name => ({ name, reset() { seen.push("reset " + name); }, render() { seen.push("render " + name); } });
  const world = doc("world"), token = doc("token"), linked = doc("linked");
  const prior = globalThis.game;
  globalThis.game = { ...prior, actors: [world, linked],
    scenes: [{ tokens: [{ actorLink: false, actor: token }, { actorLink: true, actor: linked }] }] };
  try { await made[RULING_PREFIX + "flyPools"].onChange?.("recompute"); } finally { globalThis.game = prior; }
  assert.deepEqual(seen.filter(s => s.startsWith("reset")).sort(), ["reset linked", "reset token", "reset world"]);
  assert.ok(seen.includes("render world"));
  assert.equal(made[RULING_PREFIX + "darkAmbush"].onChange, undefined, "a ruling read only during play needs no refresh");
});

// Favorite Subject feeds the derived Dodge bonus, so changing it refreshes actors.
assert.equal(SMT.rulings.favoriteSubjectDemons.derived, true, "favoriteSubjectDemons refreshes derived data");
console.log(`rulings: ${passed} passed, ${failed} failed`);
if (failed) process.exitCode = 1;

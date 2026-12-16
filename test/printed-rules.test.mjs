// Printed rules across ailments, buffs, combat, fusion, the party and the importer,
// checked through the documents and helpers that apply them. Each case names the page
// or the runtime behaviour it checks.
// `node test/printed-rules.test.mjs` (exit 0 pass, 1 fail).

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { SMT } from "../module/config.mjs";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const source = path => readFileSync(join(ROOT, path), "utf8");

// ------------------------------------------------------------------ harness
Math.clamp ??= (n, a, b) => Math.min(b, Math.max(a, n));
const settings = new Map();
const rolls = [];
const rolledFormulas = [];
function getProperty(obj, path) { return path.split(".").reduce((o, k) => o?.[k], obj); }
function setProperty(obj, path, value) {
  const keys = path.split("."); let o = obj;
  for (const k of keys.slice(0, -1)) o = o[k] ??= {};
  o[keys.at(-1)] = value;
}
const users = Object.assign([], { activeGM: null, get(id) { return this.find(u => u.id === id); } });
globalThis.CONFIG = { SMT, sounds: {} };
globalThis.CONST = { ACTIVE_EFFECT_MODES: { ADD: 2 }, GRID_TYPES: { SQUARE: 1 } };
globalThis.Actor = class { async _preUpdate() { return undefined; } };
globalThis.Item = class {};
globalThis.Combat = class {};
globalThis.Hooks = { on() {}, once() {}, callAll() {} };
globalThis.canvas = { tokens: { placeables: [] }, scene: null };
globalThis.game = {
  combat: null, messages: [], actors: new Map(), packs: new Map(),
  user: { id: "gm", isGM: true, targets: new Set() }, users,
  i18n: { localize: s => s, format: s => s },
  settings: { get: (_s, k) => settings.get(k), set: async (_s, k, v) => { settings.set(k, structuredClone(v)); return v; } },
  socket: { emitted: [], emit(_n, packet) { this.emitted.push(packet); }, on() {} }
};
game.actors.filter = fn => [...game.actors.values()].filter(fn);
globalThis.ui = { notifications: { warn() {}, info() {}, error() {} } };
globalThis.foundry = {
  utils: { deepClone: structuredClone, isEmpty: o => !Object.keys(o ?? {}).length, escapeHTML: s => String(s),
    randomID: () => `id${Math.random().toString(36).slice(2, 8)}`, getProperty, setProperty },
  applications: { handlebars: { renderTemplate: async () => "" } },
  data: { fields: new Proxy({}, { get: () => class {} }) },
  abstract: { TypeDataModel: class { async _preUpdate() { return undefined; } } }
};
globalThis.ChatMessage = { getSpeaker: () => ({}), create: async data => ({ ...data, id: "msg", setFlag: async () => {} }) };
globalThis.fromUuidSync = () => null;
globalThis.Roll = class {
  constructor(formula) { this.formula = formula; }
  async evaluate() {
    rolledFormulas.push(this.formula);
    this.total = rolls.length ? rolls.shift() : 5;
    this.dice = [{ results: [{ result: this.total }] }];
    return this;
  }
  async toMessage() { return {}; }
};

function effect(flags, extra = {}) {
  return { id: extra.id ?? `e${Math.random()}`, disabled: false, ...extra,
    flags: { "smt-rpg": flags },
    getFlag(_s, k) { return this.flags["smt-rpg"]?.[k]; },
    async delete() { this.deleted = true; } };
}
function actor(id = "hero", extra = {}) {
  const a = Object.assign(new SMTActor(), {
    id, uuid: `Actor.${id}`, name: id, type: "fiend", items: [], effects: [], flags: {},
    getActiveTokens: () => [], getFlag(_s, k) { return this.flags[k]; },
    testUserPermission: () => true, canUserModify: () => true,
    system: { level: 10, hp: { value: 100, max: 100 }, mp: { value: 50, max: 50 }, fatePoints: { value: 0, max: 5 },
      ailment: "none", deathAilment: false, curseAilment: false, actionLedger: {}, useLedger: {},
      affinities: { phys: "normal", mind: "normal", nerve: "normal", dark: "normal", fire: "normal" },
      ailmentAffinities: { mind: "normal", nerve: "normal", ruin: "normal", dark: "normal" },
      categoryAffinities: {}, physicalResistance: 0, magicalResistance: 0, macca: 0 },
    ...extra
  });
  a.update = async changes => { for (const [path, value] of Object.entries(changes)) setProperty(a, path, value); };
  a.createEmbeddedDocuments = async (_type, docs) => docs.map(d => {
    const e = effect(d.flags?.["smt-rpg"] ?? {}, { ...d, id: `e${a.effects.length}` });
    a.effects.push(e); return e;
  });
  a.deleteEmbeddedDocuments = async (_type, ids) => { a.effects = a.effects.filter(e => !ids.includes(e.id)); };
  game.actors.set(a.id, a);
  return a;
}

const { default: SMTActor } = await import("../module/documents/actor.mjs");
const { default: SMTItem } = await import("../module/documents/item.mjs");
const { buildSkillSystem } = await import("../module/helpers/skill-compendium.mjs");
const combat = await import("../module/helpers/combat.mjs");
const damage = await import("../module/helpers/damage.mjs");
const effects = await import("../module/helpers/effects.mjs");
const recovery = await import("../module/helpers/recovery.mjs");
const encounter = await import("../module/helpers/encounter.mjs");
const fusion = await import("../module/helpers/fusion.mjs");
const socket = await import("../module/helpers/socket.mjs");
const gear = await import("../module/helpers/gear.mjs");
const creation = await import("../module/helpers/character-creation.mjs");

let passed = 0, failed = 0;
async function check(name, fn) {
  const saved = { user: game.user, combat: game.combat };
  rolls.length = 0; rolledFormulas.length = 0;
  try { await fn(); passed++; }
  catch (error) { failed++; console.error(`FAIL ${name}\n    ${error.message.split("\n")[0]}`); }
  finally { game.user = saved.user; game.combat = saved.combat; }
}
const row = (effectText, extra = {}) => ({ kind: "active", element: "Fire", potency: 10,
  cost: { value: 3, resource: "mp" }, effect: effectText, ...extra });
const skill = (name, system) => Object.assign(new SMTItem(), { name, type: "skill", system });

// ------------------------------------------------- p.66 Mute seals every spell
await check("p.66 Mute seals Spell-list healing, buffs and debuffs, not physical or firearm skills", () => {
  const dia = buildSkillSystem({ name: "Dia", listed: row("1 target recovers HP equal to total Power.", { element: "Healing" }) });
  const taru = buildSkillSystem({ name: "Tarukaja", listed: row("All allies improve their physical power by 1d10.", { element: "Support" }) });
  const tarunda = buildSkillSystem({ name: "Tarunda", listed: row("All enemies reduce both their physical and magical power by 1d10.", { element: "Support" }) });
  const agi = buildSkillSystem({ name: "Agi", listed: row("Deal Fire damage to 1 target.") });
  const lunge = buildSkillSystem({ name: "Lunge", listed: row("Deal Phys damage.", { element: "Phys", cost: { value: 7, resource: "hp" } }) });
  const tap = buildSkillSystem({ name: "Double Tap", listed: row("In place of a normal action, shoot twice.", { element: "Phys" }) });
  assert.equal(skill("Dia", dia).isMagicSkill, true, "Dia");
  assert.equal(skill("Tarukaja", taru).isMagicSkill, true, "Tarukaja");
  assert.equal(skill("Tarunda", tarunda).isMagicSkill, true, "Tarunda");
  assert.equal(skill("Agi", agi).isMagicSkill, true, "Agi");
  assert.equal(skill("Lunge", lunge).isMagicSkill, false, "Lunge");
  assert.equal(skill("Double Tap", tap).isMagicSkill, false, "Double Tap");
});
await check("p.66 the NPC turn planner applies the same Mute test", () => {
  assert.match(source("module/helpers/npc-actions.mjs"), /isMuteSealed\(/);
});

// ------------------------------------- p.65 elemental Strong/Weak scale ailment rates
await check("p.65 Strong Nerve halves a Nerve ailment's effect rate", async () => {
  const target = actor("nervy"); target.system.affinities.nerve = "strong";
  rolls.push(15);
  await combat.resolveAilment({ target, attacker: actor("caster"), ailmentType: "restrain", baseRate: 20,
    element: "nerve", isCritical: false, dodgeFumble: false });
  assert.equal(target.system.ailment, "none", "15 misses the halved 10% rate");
});
await check("p.65 Weak Mind doubles a Mind ailment's effect rate", async () => {
  const target = actor("mindy"); target.system.affinities.mind = "weak";
  rolls.push(30);
  await combat.resolveAilment({ target, attacker: actor("caster"), ailmentType: "charm", baseRate: 20,
    element: "mind", isCritical: false, dodgeFumble: false });
  assert.equal(target.system.ailment, "charm", "30 lands under the doubled 40% rate");
});

// ---------------------------------------------- p.58-59 added power dice explode
await check("p.58-59 an added power die explodes like the first", async () => {
  const a = actor("striker");
  await a.rollPower(10, 0, "Power", false, "1d10");
  assert.equal(rolledFormulas[0], "1d10x10 + 1d10x10");
});

// ------------------------------------------------------- p.66 / p.104 Fly is never cured
await check("p.104 Prayer's every-ailment cure leaves Fly", () => {
  assert.ok(!recovery.curedAilments("all").includes("fly"));
  assert.ok(recovery.curedAilments("all").includes("stone"));
});

// ------------------------------------------------ p.104 Eternal Rest is a certain kill
await check("p.104 a conditional kill printed as certain keeps its 100% rate", () => {
  const riders = combat._sanitizeRiders({ killCondition: { ailment: "sleep", rate: 100 } });
  assert.equal(riders.killCondition.rate, 100);
});

// --------------------------------------------- p.103 Life Drain's MP equals HP drained
await check("p.103 Life Drain takes MP equal to the HP actually drained", () => {
  assert.deepEqual(damage.drainAmounts({ hpDealt: 5, mpBefore: 100, finalDamage: 50, drainsHP: true, drainsMP: true }),
    { hpDrained: 5, mpDrained: 5 });
  assert.deepEqual(damage.drainAmounts({ hpDealt: 0, mpBefore: 100, finalDamage: 30, drainsHP: false, drainsMP: true }),
    { hpDrained: 0, mpDrained: 30 }, "Mana Drain alone still takes the damage");
});

// ------------------------------- p.66 Poison halves what a Drain or Repel turns around
await check("p.66 an outgoing multiplier applies to drained and repelled damage", () => {
  const base = { rawPower: 50, resistance: 10, attackerResistance: 10, isCritical: false, finalMultiplier: 0.5 };
  assert.equal(damage.calculateDamage({ ...base, affinity: "normal" }).finalDamage, 20);
  assert.equal(damage.calculateDamage({ ...base, affinity: "drain" }).drainedAmount, 20);
  assert.equal(damage.calculateDamage({ ...base, affinity: "repel" }).reflectedDamage, 20);
});

// --------------------------------------- p.100-101 equipment sits under the debuff floor
await check("p.100-101 human equipment folds in before buffs and their zero floor", () => {
  const base = source("module/data/base-actor.mjs");
  const prep = base.slice(base.indexOf("prepareDerivedData()"));
  const gearAt = prep.indexOf("this._applyEquipmentModifiers()");
  assert.ok(gearAt > 0 && gearAt < prep.indexOf("this._applyBuffModifiers();"), "equipment before buffs");
  const human = source("module/data/human-data.mjs");
  const humanPrep = human.slice(human.indexOf("prepareDerivedData()"), human.indexOf("_applyEquipmentModifiers()"));
  assert.doesNotMatch(humanPrep, /_applyEquippedGear\(\)/, "no second, post-floor equipment pass");
});

// ------------------------------------------------ p.96 the four-stack cap is per axis
const buffEffect = (key, stacks) => effect({ buff: { effect: key, group: SMT.buffs[key].group, stacks } },
  { changes: [{ value: String(-stacks * 3) }] });
await check("p.96 two Tarunda and two Sukunda leave room for Debilitate", async () => {
  const a = actor("foe"); a.effects.push(buffEffect("tarunda", 2), buffEffect("sukunda", 2));
  const res = await effects.applyBuff(a, "debilitate");
  assert.equal(res.capped, false);
});
await check("p.96 a full axis still caps an overlapping debuff (debuffAxisCap refuse)", async () => {
  const a = actor("foe"); a.effects.push(buffEffect("tarunda", 4));
  assert.equal((await effects.applyBuff(a, "debilitate", { axisCap: "refuse" })).capped, true);
});

// ------------------------------------------------------- p.96 Provoke stacks four times
await check("p.96 Provoke stops at four applications", async () => {
  const a = actor("boss");
  for (let i = 0; i < 6; i++) await effects.applyProvoke(a);
  assert.equal(a.effects.filter(e => e.getFlag("smt-rpg", "buff")?.effect === "provoke").length, SMT.buffMaxStacks);
});

// ------------------------------------- p.66-67 ailments that end with combat, p.71 Defenseless
await check("p.66-67 combat end clears the ailments that end with combat and keeps the rest", async () => {
  for (const ailment of ["stone", "fly", "charm", "restrain", "freeze", "sleep", "panic", "shock"]) {
    const a = actor(`a-${ailment}`); a.system.ailment = ailment; a.system.ailmentSaveFailed = true;
    await effects.clearCombatEndAilments(a);
    assert.equal(a.system.ailment, "none", ailment);
  }
  for (const ailment of ["stun", "poison", "mute"]) {
    const a = actor(`b-${ailment}`); a.system.ailment = ailment;
    await effects.clearCombatEndAilments(a);
    assert.equal(a.system.ailment, ailment, ailment);
  }
});
await check("p.71 combat end clears Defenseless and combat-ending ailments", () => {
  const hook = source("smt-rpg.mjs");
  const body = hook.slice(hook.indexOf('Hooks.on("deleteCombat"'), hook.indexOf("renderCombatTracker"));
  assert.match(body, /clearDefenseless\(actor\)/);
  assert.match(body, /clearCombatEndAilments\(actor\)/);
});

// ------------------------------------------------- p.66 Poison per Kagutsuchi phase
await check("p.66 each Kagutsuchi phase outside combat costs a poisoned party member HP", async () => {
  const { advanceKagutsuchi } = await import("../module/helpers/kagutsuchi.mjs");
  const pc = actor("poisoned"); pc.system.ailment = "poison";
  const fine = actor("fine");
  settings.set("partyState", { memberIds: ["poisoned", "fine"] });
  settings.set("kagutsuchiPhase", 3); settings.set("dungeonMode", false);
  game.combat = null; rolls.push(4, 6);
  await advanceKagutsuchi(2, { reason: "scene" });
  assert.equal(pc.system.hp.value, 90, "two phases, 4 + 6");
  assert.equal(fine.system.hp.value, 100);
  settings.delete("partyState");
});

// ----------------------------------------------------- p.64 Aid reaches another's PC
await check("p.64 Aid on an unowned ally relays to the GM", async () => {
  assert.deepEqual(socket.RELAY_ACTIONS.aid, { actorTokenUuid: "string", targetTokenUuid: "string", action: "string" });
  const aider = actor("aider"), ally = actor("ally");
  ally.canUserModify = () => false;
  let spent = 0; aider.spendAction = async () => { spent++; return true; };
  const gmUser = { id: "gm", isGM: true, isSelf: false };
  users.length = 0; users.push(gmUser); users.activeGM = gmUser;
  game.user = { id: "player", isGM: false, targets: new Set() };
  game.socket.emitted = [];
  await effects.applyAid(aider, ally, "SMT.BasicAttack");
  assert.equal(spent, 0, "the GM spends the action");
  assert.deepEqual(game.socket.emitted.map(p => p.action), ["aid"]);
  assert.equal(game.socket.emitted[0].data.action, "basic");
  users.activeGM = null; users.length = 0;
});

// ---------------------------------------- exactly one client runs actor-update automation
await check("exactly one connected GM is the responsible client", () => {
  const gm1 = { id: "a", isGM: true, active: true, isSelf: false }, gm2 = { id: "b", isGM: true, active: true, isSelf: true };
  users.length = 0; users.push(gm1, gm2); users.activeGM = gm1;
  game.user = gm2;
  assert.equal(socket.isResponsibleClient({ testUserPermission: () => true }), false);
  game.user = gm1; gm1.isSelf = true; gm2.isSelf = false;
  assert.equal(socket.isResponsibleClient({ testUserPermission: () => true }), true);
  users.activeGM = null; users.length = 0;
  assert.match(source("smt-rpg.mjs"), /isResponsibleClient\(actor\)/);
});

// ------------------------------------------- p.123 boss toggle scales current HP/MP
await check("p.123 toggling the boss trait scales current HP and MP", async () => {
  const { default: NPCData } = await import("../module/data/npc-data.mjs");
  const data = Object.assign(Object.create(NPCData.prototype), { isBoss: false, hp: { value: 40, max: 100 }, mp: { value: 10, max: 30 } });
  const changes = { system: { isBoss: true } };
  await data._preUpdate(changes, {}, null);
  assert.equal(changes.system.hp?.value, 80); assert.equal(changes.system.mp?.value, 20);
});
await check("p.123 the HP clamp measures against the boss maximum being switched on", async () => {
  const npc = actor("npc", { type: "npc" }); npc.system.isBoss = false; npc.system.hp = { value: 60, max: 100 };
  const changes = { system: { isBoss: true, hp: { value: 120 } } };
  await npc._preUpdate(changes, {}, null);
  assert.equal(changes.system.hp.value, 120);
});

// ------------------------------------------- p.63 a player's tie-break writes only its own
await check("p.63 a player's tie-break writes no combatant it cannot update", async () => {
  const { default: SMTCombat } = await import("../module/documents/combat.mjs");
  const c = Object.create(SMTCombat.prototype);
  const row = (id, initiative, isOwner) => ({ id, initiative, isOwner, actor: actor(`c-${id}`), flags: {}, getFlag() { return undefined; } });
  const list = [row("mine", 10, true), row("theirs", 10, false), row("other", 5, true)];
  Object.defineProperty(c, "combatants", { value: Object.assign(list, { get: id => list.find(x => x.id === id) }) });
  const writes = []; c.updateEmbeddedDocuments = async (_t, updates) => { writes.push(...updates); };
  game.user = { id: "player", isGM: false };
  rolls.push(3, 7, 4, 4);
  await c.resolveInitiativeTies(["mine"]);
  assert.ok(writes.every(w => list.find(x => x.id === w._id).isOwner), JSON.stringify(writes));
});

// ----------------------------------------------- p.70 a Cursed 86-95 is an auto-fail
await check("p.57/p.70 a Cursed roll in the widened band scores as an auto-fail", () => {
  assert.equal(encounter.outcomeFromCheck({ isSuccess: false, result: 90, cssClass: "auto-fail" }), "autoFail");
});

// --------------------------------------- p.63 unlinked tokens of one actor take turns apart
await check("p.63 an unlinked token cannot act on its sibling's turn", () => {
  const a = actor("goblin"); a.uuid = "Scene.s.Token.t1.Actor.goblin";
  const b = actor("goblin"); b.uuid = "Scene.s.Token.t2.Actor.goblin";
  game.combat = { id: "c", started: true, round: 1, turn: 0, combatant: { actor: b } };
  assert.equal(a.canAct(), false);
  assert.equal(b.canAct(), true);
});

// ---------------------------------------------- p.118 social gear negotiation bonuses
const gearItem = (name, species, bonus) => ({ name, type: "gear", system: { equipped: true, gearType: "armor", slot: name,
  negotiationSpecies: species, negotiationBonus: bonus, minStrength: 0, minLevel: 0, minInfluence: 0 } });
await check("p.118 Frost Hood and Manikin Clothes add their bonus against their species", () => {
  const talker = { type: "human", items: [gearItem("Frost Hood", "Jack Frost", 10), gearItem("Manikin Clothes", "Manikin", 10)],
    system: { strengthTotal: 10, level: 10, influence: 0 } };
  assert.equal(gear.negotiationGearBonus(talker, { name: "Jack Frost", system: {} }), 10);
  assert.equal(gear.negotiationGearBonus(talker, { name: "Manikin 2", system: {} }), 10);
  assert.equal(gear.negotiationGearBonus(talker, { name: "Pixie", system: {} }), 0);
  assert.match(source("module/helpers/negotiation.mjs"), /negotiationGearBonus\(/);
});

// ------------------------------------------------------------- p.101 Trafuri
await check("p.101 Trafuri leaves combat and is refused in a boss fight before any cost", async () => {
  const text = "Escapes from combat. Cannot be used during a boss fight.";
  const trafuri = buildSkillSystem({ name: "Trafuri", listed: row(text, { element: "Unique", cost: { value: 25, resource: "mp" } }) });
  const a = actor("runner"); let spent = 0; a.spendAction = async () => { spent++; return true; };
  const item = Object.assign(skill("Trafuri", trafuri), { parent: a });
  assert.equal(item.isEscapeSkill, true);
  const boss = actor("bigboss"); boss.system.isBoss = true;
  game.combat = { started: true, combatants: [{ actor: a }, { actor: boss }] };
  await item.use();
  assert.equal(spent, 0);
  assert.ok(socket.RELAY_ACTIONS.escapeSkill, "players relay the skill to the GM");
});

// --------------------------------------------- p.110 Powerful Spells covers healing spells
await check("p.110 Powerful Spells adds its die to a healing spell's power roll", async () => {
  const healer = actor("healer"); healer.system.baseMagicalPower = 12; healer.system.magicalPowerBonusDice = "1d10";
  const args = []; healer.rollPower = async (...a) => { args.push(a); return { total: 20 }; };
  const patient = actor("patient"); patient.system.hp.value = 10;
  const dia = Object.assign(skill("Dia", { skillType: "recovery", power: 10, targets: "1", effectDescription: "" }), { parent: healer });
  await dia._heal(healer, [{ actor: patient }]);
  assert.equal(args[0][4], "1d10");
});

// -------------------------------------------------------- p.96 boss-only inheritance
await check("p.96 a demon that is not a boss cannot inherit a boss-only skill", () => {
  assert.equal(fusion.specialInheritanceAllowed({ name: "Dragon Eye", system: { bossOnly: true } }, { name: "Pixie", system: {} }), false);
  assert.equal(fusion.specialInheritanceAllowed({ name: "Agi", system: {} }, { name: "Pixie", system: {} }), true);
});

// ---------------------------------------------- p.80 exception demons under their p.132 names
await check("p.80 Wu Kong, Ifrit and Genbu are exceptions under their compendium names", () => {
  for (const name of ["Qitian Dasheng", "Efreet", "Xuanwu", "Wu Kong"]) assert.equal(fusion.isExceptionDemon(name), true, name);
});

// ---------------------------------------------------- boss and ordinary Forneus both pickable
await check("the demon picker keeps the boss and ordinary stat blocks distinct", async () => {
  const compendium = await import("../module/helpers/compendium.mjs");
  const block = (boss, level) => ({ getFlag: () => ({ name: "Forneus", level, boss, stats: {}, skills: [] }) });
  game.packs.set("world.smt-demons", { getDocuments: async () => [block(false, 20), block(true, 40)] });
  await compendium.loadDemonStats({ refresh: true });
  const entries = compendium.demonPickerEntries();
  const keys = entries.map(e => e.key).sort();
  assert.deepEqual(keys, ["forneus", "forneus [boss]"]);
  assert.equal(compendium.demonStatsFor(entries.find(e => e.demon.boss).key).level, 40);
  game.packs.delete("world.smt-demons");
});

// ---------------------------------------------- p.86 a failed card write refunds the macca
await check("p.86 a reconstruction whose card cannot be saved refunds the payment", async () => {
  const party = await import("../module/helpers/party.mjs");
  settings.set("partyState", { memberIds: [], cards: [], purchased: {}, cycle: 0,
    records: { pixie: { species: "pixie", name: "Pixie", actorData: { system: { level: 2, clan: "fairy" } } } } });
  const payer = actor("payer"); payer.system.macca = 1000;
  const originalSet = game.settings.set; game.settings.set = async () => { throw new Error("write failed"); };
  try { await assert.rejects(party.reconstructCard("pixie", payer)); }
  finally { game.settings.set = originalSet; settings.delete("partyState"); }
  assert.equal(payer.system.macca, 1000);
});

// ------------------------------------------- two damage rows against one actor serialize
await check("two concurrent damage resolutions against one actor both land", async () => {
  const target = actor("tank");
  target.update = async changes => { await new Promise(r => setTimeout(r, 5)); for (const [p, v] of Object.entries(changes)) setProperty(target, p, v); };
  await Promise.all([
    target.applyDamage({ rawPower: 20, element: "phys", isPhysical: true, isCritical: false }),
    target.applyDamage({ rawPower: 30, element: "phys", isPhysical: true, isCritical: false })
  ]);
  assert.equal(target.system.hp.value, 50);
});

// -------------------------------------------------- disabled effects grant nothing
await check("a disabled barrier or setup effect grants nothing", async () => {
  const { default: BaseActorData } = await import("../module/data/base-actor.mjs");
  const barriers = Object.getOwnPropertyDescriptor(BaseActorData.prototype, "_activeBarriers").get;
  const off = effect({ barrier: { kind: "tetrakarn" } }, { disabled: true });
  assert.deepEqual(barriers.call({ parent: { effects: [off] } }), []);
  const a = actor("aided");
  a.effects.push(effect({ aid: { action: "Agi" } }, { disabled: true, changes: [{ value: "20" }] }));
  assert.equal(effects.peekSetupBonuses(a, "Agi"), 0);
  assert.equal(await effects.consumeAid(a, "Agi"), 0);
});

// ---------------------------------------- p.64 any ailment, Curse or Death, costs setup
await check("p.64 Curse and Death also cost a held setup bonus", () => {
  assert.equal(effects.setupLostOnUpdate({ system: { curseAilment: true } }), true);
  assert.equal(effects.setupLostOnUpdate({ system: { deathAilment: true } }), true);
  assert.equal(effects.setupLostOnUpdate({ system: { ailment: "sleep" } }), true);
  assert.equal(effects.setupLostOnUpdate({ system: { ailment: "none", curseAilment: false } }), false);
  assert.match(source("smt-rpg.mjs"), /setupLostOnUpdate\(changed\)/);
});

// ------------------------------------------------ p.65/p.67 items heal only the living
await check("p.67 a healing item does nothing for a dead target", async () => {
  const dead = actor("dead"); dead.system.hp.value = 0; dead.system.deathAilment = true;
  const medicine = Object.assign(new SMTItem(), { name: "Medicine", type: "consumable", system: {} });
  await medicine._applyHealing(dead, { healHP: 50 });
  assert.equal(dead.system.hp.value, 0);
  const item = source("module/documents/item.mjs");
  assert.ok(item.indexOf("if (willRevive) {") < item.indexOf("if (willHeal) {"), "revival lands before healing");
});

// -------------------------------------------- p.59 several allies can halve the same hit
await check("p.59 two allies may each spend Fate on one incoming hit", async () => {
  const { mitigateIncomingDamage } = await import("../module/helpers/damage-mitigation.mjs");
  const target = actor("target", { hasPlayerOwner: true }); target.system.fatePoints.value = 2;
  const ally = actor("ally2", { hasPlayerOwner: true }); ally.system.fatePoints.value = 2;
  const tokT = { id: "tT", actor: target, document: { disposition: 1 } }, tokA = { id: "tA", actor: ally, document: { disposition: 1 } };
  target.getActiveTokens = () => [tokT]; canvas.tokens.placeables = [tokT, tokA];
  settings.set("targetingMode", "scene");
  foundry.applications.api = { DialogV2: { wait: async ({ buttons }) =>
    buttons[0].callback(null, { form: { elements: { "count-0": { value: "1" }, "count-1": { value: "1" } } } }) } };
  try {
    const result = await mitigateIncomingDamage(target, 100);
    assert.equal(result.damage, 25);
    assert.equal(target.system.fatePoints.value + ally.system.fatePoints.value, 2);
  } finally { delete foundry.applications.api; canvas.tokens.placeables = []; }
});

// -------------------------------------------------- the importer releases pdf.js
await check("the importer destroys its pdf.js loading task on success and failure", async () => {
  const extract = await import("../module/importer/extract.mjs");
  let destroyed = 0;
  const pdfjs = { getDocument: () => ({ promise: Promise.resolve({ numPages: 1 }), destroy: async () => { destroyed++; } }) };
  assert.equal(await extract.withPdfDocument(pdfjs, new Uint8Array(), async doc => doc.numPages), 1);
  await assert.rejects(extract.withPdfDocument(pdfjs, new Uint8Array(), async () => { throw new Error("bad"); }));
  assert.equal(destroyed, 2);
  assert.match(source("module/importer/app.mjs"), /withPdfDocument\(/);
});

// ------------------------------------------------- save locks do not outlive their round
await check("p.69 save locks from earlier rounds are retired", async () => {
  const a = actor("sleeper"); a.system.ailment = "sleep"; a.system.saveTN = 0;
  for (const round of [1, 2, 3]) {
    game.combat = { id: "c", started: true, round, combatant: { actor: a } };
    rolls.push(99); await effects.attemptAilmentSave(a);
  }
  assert.equal(effects.saveLockKeys().length, 1);
});

// ------------------------------------------------- p.71 placement stays inside the map
await check("p.71 a token cannot be placed off the combat map", async () => {
  const grid = await import("../module/helpers/tactical-grid.mjs");
  settings.set("tacticalGrid", true);
  const scene = { id: "s", grid: { size: 100, type: 1 }, width: 1000, height: 1000, tokens: [] };
  const doc = { id: "t", parent: scene, actor: {}, x: 1500, y: 0 };
  try {
    assert.equal(grid.validateGridPlacement(doc), false);
    assert.equal(grid.validateGridPlacement({ ...doc, x: 100 }), true);
  } finally { settings.delete("tacticalGrid"); }
});

// ----------------------------------------------- p.66 sessions end in full recovery
await check("p.66 a new session restores HP and MP, but never raises the dead", async () => {
  const { startNewSession } = await import("../module/helpers/reason.mjs");
  const pc = actor("pcS"); pc.system.hp.value = 10; pc.system.mp.value = 3;
  const dead = actor("deadS"); dead.system.hp.value = 0; dead.system.deathAilment = true;
  settings.set("partyState", { memberIds: ["pcS", "deadS"] });
  try { await startNewSession(); }
  finally { settings.delete("partyState"); }
  assert.equal(pc.system.hp.value, 100); assert.equal(pc.system.mp.value, 50);
  assert.equal(dead.system.hp.value, 0);
});

// ----------------------------------------------------- p.113-114 gear can be traded
await check("p.113-114 gear counts as one tradeable item and a second copy is a second document", async () => {
  const negotiation = await import("../module/helpers/negotiation.mjs");
  assert.equal(negotiation.inventoryCount({ type: "gear", system: {} }), 1);
  assert.equal(negotiation.inventoryCount({ type: "consumable", system: { quantity: 0 } }), 0);
  // A human: a fiend cannot hold Gear (p.34), so Gear given to one is set down instead.
  const owner = actor("collector"); owner.type = "human";
  const hood = { name: "Frost Hood", type: "gear", system: { gearType: "armor" }, toObject() { return { name: this.name, type: "gear", system: { ...this.system } }; },
    async update() { throw new Error("gear has no quantity"); } };
  owner.items = [hood]; owner.items.find = Array.prototype.find;
  const created = []; owner.createEmbeddedDocuments = async (_t, docs) => { created.push(...docs); return docs; };
  await negotiation.grantTalkItem(owner, "Frost Hood");
  assert.equal(created.length, 1); assert.equal(created[0].type, "gear");
});

// ------------------------------------------- p.75 only an action calms an angry demon
await check("p.75 a save or a grid move is not the demon acting again", async () => {
  const rules = await import("../module/helpers/negotiation-rules.mjs");
  assert.equal(rules.ledgerChangeIsAction({ system: { actionLedger: { saveKey: "c:1:x" } } }), false);
  assert.equal(rules.ledgerChangeIsAction({ system: { actionLedger: { grid: { moved: 1 } } } }), false);
  assert.equal(rules.ledgerChangeIsAction({ system: { actionLedger: { key: "c:1:0", spent: 1, actedRound: "c:1" } } }), true);
  assert.match(source("module/helpers/negotiation.mjs"), /ledgerChangeIsAction\(changed\)/);
});

// ------------------------------------------------- p.110 Endure needs an enemy's attack
await check("p.110 Endure does not save a character from an ally's or its own attack", async () => {
  const hero = actor("enduring", { prototypeToken: { disposition: 1 } }); hero.system.hasEndurePassive = true; hero.system.hp.value = 10;
  const friend = actor("friend", { prototypeToken: { disposition: 1 } });
  await hero.applyDamage({ rawPower: 50, element: "phys", isPhysical: true, isCritical: false, attacker: friend });
  assert.equal(hero.system.hp.value, 0, "ally's hit");
  const hero2 = actor("enduring2", { prototypeToken: { disposition: 1 } }); hero2.system.hasEndurePassive = true; hero2.system.hp.value = 10;
  const foe = actor("foe2", { prototypeToken: { disposition: -1 } });
  await hero2.applyDamage({ rawPower: 50, element: "phys", isPhysical: true, isCritical: false, attacker: foe });
  assert.equal(hero2.system.hp.value, SMT.endure.survivesAt, "enemy's hit");
});

// ------------------------------------------------ p.34 dropping skills on a sheet
await check("p.34 a dropped duplicate skill is refused; re-sorting an owned skill on a full sheet is not", () => {
  const a = actor("learner");
  a.items = Array.from({ length: SMT.skillCap }, (_, i) => ({ id: `s${i}`, type: "skill", name: i ? `Skill ${i}` : "Powerful Strikes", parent: a }));
  assert.equal(creation.skillDropRefusal(a, a.items[3]), null, "same-actor sort");
  a.items.pop();
  assert.equal(creation.skillDropRefusal(a, { type: "skill", name: "Powerful Strikes", parent: null }), "SMT.Warnings.SkillKnown");
  assert.equal(creation.skillDropRefusal(a, { type: "skill", name: "Agi", parent: null }), null);
  a.items.push({ id: "x", type: "skill", name: "Zio", parent: a });
  assert.equal(creation.skillDropRefusal(a, { type: "skill", name: "Agi", parent: null }), "SMT.Warnings.SkillCap");
  assert.match(source("module/sheets/base-actor-sheet.mjs"), /skillDropRefusal\(/);
});

// ============================================================================
// Readings where the book leaves a choice. Each case names the page and states the
// reading taken.

// ------------------------------- p.59 / p.66-67 every part of a multi-action is an action
await check("p.59/p.66 each further part of a multi-action costs Poison and rolls Curse", async () => {
  game.combat = { started: true };
  const a = actor("multi"); a.system.ailment = "poison"; a.spendSkillUse = async () => true; a.canAct = () => true;
  const agi = Object.assign(skill("Agi", { cost: { resource: "mp", value: 3 } }), { parent: a });
  rolls.push(4);
  assert.equal(await agi._payCostAgain(a), true);
  assert.equal(a.system.mp.value, 47); assert.equal(a.system.hp.value, 96);
  const c = actor("cursedMulti"); c.system.curseAilment = true; c.spendSkillUse = async () => true; c.canAct = () => true;
  rolls.push(99);
  await Object.assign(skill("Agi", { cost: { resource: "mp", value: 3 } }), { parent: c })._payCostAgain(c);
  assert.ok(rolledFormulas.includes("1d100"), "Curse mishap rolled");
});

// ------------------------------- p.67 Panic rolls even when the character does nothing
await check("p.67 a panicked combatant whose turn passes without an action rolls Panic; a dodge is not an action", async () => {
  const ailments = await import("../module/helpers/ailments.mjs");
  assert.equal(ailments.idlePanicCheck("panic", {}, "c:1:0"), true, "nothing spent");
  assert.equal(ailments.idlePanicCheck("panic", { key: "c:1:0", spent: 1 }, "c:1:0"), false, "acted");
  assert.equal(ailments.idlePanicCheck("panic", { key: "c:0:3", spent: 1 }, "c:1:0"), true, "an older turn's spend");
  assert.equal(ailments.idlePanicCheck("sleep", {}, "c:1:0"), false);
  assert.match(source("smt-rpg.mjs"), /idlePanicCheck\(/);
});

// ------------------------------- p.115 a failed catch costs the dodge too
await check("p.115 a character unable to act after a failed catch cannot dodge this round", () => {
  const a = actor("fumbler");
  const fight = { id: "c", started: true, round: 2 };
  assert.equal(combat.dodgeDenied(a, fight), false);
  a.system.catchFailedRound = "c:2";
  assert.equal(combat.dodgeDenied(a, fight), true);
  assert.equal(combat.dodgeDenied(a, { ...fight, round: 3 }), false, "next round");
  assert.match(source("module/helpers/combat.mjs"), /const denied = dodgeDenied\(target/);
});

// ------------------------------- p.96 printed user restrictions on a player's drop
await check("p.96 a player cannot drop another demon's signature skill; the GM still can", () => {
  const a = actor("Pixie2"); a.name = "Pixie";
  const restricted = { type: "skill", name: "Hell Thrust", parent: null, system: { userRestriction: "Aciel Only" } };
  game.user = { id: "player", isGM: false };
  assert.equal(creation.skillDropRefusal(a, restricted), "SMT.Creation.RestrictedSkill");
  assert.equal(creation.skillDropRefusal(a, { ...restricted, system: { userRestriction: "Pixie Only" } }), null);
  game.user = { id: "gm", isGM: true };
  assert.equal(creation.skillDropRefusal(a, restricted), null);
});

// ------------------------------- ch5 Gather: the GM sets the count, printed count first
await check("ch5 Gather asks the GM how many, defaulting to the printed six for the first Specter", async () => {
  const boss = await import("../module/helpers/boss-skills.mjs");
  const specter = actor("specter"); specter.name = "Specter"; specter.flags.sourceStatblock = { name: "Specter" };
  const later = actor("specter2"); later.name = "Specter (2nd Time)";
  assert.equal(boss.printedSummonCount(specter, "gather"), 6);
  assert.equal(boss.printedSummonCount(later, "gather"), 1);
  let shown = null;
  foundry.applications.api = { DialogV2: { prompt: async ({ content }) => { shown = content; return 4; } } };
  try { assert.equal(await boss.chooseSummonCount(specter, "gather"), 4); }
  finally { delete foundry.applications.api; }
  assert.match(shown, /value="6"/);
  assert.equal(await boss.chooseSummonCount(specter, "gather"), 6, "no dialog available: the printed count");
  assert.match(source("module/helpers/boss-skills.mjs"), /plan\.copies = key === "replicate"[^\n]*chooseSummonCount\(/);
});

// ------------------------------- p.62 Release removes ailments, not Death
await check("p.62 Release clears ailments and Curse but leaves the dead to Restore", async () => {
  const { useHimorogi } = await import("../module/helpers/reason.mjs");
  const sick = actor("sickR"); sick.system.ailment = "poison"; sick.system.curseAilment = true;
  const dead = actor("deadR"); dead.system.hp.value = 0; dead.system.deathAilment = true;
  settings.set("partyState", { memberIds: ["sickR", "deadR"], session: 1, himorogi: [{ id: "h", magatsuhi: 100, usedSession: 0 }] });
  try { await useHimorogi("h", "release"); }
  finally { settings.delete("partyState"); }
  assert.equal(sick.system.ailment, "none"); assert.equal(sick.system.curseAilment, false);
  assert.equal(dead.system.deathAilment, true);
});

// ------------------------------- p.96 one area buff, one roll
await check("p.96 an area buff or Provoke rolls once and every target gets the same amount", async () => {
  const a = actor("buffA"), b = actor("buffB"), caster = actor("buffCaster");
  rolls.push(3, 8);
  await socket.runRelayed("buffCast", { casterTokenUuid: "buffCaster", targetTokenUuids: ["buffA", "buffB"], key: "tarukaja", itemId: "i" });
  const value = x => Number(x.effects.find(e => e.getFlag("smt-rpg", "buff")?.effect === "tarukaja")?.system?.changes?.[0]?.value);
  assert.equal(value(a), 3); assert.equal(value(b), 3);
  const p = actor("provA"), q = actor("provB");
  rolls.length = 0; rolls.push(5, 9);
  await socket.runRelayed("provoke", { casterTokenUuid: "buffCaster", targetTokenUuids: ["provA", "provB"], itemId: "i" });
  const amount = x => Number(x.effects.find(e => e.getFlag("smt-rpg", "buff")?.effect === "provoke")?.system?.changes?.[1]?.value);
  assert.equal(amount(p), 5); assert.equal(amount(q), 5);
  void caster;
});

console.log(`\nsmt-rpg printed-rules tests: ${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);

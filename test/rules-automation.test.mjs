// Rules automation: relays, affinities, buffs, Concentrate and Focus, Analyze, boss
// summons and rewards, skill replacement, HUD ailment icons, and damage that lands on
// one actor from several places at once. Each case names the page or the runtime
// behaviour it checks.
// `node test/rules-automation.test.mjs` (exit 0 pass, 1 fail).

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
globalThis.ChatMessage = { getSpeaker: () => ({}), create: async data => {
  const m = { ...data, id: "msg", flags: {}, getFlag: (_s, k) => m.flags[k], setFlag: async (_s, k, v) => { m.flags[k] = v; } };
  return m;
} };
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
const player = { id: "p1", isGM: false, targets: new Set() };
const warnings = [];
ui.notifications.warn = message => warnings.push(message);

// ------------------------------------------- relay: an unplaced player actor
await check("a player's consumable from an actor with no token relays by actor id", async () => {
  const owner = actor("unplaced");
  const tonic = Object.assign(new SMTItem(), { id: "tonic", name: "Medicine", type: "consumable", parent: owner,
    system: { consumableType: "healing", quantity: 2, hpRestore: 10, attackPower: 0, attackElement: "none" } });
  game.user = player; users.activeGM = { id: "gm" };
  game.socket.emitted.length = 0;
  try { await tonic.useConsumable(); } finally { users.activeGM = null; }
  const packet = game.socket.emitted.at(-1);
  assert.equal(packet?.action, "useConsumable");
  assert.equal(packet.data.actorTokenUuid, "unplaced");
});

// ---------------------------------- relay: a GM-only effect with no GM connected
for (const [name, system] of [
  ["Tarukaja", { buffEffect: "tarukaja" }],
  ["Tetraja", { barrier: "tetraja" }],
  ["Provoke", { buffEffect: "provoke" }],
  ["Trafuri", { effectDescription: "Escapes from combat." }]
]) {
  await check(`${name} with no GM connected is refused before any cost is paid`, async () => {
    const caster = actor(`c-${name}`);
    let spent = 0;
    caster.spendAction = async () => { spent++; return true; };
    caster.payCost = async () => { spent++; return true; };
    const item = Object.assign(new SMTItem(), { id: "s", name, type: "skill", parent: caster,
      system: { targets: "1", cost: 0, costType: "mp", grantsActions: 0, skillType: "magic", ...system } });
    const ally = actor(`ally-${name}`);
    const token = { id: "t", actor: ally, document: { uuid: `Actor.ally-${name}` } };
    game.user = player;
    warnings.length = 0;
    game.combat = { started: true, combatants: [] };
    await item.use({ targetTokens: [token] });
    assert.equal(spent, 0, "no action or cost spent");
    assert.ok(warnings.includes("SMT.Warnings.NoActiveGM"), "the player is told why");
  });
}

// ------------------------------- p.47 / p.65 human Light never downgrades a better rating
const { default: HumanData } = await import("../module/data/human-data.mjs");
const humanAffinities = (affinities, gear = []) => {
  const data = Object.assign(Object.create(HumanData.prototype), { affinities: { ...affinities },
    strengthTotal: 10, level: 10 });
  data.parent = { type: "human", items: gear, system: data };
  data._applyInnateAffinities();
  return data.affinities;
};
const charm = { type: "gear", name: "Charm", system: { equipped: true, gearType: "accessory", nullLightDark: true,
  resistBonus: { physical: 0, magical: 0 } } };
await check("p.47 a human's Light is at least Null and a Repel or Drain stays", () => {
  assert.equal(humanAffinities({ light: "normal", dark: "normal" }).light, "null");
  assert.equal(humanAffinities({ light: "weak", dark: "normal" }).light, "null");
  assert.equal(humanAffinities({ light: "repel", dark: "normal" }).light, "repel");
  assert.equal(humanAffinities({ light: "drain", dark: "normal" }).light, "drain");
});
await check("p.65 gear that nulls Light and Dark does not downgrade a Drain or Repel", () => {
  assert.deepEqual(humanAffinities({ light: "repel", dark: "drain" }, [charm]), { light: "repel", dark: "drain" });
  assert.deepEqual(humanAffinities({ light: "normal", dark: "weak" }, [charm]), { light: "null", dark: "null" });
});
await check("the innate ratings are in place before the pre-barrier snapshot", () => {
  const base = source("module/data/base-actor.mjs");
  const innate = base.indexOf("this._applyInnateAffinities();");
  assert.ok(innate > 0 && innate < base.indexOf("this.baseAffinities = { ...this.affinities };"));
  assert.doesNotMatch(source("module/data/human-data.mjs"), /affinities\.(light|dark) = "null"/);
});

// ------------------------------------- p.58 a repeat part may pay HP down to exactly 0
await check("p.58 a multi-action repeat whose HP cost leaves exactly 0 HP is still used", async () => {
  const lunger = actor("lunger"); lunger.system.hp.value = 7;
  lunger.canAct = () => true; lunger.spendSkillUse = async () => true;
  const lunge = Object.assign(new SMTItem(), { id: "lunge", name: "Lunge", type: "skill", parent: lunger,
    system: { cost: { value: 7, resource: "hp" }, useLimit: { period: "none" } } });
  assert.equal(await lunge._payCostAgain(lunger), true, "the part is used");
  assert.equal(lunger.system.hp.value, 0, "and the cost is paid");
  lunger.system.hp.value = 6;
  assert.equal(await lunge._payCostAgain(lunger), false, "a cost above current HP still ends it");
  assert.equal(lunger.system.hp.value, 6);
});

// ----------------------------------- p.105 Provoke counts against the debuff limits
const buffEffect = (key, stacks, extra = {}) => effect({ buff: { effect: key, group: SMT.buffs[key]?.group ?? key, stacks } },
  { changes: [{ value: String(-stacks * 3) }], async update(changes) { this.updated = true; for (const [p, v] of Object.entries(changes)) setProperty(this, p, v); }, ...extra });
await check("p.105 three Rakunda and one Provoke fill the Resist axis", async () => {
  const a = actor("prov1"); a.effects.push(buffEffect("rakunda", 3), buffEffect("provoke", 1));
  assert.equal((await effects.applyBuff(a, "rakunda"))?.capped, true, "no fourth Rakunda");
  assert.equal((await effects.applyBuff(a, "debilitate", { axisCap: "refuse" }))?.capped, true, "refuse: nor a Debilitate on Resist");
});
// debuffAxisCap "perAxis" (default): a Debilitate meets a full Resist axis and still
// lands on its other axes; Resist gets nothing.
await check("p.96 debuffAxisCap perAxis: Debilitate skips only the full axis", async () => {
  const a = actor("axis1"); a.effects.push(buffEffect("rakunda", 4));
  rolls.push(5);
  const result = await effects.applyBuff(a, "debilitate");
  assert.equal(result?.capped, false);
  assert.deepEqual(result.perAxis, { physicalPower: 1, magicalPower: 1, accuracy: 1, resist: 0 });
  const deb = a.effects.find(e => e.getFlag("smt-rpg", "buff")?.effect === "debilitate");
  const value = axis => Number(effects.changeRows(deb).find(c => c.key === `system.buffs.${axis}`)?.value);
  assert.equal(value("physicalPower"), -5);
  assert.equal(value("resist"), 0);
  assert.equal(deb.getFlag("smt-rpg", "buff").axisStacks.resist, 0);
  // A later Rakunda is still refused: the Resist axis stays at four.
  assert.equal((await effects.applyBuff(a, "rakunda"))?.capped, true);
});
// p.96 aoeBuffRoll: "shared" (default) reuses one cast's roll; "each" rolls per target.
await check("aoeBuffRoll: a group cast shares one roll by default, one per target under each", async () => {
  for (const [mode, expected] of [["shared", [3, 3]], ["each", [3, 8]]]) {
    const shared = {};
    const opts = mode === "shared" ? { shared } : { shared, aoeRoll: "each" };
    rolls.push(3, 8);
    const one = await effects.applyBuff(actor(`aoe-${mode}-1`), "tarukaja", { ...opts });
    const two = await effects.applyBuff(actor(`aoe-${mode}-2`), "tarukaja", { ...opts });
    assert.deepEqual([one.rolled, two.rolled], expected, mode);
    rolls.length = 0;
  }
});
await check("buffAxisRoom sweep: refuse takes the fullest axis, perAxis each axis's own room", () => {
  const def = SMT.buffs.debilitate;
  for (const p of [0, 1, 2, 3, 4]) for (const r of [0, 2, 4]) for (const want of [1, 2]) {
    const on = { physicalPower: p, magicalPower: 0, accuracy: 0, resist: r };
    const per = effects.buffAxisRoom(def, on, want, "perAxis");
    const ref = effects.buffAxisRoom(def, on, want, "refuse");
    assert.equal(per.perAxis.resist, Math.min(want, 4 - r));
    assert.equal(per.perAxis.accuracy, want);
    const shared = Math.min(want, 4 - Math.max(p, r));
    for (const axis of def.axes) assert.equal(ref.perAxis[axis], shared);
  }
});
await check("p.105 four Rakunda leave no room for Provoke; four Tarunda do", async () => {
  const full = actor("prov2"); full.effects.push(buffEffect("rakunda", 4));
  assert.equal((await effects.applyProvoke(full))?.capped, true);
  const other = actor("prov3"); other.effects.push(buffEffect("tarunda", 4));
  rolls.push(4);
  assert.equal((await effects.applyProvoke(other))?.amount, 4);
});

// ------------------------------------------- a disabled buff counts for nothing
await check("a disabled buff is neither the live stack nor counted against the cap", async () => {
  const a = actor("dis1"); a.effects.push(buffEffect("tarukaja", 4, { disabled: true }));
  rolls.push(6);
  const result = await effects.applyBuff(a, "tarukaja");
  assert.equal(result?.capped, false);
  assert.equal(result.stacks, 1, "a fresh stack, not the disabled one's fifth");
  const live = a.effects.filter(e => !e.disabled);
  assert.equal(live.length, 1);
});
await check("a disabled Provoke does not count toward the Resist cap", async () => {
  const a = actor("dis2"); a.effects.push(buffEffect("rakunda", 3), buffEffect("provoke", 1, { disabled: true }));
  rolls.push(2);
  assert.equal((await effects.applyBuff(a, "rakunda"))?.capped, false);
});

// ------------------------------------- p.64 Concentrate pays off on a following round
await check("p.64 a Concentrate bonus waits for the next round and is not spent before it", async () => {
  const a = actor("focuser"); a.spendAction = async () => true;
  game.combat = { id: "fight", started: true, round: 2 };
  await effects.applyConcentrate(a, "Agi");
  const bonus = SMT.concentrate.bonusPct;
  assert.equal(effects.peekSetupBonuses(a, "Agi"), 0, "not in the casting round");
  assert.equal((await effects.consumeSetupBonuses(a, "Agi")).concentrate, 0);
  assert.equal(effects.concentrateEffect(a)?.deleted, undefined, "still held");
  game.combat.round = 3;
  assert.equal(effects.peekSetupBonuses(a, "Agi"), bonus);
  assert.equal((await effects.consumeSetupBonuses(a, "Agi")).concentrate, bonus);
});
await check("p.64 out of combat a Concentrate bonus has no round to wait out", async () => {
  const a = actor("calm"); a.spendAction = async () => true;
  game.combat = null;
  await effects.applyConcentrate(a, "Agi");
  assert.equal(effects.peekSetupBonuses(a, "Agi"), SMT.concentrate.bonusPct);
});

// ----------------------------------------- p.105 Focus is spent by a miss or fumble too
const sequence = await import("../module/helpers/combat-sequence.mjs");
const checkMessage = data => {
  let flag = { deferred: true, resolved: false, hasPowerRoll: true, isPhysical: true, basePower: 10, skillPower: 0,
    targetTokenUuids: [], targetsString: "1", sequence: {}, ...data };
  return { id: `chk${Math.random()}`, getFlag: () => flag, setFlag: async (_s, _k, v) => { flag = v; } };
};
for (const [label, data] of [["missed", { isSuccess: false, isFumble: false, rollResult: 70 }],
  ["fumbled", { isSuccess: false, isFumble: true, rollResult: 100 }]]) {
  await check(`p.105 a ${label} physical attack spends a stored Focus`, async () => {
    const a = actor(`focus-${label}`); a.system.focusReady = true; a.system.curseAilment = true;
    await sequence.finalizeAttackCheck(checkMessage({ actorTokenUuid: a.id, ...data }));
    assert.equal(a.system.focusReady, false);
  });
}
await check("p.105 a missed spell leaves the Focus standing", async () => {
  const a = actor("focus-spell"); a.system.focusReady = true;
  await sequence.finalizeAttackCheck(checkMessage({ actorTokenUuid: a.id, isPhysical: false, isSuccess: false, isFumble: false, rollResult: 70 }));
  assert.equal(a.system.focusReady, true);
});

// ----------------------------- p.97 no damage wording, no damage (Mirage, p.104)
await check("p.97 an attack row with potency but no damage wording deals no damage", () => {
  const mirage = buildSkillSystem({ name: "Mirage", listed: row("Attack all targets with Mind; 20% chance to inflict Panic.",
    { element: "Mind", potency: 30, cost: { value: 0, resource: "mp" } }) });
  assert.equal(mirage.noDamage, true);
  assert.equal(skill("Mirage", mirage).hasPowerRoll, false, "no damage roll");
  const tentarafoo = buildSkillSystem({ name: "Tentarafoo", listed: row("Deal Mind damage to all targets; 20% chance to inflict Panic.",
    { element: "Mind", potency: 20 }) });
  assert.notEqual(tentarafoo.noDamage, true);
  const lifeDrain = buildSkillSystem({ name: "Life Drain", listed: row("Drains HP from 1 target.", { element: "Almighty", potency: 15 }) });
  assert.notEqual(lifeDrain.noDamage, true);
  const dia = buildSkillSystem({ name: "Dia", listed: row("1 target recovers HP equal to total Power.", { element: "Healing" }) });
  assert.notEqual(dia.noDamage, true);
});

// ---------------------------------------- p.102 Analyze: what a player sees, out of combat
const posted = [];
const analyzeSetup = () => {
  const user = actor("analyst"); const foe = actor("pixie", { type: "demon" });
  foe.system.level = 5; foe.items = [{ type: "skill", name: "Zio" }];
  const used = [];
  user.rollPower = async () => { used.push("power"); return { total: 20 }; };
  user.rollPercentile = async () => { used.push("check"); return { isSuccess: true }; };
  user.system.magicTN = 40;
  const analyze = Object.assign(new SMTItem(), { id: "an", name: "Analyze", type: "skill", parent: user,
    system: { analyzes: true, power: 0, checkStat: "magic", targets: "1" } });
  ChatMessage.create = async data => { posted.push(data.content);
    const m = { ...data, id: "m", flags: {}, getFlag: (_s, k) => m.flags[k], setFlag: async (_s, k, v) => { m.flags[k] = v; } }; return m; };
  return { user, foe, analyze, used };
};
await check("p.102 a successful Analyze posts the statblock where a player can read it", async () => {
  const { foe, analyze, used } = analyzeSetup();
  game.user = { id: "p1", isGM: false, targets: new Set() };
  game.combat = { started: true, round: 1, combatants: [] };
  posted.length = 0;
  await analyze._castAnalyze(analyze.parent, [{ actor: foe }]);
  assert.deepEqual(used, ["power"]);
  assert.match(posted.at(-1) ?? "", /SMT\.Analyze\.Statblock/);
});
await check("p.102 out of combat Analyze makes a magic check", async () => {
  const { foe, analyze, used } = analyzeSetup();
  game.combat = null; posted.length = 0;
  await analyze._castAnalyze(analyze.parent, [{ actor: foe }]);
  assert.deepEqual(used, ["check"]);
  assert.match(posted.at(-1) ?? "", /SMT\.Analyze\.Statblock/);
});

// ------------------------------------------- p.110 Once a Snake can be spent, per copy
await check("p.110 Once a Snake spends one scenario use per copy learned, then refuses", async () => {
  const sys = buildSkillSystem({ name: "Once a Snake", listed: { kind: "passive", effect:
    "Learn something useful, 1/scenario only. May be learned multiple times, allowing you to use it an additional time per scenario each." } });
  assert.equal(sys.useLimit?.period, "scenario");
  const owner = actor("snake");
  const copy = id => Object.assign(new SMTItem(), { id, name: "Once a Snake", type: "skill", parent: owner, system: structuredClone(sys) });
  owner.items = [copy("s1"), copy("s2")];
  owner.items.get = id => owner.items.find(i => i.id === id);
  posted.length = 0; game.combat = null;
  await owner.items[0].use(); await owner.items[0].use(); await owner.items[0].use();
  assert.equal(posted.filter(p => /SMT\.Passive\.OnceASnake/.test(p)).length, 2);
});

// ---------------------------------- p.105 Night Howls and Wild Laughter summon one demon
for (const [name, asks] of [["Night Howls", false], ["Wild Laughter", false], ["Gather", true]]) {
  await check(`p.105 ${name} ${asks ? "asks the GM how many" : "summons exactly one, without asking"}`, async () => {
    const boss = await import("../module/helpers/boss-skills.mjs");
    const caster = actor(`howler-${name}`);
    const source = { uuid: `Scene.s.Token.${name}`, x: 0, y: 0, disposition: -1, actor: caster, getFlag: () => null };
    caster.token = source;
    const scene = { tokens: [source], grid: { size: 100 }, width: 1000, height: 1000 };
    globalThis.canvas = { scene, tokens: { placeables: [] } };
    let prompted = 0;
    foundry.applications.api = { DialogV2: { prompt: async () => { prompted++; return 3; } } };
    try {
      const plan = await boss.bossSkillPlan(caster, name);
      assert.equal(plan.copies, asks ? 3 : 1);
      assert.equal(prompted, asks ? 1 : 0);
    } finally { delete foundry.applications.api; globalThis.canvas = { tokens: { placeables: [] }, scene: null }; }
  });
}

// --------------------------------- p.68 / p.71 back-attack Shock respects ailment priority
await check("p.71 back-attack Shock ignores affinity but not a higher-priority ailment (p.68)", async () => {
  const held = actor("stunned"); held.system.ailment = "stun";
  const nulls = actor("nervenull"); nulls.system.ailmentAffinities.nerve = "null";
  const sleeper = actor("sleeper"); sleeper.system.ailment = "panic";
  for (const a of [held, nulls, sleeper]) a.getRollData = () => ({});
  const combat = { id: "ambush", combatants: [held, nulls, sleeper].map((a, i) => ({ id: `c${i}`, actor: a, token: { disposition: 1 } })),
    updateEmbeddedDocuments: async () => [], resolveInitiativeTies: async () => {} };
  await encounter.applyEncounterEffect(combat, encounter.encounterEffect(-4));
  assert.equal(held.system.ailment, "stun", "Stun outranks Shock and stays");
  assert.equal(nulls.system.ailment, "shock", "a Null Nerve does not stop it");
  assert.equal(sleeper.system.ailment, "panic", "Panic outranks Shock too");
});

// --------------------------------------- p.277 mixed group: size and the Provoke debuffer
const builder = await import("../module/helpers/encounter-builder.mjs");
const foe = (name, skills, weak) => ({ name, skills: skills.map(n => ({ name: n })),
  affinities: Object.fromEntries(weak.map(e => [e, "weak"])) });
await check("p.277 a mixed group from a two-demon pool still matches a party of five", () => {
  const group = builder.buildMixedGroup([foe("A", [], ["fire"]), foe("B", [], ["ice"])], { partySize: 5 });
  assert.equal(group.length, 5);
});
await check("p.277 / p.105 a demon with Provoke is a debuffer and stays out of the mixed group", () => {
  const provoker = foe("Taunter", ["Provoke"], ["fire"]);
  assert.equal(builder.demonRoles(provoker).debuffer, true);
  assert.equal(builder.eligibleForMixed(provoker), false);
});

// ------------------------------------- p.123 a Boss trait the GM gives to a demon
const rewards = await import("../module/helpers/rewards.mjs");
const { default: DemonData } = await import("../module/data/demon-data.mjs");
const demonData = (isBoss, printedBoss, { hp = 40, mp = 20 } = {}) => {
  const data = Object.assign(Object.create(DemonData.prototype), { isBoss,
    hp: { value: hp, max: hp }, mp: { value: mp, max: mp } });
  data.parent = { getFlag: (_s, k) => k === "sourceStatblock" && printedBoss ? { boss: true } : undefined };
  data._clampCurrentValues = () => {};
  return data;
};
const basePrepare = Object.getPrototypeOf(DemonData.prototype).prepareDerivedData;
await check("p.123 an assigned Boss doubles a demon's HP and MP; a printed boss stays as printed", () => {
  Object.getPrototypeOf(DemonData.prototype).prepareDerivedData = function () {};
  try {
    const assigned = demonData(true, false); assigned.prepareDerivedData();
    assert.deepEqual([assigned.hp.max, assigned.mp.max], [80, 40]);
    const printed = demonData(true, true); printed.prepareDerivedData();
    assert.deepEqual([printed.hp.max, printed.mp.max], [40, 20]);
    const plain = demonData(false, false); plain.prepareDerivedData();
    assert.deepEqual([plain.hp.max, plain.mp.max], [40, 20]);
  } finally { Object.getPrototypeOf(DemonData.prototype).prepareDerivedData = basePrepare; }
});
await check("p.123 assigning the Boss trait keeps the demon's current HP/MP ratio", async () => {
  const data = demonData(false, false, { hp: 30, mp: 9 });
  const changed = { system: { isBoss: true } };
  await data._preUpdate(changed, {}, {});
  assert.deepEqual([changed.system.hp.value, changed.system.mp.value], [60, 18]);
  const printed = demonData(true, true); const off = { system: { isBoss: false } };
  await printed._preUpdate(off, {}, {});
  assert.equal(off.system.hp, undefined, "a printed boss is not rescaled");
});
await check("p.123 an assigned boss adds 10 x level EXP and macca; a printed boss adds nothing", () => {
  const foe = (printed) => ({ name: "Boss", system: { isBoss: true, level: 12, drops: { exp: 50, macca: 30 } },
    getFlag: (_s, k) => k === "sourceStatblock" && printed ? { boss: true } : undefined });
  const assigned = rewards.tallyFoeRewards([foe(false)], 12);
  assert.equal(assigned.macca, 150);
  assert.equal(assigned.exp, rewards.expForDefeat(170, 12, 12));
  const printed = rewards.tallyFoeRewards([foe(true)], 12);
  assert.equal(printed.macca, 30);
  assert.equal(printed.exp, rewards.expForDefeat(50, 12, 12));
});

// ----------------------------------------------- a compendium drop is one item
await check("a drop resolved from a compendium is one item, whatever the template's stock", async () => {
  const stocked = { name: "Medicine", type: "consumable", system: { quantity: 5 }, flags: {} };
  const saved = game.packs;
  game.packs = new Map([["world.loot", { collection: "world.loot", documentName: "Item",
    getIndex: async () => new Map([["m", { _id: "m", name: "Medicine", type: "consumable" }]]),
    getDocument: async () => ({ toObject: () => structuredClone(stocked) }) }]]);
  game.packs.filter = fn => [...game.packs.values()].filter(fn);
  try {
    const [loot] = await rewards.resolveLootPayloads(["Medicine"]);
    assert.equal(loot.system.quantity, 1);
  } finally { game.packs = saved; }
});

// ------------------------------- a skill replacement never leaves the actor a skill short
await check("replacing a skill at the cap keeps the old one when the new one fails to write", async () => {
  const learner = actor("learner");
  learner.items = Array.from({ length: SMT.skillCap }, (_, i) => ({ id: `k${i}`, type: "skill", name: `Known ${i}`, system: {} }));
  learner.createEmbeddedDocuments = async () => { throw new Error("write failed"); };
  learner.deleteEmbeddedDocuments = async (_t, ids) => { learner.items = learner.items.filter(i => !ids.includes(i.id)); };
  const saved = game.packs;
  game.packs = new Map([["world.smt-skills", { collection: "world.smt-skills", documentName: "Item",
    getIndex: async () => new Map([["agi", { _id: "agi", name: "Agi", type: "skill" }]]),
    getDocument: async () => ({ toObject: () => ({ name: "Agi", type: "skill", system: {} }) }) }]]);
  try {
    await assert.rejects(creation.learnChosenSkill(learner, "Agi", { replacement: "k3", native: true }), /write failed/);
    assert.equal(learner.items.length, SMT.skillCap);
    assert.ok(learner.items.some(i => i.id === "k3"), "the chosen skill is still known");
  } finally { game.packs = saved; }
});

// Foundry returns without a write a hook refuses: a refused removal or creation is a failure.
for (const refused of ["delete", "create"]) {
  await check(`replacing a skill at the cap when the ${refused} is refused leaves the skills as they were`, async () => {
    const learner = actor("learner-" + refused);
    learner.items = Array.from({ length: SMT.skillCap }, (_, i) => ({ id: `k${i}`, type: "skill", name: `Known ${i}`, system: {} }));
    learner.createEmbeddedDocuments = async (_t, rows) => {
      if (refused === "create") return [];
      const made = rows.map((row, i) => ({ ...row, id: "new" + i })); learner.items.push(...made); return made;
    };
    learner.deleteEmbeddedDocuments = async (_t, ids) => {
      const allowed = ids.filter(id => !(refused === "delete" && id === "k3"));
      learner.items = learner.items.filter(i => !allowed.includes(i.id)); return allowed.map(id => ({ id }));
    };
    const saved = game.packs;
    game.packs = new Map([["world.smt-skills", { collection: "world.smt-skills", documentName: "Item",
      getIndex: async () => new Map([["agi", { _id: "agi", name: "Agi", type: "skill" }]]),
      getDocument: async () => ({ toObject: () => ({ name: "Agi", type: "skill", system: {} }) }) }]]);
    try {
      await assert.rejects(creation.learnChosenSkill(learner, "Agi", { replacement: "k3", native: true }));
      assert.equal(learner.items.length, SMT.skillCap);
      assert.ok(learner.items.some(i => i.id === "k3"), "the chosen skill is still known");
      assert.ok(!learner.items.some(i => i.name === "Agi"), "the new skill is not added");
    } finally { game.packs = saved; }
  });
}

// ------------------------------ p.64 the attacker's own self-hit card shows no Dodge
await check("p.64 a noDodge card renders without a Dodge button", async () => {
  const seen = [];
  const render = foundry.applications.handlebars.renderTemplate;
  foundry.applications.handlebars.renderTemplate = async (_path, data) => { seen.push(data); return ""; };
  try {
    const fumbler = actor("fumbler");
    await combat.postAttacksToTargets({ attacker: fumbler, targets: [{ actor: fumbler, document: { uuid: "Actor.fumbler" } }],
      rawPower: 10, element: "phys", isPhysical: true, isCritical: false, skillName: "Lunge", noDodge: true });
    assert.equal(seen.at(-1)?.noDodge, true);
  } finally { foundry.applications.handlebars.renderTemplate = render; }
});

// --------------------------- p.301 a combat deleted before it started completes nothing
await check("p.301 deleting a never-started combat neither steps Kagutsuchi nor runs combat-end recovery", () => {
  const hook = source("smt-rpg.mjs");
  const body = hook.slice(hook.indexOf('Hooks.on("deleteCombat"'), hook.indexOf("renderCombatTracker"));
  assert.match(body, /const fought = !!combat\.started;/);
  assert.match(body, /if \(fought && game\.settings\.get\("smt-rpg", "dungeonMode"\)/);
  assert.match(body, /if \(fought\) await applyCombatEndRecovery\(actor\);/);
  assert.doesNotMatch(body.replace("if (fought) await applyCombatEndRecovery(actor);", ""), /applyCombatEndRecovery\(actor\)/);
});

// ------------------------- an inventory quantity typed into the sheet is saved on change
await check("a typed inventory quantity saves on the input's change event", async () => {
  foundry.applications.api = { HandlebarsApplicationMixin: Base => Base };
  foundry.applications.sheets = { ActorSheetV2: class { _onChangeForm() { this.submitted = true; } } };
  let SMTBaseActorSheet;
  try { ({ default: SMTBaseActorSheet } = await import("../module/sheets/base-actor-sheet.mjs")); }
  finally { delete foundry.applications.api; delete foundry.applications.sheets; }
  const writes = [];
  const potion = { update: async changes => writes.push(changes) };
  const sheet = Object.assign(Object.create(SMTBaseActorSheet.prototype), { document: { items: new Map([["pot", potion]]) } });
  const row = { dataset: { itemId: "pot" } };
  const input = { value: "7", matches: sel => sel === "[data-quantity-input]", closest: () => row };
  sheet._onChangeForm({ submitOnChange: true }, { target: input });
  assert.deepEqual(writes, [{ "system.quantity": 7 }]);
  assert.equal(sheet.submitted, undefined, "the actor form is not submitted for it");
  const other = { matches: () => false };
  sheet._onChangeForm({ submitOnChange: true }, { target: other });
  assert.equal(sheet.submitted, true, "other inputs still save the actor");
  assert.match(source("templates/actor/actor-sheet.hbs"), /value="\{\{item\.system\.quantity\}\}" data-quantity-input/);
});

// ----------------------------- p.67 Death and Curse are flags, not the common slot
await check("p.67 the sheet's ailment list holds no Death or Curse, and has their own controls", () => {
  for (const sheet of ["module/sheets/actor-sheet.mjs", "module/sheets/npc-sheet.mjs"]) {
    assert.match(source(sheet), /ailmentChoices: Object\.fromEntries\(Object\.entries\(SMT\.ailments\)\.filter\(\(\[key\]\) => !SMT\.specialAilments\.includes\(key\)\)\)/, sheet);
  }
  const partial = source("templates/actor/partials/combat.hbs");
  assert.match(partial, /name="system\.deathAilment"/);
  assert.match(partial, /name="system\.curseAilment"/);
});
await check("p.67 writing Death or Curse into the common slot sets its flag and keeps the held ailment", async () => {
  const a = actor("slotted"); a.system.ailment = "poison";
  const changed = { system: { ailment: "curse" } };
  await a._preUpdate(changed, {}, {});
  assert.deepEqual(changed.system, { ailment: "poison", curseAilment: true });
  const dead = { system: { ailment: "death" } };
  await a._preUpdate(dead, {}, {});
  assert.equal(dead.system.deathAilment, true);
});
await check("p.123 a demon given the Boss trait keeps its doubled HP through the actor's clamp", async () => {
  const d = actor("bossed", { type: "demon" }); d.system.isBoss = false; d.system.hp = { value: 30, max: 40 }; d.system.mp = { value: 10, max: 20 };
  const changed = { system: { isBoss: true, hp: { value: 60 }, mp: { value: 20 } } };
  await d._preUpdate(changed, {}, {});
  assert.deepEqual([changed.system.hp.value, changed.system.mp.value], [60, 20]);
  const printed = actor("printedboss", { type: "demon" }); printed.flags.sourceStatblock = { boss: true };
  printed.system.isBoss = true; printed.system.hp = { value: 30, max: 40 };
  const off = { system: { isBoss: false, hp: { value: 90 } } };
  await printed._preUpdate(off, {}, {});
  assert.equal(off.system.hp.value, 40, "a printed boss is clamped to its own max");
});

// ------------------------------- p.67-68 HUD ailment icons and the ailment, both ways
const hud = await import("../module/helpers/ailment-status.mjs");
await check("p.68 an ailment icon turned on from the HUD inflicts it, by priority", async () => {
  const a = actor("hud1");
  assert.equal(hud.ailmentForStatus(new Set(["smtBuffPower", "poison"])), "poison");
  assert.equal(await hud.ailmentStatusAdded(a, "poison"), true); assert.equal(a.system.ailment, "poison");
  assert.equal(await hud.ailmentStatusAdded(a, "shock"), false, "Shock does not displace Poison");
  assert.equal(a.system.ailment, "poison");
  assert.equal(await hud.ailmentStatusAdded(a, "stone"), true); assert.equal(a.system.ailment, "stone");
  assert.equal(await hud.ailmentStatusAdded(a, "curse"), true); assert.equal(a.system.curseAilment, true);
});
await check("p.67 an ailment icon turned off from the HUD clears that ailment only", async () => {
  const a = actor("hud2"); a.system.ailment = "sleep"; a.system.curseAilment = true;
  assert.equal(await hud.ailmentStatusRemoved(a, "panic"), false); assert.equal(a.system.ailment, "sleep");
  assert.equal(await hud.ailmentStatusRemoved(a, "sleep"), true); assert.equal(a.system.ailment, "none");
  assert.equal(await hud.ailmentStatusRemoved(a, "curse"), true); assert.equal(a.system.curseAilment, false);
});
await check("the system's own icon writes are tagged so the HUD hooks ignore them", () => {
  const main = source("smt-rpg.mjs").replace(/\r\n/g, "\n");
  const sync = main.slice(main.indexOf("async function _syncAilmentStatus"), main.indexOf('Hooks.on("createActiveEffect", async (effect, options, userId) => {\n  if (game.user.id !== userId || options?.smtAilmentMirror)'));
  assert.match(sync, /deleteEmbeddedDocuments\("ActiveEffect", stale\.map\(e => e\.id\), \{ smtAilmentMirror: true \}\)/);
  assert.match(sync, /createEmbeddedDocuments\("ActiveEffect", toCreate, \{ smtAilmentMirror: true \}\)/);
  assert.match(main, /Hooks\.on\("createActiveEffect", async \(effect, options, userId\) => \{\n  if \(game\.user\.id !== userId \|\| options\?\.smtAilmentMirror\) return;[\s\S]*?ailmentStatusAdded\(actor, id\)/);
  assert.match(main, /Hooks\.on\("deleteActiveEffect", async \(effect, options, userId\) => \{\n  if \(game\.user\.id !== userId \|\| options\?\.smtAilmentMirror\) return;[\s\S]*?ailmentStatusRemoved\(actor, id\)/);
  assert.equal(hud.MIRROR_OPTION, "smtAilmentMirror");
});

// ---------------------------------------- a repelled or drained hit queues on the attacker
const slowWrites = a => { a.update = async changes => { await new Promise(r => setTimeout(r, 5)); for (const [p, v] of Object.entries(changes)) setProperty(a, p, v); }; };
await check("p.65 a repelled hit and a direct hit on the attacker both land", async () => {
  const caster = actor("caster23"), mirror = actor("mirror23");
  mirror.system.affinities.phys = "repel";
  slowWrites(caster); slowWrites(mirror);
  await Promise.all([
    mirror.applyDamage({ rawPower: 20, element: "phys", isPhysical: true, isCritical: false, attacker: caster }),
    caster.applyDamage({ rawPower: 30, element: "phys", isPhysical: true, isCritical: false })
  ]);
  assert.equal(caster.system.hp.value, 50);
  assert.equal(mirror.system.hp.value, 100);
});
await check("p.103 a drain heal and a direct hit on the caster both land", async () => {
  const caster = actor("leech23"), victim = actor("victim23");
  caster.system.hp.value = 60;
  slowWrites(caster); slowWrites(victim);
  await Promise.all([
    victim.applyDamage({ rawPower: 20, element: "phys", isPhysical: true, isCritical: false, attacker: caster, drains: { hp: true, mp: false } }),
    caster.applyDamage({ rawPower: 30, element: "phys", isPhysical: true, isCritical: false })
  ]);
  assert.equal(caster.system.hp.value, 50);
  assert.equal(victim.system.hp.value, 80);
});
await check("two actors repelling each other's hits at once both resolve", async () => {
  const a = actor("mirrorA"), b = actor("mirrorB");
  a.system.affinities.phys = "repel"; b.system.affinities.phys = "repel";
  slowWrites(a); slowWrites(b);
  const both = Promise.all([
    a.applyDamage({ rawPower: 10, element: "phys", isPhysical: true, isCritical: false, attacker: b }),
    b.applyDamage({ rawPower: 10, element: "phys", isPhysical: true, isCritical: false, attacker: a })
  ]);
  const timeout = new Promise((_, rej) => setTimeout(() => rej(new Error("deadlock")), 2000));
  await Promise.race([both, timeout]);
  assert.equal(a.system.hp.value, 90);
  assert.equal(b.system.hp.value, 90);
});

// --------------------------------------------- a retried attack row resumes, never re-hits
function attackCard(id, data) {
  return { id, flags: { "smt-rpg": { attackData: data } },
    getFlag(_s, k) { return this.flags["smt-rpg"][k]; },
    async update(changes) { for (const [p, v] of Object.entries(changes)) setProperty(this, p, v); } };
}
await check("a retried attack row whose damage already landed does not hit again", async () => {
  actor("atk24"); const tgt = actor("tgt24");
  const msg = attackCard("m24", { attackerTokenUuid: "atk24", rawPower: 20, element: "phys", isPhysical: true,
    isCritical: false, noDodge: true, skillName: "Strike", targets: [{ targetTokenUuid: "tgt24", resolved: false }] });
  const create = ChatMessage.create; let fail = true;
  ChatMessage.create = async d => { if (fail) { fail = false; throw new Error("chat down"); } return create(d); };
  try { await assert.rejects(combat.resolveAttack(msg, 0, true), /chat down/); } finally { ChatMessage.create = create; }
  assert.equal(tgt.system.hp.value, 80);
  await combat.resolveAttack(msg, 0, true);
  assert.equal(tgt.system.hp.value, 80);
  assert.equal(msg.flags["smt-rpg"].attackData.targets[0].resolved, true);
});
await check("a retried row after a failed later stage keeps its first hit", async () => {
  actor("atk24b"); const tgt = actor("tgt24b");
  const msg = attackCard("m24b", { attackerTokenUuid: "atk24b", rawPower: 20, element: "phys", isPhysical: true,
    isCritical: false, noDodge: true, skillName: "Strike", targets: [{ targetTokenUuid: "tgt24b", resolved: false }],
    riders: { weakensPhys: true } });
  const create = tgt.createEmbeddedDocuments; let fail = true;
  tgt.createEmbeddedDocuments = async (...a) => { if (fail) { fail = false; throw new Error("effect write failed"); } return create(...a); };
  await assert.rejects(combat.resolveAttack(msg, 0, true), /effect write failed/);
  assert.equal(tgt.system.hp.value, 80);
  await combat.resolveAttack(msg, 0, true);
  assert.equal(tgt.system.hp.value, 80);
  assert.equal(tgt.effects.length, 1);
  assert.equal(msg.flags["smt-rpg"].attackData.targets[0].resolved, true);
});

console.log(`rules-automation: ${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);

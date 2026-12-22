// Ailments that key on an action or a roll the character makes (p.66-69): Poison's
// two clocks, Panic on a dodge, the optional start-of-turn save, and the conditional
// instant kills, whose rate is an ailment effect rate.
// `node test/ailment-actions.test.mjs` (exit 0 pass, 1 fail).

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
  // A "-=" key (v13) or a _del value (v14) deletes, as Foundry's update does.
  if (keys.at(-1).startsWith("-=")) delete o[keys.at(-1).slice(2)];
  else if (value === globalThis._del) delete o[keys.at(-1)];
  else o[keys.at(-1)] = value;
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
globalThis._del = Object.freeze({});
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
const kagutsuchi = await import("../module/helpers/kagutsuchi.mjs");

let passed = 0, failed = 0;
async function check(name, fn) {
  const saved = { user: game.user, combat: game.combat };
  rolls.length = 0; rolledFormulas.length = 0;
  try { await fn(); passed++; }
  catch (error) { failed++; console.error(`FAIL ${name}\n    ${error.message.split("\n")[0]}`); }
  finally { game.user = saved.user; game.combat = saved.combat; }
}
function attackCard(id, data) {
  return { id, flags: { "smt-rpg": { attackData: data } },
    getFlag(_s, k) { return this.flags["smt-rpg"][k]; },
    async update(changes) { for (const [p, v] of Object.entries(changes)) setProperty(this, p, v); } };
}

// ------------------------------------------------------- p.66 Poison's two clocks
// "Each time you take a non-reactive action, you lose 1d10 HP. Outside of combat, for
// each Kagutsuchi phase (i.e., each scene), you lose 1d10 HP." The per-action loss is
// the combat clock; outside combat the phase is the clock, so an action there costs
// nothing extra.
for (const inCombat of [false, true]) {
  await check(`p.66 a poisoned action ${inCombat ? "in" : "outside"} combat ${inCombat ? "drains" : "does not drain"} HP`, async () => {
    const a = actor(`poisoned-${inCombat}`); a.system.ailment = "poison";
    if (inCombat) game.combat = { id: "c", started: true, round: 1, turn: 0, combatant: { actor: a } };
    rolls.push(7);
    assert.equal(await a.spendAction({ label: "Act" }), true);
    assert.equal(a.system.hp.value, inCombat ? 93 : 100);
  });
}

// An action that waited on a Curse Fate prompt while its turn ended does not go ahead,
// and its cost is not paid.
await check("an action whose turn ended during a Curse prompt does not execute", async () => {
  const a = actor("curseLate"); a.system.curseAilment = true; a.system.fatePoints = { value: 2, max: 3 };
  a.system.mp = { value: 20, max: 20 };
  game.combat = { id: "c", started: true, round: 1, turn: 0, combatant: { actor: a } };
  foundry.applications.api = { DialogV2: { wait: async () => { game.combat.turn = 1; return "accept"; } } };
  rolls.push(90);
  try {
    const out = await a.spendAction({ label: "Act", skill: { name: "Agi", system: { cost: { resource: "mp", value: 5 } } } });
    assert.deepEqual([out, a.system.mp.value], [false, 20]);
  } finally { delete foundry.applications.api; }
});

// The turn an action belongs to is taken before anything awaits: a turn that ends
// while the action's ledger is written stops the action and its cost.
await check("an action whose turn ended during its ledger write does not execute", async () => {
  const a = actor("ledgerLate"); a.system.mp = { value: 20, max: 20 };
  game.combat = { id: "c", started: true, round: 1, turn: 0, combatant: { actor: a } };
  const update = a.update;
  a.update = async function (data) { if ("system.actionLedger" in data) game.combat.turn = 1; return update.call(this, data); };
  const out = await a.spendAction({ label: "Act", skill: { name: "Agi", system: { cost: { resource: "mp", value: 5 } } } });
  assert.deepEqual([out, a.system.mp.value], [false, 20]);
});

// Poison's per-action prompt answered after the action's turn ended spends no Fate and
// takes no HP.
await check("an expired Poison prompt spends no Fate and takes no HP", async () => {
  const a = actor("poisonFate"); a.system.ailment = "poison"; a.system.fatePoints = { value: 2, max: 3 };
  a.system.hp = { value: 20, max: 40 };
  game.combat = { id: "c", started: true, round: 1, turn: 0, combatant: { actor: a } };
  foundry.applications.api = { DialogV2: { wait: async () => { game.combat.turn = 1; return "reroll"; } } };
  rolls.push(6, 6);
  try {
    const out = await a.spendAction({ label: "Act" });
    assert.deepEqual([out, a.system.fatePoints.value, a.system.hp.value], [false, 2, 20]);
  } finally { delete foundry.applications.api; }
});

// A Curse prompt answered after its action's turn ended spends no Fate on the old roll.
await check("an expired Curse prompt spends no Fate", async () => {
  const a = actor("curseFate"); a.system.curseAilment = true; a.system.fatePoints = { value: 2, max: 3 };
  game.combat = { id: "c", started: true, round: 1, turn: 0, combatant: { actor: a } };
  foundry.applications.api = { DialogV2: { wait: async () => { game.combat.turn = 1; return "reroll"; } } };
  rolls.push(90, 90);
  try {
    const out = await a.spendAction({ label: "Act" });
    assert.deepEqual([out, a.system.fatePoints.value], [false, 2]);
  } finally { delete foundry.applications.api; }
});

// Fate paid with an action (a grenade's split, p.60) and Fate spent from a prompt share
// one queue: two spends cannot both take the last point.
await check("Fate paid with an action shares the Fate queue", async () => {
  const fate = await import("../module/helpers/fate.mjs");
  const a = actor("fateRace"); a.system.fatePoints = { value: 1, max: 3 };
  const update = a.update;
  a.update = async function (data) { await new Promise(r => setTimeout(r, 15)); return update.call(this, data); };
  const [spent, acted] = await Promise.all([fate.spendFate(a, 1), a.spendAction({ label: "Throw", fateCost: 1 })]);
  assert.deepEqual([[spent, acted].filter(Boolean).length, a.system.fatePoints.value], [1, 0]);
});

// ------------------------------------------ p.67/p.98 conditional kills are effect rates
// Instant Kill is a special ailment (p.67), and Zan's "50% chance to Instant Kill a
// Stoned target" (p.98) is an x% chance to inflict it: an effect rate. A critical
// doubles it, affinity ratings scale it, the modifiers stack, and the result stays
// within 5-95%. Eternal Rest's kill on a sleeper names no chance at all and stays
// certain (p.104).
{
  let n = 0;
  for (const affinity of ["normal", "weak", "strong"])
    for (const ailmentCat of ["normal", "weak", "null"])
      for (const crit of [false, true])
        for (const roll of [3, 30, 60, 96]) {
          const mult = { normal: 1, weak: 2, strong: 0.5 };
          const rate = ailmentCat === "null" ? 0
            : Math.min(95, Math.max(5, Math.floor(50 * mult[affinity] * mult[ailmentCat] * (crit ? 2 : 1))));
          const expected = roll <= rate;
          const id = `zan${++n}`;
          await check(`p.67 Zan on a Stoned ${affinity}/${ailmentCat}-ailment target, crit ${crit}, roll ${roll}: ${expected ? "dies" : "lives"}`, async () => {
            actor(`${id}a`); const tgt = actor(`${id}t`);
            tgt.system.hp = { value: 1000, max: 1000 }; tgt.system.ailment = "stone";
            tgt.system.affinities.force = affinity; tgt.system.categoryAffinities = { ailment: ailmentCat };
            const msg = attackCard(`${id}m`, { attackerTokenUuid: `${id}a`, rawPower: 10, element: "force", isPhysical: false,
              isCritical: crit, noDodge: true, noCounter: true, skillName: "Zan",
              targets: [{ targetTokenUuid: `${id}t`, resolved: false }], riders: { killCondition: { ailment: "stone", rate: 50 } } });
            rolls.push(roll);
            await combat.resolveAttack(msg, 0, true);
            assert.equal(!!tgt.system.deathAilment, expected);
          });
        }
}
for (const [label, extra] of [["a Mind-strong sleeper", { mind: "strong" }], ["a sleeper", {}]]) {
  await check(`p.104 Eternal Rest kills ${label} on any roll`, async () => {
    actor(`er-${label}a`); const tgt = actor(`er-${label}t`);
    tgt.system.ailment = "sleep"; Object.assign(tgt.system.affinities, extra);
    const msg = attackCard(`er-${label}m`, { attackerTokenUuid: `er-${label}a`, rawPower: 0, element: "mind", isPhysical: false,
      isCritical: false, noDodge: true, noCounter: true, skillName: "Eternal Rest",
      targets: [{ targetTokenUuid: `er-${label}t`, resolved: false }], riders: { killCondition: { ailment: "sleep", rate: 100 } } });
    rolls.push(100);
    await combat.resolveAttack(msg, 0, true);
    assert.equal(!!tgt.system.deathAilment, true);
  });
}

// ------------------------------------------------------- p.69 the save is optional
// At the start of your turn "you may choose to make a save". Declining matters: a
// fumbled save halves HP and MP and inflicts Curse (p.58). The choice goes to the
// character's player through a user query, as Fate prompts do; with no player to
// ask, the GM's client decides.
{
  const owner = { id: "p1", isGM: false, active: true, character: null, asked: [], answer: "decline",
    async query(name, data) { this.asked.push({ name, data }); if (this.answer instanceof Error) throw this.answer; return this.answer; } };
  const gm = { id: "gm", isGM: true, active: true, targets: new Set() };
  let dialogs = 0, dialogAnswer = "save";
  const setup = (id, { owned = true, ailment = "sleep" } = {}) => {
    const a = actor(id); a.system.ailment = ailment; a.system.saveTN = 100;
    a.testUserPermission = (u, level) => owned && level === "OWNER" && u.id === "p1";
    game.user = gm; users.length = 0; users.push(gm, owner); owner.asked = []; dialogs = 0;
    foundry.applications.api = { DialogV2: { wait: async () => { dialogs++; return dialogAnswer; } } };
    game.combat = { id: "c", started: true, round: 1, turn: 0, combatant: { actor: a } };
    return a;
  };
  const done = () => { delete foundry.applications.api; users.length = 0; };
  await check("p.69 a player who declines the save rolls nothing and keeps the ailment", async () => {
    const a = setup("saveDecline"); owner.answer = "decline";
    try { assert.equal(await effects.offerAilmentSave(a), null); } finally { done(); }
    assert.equal(owner.asked.length, 1); assert.equal(owner.asked[0].name, "smt-rpg.saveChoice");
    assert.equal(rolledFormulas.length, 0); assert.equal(a.system.ailment, "sleep"); assert.equal(dialogs, 0);
  });
  await check("p.69 a player who takes the save rolls it", async () => {
    const a = setup("saveTake"); owner.answer = "save"; rolls.push(10);
    try { await effects.offerAilmentSave(a); } finally { done(); }
    assert.deepEqual(rolledFormulas, ["1d100"]); assert.equal(a.system.ailment, "none");
  });
  await check("p.69 an unreachable player leaves the choice to the GM", async () => {
    const a = setup("saveUnreachable"); owner.answer = new Error("timed out"); dialogAnswer = "decline";
    try { await effects.offerAilmentSave(a); } finally { done(); }
    assert.equal(dialogs, 1); assert.equal(rolledFormulas.length, 0);
  });
  await check("p.69 an NPC's save is the GM's choice", async () => {
    const a = setup("saveNpc", { owned: false }); dialogAnswer = "save"; rolls.push(10);
    try { await effects.offerAilmentSave(a); } finally { done(); }
    assert.equal(owner.asked.length, 0); assert.equal(dialogs, 1); assert.equal(a.system.ailment, "none");
  });
  await check("p.69 no save is offered against an ailment that allows none", async () => {
    const a = setup("savePoison", { ailment: "poison" });
    try { assert.equal(await effects.offerAilmentSave(a), null); } finally { done(); }
    assert.equal(owner.asked.length + dialogs, 0);
  });
  await check("p.69 the turn-start hook offers the save rather than rolling it", () => {
    const root = source("smt-rpg.mjs");
    const hook = root.slice(root.indexOf('Hooks.on("updateCombat"'));
    const body = hook.slice(0, hook.indexOf("\n});"));
    assert.match(body, /processAilmentTurnStart\(actor\)/);
    assert.doesNotMatch(body, /attemptAilmentSave\(actor\)/);
    const fx = source("module/helpers/effects.mjs");
    const turn = fx.slice(fx.indexOf("export async function processAilmentTurnStart"));
    assert.match(turn.slice(0, turn.indexOf("\n}\n")), /offerAilmentSave\(actor\)/);
    assert.match(root, /CONFIG\.queries\["smt-rpg\.saveChoice"\]/);
  });
  // The save comes "at the start of your turn" (p.69), before the
  // ailment's turn, so a recovered sleeper neither forfeits the
  // turn nor regenerates as a sleeper.
  const turnStart = async (id, answer, roll) => {
    const a = setup(id); owner.answer = answer; if (roll !== undefined) rolls.push(roll);
    a.system.hp = { value: 40, max: 100 }; a.system.mp = { value: 10, max: 50 }; a.system.vitalityTotal = 5;
    const posted = []; const create = ChatMessage.create;
    ChatMessage.create = async data => { posted.push(String(data.content ?? "")); return create(data); };
    try { await effects.processAilmentTurnStart(a); } finally { ChatMessage.create = create; done(); }
    return { a, posted };
  };
  await check("p.69 a sleeper whose save succeeds starts the turn awake: no forfeit, no sleep regen", async () => {
    const { a, posted } = await turnStart("saveFirst", "save", 10);
    assert.equal(a.system.ailment, "none");
    assert.deepEqual([a.system.hp.value, a.system.mp.value], [40, 10]);
    assert.equal(posted.some(c => /CannotAct/.test(c)), false);
  });
  await check("p.69 a sleeper who declines sleeps the turn: regen and the forfeit notice", async () => {
    const { a, posted } = await turnStart("saveSkip", "decline");
    assert.equal(a.system.ailment, "sleep");
    assert.deepEqual([a.system.hp.value, a.system.mp.value], [55, 25]);
    assert.equal(posted.some(c => /CannotAct/.test(c)), true);
  });
  // The save prompt can wait minutes. If the turn moved on meanwhile, the ailment's
  // turn-start effects belong to a turn that is over: none of them land late.
  await check("a save answered after the turn has moved on applies no turn-start effects", async () => {
    const a = setup("saveStale"); a.system.hp = { value: 40, max: 100 }; a.system.mp = { value: 10, max: 50 }; a.system.vitalityTotal = 5;
    const query = owner.query;
    owner.query = async function (name, data) { this.asked.push({ name, data }); game.combat.turn = 1; game.combat.combatant = { actor: {} }; return "decline"; };
    const posted = []; const create = ChatMessage.create;
    ChatMessage.create = async data => { posted.push(String(data.content ?? "")); return create(data); };
    try { await effects.processAilmentTurnStart(a); } finally { ChatMessage.create = create; done(); owner.query = query; }
    assert.deepEqual([a.system.hp.value, a.system.mp.value], [40, 10], "no late sleep regen");
    assert.equal(posted.some(c => /CannotAct/.test(c)), false, "no late forfeit notice");
  });
  // A "save" answered after the combat ended (or the turn moved on) belongs to a turn
  // that is over: no roll, no fumble halving, no curse.
  await check("a save answered after the combat ended does not roll", async () => {
    const a = setup("saveEnded"); a.system.hp = { value: 40, max: 100 }; a.system.mp = { value: 10, max: 50 }; a.system.vitalityTotal = 5;
    rolls.push(100);
    const query = owner.query;
    owner.query = async function (name, data) { this.asked.push({ name, data }); game.combat = null; return "save"; };
    try { await effects.processAilmentTurnStart(a); } finally { done(); owner.query = query; }
    const left = rolls.length; rolls.length = 0;
    assert.deepEqual([a.system.hp.value, a.system.mp.value, !!a.system.curseAilment, a.system.ailment], [40, 10, false, "sleep"]);
    assert.equal(left, 1, "the fumble die was never rolled");
  });
  // A save belongs to the ailment it was offered for: if that ailment is replaced while
  // a prompt is open, a successful roll cures nothing.
  await check("a save whose ailment was replaced meanwhile cures nothing", async () => {
    const a = setup("saveSwap"); a.system.fatePoints = { value: 2, max: 3 }; a.system.hp = { value: 40, max: 100 }; a.system.mp = { value: 10, max: 50 };
    rolls.push(1);
    const query = owner.query;
    owner.query = async function (name) { if (name === "smt-rpg.fateChoice") { a.system.ailment = "fly"; return "accept"; } return "save"; };
    try { await effects.offerAilmentSave(a); } finally { owner.query = query; done(); }
    rolls.length = 0;
    assert.equal(a.system.ailment, "fly");
  });
  // The sheet's own save button gets the same expiry: a save whose combat ends while
  // its lock is written rolls nothing.
  await check("a sheet save whose combat ends during the lock write does not roll", async () => {
    const a = setup("saveSheet"); a.system.hp = { value: 40, max: 100 }; a.system.mp = { value: 10, max: 50 }; a.system.vitalityTotal = 5;
    rolls.push(100);
    const update = a.update;
    a.update = async function (data) { if ("system.actionLedger.saveKey" in data) game.combat = null; return update.call(this, data); };
    try { await effects.attemptAilmentSave(a); } finally { a.update = update; done(); }
    const left = rolls.length; rolls.length = 0;
    assert.deepEqual([a.system.hp.value, a.system.mp.value, !!a.system.curseAilment, left], [40, 10, false, 1]);
  });
  // The offer names its ailment: an ailment that replaced it while the player chose is
  // not saved against.
  await check("a save offered for one ailment does not cure its replacement", async () => {
    const a = setup("saveOfferSwap");
    rolls.push(1);
    const query = owner.query;
    owner.query = async function () { a.system.ailment = "charm"; return "save"; };
    try { await effects.offerAilmentSave(a); } finally { owner.query = query; done(); }
    rolls.length = 0;
    assert.equal(a.system.ailment, "charm");
  });
  // A save whose lock could not be written never rolled; it is still owed.
  await check("a failed save-lock write leaves the save to try again", async () => {
    const a = setup("saveLockFail");
    const update = a.update; let fail = true;
    a.update = async function (data) {
      if (fail && "system.actionLedger.saveKey" in data) { fail = false; throw new Error("lock write failed"); }
      return update.call(this, data);
    };
    let error = null;
    try { await effects.attemptAilmentSave(a); } catch (e) { error = e.message; }
    rolls.push(1);
    try { await effects.attemptAilmentSave(a); } finally { a.update = update; done(); }
    rolls.length = 0;
    assert.deepEqual([error, a.system.ailment], ["lock write failed", "none"]);
  });
}

// ------------------------------------------------ refused action payments
// A write a hook refuses resolves without changing the actor. An action whose ledger,
// Fate or skill cost did not land is not taken, and what did land is given back.
await check("a refused Fate-and-ledger write does not take the action", async () => {
  const a = actor("vetoFate"); a.system.fatePoints = { value: 3, max: 3 };
  game.combat = { id: "c", started: true, round: 1, turn: 0, combatant: { actor: a } };
  a.update = async () => undefined;
  const out = await a.spendAction({ label: "Throw", fateCost: 1 });
  assert.deepEqual([out, a.system.fatePoints.value, a.system.actionLedger], [false, 3, {}]);
});
await check("a refused ledger write does not take the action", async () => {
  const a = actor("vetoLedger");
  game.combat = { id: "c", started: true, round: 1, turn: 0, combatant: { actor: a } };
  a.update = async () => undefined;
  assert.equal(await a.spendAction({ label: "Act" }), false);
});
await check("a refused skill cost gives the ledger and Fate back", async () => {
  const a = actor("vetoCost"); a.system.fatePoints = { value: 3, max: 3 }; a.system.mp = { value: 20, max: 20 };
  const held = { key: "old", spent: 1, granted: 0, actedRound: "c:0" };
  a.system.actionLedger = { ...held };
  game.combat = { id: "c", started: true, round: 1, turn: 0, combatant: { actor: a } };
  const update = a.update;
  a.update = async function (data) { if ("system.mp.value" in data) return undefined; return update.call(this, data); };
  const out = await a.spendAction({ label: "Agi", fateCost: 1, skill: { name: "Agi", system: { cost: { resource: "mp", value: 5 } } } });
  assert.deepEqual([out, a.system.mp.value, a.system.fatePoints.value, a.system.actionLedger], [false, 20, 3, held]);
});
// Fate paid with an action waits in the payer's Fate queue; an action whose turn ended
// while it waited pays nothing.
await check("a queued action's Fate is not spent once its turn has passed", async () => {
  const fate = await import("../module/helpers/fate.mjs");
  const a = actor("queuedLate"); a.system.fatePoints = { value: 2, max: 3 };
  game.combat = { id: "c", started: true, round: 1, turn: 0, combatant: { actor: a } };
  let release; const held = fate.withFateLock(a, () => new Promise(r => { release = r; }));
  const pending = a.spendAction({ label: "Throw", fateCost: 1 });
  await new Promise(r => setTimeout(r, 10));
  game.combat.turn = 1; release(true); await held;
  assert.deepEqual([await pending, a.system.fatePoints.value], [false, 2]);
});

// A character who loses the ability to act while a Poison or Curse prompt waits (an
// ailment that forfeits the turn, Death at positive HP, Defenseless) does not go on to
// take the action or pay for it.
for (const prompt of ["poison", "curse"]) for (const state of ["sleep", "death", "defenseless"]) {
  await check(`a ${prompt} prompt during which the actor becomes ${state} stops the action`, async () => {
    const a = actor(`incap-${prompt}-${state}`); a.system.fatePoints = { value: 2, max: 3 };
    a.system.mp = { value: 25, max: 50 };
    if (prompt === "poison") a.system.ailment = "poison"; else a.system.curseAilment = true;
    game.combat = { id: "c", started: true, round: 1, turn: 0, combatant: { actor: a } };
    foundry.applications.api = { DialogV2: { wait: async () => {
      if (state === "sleep") a.system.ailment = "sleep";
      if (state === "death") a.system.deathAilment = true;
      if (state === "defenseless") a.effects.push(effect({ defenseless: true }));
      return "accept";
    } } };
    rolls.push(prompt === "poison" ? 3 : 90);
    try {
      const out = await a.spendAction({ label: "Act", skill: { name: "Agi", system: { cost: { resource: "mp", value: 5 } } } });
      assert.deepEqual([out, a.system.mp.value], [false, 25]);
    } finally { delete foundry.applications.api; }
  });
}

// A resource write a hook refuses in part gives back the part that landed.
await check("a partly refused skill cost gives back the resource that landed", async () => {
  const a = actor("vetoUses"); a.system.mp = { value: 50, max: 50 };
  game.combat = { id: "c", started: true, round: 1, turn: 0, combatant: { actor: a } };
  const update = a.update;
  a.update = async function (data) {
    const { "system.useLedger": _drop, ...rest } = data;
    return update.call(this, rest);
  };
  const skill = { name: "Agi", system: { cost: { resource: "mp", value: 10 }, useLimit: { period: "combat", value: 1 } } };
  a.spendSkillUse = async () => true;
  const out = await a.spendAction({ label: "Agi", skill });
  assert.deepEqual([out, a.system.mp.value, a.system.useLedger], [false, 50, {}]);
});
// The turn is checked again after the cost lands: a turn that passed during that write
// takes nothing and starts nothing.
await check("an action whose turn passed during its cost write is refused and refunded", async () => {
  const a = actor("costLate"); a.system.mp = { value: 50, max: 50 }; a.system.fatePoints = { value: 3, max: 3 };
  game.combat = { id: "c", started: true, round: 1, turn: 0, combatant: { actor: a } };
  const update = a.update;
  a.update = async function (data) { await update.call(this, data); if ("system.mp.value" in data && data["system.mp.value"] === 40) game.combat.turn = 1; };
  const out = await a.spendAction({ label: "Agi", fateCost: 1, skill: { name: "Agi", system: { cost: { resource: "mp", value: 10 } } } });
  assert.deepEqual([out, a.system.mp.value, a.system.fatePoints.value], [false, 50, 3]);
});
await check("an action planned in a passed turn is refused before it pays", async () => {
  const a = actor("plannedLate"); a.system.mp = { value: 50, max: 50 };
  game.combat = { id: "c", started: true, round: 1, turn: 1, combatant: { actor: a } };
  const out = await a.spendAction({ label: "Agi", turnKey: "c:1:0", skill: { name: "Agi", system: { cost: { resource: "mp", value: 10 } } } });
  assert.deepEqual([out, a.system.mp.value, a.system.actionLedger], [false, 50, {}]);
});
// A check never committed in a turn that has passed does not hold its actor's later
// actions; it is cancelled so it cannot resolve afterwards.
await check("an uncommitted check from a passed turn does not block a later action", async () => {
  const a = actor("staleCheck");
  const card = { id: "old", flags: { "smt-rpg": { checkData: { deferred: true, resolved: false, actorTokenUuid: a.id,
    sequence: { turnKey: "c:1:0", parts: 1, part: 0, done: false } } } },
    getFlag(_s, k) { return this.flags["smt-rpg"][k]; },
    async setFlag(_s, k, v) { this.flags["smt-rpg"][k] = v; } };
  const saved = game.messages;
  game.messages = Object.assign([card], { get: id => (id === card.id ? card : undefined) });
  try {
    game.combat = { id: "c", started: true, round: 2, turn: 0, combatant: { actor: a } };
    assert.equal(await a.spendAction({ label: "Act" }), true);
    assert.equal(card.flags["smt-rpg"].checkData.cancelled, true);
    assert.equal(card.flags["smt-rpg"].checkData.sequence.done, true);
  } finally { game.messages = saved; }
});
await check("an uncommitted check in the current turn still blocks", async () => {
  const a = actor("liveCheck");
  const card = { id: "live", flags: { "smt-rpg": { checkData: { deferred: true, resolved: false, actorTokenUuid: a.id,
    sequence: { turnKey: "c:2:0", parts: 1, part: 0, done: false } } } },
    getFlag(_s, k) { return this.flags["smt-rpg"][k]; }, async setFlag(_s, k, v) { this.flags["smt-rpg"][k] = v; } };
  const saved = game.messages;
  game.messages = Object.assign([card], { get: id => (id === card.id ? card : undefined) });
  try {
    game.combat = { id: "c", started: true, round: 2, turn: 0, combatant: { actor: a } };
    assert.equal(await a.spendAction({ label: "Act" }), false);
    assert.equal(card.flags["smt-rpg"].checkData.cancelled, undefined);
  } finally { game.messages = saved; }
});
// The in-flight hold is a checked write: a refused hold reports false, a refused
// release reports false and stays to be retried.
await check("a refused action hold or release reports false", async () => {
  const a = actor("vetoHold");
  const held = () => a.flags["smt-rpg"]?.actionsInFlight;
  a.getFlag = (_s, k) => a.flags["smt-rpg"]?.[k];
  const write = async changes => { for (const [path, value] of Object.entries(changes)) {
    if (value === globalThis._del) { const keys = path.split("."); delete keys.slice(0, -1).reduce((o, p) => o?.[p] ?? {}, a)[keys.at(-1)]; }
    else setProperty(a, path, value);
  } };
  a.update = async () => undefined;
  assert.equal(await a.reserveAction("c:1:0"), false);
  a.flags["smt-rpg"] = { actionsInFlight: { hold1: { turn: "c:1:0", lethal: false } } };
  assert.equal(await a.releaseAction("hold1"), false);
  assert.deepEqual(held(), { hold1: { turn: "c:1:0", lethal: false } });
  a.update = write;
  assert.equal(await a.releaseAction("hold1"), true);
  assert.deepEqual(held(), {});
  assert.equal(typeof await a.reserveAction("c:1:0"), "string");
});
// A later part's repeated cost (p.59) is a checked write: a refused cost ends the
// multi-action and what landed of it is given back.
for (const mode of ["all", "ledger"]) {
  await check(`a refused repeat cost (${mode}) ends the multi-action`, async () => {
    const a = actor(`vetoRepeat-${mode}`); a.system.mp = { value: 50, max: 50 };
    a.canAct = () => true; a.spendSkillUse = async () => true;
    const update = a.update;
    a.update = async function (data) {
      if (mode === "all") return undefined;
      const { "system.useLedger": _drop, ...rest } = data;
      return update.call(this, rest);
    };
    const agi = Object.assign(new SMTItem(), { id: "agi", name: "Agi", type: "skill", parent: a,
      system: { cost: { resource: "mp", value: 10 }, useLimit: { period: "combat", value: 3 } } });
    assert.equal(await agi._payCostAgain(a), false);
    assert.deepEqual([a.system.mp.value, a.system.useLedger], [50, {}]);
  });
}
// A non-attack skill waits on the Bless reaction (p.62); if its turn passes while the
// prompt is open, the declined skill does not go ahead in a later turn.
await check("a skill whose turn passed during its Bless prompt does not resolve", async () => {
  const caster = actor("blessLate"), ally = actor("blessAlly"); ally.system.hp.value = 1;
  const dia = Object.assign(new SMTItem(), { id: "dia", name: "Diarahan", type: "skill", parent: caster,
    system: { skillType: "recovery", healFull: true, targets: "1", cost: { resource: "mp", value: 5 },
      useLimit: { period: "none" }, grantsActions: 0, effectDescription: "" } });
  caster.items = [dia];
  game.combat = { id: "c", started: true, round: 1, turn: 0, combatant: { actor: caster }, combatants: [] };
  settings.set("partyState", { himorogi: [{ id: "h1", name: "Shrine", magatsuhi: 100, usedSession: null }], session: 1 });
  const savedGM = users.activeGM; users.activeGM = { id: "gm", isGM: true, isSelf: true };
  foundry.applications.api = { DialogV2: { wait: async () => { game.combat.turn = 1; return "decline"; } } };
  try {
    await dia.use({ targetTokens: [{ id: "t", actor: ally, document: { uuid: "Actor.blessAlly" } }] });
    assert.equal(ally.system.hp.value, 1, "the ally is not healed");
  } finally { delete foundry.applications.api; users.activeGM = savedGM; settings.delete("partyState"); }
});
// A Smoke Grenade's check belongs to the throw's turn (p.118): a success settled after
// that turn passed does not take the party out.
await check("a Smoke Grenade check settled after its turn does not escape", async () => {
  const thrower = actor("smoker", { type: "human" });
  const grenade = Object.assign(new SMTItem(), { id: "smoke", name: "Smoke Grenade", type: "consumable", parent: thrower,
    system: { consumableType: "grenade", specialEffect: "escape", quantity: 2, reusable: false, attackPower: 0,
      attackElement: "none", curesAilment: "none", barrier: "none", buffEffect: "none" } });
  grenade.update = async changes => { for (const [path, value] of Object.entries(changes)) setProperty(grenade, path, value); };
  thrower.items = [grenade];
  thrower.system.agilityTN = 60;
  let escaped = false;
  const combatants = Object.assign([], { find: () => { escaped = true; return undefined; } });
  game.combat = { id: "c", started: true, round: 1, turn: 0, combatant: { actor: thrower }, combatants, delete: async () => {} };
  const { validityHolds } = await import("../module/helpers/fate.mjs");
  thrower.rollPercentile = async (_tn, _label, options = {}) => {
    game.combat.turn = 1;
    return options.validity && !validityHolds(options.validity) ? { expired: true, isSuccess: false } : { isSuccess: true };
  };
  const posted = [], create = ChatMessage.create;
  ChatMessage.create = async data => { posted.push(String(data.content ?? "")); return create(data); };
  try { await grenade.useConsumable({ targets: [], relayed: true }); } finally { ChatMessage.create = create; }
  assert.equal(escaped, false);
  // A player's throw runs on the GM's client: the outcome is posted, not only warned there.
  assert.ok(posted.some(text => text.includes("SMT.Combat.ActionTurnPassed")), "the table is told the throw's turn passed");
});
// Bless answered after the skill's turn passed charges nothing: the skill does not
// resolve in a later turn, so there is nothing left to cancel (p.62).
await check("a Bless accepted after the skill's turn passed spends no Magatsuhi", async () => {
  const caster = actor("blessLateTake"), ally = actor("blessLateAlly"); ally.system.hp.value = 1;
  const dia = Object.assign(new SMTItem(), { id: "dia2", name: "Diarahan", type: "skill", parent: caster,
    system: { skillType: "recovery", healFull: true, targets: "1", cost: { resource: "mp", value: 5 },
      useLimit: { period: "none" }, grantsActions: 0, effectDescription: "" } });
  caster.items = [dia];
  game.combat = { id: "c", started: true, round: 1, turn: 0, combatant: { actor: caster }, combatants: [] };
  settings.set("partyState", { himorogi: [{ id: "h1", name: "Shrine", magatsuhi: 100, usedSession: null }], session: 1 });
  const savedGM = users.activeGM; users.activeGM = { id: "gm", isGM: true, isSelf: true };
  foundry.applications.api = { DialogV2: { wait: async () => { game.combat.turn = 1; return "h1"; } } };
  try {
    await dia.use({ targetTokens: [{ id: "t", actor: ally, document: { uuid: "Actor.blessLateAlly" } }] });
    const shrine = settings.get("partyState").himorogi[0];
    assert.deepEqual([shrine.magatsuhi, shrine.usedSession, ally.system.hp.value], [100, null, 1]);
  } finally { delete foundry.applications.api; users.activeGM = savedGM; settings.delete("partyState"); }
});
// A dead character takes no action (p.67), and a save is one: it rolls nothing.
await check("a dead character makes no ailment save", async () => {
  const a = actor("deadSaver"); a.system.ailment = "sleep"; a.system.saveTN = 100;
  a.system.hp.value = 0; a.system.deathAilment = true;
  game.combat = { id: "c", started: true, round: 1, turn: 0, combatant: { actor: a } };
  rolls.push(1);
  await effects.attemptAilmentSave(a);
  assert.deepEqual([rolledFormulas.length, a.system.ailment, a.system.actionLedger.saveKey], [0, "sleep", undefined]);
});
// The once-per-turn save lock lives on the active GM's client, where the turn-start
// save also runs; a player's own save button hands the save to that client instead of
// rolling it beside the GM's.
await check("a player's save is rolled on the active GM, once per turn", async () => {
  const a = actor("relaySaver"); a.system.ailment = "sleep"; a.system.saveTN = 100;
  game.combat = { id: "c", started: true, round: 1, turn: 0, combatant: { actor: a } };
  const savedGM = users.activeGM; game.socket.emitted.length = 0;
  game.user = { id: "p1", isGM: false, targets: new Set() };
  users.activeGM = { id: "gm", isGM: true, isSelf: false };
  rolls.push(1);
  try { await effects.attemptAilmentSave(a); } finally { users.activeGM = savedGM; }
  const sent = game.socket.emitted.map(p => p.action);
  assert.deepEqual([rolledFormulas.length, a.system.ailment, sent], [0, "sleep", ["ailmentSave"]]);
  game.user = { id: "gm", isGM: true, targets: new Set() };
  users.activeGM = { id: "gm", isGM: true, isSelf: true };
  try {
    await socket.runRelayed("ailmentSave", game.socket.emitted[0].data);
    a.system.ailment = "sleep"; rolls.push(1);
    await socket.runRelayed("ailmentSave", game.socket.emitted[0].data);
  } finally { users.activeGM = savedGM; }
  assert.deepEqual([rolledFormulas, a.system.ailment], [["1d100"], "sleep"]);
});
// ------------------------------------------------ action payments given back
// Fate paid with an action is part of its payment: an action stopped because its turn
// ended during a Curse prompt gives that Fate back with the action.
await check("planning Fate comes back when the turn passes during a Curse prompt", async () => {
  const a = actor("curseFateBack"); a.system.curseAilment = true; a.system.fatePoints = { value: 2, max: 3 };
  a.system.mp = { value: 20, max: 20 };
  game.combat = { id: "c", started: true, round: 1, turn: 0, combatant: { actor: a } };
  foundry.applications.api = { DialogV2: { wait: async () => { game.combat.turn = 1; return "accept"; } } };
  rolls.push(90);
  try {
    const out = await a.spendAction({ label: "Agi", fateCost: 1, skill: { name: "Agi", system: { cost: { resource: "mp", value: 5 } } } });
    assert.deepEqual([out, a.system.fatePoints.value, a.system.mp.value, a.system.actionLedger], [false, 2, 20, {}]);
  } finally { delete foundry.applications.api; }
});
// The ledger and Fate are one write; when a hook keeps only part of it, the part that
// landed is given back.
await check("a partly refused Fate-and-ledger write gives the Fate back", async () => {
  const a = actor("halfFate"); a.system.fatePoints = { value: 2, max: 3 };
  game.combat = { id: "c", started: true, round: 1, turn: 0, combatant: { actor: a } };
  const update = a.update;
  a.update = async function (data) {
    const { "system.actionLedger": _drop, ...rest } = data;
    return update.call(this, rest);
  };
  const out = await a.spendAction({ label: "Throw", fateCost: 1 });
  assert.deepEqual([out, a.system.fatePoints.value, a.system.actionLedger], [false, 2, {}]);
});
// A resource write that fails outright is not a payment either: the action and its Fate
// come back before the error is passed on.
await check("a skill cost write that throws gives the ledger and Fate back", async () => {
  const a = actor("throwCost"); a.system.fatePoints = { value: 3, max: 3 }; a.system.mp = { value: 20, max: 20 };
  game.combat = { id: "c", started: true, round: 1, turn: 0, combatant: { actor: a } };
  const update = a.update;
  a.update = async function (data) { if ("system.mp.value" in data) throw new Error("write failed"); return update.call(this, data); };
  let error = null;
  try { await a.spendAction({ label: "Agi", fateCost: 1, skill: { name: "Agi", system: { cost: { resource: "mp", value: 5 } } } }); }
  catch (e) { error = e.message; }
  assert.deepEqual([error, a.system.mp.value, a.system.fatePoints.value, a.system.actionLedger], ["write failed", 20, 3, {}]);
});
// A later part's cost (p.59) belongs to the turn it was planned in: a turn that passes
// while that cost is written takes nothing.
await check("a repeat whose turn passed during its cost write is refunded", async () => {
  const a = actor("repeatLate"); a.system.mp = { value: 50, max: 50 };
  game.combat = { id: "c", started: true, round: 1, turn: 0, combatant: { actor: a } };
  a.spendSkillUse = async () => true;
  const update = a.update;
  a.update = async function (data) { await update.call(this, data); if (data["system.mp.value"] === 40) game.combat.turn = 1; };
  const agi = Object.assign(new SMTItem(), { id: "agi", name: "Agi", type: "skill", parent: a,
    system: { cost: { resource: "mp", value: 10 }, useLimit: { period: "combat", value: 3 } } });
  const out = await agi._payCostAgain(a, { turnKey: "c:1:0" });
  assert.deepEqual([out, a.system.mp.value, a.system.useLedger], [false, 50, {}]);
});
// A consumable is paid for with its charge: a refused charge applies nothing and gives
// the action back.
await check("a refused consumable charge heals nothing and gives the action back", async () => {
  const a = actor("medic"); a.system.hp = { value: 10, max: 40 };
  game.combat = { id: "c", started: true, round: 1, turn: 0, combatant: { actor: a }, combatants: [] };
  const medicine = Object.assign(new SMTItem(), { id: "med", name: "Medicine", type: "consumable", parent: a,
    system: { consumableType: "medicine", quantity: 1, reusable: false, healHP: 10, attackPower: 0,
      attackElement: "none", curesAilment: "none", barrier: "none", buffEffect: "none", specialEffect: "none" } });
  medicine.update = async () => undefined;
  a.items = [medicine];
  await medicine.useConsumable({ targets: [] });
  assert.deepEqual([medicine.system.quantity, a.system.hp.value, a.system.actionLedger], [1, 10, {}]);
});
// A caster who dies while the Bless reaction is open (p.62) does not go on to resolve
// the skill; one whose own HP cost took the last HP still does (p.58).
for (const lethal of [false, true]) {
  await check(`a skill ${lethal ? "paid with the last HP still resolves" : "whose caster died"} after its Bless prompt`, async () => {
    const caster = actor(`blessDead-${lethal}`), ally = actor(`blessDeadAlly-${lethal}`); ally.system.hp.value = 1;
    if (lethal) caster.system.hp = { value: 5, max: 100 };
    const dia = Object.assign(new SMTItem(), { id: "dia", name: "Diarahan", type: "skill", parent: caster,
      system: { skillType: "recovery", healFull: true, targets: "1", cost: { resource: lethal ? "hp" : "mp", value: 5 },
        useLimit: { period: "none" }, grantsActions: 0, effectDescription: "" } });
    caster.items = [dia];
    game.combat = { id: "c", started: true, round: 1, turn: 0, combatant: { actor: caster }, combatants: [] };
    settings.set("partyState", { himorogi: [{ id: "h1", name: "Shrine", magatsuhi: 100, usedSession: null }], session: 1 });
    const savedGM = users.activeGM; users.activeGM = { id: "gm", isGM: true, isSelf: true };
    foundry.applications.api = { DialogV2: { wait: async () => { if (!lethal) caster.system.deathAilment = true; return "decline"; } } };
    try {
      await dia.use({ targetTokens: [{ id: "t", actor: ally, document: { uuid: `Actor.blessDeadAlly-${lethal}` } }] });
      assert.equal(ally.system.hp.value > 1, lethal);
    } finally { delete foundry.applications.api; users.activeGM = savedGM; settings.delete("partyState"); }
  });
}
// p.59: an action's parts run within its own turn, so once that turn has passed nothing
// of it can continue. Seen in play: an attack whose cards had all settled, left without
// its finishing click, held its attacker a whole round later with nothing to resolve.
await check("p59 a settled attack from a passed turn does not hold its attacker", async () => {
  const a = actor("settled-attacker");
  const card = { id: "settled-check", flags: { "smt-rpg": { checkData: { deferred: true, resolved: true, actorTokenUuid: a.id,
      sequence: { done: false, turnKey: "c:1:0", part: 0, parts: 1, shot: 0, shots: 1 } } } },
    getFlag(_s, k) { return this.flags["smt-rpg"][k]; },
    async setFlag(_s, k, v) { this.flags["smt-rpg"][k] = structuredClone(v); return this; } };
  const open = { id: "open-check", flags: { "smt-rpg": { checkData: { deferred: true, resolved: true, actorTokenUuid: a.id,
      sequence: { done: false, turnKey: "c:1:0", part: 0, parts: 1, shot: 0, shots: 1 } } } },
    getFlag(_s, k) { return this.flags["smt-rpg"][k]; },
    async setFlag(_s, k, v) { this.flags["smt-rpg"][k] = structuredClone(v); return this; } };
  const waiting = attackCard("waiting-card", { checkMessageId: "open-check", resolved: false, targets: [{ resolved: false }] });
  const savedMessages = game.messages;
  game.combat = { id: "c", started: true, round: 2, turn: 0, combatant: { actor: a } };
  try {
    game.messages = [card];
    assert.equal(await a.spendAction({ label: "Act" }), true, "the settled attack does not hold the next turn");
    assert.equal(card.getFlag("smt-rpg", "checkData").sequence.done, true, "and it is closed");
    // An attack from a passed turn that still has a card to resolve keeps holding.
    const b = actor("open-attacker"); open.flags["smt-rpg"].checkData.actorTokenUuid = b.id;
    game.combat = { id: "c", started: true, round: 2, turn: 0, combatant: { actor: b } };
    game.messages = [open, waiting];
    assert.equal(await b.spendAction({ label: "Act" }), false, "an unresolved card still holds");
  } finally { game.messages = savedMessages; }
});
console.log(`${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);

import assert from "node:assert/strict";
import { SMT } from "../module/config.mjs";
globalThis.CONFIG = { SMT, sounds: {} };
Math.clamp = (n, a, b) => Math.min(b, Math.max(a, n));
globalThis.Actor = class {};
globalThis.Item = class {};
globalThis.game = { combat: null, messages: [], actors: new Map(), user: { isGM: true, targets: new Set() }, i18n: { localize: s => s, format: s => s } };
globalThis.ui = { notifications: { warn() {}, info() {} } };
globalThis.foundry = { utils: { deepClone: structuredClone, isEmpty: o => !Object.keys(o).length, randomID: () => `id${Math.random().toString(36).slice(2, 10)}` }, applications: { handlebars: { renderTemplate: async () => "" } } };
globalThis.ChatMessage = { getSpeaker: () => ({}), create: async data => ({ ...data, setFlag: async () => {} }) };
globalThis.fromUuidSync = () => null;
globalThis._del = Object.freeze({});
const { default: SMTActor } = await import("../module/documents/actor.mjs");
const { default: SMTItem } = await import("../module/documents/item.mjs");
let passed = 0, failed = 0;
async function check(name, fn) { try { await fn(); passed++; } catch (error) { failed++; console.error(name, error.message); } }
function actor() {
  const a = Object.assign(new SMTActor(), { id: "hero", name: "Hero", items: [], effects: [], getActiveTokens: () => [],
    system: { hp: { value: 100, max: 100 }, mp: { value: 20, max: 30 }, fatePoints: { value: 3 }, ailment: "none", deathAilment: false,
      actionLedger: {}, useLedger: {}, affinities: { phys: "normal", mind: "normal" }, categoryAffinities: {}, physicalResistance: 0, magicalResistance: 0 } });
  a.update = async changes => { for (const [path, value] of Object.entries(changes)) { let o = a; const keys = path.split("."); for (const k of keys.slice(0, -1)) o = o[k] ??= {}; if (value === globalThis._del) delete o[keys.at(-1)]; else o[keys.at(-1)] = value; } };
  game.actors.set(a.id, a); return a;
}
await check("p96 rejected limited skill changes no action/cost", async () => {
  const a = actor(); game.combat = { started: true, round: 1, turn: 0, combatant: { actor: a } };
  const skill = { name: "Dragon Eye", type: "skill", system: { cost: { resource: "mp", value: 3 }, useLimit: { period: "round", count: 1 } } };
  a.system.useLedger["round:dragon eye"] = 1; a.items.push(skill);
  assert.equal(await a.spendAction({ skill, grants: 4 }), false);
  assert.deepEqual(a.system.actionLedger, {}); assert.equal(a.system.mp.value, 20);
});
await check("p63 insufficient MP changes nothing", async () => {
  const a = actor(); game.combat = { started: true, round: 1, turn: 0, combatant: { actor: a } };
  const before = structuredClone(a.system);
  assert.equal(await a.spendAction({ skill: { name: "Spell", system: { cost: { resource: "mp", value: 21 } } } }), false);
  assert.deepEqual(a.system, before);
});
await check("p72 support reserves the later action", async () => {
  const a = actor(); game.combat = { started: true, round: 1, turn: 0, combatant: { actor: { id: "other" } } };
  assert.equal(await a.spendAction({ support: true }), true);
  game.combat.turn = 1; game.combat.combatant.actor = a;
  assert.equal(await a.spendAction(), false);
});
for (const ailment of SMT.cannotActAilments) await check(`p66 ${ailment} prevents actions`, async () => {
  const a = actor(); game.combat = null; a.system.ailment = ailment;
  assert.equal(await a.spendAction(), false);
});
await check("p67 death prevents actions", async () => { const a = actor(); a.system.hp.value = 0; assert.equal(await a.spendAction(), false); });
await check("p103 Mana Drain leaves HP intact", async () => {
  const target = actor(), attacker = actor(); attacker.id = "caster"; attacker.system.mp.value = 0;
  await target.applyDamage({ rawPower: 12, element: "mind", isPhysical: false, isCritical: false, attacker, drains: { hp: false, mp: true } });
  assert.equal(target.system.hp.value, 100); assert.equal(target.system.mp.value, 8); assert.equal(attacker.system.mp.value, 12);
});
await check("p66 Freeze suppresses Phys Null", async () => {
  const target = actor(); target.system.ailment = "freeze"; target.system.affinities.phys = "null";
  await target.applyDamage({ rawPower: 12, element: "phys", isPhysical: true, isCritical: false });
  assert.equal(target.system.hp.value, 88);
});
await check("p66 Poison halves final outgoing damage", async () => {
  const target = actor(), attacker = actor(); attacker.system.ailment = "poison"; target.system.physicalResistance = 3;
  await target.applyDamage({ rawPower: 12, element: "phys", isPhysical: true, isCritical: false, attacker });
  assert.equal(target.system.hp.value, 96);
});
await check("p100 Dia cannot resurrect, Recarm restores exactly power", async () => {
  const healer = actor(), target = actor(); target.system.hp.value = 0; target.system.deathAilment = true;
  game.user.targets = new Set([{ actor: target, document: { uuid: "target" } }]);
  healer.rollPower = async () => ({ total: 35 });
  const skill = Object.assign(new SMTItem(), { name: "Synthetic recovery", system: { targets: "1", power: 10, curesAilment: "none" } });
  await skill._heal(healer); assert.equal(target.system.hp.value, 0);
  skill.system.revive = true; await skill._heal(healer);
  assert.equal(target.system.hp.value, 35); assert.equal(target.system.deathAilment, false);
});
await check("p96 duplicate ordinary limited skills do not multiply use budget", async () => {
  const a = actor(); const skill = { name: "Limited spell", type: "skill", system: { useLimit: { period: "combat", count: 1 } } }; a.items = [skill, skill];
  a.system.useLedger["combat:limited spell"] = 1; assert.equal(await a.spendSkillUse(skill), false);
});
await check("p59 mitigation precedes Endure and drain settlement", async () => {
  const target = actor(), attacker = actor(); target.system.hp.value = 10; target.system.hasEndurePassive = true;
  attacker.id = "drainer"; attacker.system.hp.value = 1;
  foundry.utils.escapeHTML = s => s;
  foundry.applications.api = { DialogV2: { wait: async () => [2] } };
  await target.applyDamage({ rawPower: 30, element: "phys", isPhysical: true, isCritical: false, attacker, drains: { hp: true, mp: false } });
  assert.equal(target.system.hp.value, 3); assert.equal(target.system.fatePoints.value, 1); assert.equal(target.system.endureUsed, undefined); assert.equal(attacker.system.hp.value, 8);
  delete foundry.applications.api;
});
await check("canceling attack planning spends no action, MP or Fate", async () => {
  const a=actor(); a.system.magicTN=110; game.combat={started:true,round:1,turn:0,combatant:{actor:a}};
  game.user.targets=new Set([{actor:actor(),document:{uuid:'target'}}]);
  foundry.applications.api={DialogV2:{prompt:async()=>null}};
  const skill=Object.assign(new SMTItem(),{id:'spell',name:'Synthetic spell',type:'skill',parent:a,system:{skillType:'spell',checkStat:'magic',cost:{resource:'mp',value:3},targets:'1',power:10,element:'fire'}});
  await skill.use(); assert.equal(a.system.mp.value,20);assert.equal(a.system.fatePoints.value,3);assert.deepEqual(a.system.actionLedger,{});
  delete foundry.applications.api;game.combat=null;
});
await check("p67 instant death sets HP to zero", async () => {
  const { inflictAilment } = await import("../module/helpers/combat.mjs"); const a = actor();
  await inflictAilment(a,"death"); assert.equal(a.system.hp.value,0);assert.equal(a.system.deathAilment,true);
});
await check("p65 reflected damage settles Fate and Death on the attacker", async () => {
  const target=actor(),attacker=actor();target.system.affinities.phys='repel';attacker.system.hp.value=5;attacker.system.hasEndurePassive=true;
  foundry.applications.api={DialogV2:{wait:async()=>[2]}};
  await target.applyDamage({rawPower:12,element:'phys',isPhysical:true,isCritical:false,attacker});
  assert.equal(attacker.system.hp.value,2);assert.equal(attacker.system.fatePoints.value,1);assert.equal(attacker.system.endureUsed,undefined);
  delete foundry.applications.api;
  attacker.system.hasEndurePassive=false;
  await target.applyDamage({rawPower:12,element:'phys',isPhysical:true,isCritical:false,attacker});
  assert.equal(attacker.system.hp.value,0);assert.equal(attacker.system.deathAilment,true);
});
await check("p59 immediate check Fate resolves before Curse or other consequences", async () => {
  const a=actor();let dice=[100,20],choices=['reroll','accept'];
  globalThis.Roll=class {async evaluate(){this.total=dice.shift();return this;}};
  foundry.applications.api={DialogV2:{wait:async()=>choices.shift()}};
  const check=await a.rollPercentile(50,"Dodge");
  assert.equal(check.isSuccess,true);assert.equal(a.system.curseAilment,undefined);assert.equal(a.system.fatePoints.value,2);
  delete foundry.applications.api;
});
await check("p69 only PCs and Bosses may spend Fate", async () => {
  const {canUseFate}=await import('../module/helpers/fate.mjs');const a=actor();a.type='demon';
  assert.equal(canUseFate(a),false);a.system.isBoss=true;assert.equal(canUseFate(a),true);a.system.isBoss=false;
  game.settings={get:()=>({memberIds:[a.id]})};assert.equal(canUseFate(a),true);delete game.settings;
});
await check("p59 optional fixed power replaces the power roll with five", async () => {
  const a=actor();a.type='demon';a.hasPlayerOwner=false;game.settings={get:()=>"npc"};
  globalThis.Roll=class { constructor(formula){this.formula=formula;} async evaluate(){this.total=this.formula==='5'?5:17;return this;} };
  assert.equal((await a.rollPower(10,3,"Power",false,"1d10",1,1)).total,18);
  a.hasPlayerOwner=true;assert.equal((await a.rollPower(10,3)).total,30);
  delete game.settings;
});
await check("p53 fractional reduction at one HP causes Death", async () => {
  const a=actor();a.system.hp.value=1;
  await a.applyDamage({rawPower:0,element:'light',isPhysical:false,isCritical:false,fractional:{kind:'half'},fpImmune:true});
  assert.equal(a.system.hp.value,0);assert.equal(a.system.deathAilment,true);
});
await check("Foundry merge semantics: action and use ledgers actually clear", async () => {
  const a=actor();a.system.actionLedger={key:'1:0',spent:1};a.system.useLedger={'round:dragon eye':1,'scenario:fortune':1};
  a.system.level=20;
  a.update=async(changes,options={})=>{
    // Foundry expands dotted updates before merging: recursive:false replaces
    // the whole system subtree, not just the leaf ObjectField.
    if(options.recursive===false)a.system={};
    for(const[path,value]of Object.entries(changes)){
      const parts=path.split('.').slice(1),leaf=parts.pop();let target=a.system;
      for(const key of parts)target=target[key]??={};
      if(leaf.startsWith('-='))delete target[leaf.slice(2)];
      else if(value===globalThis._del)delete target[leaf];
      else target[leaf]=typeof value==='object'?{...target[leaf],...value}:value;
    }
  };
  await a.clearActionBudget();assert.deepEqual(a.system.actionLedger,{});
  assert.equal(a.system.level,20);assert.equal(a.system.useLedger['scenario:fortune'],1);
  await a.clearUseLimits('round');assert.deepEqual(a.system.useLedger,{'scenario:fortune':1});assert.equal(a.system.level,20);
});
await check("a different combat never reuses the same round-turn action budget", async () => {
  const a=actor();game.combat={id:'first',started:true,round:1,turn:0,combatant:{actor:a}};
  assert.equal(await a.spendAction(),true);game.combat.id='second';assert.equal(await a.spendAction(),true);game.combat=null;
});
await check("GM adjudication can apply direct HP reduction through an absolute affinity", async () => {
  const a=actor();a.system.affinities.light='null';foundry.applications.api={DialogV2:{wait:async()=> 'apply'}};
  await a.applyDamage({rawPower:0,element:'light',isPhysical:false,isCritical:false,fractional:{kind:'half'},fpImmune:true,skillName:'Synthetic fraction'});
  assert.equal(a.system.hp.value,50);delete foundry.applications.api;
});
// p.58: "you die after using the skill". Paying the last HP holds the action in flight
// in the same write, and the hold is released once the use is over.
await check("p58 a skill paid with the last HP is held in flight until its use ends", async () => {
  const a=actor(); a.system.hp.value=5; a.system.strengthTN=60; a.flags={};
  a.getFlag=(_s,k)=>a.flags?.["smt-rpg"]?.[k]; a.setFlag=async(s,k,v)=>a.update({[`flags.${s}.${k}`]:v});
  game.combat={id:'c',started:true,round:1,turn:0,combatant:{actor:a}};
  game.user.targets=new Set([{actor:actor(),document:{uuid:'target'}}]);
  const writes=[]; const update=a.update; a.update=async d=>{writes.push(structuredClone(d)); return update(d);};
  const skill=Object.assign(new SMTItem(),{id:'lunge',name:'Synthetic lunge',type:'skill',parent:a,system:{skillType:'physical',checkStat:'strength',cost:{resource:'hp',value:5},targets:'1',power:10,element:'phys'}});
  try { await skill.use(); } catch { /* the check card needs more of Foundry than this harness has */ }
  const paid=writes.find(d=>d['system.hp.value']===0);
  const hold=Object.keys(paid??{}).find(k=>k.startsWith('flags.smt-rpg.actionsInFlight.'));
  assert.deepEqual(paid?.[hold],{turn:'c:1:0',lethal:true});
  assert.deepEqual(a.getFlag('smt-rpg','actionsInFlight'),{});
  game.combat=null;game.user.targets=new Set();
});
// A power roll tied to a turn (p.59) charges no Fate for a reroll answered after that
// turn passed, and comes back expired without a card.
await check("a power roll's Fate answered after its turn passed is not charged", async () => {
  const a=actor();a.system.fatePoints.value=3;
  game.combat={id:"c",started:true,round:1,turn:0,combatant:{actor:a}};
  globalThis.Roll=class { constructor(formula){this.formula=formula;} async evaluate(){this.total=4;return this;} };
  foundry.applications.api={DialogV2:{wait:async()=>{game.combat.turn=1;return "reroll";}}};
  const posted=[];const create=ChatMessage.create;ChatMessage.create=async d=>{posted.push(d);return create(d);};
  try{
    const power=await a.rollPower(10,0,"Power",false,"",1,1,{validity:{turnKey:"c:1:0"}});
    assert.deepEqual([power.expired,a.system.fatePoints.value,posted.length],[true,3,0]);
  }finally{delete foundry.applications.api;ChatMessage.create=create;game.combat=null;}
});
// A one-use limited skill used on its own (Once a Snake) pays only when its ledger
// write lands, and two uses started together share no remaining use.
await check("a standalone limited use whose ledger write is refused is not used", async () => {
  const a = actor(); const skill = { name: "Once a Snake", type: "skill", system: { useLimit: { period: "scenario", count: 1 } } }; a.items = [skill];
  const update = a.update; a.update = async d => { if (!("system.useLedger" in d)) return update(d); };
  assert.deepEqual([await a.spendSkillUse(skill), await a.spendSkillUse(skill), a.system.useLedger], [false, false, {}]);
});
await check("two standalone uses started together spend one remaining use once", async () => {
  const a = actor(); const skill = { name: "Once a Snake", type: "skill", system: { useLimit: { period: "scenario", count: 1 } } }; a.items = [skill];
  const update = a.update; a.update = async d => { await new Promise(r => setTimeout(r, 0)); return update(d); };
  const results = await Promise.all([a.spendSkillUse(skill), a.spendSkillUse(skill)]);
  assert.deepEqual([results.filter(Boolean).length, a.system.useLedger], [1, { "scenario:once a snake": 1 }]);
});
// p.58's hold belongs to the use that paid it: another use refused before paying
// anything (here a passive clicked meanwhile) leaves it in place.
await check("a use refused before paying leaves another action's hold in place", async () => {
  const a = actor(); a.flags = { "smt-rpg": { actionsInFlight: { other: { turn: "c:1:0", lethal: true } } } };
  a.getFlag = (_s, k) => a.flags?.["smt-rpg"]?.[k]; a.setFlag = async (s, k, v) => a.update({ [`flags.${s}.${k}`]: v });
  const passive = Object.assign(new SMTItem(), { id: "p", name: "Synthetic passive", type: "skill", parent: a, system: { skillType: "passive" } });
  await passive.use();
  assert.deepEqual(a.getFlag("smt-rpg", "actionsInFlight"), { other: { turn: "c:1:0", lethal: true } });
});
// Two actions of one actor held in flight together (p.58): each use releases only the
// hold it placed, so the fight keeps waiting for the other.
await check("two holds of one actor are each released only by the use that placed them", async () => {
  const a = actor(); a.system.hp.value = 5; a.system.strengthTN = 60; a.flags = {};
  a.getFlag = (_s, k) => k.split(".").reduce((v, p) => v?.[p], a.flags?.["smt-rpg"]); a.setFlag = async (s, k, v) => a.update({ [`flags.${s}.${k}`]: v });
  game.combat = { id: "c", started: true, round: 1, turn: 0, combatant: { actor: a }, combatants: [{ actor: a }] };
  game.user.targets = new Set([{ actor: actor(), document: { uuid: "target" } }]);
  const { actionsInFlight } = await import("../module/helpers/party.mjs");
  const skill = Object.assign(new SMTItem(), { id: "lunge", name: "Synthetic lunge", type: "skill", parent: a, system: { skillType: "physical", checkStat: "strength", cost: { resource: "hp", value: 5 }, targets: "1", power: 10, element: "phys" } });
  try {
    const other = await a.reserveAction("c:1:0", { lethal: true });
    try { await skill.use(); } catch { /* the check card needs more of Foundry than this harness has */ }
    assert.equal(a.system.hp.value, 0);
    assert.equal(await actionsInFlight(game.combat, []), true, "the use released the other action's hold");
    await a.releaseAction(other);
    assert.equal(await actionsInFlight(game.combat, []), false);
  } finally { game.combat = null; game.user.targets = new Set(); }
});
const { resolveCounterAttack, resolveLuckSmiles, combatLocks } = await import("../module/helpers/combat.mjs");
const tick = () => new Promise(r => setTimeout(r, 0));
function counterOffer({ refuse = false } = {}) {
  const defender = actor(); defender.id = "defender"; game.actors.set(defender.id, defender);
  const attacker = actor(); attacker.id = "attacker"; game.actors.set(attacker.id, attacker);
  let strikes = 0; defender.spendAction = async () => { strikes++; return false; };
  globalThis.fromUuidSync = uuid => uuid === "attacker" ? { object: { actor: attacker, document: { uuid } } } : null;
  const message = { id: "offer", flags: { counterData: { defenderTokenUuid: "defender", attackerTokenUuid: "attacker", effectId: "counter", damageMultiplier: 1, parentCheckId: null, resolved: false } },
    getFlag(_s, k) { return this.flags[k]; },
    async setFlag(_s, k, v) { await tick(); if (!refuse) this.flags[k] = v; } };
  return { message, strikes: () => strikes };
}
await check("one counter offer starts one strike when two clicks land together", async () => {
  const { message, strikes } = counterOffer();
  try { await Promise.all([resolveCounterAttack(message), resolveCounterAttack(message)]); }
  finally { globalThis.fromUuidSync = () => null; }
  assert.equal(strikes(), 1);
});
await check("a counter offer whose claim is refused starts no strike", async () => {
  const { message, strikes } = counterOffer({ refuse: true });
  try { await resolveCounterAttack(message); } finally { globalThis.fromUuidSync = () => null; }
  assert.equal(strikes(), 0);
});
function luckCard(id, target) {
  return { id, flags: { attackData: { skillName: "Strike", targets: [{ targetTokenUuid: target.id, resolved: false }] } },
    getFlag(_s, k) { return this.flags[k]; },
    async update(d) { await tick(); this.flags.attackData = d["flags.smt-rpg.attackData"]; } };
}
function lucky() {
  const t = actor(); t.id = "lucky"; game.actors.set(t.id, t);
  t.items = [{ type: "skill", name: "Luck Smiles", system: { skillType: "passive", passiveEffect: "luckSmiles" } }];
  return t;
}
await check("Luck Smiles whose use debit is refused nullifies nothing", async () => {
  const t = lucky(); const update = t.update; t.update = async d => { if (!("system.useLedger" in d)) return update(d); };
  const card = luckCard("card", t);
  await resolveLuckSmiles(card, 0);
  assert.deepEqual([card.flags.attackData.targets[0].resolved, t.system.useLedger], [false, {}]);
});
await check("Luck Smiles waits out an attack row already resolving", async () => {
  const t = lucky(); const card = luckCard("busy", t);
  combatLocks.add("busy:0");
  try { await resolveLuckSmiles(card, 0); } finally { combatLocks.delete("busy:0"); }
  assert.deepEqual([card.flags.attackData.targets[0].resolved, t.system.useLedger], [false, {}]);
});
await check("two Luck Smiles started together spend one allowance once", async () => {
  const t = lucky(); const update = t.update; t.update = async d => { await tick(); return update(d); };
  const first = luckCard("one", t), second = luckCard("two", t);
  await Promise.all([resolveLuckSmiles(first, 0), resolveLuckSmiles(second, 0)]);
  const nullified = [first, second].filter(c => c.flags.attackData.targets[0].resolved).length;
  assert.deepEqual([nullified, t.system.useLedger], [1, { "scenario:lucksmiles": 1 }]);
});
// A healing or Analyze power roll can wait on a Fate prompt. It carries its turn, and
// a turn that passed or a caster who fell meanwhile applies and reveals nothing.
await check("a healing power roll that outlives its turn or its caster heals nobody", async () => {
  for (const during of [() => { game.combat.turn = 1; }, healer => { healer.system.hp.value = 0; }]) {
    const healer = actor(), patient = actor(); patient.id = "patient"; patient.system.hp.value = 1;
    game.combat = { id: "c", started: true, round: 1, turn: 0, combatant: { actor: healer } };
    const seen = [];
    healer.rollPower = async (...args) => { seen.push(args[7]?.validity); during(healer); return { total: 20 }; };
    const skill = Object.assign(new SMTItem(), { name: "Synthetic recovery", system: { targets: "1", power: 10, curesAilment: "none", cost: { resource: "mp", value: 3 } } });
    try { await skill._heal(healer, [{ actor: patient }]); }
    finally { game.combat = null; }
    assert.deepEqual([seen, patient.system.hp.value], [[{ turnKey: "c:1:0" }], 1]);
  }
});
// Seen in play: a player's healing Fate prompt answered after the turn passed spent
// nothing and healed nobody, but said nothing either, so the player saw MP gone and no
// result. The caster is told the turn passed.
await check("a healing power roll whose Fate prompt outlived its turn says why nothing healed", async () => {
  const healer = actor(), patient = actor(); patient.id = "patient"; patient.system.hp.value = 1;
  game.combat = { id: "c", started: true, round: 1, turn: 0, combatant: { actor: healer } };
  healer.rollPower = async () => { game.combat.turn = 1; return { expired: true, total: 20 }; };
  const warned = [], prior = ui.notifications.warn;
  ui.notifications.warn = m => warned.push(m);
  const skill = Object.assign(new SMTItem(), { name: "Synthetic recovery", system: { targets: "1", power: 10, curesAilment: "none", cost: { resource: "mp", value: 3 } } });
  try { await skill._heal(healer, [{ actor: patient }]); }
  finally { game.combat = null; ui.notifications.warn = prior; }
  assert.deepEqual([patient.system.hp.value, warned], [1, ["SMT.Combat.ActionTurnPassed"]]);
});
await check("an Analyze power roll that outlives its turn reveals nothing", async () => {
  const user = actor(), foe = actor(); foe.id = "foe"; foe.name = "Foe"; foe.system.level = 1; user.system.level = 50;
  game.combat = { id: "c", started: true, round: 1, turn: 0, combatant: { actor: user } };
  const seen = [], posted = [], create = ChatMessage.create;
  ChatMessage.create = async data => { posted.push(String(data.content ?? "")); return data; };
  user.rollPower = async (...args) => { seen.push(args[7]?.validity); game.combat.turn = 1; return { total: 50 }; };
  const skill = Object.assign(new SMTItem(), { name: "Synthetic analyze", system: { targets: "1", power: 0, analyzes: true } });
  try { await skill._castAnalyze(user, [{ actor: foe }]); }
  finally { game.combat = null; ChatMessage.create = create; }
  assert.deepEqual([seen, posted.filter(c => c.includes("SMT.Analyze")).length], [[{ turnKey: "c:1:0" }], 0]);
});
console.log(`${passed} passed, ${failed} failed`); process.exitCode = failed ? 1 : 0;

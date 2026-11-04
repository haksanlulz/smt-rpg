import assert from "node:assert/strict";
import { SMT } from "../module/config.mjs";
globalThis.CONFIG = { SMT, sounds: {} };
Math.clamp = (n, a, b) => Math.min(b, Math.max(a, n));
globalThis.Actor = class {};
globalThis.Item = class {};
globalThis.game = { combat: null, messages: [], actors: new Map(), user: { isGM: true, targets: new Set() }, i18n: { localize: s => s, format: s => s } };
globalThis.ui = { notifications: { warn() {}, info() {} } };
globalThis.foundry = { utils: { deepClone: structuredClone, isEmpty: o => !Object.keys(o).length }, applications: { handlebars: { renderTemplate: async () => "" } } };
globalThis.ChatMessage = { getSpeaker: () => ({}), create: async data => ({ ...data, setFlag: async () => {} }) };
globalThis.fromUuidSync = () => null;
const { default: SMTActor } = await import("../module/documents/actor.mjs");
const { default: SMTItem } = await import("../module/documents/item.mjs");
let passed = 0, failed = 0;
async function check(name, fn) { try { await fn(); passed++; } catch (error) { failed++; console.error(name, error.message); } }
function actor() {
  const a = Object.assign(new SMTActor(), { id: "hero", name: "Hero", items: [], effects: [], getActiveTokens: () => [],
    system: { hp: { value: 100, max: 100 }, mp: { value: 20, max: 30 }, fatePoints: { value: 3 }, ailment: "none", deathAilment: false,
      actionLedger: {}, useLedger: {}, affinities: { phys: "normal", mind: "normal" }, categoryAffinities: {}, physicalResistance: 0, magicalResistance: 0 } });
  a.update = async changes => { for (const [path, value] of Object.entries(changes)) { let o = a; const keys = path.split("."); for (const k of keys.slice(0, -1)) o = o[k] ??= {}; o[keys.at(-1)] = value; } };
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
  foundry.applications.api = { DialogV2: { wait: async () => ({ index: 0, count: 2 }) } };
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
  foundry.applications.api={DialogV2:{wait:async()=>({index:0,count:2})}};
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
console.log(`${passed} passed, ${failed} failed`); process.exitCode = failed ? 1 : 0;

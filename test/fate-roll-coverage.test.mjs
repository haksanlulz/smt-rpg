import assert from 'node:assert/strict';
import {SMT} from '../module/config.mjs';
globalThis.CONFIG={SMT};
let dice=[],choices=[],messages=[];
globalThis.Roll=class {
  constructor(formula){this.formula=formula;this.dice=/d\d/.test(formula)?[{}]:[];}
  async evaluate(){this.total=this.dice.length?dice.shift():this.formula.split('+').reduce((n,s)=>n+Number(s.trim()),0);assert.notEqual(this.total,undefined,'unexpected roll');return this;}
  async toMessage(data,options={}){const payload={...data,rolls:[this]};if(options.create!==false)messages.push(payload);return payload;}
};
globalThis.game={user:{id:'gm',isGM:true},settings:{get:()=>({memberIds:[]})},i18n:{localize:k=>k,format:k=>k}};
globalThis.foundry={utils:{escapeHTML:s=>s,mergeObject:(a,b)=>({...a,...b})},applications:{api:{DialogV2:{wait:async()=>choices.shift()??'accept'}}}};
globalThis.ChatMessage={getSpeaker:({actor})=>({actor:actor?.id}),create:async data=>{messages.push(...(Array.isArray(data)?data:[data]));}};
globalThis.Combat=class{async rollInitiative(){return this;}_sortCombatants(){return 0;}};
globalThis.ui={notifications:{warn(){},info(){}}};
const actor=()=>({id:'pc',name:'PC',type:'fiend',isOwner:true,effects:[],items:[],system:{fatePoints:{value:1},hp:{value:50,max:100},endorsements:{A:2,B:1},ailment:'none'},
  async update(changes){for(const[path,value]of Object.entries(changes)){const keys=path.split('.');let at=this;for(const key of keys.slice(0,-1))at=at[key];at[keys.at(-1)]=value;}}});
const {default:SMTCombat}=await import('../module/documents/combat.mjs');
const {contributeReason}=await import('../module/helpers/reason.mjs');
const {applyPoisonDrain,rollCurseMishap,resolvePanicAction}=await import('../module/helpers/effects.mjs');
const {offerCounter}=await import('../module/helpers/combat.mjs');
let passed=0,failed=0;async function check(name,run){try{messages=[];await run();passed++;}catch(e){failed++;console.error(name,e.message);}}
await check('initiative Fate settles before initiative and chat commit',async()=>{
  const a=actor(),combat=new SMTCombat();let commits=0;
  const c={id:'c',actor:a,name:'PC',isOwner:true,initiative:null,getFlag:()=>undefined,getInitiativeRoll:()=>new Roll('1d10x10+5')};
  combat.combatants=new Map([['c',c]]);combat.combatants[Symbol.iterator]=function*(){yield* this.values();};
  combat.updateEmbeddedDocuments=async(_type,updates)=>{for(const u of updates){if('initiative'in u){assert.equal(a.system.fatePoints.value,0);c.initiative=u.initiative;commits++;}}};
  dice=[7,13];choices=['reroll'];await combat.rollInitiative(['c']);assert.equal(c.initiative,13);assert.equal(commits,1);assert.equal(messages[0].rolls[0].total,13);
});
await check('Reason contribution reroll changes EP before faction effects',async()=>{
  const a=actor();dice=[2,9];choices=['reroll'];await contributeReason(a,'A');assert.deepEqual(a.system.endorsements,{A:11,B:0});assert.equal(a.system.fatePoints.value,0);
});
await check('p59 fixed power also replaces the p63 initiative power roll, without spending Fate',async()=>{
  const a=actor();a.system.agilityTotal=3;const combat=new SMTCombat();const c={id:'fixed',actor:a,name:'PC',isOwner:true,initiative:null,getFlag:()=>undefined,getInitiativeRoll:()=>new Roll('1d10x10+3')};
  combat.combatants=new Map([['fixed',c]]);combat.combatants[Symbol.iterator]=function*(){yield* this.values();};combat.updateEmbeddedDocuments=async(_type,updates)=>{for(const u of updates)if('initiative'in u)c.initiative=u.initiative;};
  const old=game.settings.get;game.settings.get=(_s,k)=>k==='fixedPowerMode'?'all':{};dice=[2,9];choices=['reroll'];
  try{await combat.rollInitiative(['fixed']);assert.equal(c.initiative,8);assert.equal(a.system.fatePoints.value,1);assert.deepEqual(dice,[2,9]);}finally{game.settings.get=old;}
});
await check('initiative tie die can spend Fate independently of the main roll',async()=>{
  const a=actor(),b=actor();b.id='other';b.system.fatePoints.value=0;const combat=new SMTCombat();
  const row=(id,owner)=>({id,actor:owner,name:id,isOwner:true,initiative:null,flags:[],getFlag(){return this.flags;},getInitiativeRoll:()=>new Roll('1d10x10+5')});
  const first=row('a',a),second=row('b',b);combat.combatants=new Map([['a',first],['b',second]]);combat.combatants[Symbol.iterator]=function*(){yield* this.values();};
  combat.updateEmbeddedDocuments=async(_type,updates)=>{for(const u of updates){const c=combat.combatants.get(u._id);if('initiative'in u)c.initiative=u.initiative;else c.flags=u['flags.smt-rpg.initiativeTieBreak'];}};
  dice=[7,7,2,9,3];choices=['accept','reroll'];await combat.rollInitiative(['a','b']);assert.deepEqual(first.flags,[9]);assert.deepEqual(second.flags,[3]);assert.equal(a.system.fatePoints.value,0);
});
await check('Poison reroll precedes direct HP loss',async()=>{
  const a=actor();a.system.ailment='poison';dice=[10,1];choices=['reroll'];await applyPoisonDrain(a);assert.equal(a.system.hp.value,49);assert.equal(a.system.fatePoints.value,0);
});
await check('Curse chance reroll precedes mishap notice',async()=>{
  const a=actor();a.system.curseAilment=true;dice=[1,80];choices=['reroll'];assert.equal(await rollCurseMishap(a),false);assert.equal(a.system.fatePoints.value,0);
});
await check('Panic chance reroll may preserve the intended action',async()=>{
  const a=actor();a.system.ailment='panic';dice=[1,80];choices=['reroll'];assert.equal(await resolvePanicAction(a),false);assert.equal(a.system.fatePoints.value,0);
});
await check('Panic table reroll settles before inflicting Sleep',async()=>{
  const a=actor();a.system.ailment='panic';dice=[1,7,3];choices=['accept','reroll'];assert.equal(await resolvePanicAction(a),true);assert.equal(a.system.ailment,'panic');assert.equal(a.system.fatePoints.value,0);
});
await check('Counter skill proc offers its owner a reroll',async()=>{
  const a=actor();a.items=[{type:'skill',system:{skillType:'passive',passiveEffect:'counter'}}];dice=[90,80];choices=['reroll'];
  assert.equal(await offerCounter({attacker:actor(),defender:a,element:'phys'}),false);assert.equal(a.system.fatePoints.value,0);
});
// An attack's counterattack offer lapses when its fight ends. A fight ended while the
// defender is choosing Halve Damage offers no Counter roll once the hit lands, so no
// new offer holds the attacker.
await check('no counterattack is offered for an attack whose fight has ended',async()=>{
  const a=actor();a.items=[{type:'skill',system:{skillType:'passive',passiveEffect:'counter'}}];
  const parent={getFlag:()=>({sequence:{closeWhenSettled:true}})};
  game.messages={get:id=>id==='chk'?parent:null};
  dice=[10];choices=[];
  try{assert.equal(await offerCounter({attacker:actor(),defender:a,element:'phys',parentCheckId:'chk'}),false);}
  finally{delete game.messages;}
  assert.deepEqual(dice,[10],'no Counter roll is made');
  assert.equal(messages.length,0);
});
// The fight can end while the defender is still answering the Counter roll's Fate
// prompt: the offer has lapsed, so a reroll asked for then is not charged.
await check('a Counter reroll answered after the fight ended spends no Fate',async()=>{
  const a=actor();a.items=[{type:'skill',system:{skillType:'passive',passiveEffect:'counter'}}];
  const sequence={closeWhenSettled:false};const parent={getFlag:()=>({sequence})};
  game.messages={get:id=>id==='chk'?parent:null};
  const wait=foundry.applications.api.DialogV2.wait;
  foundry.applications.api.DialogV2.wait=async()=>{sequence.closeWhenSettled=true;return 'reroll';};
  dice=[90,10];
  try{assert.equal(await offerCounter({attacker:actor(),defender:a,element:'phys',parentCheckId:'chk'}),false);}
  finally{delete game.messages;foundry.applications.api.DialogV2.wait=wait;}
  assert.equal(a.system.fatePoints.value,1);
  assert.equal(messages.length,0);
});
console.log(`${passed} passed, ${failed} failed`);process.exitCode=failed?1:0;

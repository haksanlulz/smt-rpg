import assert from 'node:assert/strict';
import {SMT} from '../module/config.mjs';
globalThis.CONFIG={SMT,sounds:{}};
globalThis.Actor=class{};globalThis.Combat=class{_sortCombatants(){return 0;}};
let mode='none',draws=0,party=[],messages=[];
globalThis.game={user:{isGM:true},settings:{get:(_s,k)=>k==='fixedPowerMode'?mode:k==='partyState'?{memberIds:party}:undefined},i18n:{localize:k=>k,format:k=>k}};
globalThis.foundry={utils:{escapeHTML:s=>s,mergeObject:(a,b)=>({...a,...b})},applications:{handlebars:{renderTemplate:async()=>''}}};
globalThis.ChatMessage={getSpeaker:()=>({}),create:async data=>messages.push(data)};
globalThis.Roll=class{
 constructor(formula,data={}){this.formula=formula.replace(/@agilityTotal/g,String(data.agilityTotal));this.dice=[...this.formula.matchAll(/\d+d\d+(?:x\d+)?/g)];}
 async evaluate(){this.total=this.formula.replace(/\d+d\d+(?:x\d+)?/g,()=>{draws++;return '2';}).split('+').reduce((n,s)=>n+Number(s.trim()),0);assert.ok(Number.isFinite(this.total));return this;}
 async toMessage(data){return{...data,rolls:[this]};}
};
const {default:SMTActor}=await import('../module/documents/actor.mjs');
const {default:SMTCombat}=await import('../module/documents/combat.mjs');
const {fixedPowerFormula}=await import('../module/helpers/power.mjs');
let passed=0,failed=0;async function check(name,f){try{draws=0;messages=[];await f();passed++;}catch(e){failed++;console.error(name,e.message);}}
function actor({id='pc',type='fiend',owner=false,initialized=false,boss=false}={}){return Object.assign(new SMTActor(),{id,type,name:id,hasPlayerOwner:owner,system:{isBoss:boss,fatePoints:{value:0},agilityTotal:3},getFlag:(_s,k)=>k==='characterInitialized'&&initialized,getRollData:()=>({agilityTotal:3})});}
async function initiative(a,formula='1d10x10 + 3'){
 const c={id:'c',actor:a,isOwner:true,name:a.name,initiative:null,getFlag:()=>[],getInitiativeRoll:()=>new Roll(formula,a.getRollData())};
 const combat=new SMTCombat();combat.combatants=new Map([['c',c]]);combat.combatants[Symbol.iterator]=function*(){yield* this.values();};combat.updateEmbeddedDocuments=async(_t,updates)=>{for(const u of updates)if('initiative'in u)c.initiative=u.initiative;};
 await combat.rollInitiative(['c']);return c.initiative;
}
for(const choice of ['none','npc','all'])for(const row of [
 {id:'owned',type:'demon',owner:true,pc:true},{id:'fiend',type:'fiend',pc:true},{id:'human',type:'human',pc:true},
 {id:'created',type:'demon',initialized:true,pc:true},{id:'roster',type:'demon',pc:true},
 {id:'enemy',type:'demon',pc:false},{id:'boss',type:'demon',boss:true,pc:false}
])await check(`p59 ${choice} respects ${row.id} PC/NPC identity for initiative and power`,async()=>{
 mode=choice;party=['roster'];const a=actor(row),fixed=choice==='all'||(choice==='npc'&&!row.pc),die=fixed?5:2;
 assert.equal(await initiative(a),3+die);assert.equal((await a.rollPower(11)).total,11+die);assert.equal(draws,fixed?0:2);
});
await check('p71 fixed main power preserves the separate ambush bonus die',async()=>{
 mode='all';party=[];assert.equal(await initiative(actor(),'1d10x10 + 1d10 + @agilityTotal'),10);assert.equal(draws,1);
});
await check('p71 fixed mode preserves flat back-attacked Agility without drawing a die',async()=>{
 mode='all';assert.equal(await initiative(actor(),'@agilityTotal'),3);assert.equal(draws,0);
});
// p.59 "do not roll any dice": fixedPowerDice whole (default) or each die counts as 5.
await check('p59 fixedPowerDice: whole roll is 5 by default; each die 5 under each',async()=>{
 assert.equal(fixedPowerFormula('1d10'),'5');assert.equal(fixedPowerFormula('1d10','whole'),'5');
 assert.equal(fixedPowerFormula('1d10','each'),'10');assert.equal(fixedPowerFormula('2d10 + 1d10','each'),'20');
 assert.equal(fixedPowerFormula('','each'),'5');
 mode='all';assert.equal((await actor().rollPower(11,0,'x',false,'1d10')).total,16);assert.equal(draws,0);
});
console.log(`${passed} passed, ${failed} failed`);process.exitCode=failed?1:0;

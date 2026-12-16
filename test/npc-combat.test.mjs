import assert from 'node:assert/strict';
import {SMT} from '../module/config.mjs';
globalThis.CONFIG={SMT};
globalThis.game={i18n:{localize:k=>k,format:k=>k}};
globalThis.foundry={utils:{mergeObject:(a,b)=>({...a,...b}),escapeHTML:s=>s}};
globalThis.ChatMessage={getSpeaker:()=>({}),create:async()=>{}};
globalThis.Combat=class{async rollInitiative(){return this;}_sortCombatants(a,b){return a.name.localeCompare(b.name);}};
let rolls=[5,5,3,8];globalThis.Roll=class{async evaluate(){this.total=rolls.shift();if(this.total===undefined)throw Error('Unexpected die');return this;}};
const {default:SMTCombat}=await import('../module/documents/combat.mjs');
const {npcActionPlan,takeNPCAction}=await import('../module/helpers/npc-actions.mjs');
let passed=0,failed=0;async function check(name,f){try{await f();passed++;}catch(e){failed++;console.error(name,e.message);}}
await check('p63 repeated initiative ties reroll rather than alphabetical order',async()=>{
  const fixedInitiative=()=>({total:12,formula:'1d10x10',dice:[{}],async evaluate(){return this;},async toMessage(){return{};}});
  const a={id:'a',name:'A',isOwner:true,getInitiativeRoll:fixedInitiative,initiative:12,flags:{'smt-rpg':{}},getFlag:(s,k)=>a.flags[s]?.[k]},b={id:'b',name:'Z',isOwner:true,getInitiativeRoll:fixedInitiative,initiative:12,flags:{'smt-rpg':{}},getFlag:(s,k)=>b.flags[s]?.[k]};
  const c=new SMTCombat();c.combatants=new Map([['a',a],['b',b]]);c.combatants[Symbol.iterator]=function*(){yield* this.values();};
  c.updateEmbeddedDocuments=async(type,updates)=>{for(const u of updates){const v=c.combatants.get(u._id);if('initiative'in u)v.initiative=u.initiative;else v.flags['smt-rpg'].initiativeTieBreak=u['flags.smt-rpg.initiativeTieBreak'];}};
  await c.rollInitiative(['a','b']);assert.equal(c._sortCombatants(a,b)>0,true);assert.equal(rolls.length,0);
});
await check('p63 encounter batch can resolve initiative ties without rerolling main totals',async()=>{
  rolls=[4,4,1,9];
  const row=(id,old)=>({id,name:id,isOwner:true,initiative:12,flags:{'smt-rpg':{initiativeTieBreak:[old]}},getFlag(s,k){return this.flags[s]?.[k];}});
  const a=row('a',9),b=row('b',1),combat=new SMTCombat();combat.combatants=new Map([['a',a],['b',b]]);combat.combatants[Symbol.iterator]=function*(){yield* this.values();};
  combat.updateEmbeddedDocuments=async(_t,updates)=>{for(const u of updates){assert.equal('initiative'in u,false,'must retain completed main rolls');combat.combatants.get(u._id).flags['smt-rpg'].initiativeTieBreak=u['flags.smt-rpg.initiativeTieBreak'];}};
  await combat.resolveInitiativeTies(['a','b']);assert.deepEqual(a.getFlag('smt-rpg','initiativeTieBreak'),[4,1]);assert.deepEqual(b.getFlag('smt-rpg','initiativeTieBreak'),[4,9]);assert.equal(a.initiative,12);assert.equal(b.initiative,12);assert.equal(rolls.length,0);
});
const skill=(id,type,cost=0)=>({id,name:id,type:'skill',system:{skillType:type,power:10,cost:{resource:'mp',value:cost}}});
await check('p69 sequential skips passive and resumes printed active order',()=>{
  const actor={system:{hp:{value:100,max:100},mp:{value:50}},items:[skill('passive','passive'),skill('first','spell'),skill('second','physical-attack')]};
  assert.equal(npcActionPlan(actor,{index:0}).skillId,'first');assert.equal(npcActionPlan(actor,{index:1}).skillId,'second');
});
await check('p69 healing at halfHP and unaffordable fallback',()=>{
  const actor={system:{hp:{value:50,max:100},mp:{value:4}},items:[skill('first','spell'),skill('heal','recovery',3)]};
  assert.equal(npcActionPlan(actor,{index:0}).skillId,'heal');actor.system.mp.value=0;assert.equal(npcActionPlan(actor,{index:0}).basicStrike,true);
});
await check('p69 random9/10, passive and empty rows mean basic strike',()=>{
  const actor={system:{hp:{value:100,max:100},mp:{value:50}},items:[skill('passive','passive'),skill('attack','spell')]};
  for(const roll of [1,3,9,10])assert.equal(npcActionPlan(actor,{randomRoll:roll}).basicStrike,true);assert.equal(npcActionPlan(actor,{randomRoll:2}).skillId,'attack');
});
await check('v14 NPC action uses TokenLayer targeting and restores selection',async()=>{
  const prior={id:'prior'},own={id:'own'};const targetCalls=[];
  globalThis.game={user:{isGM:true,targets:new Set([prior])}};
  globalThis.canvas={tokens:{setTargets:ids=>targetCalls.push(ids)}};
  const heal=skill('heal','recovery');heal.use=async()=>true;
  const items=[heal];items.get=id=>items.find(i=>i.id===id);
  const actor={type:'demon',system:{hp:{value:1,max:100},mp:{value:10}},items,
    getFlag:()=>0,getActiveTokens:()=>[own],setFlag:async()=>{}};
  await takeNPCAction(actor);
  assert.deepEqual(targetCalls,[['own'],['prior']]);
});
// p.69: NPC demons use their skills "in order, starting from the top of their skill
// list". A new encounter starts the list again, so the stored position cannot carry
// over from the last fight.
await check('p69 a finished encounter restarts the NPC skill sequence',async()=>{
  const mod=await import('../module/helpers/npc-actions.mjs');
  assert.equal(typeof mod.resetNPCSequence,'function');
  const flags={npcActionIndex:2};const unset=[];
  const actor={getFlag:(_s,k)=>flags[k],unsetFlag:async(s,k)=>{unset.push(`${s}.${k}`);delete flags[k];}};
  await mod.resetNPCSequence(actor);
  assert.deepEqual(unset,['smt-rpg.npcActionIndex']);
  await mod.resetNPCSequence(actor);assert.equal(unset.length,1,'nothing to clear writes nothing');
  const {readFileSync}=await import('node:fs');
  const root=readFileSync(new URL('../smt-rpg.mjs',import.meta.url),'utf8');
  const hook=root.slice(root.indexOf('Hooks.on("deleteCombat"'));
  assert.match(hook.slice(0,hook.indexOf('\n});')),/resetNPCSequence\(actor\)/);
});
console.log(`${passed} passed, ${failed} failed`);process.exitCode=failed?1:0;

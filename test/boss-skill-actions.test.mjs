import assert from "node:assert/strict";
import { SMT } from "../module/config.mjs";
globalThis.CONFIG={SMT};globalThis.game={user:{isGM:true},combat:null,i18n:{localize:k=>k}};
const {applyCombatModifiers,bossSkillPlan,executeBossSkill}=await import("../module/helpers/boss-skills.mjs");
const {categoryAffinityOverrides}=await import("../module/helpers/passives.mjs");
let passed=0,failed=0;
async function check(name,fn){try{await fn();passed++;}catch(e){failed++;console.error(name,e.message);}}
function values(){return {affinities:{phys:'null',ice:'normal',fire:'normal',force:'normal',elec:'normal'},strengthTN:40,magicTN:60,vitalityTN:50,agilityTN:30,luckTN:30,saveTN:50,dodgeTN:20,negotiationTN:30,basePhysicalPower:10,baseMagicalPower:20};}
const effect=data=>({getFlag:(scope,key)=>key==='combatModifier'?data:null});
await check('p152 Magic Null grants the Magic category without changing elements',async()=>{
  assert.deepEqual(categoryAffinityOverrides([{name:'Magic Null',system:{skillType:'passive'}}],SMT.passiveEffects),{magic:'null'});
});
await check('p105 Foul Union raises every TN and both powers by each member',async()=>{
  const system=values();applyCombatModifiers(system,[effect({allTN:30,power:30})]);
  assert.equal(system.strengthTN,70);assert.equal(system.saveTN,80);assert.equal(system.negotiationTN,60);assert.equal(system.basePhysicalPower,40);assert.equal(system.baseMagicalPower,50);
});
await check('p105 Aurora cycles the exact four weaknesses and repels only the other Magic elements',async()=>{
  for(let i=0;i<4;i++){const system=values();system.affinities.light='null';system.affinities.dark='null';system.affinities.almighty='strong';const phys=system.affinities.phys;applyCombatModifiers(system,[effect({aurora:i})]);for(const key of ['ice','fire','force','elec'])assert.equal(system.affinities[key],key===SMT.auroraElements[i]?'weak':'repel');assert.equal(system.affinities.phys,phys,'"Repel Magic except" leaves Phys as printed');assert.equal(system.affinities.almighty,'strong');assert.equal(system.affinities.light,'null');assert.equal(system.affinities.dark,'null');}
});
await check('p104 Bael applies Phys weakness independently of existing immunity',async()=>{
  const system=values();applyCombatModifiers(system,[effect({weakPhys:true})]);assert.equal(system.affinities.phys,'weak');
});
await check('p105 Foul Union combines surviving pools and removes consumed combat tokens',async()=>{
  const writes=[],effects=[],deleted=[];
  const actor={name:'Specter',system:{hp:{value:20},mp:{value:10}},effects:[],update:async p=>{writes.push(p);for(const[k,v]of Object.entries(p)){let t=actor;const a=k.split('.');for(const s of a.slice(0,-1))t=t[s]??={};t[a.at(-1)]=v;}},createEmbeddedDocuments:async(t,p)=>{effects.push(...p);return p;}};
  const other={name:'Specter (Normal)',system:{hp:{value:30},mp:{value:7}}};
  const source={id:'one',uuid:'Scene.test.Token.one',actor,disposition:-1};
  const scene={tokens:[source,{id:'two',actor:other,disposition:-1},{id:'dead',actor:{name:'Specter',system:{hp:{value:0}}},disposition:-1}],deleteEmbeddedDocuments:async(t,ids)=>{deleted.push(...ids);scene.tokens=scene.tokens.filter(x=>!ids.includes(x.id));}};
  actor.token=source;source.parent=scene;globalThis.canvas={scene};
  const plan=await bossSkillPlan(actor,'Foul Union');assert.equal(plan.parts.length,2);await executeBossSkill(plan);
  assert.equal(writes.find(w=>w['system.hp.value'])['system.hp.value'],50);assert.equal(writes.find(w=>w['system.mp.value'])['system.mp.value'],17);assert.deepEqual(deleted,['two']);assert.equal(effects[0].flags['smt-rpg'].combatModifier.allTN,20);
});
await check('p105 Replicate refuses a fourth maintained copy before spending',async()=>{
  const source={id:'boss',uuid:'Scene.test.Token.boss',disposition:-1};
  const actor={token:source,system:{hp:{value:10}},effects:[]};source.actor=actor;
  const scene={tokens:[source,...[1,2,3].map(i=>({actor:{system:{hp:{value:1}}},getFlag:(s,k)=>k==='summoner'?source.uuid:'replicate'}))]};source.parent=scene;globalThis.canvas={scene};
  source.getFlag=()=>null;assert.equal((await bossSkillPlan(actor,'Replicate')).blocked,true);
});
await check('p105 Foul Union survives actual document preUpdate old-max clamp',async()=>{
  globalThis.Actor=class{async _preUpdate(){return true;}};Math.clamp=(n,a,b)=>Math.min(b,Math.max(a,n));
  globalThis.foundry={utils:{getProperty:(o,p)=>p.split('.').reduce((v,k)=>v?.[k],o),setProperty:(o,p,v)=>{let t=o;const a=p.split('.');for(const k of a.slice(0,-1))t=t[k]??={};t[a.at(-1)]=v;}}};
  const {default:SMTActor}=await import('../module/documents/actor.mjs');
  const a=Object.assign(new SMTActor(),{type:'demon',system:{hp:{value:20,max:30},mp:{value:10,max:10}},createEmbeddedDocuments:async(_t,p)=>p});
  a.update=async data=>{const nested={};for(const[k,v]of Object.entries(data))foundry.utils.setProperty(nested,k,v);await a._preUpdate(nested,{},null);for(const r of['hp','mp']){if(nested.system[r]?.value!==undefined)a.system[r].value=nested.system[r].value;if(nested.system[`${r}MaxOverride`]!==undefined)a.system[`${r}MaxOverride`]=nested.system[`${r}MaxOverride`];if(nested.system[`${r}MaxOverride`])a.system[r].max=nested.system[`${r}MaxOverride`];}};
  await executeBossSkill({key:'foul union',actor:a,source:{id:'one'},parts:[{id:'one',actor:a},{id:'two',actor:{system:{hp:{value:30},mp:{value:7}}}}],scene:{deleteEmbeddedDocuments:async()=>[]}});
  assert.equal(a.system.hp.value,50);assert.equal(a.system.mp.value,17);
});
await check('p105 summoned combatants receive initiative immediately',async()=>{
  let initialized=[];const a={toObject:()=>({system:{hp:{value:5},mp:{value:3}}}),system:{hp:{max:5},mp:{max:3}}};
  Actor.create=async()=>({getTokenDocument:async()=>({toObject:()=>({actorId:'copy'})})});
  game.combat={started:true,createEmbeddedDocuments:async()=>[{id:'summoned'}],rollInitiative:async ids=>{initialized=ids;}};
  await executeBossSkill({key:'replicate',actor:a,copies:1,source:{uuid:'original',x:0,y:0,disposition:-1},scene:{id:'s',grid:{size:100},width:1000,createEmbeddedDocuments:async()=>[{id:'token',actorId:'copy'}]}});
  assert.deepEqual(initialized,['summoned']);game.combat=null;
});
await check('refused summon token rolls back the newly created actor',async()=>{
  let removed=false;Actor.create=async()=>({getTokenDocument:async()=>({toObject:()=>({actorId:'copy'})}),delete:async()=>{removed=true;}});
  globalThis.ui={notifications:{warn(){}}};game.combat=null;
  const actor={toObject:()=>({system:{hp:{value:5},mp:{value:3}}}),system:{hp:{max:5},mp:{max:3}}};
  const result=await executeBossSkill({key:'replicate',actor,copies:1,source:{uuid:'original',x:0,y:0,disposition:-1},scene:{id:'s',grid:{size:100},width:1000,createEmbeddedDocuments:async()=>[]}});
  assert.equal(result,false);assert.equal(removed,true);
});
console.log(`${passed} passed, ${failed} failed`);process.exitCode=failed?1:0;

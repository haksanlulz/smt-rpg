// p.114 firearm checks and p.118 firing modes through the real Shoot helper.
import assert from 'node:assert/strict';
import {SMT} from '../module/config.mjs';
import {shootWeapon} from '../module/helpers/gear.mjs';
import {advanceAttackSequence} from '../module/helpers/combat-sequence.mjs';
globalThis.CONFIG={SMT};Math.clamp=(v,a,b)=>Math.max(a,Math.min(v,b));
const messages=new Map();messages[Symbol.iterator]=function*(){yield* this.values();};
let chosenParts=1;
globalThis.game={user:{isGM:true,targets:new Set()},actors:new Map(),messages,combat:null,
  settings:{get:(_scope,key)=>key==='targetingMode'?'scene':false},i18n:{localize:k=>k,format:k=>k}};
globalThis.foundry={CONST:{TOKEN_DISPOSITIONS:{FRIENDLY:1,HOSTILE:-1}},utils:{deepClone:structuredClone},
  applications:{api:{DialogV2:{prompt:async()=>({points:0,parts:chosenParts})}}}};
globalThis.ui={notifications:{warn(){},info(){}}};
globalThis.canvas={tokens:{placeables:[]}};
globalThis.fromUuidSync=id=>canvas.tokens.placeables.find(t=>t.document.uuid===id)?.document;
globalThis.ChatMessage={getSpeaker:()=>({}),create:async data=>{const m={id:`message${messages.size}`,flags:{},...data,
  getFlag:(_scope,key)=>m.flags[key],setFlag:async(_scope,key,value)=>{m.flags[key]=value;}};messages.set(m.id,m);return m;}};
globalThis.Item=class{};const {default:SMTItem}=await import('../module/documents/item.mjs');
function fixture(mode='single',ammo=30){
  messages.clear();chosenParts=1;
  const weapon={id:'gun',type:'gear',system:{gearType:'weapon-ranged',equipped:true,fireMode:mode,burstAmmo:10,ammo:{value:ammo,max:30}},
    update:async data=>{weapon.system.ammo.value=data['system.ammo.value'];}};
  const a={id:'pc',type:'human',name:'PC',items:[weapon],effects:[],system:{strengthTotal:10,level:30,hp:{value:100,max:100},ailment:'none',rangedWeapon:{tn:160,power:45},fatePoints:{value:0}},
    checks:[],actions:0,getActiveTokens:()=>[canvas.tokens.placeables[0]],canAct:()=>true,
    spendAction:async({dryRun=false,consume=null})=>{if(dryRun)return true;if(consume&&!(await consume()))return false;a.actions++;return true;},
    rollPercentile:async tn=>{a.checks.push(tn);const m=await ChatMessage.create({});return{result:90,isSuccess:false,isCritical:false,isFumble:false,messageId:m.id};}};
  a.items.get=id=>a.items.find(i=>i.id===id);game.actors=new Map([[a.id,a]]);
  canvas.tokens.placeables=[a,...['f1','f2','f3'].map(id=>({id,system:{hp:{value:100}}}))].map((actor,i)=>{
    const token={actor,document:{uuid:actor.id,disposition:i?-1:1}};token.document.actor=actor;token.document.object=token;return token;});
  game.user.targets=new Set([canvas.tokens.placeables[1]]);return{a,weapon,targets:canvas.tokens.placeables.slice(1)};
}
let passed=0,failed=0;async function test(name,fn){try{await fn();passed++;}catch(error){failed++;console.error(name,error.message);}}
await test('Shoot keeps the numeric Agility TN and firearm power without level',async()=>{
  const {a,weapon}=fixture();const m=await shootWeapon(a,{mode:'single'}),d=m.getFlag('smt-rpg','checkData');
  assert.deepEqual(a.checks,[160]);assert.equal(d.basePower,45);assert.equal(weapon.system.ammo.value,29);assert.equal(a.actions,1);
});
await test('Shoot spends named setup once after adding it before multi-action division',async()=>{
  const {a}=fixture();a.system.rangedWeapon.tn=90;chosenParts=2;
  const setup={changes:[{value:'20'}],getFlag:(_scope,key)=>key==='concentrate'?{action:'SMT.Shoot'}:null,
    delete:async()=>{a.effects=[];}};a.effects=[setup];a.deleteEmbeddedDocuments=async(_t,ids)=>{a.effects=a.effects.filter(e=>!ids.includes(e.id));};
  const first=await shootWeapon(a,{mode:'single'});assert.deepEqual(a.checks,[55]);assert.equal(a.effects.length,0);
  const d=first.getFlag('smt-rpg','checkData');await first.setFlag('smt-rpg','checkData',{...d,resolved:true});await advanceAttackSequence(first);
  assert.deepEqual(a.checks,[55,55]);assert.equal(a.actions,1);
});
await test('two-target mode checks once, affects both selected targets and spends one round',async()=>{
  const {a,weapon,targets}=fixture('two');game.user.targets=new Set(targets.slice(0,2));
  const m=await shootWeapon(a,{mode:'two'}),d=m.getFlag('smt-rpg','checkData');assert.equal(d.targetTokenUuids.length,2);assert.equal(weapon.system.ammo.value,29);assert.equal(a.checks[0],160);
});
await test('all-foes burst spends ten rounds on every multi-action part',async()=>{
  const {a,weapon}=fixture('all');chosenParts=2;
  const first=await shootWeapon(a,{mode:'all'}),d=first.getFlag('smt-rpg','checkData');
  assert.equal(d.targetTokenUuids.length,3);assert.equal(d.originalTN,80);assert.equal(weapon.system.ammo.value,20);
  await first.setFlag('smt-rpg','checkData',{...d,resolved:true});const next=await advanceAttackSequence(first);
  assert.equal(next.getFlag('smt-rpg','checkData').sequence.part,1);assert.equal(weapon.system.ammo.value,10);assert.deepEqual(a.checks,[80,80]);assert.equal(a.actions,1);
});
await test('insufficient burst ammunition refuses before action/check',async()=>{
  const {a,weapon}=fixture('all',9);assert.equal(await shootWeapon(a,{mode:'all'}),null);assert.equal(a.actions,0);assert.equal(a.checks.length,0);assert.equal(weapon.system.ammo.value,9);
});
await test('too many manual targets refuse a two-target shot before cost',async()=>{
  const {a,weapon,targets}=fixture('two');game.user.targets=new Set(targets);assert.equal(await shootWeapon(a,{mode:'two'}),null);assert.equal(a.actions,0);assert.equal(weapon.system.ammo.value,30);
});
await test('later burst stops when remaining rounds cannot cover its cost',async()=>{
  const {a,weapon}=fixture('all',10);chosenParts=2;const first=await shootWeapon(a,{mode:'all'}),d=first.getFlag('smt-rpg','checkData');
  await first.setFlag('smt-rpg','checkData',{...d,resolved:true});assert.equal(await advanceAttackSequence(first),null);assert.equal(weapon.system.ammo.value,0);assert.equal(a.checks.length,1);
});
function grenadeFixture(){
  const {a}=fixture();a.system.agilityTN=160;a.system.agilityTotal=25;a.system.ailment='stun';
  const item=Object.assign(new SMTItem(),{id:'grenade',name:'Grenade',type:'consumable',parent:a,
    system:{consumableType:'grenade',quantity:2,attackPower:10,attackElement:'phys',attackAll:true},
    update:async data=>{item.system.quantity=data['system.quantity'];}});a.items.push(item);return{a,item};
}
await test('p66 Stun caps an attacking grenade Agility check at25',async()=>{
  const {a,item}=grenadeFixture();await item.useConsumable();assert.deepEqual(a.checks,[25]);assert.equal(item.system.quantity,1);assert.equal(a.actions,1);
});
await test('p66 capped grenade accuracy cannot authorize a multi-action',async()=>{
  const {a,item}=grenadeFixture();await item.useConsumable({parts:2});assert.deepEqual(a.checks,[]);assert.equal(item.system.quantity,2);assert.equal(a.actions,0);
});
// Planning Fate is paid in the Shoot action's own write, so a refused action keeps it.
await test('a refused Shoot action keeps its planning Fate',async()=>{
  const {a,weapon}=fixture();a.system.fatePoints={value:9,max:10};const writes=[],asked=[];
  a.update=async d=>{writes.push(d);};a.isOwner=true;
  a.spendAction=async o=>{asked.push(o);return !!o.dryRun;};
  const prompt=foundry.applications.api.DialogV2.prompt;foundry.applications.api.DialogV2.prompt=async()=>({points:1,parts:1});
  try{
    assert.equal(await shootWeapon(a,{mode:'single'}),null);
    assert.deepEqual([a.system.fatePoints.value,writes.length,weapon.system.ammo.value],[9,0,30]);
    assert.equal(asked.at(-1).fateCost,CONFIG.SMT.fate.cost);
  }finally{foundry.applications.api.DialogV2.prompt=prompt;}
});
console.log(`Shoot actions: ${passed} passed, ${failed} failed`);process.exitCode=failed?1:0;

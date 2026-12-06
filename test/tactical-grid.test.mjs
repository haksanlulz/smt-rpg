import assert from 'node:assert/strict';
import {SMT} from '../module/config.mjs';
globalThis.CONFIG={SMT};globalThis.CONST={GRID_TYPES:{SQUARE:1}};
globalThis.ui={notifications:{warn(){},info(){}}};
globalThis.game={settings:{get:()=>true},user:{isGM:true},combat:null,i18n:{localize:k=>k,format:k=>k}};
const scene={id:'map',grid:{type:1,size:100},width:2000,height:2000,tokens:[]};globalThis.canvas={scene};
const grid=await import('../module/helpers/tactical-grid.mjs').catch(()=>({}));
let passed=0,failed=0;async function check(name,f){try{await f();passed++;}catch(e){failed++;console.error(name,e.message);}}
function token(id,x,y){
  const actor={id,system:{agilityTotal:3,actionLedger:{},hp:{value:20}},canAct:()=>true,actionState:()=>({spent:0,remaining:1}),getActiveTokens:()=>[doc.object],update:async changes=>{for(const[k,v]of Object.entries(changes)){if(k==='system.actionLedger.grid')actor.system.actionLedger.grid=v;}}};
  const doc={id,uuid:`Scene.map.Token.${id}`,actor,parent:scene,x,y,width:1,height:1};doc.object={id,actor,document:doc,checkCollision:()=>false};actor.token=doc;return doc;
}
await check('p71 diagonal basic adjacency and physical three-square boundary',()=>{
  const a=token('a',0,0),near=token('b',100,100),far=token('c',200,100),p3=token('d',300,300),p4=token('e',400,0);scene.tokens=[a,near,far,p3,p4];
  assert.deepEqual(grid.validateAttackTargets(a.actor,[near.object,far.object],{kind:'basic'}),[near.object]);
  assert.deepEqual(grid.validateAttackTargets(a.actor,[p3.object,p4.object],{kind:'physical'}),[p3.object]);
});
await check('p71 magic requires map membership and unobstructed square centers',()=>{
  const a=token('a',0,0),b=token('b',1800,1800),away=token('away',100,0);away.parent={id:'other'};scene.tokens=[a,b];
  assert.deepEqual(grid.validateAttackTargets(a.actor,[b.object,away.object],{kind:'magic'}),[b.object]);
  a.object.checkCollision=(destination,options)=>{assert.equal(options.type,'sight');assert.deepEqual(options.origin,{x:50,y:50});assert.deepEqual(destination,{x:1850,y:1850});return true;};
  assert.equal(grid.validateAttackTargets(a.actor,[b.object],{kind:'magic'}).length,0);
});
await check('p71 moving reserves Agility squares and rejects occupied squares',async()=>{
  const a=token('a',0,0),b=token('b',200,0);scene.tokens=[a,b];game.combat={id:'c',started:true,round:1,turn:0,combatant:{actor:a.actor}};
  const move=(x,y=0)=>({origin:{x:0,y:0},destination:{x,y},pending:{waypoints:[{x:0,y:0},{x,y}]}});
  assert.equal(await grid.reserveGridMovement(a,move(400)),false);
  assert.equal(await grid.reserveGridMovement(a,move(200)),false);
  assert.equal(await grid.reserveGridMovement(a,move(300)),true);assert.equal(a.actor.system.actionLedger.grid.moved,3);
  assert.equal(await grid.reserveGridMovement(a,move(100)),false);
});
await check('p71 movement cannot follow an already spent ordinary action',async()=>{
  const a=token('a',0,0);scene.tokens=[a];a.actor.actionState=()=>({spent:1,remaining:0});game.combat={id:'c',started:true,round:1,turn:0,combatant:{actor:a.actor}};
  assert.equal(await grid.reserveGridMovement(a,{origin:{x:0,y:0},destination:{x:100,y:0}}),false);
});
await check('p71 double movement replaces one action and must finish before the next',async()=>{
  const a=token('a',0,0);scene.tokens=[a];let spent=0;a.actor.actionState=()=>({spent,remaining:2-spent});a.actor.spendAction=async()=>{spent++;return true;};game.combat={id:'c',started:true,round:1,turn:0,combatant:{actor:a.actor}};
  assert.equal(await grid.beginDoubleMove(a.actor),true);assert.equal(spent,1);assert.equal(grid.canTakeGridAction(a.actor),false);
  assert.equal(await grid.reserveGridMovement(a,{origin:{x:0,y:0},destination:{x:600,y:0}}),true);
  assert.equal(await grid.reserveGridMovement(a,{origin:{x:600,y:0},destination:{x:700,y:0}}),false);
  await grid.finishDoubleMove(a.actor);assert.equal(grid.canTakeGridAction(a.actor),true);
});
await check('disabled tactical mode preserves theater-of-mind targeting and movement',async()=>{
  game.settings.get=()=>false;const a=token('a',0,0),b=token('b',1500,1500);scene.tokens=[a,b];
  assert.deepEqual(grid.validateAttackTargets(a.actor,[b.object],{kind:'basic'}),[b.object]);
  assert.equal(await grid.reserveGridMovement(a,{origin:{x:0,y:0},destination:{x:1900,y:0}}),true);game.settings.get=()=>true;
});
await check('p71 off-turn movement rejected despite a remaining action',async()=>{
  const a=token('a',0,0);scene.tokens=[a];game.combat={id:'c',started:true,round:1,turn:0,combatant:{actor:{id:'other'}}};
  assert.equal(await grid.reserveGridMovement(a,{origin:{x:0,y:0},destination:{x:100,y:0}}),false);
});
await check('TokenDocument movement hook reserves legal distance and prevents over-budget move',async()=>{
  globalThis.foundry={documents:{TokenDocument:class{async _preUpdateMovement(){return true;}}}};
  const {default:SMTToken}=await import('../module/documents/token.mjs');
  const base=token('a',0,0),a=Object.assign(new SMTToken(),base);a.actor.token=a;scene.tokens=[a];
  game.combat={id:'c',started:true,round:1,turn:0,combatant:{actor:a.actor}};
  assert.equal(await a._preUpdateMovement({origin:{x:0,y:0},destination:{x:300,y:0}},{}),true);
  assert.equal(await a._preUpdateMovement({origin:{x:300,y:0},destination:{x:400,y:0}},{}),false);
});
await check('actual recovery use rejects relayed target behind a wall before spending',async()=>{
  globalThis.Item=class{};const {default:SMTItem}=await import('../module/documents/item.mjs');
  const a=token('healer',0,0),b=token('patient',300,0);a.object.checkCollision=()=>true;scene.tokens=[a,b];let spent=0;a.actor.spendAction=async()=>{spent++;return true;};
  const item=Object.assign(new SMTItem(),{name:'Synthetic heal',type:'skill',parent:a.actor,system:{skillType:'recovery',cost:{resource:'mp',value:3},targets:'1'}});
  await item.use({targetTokens:[b.object]});assert.equal(spent,0);
});
await check('grid summon spaces avoid occupied cells and report capacity',()=>{
  const small={...scene,width:200,height:100,tokens:[token('occupied',0,0)]};
  assert.deepEqual(grid.freeSummonSquares(small,{x:0,y:0},3),[{x:100,y:0}]);
});
await check('ranged distance is the explicit GM setting',()=>{
  const a=token('a',0,0),b=token('b',500,0);scene.tokens=[a,b];game.settings.get=(s,k)=>k==='tacticalGrid'?true:3;
  assert.equal(grid.validateAttackTargets(a.actor,[b.object],{kind:'ranged'}).length,0);
  game.settings.get=(s,k)=>k==='tacticalGrid'?true:0;assert.equal(grid.validateAttackTargets(a.actor,[b.object],{kind:'ranged'}).length,1);game.settings.get=()=>true;
});
await check('an unresolved multi-action cannot move between checks',async()=>{
  const a=token('a',0,0);scene.tokens=[a];game.combat={id:'c',started:true,round:1,turn:0,combatant:{actor:a.actor}};
  game.messages=[{getFlag:()=>({deferred:true,sequence:{done:false},actorTokenUuid:a.uuid})}];
  assert.equal(await grid.reserveGridMovement(a,{origin:{x:0,y:0},destination:{x:100,y:0}}),false);game.messages=[];
});
await check('v14 traversed waypoints count detours and exclude future checkpoints',async()=>{
  const a=token('detour',0,0);scene.tokens=[a];game.combat={id:'c',started:true,round:1,turn:0,combatant:{actor:a.actor}};
  assert.equal(await grid.reserveGridMovement(a,{origin:{x:0,y:0},destination:{x:100,y:0},passed:{waypoints:[{x:0,y:200},{x:100,y:200},{x:100,y:0}]},pending:{waypoints:[]}}),false);
  assert.equal(await grid.reserveGridMovement(a,{origin:{x:0,y:0},destination:{x:100,y:0},passed:{waypoints:[{x:100,y:0}]},pending:{waypoints:[{x:1900,y:0}]}}),true);
  assert.equal(a.actor.system.actionLedger.grid.moved,1);
});
await check('movement ledger commits after each checkpoint animation, without waiting for later checkpoints',async()=>{
  const a=token('commit',0,0);scene.tokens=[a];game.combat={id:'c',started:true,round:1,turn:0,combatant:{actor:a.actor}};
  let finish;const movement={id:'move',origin:{x:0,y:0},destination:{x:100,y:0},animation:{ended:new Promise(r=>finish=r)},finished:new Promise(()=>{})};
  assert.equal(await grid.reserveGridMovement(a,movement,{deferCommit:true}),true);
  assert.equal(a.actor.system.actionLedger.grid,undefined);assert.equal(grid.canTakeGridAction(a.actor),false);
  const pending=grid.commitGridMovement(a,movement);await new Promise(r=>setImmediate(r));assert.equal(a.actor.system.actionLedger.grid,undefined);
  finish();assert.equal(await Promise.race([pending.then(()=>true),new Promise(r=>setTimeout(()=>r(false),25))]),true);
  assert.equal(a.actor.system.actionLedger.grid.moved,1);assert.equal(grid.canTakeGridAction(a.actor),true);
  // A later stopped segment still spent the distance already committed.
  const next={id:'move',origin:{x:100,y:0},destination:{x:200,y:0},finished:Promise.resolve(false)};
  assert.equal(await grid.reserveGridMovement(a,next,{deferCommit:true}),true);await grid.commitGridMovement(a,next);
  assert.equal(a.actor.system.actionLedger.grid.moved,2);
});
await check('a continuing movement can reserve the next checkpoint while its prior write finishes',async()=>{
  const a=token('continuation',0,0);scene.tokens=[a];game.combat={id:'c',started:true,round:1,turn:0,combatant:{actor:a.actor}};
  let finish;const first={id:'chain',origin:{x:0,y:0},destination:{x:100,y:0},animation:{ended:new Promise(r=>finish=r)}};
  await grid.reserveGridMovement(a,first,{deferCommit:true});const write=grid.commitGridMovement(a,first);
  const second={id:'next-checkpoint',chain:['chain'],origin:{x:100,y:0},destination:{x:200,y:0}};
  assert.equal(await grid.reserveGridMovement(a,second,{deferCommit:true}),true);
  const next=grid.commitGridMovement(a,second);finish();await Promise.all([write,next]);assert.equal(a.actor.system.actionLedger.grid.moved,2);
});
await check('finishing double movement cannot be overwritten by its pending movement write',async()=>{
  const a=token('finish',0,0);scene.tokens=[a];let spent=0;a.actor.actionState=()=>({spent,remaining:2-spent});a.actor.spendAction=async()=>{spent++;return true;};game.combat={id:'c',started:true,round:1,turn:0,combatant:{actor:a.actor}};
  await grid.beginDoubleMove(a.actor);let finish;
  const movement={id:'moving',origin:{x:0,y:0},destination:{x:100,y:0},animation:{ended:new Promise(r=>finish=r)}};
  await grid.reserveGridMovement(a,movement,{deferCommit:true});const write=grid.commitGridMovement(a,movement),end=grid.finishDoubleMove(a.actor);
  finish();await Promise.all([write,end]);assert.equal(a.actor.system.actionLedger.grid.doubleMove,false);assert.equal(grid.canTakeGridAction(a.actor),true);
});
console.log(`${passed} passed, ${failed} failed`);process.exitCode=failed?1:0;

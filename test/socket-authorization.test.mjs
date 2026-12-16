import assert from 'node:assert/strict';
import {SMT} from '../module/config.mjs';
globalThis.CONFIG={SMT};
let receive,emitted=[],serial=0;
const gm={id:'gm',isGM:true,isSelf:true},player={id:'player',isGM:false},otherGM={id:'otherGM',isGM:true};
const users=new Map([[gm.id,gm],[player.id,player],[otherGM.id,otherGM]]);users.activeGM=gm;
const actors=new Map(),messages=new Map(),documents=new Map();
globalThis.game={user:gm,users,actors,messages,i18n:{localize:k=>k,format:k=>k},socket:{on:(_n,fn)=>receive=fn,emit:(_n,packet)=>emitted.push(packet)}};
globalThis.foundry={utils:{randomID:()=>`request-${++serial}`,escapeHTML:s=>s}};
globalThis.ui={notifications:{warn(){}}};
globalThis.fromUuidSync=uuid=>documents.get(uuid);
function actor(id,owned){const a={id,name:id,type:'fiend',system:{fatePoints:{value:0}},documentName:'Actor',items:new Map(),testUserPermission(user,level){assert.equal(level,'OWNER');return owned&&user.id===player.id;},getActiveTokens:()=>[]};actors.set(id,a);documents.set(`Actor.${id}`,a);documents.set(`Token.${id}`,{actor:a});return a;}
const own=actor('own',true),foreign=actor('foreign',false);
function card(id,flags){const m={id,getFlag:(_s,k)=>flags[k],setFlag:async(_s,k,v)=>flags[k]=v};messages.set(id,m);return m;}
const socket=await import('../module/helpers/socket.mjs');socket.registerRelay();
let passed=0,failed=0;async function check(name,run){try{game.user=gm;users.activeGM=gm;gm.isSelf=true;emitted=[];await run();passed++;}catch(e){failed++;console.error(name,e.message);}}
const itemPayload=id=>({actorTokenUuid:id,itemId:'item',targetTokenUuids:['foreign'],parts:1,predivisionFate:0});
await check('trusted sender cannot consume another actor item by spoofing payload identity',async()=>{
  let calls=0;foreign.items.set('item',{type:'consumable',useConsumable:async()=>calls++});
  await receive({action:'useConsumable',data:itemPayload('foreign'),userId:'gm'},player.id);assert.equal(calls,0);
});
await check('missing or unknown trusted sender is refused before dispatch',async()=>{
  let calls=0;own.items.set('item',{type:'consumable',useConsumable:async()=>calls++});
  await receive({action:'useConsumable',data:itemPayload('own')});await receive({action:'useConsumable',data:itemPayload('own')},'unknown');assert.equal(calls,0);
});
await check('malformed packet envelopes are refused without throwing',async()=>{
  for(const packet of [null,3,'payload',[]])await receive(packet,player.id);
});
await check('owner may consume their item against a legal unowned target',async()=>{
  let calls=0;own.items.set('item',{type:'consumable',useConsumable:async opts=>{calls++;assert.equal(opts.targets[0].actor,foreign);}});
  await receive({action:'useConsumable',data:itemPayload('own')},player.id);assert.equal(calls,1);
});
await check('unplaced actor IDs remain authorized and dispatchable when UUID parsing throws',async()=>{
  const original=globalThis.fromUuidSync;globalThis.fromUuidSync=uuid=>{if(!uuid.includes('.'))throw Error('Not a UUID');return documents.get(uuid);};
  let calls=0;own.items.set('item',{type:'consumable',useConsumable:async opts=>{calls++;assert.equal(opts.targets[0].actor,foreign);}});
  try{
    assert.equal(socket.authorizedRelay('useConsumable',itemPayload('own'),player.id),true);
    assert.equal(socket.authorizedRelay('useConsumable',itemPayload('foreign'),player.id),false);
    await receive({action:'useConsumable',data:itemPayload('own')},player.id);assert.equal(calls,1);
    await receive({action:'useConsumable',data:{...itemPayload('Actor.own'),targetTokenUuids:['Actor.foreign']}},player.id);assert.equal(calls,2);
  }finally{globalThis.fromUuidSync=original;}
});
await check('message ownership comes from persisted defender rather than card author or payload',async()=>{
  const denied={counterData:{defenderTokenUuid:'foreign',attackerTokenUuid:'own',resolved:false}},allowed={counterData:{defenderTokenUuid:'own',attackerTokenUuid:'foreign',resolved:false}};
  card('denied',denied);card('allowed',allowed);
  await receive({action:'declineCounter',data:{messageId:'denied'},userId:'gm'},player.id);assert.equal(denied.counterData.resolved,false);
  await receive({action:'declineCounter',data:{messageId:'allowed'}},player.id);assert.equal(allowed.counterData.resolved,true);
});
await check('every registered action has the correct controlling actor and fails closed',()=>{
  const flags={checkData:{actorTokenUuid:'own'},attackData:{attackerTokenUuid:'foreign',targets:[{targetTokenUuid:'own'},{targetTokenUuid:'foreign'}]},counterData:{defenderTokenUuid:'own'},damageData:{targetTokenUuid:'own'},negotiationData:{talkerTokenUuid:'own',targetTokenUuid:'foreign'}};card('m',flags);
  const castItem={type:'skill',name:'skill',system:{}};own.items.set('key',castItem);
  const castSetup={buffCast:d=>{d.key='tarukaja';castItem.system={buffEffect:'tarukaja'};},buffClear:d=>{d.key='dekaja';castItem.system={buffEffect:'dekaja'};},
    provoke:()=>{castItem.system={buffEffect:'provoke'};},barrierRaise:d=>{d.kind='tetraja';castItem.system={barrier:'tetraja'};}};
  for(const[action,spec]of Object.entries(socket.RELAY_ACTIONS)){
    const data=Object.fromEntries(Object.entries(spec).map(([key,type])=>[key,key==='messageId'?'m':key==='index'?0:key.endsWith('TokenUuid')?'own':key==='targetTokenUuids'?['foreign']:type==='string[]'?['key']:type==='number'?1:type==='boolean'?false:'key']));
    castSetup[action]?.(data);
    const gmOnly=['negotiationDemand','negotiationOutcome','grantRewards','grantBonus','alignmentRoll','scenarioExp'].includes(action);
    assert.equal(socket.authorizedRelay(action,data,player.id),!gmOnly,action);assert.equal(socket.authorizedRelay(action,data,gm.id),true,`${action} GM`);
    assert.equal(socket.authorizedRelay(action,data,'unknown'),false,`${action} unknown sender`);
    const original=own.testUserPermission;own.testUserPermission=()=>false;
    try{assert.equal(socket.authorizedRelay(action,data,player.id),false,`${action} not owner`);}finally{own.testUserPermission=original;}
  }
  assert.equal(socket.authorizedRelay('unknown',{},gm.id),false);assert.equal(socket.authorizedRelay('toString',{},gm.id),false);
  assert.equal(socket.authorizedRelay('resolveAttack',{messageId:'missing',index:0,skipDodge:true},player.id),false);
  assert.equal(socket.authorizedRelay('resolveAttack',{messageId:'m',index:1,skipDodge:true},player.id),false);
  flags.negotiationData.supportPending={supporterTokenUuid:'foreign'};
  for(const action of ['negotiationConfirm','negotiationFate'])assert.equal(socket.authorizedRelay(action,{messageId:'m',...(action==='negotiationFate'?{action:'reroll'}:{})},player.id),false);
  assert.equal(socket.authorizedRelay('negotiationPay',{messageId:'m',met:true},player.id),true);
  flags.negotiationData.talkerTokenUuid='foreign';flags.negotiationData.targetTokenUuid='own';delete flags.negotiationData.supportPending;
  assert.equal(socket.authorizedRelay('negotiationPay',{messageId:'m',met:true},player.id),false);
});
await check('request denial replies only to the authenticated requester, ignoring payload userId',async()=>{
  let response;game.socket.emit=(_n,packet,options)=>response={packet,options};
  await receive({type:'request',requestId:'forged',userId:otherGM.id,action:'useConsumable',data:itemPayload('foreign')},player.id);
  assert.deepEqual(response,{packet:{type:'response',requestId:'forged',result:false},options:{recipients:[player.id]}});
});
await check('only requested trusted GM may settle an awaited decision; player and another GM cannot',async()=>{
  game.user=player;gm.isSelf=false;
  game.socket.emit=(_n,p)=>{
    emitted.push(p);if(p.type!=='request')return;
    queueMicrotask(()=>receive({type:'response',requestId:p.requestId,userId:player.id,result:true},player.id));
    queueMicrotask(()=>receive({type:'response',requestId:p.requestId,userId:player.id,result:true},otherGM.id));
    queueMicrotask(()=>receive({type:'response',requestId:p.requestId,userId:player.id,result:true},'unknown'));
    queueMicrotask(()=>receive({type:'response',requestId:p.requestId,userId:player.id,result:false},gm.id));
  };
  assert.equal(await socket.runRelayedAwait('himorogiReaction',{actorTokenUuid:'own',itemId:'item'}),false);
});
await check('GM local dispatch remains allowed without a socket sender',async()=>{
  let calls=0;foreign.items.set('item',{type:'consumable',useConsumable:async()=>calls++});await socket.runRelayed('useConsumable',itemPayload('foreign'));assert.equal(calls,1);
});
await check('Provoke summary uses localized text and escapes the target name',async()=>{
  const formats=[];let posted;
  globalThis.Roll=class{async evaluate(){this.total=4;return this;}};
  globalThis.CONST={ACTIVE_EFFECT_MODES:{ADD:2}};globalThis.ChatMessage={getSpeaker:()=>({}),create:async data=>posted=data};
  foreign.name='<target>';foreign.createEmbeddedDocuments=async(_t,docs)=>docs;
  foundry.utils.escapeHTML=s=>s.replaceAll('<','&lt;').replaceAll('>','&gt;');
  game.i18n.format=(key,args)=>{formats.push(key);return `${key}:${args.name}:${args.amount}`;};
  own.items.set('provoke',{type:'skill',name:'Provoke',system:{buffEffect:'provoke'}});
  await receive({action:'provoke',data:{casterTokenUuid:'own',targetTokenUuids:['foreign'],itemId:'provoke'}},player.id);
  assert.deepEqual(formats,['SMT.EffectMsg.Provoked']);assert.match(posted.content,/&lt;target&gt;:4/);assert.doesNotMatch(posted.content,/<target>/);
});
// Owning the caster is not enough for an effect relay: the caster must hold that skill.
await check('effect relays need the named skill on the caster, of the matching kind',()=>{
  own.items.set('taru',{type:'skill',name:'Tarukaja',system:{buffEffect:'tarukaja'}});
  own.items.set('wall',{type:'skill',name:'Tetraja',system:{barrier:'tetraja'}});
  const auth=(action,data)=>socket.authorizedRelay(action,{casterTokenUuid:'own',targetTokenUuids:['foreign'],...data},player.id);
  assert.equal(auth('provoke',{itemId:'nothing'}),false,'provoke with no such item');
  assert.equal(auth('provoke',{itemId:'taru'}),false,'provoke named by a Tarukaja item');
  assert.equal(auth('buffCast',{key:'tarunda',itemId:'taru'}),false,'a Tarukaja item cannot cast Tarunda');
  assert.equal(auth('buffCast',{key:'tarukaja',itemId:'taru'}),true,'Tarukaja from its own item');
  assert.equal(auth('buffClear',{key:'dekaja',itemId:'taru'}),false,'a Tarukaja item cannot dispel');
  assert.equal(auth('barrierRaise',{kind:'tetrakarn',itemId:'wall'}),false,'a Tetraja item cannot raise Tetrakarn');
  assert.equal(auth('barrierRaise',{kind:'tetraja',itemId:'wall'}),true,'Tetraja from its own item');
  assert.equal(socket.authorizedRelay('buffCast',{casterTokenUuid:'foreign',targetTokenUuids:['own'],key:'tarukaja',itemId:'taru'},player.id),false,'not the caster owner');
});
await check('an effect relay from a caster without the skill applies nothing',async()=>{
  let created=0;foreign.createEmbeddedDocuments=async()=>{created++;return [];};
  await receive({action:'provoke',data:{casterTokenUuid:'own',targetTokenUuids:['foreign'],itemId:'nothing'}},player.id);
  assert.equal(created,0);
});
// A second GM's awaited request runs on the active GM, whose client holds the locks.
await check('an awaited relay from a second GM is answered by the active GM',async()=>{
  game.user=otherGM;otherGM.isSelf=true;gm.isSelf=false;
  game.socket.emit=(_n,p)=>{emitted.push(p);if(p.type==='request')queueMicrotask(()=>receive({type:'response',requestId:p.requestId,result:true},gm.id));};
  try{
    const result=await socket.runRelayedAwait('himorogiReaction',{actorTokenUuid:'own',itemId:'missing'});
    assert.deepEqual([result,emitted.filter(p=>p.type==='request').length],[true,1]);
  }finally{otherGM.isSelf=false;}
});
// A relayed payment pays for the sender's own character, with one of its own skills, and
// the GM turns the Fate point count into the cost itself.
await check('a relayed action payment runs for an owned actor and its own skill only',async()=>{
  const paid=[];const pay=a=>{a.spendAction=async o=>{paid.push([a.id,o.label,o.fateCost,o.turnKey,o.skill?.name??null]);return true;};};
  pay(own);pay(foreign);own.items.set('agi',{type:'skill',name:'Agi',system:{grantsActions:0}});own.items.set('gem',{type:'consumable',name:'Gem',system:{}});
  const send=data=>receive({type:'request',requestId:`pay-${++serial}`,action:'payAction',data:{actorTokenUuid:'own',kind:'skill',itemId:'agi',points:1,turnKey:'c:1:0',holdId:'',...data}},player.id);
  game.socket.emit=()=>{};
  await send({});await send({actorTokenUuid:'foreign'});await send({itemId:'gem'});await send({kind:'shoot',itemId:''});
  assert.deepEqual(paid,[['own','Agi',SMT.fate.cost,'c:1:0','Agi'],['own','SMT.Shoot',SMT.fate.cost,'c:1:0',null]]);
});
console.log(`${passed} passed, ${failed} failed`);process.exitCode=failed?1:0;

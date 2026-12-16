// pp.114-115: exercise real transfer methods with document stand-ins, not Foundry.
import assert from "node:assert/strict";
globalThis.CONFIG = { SMT: { cannotActAilments: [] } };
globalThis.game = { user: { id: "gm", isGM: true }, combat: null,
  i18n: { localize: key => key, format: key => key }, settings: { get: () => ({memberIds: []}) } };
globalThis.ui = { notifications: { warn() {}, error() {}, info() {} } };
let nextId = 0;
globalThis.foundry = { utils: { randomID: () => `new${++nextId}`, deepClone: structuredClone },
  applications: { api: { DialogV2: { confirm: async () => true } } } };
globalThis.ChatMessage = { getSpeaker: () => ({}), create: async () => ({}) };
globalThis.Actor = class {};
globalThis.canvas = { scene: null };
const { transferItem, executeItemTransfer, pickupItem, executePickup, groundItems } = await import("../module/helpers/inventory-transfer.mjs");
const { default: SMTActor } = await import("../module/documents/actor.mjs");
let passed = 0;
async function test(name, fn) { await fn(); passed++; console.log(`  PASS ${name}`); }
function setPath(object, key, value) {
  const bits = key.split("."), last = bits.pop();
  for (const bit of bits) object = object[bit] ??= {};
  if (last.startsWith("-=")) delete object[last.slice(2)];
  else object[last] = structuredClone(value);
}
function actor(id) {
  const a = { id, uuid: `Actor.${id}`, name: id, type: "human", isOwner: true, hasPlayerOwner: true,
    system: { agilityTN: 55, hp: { value: 10 }, ailment: "none", actionLedger: {} }, effects: [],
    items: [], get actions() { return a.system.actionLedger.spent ?? 0; }, allowed: true, caught: true, checks: [], getActiveTokens: () => [],
    canAct: () => a.allowed,
    async spendAction({dryRun = false} = {}) {
      if (!a.allowed) return false;
      if (!dryRun) a.system.actionLedger={...a.system.actionLedger,key:"fixture-turn",spent:a.actions+1,granted:0,actedRound:"fixture-round"};
      return true;
    },
    async rollPercentile(tn, label) { a.checks.push({tn,label}); return {isSuccess: a.caught}; },
    async update(data) { for (const [key,value] of Object.entries(data)) setPath(a,key,value); },
    async createEmbeddedDocuments(type, rows) {
      if (a.failCreate) throw Error("create failed");
      return rows.map(row => add(a,{...row,_id:row._id??`item${++nextId}`}));
    },
    async deleteEmbeddedDocuments(type, ids) {
      if (a.failDelete) throw Error("delete failed");
      const removed = a.items.filter(i=>ids.includes(i.id));
      for (const i of removed) a.items.splice(a.items.indexOf(i),1);
      return removed;
    }
  };
  a.items.get = id => a.items.find(i=>i.id===id);
  return a;
}
function add(a, row = {}) {
  const data = {_id:"stock", name:"Synthetic supply", type:"consumable", system:{quantity:5,effect:"retained"},...structuredClone(row)};
  const item = {...data,id:data._id,parent:a, toObject:()=>structuredClone({_id:item.id,name:item.name,type:item.type,system:item.system}),
    async update(changes) { if (a.failUpdate) throw Error("update failed"); for (const [key,value] of Object.entries(changes)) setPath(item,key,value); } };
  a.items.push(item); return item;
}
function fixture() {
  const giver=actor("giver"), receiver=actor("receiver"), third=actor("third");
  const rows=[giver,receiver,third]; rows.get=id=>rows.find(a=>a.id===id);
  game.actors=rows; game.user.isGM=true; game.combat=null;
  const scene={id:"scene",flags:{}, getFlag(scope,key){return this.flags[key];},
    async setFlag(scope,key,value){ if(this.failSet)throw Error("scene failed");this.flags[key]=structuredClone(value);return this;}};
  canvas.scene=scene; game.scenes=new Map([[scene.id,scene]]);
  return {giver,receiver,third,scene,item:add(giver)};
}
await test("give transfers selected quantity/data and charges receiver only",async()=>{
  const {giver,receiver,item}=fixture();
  assert.equal(await executeItemTransfer({giver,receiver,itemId:item.id,quantity:2}),true);
  assert.equal(item.system.quantity,3); assert.equal(receiver.items[0].system.quantity,2);
  assert.equal(receiver.items[0].system.effect,"retained"); assert.equal(giver.actions,0);assert.equal(receiver.actions,1);
});
await test("invalid quantities, self transfer and equipped items are mutation-free",async()=>{
  for(const quantity of [0,-1,1.5,6,NaN]){const {giver,receiver,item}=fixture();assert.equal(await executeItemTransfer({giver,receiver,itemId:item.id,quantity}),false);assert.equal(item.system.quantity,5);assert.equal(receiver.actions,0);}
  const {giver,receiver,item}=fixture();assert.equal(await executeItemTransfer({giver,receiver:giver,itemId:item.id}),false);
  item.type="gear";item.system.equipped=true;assert.equal(await executeItemTransfer({giver,receiver,itemId:item.id}),false);
  item.type="magatama";item.system.ingested=true;assert.equal(await executeItemTransfer({giver,receiver,itemId:item.id}),false);
  item.type="skill";assert.equal(await executeItemTransfer({giver,receiver,itemId:item.id}),false);
  assert.equal(receiver.actions,0);assert.equal(receiver.items.length,0);
});
await test("receiver unable to act cannot receive a normal handoff",async()=>{
  const {giver,receiver,item}=fixture();receiver.allowed=false;
  assert.equal(await executeItemTransfer({giver,receiver,itemId:item.id}),false);assert.equal(item.system.quantity,5);
});
await test("full stack transfer removes source document",async()=>{
  const {giver,receiver,item}=fixture();await executeItemTransfer({giver,receiver,itemId:item.id,quantity:5});
  assert.equal(giver.items.length,0);assert.equal(receiver.items[0].system.quantity,5);
});
await test("successful optional catch uses printed Agility and no action",async()=>{
  const {giver,receiver,item,scene}=fixture();
  assert.equal(await executeItemTransfer({giver,receiver,itemId:item.id,kind:"throw"}),true);
  assert.equal(receiver.actions,0);assert.equal(receiver.checks[0].tn,55);assert.equal(receiver.items[0].system.quantity,1);
  assert.equal(groundItems(scene).length,0);assert.equal(item.system.quantity,4);
});
await test("failed catch puts item on ground and blocks remainder of this round",async()=>{
  const {giver,receiver,item,scene}=fixture();receiver.caught=false;game.combat={id:"fight",round:3,started:true};
  await executeItemTransfer({giver,receiver,itemId:item.id,quantity:2,kind:"throw"});
  assert.equal(receiver.actions,0);assert.equal(receiver.items.length,0);assert.equal(item.system.quantity,3);
  assert.equal(receiver.system.catchFailedRound,"fight:3");assert.equal(groundItems(scene)[0].itemData.system.quantity,2);
  assert.equal(SMTActor.prototype.canAct.call(receiver,{reaction:true}),false);
  game.combat.round=4;assert.equal(SMTActor.prototype.canAct.call(receiver,{reaction:true}),true);
});
await test("anyone can pick up ground item for one action, once",async()=>{
  const {giver,receiver,third,item,scene}=fixture();receiver.caught=false;
  await executeItemTransfer({giver,receiver,itemId:item.id,kind:"throw"});const dropped=groundItems(scene)[0];
  assert.equal(await executePickup({actor:third,scene,groundId:dropped.id}),true);
  assert.equal(third.actions,1);assert.equal(third.items[0].system.quantity,1);assert.equal(groundItems(scene).length,0);
  assert.equal(await executePickup({actor:third,scene,groundId:dropped.id}),false);assert.equal(third.actions,1);
});
await test("failed destination creation leaves original inventory intact",async()=>{
  const {giver,receiver,item}=fixture();receiver.failCreate=true;
  assert.equal(await executeItemTransfer({giver,receiver,itemId:item.id,quantity:2}),false);
  assert.equal(item.system.quantity,5);assert.equal(receiver.items.length,0);
  assert.equal(receiver.actions,0);assert.equal(receiver.system.actionLedger.actedRound,undefined);
});
await test("failed source removal rolls back recipient copy",async()=>{
  const {giver,receiver,item}=fixture();giver.failDelete=true;
  assert.equal(await executeItemTransfer({giver,receiver,itemId:item.id,quantity:5}),false);
  assert.equal(item.system.quantity,5);assert.equal(giver.items.length,1);assert.equal(receiver.items.length,0);
  assert.equal(receiver.actions,0);
});
await test("failed source quantity write rolls back recipient copy",async()=>{
  const {giver,receiver,item}=fixture();giver.failUpdate=true;
  assert.equal(await executeItemTransfer({giver,receiver,itemId:item.id,quantity:2}),false);
  assert.equal(item.system.quantity,5);assert.equal(receiver.items.length,0);
  assert.equal(receiver.actions,0);
});
await test("failed ground persistence leaves source inventory intact",async()=>{
  const {giver,receiver,item,scene}=fixture();receiver.caught=false;scene.failSet=true;
  assert.equal(await executeItemTransfer({giver,receiver,itemId:item.id,kind:"throw"}),false);
  assert.equal(item.system.quantity,5);assert.equal(groundItems(scene).length,0);
});
await test("failed pickup flag removal rolls back recipient item",async()=>{
  const {giver,receiver,third,item,scene}=fixture();receiver.caught=false;
  await executeItemTransfer({giver,receiver,itemId:item.id,kind:"throw"});const dropped=groundItems(scene)[0];scene.failSet=true;
  assert.equal(await executePickup({actor:third,scene,groundId:dropped.id}),false);
  assert.equal(third.items.length,0);assert.equal(groundItems(scene).length,1);
  assert.equal(third.actions,0);
});
await test("failed handoff refunds only its own charge while preserving another action",async()=>{
  const {giver,receiver,item}=fixture();
  receiver.createEmbeddedDocuments=async()=>{receiver.system.actionLedger.spent++;receiver.system.actionLedger.note="preserved";throw Error("failed after other action");};
  assert.equal(await executeItemTransfer({giver,receiver,itemId:item.id}),false);
  assert.equal(receiver.actions,1);assert.equal(receiver.system.actionLedger.note,"preserved");
  assert.equal(receiver.system.actionLedger.actedRound,"fixture-round");assert.equal(item.system.quantity,5);
});
await test("failed handoff cannot refund a different turn's action",async()=>{
  const {giver,receiver,item}=fixture();
  receiver.createEmbeddedDocuments=async()=>{receiver.system.actionLedger={key:"later-turn",spent:1,actedRound:"later-round"};throw Error("failed after new turn");};
  assert.equal(await executeItemTransfer({giver,receiver,itemId:item.id}),false);
  assert.deepEqual(receiver.system.actionLedger,{key:"later-turn",spent:1,actedRound:"later-round"});
});
await test("serialized simultaneous transfers cannot duplicate limited quantity",async()=>{
  const {giver,receiver,third,item}=fixture();
  const result=await Promise.all([executeItemTransfer({giver,receiver,itemId:item.id,quantity:4}),executeItemTransfer({giver,receiver:third,itemId:item.id,quantity:4})]);
  assert.deepEqual(result,[true,false]);assert.equal(item.system.quantity,1);assert.equal(third.items.length,0);
});
// The player's client waits for the active GM's answer, so a refusal there reaches
// the player who asked instead of only the GM's screen.
async function relayFixture(answer,notice=null){
  const socket=await import("../module/helpers/socket.mjs");
  const gm={id:"gm1",isGM:true,isSelf:false},handlers=[],sent=[],warned=[];
  game.user.isGM=false;game.users={activeGM:gm,get:id=>id==="gm1"?gm:null};
  game.socket={on:(_n,fn)=>handlers.push(fn),emit:(_n,packet)=>{sent.push(packet);
    if(packet.type==="request")queueMicrotask(()=>{for(const fn of handlers){if(notice)fn({type:"notify",key:notice},"gm1");fn({type:"response",requestId:packet.requestId,result:answer},"gm1");}});}};
  globalThis.ui={notifications:{warn:m=>warned.push(m),error(){},info(){}}};globalThis.fromUuidSync=()=>null;
  socket.registerRelay();
  return {sent,warned};
}
await test("player UI relays ids and selection, never mutates cross-owned documents",async()=>{
  const {giver,receiver,item,scene}=fixture();const {sent}=await relayFixture(true);
  assert.equal(await transferItem({giver,receiver,itemId:item.id,quantity:2,kind:"give"}),true);
  assert.equal(sent[0].action,"transferItem");assert.equal(sent[0].data.quantity,2);assert.equal(sent[0].data.actorTokenUuid,giver.id);
  assert.equal(item.system.quantity,5);assert.equal(receiver.items.length,0);
  assert.equal(await pickupItem({actor:receiver,scene,groundId:"ground"}),true);assert.equal(sent[1].action,"pickupItem");
  assert.equal(await executeItemTransfer({giver,receiver,itemId:item.id}),false);
});
await test("a give or pickup the GM refuses tells the player who asked",async()=>{
  const {giver,receiver,item,scene}=fixture();const {warned}=await relayFixture(false);
  assert.equal(await transferItem({giver,receiver,itemId:item.id,quantity:1,kind:"give"}),false);
  assert.equal(await pickupItem({actor:receiver,scene,groundId:"ground"}),false);
  assert.deepEqual(warned,["SMT.Inventory.NotDone","SMT.Inventory.NotDone"]);
  globalThis.ui={notifications:{warn(){},error(){},info(){}}};
});
// The GM's client already told the player why; the player sees that reason alone.
await test("a pickup the GM refused with a reason warns the player once",async()=>{
  const {receiver,scene}=fixture();const {warned}=await relayFixture(false,"SMT.Inventory.Failed");
  assert.equal(await pickupItem({actor:receiver,scene,groundId:"ground"}),false);
  await new Promise(resolve=>setImmediate(resolve));
  assert.deepEqual(warned,["SMT.Inventory.Failed"]);
  globalThis.ui={notifications:{warn(){},error(){},info(){}}};
});
// The give or pickup runs on the GM's client; its reason goes to the acting player too,
// and the player's own line claims nothing it cannot know.
await test("the GM's reason for refusing a pickup reaches the player who asked",async()=>{
  const {receiver,scene}=fixture();const sent=[];
  const owner={id:"p1",active:true,isGM:false,isSelf:false};
  const prior={users:game.users,socket:game.socket};
  game.users=Object.assign([owner],{activeGM:{id:"gm",isSelf:true}});game.socket={emit:(_n,packet,opts)=>sent.push([packet,opts])};
  receiver.testUserPermission=user=>user.id==="p1";receiver.type="fiend";
  scene.flags.droppedItems=[{id:"gear",itemData:{name:"Sword",type:"gear",system:{}}}];
  try { assert.equal(await executePickup({actor:receiver,scene,groundId:"gear"}),false); }
  finally { game.users=prior.users;game.socket=prior.socket; }
  assert.equal(sent.length,1);assert.equal(sent[0][0].type,"notify");assert.deepEqual(sent[0][1],{recipients:["p1"]});
  const lang=JSON.parse((await import("node:fs")).readFileSync(new URL("../lang/en.json",import.meta.url),"utf8"));
  assert.ok(!/nothing changed|screen says why/i.test(lang["SMT.Inventory.NotDone"]),"the player's line claims nothing it cannot know");
});
await test("refused receiver creation keeps the giver's stock and refunds the receive action",async()=>{
  for(const kind of ["give","throw"]){
    const {giver,receiver,item}=fixture();receiver.createEmbeddedDocuments=async()=>[];
    assert.equal(await executeItemTransfer({giver,receiver,itemId:item.id,quantity:2,kind}),false);
    assert.equal(item.system.quantity,5);assert.equal(receiver.items.length,0);assert.equal(receiver.actions,0);
  }
});
await test("refused ground write on a missed catch keeps the giver's stock",async()=>{
  const {giver,receiver,item,scene}=fixture();receiver.caught=false;scene.setFlag=async()=>undefined;
  assert.equal(await executeItemTransfer({giver,receiver,itemId:item.id,quantity:2,kind:"throw"}),false);
  assert.equal(item.system.quantity,5);assert.equal(groundItems(scene).length,0);
});
await test("refused pickup creation leaves the ground item and refunds the action",async()=>{
  const {giver,receiver,third,item,scene}=fixture();receiver.caught=false;
  await executeItemTransfer({giver,receiver,itemId:item.id,kind:"throw"});const dropped=groundItems(scene)[0];
  third.createEmbeddedDocuments=async()=>[];
  assert.equal(await executePickup({actor:third,scene,groundId:dropped.id}),false);
  assert.equal(groundItems(scene).length,1);assert.equal(third.items.length,0);assert.equal(third.actions,0);
});
await test("refused ground removal on pickup undoes the copy so the loot cannot be taken twice",async()=>{
  const {giver,receiver,third,item,scene}=fixture();receiver.caught=false;
  await executeItemTransfer({giver,receiver,itemId:item.id,kind:"throw"});const dropped=groundItems(scene)[0];
  scene.setFlag=async()=>undefined;
  assert.equal(await executePickup({actor:third,scene,groundId:dropped.id}),false);
  assert.equal(await executePickup({actor:third,scene,groundId:dropped.id}),false);
  assert.equal(third.items.length,0);assert.equal(groundItems(scene).length,1);assert.equal(third.actions,0);
});
// The chat notice comes after the inventory moved. A failed notice says only that, and
// the call still reports the completed give or pickup.
await test("a failed notice after a committed give or pickup still reports it done",async()=>{
  const {giver,receiver,third,item,scene}=fixture();
  const create=ChatMessage.create,warned=[],prior=globalThis.ui;
  ChatMessage.create=async()=>{throw Error("chat failed");};
  globalThis.ui={notifications:{warn:m=>warned.push(m),error(){},info(){}}};
  try{
    assert.equal(await executeItemTransfer({giver,receiver,itemId:item.id,quantity:2}),true);
    assert.equal(item.system.quantity,3);assert.equal(receiver.items[0].system.quantity,2);
    receiver.caught=false;
    assert.equal(await executeItemTransfer({giver,receiver,itemId:item.id,kind:"throw"}),true);
    const dropped=groundItems(scene)[0];
    assert.equal(await executePickup({actor:third,scene,groundId:dropped.id}),true);
    assert.equal(third.items.length,1);assert.equal(groundItems(scene).length,0);
    assert.deepEqual(warned,["SMT.Inventory.NoticeFailed","SMT.Inventory.NoticeFailed","SMT.Inventory.NoticeFailed"]);
  }finally{ChatMessage.create=create;globalThis.ui=prior;}
});
// p.115: a missed catch costs the catcher the rest of the round. A refused marker undoes
// the throw instead of leaving the catcher free to act.
await test("a refused missed-catch marker undoes the throw",async()=>{
  const {giver,receiver,item,scene}=fixture();receiver.caught=false;game.combat={id:"fight",round:2,started:true};
  const update=receiver.update;
  receiver.update=async data=>{if("system.catchFailedRound" in data)return;return update(data);};
  try{
    assert.equal(await executeItemTransfer({giver,receiver,itemId:item.id,quantity:2,kind:"throw"}),false);
    assert.equal(item.system.quantity,5);assert.equal(groundItems(scene).length,0);
    assert.equal(receiver.system.catchFailedRound,undefined);
  }finally{receiver.update=update;game.combat=null;}
});
// Paying the action can resolve Panic, whose talk gift takes the inventory queue. The
// action is paid before the give or pickup takes the queue, so neither waits on itself.
await test("an action whose Panic gift takes the inventory queue does not stall a give or pickup",async()=>{
  const {withInventoryTransaction}=await import("../module/helpers/inventory-queue.mjs");
  const within=(promise)=>Promise.race([promise,new Promise(r=>setTimeout(()=>r("stalled"),200))]);
  const panicking=a=>{const spend=a.spendAction;a.spendAction=async function(options={}){
    if(!options.dryRun)await withInventoryTransaction(async()=>{a.gifted=(a.gifted??0)+1;});
    return spend.call(this,options);};};
  {
    const {giver,receiver,item}=fixture();panicking(receiver);
    assert.equal(await within(executeItemTransfer({giver,receiver,itemId:item.id,quantity:1})),true);
    assert.deepEqual([receiver.gifted,receiver.items.length,item.system.quantity],[1,1,4]);
  }
  {
    const {giver,receiver,third,item,scene}=fixture();receiver.caught=false;
    await executeItemTransfer({giver,receiver,itemId:item.id,kind:"throw"});const dropped=groundItems(scene)[0];
    panicking(third);
    assert.equal(await within(executePickup({actor:third,scene,groundId:dropped.id})),true);
    assert.deepEqual([third.gifted,third.items.length,groundItems(scene).length],[1,1,0]);
  }
  assert.equal(await within(withInventoryTransaction(async()=>"free")),"free");
});
// Two pickups of one row both pay before the queue; the one that finds the row gone
// is refunded.
await test("a pickup that finds its row already taken refunds its action",async()=>{
  const {giver,receiver,third,item,scene}=fixture();receiver.caught=false;
  await executeItemTransfer({giver,receiver,itemId:item.id,kind:"throw"});const dropped=groundItems(scene)[0];
  const result=await Promise.all([executePickup({actor:third,scene,groundId:dropped.id}),executePickup({actor:giver,scene,groundId:dropped.id})]);
  assert.deepEqual(result,[true,false]);assert.deepEqual([third.actions,giver.actions,giver.items.length],[1,0,1]);
});
// A give or pickup pays its action before it takes the inventory queue. A participant
// who falls, or a turn that passes, while it waits stops it there and refunds the action.
await test("a queued give or pickup whose participant falls while it waits does not go ahead",async()=>{
  const {withInventoryTransaction}=await import("../module/helpers/inventory-queue.mjs");
  const hold=async(start,during)=>{let release;const gate=new Promise(r=>release=r);
    const held=withInventoryTransaction(()=>gate);const run=start();await new Promise(r=>setTimeout(r,20));
    during();release();await held;return run;};
  {
    const {giver,receiver,item}=fixture();
    assert.equal(await hold(()=>executeItemTransfer({giver,receiver,itemId:item.id,quantity:2}),()=>{receiver.allowed=false;}),false);
    assert.deepEqual([item.system.quantity,receiver.items.length,receiver.actions],[5,0,0]);
  }
  {
    const {giver,receiver,third,item,scene}=fixture();receiver.caught=false;
    await executeItemTransfer({giver,receiver,itemId:item.id,kind:"throw"});const dropped=groundItems(scene)[0];
    assert.equal(await hold(()=>executePickup({actor:third,scene,groundId:dropped.id}),()=>{third.allowed=false;}),false);
    assert.deepEqual([third.items.length,groundItems(scene).length,third.actions],[0,1,0]);
  }
  {
    const {giver,receiver,third,item,scene}=fixture();receiver.caught=false;game.combat={id:"fight",round:1,turn:0,started:true};
    await executeItemTransfer({giver,receiver,itemId:item.id,kind:"throw"});const dropped=groundItems(scene)[0];
    try{
      assert.equal(await hold(()=>executePickup({actor:third,scene,groundId:dropped.id}),()=>{game.combat.turn=1;}),false);
      assert.deepEqual([third.items.length,groundItems(scene).length],[0,1]);
    }finally{game.combat=null;}
  }
});
await test("a catch whose turn passes or whose catcher falls during the roll moves nothing",async()=>{
  const {giver,receiver,item,scene}=fixture();game.combat={id:"fight",round:1,turn:0,started:true};
  const seen=[];
  receiver.rollPercentile=async(tn,label,options={})=>{seen.push(options.validity);game.combat.turn=1;receiver.allowed=false;return {isSuccess:true};};
  try{
    assert.equal(await executeItemTransfer({giver,receiver,itemId:item.id,quantity:1,kind:"throw"}),false);
    assert.deepEqual(seen,[{turnKey:"fight:1:0"}]);
    assert.deepEqual([item.system.quantity,receiver.items.length,groundItems(scene).length],[5,0,0]);
  }finally{game.combat=null;}
});
// A rolled-back give runs on the GM's client; its reason reaches the giver's player.
await test("a rolled-back give tells the giver's player why",async()=>{
  const {giver,receiver,item}=fixture();const sent=[];receiver.failCreate=true;
  const owner={id:"p1",active:true,isGM:false,isSelf:false};
  const prior={users:game.users,socket:game.socket};
  game.users=Object.assign([owner],{activeGM:{id:"gm",isSelf:true}});game.socket={emit:(_n,packet,opts)=>sent.push([packet,opts])};
  giver.testUserPermission=user=>user.id==="p1";
  try { assert.equal(await executeItemTransfer({giver,receiver,itemId:item.id,quantity:1}),false); }
  finally { game.users=prior.users;game.socket=prior.socket; }
  assert.deepEqual(sent.map(([packet,opts])=>[packet.key,opts.recipients]),[["SMT.Inventory.Failed",["p1"]]]);
});
console.log(`inventory-transfer: ${passed} passed, 0 failed`);

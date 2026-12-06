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
await test("player UI relays ids and selection, never mutates cross-owned documents",async()=>{
  const {giver,receiver,item,scene}=fixture();game.user.isGM=false;let sent;
  game.users={activeGM:{}};game.socket={emit:(channel,data)=>{sent=data;}};globalThis.fromUuidSync=()=>null;
  await transferItem({giver,receiver,itemId:item.id,quantity:2,kind:"give"});
  assert.equal(sent.action,"transferItem");assert.equal(sent.data.quantity,2);assert.equal(sent.data.actorTokenUuid,giver.id);
  assert.equal(item.system.quantity,5);assert.equal(receiver.items.length,0);
  await pickupItem({actor:receiver,scene,groundId:"ground"});assert.equal(sent.action,"pickupItem");
  assert.equal(await executeItemTransfer({giver,receiver,itemId:item.id}),false);
});
console.log(`inventory-transfer: ${passed} passed, 0 failed`);

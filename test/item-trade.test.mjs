// Printed prices, availability, lot sizes and document transactions (pp.115-118).
import assert from "node:assert/strict";
import { buildGearItemPayloads } from "../module/helpers/gear-compendium.mjs";
import { SMT } from "../module/config.mjs";
globalThis.CONFIG = { SMT };
let notice;
globalThis.game = { user: { isGM: true }, packs: new Map(), i18n: { localize: k => k, format: (k,data) => { notice=data;return k; } } };
globalThis.ui = { notifications: { warn() {} } };
globalThis.foundry = { utils: { escapeHTML: s => s } };
globalThis.ChatMessage = { getSpeaker: () => ({}), create: async () => ({}) };
let tradeItem;
try { ({ tradeItem } = await import("../module/helpers/item-trade.mjs")); } catch { tradeItem = () => { throw Error("trade helper missing"); }; }
let passed = 0, failed = 0, serial = 0;
async function test(name, fn) { try { await fn(); passed++; } catch (e) { failed++; console.error(name, e.message); } }
function fixture({price = 100, sellPrice = 37, priceQuantity = 1, quantity = 5, type = "consumable"} = {}) {
  game.user.isGM = true;
  const source = {_id:"source",name:"Synthetic supply",type,system:{price,sellPrice,priceQuantity,quantity,healHP:50},effects:[{_id:"old",name:"effect"}]};
  const a = {id:"pc",name:"PC",type:"human",system:{macca:500},items:new Map(),
    async update(data) { if(this.failUpdate)throw Error("update failed"); this.system.macca=data["system.macca"]; },
    async createEmbeddedDocuments(_type,rows) { if(this.failCreate)throw Error("create failed"); return rows.map(row=>add(row)); },
    async deleteEmbeddedDocuments(_type,ids) { if(this.failDelete)throw Error("delete failed"); for(const id of ids)this.items.delete(id); }};
  function add(row) {
    const item=structuredClone(row);item.id=item._id??`item${++serial}`;
    item.toObject=()=>structuredClone({_id:item.id,name:item.name,type:item.type,system:item.system,effects:item.effects});
    item.update=async changes=>{if(a.failItemUpdate)throw Error("item failed");item.system.quantity=changes["system.quantity"];};
    a.items.set(item.id,item);return item;
  }
  const owned=add({...source,_id:"owned"});
  game.packs=new Map([["world.smt-gear",{collection:"world.smt-gear",documentName:"Item",visible:true,
    getDocument:async id=>id==="source"?{toObject:()=>structuredClone(source)}:null}]]);
  const buy=(extra={})=>tradeItem({actor:a,mode:"buy",packId:"world.smt-gear",itemId:"source",quantity:1,approved:true,...extra});
  const sell=(extra={})=>tradeItem({actor:a,mode:"sell",itemId:owned.id,quantity:1,approved:true,...extra});
  return {a,owned,buy,sell,source};
}
await test("import preserves unavailable versus free prices and exact sale amount",()=>{
  const {payloads}=buildGearItemPayloads([{name:"Unavailable",buy:null,sell:37},{name:"Free",buy:0,sell:0}],[]);
  assert.equal(payloads[0].system.price,null);assert.equal(payloads[0].system.sellPrice,37);
  assert.equal(payloads[1].system.price,0);assert.equal(payloads[1].system.sellPrice,0);
});
await test("ammo prices refer to the printed ten-bullet lot",()=>{
  const {payloads}=buildGearItemPayloads([],[{name:"Synthetic ammo",type:"Ammo",buy:100,sell:50,effect:"A set of 10 bullets for reloading."}]);
  assert.equal(payloads[0].system.priceQuantity,10);assert.equal(payloads[0].system.quantity,10);
});
await test("buy debits printed cost, preserves mechanics and strips embedded ids",async()=>{
  const {a,buy}=fixture();assert.equal(await buy({quantity:2}),true);assert.equal(a.system.macca,300);
  const created=[...a.items.values()].at(-1);assert.equal(created.system.quantity,2);assert.equal(created.system.healHP,50);assert.equal(created.effects[0]._id,undefined);
});
await test("sale uses printed 37 rather than invented half purchase price",async()=>{
  const {a,owned,sell}=fixture();assert.equal(await sell({quantity:2}),true);assert.equal(a.system.macca,574);assert.equal(owned.system.quantity,3);
});
await test("ammo purchase and sale apply lot quantity exactly",async()=>{
  const {a,buy,sell,owned}=fixture({quantity:30,priceQuantity:10,sellPrice:50});
  assert.equal(await buy({quantity:2}),true);assert.equal([...a.items.values()].at(-1).system.quantity,20);assert.equal(a.system.macca,300);
  assert.equal(notice.quantity,2,'chat names two ten-bullet lots, not twenty ten-bullet lots');
  assert.equal(await sell({quantity:2}),true);assert.equal(owned.system.quantity,10);assert.equal(a.system.macca,400);
  assert.equal(notice.quantity,2);
});
await test("zero is a valid price; null means unavailable",async()=>{
  const free=fixture({price:0});assert.equal(await free.buy(),true);assert.equal(free.a.system.macca,500);
  const none=fixture({price:null,sellPrice:null});assert.equal(await none.buy(),false);assert.equal(await none.sell(),false);assert.equal(none.a.items.size,1);
});
await test("GM availability approval is required",async()=>{
  const {a,buy,sell}=fixture();assert.equal(await buy({approved:false}),false);assert.equal(await sell({approved:false}),false);
  game.users={activeGM:{isSelf:false}};assert.equal(await buy(),false);delete game.users;
  game.user.isGM=false;assert.equal(await buy(),false);assert.equal(a.system.macca,500);assert.equal(a.items.size,1);
});
await test("invalid quantities, absent source, insufficient funds and non-items refuse",async()=>{
  for(const quantity of [0,-1,1.5,NaN]){const {buy,sell}=fixture();assert.equal(await buy({quantity}),false);assert.equal(await sell({quantity}),false);}
  const {a,buy,sell}=fixture();assert.equal(await buy({quantity:6}),false);assert.equal(await sell({quantity:6}),false);
  assert.equal(await buy({itemId:"absent"}),false);assert.equal(a.system.macca,500);
  const skill=fixture({type:"skill"});assert.equal(await skill.buy(),false);assert.equal(await skill.sell(),false);
});
await test("equipped gear and ingested Magatama cannot be sold",async()=>{
  for(const [type,flag] of [["gear","equipped"],["magatama","ingested"]]){const {owned,sell}=fixture({type});owned.system[flag]=true;assert.equal(await sell(),false);}
});
await test("buy rollback preserves money and inventory after failed currency update",async()=>{
  const {a,buy}=fixture();a.failUpdate=true;assert.equal(await buy(),false);assert.equal(a.items.size,1);assert.equal(a.system.macca,500);
});
await test("buy creation failure never spends money",async()=>{
  const {a,buy}=fixture();a.failCreate=true;assert.equal(await buy(),false);assert.equal(a.system.macca,500);
});
await test("sale rollback restores currency if item removal fails",async()=>{
  const {a,sell,owned}=fixture();a.failItemUpdate=true;assert.equal(await sell(),false);assert.equal(a.system.macca,500);assert.equal(owned.system.quantity,5);
});
await test("full sale deletes the sold stack",async()=>{
  const {a,sell}=fixture();assert.equal(await sell({quantity:5}),true);assert.equal(a.items.size,0);assert.equal(a.system.macca,685);
});
await test("shared transaction queue prevents simultaneous overspending",async()=>{
  const {a,buy}=fixture({price:400});const result=await Promise.all([buy(),buy()]);
  assert.deepEqual(result,[true,false]);assert.equal(a.system.macca,100);assert.equal(a.items.size,2);
});
await test("refused purse debit grants no purchase, in macca or in yen",async()=>{
  const {a,buy}=fixture();a.update=async()=>undefined;
  assert.equal(await buy({quantity:2}),false);assert.equal(a.system.macca,500);assert.equal(a.items.size,1);
  const yen=fixture();yen.source.name="Medicine";yen.a.flags={"smt-rpg":{yen:1000000}};
  yen.a.getFlag=(scope,key)=>yen.a.flags[scope]?.[key];const paths=[];yen.a.update=async data=>{paths.push(...Object.keys(data));};
  game.settings={get:(_s,key)=>key==="preConceptionYen"};
  try{assert.equal(await yen.buy(),false);}finally{delete game.settings;}
  assert.ok(paths.includes("flags.smt-rpg.yen"));assert.equal(yen.a.flags["smt-rpg"].yen,1000000);assert.equal(yen.a.items.size,1);
});
await test("refused sale credit keeps the stock",async()=>{
  const {a,owned,sell}=fixture();a.update=async()=>undefined;
  assert.equal(await sell({quantity:1}),false);assert.equal(a.system.macca,500);assert.equal(owned.system.quantity,5);assert.equal(a.items.size,1);
});
console.log(`Item trade: ${passed} passed, ${failed} failed`);process.exitCode=failed?1:0;

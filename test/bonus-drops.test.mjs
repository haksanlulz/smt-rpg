import assert from "node:assert/strict";
import { SMT } from "../module/config.mjs";
import { finishCombatBonus, grantCombatBonus, gmBonusTier } from "../module/helpers/bonus-drop.mjs";

const scope = "smt-rpg";
let die, choice, rolls, replies, checks, sequence=0, actor, combat;
globalThis.CONFIG = { SMT };
globalThis.ui = { notifications:{info(){},warn(){}} };
globalThis.foundry = { CONST:{TOKEN_DISPOSITIONS:{HOSTILE:-1}}, utils:{escapeHTML:String,randomID:()=>"req"+Math.random()},
  applications:{api:{DialogV2:{wait:async()=>{replies++;return choice;},confirm:async()=>true}}} };
globalThis.game = { user:{isGM:true}, i18n:{localize:String,format:String}, settings:{get:()=>({memberIds:[]})} };
globalThis.Roll = class {
  constructor(formula){assert.equal(formula,"1d100");}
  async evaluate(){rolls++;this.total=die;return this;}
  async toMessage({flags}){game.messages.push({author:game.user,flags});}
};
function fixture({lucky=false,dead=false}={}) {
  rolls=replies=checks=0; die=90;
  game.messages=[];game.items=new Map();game.packs=new Map();
  const rock={name:"Handwritten Rock",type:"consumable",system:{consumableType:"rock",attackPower:16}};
  game.items.set("rock",{...rock,toObject:()=>structuredClone(rock)});
  const lifeStone={name:"Life Stone",type:"consumable",system:{consumableType:"medicine"}};
  game.items.set("stone",{...lifeStone,toObject:()=>structuredClone(lifeStone)});
  actor={id:"pc",uuid:"Actor.pc",type:"human",name:"Player",items:new Map(),flags:{},
    system:{hp:{value:dead?0:10},luckTN:50,deathAilment:dead},
    getFlag(_scope,k){return this.flags[k];}, async update(obj){for(const [k,v] of Object.entries(obj)){const key=k.split(".").at(-1);this.flags[key]=structuredClone(v);(this.flags["smt-rpg"]??={})[key]=structuredClone(v);}},
    async createEmbeddedDocuments(type,rows){assert.equal(type,"Item"); for(const row of rows) actor.items.set(++sequence,structuredClone(row));},
    async rollPercentile(tn,_label,{resultFlags}){
      assert.equal(tn,50);checks++;
      const found={result:die,isSuccess:die<=50,isCritical:die<=5};
      game.messages.push({author:game.user,flags:resultFlags(die,found)});
      return found;
    }
  };
  if(lucky)actor.items.set("skill",{name:"Lucky Find",type:"skill",system:{}});
  combat={id:"encounter",started:true,combatants:[{id:"participant",actor,token:{disposition:1}}],flags:{},
    getFlag:(_scope,k)=>combat.flags[k],async setFlag(_scope,k,v){combat.flags[k]=structuredClone(v);}};
  choice={name:"Handwritten Rock",recipient:actor.uuid};
}
let passed=0;
async function test(name,fn){await fn();passed++;console.log("PASS",name);}
await test("p69 GM roll boundaries",()=>{
  assert.deepEqual([1,2,10,11,100].map(gmBonusTier),["high","rock","rock","none","none"]);
});
await test("one shared check handles overlapping manual clicks and automatic settlement",async()=>{
  fixture();die=10;
  const results=await Promise.all([grantCombatBonus(combat),grantCombatBonus(combat),finishCombatBonus(combat,{autoGrant:true})]);
  assert.ok(results.every(Boolean));assert.equal(rolls,1);assert.equal(actor.items.size,1);
  assert.equal(combat.flags.rewardBonusDrop.tier,"rock");
  await finishCombatBonus(combat,{autoGrant:true});assert.equal(replies,1);
});
await test("living Lucky Find replaces the GM roll and grades the actual Luck check",async()=>{
  for(const [face,tier] of [[5,"high"],[35,"rock"],[75,"none"]]){
    fixture({lucky:true});die=face;await grantCombatBonus(combat);
    assert.equal(checks,1);assert.equal(rolls,0);assert.equal(combat.flags.rewardBonusDrop.tier,tier);
  }
  fixture({lucky:true,dead:true});die=35;await grantCombatBonus(combat);
  assert.equal(rolls,1);assert.equal(checks,0);assert.equal(combat.flags.rewardBonusDrop.tier,"none");
});
await test("a published result survives a Combat write rejection; player messages cannot supply it",async()=>{
  fixture();die=1;
  game.messages.push({author:{isGM:false},flags:{[scope]:{bonusDropRoll:{combatId:combat.id,tier:"none",roll:95}}}});
  const set=combat.setFlag;let once=true;
  combat.setFlag=async(...args)=>{if(once){once=false;throw Error("write rejected");}return set(...args);};
  await assert.rejects(grantCombatBonus(combat),/write rejected/);
  await finishCombatBonus(combat,{autoGrant:false});assert.equal(rolls,1);assert.equal(combat.flags.rewardBonusDrop.tier,"high");
  assert.equal(actor.items.size,1);
});
await test("a 2-10 award is a Life Stone whatever name is typed; a GM can waive an unclaimed award",async()=>{
  fixture();die=2;
  // p.69 (corrected printings): "On a 2-10, they receive a Life Stone." The GM picks only who gets it.
  choice={name:"Field Medicine",recipient:actor.uuid};
  const stone = {name:"Life Stone",type:"consumable",system:{consumableType:"medicine",hpRestore:20}};
  game.items.set("stone",{...stone,toObject:()=>structuredClone(stone)});
  assert.equal(await grantCombatBonus(combat),true);
  const [got]=[...actor.items.values()];
  assert.equal(got.name,"Life Stone","the typed name is not used");
  assert.equal(got.system.hpRestore,20,"the world's Life Stone definition is the one given");
  fixture();die=2;choice=null;assert.equal(await grantCombatBonus(combat),false,"a closed award keeps its roll");
  combat.combatants.length=0;choice={skip:true};
  assert.equal(await finishCombatBonus(combat,{autoGrant:false}),true);
  assert.equal(combat.flags.rewardBonusDrop.skipped,true);assert.equal(rolls,1);
});
// p.34: a fiend cannot hold Gear. Choosing one for a Gear award is refused before the
// award is saved, so another recipient or item can still be chosen.
await test("a Gear award to a fiend is refused and can be chosen again",async()=>{
  fixture();die=1;actor.type="fiend";
  const sword={name:"Sword",type:"gear",system:{equipped:false}};
  game.items.set("sword",{...sword,toObject:()=>structuredClone(sword)});
  choice={name:"Sword",recipient:actor.uuid};
  assert.equal(await grantCombatBonus(combat),false);
  assert.equal(combat.flags.rewardBonusDrop?.item,undefined);
  choice={name:"Handwritten Rock",recipient:actor.uuid};
  assert.equal(await grantCombatBonus(combat),true);
  assert.equal([...actor.items.values()][0]?.name,"Handwritten Rock");
});
// A Life Stone with no definition in the world is not handed out as an inert item.
await test("a Life Stone with no definition waits for one",async()=>{
  fixture();die=2;choice={name:"",recipient:actor.uuid};game.items.delete("stone");
  assert.equal(await grantCombatBonus(combat),false);
  assert.equal(actor.items.size,0);
});
await test("closing a winning award retains its tier and resumes with manual payouts disabled",async()=>{
  fixture();die=7;choice=null;
  assert.equal(await finishCombatBonus(combat,{autoGrant:false}),true);assert.equal(rolls,0);
  assert.equal(await grantCombatBonus(combat),false);
  assert.equal(await finishCombatBonus(combat,{autoGrant:false}),false);
  choice={name:"Handwritten Rock",recipient:actor.uuid};
  assert.equal(await finishCombatBonus(combat,{autoGrant:false}),true);
  assert.equal(combat.flags.rewardBonusDrop.done,true);assert.equal(actor.items.size,1);assert.equal(rolls,1);
});
await test("a lost final acknowledgement does not duplicate the bonus item",async()=>{
  fixture();die=2;
  const set=combat.setFlag;let once=true;
  combat.setFlag=async(s,k,v)=>{if(v.done&&once){once=false;throw Error("last ledger save failed");}return set(s,k,v);};
  await assert.rejects(grantCombatBonus(combat),/last ledger/);
  assert.equal(actor.items.size,1);
  await grantCombatBonus(combat);
  assert.equal(actor.items.size,1);assert.equal(rolls,1);assert.equal(replies,1);
});
await test("a second GM hands the bonus drop to the active GM instead of rolling it",async()=>{
  fixture();
  const socket=await import("../module/helpers/socket.mjs");
  const first={id:"first",name:"First GM",isGM:true,isSelf:false};
  let emitted=null,receive=null;
  game.users={activeGM:first,get:id=>id==="first"?first:null};game.user.id="second";
  game.socket={emit:(_n,packet)=>{emitted=packet;},on:(_n,handler)=>{receive=handler;}};
  try {
    socket.registerRelay();
    const pending=finishCombatBonus(combat,{autoGrant:true});
    await new Promise(resolve=>setImmediate(resolve));
    assert.equal(rolls,0,"the second GM must not roll");
    assert.equal(emitted?.action,"grantBonus");
    assert.deepEqual(emitted?.data,{combatId:combat.id});
    await receive({type:"response",requestId:emitted.requestId,result:false},"first");
    assert.equal(await pending,false,"an unanswered award keeps the combat");
    const again=grantCombatBonus(combat);
    await new Promise(resolve=>setImmediate(resolve));
    await receive({type:"response",requestId:emitted.requestId,result:true},"first");
    assert.equal(await again,true);assert.equal(rolls,0);
    game.users={activeGM:{...first,isSelf:true},get:()=>first};game.user.id="first";
    await grantCombatBonus(combat);assert.equal(rolls,1);
  } finally { delete game.users; delete game.socket; game.user.id=undefined; }
});
await test("a lost recipient does not trap the saved bonus in the tracker",async()=>{
  fixture();const before={combatId:combat.id,tier:"rock",item:{name:"Old Rock"},recipient:"Actor.gone",done:false};
  combat.flags.rewardBonusDrop=structuredClone(before);combat.combatants=[];
  globalThis.fromUuidSync=()=>null;
  assert.equal(await finishCombatBonus(combat,{autoGrant:false}),true);
  assert.equal(combat.flags.rewardBonusDrop.skipped,true);assert.equal(rolls,0);
});
// The chosen item and recipient are the award's receipt: a refused save of them hands
// nothing out, so choosing someone else afterwards cannot award the drop twice.
await test("a refused award choice delivers nothing, and a retry awards once",async()=>{
  fixture();die=2;
  const other={...actor,id:"pc2",uuid:"Actor.pc2",name:"Other",items:new Map(),flags:{}};
  other.createEmbeddedDocuments=async(_type,rows)=>{for(const row of rows) other.items.set(++sequence,structuredClone(row));};
  combat.combatants.push({id:"participant2",actor:other,token:{disposition:1}});
  const set=combat.setFlag;let refuse=true;
  combat.setFlag=async(s,k,v)=>{if(refuse&&v?.item)return;return set(s,k,v);};
  await assert.rejects(grantCombatBonus(combat),/SMT\.Write\.Refused/);
  assert.equal(actor.items.size,0);assert.equal(combat.flags.rewardBonusDrop.item,undefined);
  refuse=false;choice={name:"Life Stone",recipient:other.uuid};
  assert.equal(await grantCombatBonus(combat),true);
  assert.deepEqual([actor.items.size,other.items.size,rolls],[0,1,1]);
});
console.log(`Bonus drops: ${passed} passed, 0 failed`);

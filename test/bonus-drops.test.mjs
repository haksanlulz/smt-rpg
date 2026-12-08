import assert from "node:assert/strict";
import { SMT } from "../module/config.mjs";
import { finishCombatBonus, grantCombatBonus, gmBonusTier } from "../module/helpers/bonus-drop.mjs";

const scope = "smt-rpg";
let die, choice, rolls, replies, checks, sequence=0, actor, combat;
globalThis.CONFIG = { SMT };
globalThis.ui = { notifications:{info(){},warn(){}} };
globalThis.foundry = { CONST:{TOKEN_DISPOSITIONS:{HOSTILE:-1}}, utils:{escapeHTML:String},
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
  actor={id:"pc",uuid:"Actor.pc",type:"human",name:"Player",items:new Map(),flags:{},
    system:{hp:{value:dead?0:10},luckTN:50,deathAilment:dead},
    getFlag:(_scope,k)=>actor.flags[k], async update(obj){for(const [k,v] of Object.entries(obj))actor.flags[k.split(".").at(-1)]=structuredClone(v);},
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
await test("a Rock award waits for a typed definition; a GM can waive an unclaimed award",async()=>{
  fixture();die=2;
  choice={name:"Field Medicine",recipient:actor.uuid};
  const medicine = {name:"Field Medicine",type:"consumable",system:{consumableType:"medicine"}};
  game.items.set("medicine",{...medicine,toObject:()=>structuredClone(medicine)});
  assert.equal(await grantCombatBonus(combat),false);assert.equal(actor.items.size,0);
  choice={name:"Unknown",recipient:actor.uuid};assert.equal(await grantCombatBonus(combat),false);
  combat.combatants.length=0;choice={skip:true};
  assert.equal(await finishCombatBonus(combat,{autoGrant:false}),true);
  assert.equal(combat.flags.rewardBonusDrop.skipped,true);assert.equal(rolls,1);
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
await test("a second GM cannot roll or retire a pending combat before the primary GM",async()=>{
  fixture();game.users={activeGM:{id:"first",name:"First GM"}};game.user.id="second";
  try {
    assert.equal(await grantCombatBonus(combat),false);
    assert.equal(await finishCombatBonus(combat,{autoGrant:true}),false);assert.equal(rolls,0);
    game.user.id="first";await grantCombatBonus(combat);assert.equal(rolls,1);
    game.user.id="second";assert.equal(await finishCombatBonus(combat,{autoGrant:true}),true);assert.equal(rolls,1);
  } finally { delete game.users; }
});
await test("a lost recipient does not trap the saved bonus in the tracker",async()=>{
  fixture();const before={combatId:combat.id,tier:"rock",item:{name:"Old Rock"},recipient:"Actor.gone",done:false};
  combat.flags.rewardBonusDrop=structuredClone(before);combat.combatants=[];
  globalThis.fromUuidSync=()=>null;
  assert.equal(await finishCombatBonus(combat,{autoGrant:false}),true);
  assert.equal(combat.flags.rewardBonusDrop.skipped,true);assert.equal(rolls,0);
});
console.log(`Bonus drops: ${passed} passed, 0 failed`);

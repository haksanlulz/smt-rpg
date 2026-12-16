import assert from 'node:assert/strict';
import { SMT } from '../module/config.mjs';
import { harvestFoes, rewardRecipients, tallyFoeRewards, grantCombatRewards, parseDropItems, expForDefeat, maccaShares, resolveLootPayloads } from '../module/helpers/rewards.mjs';
import { departActors } from '../module/helpers/party.mjs';
globalThis.CONFIG={SMT};Math.clamp=(v,a,b)=>Math.min(b,Math.max(a,v));
const state={memberIds:['fallen']};let created=[],rendered,serial=0;
globalThis.game={user:{isGM:true},i18n:{localize:s=>s},settings:{get:(_s,k)=>k==='partyState'?state:'shared'},packs:new Map()};
globalThis.foundry={utils:{randomID:()=>`reward${++serial}`},CONST:{TOKEN_DISPOSITIONS:{FRIENDLY:1,NEUTRAL:0,HOSTILE:-1}},applications:{handlebars:{renderTemplate:async(_path,data)=>{rendered=data;return '';}}}};
globalThis.ChatMessage={getSpeaker:()=>({}),create:async()=>{}};
globalThis.Item=class {
  getFlag(scope,key){return this.flags?.[scope]?.[key];}
  async _preDelete(){return this.refuseDelete?false:undefined;}
  async delete(){if(await this._preDelete({},game.user)===false)return false;this.parent.items.delete(this.id);return this;}
};
const {default:SMTItem}=await import('../module/documents/item.mjs');
const actor=(id,type,hp,level=1)=>({id,uuid:`Actor.${id}`,name:id,type,flags:{},items:new Map(),system:{hp:{value:hp},level,exp:0,macca:0,drops:{}},
  async update(changes){for(const[k,v]of Object.entries(changes)){const parts=k.split('.'),last=parts.pop();let row=this;for(const part of parts)row=row[part]??={};row[last]=structuredClone(v);}},
  async createEmbeddedDocuments(_type,items){const docs=items.map(data=>Object.assign(new SMTItem(),structuredClone(data),{id:`item${++serial}`,parent:this}));for(const doc of docs)this.items.set(doc.id,doc);created.push(...docs);return docs;},
  getFlag(scope,key){return this.flags[scope]?.[key];}});
const pc=actor('pc','fiend',10),fallen=actor('fallen','demon',0),boss=actor('boss','demon',100,99),
  ally=actor('ally','demon',10),minion=actor('minion','demon',0,11);
minion.system.drops={exp:10,macca:100,normalItems:'Fixture Potion'};
const combatants=[['pc',pc,1],['fallen',fallen,1],['boss',boss,-1],['ally',ally,1],['foe1',minion,-1],['foe2',minion,-1]]
  .map(([id,actor,disposition])=>({id,uuid:`Combat.test.Combatant.${id}`,actor,token:{disposition}}));
const baseFlags={};
const combat={id:'test',combatants,getFlag:(_s,k)=>baseFlags[k],setFlag:async(_s,k,v)=>{baseFlags[k]=structuredClone(v);}};
// A combat that keeps its flags: payout plans and ledgers are read back after writing.
const store=()=>{const flags={};return {getFlag:(_s,k)=>flags[k],setFlag:async(_s,k,v)=>{flags[k]=structuredClone(v);}};};
let passed=0,failed=0;
async function check(name,fn){try{await fn();passed++;}catch(error){failed++;console.error(name,error.message);}}
await check('p69 partial payouts reward participating PCs, including dead PCs',()=>{
assert.deepEqual(rewardRecipients(combat,harvestFoes(combat)).map(a=>a.id),['pc','fallen'],
  'partial payouts exclude living hostile demons and non-PC allies, but retain dead PCs');
});
await check('p69 every defeated combatant counts even when tokens share a base actor',()=>{
assert.equal(harvestFoes(combat).length,2,'two tokens of the same demon are two defeated foes');
});
await check('p69 duplicate drops from distinct foes are retained',()=>{
const tally=tallyFoeRewards(harvestFoes(combat),1);
assert.equal(tally.exp,40);assert.deepEqual(tally.items,['Fixture Potion','Fixture Potion']);
});
const potion={name:'Fixture Potion',type:'consumable',system:{healHP:40,quantity:1},effects:[],flags:{}};
await check('a drop preserves the hand-authored world definition when no pack supplies it',async()=>{
  const worldItem = {...potion, _id:'handmade', system:{healHP:12,quantity:4}, ownership:{default:2}};
  game.items = new Map([['wrong',{type:'skill',name:potion.name}],
    ['handmade',{type:'consumable',name:potion.name,toObject:()=>structuredClone(worldItem)}]]);
  const [loot] = await resolveLootPayloads([potion.name]);
  assert.equal(loot.system.healHP,12);assert.equal(loot.system.quantity,1);
  assert.equal(loot._id,undefined);assert.equal(loot.ownership,undefined);
  assert.equal(worldItem.system.quantity,4);delete game.items;
});
game.packs.set('world.smt-gear',{collection:'world.smt-gear',documentName:'Item',
  getIndex:async()=>new Map([['p',{_id:'p',name:potion.name,type:'consumable'}]]),
  getDocument:async()=>({toObject:()=>structuredClone(potion)})});
await check('p69 full payout uses PC level and imported loot mechanics, once per foe',async()=>{
await grantCombatRewards(combat);
assert.equal(pc.system.exp,40);assert.equal(fallen.system.exp,40);assert.equal(boss.system.exp,0);
assert.equal(pc.system.macca,100);assert.equal(created.length,2);assert.equal(created[0].system.healHP,40);
await grantCombatRewards(combat);assert.equal(pc.system.exp,40,'payout cannot repeat defeated combatants');
});
await check('a hostile disposition does not turn a dead participating PC into loot',()=>{
  combatants[1].token.disposition=-1;
  assert.equal(harvestFoes(combat).some(f=>f.actorId==='fallen'||f.id==='fallen'),false);
  assert.ok(rewardRecipients(combat,harvestFoes(combat)).includes(fallen));
  combatants[1].token.disposition=1;
});
await check('player ownership and explicit creation identify neutral demon PCs',()=>{
  const controlled=actor('controlled','demon',10);controlled.hasPlayerOwner=true;
  const initialized=actor('initialized','demon',10);initialized.getFlag=()=>true;
  const local={combatants:[{actor:controlled,token:{disposition:0}},{actor:initialized,token:{disposition:0}}]};
  assert.deepEqual(rewardRecipients(local,[]).map(a=>a.id),['controlled','initialized']);
});
await check('printed placeholders and annotated None are not fabricated Items',()=>{
  for(const value of ['None','None (Fixture artifact)','Drop Items','???'])assert.deepEqual(parseDropItems(value),[]);
  const result=tallyFoeRewards([{name:'Fixture foe',system:{drops:{normalItems:'???'}}}],1);
  assert.equal(result.breakdown[0].dropNote,'???');
});
await check('unknown-only drops still post their source annotation without fake loot',async()=>{
  const mystery=actor('mystery','demon',0);mystery.system.drops={normalItems:'???'};
  const c={...combat,id:'mystery-fight',combatants:[combatants[0],{id:'mystery-token',actor:mystery,token:{disposition:-1}}],getFlag:()=>[],setFlag:async()=>{}};
  const before=created.length;await grantCombatRewards(c);
  assert.equal(created.length,before);assert.equal(rendered.foes[0].dropNote,'???');
});
await check('printed Magatama wrappers resolve to the matching Item subtype',async()=>{
  const source={name:'Fixture Core',type:'magatama',system:{statBonuses:{magic:2},ingested:true},effects:[{_id:'old',name:'Fixture effect'}],flags:{}};
  game.packs.set('world.smt-magatama',{collection:'world.smt-magatama',documentName:'Item',
    getIndex:async()=>new Map([['m',{_id:'m',name:source.name,type:source.type}]]),getDocument:async()=>({toObject:()=>structuredClone(source)})});
  const enemy=actor('magatama-foe','demon',0);enemy.system.drops={normalItems:'Magatama (Fixture Core)'};
  const c={...combat,id:'magatama-fight',combatants:[combatants[0],{id:'magatama-token',actor:enemy,token:{disposition:-1}}],...store()};
  const before=created.length;await grantCombatRewards(c);
  assert.equal(created.length,before+1);assert.equal(created.at(-1).type,'magatama');assert.equal(created.at(-1).system.statBonuses.magic,2);
  assert.equal(created.at(-1).system.ingested,false);assert.equal(created.at(-1).effects[0]._id,undefined);
});
await check('pack retrieval failure occurs before any currency or EXP write',async()=>{
  const saved=game.packs.get('world.smt-gear').getDocument;
  game.packs.get('world.smt-gear').getDocument=async()=>{throw Error('offline');};
  const before={exp:pc.system.exp,macca:pc.system.macca};
  await assert.rejects(()=>grantCombatRewards({...combat,id:'offline-fight',getFlag:()=>[]}),/offline/);
  assert.deepEqual({exp:pc.system.exp,macca:pc.system.macca},before);
  game.packs.get('world.smt-gear').getDocument=saved;
});
await check('legacy actor-ID payout records do not repay old encounters',async()=>{
  const before=pc.system.exp;
  await grantCombatRewards({...combat,id:'legacy-fight',getFlag:()=>['minion']});
  assert.equal(pc.system.exp,before);
});
await check('banked EXP continues past one million for upper-level advancement',async()=>{
  const veteran=actor('veteran','fiend',10,92);veteran.system.exp=1_100_000;
  const enemy=actor('veteran-foe','demon',0,92);enemy.system.drops={exp:100};
  await grantCombatRewards({...combat,id:'veteran-fight',...store(),combatants:[
    {id:'veteran-pc',actor:veteran,token:{disposition:1}},{id:'veteran-foe',actor:enemy,token:{disposition:-1}}]});
  assert.equal(veteran.system.exp,1_100_100);
});
await check('p69 PCs who departed earlier still share the combat reward',async()=>{
  const fled=actor('fled','fiend',10);fled.uuid='Actor.fled';
  game.actors=new Map([[fled.id,fled]]);
  globalThis.fromUuidSync=uuid=>uuid===fled.uuid?fled:null;
  const flags={};const c={id:'departure-fight',started:true,combatants:[...combatants,{id:'fled',actor:fled,token:{disposition:1}}],
    getFlag:(_s,k)=>flags[k],setFlag:async(_s,k,v)=>{flags[k]=v;},
    deleteEmbeddedDocuments:async(_type,ids)=>{c.combatants=c.combatants.filter(row=>!ids.includes(row.id));},
    delete:async()=>assert.fail('living PCs and foes keep this encounter open')};
  await departActors([fled],{combat:c});
  assert.equal(c.combatants.some(row=>row.actor===fled),false);
  await grantCombatRewards(c);
  assert.equal(fled.system.exp,40);assert.equal(fled.system.macca,66);
});
await check('banked macca above one million is not destroyed by another reward',async()=>{
  const rich=actor('rich','human',10);rich.system.macca=1_100_000;
  const enemy=actor('rich-foe','demon',0);enemy.system.drops={macca:100};
  await grantCombatRewards({...combat,id:'rich-fight',...store(),combatants:[
    {id:'rich-pc',actor:rich,token:{disposition:1}},{id:'rich-foe',actor:enemy,token:{disposition:-1}}]});
  assert.equal(rich.system.macca,1_100_100);
});
await check('p48 large level gaps and encounter totals retain the uncapped result',()=>{
  // Synthetic values test the printed repeated-doubling rule without a copied row.
  assert.equal(expForDefeat(100,440,80),100*2**36);
  const foes=Array.from({length:2},()=>({system:{level:80,drops:{exp:750_000,macca:750_000}}}));
  const tally=tallyFoeRewards(foes,80);assert.equal(tally.exp,1_500_000);assert.equal(tally.macca,1_500_000);
  assert.equal(maccaShares(1_500_000,2,'shared'),750_000);
});
await check('unsafe derived totals fail visibly instead of issuing a truncated reward',()=>{
  assert.throws(()=>expForDefeat(100,2000,1),/Unsafe/);
  assert.throws(()=>tallyFoeRewards([{system:{level:1,drops:{exp:Number.MAX_SAFE_INTEGER}}},{system:{level:1,drops:{exp:1}}}],1),/Unsafe/);
});
await check('banked overflow fails before writing any participating PC',async()=>{
  const first=actor('a-safe','human',10),overflow=actor('z-overflow','human',10);overflow.system.exp=Number.MAX_SAFE_INTEGER;
  const enemy=actor('overflow-foe','demon',0);enemy.system.drops={exp:100};
  const rows=[[first,1],[overflow,1],[enemy,-1]].map(([actor,disposition])=>({id:actor.id,actor,token:{disposition}}));
  await assert.rejects(()=>grantCombatRewards({...combat,id:'overflow-fight',getFlag:()=>[],combatants:rows}),/Unsafe/);
  assert.equal(first.system.exp,0);assert.equal(overflow.system.exp,Number.MAX_SAFE_INTEGER);
});
function retryFixture(){
  const a=actor(`a-retry${serial++}`,'human',10),b=actor(`b-retry${serial++}`,'human',10),foe=actor(`foe-retry${serial++}`,'demon',0);
  foe.system.drops={exp:100,macca:100,normalItems:'Fixture Potion, Synthetic gem'};
  const flags={},c={id:`retry${serial++}`,combatants:[[a,1],[b,1],[foe,-1]].map(([actor,disposition])=>({id:actor.id,actor,token:{disposition}})),
    getFlag:(_s,k)=>flags[k],setFlag:async(_s,k,v)=>{flags[k]=structuredClone(v);}};
  return{a,b,c,flags,foe};
}
// When the second recipient's write is refused after the first was paid, the payout is
// a plan a retry finishes: the GM is told it stopped part-way and that granting again
// finishes it.
await check('a payout refused part-way says so, not that nothing was given',async()=>{
  const {a,b,c}=retryFixture(),update=b.update,warned=[],prior=globalThis.ui;
  globalThis.ui={notifications:{warn:m=>warned.push(m),info(){}}};
  b.update=async()=>{};
  try{await assert.rejects(()=>grantCombatRewards(c),/SMT.Write.Refused/);}finally{b.update=update;globalThis.ui=prior;}
  assert.equal(a.system.exp,100);
  assert.deepEqual(warned,['SMT.Rewards.PayoutStalled']);
  const lang=JSON.parse((await import('node:fs')).readFileSync(new URL('../lang/en.json',import.meta.url),'utf8'));
  assert.ok(lang['SMT.Rewards.PayoutStalled']&&!/nothing was/i.test(lang['SMT.Rewards.PayoutStalled']));
  await grantCombatRewards(c);assert.equal(a.system.exp,100);assert.equal(b.system.exp,100);
});
await check('retry after the second PC fails does not pay the first PC twice',async()=>{
  const {a,b,c}=retryFixture(),update=b.update;b.update=async()=>{throw Error('recipient failed');};
  await assert.rejects(()=>grantCombatRewards(c),/recipient failed/);b.update=update;
  await grantCombatRewards(c);assert.equal(a.system.exp,100);assert.equal(b.system.exp,100);
  assert.equal(a.system.macca,50);assert.equal(b.system.macca,50);assert.equal(a.items.size,2);
});
await check('a committed actor update with a lost acknowledgement is not repeated',async()=>{
  const {a,b,c}=retryFixture(),update=a.update;
  a.update=async function(changes){await update.call(this,changes);throw Error('acknowledgement lost');};
  await assert.rejects(()=>grantCombatRewards(c),/acknowledgement lost/);a.update=update;
  await grantCombatRewards(c);assert.equal(a.system.exp,100);assert.equal(b.system.exp,100);assert.equal(a.items.size,2);
});
await check('partial loot creation resumes only missing drops',async()=>{
  const {a,b,c}=retryFixture(),create=a.createEmbeddedDocuments;
  a.createEmbeddedDocuments=async function(type,rows){await create.call(this,type,rows.slice(0,1));throw Error('partial loot failure');};
  await assert.rejects(()=>grantCombatRewards(c),/partial loot failure/);a.createEmbeddedDocuments=create;
  await grantCombatRewards(c);assert.equal(a.system.exp,100);assert.equal(b.system.exp,100);
  assert.deepEqual([...a.items.values()].map(i=>i.name).sort(),['Fixture Potion','Synthetic gem']);
});
await check('ledger failure retries no balances or loot, even if granted loot was used',async()=>{
  const {a,b,c,flags}=retryFixture(),set=c.setFlag;
  c.setFlag=async function(s,k,v){if(k==='rewardsPaid')throw Error('ledger failed');return set.call(this,s,k,v);};
  await assert.rejects(()=>grantCombatRewards(c),/ledger failed/);assert.equal(a.items.size,2);
  a.items.delete([...a.items.keys()][0]);c.setFlag=set;
  await grantCombatRewards(c);assert.equal(a.system.exp,100);assert.equal(b.system.exp,100);assert.equal(a.items.size,1);assert.equal(flags.rewardsPaid.length,1);
});
await check('cleanup failure after the paid ledger cannot duplicate the committed payout',async()=>{
  const {a,b,c}=retryFixture(),set=c.setFlag;
  c.setFlag=async function(s,k,v){if(k==='rewardPending'&&v===null)throw Error('cleanup failed');return set.call(this,s,k,v);};
  await assert.rejects(()=>grantCombatRewards(c),/cleanup failed/);c.setFlag=set;
  await grantCombatRewards(c);assert.equal(a.system.exp,100);assert.equal(b.system.exp,100);assert.equal(a.items.size,2);
});
await check('a failed pending-plan write leaves balances and loot untouched',async()=>{
  const {a,b,c}=retryFixture(),set=c.setFlag;
  c.setFlag=async()=>{throw Error('plan failed');};
  await assert.rejects(()=>grantCombatRewards(c),/plan failed/);
  assert.equal(a.system.exp,0);assert.equal(b.system.macca,0);assert.equal(a.items.size,0);
  c.setFlag=set;await grantCombatRewards(c);assert.equal(a.system.exp,100);assert.equal(b.system.exp,100);assert.equal(a.items.size,2);
});
await check('per-PC macca pays each PC in full but delivers the one loot set once, to the stash',async()=>{
  const {a,b,c}=retryFixture(),get=game.settings.get;
  game.settings.get=(s,k)=>k==='maccaDistribution'?'per-pc':get(s,k);
  try {
    await grantCombatRewards(c);
    assert.equal(a.items.size,2);assert.equal(b.items.size,0);
    assert.equal(a.system.macca,100);assert.equal(b.system.macca,100);
  } finally {game.settings.get=get;}
});
await check('deleting loot after a holder receipt failure preserves its delivered slot',async()=>{
  const {a,b,c}=retryFixture(),update=a.update;
  a.update=async function(changes){if(Object.keys(changes).some(k=>k.endsWith('.rewardLootPayments')))throw Error('holder receipt failed');return update.call(this,changes);};
  await assert.rejects(()=>grantCombatRewards(c),/holder receipt failed/);a.update=update;
  const first=[...a.items.values()][0];await first.delete();assert.equal(a.items.size,1);
  await grantCombatRewards(c);assert.equal(a.items.size,1);assert.equal(a.system.exp,100);assert.equal(b.system.exp,100);
});
await check('failed deletion receipt persistence retains the original reward Item',async()=>{
  const {a,c}=retryFixture(),update=a.update;
  a.update=async function(changes){if(Object.keys(changes).some(k=>k.includes('rewardLootPayments')||k.includes('rewardLootRetired')))throw Error('receipt unavailable');return update.call(this,changes);};
  await assert.rejects(()=>grantCombatRewards(c),/receipt unavailable/);
  const item=[...a.items.values()][0];await assert.rejects(()=>item.delete(),/receipt unavailable/);assert.ok(a.items.has(item.id));
  a.update=update;await item.delete();await grantCombatRewards(c);assert.equal(a.items.size,1);
});
// A hook can refuse the receipt write without throwing; the reward stays held, so a
// retried payout cannot grant it again.
await check('a reward Item whose retirement receipt is refused is not deleted',async()=>{
  const {a,c}=retryFixture(),update=a.update;
  a.update=async function(changes){if(Object.keys(changes).some(k=>k.endsWith('.rewardLootPayments')))throw Error('holder receipt failed');return update.call(this,changes);};
  await assert.rejects(()=>grantCombatRewards(c),/holder receipt failed/);
  a.update=async function(changes){if(Object.keys(changes).some(k=>k.includes('rewardLootRetired')))return undefined;return update.call(this,changes);};
  const item=[...a.items.values()][0];
  assert.equal(await item.delete(),false);assert.ok(a.items.has(item.id));
  a.update=update;
});
await check('a refused base Item deletion never writes a reward tombstone',async()=>{
  const {a,c}=retryFixture();await grantCombatRewards(c);const item=[...a.items.values()][0];item.refuseDelete=true;
  assert.equal(await item.delete(),false);assert.equal(a.items.size,2);assert.equal(a.getFlag('smt-rpg','rewardLootRetired'),undefined);
});
// p.19: party level is the highest level in the party, not in this fight. The gap
// doubling read only the PCs who fought, so a level-20 PC sitting the fight out let a
// level-11 foe pay double to the level-1 PC who did.
await check('p19 the doubled-EXP gap uses the party roster, not only the PCs in the fight',async()=>{
  const rookie=actor('rookie','fiend',10,1),absent=actor('absent','fiend',10,20);
  const foe=actor('gap-foe','demon',0,11);foe.system.drops={exp:10};
  const savedActors=game.actors,savedMembers=state.memberIds;
  game.actors=new Map([[rookie.id,rookie],[absent.id,absent]]);state.memberIds=['rookie','absent'];
  try{
    await grantCombatRewards({...combat,id:'gap-fight',...store(),combatants:[
      {id:'rookie-pc',actor:rookie,token:{disposition:1}},{id:'gap-foe',actor:foe,token:{disposition:-1}}]});
    assert.equal(rookie.system.exp,10,'party level 20 is above the foe, so no doubling');
  }finally{game.actors=savedActors;state.memberIds=savedMembers;}
});
// Magatsuhi uses the EXP printed in the drops (p.62), never the Boss List figure.
{
  const src = (await import("node:fs")).readFileSync(new URL("../module/helpers/rewards.mjs", import.meta.url), "utf8");
  if (!/system: \{ drops: \{ exp: Number\(foe\.system\?\.drops\?\.exp\) \|\| 0 \} \}/.test(src)) { failed++; console.log("FAIL the Magatsuhi snapshot uses the printed drop EXP"); }
  else passed++;
}
console.log(`Reward documents: ${passed} passed, ${failed} failed`);process.exitCode=failed?1:0;

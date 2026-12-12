import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import { SMT } from "../module/config.mjs";
globalThis.CONFIG = { SMT, sounds: {} }; Math.clamp = (x,a,b) => Math.max(a,Math.min(b,x));
const messages = new Map(); messages[Symbol.iterator] = function* () { yield* this.values(); };
globalThis.game = { messages, actors: new Map(), combat: null, user: { isGM: true, targets: new Set() }, i18n: { localize: x => x, format: x => x } };
globalThis.ui = { notifications: { info() {}, warn() {} } };
globalThis.foundry = { CONST: { TOKEN_DISPOSITIONS: { FRIENDLY: 1, HOSTILE: -1 } }, utils: { deepClone: structuredClone }, applications: { handlebars: { renderTemplate: async () => "" } } };
globalThis.canvas = { tokens: { placeables: [] } }; game.settings = { get: () => "scene" };
const tokens = new Map(); globalThis.fromUuidSync = id => tokens.get(id)?.document;
globalThis.ChatMessage = { getSpeaker: () => ({}), create: async data => {
  const msg = { id: String(messages.size + 1), flags: {}, ...data, getFlag: (scope,key) => msg.flags[key], setFlag: async (scope,key,val) => { msg.flags[key] = val; }, update: async d => { Object.assign(msg,d); if(d['flags.smt-rpg.attackData'])msg.flags.attackData=d['flags.smt-rpg.attackData']; } };
  messages.set(msg.id,msg); return msg;
} };
let rolls = [40]; globalThis.Roll = class { constructor(formula) { this.formula = formula; } async evaluate() { this.total = rolls.shift() ?? 1; return this; } async toMessage(data){return ChatMessage.create({...data,rolls:[this]});} };
const { startAttackSequence, finalizeAttackCheck, advanceAttackSequence, canCancelPendingAttack, cancelPendingAttack, prepareAttackPlan } = await import("../module/helpers/combat-sequence.mjs");
const { resolveCheckBoost, resolveCheckReroll, resolveAttack, resolveHalveDamage } = await import("../module/helpers/combat.mjs");
globalThis.Actor=class {};
const {default: SMTActor}=await import('../module/documents/actor.mjs');
const {performBasicStrike}=await import('../module/helpers/combat.mjs');
let passed = 0, failed = 0;
async function check(name, f) { try { await f(); passed++; } catch (e) { failed++; console.error(name,e.stack); } }
function actor(id) {
  const a = { id, name:id, items:[], effects:[], system: { fatePoints:{value:9}, hp:{value:100,max:100}, mp:{value:20,max:20}, ailment:"none", affinities:{phys:"normal"}, dodgeTN:0, boostFor:()=>1 },
    getActiveTokens: () => [tokens.get(id)], canAct: () => a.system.hp.value > 0, focusFor:()=>({multiplier:1}),
    update:async d => { for (const [k,v] of Object.entries(d)) { const path=k.split('.'); let o=a; for(const p of path.slice(0,-1))o=o[p]??={}; o[path.at(-1)]=v; } },
    rollPercentile: async tn => { const result=rolls.shift()??40; const {evaluatePercentile}=await import('../module/helpers/checks.mjs'); const r=evaluatePercentile(result,tn,{cursed:!!a.system.curseAilment}); const m=await ChatMessage.create({}); return {...r,result,messageId:m.id}; },
    rollPower: async (base,power,label,crit) => { a.powerRolls=(a.powerRolls??0)+1; return {total:(base+power+5)*(crit?2:1),isCritical:crit}; },
    applyDamage:async data=>{a.lastDamage=data;a.system.hp.value-=data.rawPower; return {finalDamage:data.rawPower};} };
  const t={actor:a,document:{uuid:id}};t.document.actor=a;t.document.object=t;tokens.set(id,t);game.actors.set(id,a);return a;
}
await check('automatic item check creates a chat card that can host continuation controls',async()=>{
  messages.clear();const a=actor('rock-user'),b=actor('rock-target');
  const render=foundry.applications.handlebars.renderTemplate;
  foundry.applications.handlebars.renderTemplate=async path=>readFileSync(new URL(`../${path.replace('systems/smt-rpg/','')}`,import.meta.url),'utf8');
  try {
    const message=await startAttackSequence({actor:a,label:'Rock',tn:100,parts:2,targets:[tokens.get(b.id)],autoSuccess:true,itemMode:true,basePower:20});
    assert.match(message.content,/<[^>]+class="[^"]*\bsmt-roll\b/);
    assert.equal(message.getFlag('smt-rpg','checkData').sequence.parts,2);
  } finally {foundry.applications.handlebars.renderTemplate=render;}
});
await check('p60 Fate can raise base TN above multi-action threshold before division',async()=>{
  const a=actor('planner');foundry.applications.api={DialogV2:{prompt:async()=>({points:1,parts:2})}};
  const result=await prepareAttackPlan(a,90,{label:'Strike'});assert.deepEqual(result,{tn:55,parts:2});assert.equal(a.system.fatePoints.value,8);delete foundry.applications.api;
});
await check('p59 no power before final check; one pending action after repeated FP',async()=>{
  messages.clear();const a=actor('hero'),b=actor('foe');rolls=[60];
  const m=await startAttackSequence({actor:a,label:'Strike',tn:50,parts:1,targets:[tokens.get(b.id)],hasPowerRoll:true,basePower:20,element:'phys',isPhysical:true});
  assert.equal(a.powerRolls,undefined);await resolveCheckBoost(m);assert.equal(a.powerRolls,undefined);
  await finalizeAttackCheck(m);assert.equal(a.powerRolls,1);assert.equal(m.getFlag('smt-rpg','checkData').resolved,true);
  const before=a.system.fatePoints.value;await resolveCheckBoost(m);await finalizeAttackCheck(m);assert.equal(a.system.fatePoints.value,before);assert.equal(a.powerRolls,1);
});
await check('p60 next part waits for reactions; incapacity cancels remaining',async()=>{
  messages.clear();const a=actor('hero2'),b=actor('foe2');rolls=[40];
  const m=await startAttackSequence({actor:a,label:'Strike',tn:60,parts:2,targets:[tokens.get(b.id)],hasPowerRoll:true,basePower:20,element:'phys',isPhysical:true});
  await finalizeAttackCheck(m);const n=messages.size;await advanceAttackSequence(m);assert.equal(messages.size,n);
  const attack=[...messages].find(x=>x.getFlag('smt-rpg','attackData'));const d=attack.getFlag('smt-rpg','attackData');d.resolved=true;d.targets.forEach(t=>t.resolved=true);a.system.hp.value=0;
  await advanceAttackSequence(m);assert.equal(messages.size,n);assert.equal(m.getFlag('smt-rpg','checkData').sequence.done,true);
});
await check('p67 ailment-only attacks are pending and dodgeable',async()=>{
  messages.clear();const a=actor('mage'),b=actor('foe3');rolls=[20];
  const m=await startAttackSequence({actor:a,label:'Sleep',tn:60,parts:2,targets:[tokens.get(b.id)],hasPowerRoll:false,basePower:0,element:'nerve',isPhysical:false,ailmentType:'sleep',ailmentRate:40});
  await finalizeAttackCheck(m);const attacks=[...messages].filter(x=>x.getFlag('smt-rpg','attackData'));assert.equal(attacks.length,1);assert.equal(attacks[0].getFlag('smt-rpg','attackData').noDodge,false);assert.equal(b.system.ailment,'none');
});
for (const [element,physical,critical,expected] of [['phys',true,false,50],['phys',true,true,50],['fire',true,false,25],['phys',false,false,50]]) await check(`p66 forced Phys crit ${element}/${physical}/${critical}`,async()=>{
  messages.clear();const a=actor('attacker'),b=actor('shocked');b.system.ailment='shock';rolls=[critical?1:40];
  const m=await startAttackSequence({actor:a,label:'Strike',tn:60,targets:[tokens.get(b.id)],basePower:20,element,isPhysical:physical,noCounter:true});
  await finalizeAttackCheck(m);const attack=[...messages].find(x=>x.getFlag('smt-rpg','attackData'));await resolveAttack(attack,0,true);assert.equal(b.lastDamage.rawPower,expected);
});
await check('p106 Pinhole passes halved resistance through sanitized riders',async()=>{
  messages.clear();const a=actor('gunner'),b=actor('armored');b.system.physicalResistance=21;rolls=[40];
  const m=await startAttackSequence({actor:a,label:'Pin',tn:60,targets:[tokens.get(b.id)],basePower:20,noCounter:true,riders:{halvesTargetResist:true,halvesTargetDodge:true}});
  await finalizeAttackCheck(m);const attack=[...messages].find(x=>x.getFlag('smt-rpg','attackData'));await resolveAttack(attack,0,true);assert.equal(b.lastDamage.resistanceOverride,10);
});
await check('p64 zero-power fumble hits self without dodge and retains ailment',async()=>{
  messages.clear();const a=actor('fumbler'),b=actor('enemy');rolls=[100];canvas.tokens.placeables=[tokens.get(a.id),tokens.get(b.id)];tokens.get(a.id).document.disposition=1;tokens.get(b.id).document.disposition=-1;
  const m=await startAttackSequence({actor:a,label:'Sleep',tn:60,targets:[tokens.get(b.id)],hasPowerRoll:false,element:'nerve',isPhysical:false,ailmentType:'sleep',ailmentRate:40});
  await finalizeAttackCheck(m);const attack=[...messages].find(x=>x.getFlag('smt-rpg','attackData')).getFlag('smt-rpg','attackData');
  assert.equal(attack.rawPower,0);assert.equal(attack.noDodge,true);assert.equal(attack.targets[0].targetTokenUuid,a.id);assert.equal(attack.ailmentType,'sleep');assert.equal(a.system.curseAilment,true);
});
await check('closed attack cannot apply an unresolved row',async()=>{
  messages.clear();const a=actor('a'),b=actor('b');rolls=[40];const m=await startAttackSequence({actor:a,label:'Strike',tn:60,targets:[tokens.get(b.id)],basePower:20});await finalizeAttackCheck(m);
  const attack=[...messages].find(x=>x.getFlag('smt-rpg','attackData'));attack.getFlag('smt-rpg','attackData').resolved=true;await resolveAttack(attack,0,true);assert.equal(b.system.hp.value,100);
});
await check('old damage card cannot rewind a later hit or spend FP',async()=>{
  const a=actor('old');a.system.hp.value=3;const m=await ChatMessage.create({});await m.setFlag('smt-rpg','damageData',{targetTokenUuid:a.id,hpBefore:100,currentDamage:20,resolved:false});
  await resolveHalveDamage(m);assert.equal(a.system.hp.value,3);assert.equal(a.system.fatePoints.value,9);assert.equal(m.getFlag('smt-rpg','damageData').resolved,true);
});
await check('p62 Bless cancels every pending target before effects',async()=>{
  messages.clear();const a=actor('caster'),b=actor('victim');rolls=[40];const m=await startAttackSequence({actor:a,label:'Strike',tn:60,targets:[tokens.get(b.id)],basePower:20});await finalizeAttackCheck(m);
  const attack=[...messages].find(x=>x.getFlag('smt-rpg','attackData'));assert.equal(canCancelPendingAttack(attack),true);await cancelPendingAttack(attack);await resolveAttack(attack,0,true);assert.equal(b.system.hp.value,100);assert.equal(canCancelPendingAttack(attack),false);
});
await check('p108 suicide cost is paid even when the attack misses',async()=>{
  messages.clear();const a=actor('suicide'),b=actor('survivor');rolls=[90];
  const m=await startAttackSequence({actor:a,label:'Kamikaze',tn:60,targets:[tokens.get(b.id)],basePower:20,selfKO:true});
  await finalizeAttackCheck(m);assert.equal(a.system.hp.value,0);assert.equal(a.system.deathAilment,true);
  assert.equal([...messages].filter(x=>x.getFlag('smt-rpg','attackData')).length,0);
});
await check('p66 Stun caps Fate-boosted planning TN and prevents multi-action',async()=>{
  const a=actor('stunned');a.system.ailment='stun';foundry.applications.api={DialogV2:{prompt:async()=>({points:5,parts:2})}};
  const plan=await prepareAttackPlan(a,20,{label:'Strike'});assert.deepEqual(plan,{tn:25,parts:1});delete foundry.applications.api;
});
await check('p110 real basic strike heals Drain Attack from actual damage',async()=>{
  messages.clear();const a=actor('drainer'),b=actor('drained');rolls=[40];
  a.items=[{name:'Drain Attack',type:'skill',system:{skillType:'passive'}}];a.system.hp.value=10;
  a.system.strengthTN=60;a.system.basePhysicalPower=20;a.spendAction=async()=>true;
  b.system.physicalResistance=0;b.system.magicalResistance=0;b.system.categoryAffinities={};
  b.applyDamage=SMTActor.prototype.applyDamage.bind(b);b._applyDamageNow=SMTActor.prototype._applyDamageNow.bind(b);
  const check=await performBasicStrike(a,{targets:[tokens.get(b.id)]});await finalizeAttackCheck(check);
  const attack=[...messages].find(x=>x.getFlag('smt-rpg','attackData'));await resolveAttack(attack,0,true);
  assert.equal(b.system.hp.value,75);assert.equal(a.system.hp.value,16);
});
await check('Gods Curse caster may reroll the ailment selection before target cards exist',async()=>{
  messages.clear();const a=actor('samael'),b=actor('victim');a.system.fatePoints.value=1;rolls=[40,1,9];
  const m=await startAttackSequence({actor:a,label:'Gods Curse',tn:60,targets:[tokens.get(b.id)],hasPowerRoll:false,randomAilment:true,ailmentRate:60});
  foundry.applications.api={DialogV2:{wait:async()=>{assert.equal([...messages].some(x=>x.getFlag('smt-rpg','attackData')),false);return 'reroll';}}};
  await finalizeAttackCheck(m);delete foundry.applications.api;
  const attack=[...messages].find(x=>x.getFlag('smt-rpg','attackData'));assert.equal(attack.getFlag('smt-rpg','attackData').ailmentType,'stun');assert.equal(a.system.fatePoints.value,0);
});
for(const ailment of ['stone','sleep'])await check(`affected PC can reroll ${ailment==='stone'?'shatter':'conditional kill'} before Death`,async()=>{
  messages.clear();const a=actor('source'),b=actor('affected');b.system.ailment=ailment;b.system.fatePoints.value=1;rolls=[40,10,90];
  const m=await startAttackSequence({actor:a,label:'Strike',tn:60,targets:[tokens.get(b.id)],basePower:20,noCounter:true,riders:ailment==='sleep'?{killCondition:{ailment:'sleep',rate:50}}:null});
  await finalizeAttackCheck(m);foundry.applications.api={DialogV2:{wait:async()=> 'reroll'}};
  const attack=[...messages].find(x=>x.getFlag('smt-rpg','attackData'));await resolveAttack(attack,0,true);delete foundry.applications.api;
  assert.equal(b.system.hp.value,75);assert.equal(!!b.system.deathAilment,false);assert.equal(b.system.fatePoints.value,0);assert.equal(a.system.fatePoints.value,9);
});await check('a failed power roll leaves the check resumable; the retry keeps Focus and posts one attack',async()=>{
  messages.clear();const a=actor('retry25'),b=actor('target25');rolls=[30];
  a.focusOn=true;a.focusFor=()=>a.focusOn?{multiplier:2,consumed:true}:{multiplier:1};
  a.clearFocus=async()=>{a.focusOn=false;a.clears=(a.clears??0)+1;};
  const m=await startAttackSequence({actor:a,label:'Strike',tn:60,parts:1,targets:[tokens.get(b.id)],hasPowerRoll:true,basePower:20,element:'phys',isPhysical:true});
  const roll=a.rollPower;let fail=true,multiplier=null;
  a.rollPower=async(...x)=>{if(fail){fail=false;throw new Error('simulated power failure');}multiplier=x[6];return roll(...x);};
  await assert.rejects(finalizeAttackCheck(m),/simulated power failure/);
  await finalizeAttackCheck(m);
  const attacks=()=>[...messages].filter(x=>x.getFlag('smt-rpg','attackData')).length;
  assert.equal(attacks(),1);assert.equal(multiplier,2);assert.equal(a.clears,1);
  assert.ok(!m.getFlag('smt-rpg','checkData').finalizing);
  await finalizeAttackCheck(m);assert.equal(attacks(),1);
});

await check('a fight that ends finishes its resolved attacks, so they stop holding the attacker',async()=>{
  // Seen live: the fight ended on a committed, resolved strike, and the attacker's next
  // action was refused ("Resolve this part's attacks") until the old card's Finish was pressed.
  messages.clear();
  const { finishSequencesOfCombat } = await import("../module/helpers/combat-sequence.mjs");
  const mk = async (flags, timestamp = 50) => { const m = await ChatMessage.create({ timestamp }); Object.assign(m.flags, flags); return m; };
  const seq = { done: false, part: 0, parts: 2, shot: 0, shots: 1 };
  const done = await mk({ checkData: { deferred: true, resolved: true, actorTokenUuid: 'hero', sequence: { ...seq } } });
  await mk({ attackData: { checkMessageId: done.id, resolved: true, targets: [{ resolved: true }] } });
  const open = await mk({ checkData: { deferred: true, resolved: true, actorTokenUuid: 'hero', sequence: { ...seq } } });
  await mk({ attackData: { checkMessageId: open.id, resolved: false, targets: [{ resolved: false }] } });
  const uncommitted = await mk({ checkData: { deferred: true, resolved: false, actorTokenUuid: 'hero', sequence: { ...seq } } });
  const stranger = await mk({ checkData: { deferred: true, resolved: true, actorTokenUuid: 'someone-else', sequence: { ...seq } } });
  const older = await mk({ checkData: { deferred: true, resolved: true, actorTokenUuid: 'hero', sequence: { ...seq } } }, 1);
  const combat = { _stats: { createdTime: 10 }, combatants: [{ token: { uuid: 'hero' }, actor: { id: 'hero', uuid: 'Actor.hero' } }] };
  const finished = await finishSequencesOfCombat(combat);
  assert.deepEqual(finished, [done.id]);
  assert.equal(done.getFlag('smt-rpg','checkData').sequence.done, true);
  for (const m of [open, uncommitted, stranger, older]) assert.equal(m.getFlag('smt-rpg','checkData').sequence.done, false);
  assert.match(readFileSync(new URL('../smt-rpg.mjs', import.meta.url), 'utf8'), /Hooks\.on\("deleteCombat"[\s\S]{0,400}finishSequencesOfCombat\(combat\)/);
});

await check('after a reload the open cards shown in chat get their controls back',async()=>{
  // Seen live: after a reload the Commit and Finish buttons were gone from every open card.
  messages.clear();
  const { refreshSequenceControls } = await import("../module/helpers/combat-sequence.mjs");
  const mk = async flags => { const m = await ChatMessage.create({}); Object.assign(m.flags, flags); return m; };
  const uncommitted = await mk({ checkData: { deferred: true, resolved: false, sequence: { done: false } } });
  const finishing = await mk({ checkData: { deferred: true, resolved: true, sequence: { done: false } } });
  const counter = await mk({ counterData: { resolved: false } });
  const done = await mk({ checkData: { deferred: true, resolved: true, sequence: { done: true } } });
  const notShown = await mk({ checkData: { deferred: true, resolved: false, sequence: { done: false } } });
  const shown = new Set([uncommitted, finishing, counter, done].map(m => m.id));
  const updated = [];
  globalThis.document = { querySelector: sel => shown.has(sel.match(/data-message-id="([^"]+)"/)?.[1]) ? {} : null };
  globalThis.ui.chat = { updateMessage: async m => { updated.push(m.id); } };
  try { await refreshSequenceControls(); } finally { delete globalThis.document; delete globalThis.ui.chat; }
  assert.deepEqual(updated, [uncommitted.id, finishing.id, counter.id]);
  assert.ok(!updated.includes(notShown.id));
  assert.match(readFileSync(new URL('../smt-rpg.mjs', import.meta.url), 'utf8'), /registerCombatSequenceControls\(\);\s*await refreshSequenceControls\(\);/);
});

await check('an attack still resolving when its fight ends finishes once its cards settle',async()=>{
  // Seen live: the fight was deleted while a boss's Halve Damage prompt was open on the
  // attack card; the card resolved afterwards and the attacker stayed held.
  messages.clear();
  const { finishSequencesOfCombat, finishSettledSequences } = await import("../module/helpers/combat-sequence.mjs");
  const mk = async (flags, timestamp = 50) => { const m = await ChatMessage.create({ timestamp }); Object.assign(m.flags, flags); return m; };
  const seq = { done: false, part: 0, parts: 1, shot: 0, shots: 1 };
  const check = await mk({ checkData: { deferred: true, resolved: true, actorTokenUuid: 'hero', sequence: { ...seq } } });
  const card = await mk({ attackData: { checkMessageId: check.id, resolved: false, targets: [{ resolved: false }] } });
  const unrelated = await mk({ checkData: { deferred: true, resolved: true, actorTokenUuid: 'hero', sequence: { ...seq } } }, 5);
  await mk({ attackData: { checkMessageId: unrelated.id, resolved: true, targets: [{ resolved: true }] } }, 5);
  const combat = { _stats: { createdTime: 10 }, combatants: [{ token: { uuid: 'hero' }, actor: { id: 'hero', uuid: 'Actor.hero' } }] };
  assert.deepEqual(await finishSequencesOfCombat(combat), []);
  assert.equal(check.getFlag('smt-rpg','checkData').sequence.done, false);
  assert.equal(check.getFlag('smt-rpg','checkData').sequence.closeWhenSettled, true);
  assert.deepEqual(await finishSettledSequences(), [], 'still resolving: stays open');
  card.flags.attackData = { ...card.flags.attackData, resolved: true, targets: [{ resolved: true }] };
  assert.deepEqual(await finishSettledSequences(), [check.id]);
  assert.equal(check.getFlag('smt-rpg','checkData').sequence.done, true);
  assert.equal(unrelated.getFlag('smt-rpg','checkData').sequence.done, false, 'an attack never marked is left alone');
  assert.match(readFileSync(new URL('../smt-rpg.mjs', import.meta.url), 'utf8'), /async function _endSettledCombats\(\) \{[\s\S]{0,300}finishSettledSequences\(\)/);
});

console.log(`${passed} passed, ${failed} failed`);process.exitCode=failed?1:0;

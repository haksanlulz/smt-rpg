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
// p.105: Focus doubles "the total power of their next basic strike or physical attack".
// A fumbled hit check turns that attack on the user or allies (p.57) but it is still
// that attack, so the doubling stays.
await check('p105 Focus still doubles a fumbled physical attack',async()=>{
  messages.clear();const a=actor('focusfumbler'),b=actor('focusfoe');rolls=[100];canvas.tokens.placeables=[tokens.get(a.id),tokens.get(b.id)];tokens.get(a.id).document.disposition=1;tokens.get(b.id).document.disposition=-1;
  a.focusOn=true;a.focusFor=()=>a.focusOn?{multiplier:2,consumed:true}:{multiplier:1};a.clearFocus=async()=>{a.focusOn=false;};
  const roll=a.rollPower;let multiplier=null;a.rollPower=async(...x)=>{multiplier=x[6];return roll(...x);};
  const m=await startAttackSequence({actor:a,label:'Strike',tn:60,parts:1,targets:[tokens.get(b.id)],hasPowerRoll:true,basePower:20,element:'phys',isPhysical:true});
  await finalizeAttackCheck(m);assert.equal(multiplier,2);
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
  // A fight that ends on a committed, resolved strike leaves the attacker's next action
  // free, with no need to press the old card's Finish.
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
  assert.deepEqual(finished, [done.id, open.id, uncommitted.id]);
  assert.equal(done.getFlag('smt-rpg','checkData').sequence.done, true);
  // A check never committed is cancelled with its fight, so it cannot resolve afterwards.
  assert.deepEqual([uncommitted.getFlag('smt-rpg','checkData').cancelled, uncommitted.getFlag('smt-rpg','checkData').sequence.done], [true, true]);
  // An attack still waiting on its card is cancelled with the fight.
  assert.equal(open.getFlag('smt-rpg','checkData').sequence.done, true);
  for (const m of [stranger, older]) assert.equal(m.getFlag('smt-rpg','checkData').sequence.done, false);
  assert.match(readFileSync(new URL('../smt-rpg.mjs', import.meta.url), 'utf8'), /Hooks\.on\("deleteCombat"[\s\S]{0,400}finishSequencesOfCombat\(combat\)/);
});

// An attack still waiting on Dodge or Apply Damage when its fight is deleted is
// cancelled, so an unanswered card leaves the attacker free to act, a talk outside
// combat included. A target already resolved keeps its result.
await check('a fight that ends cancels attacks still waiting on Dodge or Apply Damage',async()=>{
  messages.clear();
  const { finishSequencesOfCombat } = await import("../module/helpers/combat-sequence.mjs");
  const { attackInFlight } = await import("../module/helpers/attack-state.mjs");
  const mk = async (flags, timestamp = 50) => { const m = await ChatMessage.create({ timestamp }); Object.assign(m.flags, flags); return m; };
  const seq = { done: false, part: 0, parts: 1, shot: 0, shots: 1 };
  const check = await mk({ checkData: { deferred: true, resolved: true, actorTokenUuid: 'hero', sequence: { ...seq } } });
  const card = await mk({ attackData: { checkMessageId: check.id, resolved: false, targets: [{ name: 'a', resolved: false }, { name: 'b', resolved: true, outcome: 'hit' }] } });
  const counter = await mk({ counterData: { parentCheckId: check.id, resolved: false } });
  const combat = { _stats: { createdTime: 10 }, combatants: [{ token: { uuid: 'hero' }, actor: { id: 'hero', uuid: 'Actor.hero' } }] };
  assert.deepEqual(await finishSequencesOfCombat(combat), [check.id]);
  const after = card.getFlag('smt-rpg','attackData');
  assert.equal(after.resolved, true);
  assert.deepEqual(after.targets.map(t => t.resolved), [true, true]);
  assert.equal(after.targets[1].outcome, 'hit', 'a resolved target keeps its result');
  assert.equal(counter.getFlag('smt-rpg','counterData').resolved, true);
  assert.equal(attackInFlight(check.getFlag('smt-rpg','checkData')), false, 'the attacker is no longer held');
});
await check('after a reload the open cards shown in chat get their controls back',async()=>{
  // After a reload every open card gets its Commit and Finish buttons back.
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
  assert.match(readFileSync(new URL('../smt-rpg.mjs', import.meta.url), 'utf8'), /registerCombatSequenceControls\(\);[\s\S]{0,200}await refreshSequenceControls\(\);/);
});

await check('an attack still resolving when its fight ends finishes once its cards settle',async()=>{
  // The fight is deleted while a boss's Halve Damage prompt is open on the attack card;
  // once the card resolves the attacker is released.
  messages.clear();
  const { finishSequencesOfCombat, finishSettledSequences } = await import("../module/helpers/combat-sequence.mjs");
  const mk = async (flags, timestamp = 50) => { const m = await ChatMessage.create({ timestamp }); Object.assign(m.flags, flags); return m; };
  const seq = { done: false, part: 0, parts: 1, shot: 0, shots: 1 };
  const check = await mk({ checkData: { deferred: true, resolved: true, actorTokenUuid: 'hero', sequence: { ...seq } } });
  const card = await mk({ attackData: { checkMessageId: check.id, resolved: false, targets: [{ resolved: false }] } });
  const { combatLocks } = await import("../module/helpers/combat.mjs");
  combatLocks.add(`${card.id}:0`);
  const unrelated = await mk({ checkData: { deferred: true, resolved: true, actorTokenUuid: 'hero', sequence: { ...seq } } }, 5);
  await mk({ attackData: { checkMessageId: unrelated.id, resolved: true, targets: [{ resolved: true }] } }, 5);
  const combat = { _stats: { createdTime: 10 }, combatants: [{ token: { uuid: 'hero' }, actor: { id: 'hero', uuid: 'Actor.hero' } }] };
  assert.deepEqual(await finishSequencesOfCombat(combat), []);
  assert.equal(check.getFlag('smt-rpg','checkData').sequence.done, false);
  assert.equal(check.getFlag('smt-rpg','checkData').sequence.closeWhenSettled, true);
  assert.deepEqual(await finishSettledSequences(), [], 'still resolving: stays open');
  combatLocks.delete(`${card.id}:0`);
  card.flags.attackData = { ...card.flags.attackData, resolved: true, targets: [{ resolved: true }] };
  assert.deepEqual(await finishSettledSequences(), [check.id]);
  assert.equal(check.getFlag('smt-rpg','checkData').sequence.done, true);
  assert.equal(unrelated.getFlag('smt-rpg','checkData').sequence.done, false, 'an attack never marked is left alone');
  assert.match(readFileSync(new URL('../smt-rpg.mjs', import.meta.url), 'utf8'), /async function _endSettledCombats\(\) \{[\s\S]{0,300}finishSettledSequences\(\)/);
  // The GM's client can reload between the last card settling and the update that
  // closes the attack, so the check also runs once the world is ready.
  assert.match(readFileSync(new URL('../smt-rpg.mjs', import.meta.url), 'utf8'), /Hooks\.once\("ready"[\s\S]{0,1200}await refreshSequenceControls\(\);[\s\S]{0,300}await _endSettledCombats\(\);/);
});

await check('an attack still being committed when its fight ends finishes once the commit completes',async()=>{
  messages.clear(); actor('hero');
  const { finishSequencesOfCombat, finishSettledSequences } = await import("../module/helpers/combat-sequence.mjs");
  const stage = { focusMultiplier: 1, focusToClear: false, ailmentType: null, power: { total: 10, isCritical: false }, groups: [{ uuids: [], noDodge: false }], posted: [0] };
  const m = await ChatMessage.create({ timestamp: 50 });
  m.flags.checkData = { deferred: true, resolved: true, isSuccess: true, finalizing: stage, actorTokenUuid: 'hero', targetTokenUuids: [],
    sequence: { done: false, part: 0, parts: 1, shot: 0, shots: 1 } };
  const combat = { _stats: { createdTime: 10 }, combatants: [{ token: { uuid: 'hero' }, actor: { id: 'hero', uuid: 'Actor.hero' } }] };
  await finishSequencesOfCombat(combat);
  assert.equal(m.getFlag('smt-rpg','checkData').sequence.closeWhenSettled, true, 'a commit in progress is marked to close');
  await finalizeAttackCheck(m);
  const after = m.getFlag('smt-rpg','checkData');
  assert.equal(after.finalizing, false);
  assert.equal(after.sequence.closeWhenSettled, true, 'the commit keeps the mark');
  assert.deepEqual(await finishSettledSequences(), [m.id]);
  assert.equal(m.getFlag('smt-rpg','checkData').sequence.done, true);
});

await check('deleting the last pending card re-enables the parent card\'s continue button',async()=>{
  messages.clear();
  const { registerCombatSequenceControls } = await import("../module/helpers/combat-sequence.mjs");
  const parent = await ChatMessage.create({}); parent.flags.checkData = { deferred: true, resolved: true, actorTokenUuid: 'hero', sequence: { done: false, part: 0, parts: 2 } };
  const child = await ChatMessage.create({}); child.flags.attackData = { checkMessageId: parent.id, resolved: false, targets: [{ resolved: false }] };
  const handlers = {}; const hooks = globalThis.Hooks;
  globalThis.Hooks = { on: (name, fn) => { (handlers[name] ??= []).push(fn); } };
  const updated = [];
  globalThis.document = { querySelector: () => ({}) };
  globalThis.ui.chat = { updateMessage: async msg => { updated.push(msg.id); } };
  try {
    registerCombatSequenceControls();
    messages.delete(child.id);
    for (const fn of handlers.deleteChatMessage ?? []) await fn(child);
  } finally { globalThis.Hooks = hooks; delete globalThis.document; delete globalThis.ui.chat; }
  assert.deepEqual(updated, [parent.id]);
});

// p.106 (corrected printing): Pinhole "is treated as a physical attack", the exception
// p.113 names to firearms never making one. It keeps its Agility check, firearm power
// and bullet, and gains what a physical attack gets: Focus (p.105), Might and Powerful
// Strikes (p.110). An ordinary firearm shot gets none of them.
for (const pinhole of [true, false]) await check(`p106 ${pinhole ? 'Pinhole' : 'a plain shot'} ${pinhole ? 'takes' : 'does not take'} physical-attack benefits`, async () => {
  messages.clear(); globalThis.Item ??= class {};
  const { default: SMTItem } = await import('../module/documents/item.mjs');
  const a = actor(`pin-${pinhole}`), b = actor(`pinfoe-${pinhole}`); rolls = [40];
  const gun = { id: 'gun', type: 'gear', system: { gearType: 'weapon-ranged', equipped: true, ammo: { value: 5 } }, update: async d => { gun.system.ammo.value = d['system.ammo.value']; } };
  a.items = [gun]; a.items.get = id => a.items.find(i => i.id === id);
  a.system.rangedWeapon = { tn: 60, power: 30 }; a.system.hasMightPassive = true; a.system.physicalPowerBonusDice = '1d10';
  a.focusOn = true; a.focusFor = () => a.focusOn ? { multiplier: 2, consumed: true } : { multiplier: 1 }; a.clearFocus = async () => { a.focusOn = false; };
  let powerArgs = null; const roll = a.rollPower; a.rollPower = async (...x) => { powerArgs = x; return roll(...x); };
  const skill = Object.assign(Object.create(SMTItem.prototype), { id: 'pin', name: 'Pinhole', type: 'skill',
    system: { skillType: 'ranged-attack', power: 0, targets: '1', shots: 1, treatedAsPhysical: pinhole, halvesTargetResist: pinhole, halvesTargetDodge: pinhole } });
  const m = await skill._rangedAttack(a, { tn: 60, parts: 1 }, [tokens.get(b.id)]);
  assert.equal(m.getFlag('smt-rpg', 'checkData').hasMight, pinhole, 'Might widens the critical');
  await finalizeAttackCheck(m);
  assert.equal(powerArgs[6], pinhole ? 2 : 1, 'Focus doubles the power');
  assert.equal(powerArgs[4], pinhole ? '1d10' : '', 'Powerful Strikes adds its die');
  assert.equal(gun.system.ammo.value, 4, 'one bullet either way');
  assert.equal(a.focusOn, !pinhole, 'only the physical attack spends Focus');
});
// p.106 Double Tap: "Perform 2 Shoot actions. You must still roll AG TNs for the
// attacks. They may be multi-actioned." Activating it is automatic, but each Shoot
// rolls and may be multi-actioned like any Shoot: its parts run consecutively (p.59),
// each costs a bullet (p.113), and the 8 MP is paid once, for Double Tap itself.
await check('p106 Double Tap offers a multi-action plan for its Shoot checks', async () => {
  globalThis.Item ??= class {};
  const { default: SMTItem } = await import('../module/documents/item.mjs');
  const tap = Object.assign(Object.create(SMTItem.prototype), { type: 'skill', system: { skillType: 'ranged-attack', autoSuccess: true, shots: 2 } });
  const focus = Object.assign(Object.create(SMTItem.prototype), { type: 'skill', system: { skillType: 'support', autoSuccess: true } });
  assert.equal(tap.autoSucceedsCheck, false);
  assert.equal(focus.autoSucceedsCheck, true);
  assert.match(readFileSync(new URL('../module/documents/item.mjs', import.meta.url), 'utf8'), /prepareAttackPlan\([^;]*autoSuccess: this\.autoSucceedsCheck/);
});
await check('p106 a multi-actioned Double Tap fires each Shoot\'s parts in turn and pays its MP once', async () => {
  messages.clear(); globalThis.Item ??= class {};
  const { default: SMTItem } = await import('../module/documents/item.mjs');
  const a = actor('tapper'), b = actor('tapped');
  const gun = { id: 'gun', system: { ammo: { value: 10 } }, update: async d => { gun.system.ammo.value = d['system.ammo.value']; } };
  const tap = Object.assign(Object.create(SMTItem.prototype), { id: 'tap', name: 'Double Tap', system: { autoSuccess: true, cost: { resource: 'mp', value: 8 }, useLimit: null } });
  a.items = [gun, tap]; a.items.get = id => a.items.find(i => i.id === id); a.spendSkillUse = async () => true;
  const order = [];
  const settle = () => { for (const card of [...messages].filter(x => x.getFlag('smt-rpg', 'attackData'))) { const d = card.getFlag('smt-rpg', 'attackData'); d.resolved = true; d.targets.forEach(t => t.resolved = true); } };
  rolls = Array(8).fill(40);
  let m = await startAttackSequence({ actor: a, skillId: 'tap', weaponId: 'gun', shots: 2, parts: 2, label: 'Double Tap', tn: 60, targets: [tokens.get(b.id)], hasPowerRoll: true, basePower: 20, element: 'phys', isPhysical: true, noCounter: true });
  while (m) {
    const seq = m.getFlag('smt-rpg', 'checkData').sequence; order.push(`${seq.shot}.${seq.part}`);
    await finalizeAttackCheck(m); settle(); m = await advanceAttackSequence(m);
  }
  assert.deepEqual(order, ['0.0', '0.1', '1.0', '1.1']);
  assert.equal(a.system.mp.value, 20, 'Double Tap is not paid again');
  assert.equal(gun.system.ammo.value, 6, 'a bullet per check');
});
// p.59: a multi-action performs "the same action two or three times", and each part is
// an action of its own. Poison's per-action HP loss and Panic's replacement chance
// (p.66-67) therefore come for every later part, whatever the action is: a basic
// strike, a firearm shot, an item or a skill. Panic replacing a part ends the
// multi-action (p.60: prevented from acting, the remaining parts are lost).
async function secondPart({ kind, ailment, rollsBefore }) {
  messages.clear(); const a = actor(`ma-${kind}-${ailment}`), b = actor(`mt-${kind}-${ailment}`);
  a.system.ailment = 'none'; rolls = [40];
  const extra = {};
  if (kind === 'weapon') { const gun = { id: 'gun', system: { ammo: { value: 5 } }, update: async d => { gun.system.ammo.value = d['system.ammo.value']; } }; a.items = [gun]; a.items.get = id => a.items.find(i => i.id === id); extra.weaponId = 'gun'; }
  if (kind === 'item') { const rock = { id: 'rock', system: { quantity: 3 }, update: async d => { rock.system.quantity = d['system.quantity']; } }; a.items = [rock]; a.items.get = id => a.items.find(i => i.id === id); extra.consumableId = 'rock'; extra.itemMode = true; }
  if (kind === 'skill') { globalThis.Item ??= class {}; const { default: SMTItem } = await import('../module/documents/item.mjs'); const sk = Object.assign(Object.create(SMTItem.prototype), { id: 'sk', name: 'Lunge', system: { cost: { resource: 'hp', value: 5 }, useLimit: null } }); a.items = [sk]; a.items.get = id => a.items.find(i => i.id === id); a.spendSkillUse = async () => true; extra.skillId = 'sk'; }
  const m = await startAttackSequence({ actor: a, label: kind, tn: 60, parts: 2, targets: [tokens.get(b.id)], hasPowerRoll: true, basePower: 20, element: 'phys', isPhysical: true, ...extra });
  await finalizeAttackCheck(m);
  for (const card of [...messages].filter(x => x.getFlag('smt-rpg', 'attackData'))) { const d = card.getFlag('smt-rpg', 'attackData'); d.resolved = true; d.targets.forEach(t => t.resolved = true); }
  a.system.ailment = ailment; a.system.hp.value = 100; rolls = [...rollsBefore, 40];
  const checks = () => [...messages].filter(x => x.getFlag('smt-rpg', 'checkData')).length;
  const before = checks();
  game.combat = { started: true, round: 1 };
  try { await advanceAttackSequence(m); } finally { game.combat = null; }
  return { a, newParts: checks() - before };
}
for (const kind of ['basic', 'weapon', 'item', 'skill']) {
  await check(`p59/p66 Poison drains on the second part of a ${kind} multi-action`, async () => {
    const { a, newParts } = await secondPart({ kind, ailment: 'poison', rollsBefore: [7] });
    assert.equal(newParts, 1);
    assert.equal(a.system.hp.value, kind === 'skill' ? 88 : 93);
  });
  await check(`p59/p67 Panic can replace the second part of a ${kind} multi-action`, async () => {
    const { newParts } = await secondPart({ kind, ailment: 'panic', rollsBefore: [10, 3] });
    assert.equal(newParts, 0);
  });
  await check(`p67 a steady panicker still takes the second part of a ${kind} multi-action`, async () => {
    const { newParts } = await secondPart({ kind, ailment: 'panic', rollsBefore: [90] });
    assert.equal(newParts, 1);
  });
}

// A later part waits on its ailment prompts. If the fight ends while one is open, the
// part does not start (and its prompt spends no Fate).
for (const kind of ['basic', 'skill']) {
  await check(`a ${kind} multi-action's later part does not start after its fight ended`, async () => {
    messages.clear(); const a = actor(`late-${kind}`), b = actor(`late-t-${kind}`);
    a.system.ailment = 'none'; rolls = [40];
    const extra = {};
    if (kind === 'skill') { globalThis.Item ??= class {}; const { default: SMTItem } = await import('../module/documents/item.mjs'); const sk = Object.assign(Object.create(SMTItem.prototype), { id: 'sk', name: 'Lunge', system: { cost: { resource: 'hp', value: 5 }, useLimit: null } }); a.items = [sk]; a.items.get = id => a.items.find(i => i.id === id); a.spendSkillUse = async () => true; extra.skillId = 'sk'; }
    const m = await startAttackSequence({ actor: a, label: kind, tn: 60, parts: 2, targets: [tokens.get(b.id)], hasPowerRoll: true, basePower: 20, element: 'phys', isPhysical: true, ...extra });
    await finalizeAttackCheck(m);
    for (const card of [...messages].filter(x => x.getFlag('smt-rpg', 'attackData'))) { const d = card.getFlag('smt-rpg', 'attackData'); d.resolved = true; d.targets.forEach(t => t.resolved = true); }
    a.type = 'fiend'; a.system.isBoss = true; a.system.curseAilment = true; a.system.fatePoints = { value: 2, max: 3 }; a.system.hp.value = 100; rolls = [90, 40];
    const checks = () => [...messages].filter(x => x.getFlag('smt-rpg', 'checkData')).length;
    const before = checks();
    const api = globalThis.foundry.applications.api;
    globalThis.foundry.applications.api = { ...(api ?? {}), DialogV2: { wait: async () => { game.combat = null; return 'reroll'; } } };
    game.combat = { id: 'c', started: true, round: 1, turn: 0 };
    try { await advanceAttackSequence(m); } finally { game.combat = null; globalThis.foundry.applications.api = api; }
    assert.deepEqual([checks() - before, a.system.fatePoints.value, a.system.hp.value], [0, 2, 100]);
  });
}

// The planner explains the thresholds this world uses: under the multiAction200 "three"
// ruling, three parts start at 200%, not above it.
await check('the attack planner states the multiAction200 ruling in force', async () => {
  const lang = JSON.parse(readFileSync(new URL('../lang/en.json', import.meta.url), 'utf8'));
  assert.match(lang['SMT.Combat.PlanAttack'], /over 200% for three/);
  assert.match(lang['SMT.Combat.PlanAttack200'] ?? '', /200% or more for three/);
  const src = readFileSync(new URL('../module/helpers/combat-sequence.mjs', import.meta.url), 'utf8');
  assert.match(src, /ruling\("multiAction200"\) === "three" \? "SMT\.Combat\.PlanAttack200" : "SMT\.Combat\.PlanAttack"/);
});

// p.59: a multi-action's parts run in the turn that started it. A part left unfinished
// cannot be continued on a later turn.
await check('a multi-action left unfinished does not continue on a later turn', async () => {
  messages.clear(); const a = actor('carry'), b = actor('carry-t');
  a.system.ailment = 'none'; rolls = [40];
  game.combat = { id: 'c', started: true, round: 1, turn: 0 };
  let m;
  try {
    m = await startAttackSequence({ actor: a, label: 'strike', tn: 60, parts: 2, targets: [tokens.get(b.id)], hasPowerRoll: true, basePower: 20, element: 'phys', isPhysical: true });
    await finalizeAttackCheck(m);
    for (const card of [...messages].filter(x => x.getFlag('smt-rpg', 'attackData'))) { const d = card.getFlag('smt-rpg', 'attackData'); d.resolved = true; d.targets.forEach(t => t.resolved = true); }
    const checks = () => [...messages].filter(x => x.getFlag('smt-rpg', 'checkData')).length;
    const before = checks(); rolls = [40];
    game.combat = { id: 'c', started: true, round: 2, turn: 0 };
    await advanceAttackSequence(m);
    assert.deepEqual([checks() - before, m.getFlag('smt-rpg', 'checkData').sequence.done], [0, true]);
  } finally { game.combat = null; }
});

// p.106 Double Tap "Perform 2 Shoot actions": the second Shoot is an action, so the
// per-action ailments (p.66-67) apply to it too.
await check('p66/p106 Poison drains on the second Shoot of a two-shot skill', async () => {
  messages.clear(); const a = actor('dt-poison'), b = actor('dt-target');
  a.system.ailment = 'none'; rolls = [40];
  const gun = { id: 'gun', system: { ammo: { value: 5 } }, update: async d => { gun.system.ammo.value = d['system.ammo.value']; } };
  a.items = [gun]; a.items.get = id => a.items.find(i => i.id === id);
  const m = await startAttackSequence({ actor: a, label: 'Double Tap', tn: 60, shots: 2, parts: 1, weaponId: 'gun', targets: [tokens.get(b.id)], hasPowerRoll: true, basePower: 20, element: 'phys', isPhysical: true, noCounter: true });
  await finalizeAttackCheck(m);
  for (const card of [...messages].filter(x => x.getFlag('smt-rpg', 'attackData'))) { const d = card.getFlag('smt-rpg', 'attackData'); d.resolved = true; d.targets.forEach(t => t.resolved = true); }
  a.system.ailment = 'poison'; a.system.hp.value = 100; rolls = [7, 40];
  const checks = () => [...messages].filter(x => x.getFlag('smt-rpg', 'checkData')).length;
  const before = checks();
  game.combat = { started: true, round: 1 };
  try { await advanceAttackSequence(m); } finally { game.combat = null; }
  assert.equal(checks() - before, 1, 'the second Shoot rolls');
  assert.equal(a.system.hp.value, 93, 'Poison drained on the second Shoot');
});

// An attack check committed after its turn passed, or after its attacker fell, rolls no
// power and posts no attack: the action belonged to that turn and that living attacker.
for (const situation of ['turn-passed', 'attacker-dead']) await check(`a check committed with its ${situation} does not attack`, async () => {
  messages.clear(); const a = actor(`late-${situation}`), b = actor(`late-${situation}-t`); rolls = [40];
  game.combat = { id: 'c', started: true, round: 1, turn: 0 };
  try {
    const m = await startAttackSequence({ actor: a, label: 'Strike', tn: 60, targets: [tokens.get(b.id)], hasPowerRoll: true, basePower: 20, element: 'phys', isPhysical: true });
    if (situation === 'turn-passed') game.combat.turn = 1; else a.system.hp.value = 0;
    await finalizeAttackCheck(m);
    const attacks = [...messages].filter(x => x.getFlag('smt-rpg', 'attackData')).length;
    assert.deepEqual([a.powerRolls ?? 0, attacks, m.getFlag('smt-rpg', 'checkData').cancelled], [0, 0, true]);
  } finally { game.combat = null; }
});
// p.58: a character may pay their last HP for a skill and die after using it. The
// skill whose own cost killed its user still resolves.
await check('p58 a skill paid with the user\'s last HP still attacks', async () => {
  messages.clear(); const a = actor('lastHp'), b = actor('lastHp-t'); rolls = [40];
  game.combat = { id: 'c', started: true, round: 1, turn: 0 };
  a.flags = { actionsInFlight: { hold1: { turn: 'c:1:0', lethal: true } } }; a.getFlag = (_s, k) => a.flags[k];
  a.system.hp.value = 0;
  try {
    const m = await startAttackSequence({ actor: a, label: 'Life Drain', tn: 60, targets: [tokens.get(b.id)], hasPowerRoll: true, basePower: 20, element: 'phys', isPhysical: true });
    await finalizeAttackCheck(m);
    const attacks = [...messages].filter(x => x.getFlag('smt-rpg', 'attackData')).length;
    assert.deepEqual([a.powerRolls, attacks], [1, 1]);
  } finally { game.combat = null; }
});
// A planning dialog answered after its turn passed plans nothing and spends no Fate.
await check('an attack plan answered after its turn passed spends no Fate', async () => {
  const a = actor('latePlan'); game.combat = { id: 'c', started: true, round: 1, turn: 0 };
  foundry.applications.api = { DialogV2: { prompt: async () => { game.combat.turn = 1; return { points: 1, parts: 1 }; } } };
  try {
    const plan = await prepareAttackPlan(a, 60, { label: 'Strike' });
    assert.deepEqual([plan, a.system.fatePoints.value], [null, 9]);
  } finally { delete foundry.applications.api; game.combat = null; }
});
// The continuation is claimed by marking the finished part done. A claim the chat card
// refused leaves the part open, and no further part starts from it.
await check('a refused continuation claim starts no further part', async () => {
  messages.clear(); const a = actor('claimVeto'), b = actor('claimVeto-t'); rolls = [40];
  const m = await startAttackSequence({ actor: a, label: 'Strike', tn: 60, parts: 2, targets: [tokens.get(b.id)], hasPowerRoll: true, basePower: 20, element: 'phys', isPhysical: true });
  await finalizeAttackCheck(m);
  for (const card of [...messages].filter(x => x.getFlag('smt-rpg', 'attackData'))) { const d = card.getFlag('smt-rpg', 'attackData'); d.resolved = true; d.targets.forEach(t => t.resolved = true); }
  const setFlag = m.setFlag; m.setFlag = async () => undefined;
  const checks = () => [...messages].filter(x => x.getFlag('smt-rpg', 'checkData')).length;
  const before = checks(); rolls = [40, 40];
  await advanceAttackSequence(m); await advanceAttackSequence(m);
  m.setFlag = setFlag;
  assert.deepEqual([checks() - before, m.getFlag('smt-rpg', 'checkData').sequence.done], [0, false]);
});
// A basic strike clicked on a client other than the active GM's asks its plan there and
// hands the action to the active GM, whose client holds the action lock and writes the
// ledger. The clicking client pays nothing and posts nothing itself.
await check('a basic strike from a player is paid and posted on the active GM', async () => {
  messages.clear(); const a = actor('relayStriker'), b = actor('relayStriker-t'); rolls = [40];
  a.system.strengthTN = 60; a.system.basePhysicalPower = 20;
  const paid = []; a.spendAction = async options => { if (!options.dryRun) paid.push(options); return true; };
  const emitted = []; const saved = { user: game.user, users: game.users, socket: game.socket };
  game.user = { id: 'player', isGM: false, targets: new Set() };
  game.users = { activeGM: { id: 'gm', isSelf: false }, get: () => null };
  game.socket = { emit: (_n, packet) => emitted.push(packet), on() {} };
  try {
    await performBasicStrike(a, { targets: [tokens.get(b.id)] });
    const checks = () => [...messages].filter(x => x.getFlag('smt-rpg', 'checkData')).length;
    assert.deepEqual([paid.length, checks(), emitted.map(p => p.action)], [0, 0, ['basicStrike']]);
    game.user = { id: 'gm', isGM: true, targets: new Set() }; game.users.activeGM.isSelf = true;
    const { runRelayed } = await import('../module/helpers/socket.mjs');
    await runRelayed('basicStrike', emitted[0].data);
    assert.deepEqual([paid.length, checks()], [1, 1]);
  } finally { Object.assign(game, saved); }
});

// Finishing a sequence's last part after its turn passed loses nothing, so it says nothing.
await check('finishing the last part after its turn passed warns only when parts remain', async () => {
  for (const parts of [1, 2]) {
    messages.clear(); const a = actor(`late-finish-${parts}`), b = actor(`late-finish-t-${parts}`); rolls = [99];
    game.combat = { id: 'c', started: true, round: 1, turn: 0, combatant: { actor: a } };
    const warned = [], prior = ui.notifications.warn; ui.notifications.warn = m => warned.push(m);
    try {
      const m = await startAttackSequence({ actor: a, label: 'Strike', tn: 50, parts, targets: [tokens.get(b.id)], basePower: 20, noCounter: true });
      await finalizeAttackCheck(m); game.combat.round = 2; await advanceAttackSequence(m);
      assert.deepEqual([parts, warned.includes('SMT.Combat.SequenceTurnPassed')], [parts, parts > 1]);
    } finally { ui.notifications.warn = prior; game.combat = null; }
  }
});
// A minion's boss pays planning Fate only once the strike's action has landed (p.123).
await check('a refused basic strike leaves its boss Fate unspent', async () => {
  messages.clear(); const m = actor('bs-minion'), boss = actor('bs-boss'), b = actor('bs-target'); rolls = [40];
  m.type = 'npc'; boss.type = 'npc'; b.type = 'npc'; boss.system.isBoss = true; m.system.fatePoints = { value: 0 };
  const saved = game.combat;
  game.combat = { id: 'c', started: true, round: 1, turn: 0,
    combatants: [m, boss].map(x => ({ actor: x, token: tokens.get(x.id).document, defeated: false })) };
  m.spendAction = async o => !!o.dryRun;
  foundry.applications.api = { DialogV2: { prompt: async () => ({ points: 1, parts: 1 }) } };
  try {
    await performBasicStrike(m, { targets: [tokens.get(b.id)] });
    assert.equal(boss.system.fatePoints.value, 9);
    assert.equal([...messages].filter(x => x.getFlag('smt-rpg', 'checkData')).length, 0);
  } finally { game.combat = saved; delete foundry.applications.api; }
});

// An uncommitted attack check whose turn passed, or whose attacker can no longer act,
// would be cancelled at commit: Fate spent on it first is not charged, and the check
// is cancelled instead.
for (const spend of ['reroll', 'raise', 'lower']) for (const why of ['turn passed', 'attacker fell']) {
  await check(`p59 Fate ${spend} on an attack check whose ${why} is not charged`, async () => {
    messages.clear(); const a = actor(`stale-${spend}-${why}`), b = actor(`stale-foe-${spend}-${why}`); rolls = [80, 10];
    const saved = game.combat;
    game.combat = { id: 'c', started: true, round: 1, turn: 0 };
    try {
      const m = await startAttackSequence({ actor: a, label: 'Strike', tn: 50, parts: 1, targets: [tokens.get(b.id)], hasPowerRoll: true, basePower: 20, element: 'phys', isPhysical: true });
      if (why === 'turn passed') game.combat.turn = 1; else a.system.hp.value = 0;
      const before = a.system.fatePoints.value;
      if (spend === 'reroll') await resolveCheckReroll(m); else await resolveCheckBoost(m, spend);
      assert.equal(a.system.fatePoints.value, before, 'no Fate spent');
      assert.equal(m.getFlag('smt-rpg', 'checkData').cancelled, true, 'the check is cancelled');
      assert.equal(a.powerRolls, undefined);
      // The reason travels on the card: the spender may be a player whose click ran on the GM.
      assert.equal(m.getFlag('smt-rpg', 'checkData').cancelReason,
        why === 'turn passed' ? 'SMT.Combat.ActionTurnPassed' : 'SMT.Warnings.ActionUnavailable');
    } finally { game.combat = saved; }
  });
}

// Every viewer of a cancelled check sees why it was cancelled, not only the client
// that ran the cancellation.
await check('a cancelled check card shows its reason to every viewer', async () => {
  const { cancelledCheckNote } = await import('../module/helpers/combat-sequence.mjs');
  assert.equal(cancelledCheckNote({ cancelled: true, cancelReason: 'SMT.Combat.ActionTurnPassed' }), 'SMT.Combat.ActionTurnPassed');
  assert.equal(cancelledCheckNote({ cancelled: true }), 'SMT.Combat.CheckCancelled');
  assert.equal(cancelledCheckNote({ cancelled: false }), null);
  assert.equal(cancelledCheckNote(null), null);
  const source = readFileSync(new URL('../smt-rpg.mjs', import.meta.url), 'utf8');
  const hook = source.slice(source.indexOf('Hooks.on("renderChatMessageHTML"'));
  assert.ok(/_showCheckCancelled\(message, html\)/.test(hook.slice(0, 600)), 'the render hook shows the note');
  const en = JSON.parse(readFileSync(new URL('../lang/en.json', import.meta.url), 'utf8'));
  for (const key of ['SMT.Combat.CheckCancelled', 'SMT.Combat.CheckFightEnded']) assert.ok(en[key], key);
});

// Each commit checkpoint is a checked write: a refused one stops the commit before the
// power roll or the attacks, so a second Commit cannot make a second attack.
await check('a refused commit checkpoint makes no attack, however often Commit is pressed', async () => {
  messages.clear(); const a = actor('vetoCommit'), b = actor('vetoCommit-t'); rolls = [40];
  const m = await startAttackSequence({ actor: a, label: 'Strike', tn: 60, targets: [tokens.get(b.id)], basePower: 20 });
  const setFlag = m.setFlag; m.setFlag = async () => undefined;
  try { await finalizeAttackCheck(m); await finalizeAttackCheck(m); } finally { m.setFlag = setFlag; }
  const attacks = [...messages].filter(x => x.getFlag('smt-rpg', 'attackData')).length;
  assert.deepEqual([a.powerRolls ?? 0, attacks], [0, 0]);
});
await check('a checkpoint refused after the power roll stops before the attacks', async () => {
  messages.clear(); const a = actor('vetoStage'), b = actor('vetoStage-t'); rolls = [40];
  const m = await startAttackSequence({ actor: a, label: 'Strike', tn: 60, targets: [tokens.get(b.id)], basePower: 20 });
  const setFlag = m.setFlag;
  m.setFlag = async (s, k, v) => { if (v?.finalizing?.power) return undefined; return setFlag(s, k, v); };
  try { await finalizeAttackCheck(m); } finally { m.setFlag = setFlag; }
  assert.equal([...messages].filter(x => x.getFlag('smt-rpg', 'attackData')).length, 0);
});
// A shot whose ammunition debit is refused is not fired.
await check('a refused ammunition debit fires nothing', async () => {
  messages.clear(); const a = actor('vetoAmmo'), b = actor('vetoAmmo-t');
  const gun = { id: 'gun', system: { ammo: { value: 1 } }, update: async () => undefined };
  a.items = [gun]; rolls = [40];
  const out = await startAttackSequence({ actor: a, label: 'Shoot', tn: 60, targets: [tokens.get(b.id)], weaponId: 'gun', basePower: 20 });
  assert.deepEqual([out, messages.size, gun.system.ammo.value], [null, 0, 1]);
});
// Planning Fate is paid with the action or not at all (p.59): an action that is refused
// after its plan keeps the Fate, and a plan whose turn passed during its debit gets the
// Fate back and plans nothing.
await check('planning Fate is paid with the action, and kept when the action is refused', async () => {
  const a = actor('planRefused'); foundry.applications.api = { DialogV2: { prompt: async () => ({ points: 1, parts: 1 }) } };
  try {
    const asked = [];
    const out = await prepareAttackPlan(a, 50, { label: 'Strike', pay: async options => { asked.push(options); return false; } });
    assert.deepEqual([out, a.system.fatePoints.value, asked.map(o => o.fateCost)], [null, 9, [1]]);
    const paid = await prepareAttackPlan(a, 50, { label: 'Strike', pay: async () => true });
    assert.deepEqual(paid, { tn: 70, parts: 1, turnKey: '' });
  } finally { delete foundry.applications.api; }
});
await check('a plan whose turn passed during its Fate debit refunds it and plans nothing', async () => {
  const a = actor('planLate'); foundry.applications.api = { DialogV2: { prompt: async () => ({ points: 1, parts: 1 }) } };
  game.combat = { id: 'c', started: true, round: 1, turn: 0 };
  const update = a.update; a.update = async d => { await update(d); if ('system.fatePoints.value' in d && d['system.fatePoints.value'] === 8) game.combat.round = 2; };
  try {
    const out = await prepareAttackPlan(a, 50, { label: 'Strike' });
    assert.deepEqual([out, a.system.fatePoints.value], [null, 9]);
  } finally { delete foundry.applications.api; game.combat = null; a.update = update; }
});
// A later part's HP cost is held in flight first (p.58); a hold that does not land pays nothing.
await check('a refused in-flight hold pays no repeated HP cost', async () => {
  messages.clear(); const a = actor('vetoReserve'), b = actor('vetoReserve-t'); rolls = [40, 40];
  game.combat = { id: 'c', started: true, round: 1, turn: 0, combatant: { actor: a } };
  let paid = 0;
  a.items = [{ id: 'lunge', system: { autoSuccess: false, cost: { resource: 'hp', value: 5 } }, _payCostAgain: async () => { paid++; return true; } }];
  a.reserveAction = async () => false; a.releaseAction = async () => true;
  try {
    const m = await startAttackSequence({ actor: a, label: 'Lunge', tn: 60, parts: 2, targets: [tokens.get(b.id)], skillId: 'lunge', basePower: 20, noCounter: true });
    await finalizeAttackCheck(m);
    for (const x of [...messages]) { const d = x.getFlag('smt-rpg', 'attackData'); if (d) { d.resolved = true; d.targets.forEach(t => t.resolved = true); } }
    const n = messages.size; await advanceAttackSequence(m);
    assert.deepEqual([paid, messages.size], [0, n]);
  } finally { game.combat = null; }
});
// A commit whose posted-group checkpoint is refused after its attack card exists resumes
// on the next Commit; the retry finds that card instead of posting a second one.
await check('a refused posting checkpoint posts no second attack on retry', async () => {
  messages.clear(); const a = actor('vetoPosted'), b = actor('vetoPosted-t'); rolls = [40];
  const m = await startAttackSequence({ actor: a, label: 'Strike', tn: 60, targets: [tokens.get(b.id)], basePower: 20 });
  const setFlag = m.setFlag; let refuse = true;
  m.setFlag = async (s, k, v) => { if (refuse && v?.finalizing?.posted?.length) return undefined; return setFlag(s, k, v); };
  try { await finalizeAttackCheck(m); refuse = false; await finalizeAttackCheck(m); } finally { m.setFlag = setFlag; }
  const attacks = [...messages].filter(x => x.getFlag('smt-rpg', 'attackData')).length;
  assert.deepEqual([attacks, m.getFlag('smt-rpg', 'checkData').finalizing], [1, false]);
});
// The power roll can wait on a Fate prompt; an attack whose turn passed meanwhile is
// cancelled before any attack card is posted (p.59).
await check('an attack whose turn passed during its power roll posts no attack', async () => {
  messages.clear(); const a = actor('latePower'), b = actor('latePower-t'); rolls = [40];
  game.combat = { id: 'c', started: true, round: 1, turn: 0, combatant: { actor: a } };
  const roll = a.rollPower; a.rollPower = async (...x) => { game.combat.turn = 1; return roll(...x); };
  try {
    const m = await startAttackSequence({ actor: a, label: 'Strike', tn: 60, targets: [tokens.get(b.id)], basePower: 20 });
    await finalizeAttackCheck(m);
    const attacks = [...messages].filter(x => x.getFlag('smt-rpg', 'attackData')).length;
    assert.deepEqual([attacks, m.getFlag('smt-rpg', 'checkData').cancelled], [0, true]);
  } finally { game.combat = null; a.rollPower = roll; }
});
// A basic strike belongs to the turn it was planned in: its action is paid against that
// turn, and a strike whose turn passed during the payment starts no check.
await check('a basic strike whose turn passed during its payment starts no check', async () => {
  messages.clear(); const a = actor('lateStrike'), b = actor('lateStrike-t'); rolls = [40];
  a.system.strengthTN = 60; a.system.basePhysicalPower = 20;
  game.combat = { id: 'c', started: true, round: 1, turn: 0, combatant: { actor: a }, combatants: [] };
  const paid = []; a.spendAction = async o => { if (!o.dryRun) { paid.push(o.turnKey); game.combat.turn = 1; } return true; };
  try {
    await performBasicStrike(a, { targets: [tokens.get(b.id)], isReaction: false, plan: { points: 0, direction: 'raise', parts: 1 } });
    const checks = [...messages].filter(x => x.getFlag('smt-rpg', 'checkData')).length;
    assert.deepEqual([paid, checks], [['c:1:0'], 0]);
  } finally { game.combat = null; }
});
// A relayed basic strike names its targets, and the GM takes them as one target: a
// duplicated or widened list does not buy extra rows without Attack All.
await check('a relayed basic strike takes one target, however many are named', async () => {
  const { runRelayed } = await import('../module/helpers/socket.mjs');
  const saved = { user: game.user, users: game.users };
  game.user = { id: 'gm', isGM: true, targets: new Set() }; game.users = { activeGM: { id: 'gm', isSelf: true }, get: () => null };
  try {
    for (const [named, rows] of [[['one', 'one', 'two'], 0], [['one', 'one'], 1]]) {
      messages.clear(); const a = actor('relayMany'); actor('one'); actor('two'); rolls = [40];
      a.system.strengthTN = 60; a.system.basePhysicalPower = 20; a.spendAction = async () => true;
      await runRelayed('basicStrike', { actorTokenUuid: a.id, targetTokenUuids: named, points: 0, direction: 'raise', parts: 1, turnKey: '' });
      const check = [...messages].find(x => x.getFlag('smt-rpg', 'checkData'));
      if (check) await finalizeAttackCheck(check);
      const attack = [...messages].find(x => x.getFlag('smt-rpg', 'attackData'))?.getFlag('smt-rpg', 'attackData');
      assert.equal(attack?.targets.length ?? 0, rows, named.join(','));
    }
  } finally { Object.assign(game, saved); }
});
await check('a relayed basic strike with Attack All takes every foe the GM sees', async () => {
  const { runRelayed } = await import('../module/helpers/socket.mjs');
  const saved = { user: game.user, users: game.users, placeables: canvas.tokens.placeables };
  game.user = { id: 'gm', isGM: true, targets: new Set() }; game.users = { activeGM: { id: 'gm', isSelf: true }, get: () => null };
  try {
    messages.clear(); const a = actor('allStriker'), f1 = actor('allFoe1'), f2 = actor('allFoe2'); rolls = [40];
    a.items = [{ name: 'Attack All', type: 'skill', system: { skillType: 'passive' } }];
    a.system.strengthTN = 60; a.system.basePhysicalPower = 20; a.spendAction = async () => true;
    tokens.get(a.id).document.disposition = 1; tokens.get(f1.id).document.disposition = -1; tokens.get(f2.id).document.disposition = -1;
    canvas.tokens.placeables = [a, f1, f2].map(x => tokens.get(x.id));
    await runRelayed('basicStrike', { actorTokenUuid: a.id, targetTokenUuids: [f1.id], points: 0, direction: 'raise', parts: 1, turnKey: '' });
    const check = [...messages].find(x => x.getFlag('smt-rpg', 'checkData'));
    assert.deepEqual(check?.getFlag('smt-rpg', 'checkData').targetTokenUuids, [f1.id, f2.id]);
  } finally { Object.assign(game, { user: saved.user, users: saved.users }); canvas.tokens.placeables = saved.placeables; }
});
// A cancellation whose check write is refused has cancelled nothing, and says so.
await check('a refused cancellation write does not report the attack cancelled', async () => {
  messages.clear(); const a = actor('vetoCancel'), b = actor('vetoCancel-t'); rolls = [40];
  const m = await startAttackSequence({ actor: a, label: 'Strike', tn: 60, targets: [tokens.get(b.id)], basePower: 20 });
  await finalizeAttackCheck(m);
  const attack = [...messages].find(x => x.getFlag('smt-rpg', 'attackData'));
  const setFlag = m.setFlag; m.setFlag = async () => undefined;
  let outcome;
  try { outcome = await cancelPendingAttack(attack).then(v => v, e => e.message); } finally { m.setFlag = setFlag; }
  assert.equal(outcome, 'SMT.Write.Refused');
});
// A later part of an item use pays with the item's charge (p.59): a charge the item
// refused starts no further part.
await check('a refused item charge starts no further part of the item use', async () => {
  messages.clear(); const a = actor('chargeVeto'), b = actor('chargeVeto-t'); rolls = [40];
  const rock = { id: 'rock', uuid: 'Item.rock', system: { quantity: 3 }, update: async () => undefined };
  a.items = [rock]; a.items.get = id => a.items.find(i => i.id === id);
  const m = await startAttackSequence({ actor: a, label: 'Rock', tn: 60, parts: 2, targets: [tokens.get(b.id)], hasPowerRoll: true, basePower: 20, element: 'phys', isPhysical: true, consumableId: 'rock', itemMode: true });
  await finalizeAttackCheck(m);
  for (const card of [...messages].filter(x => x.getFlag('smt-rpg', 'attackData'))) { const d = card.getFlag('smt-rpg', 'attackData'); d.resolved = true; d.targets.forEach(t => t.resolved = true); }
  const checks = () => [...messages].filter(x => x.getFlag('smt-rpg', 'checkData')).length;
  const before = checks(); rolls = [40];
  const warned = [], prior = ui.notifications.warn; ui.notifications.warn = k => warned.push(k);
  try { await advanceAttackSequence(m); } finally { ui.notifications.warn = prior; }
  assert.deepEqual([checks() - before, rock.system.quantity, warned.includes('SMT.Write.Refused')], [0, 3, true]);
});
// The power roll's Fate prompt belongs to the attack's turn, like the check's: the
// commit hands that turn to the roll, so a spend answered after it passed is not charged.
await check('the power roll of a commit is tied to the attack turn', async () => {
  messages.clear(); const a = actor('powerTurn'), b = actor('powerTurn-t'); rolls = [40];
  game.combat = { id: 'c', started: true, round: 1, turn: 0, combatant: { actor: a } };
  const roll = a.rollPower; let options = null;
  a.rollPower = async (...x) => { options = x[7]; return roll(...x); };
  try {
    const m = await startAttackSequence({ actor: a, label: 'Strike', tn: 60, parts: 1, targets: [tokens.get(b.id)], basePower: 20, noCounter: true });
    await finalizeAttackCheck(m);
    assert.deepEqual(options, { validity: { turnKey: 'c:1:0' } });
  } finally { game.combat = null; }
});
// A power roll whose Fate prompt outlived the attack's turn returns expired: the commit
// cancels the attack and posts no attack card.
await check('an expired power roll cancels the commit', async () => {
  messages.clear(); const a = actor('powerLate'), b = actor('powerLate-t'); rolls = [40];
  game.combat = { id: 'c', started: true, round: 1, turn: 0, combatant: { actor: a } };
  a.rollPower = async () => ({ total: 0, isCritical: false, expired: true });
  try {
    const m = await startAttackSequence({ actor: a, label: 'Strike', tn: 60, parts: 1, targets: [tokens.get(b.id)], basePower: 20, noCounter: true });
    await finalizeAttackCheck(m);
    const attacks = [...messages].filter(x => x.getFlag('smt-rpg', 'attackData')).length;
    assert.deepEqual([attacks, m.getFlag('smt-rpg', 'checkData').cancelled], [0, true]);
  } finally { game.combat = null; }
});
// p.108: an all-HP cost is paid when the skill is used. A commit cancelled part way
// (power roll outlived the turn, attacker fell) costs the same as one cancelled before it began.
await check('a Kamikaze cancelled mid-commit still kills its user', async () => {
  messages.clear(); const a = actor('kamiLate'), b = actor('kamiLate-t'); rolls = [40];
  game.combat = { id: 'c', started: true, round: 1, turn: 0, combatant: { actor: a } };
  a.rollPower = async () => ({ total: 0, isCritical: false, expired: true });
  try {
    const m = await startAttackSequence({ actor: a, label: 'Kamikaze', tn: 60, parts: 1, targets: [tokens.get(b.id)], basePower: 20, selfKO: true });
    await finalizeAttackCheck(m);
    assert.equal(m.getFlag('smt-rpg', 'checkData').cancelled, true);
    assert.deepEqual([a.system.hp.value, a.system.deathAilment], [0, true]);
  } finally { game.combat = null; }
});
await check('a refused Kamikaze self-KO write warns instead of passing silently', async () => {
  messages.clear(); const a = actor('kamiRefused'), b = actor('kamiRefused-t'); rolls = [90];
  const warned = []; const warn = ui.notifications.warn; ui.notifications.warn = m => warned.push(m);
  a.update = async () => {};
  try {
    const m = await startAttackSequence({ actor: a, label: 'Kamikaze', tn: 60, targets: [tokens.get(b.id)], basePower: 20, selfKO: true });
    await finalizeAttackCheck(m);
    assert.equal(a.system.hp.value, 100);
    assert.ok(warned.includes('SMT.Write.Refused'), JSON.stringify(warned));
  } finally { ui.notifications.warn = warn; }
});
// A fight that ends cancels every target still waiting. A target being
// resolved at that moment is spared, and only that one: the others on its card are cancelled,
// and the card closes once the spared one finishes.
await check('a fight that ends cancels the waiting targets beside one being resolved', async () => {
  messages.clear();
  const { finishSequencesOfCombat, finishSettledSequences } = await import("../module/helpers/combat-sequence.mjs");
  const { combatLocks } = await import("../module/helpers/combat.mjs");
  const mk = async (flags, timestamp = 50) => { const m = await ChatMessage.create({ timestamp }); Object.assign(m.flags, flags); return m; };
  const seq = { done: false, part: 0, parts: 1, shot: 0, shots: 1 };
  const check = await mk({ checkData: { deferred: true, resolved: true, actorTokenUuid: 'hero', sequence: { ...seq } } });
  const card = await mk({ attackData: { checkMessageId: check.id, resolved: false, targets: [{ name: 'busy', resolved: false }, { name: 'idle', resolved: false }] } });
  const combat = { _stats: { createdTime: 10 }, combatants: [{ token: { uuid: 'hero' }, actor: { id: 'hero', uuid: 'Actor.hero' } }] };
  combatLocks.add(`${card.id}:0`);
  try {
    assert.deepEqual(await finishSequencesOfCombat(combat), []);
    const mid = card.getFlag('smt-rpg', 'attackData');
    assert.deepEqual([mid.targets.map(t => t.resolved), mid.resolved], [[false, true], false]);
    assert.equal(mid.targets[1].outcome, 'SMT.Combat.Cancelled');
  } finally { combatLocks.delete(`${card.id}:0`); }
  const d = card.getFlag('smt-rpg', 'attackData');
  card.flags.attackData = { ...d, resolved: true, targets: d.targets.map(t => ({ ...t, resolved: true })) };
  assert.deepEqual(await finishSettledSequences(), [check.id]);
});
// A cancellation records itself on the check first. If a card's write is then refused,
// that card's rows stay unanswered, and Apply on one finishes the cancellation instead
// of dealing damage.
await check('an attack whose cancellation was only partly written deals no damage', async () => {
  messages.clear(); const a = actor('halfCancel'), b = actor('halfCancel-t'); rolls = [40];
  const m = await startAttackSequence({ actor: a, label: 'Strike', tn: 60, targets: [tokens.get(b.id)], basePower: 20, noCounter: true });
  await finalizeAttackCheck(m);
  const attack = [...messages].find(x => x.getFlag('smt-rpg', 'attackData'));
  const update = attack.update; attack.update = async () => undefined;
  let outcome;
  try { outcome = await cancelPendingAttack(attack).then(v => v, e => e.message); } finally { attack.update = update; }
  assert.equal(outcome, 'SMT.Write.Refused');
  assert.equal(m.getFlag('smt-rpg', 'checkData').cancelled, true);
  await resolveAttack(attack, 0, true);
  assert.equal(b.system.hp.value, 100, 'no damage from a cancelled attack');
  const after = attack.getFlag('smt-rpg', 'attackData');
  assert.deepEqual([after.resolved, after.targets[0].outcome], [true, 'SMT.Combat.Cancelled']);
});
// p.59: the attack belongs to an attacker who can act. One who falls while the power roll
// waits on its Fate prompt makes no attack; a skill paid with the user's last HP (p.58) is
// the one exception, covered above.
await check('an attacker who falls during the power roll posts no attack', async () => {
  messages.clear(); const a = actor('fallsPower'), b = actor('fallsPower-t'); rolls = [40];
  const roll = a.rollPower; a.rollPower = async (...x) => { a.system.hp.value = 0; return roll(...x); };
  const m = await startAttackSequence({ actor: a, label: 'Strike', tn: 60, targets: [tokens.get(b.id)], basePower: 20, noCounter: true });
  await finalizeAttackCheck(m);
  const attacks = [...messages].filter(x => x.getFlag('smt-rpg', 'attackData')).length;
  assert.deepEqual([attacks, m.getFlag('smt-rpg', 'checkData').cancelled], [0, true]);
});
// A commit stopped by a refused write resumes on the next Commit. Until an attack card
// exists, the resumed commit is held to the same turn and living attacker as the first.
for (const situation of ['turn-passed', 'attacker-dead']) await check(`a resumed commit with its ${situation} posts no attack`, async () => {
  messages.clear(); const a = actor(`resume-${situation}`), b = actor(`resume-${situation}-t`); rolls = [40];
  game.combat = { id: 'c', started: true, round: 1, turn: 0, combatant: { actor: a } };
  try {
    const m = await startAttackSequence({ actor: a, label: 'Strike', tn: 60, targets: [tokens.get(b.id)], basePower: 20, noCounter: true });
    const setFlag = m.setFlag;
    m.setFlag = async (s, k, v) => { if (v?.finalizing && 'focusMultiplier' in v.finalizing) return undefined; return setFlag(s, k, v); };
    try { await finalizeAttackCheck(m); } finally { m.setFlag = setFlag; }
    assert.ok(m.getFlag('smt-rpg', 'checkData').finalizing, 'the first checkpoint landed');
    if (situation === 'turn-passed') game.combat.turn = 1; else a.system.hp.value = 0;
    await finalizeAttackCheck(m);
    const attacks = [...messages].filter(x => x.getFlag('smt-rpg', 'attackData')).length;
    assert.deepEqual([a.powerRolls ?? 0, attacks, m.getFlag('smt-rpg', 'checkData').cancelled], [0, 0, true]);
  } finally { game.combat = null; }
});
// A hit whose HP write the target refused did not happen: its row stays open to apply
// again, and Fate spent halving it comes back.
await check('a hit whose HP write was refused leaves its row open and returns its Fate', async () => {
  messages.clear(); const a = actor('vetoHit'), b = actor('vetoHit-t'); rolls = [40];
  b.system.physicalResistance = 0; b.system.magicalResistance = 0; b.system.categoryAffinities = {}; b.system.fatePoints.value = 3;
  b.applyDamage = SMTActor.prototype.applyDamage.bind(b); b._applyDamageNow = SMTActor.prototype._applyDamageNow.bind(b);
  const m = await startAttackSequence({ actor: a, label: 'Strike', tn: 60, targets: [tokens.get(b.id)], basePower: 20, noCounter: true });
  await finalizeAttackCheck(m);
  const attack = [...messages].find(x => x.getFlag('smt-rpg', 'attackData'));
  const update = b.update; b.update = async d => { if ('system.hp.value' in d) return undefined; return update(d); };
  // The refusal reaches the relay, which reports it (see "a refused hit warns once").
  let refused = false;
  foundry.applications.api = { DialogV2: { wait: async () => [1] } }; foundry.utils.escapeHTML = s => s;
  try { await resolveAttack(attack, 0, true); }
  catch (error) { if (error?.message !== 'SMT.Write.Refused') throw error; refused = true; }
  finally { b.update = update; delete foundry.applications.api; }
  const row = attack.getFlag('smt-rpg', 'attackData').targets[0];
  assert.deepEqual([b.system.hp.value, row.resolved, b.system.fatePoints.value, refused], [100, false, 3, true]);
  await resolveAttack(attack, 0, true);
  assert.deepEqual([b.system.hp.value, attack.getFlag('smt-rpg', 'attackData').targets[0].resolved], [75, true]);
});
// RULINGS.md "When the dodge roll comes before Curse's mishap (p.67)": a dodge is not an
// action and rolls no mishap.
await check('p67 a cursed defender dodges without a mishap roll', async () => {
  messages.clear(); const a = actor('curseDodgeA'), b = actor('curseDodgeB'); rolls = [40, 90];
  b.system.curseAilment = true; b.canUserModify = () => true;
  const m = await startAttackSequence({ actor: a, label: 'Strike', tn: 60, targets: [tokens.get(b.id)], basePower: 20, noCounter: true });
  await finalizeAttackCheck(m);
  const attack = [...messages].find(x => x.getFlag('smt-rpg', 'attackData'));
  const formulas = []; const R = globalThis.Roll;
  globalThis.Roll = class extends R { constructor(f) { super(f); formulas.push(f); } };
  try { await resolveAttack(attack, 0, false); } finally { globalThis.Roll = R; }
  assert.deepEqual(formulas.filter(f => f === '1d100'), []);
});
// The attacker's side of a hit (a Repel's reflected damage, a p.103 drain, Drain Attack)
// is checked like the target's: a refused write claims nothing, returns the attacker's
// Fate, leaves the row open, and a later Apply pays it exactly once.
async function attackerSideRow({ id, repel = false, riders = null, attackerHp = 100, strike = false }) {
  messages.clear(); const a = actor(`${id}A`), b = actor(`${id}B`); rolls = [40];
  for (const x of [a, b]) { x.system.physicalResistance = 0; x.system.magicalResistance = 0; x.system.categoryAffinities = {}; }
  if (repel) b.system.affinities.phys = 'repel';
  a.system.hp.value = attackerHp;
  b.applyDamage = SMTActor.prototype.applyDamage.bind(b); b._applyDamageNow = SMTActor.prototype._applyDamageNow.bind(b);
  let m;
  if (strike) {
    a.items = [{ name: 'Drain Attack', type: 'skill', system: { skillType: 'passive' } }];
    a.system.strengthTN = 60; a.system.basePhysicalPower = 20; a.spendAction = async () => true;
    m = await performBasicStrike(a, { targets: [tokens.get(b.id)] });
  } else m = await startAttackSequence({ actor: a, label: 'Strike', tn: 60, targets: [tokens.get(b.id)], basePower: 20, noCounter: true, riders });
  await finalizeAttackCheck(m);
  const attack = [...messages].find(x => x.getFlag('smt-rpg', 'attackData'));
  const row = () => attack.getFlag('smt-rpg', 'attackData').targets[0];
  const cards = [];
  const apply = async ({ refuse = false, fate = null } = {}) => {
    const update = a.update; if (refuse) a.update = async d => { if ('system.hp.value' in d) return undefined; return update(d); };
    const render = foundry.applications.handlebars.renderTemplate;
    foundry.applications.handlebars.renderTemplate = async (path, data) => { if (path.endsWith('damage-result.hbs')) cards.push(data); return ''; };
    if (fate) { foundry.applications.api = { DialogV2: { wait: async () => fate } }; foundry.utils.escapeHTML = s => s; }
    let refused = false;
    try { await resolveAttack(attack, 0, true); }
    catch (error) { if (error?.message !== 'SMT.Write.Refused') throw error; refused = true; }
    finally { a.update = update; foundry.applications.handlebars.renderTemplate = render; delete foundry.applications.api; }
    return refused;
  };
  const notices = () => [...messages].filter(x => String(x.content ?? '').includes('SMT.Passive.DrainAttack')).length;
  return { a, b, row, cards, apply, notices };
}
await check('a refused reflected-damage write claims nothing, returns its Fate and is paid once on retry', async () => {
  const { a, row, cards, apply } = await attackerSideRow({ id: 'reflect', repel: true });
  await apply({ refuse: true, fate: [1] });
  assert.deepEqual([a.system.hp.value, a.system.fatePoints.value, row().resolved], [100, 9, false]);
  assert.ok(cards.every(c => c.reflectedAmount === undefined), 'no card claims a reflection that did not land');
  await apply();
  assert.deepEqual([a.system.hp.value, row().resolved], [75, true]);
  assert.ok(cards.some(c => c.reflectedAmount === 25) || [...messages].some(x => String(x.content ?? '').includes('SMT.Damage.ReflectedNotice')), 'the landed reflection is reported');
  await apply();
  assert.equal(a.system.hp.value, 75);
});
await check('p103 a refused drain-skill heal leaves the row open and is paid once on retry', async () => {
  const { a, b, row, apply } = await attackerSideRow({ id: 'lifeDrain', riders: { drains: { hp: true } }, attackerHp: 50 });
  await apply({ refuse: true });
  assert.deepEqual([b.system.hp.value, a.system.hp.value, row().resolved], [75, 50, false]);
  await apply();
  assert.deepEqual([b.system.hp.value, a.system.hp.value, row().resolved], [75, 75, true]);
});
await check('p110 a refused Drain Attack heal posts no notice and is paid once on retry', async () => {
  const { a, b, row, apply, notices } = await attackerSideRow({ id: 'strikeDrain', attackerHp: 10, strike: true });
  await apply({ refuse: true });
  assert.deepEqual([b.system.hp.value, a.system.hp.value, row().resolved, notices()], [75, 10, false, 0]);
  await apply();
  assert.deepEqual([b.system.hp.value, a.system.hp.value, row().resolved, notices()], [75, 16, true, 1]);
});
// A refused hit is reported where every relayed refusal is: once on the client that ran
// it, and to the user who pressed the button when that was someone else. The defender's
// other owners are not told about a click they did not make.
await check('a refused hit warns once, and only the user who pressed the button', async () => {
  const socket = await import('../module/helpers/socket.mjs');
  const gm = { id: 'gm', isGM: true, isSelf: true, active: true, targets: new Set() };
  const gm2 = { id: 'gm2', isGM: true, isSelf: false, active: true };
  const pl = { id: 'pl', isGM: false, isSelf: false, active: true };
  const list = [gm, gm2, pl]; const users = Object.assign(list, { get: id => list.find(u => u.id === id), activeGM: gm });
  const saved = { users: game.users, user: game.user, socket: game.socket, warn: ui.notifications.warn };
  const emitted = [], warned = []; let receive = null;
  Object.assign(game, { users, user: gm, socket: { emit: (_n, packet, options) => emitted.push({ packet, options }), on: (_n, fn) => { receive = fn; } } });
  ui.notifications.warn = k => warned.push(k);
  try {
    socket.registerRelay();
    const press = async (sender) => {
      messages.clear(); const a = actor(`press-${sender.id}`), b = actor(`press-${sender.id}-t`); rolls = [40];
      b.system.physicalResistance = 0; b.system.magicalResistance = 0; b.system.categoryAffinities = {};
      b.testUserPermission = (u, level) => level === 'OWNER' && (u.isGM || u.id === 'pl');
      b.applyDamage = SMTActor.prototype.applyDamage.bind(b); b._applyDamageNow = SMTActor.prototype._applyDamageNow.bind(b);
      const m = await startAttackSequence({ actor: a, label: 'Strike', tn: 60, targets: [tokens.get(b.id)], basePower: 20, noCounter: true });
      await finalizeAttackCheck(m);
      const attack = [...messages].find(x => x.getFlag('smt-rpg', 'attackData'));
      const update = b.update; b.update = async d => { if ('system.hp.value' in d) return undefined; return update(d); };
      warned.length = 0; emitted.length = 0;
      const data = { messageId: attack.id, index: 0, skipDodge: true };
      try { if (sender === gm) await socket.runRelayed('resolveAttack', data); else await receive({ action: 'resolveAttack', data }, sender.id); }
      finally { b.update = update; }
      return [warned.filter(k => k === 'SMT.Write.Refused').length,
        emitted.filter(e => e.packet.type === 'notify').map(e => [e.packet.key, e.options?.recipients])];
    };
    assert.deepEqual(await press(gm), [1, []], 'the GM pressed: told once, nobody else');
    assert.deepEqual(await press(gm2), [1, [['SMT.Write.Refused', ['gm2']]]], 'a second GM pressed: that GM is told');
    assert.deepEqual(await press(pl), [1, [['SMT.Write.Refused', ['pl']]]], 'the defender\'s player pressed: that player is told');
  } finally { Object.assign(game, { users: saved.users, user: saved.user, socket: saved.socket }); ui.notifications.warn = saved.warn; }
});
console.log(`${passed} passed, ${failed} failed`);process.exitCode=failed?1:0;

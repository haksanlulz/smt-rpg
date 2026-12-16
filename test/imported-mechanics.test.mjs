import assert from "node:assert/strict";
import { SMT } from "../module/config.mjs";
import { buildSkillSystem, skillKey, corpusIndexFrom } from "../module/helpers/skill-compendium.mjs";
import { buildDemonSkills, buildDemonSystem } from "../module/helpers/compendium.mjs";
import { getAutoTargets, resolveTargets } from "../module/helpers/combat.mjs";
globalThis.CONFIG = { SMT };
let passed = 0, failed = 0;
function test(name, fn) { try { fn(); passed++; } catch (e) { failed++; console.error(`${name}: ${e.message}`); } }
const row = (effect, extra = {}) => ({ kind: "active", element: "Fire", potency: 10,
  cost: { value: 3, resource: "mp" }, effect, ...extra });
const build = (listed, corpus = {}, name = "Fixture") => buildSkillSystem({ name, listed, corpus });
test("p97 learned spell checks current Magic, never another demon's TN", () => {
  const s = build(row("Deal Fire damage to 1 target."), { type: "Spell", tn: 280 });
  assert.equal(s.checkStat, "magic"); assert.ok(!s.customTN); assert.equal(s.tn, undefined);
});
test("p106 physical attacks check Strength", () => assert.equal(build(row("Deal Phys damage.",
  { element: "Phys", cost: { value: 7, resource: "hp" } })).checkStat, "strength"));
test("p100 recovery overrides a corpus Spell type", () => {
  const s = build(row("1 target recovers HP equal to total Power.", { element: "Healing" }), { type: "Spell" });
  assert.equal(s.skillType, "recovery"); assert.equal(s.autoSuccess, true);
});
test("p100 full healing, cures and revival reach their resolvers", () => {
  const s = build(row("Revive 1 target; target recovers all HP.", { element: "Healing", potency: 0 }));
  assert.equal(s.healFull, true); assert.equal(s.revive, true); assert.equal(s.reviveFull, true);
  const c = build(row("Remove Restrain, Sleep, and Panic from all targets.", { element: "Healing", potency: 0 }));
  assert.equal(c.curesAilment, "restrain sleep panic"); assert.equal(c.targets, "All Allies");
});
test("p101 named buff and dispel carry mechanical identity", () => {
  const s = build(row("All allies improve their physical power by 1d10.", { element: "Support" }), { type: "Spell" }, "Tarukaja");
  assert.equal(s.buffEffect, "tarukaja"); assert.equal(s.autoSuccess, true);
  assert.equal(build(row("Remove buffs from all enemies.", { element: "Support" }), {}, "Dekaja").buffEffect, "dekaja");
});
test("p106 firearms check Agility and retain shot count", () => {
  const s = build(row("In place of a normal action, shoot twice.", { element: "Phys" }), {}, "Double Tap");
  assert.equal(s.skillType, "ranged-attack"); assert.equal(s.checkStat, "agility"); assert.equal(s.shots, 2);
});
test("p96 hostile area spell does not inherit ambiguous All", () => assert.equal(
  build(row("Deal Fire damage to all targets."), { target: "All" }).targets, "All Foes"));
test("p108 explosion explicitly includes both sides", () => assert.equal(
  build(row("In exchange for the caster dying, deal Phys damage to all allies and all enemies.",
    { element: "Phys", spendsAll: true, cost: { value: 0, resource: "hp" } })).targets, "Everyone"));
test("p108 suicide cost survives import", () => {
  const s = build(row("In exchange for the caster dying, deal damage.", { spendsAll: true, cost: { value: 0, resource: "hp" } }));
  assert.equal(s.spendsAll, true); assert.equal(s.selfKO, true);
});
test("p103 random ailment carries its effect rate", () => {
  const s = build(row("60% chance to inflict ailment to all targets. Roll 1d10: random condition.", { potency: 0 }));
  assert.equal(s.randomAilment, true); assert.equal(s.ailment.rate, 60);
});
test("p104 Bael rider and Hell's Call restriction survive", () => {
  assert.equal(build(row("Attack 1 target; 60% chance to inflict Fly; target becomes Weak to Phys.")).weakensPhys, true);
  assert.equal(build(row("70% chance to Instant Kill 1 target. May not be used for multi-actions.")).noMultiAction, true);
});
test("p123 demon only starts with eligible skills; bosses may ignore Learn LV", () => {
  const d = { level: 2, skills: [
    {name:"Early",learnLv:1,type:"Spell",cost:"3 MP",element:"Fire",potency:10},
    {name:"Later",learnLv:3,type:"Spell",cost:"4 MP",element:"Ice",potency:20}] };
  assert.deepEqual(buildDemonSkills(d).map(s=>s.name), ["Early"]);
  assert.equal(buildDemonSkills({...d,boss:true}).length, 2);
  assert.equal(buildDemonSkills(d)[0].system.checkStat, "magic");
});
test("printed spellings resolve to their complete definition", () => {
  for(const [variant,canonical] of [["Arbitrate","Arbitration"],["Dark Blade","Dark Sword"],
    ["Hassahappo","Hassohappa"],["Makajam","Makajama"],["Medirama","Mediarama"],
    ["Mute Eye","Mute Gaze"],["Fire Null","Null Fire"]]) assert.equal(skillKey(variant),skillKey(canonical));
});
test("p232 Noah starts in Aurora's defined Ice state with category protection",()=>{
  const {system,affinity}=buildDemonSystem({name:"Noah (1st Form)",boss:true,level:1,clan:"vile",
    stats:{strength:1,magic:1,vitality:1,agility:1,luck:1},skills:[{name:"Aurora"}],
    affinities:"Repel All Except Chosen (Strong vs. Almighty)"});
  assert.equal(system.affinities.ice,"weak");assert.equal(system.affinities.fire,"repel");
  assert.equal(system.affinities.light,"null");assert.equal(system.affinities.dark,"null");
  assert.equal(system.affinities.almighty,"strong");assert.equal(system.categoryAffinities.ailment,"null");
  assert.deepEqual(affinity.unparsed,[]);
  // p.105 (corrected printings): "Repel Magic except Ice" -- the Magic elements only.
  for(const e of ["phys","mind","nerve","ruin"]) assert.equal(system.affinities[e] ?? "normal","normal",e);
  const later=buildDemonSystem({name:"Noah (1st Form)",boss:true,level:1,clan:"vile",
    stats:{strength:1,magic:1,vitality:1,agility:1,luck:1},skills:[{name:"Aurora"}],
    affinities:"Null Light/Dark/Ailment, Strong Almighty"}).system;
  assert.deepEqual(later.affinities,system.affinities,"both printings start Noah in the same state");
});
test("Fog Breath costs MP whichever printing supplies it (RULINGS.md, Fog Breath costs MP)",()=>{
  const listed={kind:"active",name:"Fog Breath",cost:{value:30,resource:"hp"},potency:0,element:"Support",
    effect:"Reduce the dodge rate and hit rate for all enemies by 1d10; stacks up to 4 times."};
  assert.deepEqual(build(listed,{},"Fog Breath").cost,{value:30,resource:"mp"});
  assert.equal(build(listed,{},"Fog Breath").skillType,"debuff");
  assert.deepEqual(build(null,{name:"Fog Breath",type:"Physical Attack",cost:"30 HP"},"Fog Breath").cost,{value:30,resource:"mp"});
  assert.deepEqual(build({...listed,name:"Other Breath"},{},"Other Breath").cost,{value:30,resource:"hp"},"only Fog Breath is corrected");
});
test("p96 Icy Death is boss-only and once per round",()=>{
  const s=build(row("Deals damage.",{element:"Ice",potency:10}),{},"Icy Death");
  assert.equal(s.bossOnly,true);assert.deepEqual(s.useLimit,{period:"round",count:1});
});
test("demon embedded skills share the chapter-four definition builder", () => {
  const d = {level:5,skills:[{name:"Fixture",type:"Spell",target:"All",cost:"1 MP",element:"Healing",potency:0}]};
  const listed = [row("All allies recover all HP.",{name:"Fixture",element:"Healing",potency:0})];
  const s = buildDemonSkills(d, {listedSkills:listed})[0].system;
  assert.equal(s.healFull,true); assert.equal(s.targets,"All Allies"); assert.equal(s.skillType,"recovery");
});
const actor = { getActiveTokens: () => [tokens[0]] };
const tokens = [1,1,-1,-1,0].map((disposition,i)=>({id:`t${i}`,document:{uuid:`Scene.s.Token.t${i}`,disposition},actor:i===0?actor:{}}));
globalThis.foundry = {CONST:{TOKEN_DISPOSITIONS:{FRIENDLY:1,HOSTILE:-1,NEUTRAL:0}}};
globalThis.canvas = {tokens:{placeables:tokens}};
globalThis.game = { settings:{get:()=>"scene"},user:{targets:new Set()},combat:null };
test("hostile areas select foes only",()=>assert.deepEqual(getAutoTargets(actor,"All Foes").map(t=>t.id),["t2","t3"]));
test("all allies include caster",()=>assert.deepEqual(getAutoTargets(actor,"All Allies").map(t=>t.id),["t0","t1"]));
test("self selects caster",()=>assert.deepEqual(resolveTargets(actor,"Self").map(t=>t.id),["t0"]));
test("everyone covers the whole encounter",()=>assert.equal(resolveTargets(actor,"Everyone").length,5));
test("manual targets never widen an area scope",()=>{
  game.user.targets=new Set([tokens[1]]);
  assert.deepEqual(resolveTargets(actor,"All Foes").map(t=>t.id),["t2","t3"]);
});
test("p71 optional grid areas cover the current map even with encounter targeting",()=>{
  canvas.scene={grid:{type:1}};
  game.combat={combatants:[]};game.settings.get=(scope,key)=>key==='tacticalGrid'?true:'combat';
  assert.deepEqual(getAutoTargets(actor,"All Foes").map(t=>t.id),["t2","t3"]);
  game.combat=null;game.settings.get=()=>"scene";delete canvas.scene;
});
test("single-target effects cannot apply to several selected tokens",()=>{
  game.user.targets=new Set([tokens[2],tokens[3]]);
  assert.equal(resolveTargets(actor,"1").length,0);
});
test("pp.137, 152 abbreviated element cells read as their elements in a corpus-only skill", () => {
  // Mazionga prints "Ele" and Heat Wave "Phs" in their stat-block rows.
  for (const [cell, element] of [["Ele", "elec"], ["Phs", "phys"], ["ele", "elec"], ["PHS", "phys"]]) {
    assert.equal(buildSkillSystem({ name: "Fixture", corpus: { element: cell, type: "Spell" } }).element, element, cell);
  }
});
test("pp.101, 105 a corpus-only skill takes the cost most stat blocks print, in any order", () => {
  // Tetrakarn prints 45 MP in its entry and every stat block bar one (40 MP); Debilitate
  // prints 48 MP everywhere bar one (45 MP).
  const rows = (name, costs) => costs.map((cost, i) => ({ name: `D${i}`, skills: [{ name, cost, type: i ? "Spell" : "" }] }));
  for (const [name, costs, want] of [["Tetrakarn", ["40 MP", "45 MP", "45 MP", "45 MP"], "45 MP"],
                                     ["Debilitate", ["45 MP", "48 MP", "48 MP"], "48 MP"]]) {
    for (let shift = 0; shift < costs.length; shift++) {
      const order = [...costs.slice(shift), ...costs.slice(0, shift)];
      const row = corpusIndexFrom(rows(name, order)).get(skillKey(name));
      assert.equal(row.cost, want, `${name} ${order.join(",")}`);
      assert.deepEqual(buildSkillSystem({ name, corpus: row }).cost, { value: Number.parseInt(want), resource: "mp" });
    }
  }
});
console.log(`Imported mechanics: ${passed} passed, ${failed} failed`);
process.exitCode=failed?1:0;

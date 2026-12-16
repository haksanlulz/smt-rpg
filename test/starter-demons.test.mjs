import assert from "node:assert/strict";
import { parseStarterDemons } from "../module/importer/starter-parse.mjs";
const page=[];
for(let i=0;i<6;i++){
  const x=i<3?50:285,y=(i%3)*180;
  for(const[line,n]of [
    [`Fixture ${i}`,0],["Clan: Fairy",1],["Original LV: 3",2],
    ["Evolve Path: When LV6 or higher, if the party level is 10 or",3],
    ["higher, can evolve to Next Fixture (LV10).",4],
    ["Description: Text intentionally discarded.",5],
    ["Stats: Strength 3, Magic 4 (*), Vitality 5, Agility 6, Luck 7",6],
    ["Affinities: Strong Fire",7],["Skill Acquisition:",8],
    ["• LV1: First Skill • LV3: Second Skill",9]])page.push([x,y+n*12,line]);
}
let passed=0,failed=0;
for(const[name,fn]of[
  ["six starter options preserve level-one statistics and future skills",()=>{const{demons,errs}=parseStarterDemons({46:page});assert.deepEqual(errs,[]);assert.equal(demons[0].level,1);assert.equal(demons[0].favoredStat,"magic");assert.deepEqual(demons[0].skills,[{name:"First Skill",learnLv:1},{name:"Second Skill",learnLv:3}]);}],
  ["special evolution retains party level requirement",()=>assert.deepEqual(parseStarterDemons({46:page}).demons[0].evolvePath,{demonName:"Next Fixture",level:6,partyLevel:10})],
  ["missing starter page refuses rather than empty success",()=>assert.ok(parseStarterDemons({}).errs.length)]
  ,["pdf.js may split label colons into separate text runs",()=>{
    const spaced=page.map(([x,y,w])=>[x,y,w.replace(/:/g," :")]);
    assert.deepEqual(parseStarterDemons({46:spaced}),parseStarterDemons({46:page}));
  }]
]){try{fn();passed++;}catch(e){failed++;console.error(name,e.message);}}
console.log(`Starter demons: ${passed} passed, ${failed} failed`);process.exitCode=failed?1:0;

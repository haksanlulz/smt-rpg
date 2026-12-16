import assert from "node:assert/strict";
import { parseSkillList } from "../module/importer/skill-parse.mjs";
const xs=[40,150,210,280,360,550];
const make=(values,y)=>values.map((w,i)=>[xs[i],y,w]);
const pages={102:[...make(["Name","MP","Potency","Element","Effect","Note"],10),
  ...make(["Fixture","-","-","Healing","Synthetic recovery.","Auto"],30)],
  107:[...make(["Name","MP","Potency","Element","Effect","Note"],10),
    ...make(["Example","0","-","Unique","Synthetic boss action.","Boss LV30+"],30)]};
let passed=0,failed=0;
for(const [name,fn] of [
  ["dash cost is a real no-cost skill",()=>assert.equal(parseSkillList(pages).skills.find(s=>s.name==="Fixture")?.cost.value,0)],
  ["Auto note is preserved",()=>assert.equal(parseSkillList(pages).skills.find(s=>s.name==="Fixture")?.note,"Auto")],
  ["boss requirements survive the note column",()=>assert.equal(parseSkillList(pages).skills.find(s=>s.name==="Example")?.note,"Boss LV30+")]
]) {try{fn();passed++;}catch(e){failed++;console.error(name,e.message);}}
console.log(`Skill notes: ${passed} passed, ${failed} failed`);process.exitCode=failed?1:0;

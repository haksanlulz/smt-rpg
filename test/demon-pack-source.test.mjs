import assert from "node:assert/strict";
import { loadDemonStats, allDemonStats, demonStatsFor } from "../module/helpers/compendium.mjs";
const normal={name:"Fixture",level:4,stats:{strength:2},skills:[]};
const boss={name:"Fixture",level:30,boss:true,stats:{strength:20},skills:[]};
let documents=[],fetches=0;
globalThis.game={packs:new Map([["world.smt-demons",{getDocuments:async()=>documents.map(d=>({getFlag:()=>structuredClone(d)}))}]])};
globalThis.fetch=async()=>{fetches++;return{ok:true,json:async()=>({demons:[normal]})};};
let passed=0,failed=0;
async function test(name,fn){try{await fn();passed++;}catch(e){failed++;console.error(name,e.message);}}
await test("persisted browser import loads without CLI data",async()=>{documents=[normal];await loadDemonStats({refresh:true});assert.equal(fetches,0);assert.equal(demonStatsFor("Fixture").level,4);});
await test("normal and event boss of same species are retained in either order",async()=>{
 for(const rows of [[normal,boss],[boss,normal]]){documents=rows;await loadDemonStats({refresh:true});assert.equal(allDemonStats().length,2);assert.equal(demonStatsFor("Fixture").level,4);assert.equal(demonStatsFor("Fixture [boss]").level,30);}
});
await test("an empty pack leaves demons unavailable and fetches nothing",async()=>{documents=[];await loadDemonStats({refresh:true});assert.equal(fetches,0);assert.equal(allDemonStats().length,0);});
console.log(`Demon pack source: ${passed} passed, ${failed} failed`);process.exitCode=failed?1:0;

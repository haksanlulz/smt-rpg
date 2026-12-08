import assert from "node:assert/strict";
import { replaceImportedPacks } from "../module/importer/pack-write.mjs";
let serial=0, fail;
const packs=new Map();
class Doc {constructor(data){this.data=structuredClone(data);this.id=data._id??`d${serial++}`;this.data._id=this.id;}toObject(){return structuredClone(this.data);}}
class Pack {
  constructor(meta){this.metadata=meta;this.collection=`world.${meta.name}`;this.docs=[];this.locked=true;packs.set(this.collection,this);}
  async getIndex(){return new Map(this.docs.map(d=>[d.id,d]));}
  async getDocuments(){return this.docs;}
  async configure({locked}){this.locked=locked;}
  async deleteCompendium(){packs.delete(this.collection);}
}
const api={
  async createDocuments(data,{pack}){
    if(fail?.(pack,data))throw Error("injected failure");
    packs.get(pack).docs.push(...data.map(d=>new Doc(d)));
  },
  async deleteDocuments(ids,{pack}){packs.get(pack).docs=packs.get(pack).docs.filter(d=>!ids.includes(d.id));}
};
globalThis.Actor=api;globalThis.Item=api;
globalThis.game={packs,i18n:{localize:k=>k}};
globalThis.foundry={utils:{randomID:()=>"fixture"},documents:{collections:{CompendiumCollection:{createCompendium:async m=>new Pack(m)}}}};
const jobs=["first","second"].map(name=>[{name,labelKey:name,type:"Item"},"Item",[{name:`new-${name}`,type:"skill",system:{}}]]);
function reset(){packs.clear();fail=null;for(const [meta]of jobs){const p=new Pack(meta);p.docs=[new Doc({_id:`old-${meta.name}`,name:`old-${meta.name}`,type:"skill",system:{power:7}})];}}
let passed=0,failed=0;
async function test(name,fn){try{reset();await fn();passed++;}catch(e){failed++;console.error(name,e);}}
await test("failed staging leaves original IDs and contents intact",async()=>{
  fail=p=>p.includes("second-stage");await assert.rejects(replaceImportedPacks(jobs));
  assert.equal(packs.size,2);assert.equal(packs.get("world.first").docs[0].id,"old-first");
  assert.equal(packs.get("world.second").docs[0].data.system.power,7);
});
await test("failed final write rolls every changed pack back",async()=>{
  fail=(p,d)=>p==="world.second"&&d[0]?.name==="new-second";
  await assert.rejects(replaceImportedPacks(jobs));
  assert.equal(packs.size,2);for(const[meta]of jobs){assert.equal(packs.get(`world.${meta.name}`).docs[0].id,`old-${meta.name}`);assert.equal(packs.get(`world.${meta.name}`).locked,true);}
});
await test("successful transaction preserves pack identity and cleans staging",async()=>{
  const before=packs.get("world.first");await replaceImportedPacks(jobs);
  assert.equal(packs.size,2);assert.equal(packs.get("world.first"),before);assert.equal(before.docs[0].data.name,"new-first");
});
await test("a re-import keeps each document's id, matched by type and name",async()=>{
  const reimport=[[{name:"first",labelKey:"first",type:"Item"},"Item",
    [{name:"old-first",type:"skill",system:{power:9}},{name:"brand-new",type:"skill",system:{}}]]];
  await replaceImportedPacks(reimport);
  const docs=packs.get("world.first").docs;
  assert.equal(docs.find(d=>d.data.name==="old-first").id,"old-first");
  assert.equal(docs.find(d=>d.data.name==="old-first").data.system.power,9);
  assert.notEqual(docs.find(d=>d.data.name==="brand-new").id,"old-first");
});
console.log(`Import pack transaction: ${passed} passed, ${failed} failed`);process.exitCode=failed?1:0;

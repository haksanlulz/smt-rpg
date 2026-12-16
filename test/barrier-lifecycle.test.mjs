import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {SMT} from '../module/config.mjs';
globalThis.CONFIG={SMT};globalThis.game={user:{isGM:true}};
const {clearBarriers}=await import('../module/helpers/effects.mjs');
let passed=0,failed=0;async function check(name,f){try{await f();passed++;}catch(e){failed++;console.error(name,e.message);}}
function actor(){const kinds=['tetraja','tetrakarn','makarakarn'];return{effects:kinds.map((kind,i)=>({id:String(i),getFlag:()=>({kind,charges:kind==='tetraja'?1:0,expiresAfterRound:kind==='tetraja'?null:2})})),async deleteEmbeddedDocuments(_t,ids){this.effects=this.effects.filter(e=>!ids.includes(e.id));}};}
await check('p101 combat-end cleanup preserves unspent Tetraja and clears round-clocked barriers',async()=>{
 const a=actor();assert.equal(await clearBarriers(a,{timedOnly:true}),2);assert.deepEqual(a.effects.map(e=>e.getFlag().kind),['tetraja']);
});
await check('explicit all-barrier removal still removes every kind',async()=>{const a=actor();assert.equal(await clearBarriers(a),3);assert.equal(a.effects.length,0);});
await check('combat-end hook invokes timed-only cleanup under the default setting',()=>{
 const entry=readFileSync(new URL('../smt-rpg.mjs',import.meta.url),'utf8');
 assert.match(entry,/if \(!game\.settings\.get\("smt-rpg", "barriersPersistAfterCombat"\)\) await clearBarriers\(actor, \{ timedOnly: true \}\)/);
});
console.log(`${passed} passed, ${failed} failed`);process.exitCode=failed?1:0;

import assert from 'node:assert/strict';
import { loadMagatamaStats, magatamaStatsFor, buildMagatamaSystem } from '../module/helpers/magatama-compendium.mjs';
let documents=[],fetches=0;
globalThis.game={packs:new Map([['world.smt-magatama',{getDocuments:async()=>documents}]])};
globalThis.fetch=async()=>{fetches++;return{ok:true,json:async()=>({magatama:[{name:'CLI',skills:[],statBonuses:{}}]})};};
const system={statBonuses:{magic:2},affinities:{fire:'null'},categoryAffinities:{magic:'weak'},
  isStarter:true,acquisition:'Fixture',skillList:[{skillName:'Fixture skill',learnLevel:3}]};
documents=[{type:'magatama',toObject:()=>({name:'Pack',type:'magatama',system})}];
await loadMagatamaStats({refresh:true});
assert.equal(fetches,0);assert.equal(magatamaStatsFor('Pack').skills[0].learnLv,3);
const built=buildMagatamaSystem(magatamaStatsFor('Pack'));
assert.deepEqual(built.system,system);built.system.statBonuses.magic=99;
assert.equal(system.statBonuses.magic,2,'pack document mechanics are copied');
documents=[];await loadMagatamaStats({refresh:true});
assert.equal(magatamaStatsFor('CLI'),null);assert.equal(fetches,0,'an empty pack fetches nothing');
console.log('Magatama pack source: 5 checks passed');

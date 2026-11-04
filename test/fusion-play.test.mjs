// pp.80–85: document-shaped transformations. These do not load Foundry.
import assert from "node:assert/strict";
import { SMT } from "../module/config.mjs";
globalThis.CONFIG = { SMT };
Math.clamp ??= (n, a, b) => Math.min(b, Math.max(a, n));
const fusion = await import("../module/helpers/fusion.mjs");
let passed = 0, failed = 0;
async function check(label, fn) { try { await fn(); passed++; } catch (e) { failed++; console.error(label, e.message); } }
await check("fusion above the clan ceiling refuses instead of clamping", () => assert.equal(fusion.resultDemonFor("fairy", 999), null));
await check("spaced exception names cannot bypass the exception list", () => assert.equal(fusion.isExceptionDemon("Wu Kong"), true));
await check("cursed chart actually changes the resulting clan", () => assert.equal(fusion.crossClanFusion("deity", "kishin", { cursed: true }), "vile"));
await check("cursed unknown pair fails closed", () => assert.equal(fusion.crossClanFusion("deity", "megami", { cursed: true }), null));
await check("actual generic element clan resolves by species", () => assert.equal(fusion.elementKey({ name: "Aeros", system: { clan: "element" } }), "aeros"));
await check("special species aliases ignore spaces and hyphens", () => assert.equal(fusion.specialFusionResult([{ name: "Kin-Ki" }, { name: "Sui Ki" }, { name: "Fuu-Ki" }])?.name, "Ongyo-Ki"));
await check("Mitama recipe uses imported spelling", () => assert.equal(fusion.mitamaResultFor("flaemis", "erthys"), "Kushi Mitama"));
await check("Maiden's Plea inheritance rejects nonfemale demon", () => assert.equal(fusion.specialInheritanceAllowed({ name: "Maiden's Plea", system: {} }, { behavior: { gender: "Male" } }), false));
await check("Wing Buffet inheritance requires explicit artwork evidence", () => assert.equal(fusion.specialInheritanceAllowed({ name: "Wing Buffet", system: {} }, {}), false));
let party = { memberIds: [], cards: [], records: {}, cycle: 0 }, eventLedger = {}, phase = 0, writes = 0, serial = 0;
const item = (name, trait = "") => ({ name, type: "skill", system: { inheritanceType: trait } });
const stats = (name, clan, level, extra = {}) => ({ name, clan, level, stats: { strength: 3, magic: 4, vitality: 5, agility: 6, luck: 7 },
  affinities: "", favoredStat: "magic", skills: [{ name: "Native", learnLv: level }], ...extra });
const corpus = [stats("Aeros", "element", 11), stats("Saki Mitama", "mitama", 35), stats("Shiva", "fury", 20),
  stats("Alpha", "fairy", 2), stats("Beta", "fairy", 3), stats("Evolved", "fairy", 8),
  stats("Michael", "seraph", 12), stats("Cursed Form", "vile", 20)];
globalThis.fetch = async () => ({ ok: true, json: async () => ({ demons: corpus }) });
const actors = new Map(); actors.filter = fn => [...actors.values()].filter(fn);
globalThis.game = { user: { isGM: true }, actors, packs: new Map(), settings: {
  get: (_scope, key) => key === "partyState" ? structuredClone(party) : key === "kagutsuchiPhase" ? phase : key === 'levelEventLedger' ? structuredClone(eventLedger) : {},
  set: async (_scope, key, value) => { if(key==='levelEventLedger')eventLedger=structuredClone(value);else if(key==='partyState'){party = structuredClone(value); writes++;} }
}, i18n: { localize: key => key } };
globalThis.foundry = { utils: { randomID: () => `id${++serial}`, deepClone: structuredClone } };
const transform = await import("../module/helpers/transformations.mjs");
await (await import("../module/helpers/compendium.mjs")).loadDemonStats();
const demon = (name, clan, level, owned = []) => ({ name, type: "demon", system: { level, clan, species: name,
  strength: 3, magic: 4, vitality: 5, agility: 6, luck: 7, exp: 999, macca: 1000,
  fatePoints: {value:5}, hp: {value: 40,max: 40}, mp: {value: 20,max: 20} }, items: owned });
const card = (id, data) => ({ id, name: data.name, species: data.name.toLowerCase(), actorData: data });
const reset = () => { party.cards = [card("a", demon("Alpha", "fairy", 2, [item("First"), item("Weapon", "weapon")])),
  card("b", demon("Beta", "fairy", 3, [item("Last")]))]; phase = 0; };
reset();
await check("document path consumes exactly two cards and preserves chosen later skill", async () => {
  const result = await transform.fusePartyDemons({ cardIds: ["a", "b"], inheritNames: ["Last"] });
  assert.equal(party.cards.length, 1); assert.equal(result.name, "Aeros");
  assert.deepEqual(result.actorData.items.map(i => i.name), ["Native", "Last"]);
  assert.equal(result.actorData.system.strength, 3);
});
await check("bad inherited type refuses before any party write", async () => {
  reset(); const before = writes;
  await assert.rejects(transform.fusePartyDemons({ cardIds: ["a", "b"], inheritNames: ["Weapon"] }), /InvalidInheritance/);
  assert.equal(writes, before); assert.equal(party.cards.length, 2);
});
await check("duplicate ingredient IDs cannot consume one card twice", async () => {
  await assert.rejects(transform.fusePartyDemons({ cardIds: ["a", "a"], inheritNames: [] }), /FusionTwoDemons/);
  assert.equal(party.cards.length, 2);
});
await check("no result fails closed without creating a fallback or consuming cards", async () => {
  reset(); party.cards[0].actorData.system.clan = "unknown";
  await assert.rejects(transform.fusePartyDemons({ cardIds: ["a", "b"], inheritNames: [] }), /NoResult/);
  assert.equal(party.cards.length, 2);
});
await check("third ingredient requires Full, then raises level and stats without class skills", async () => {
  reset(); party.cards.push(card("c", demon("Sacrifice", "brute", 23, [item("Sacrifice skill")])));
  await assert.rejects(transform.fusePartyDemons({ cardIds: ["a", "b", "c"], inheritNames: [] }), /FullRequired/);
  phase = 8;
  const result = await transform.fusePartyDemons({ cardIds: ["a", "b", "c"], inheritNames: ["Sacrifice skill"],
    chooseStat: async () => "luck", rollD10: async () => 1 });
  assert.equal(result.actorData.system.level, 23);
  assert.equal(result.actorData.system.strength, 6); // +1 full decade, +2 residual rolls
  assert.equal(result.actorData.system.magic, 8); // +1 all, +3 favored
  assert.equal(result.actorData.system.luck, 10);
  assert.deepEqual(result.actorData.items.map(i => i.name), ["Native", "Sacrifice skill"]);
  assert.equal(party.cards.length, 1);
});
await check("Mitama preserves species, adds its stats and accumulates FP penalty", async () => {
  party.cards = [card("a", demon("Alpha", "fairy", 2, [item("Old")])), card("m", demon("Saki Mitama", "mitama", 35, [item("New")]))];
  party.cards[0].actorData.system.fateMaxPenalty = 2;
  const result = await transform.fusePartyDemons({ cardIds: ["a", "m"], inheritNames: ["New"] });
  assert.equal(result.actorData.system.species, "Alpha"); assert.equal(result.actorData.system.vitality, 7);
  assert.equal(result.actorData.system.luck, 9); assert.equal(result.actorData.system.fateMaxPenalty, 3);
  assert.deepEqual(result.actorData.items.map(i => i.name), ["Old", "New"]);
});
await check("eligible inheritance exposes all candidates, not only the first open slot", () => {
  const initial = Array.from({length: 7}, (_, i) => item(`Initial${i}`));
  const candidates = Array.from({length: 16}, (_, i) => item(`Candidate${i}`));
  assert.equal(transform.inheritanceOptions(candidates, {}, initial, {count: 1}).length, 16);
  assert.equal(transform.validateInheritance(["Candidate15"], candidates, {}, initial, {count: 1})[0].name, "Candidate15");
});
function fakePC(data, id = "pc") {
  const actor = { ...structuredClone(data), id, uuid: `Actor.${id}`, flags: {},
    toObject() { return structuredClone({ _id: this.id, name: this.name, type: this.type, system: this.system, items: this.items, flags: this.flags, _stats: this._stats }); },
    async update(changes) {
      for (const [key, value] of Object.entries(changes)) {
        const bits = key.split("."); let cursor = this;
        for (const bit of bits.slice(0, -1)) cursor = cursor[bit] ??= {};
        cursor[bits.at(-1)] = structuredClone(value);
      }
      this.system.hp ??= { value: 0 }; this.system.mp ??= {value: 0};
      this.system.hp.max = (this.system.vitality + this.system.level) * 6;
      this.system.mp.max = (this.system.magic + this.system.level) * 3;
    },
    async deleteEmbeddedDocuments(_type, ids) { this.items = this.items.filter(i => !ids.includes(i.id)); },
    async createEmbeddedDocuments(_type, rows) { this.items.push(...structuredClone(rows).map(i => ({...i,id: `item${++serial}`}))); },
    async levelUp() { await this.update({"system.level": this.system.level + 1, "system.strength": this.system.strength + 1}); }
  };
  actor.items.forEach((i, n) => i.id = `old${n}`); actors.set(id, actor); party.memberIds = [id]; return actor;
}
await check("manifestation consumes card, changes human type and resets EXP only on level change", async () => {
  const actor = fakePC({...demon("PC", "", 15, [item("Human skill")]), type: "human"});
  actor.system.reason = "Preserved reason";
  party.cards = [card("manifest", demon("Form", "fairy", 10, [item("Native")]))];
  party.cards[0].actorData.system.macca = 0;
  party.cards[0].actorData.system.reason = "";
  await transform.manifestDemon({actor, cardId: "manifest", inheritNames: ["Human skill"]});
  assert.equal(actor.type, "demon"); assert.equal(actor.system.species, "Form"); assert.equal(actor.system.level, 10);
  assert.equal(actor.system.exp, 1300); assert.equal(party.cards.length, 0);
  assert.equal(actor.system.macca, 1000); assert.equal(actor.system.reason, "Preserved reason");
  assert.deepEqual(actor.items.map(i => i.name), ["Native", "Human skill"]);
  party.cards = [card("same", demon("Second", "fairy", 10))]; actor.system.exp = 4567;
  await transform.manifestDemon({actor, cardId: "same", inheritNames: []});
  assert.equal(actor.system.exp, 4567);
});
await check("manifestation above party level leaves actor and card untouched", async () => {
  const actor = fakePC(demon("PC", "fairy", 3));
  party.cards = [card("high", demon("High", "fairy", 20))];
  await assert.rejects(transform.manifestDemon({actor, cardId: "high", inheritNames: []}), /PartyLevel/);
  assert.equal(actor.system.level, 3); assert.equal(party.cards.length, 1);
});
await check("evolution regression keeps prior level and banked EXP", async () => {
  const actor = fakePC(demon("PC", "fairy", 12, [item("Keep")]));
  actor.system.evolvePath = {demonName: "Evolved", level: 6, partyLevel: 8};
  await transform.evolveDemon({actor, inheritNames: ["Keep"]});
  assert.equal(actor.system.level, 12); assert.equal(actor.system.strength, 7);
  assert.equal(actor.system.exp, 999); assert.deepEqual(actor.items.map(i => i.name), ["Native", "Keep"]);
});
await check("failed actor form update restores prior skills and leaves card unconsumed", async () => {
  const actor = fakePC(demon("PC", "fairy", 12, [item("Original")]));
  const realUpdate = actor.update; let failOnce = true;
  actor.update = async function(changes) {
    if (changes.type && failOnce) {failOnce = false; throw Error("synthetic write failure");}
    return realUpdate.call(this, changes);
  };
  party.cards = [card("failed", demon("Form", "fairy", 10, [item("Replacement")]))];
  await assert.rejects(transform.manifestDemon({actor, cardId: "failed", inheritNames: []}), /synthetic write failure/);
  assert.equal(actor.system.level, 12); assert.equal(actor.system.species, "PC");
  assert.deepEqual(actor.items.map(i => i.name), ["Original"]); assert.equal(party.cards.length, 1);
});
await check("Mitama cannot be a sacrifice even at Full", async () => {
  reset(); phase = 8; party.cards.push(card("m", demon("Saki Mitama", "mitama", 35)));
  await assert.rejects(transform.fusePartyDemons({cardIds: ["a", "b", "m"], inheritNames: []}), /NoMitamaSacrifice/);
  assert.equal(party.cards.length, 3);
});
await check("special two-species recipe overrides the ordinary clan chart", async () => {
  party.cards = [card("r", demon("Rangda", "femme", 1)), card("b", demon("Barong", "avatar", 1))];
  const result = await transform.fusePartyDemons({cardIds: ["r", "b"], inheritNames: []});
  assert.equal(result.name, "Shiva"); assert.equal(result.actorData.system.level, 20);
});
await check("special pair remains the base result when a third demon is sacrificed", async () => {
  phase = 8;
  party.cards = [card("r", demon("Rangda", "femme", 1)), card("b", demon("Barong", "avatar", 1)), card("p", demon("Pixie", "fairy", 40))];
  const result = await transform.fusePartyDemons({cardIds: ["r", "b", "p"], inheritNames: [], chooseStat: async () => "luck", rollD10: async () => 1});
  assert.equal(result.name, "Shiva"); assert.equal(result.actorData.system.level, 40);
});
await check("starred triple fusion does not inherit the sacrifice's high level", async () => {
  phase = 8;
  party.cards = [card("u", demon("Uriel", "seraph", 1)), card("r", demon("Raphael", "seraph", 1)), card("g", demon("Gabriel", "seraph", 90))];
  const result = await transform.fusePartyDemons({cardIds: ["u", "r", "g"], inheritNames: []});
  assert.equal(result.name, "Michael"); assert.equal(result.actorData.system.level, 12);
});
await check("active party Curse automatically selects the Cursed chart", async () => {
  const actor = fakePC(demon("PC", "fairy", 3)); actor.system.curseAilment = true;
  party.cards = [card("d", demon("D", "deity", 1)), card("k", demon("K", "kishin", 1))];
  const result = await transform.fusePartyDemons({cardIds: ["d", "k"], inheritNames: []});
  assert.equal(result.name, "Cursed Form");
});
await check("demon PC fusion changes existing actor and consumes its ingredient card", async () => {
  const actor = fakePC(demon("Alpha", "fairy", 2, [item("Keep")]));
  party.cards = [card("b", demon("Beta", "fairy", 3))];
  const result = await transform.fusePartyDemons({pcId: actor.id, cardIds: ["b"], inheritNames: ["Keep"]});
  assert.equal(result.id, actor.id); assert.equal(actor.system.species, "Aeros");
  assert.equal(actor.system.exp, Math.floor(11 ** 3 * 1.3)); assert.equal(party.cards.length, 0);
});
let growthFaces = [], growthChoices = [];
globalThis.Roll = class { constructor() { this.total = growthFaces.shift(); } async evaluate() { return this; } };
foundry.applications = {api:{DialogV2:{wait:async()=>growthChoices.shift()??"accept"}}};
game.i18n.format = key => key;
await check("PC sacrifice growth settles Fate and preserves its paid pool through new form", async () => {
  const actor=fakePC(demon("Alpha","fairy",2)); actor.system.fatePoints={value:2};actor._stats={modifiedTime:1};
  const update=actor.update.bind(actor);actor.update=async changes=>{await update(changes);actor._stats.modifiedTime++;};
  await actor.update({});
  party.cards=[card("b",demon("Beta","fairy",3)),card("s",demon("Sacrifice","brute",12))];phase=8;
  growthFaces=[1,3];growthChoices=["reroll","accept"];
  await transform.fusePartyDemons({pcId:actor.id,cardIds:["b","s"],inheritNames:[]});
  assert.equal(actor.system.species,"Aeros");assert.equal(actor.system.level,12);
  assert.equal(actor.system.strength,3);assert.equal(actor.system.vitality,6);
  assert.equal(actor.system.fatePoints.value,1);assert.equal(party.cards.length,0);
});
await check("PC sacrifice Fate permission cannot hide a concurrent unrelated edit", async () => {
  const actor=fakePC(demon("Alpha","fairy",2));actor.system.fatePoints={value:2};await actor.update({});
  party.cards=[card("b",demon("Beta","fairy",3)),card("s",demon("Sacrifice","brute",12))];phase=8;
  growthFaces=[1,3];let edited=false;
  foundry.applications.api.DialogV2.wait=async()=>{if(!edited){edited=true;await actor.update({"system.macca":1001});return"reroll";}return"accept";};
  await assert.rejects(transform.fusePartyDemons({pcId:actor.id,cardIds:["b","s"],inheritNames:[]}),/Stale/);
  assert.equal(actor.system.species,"Alpha");assert.equal(actor.system.fatePoints.value,2);
  assert.equal(actor.system.macca,1001);assert.equal(party.cards.length,2);
});
await check("manifestation does not refill spent session Fate", async () => {
  const actor=fakePC({...demon("PC","",15),type:"human"});actor.system.fatePoints={value:2};
  party.cards=[card("manifest",{...demon("Form","fairy",10),system:{...demon("Form","fairy",10).system,fatePoints:{value:6}}})];
  await transform.manifestDemon({actor,cardId:"manifest",inheritNames:[]});
  assert.equal(actor.system.fatePoints.value,2);
});
for(const kind of ['manifest','fusion','evolution'])await check(`failed ${kind} restores per-form event limits with the old form`,async()=>{
  const a=fakePC(demon('Alpha','fairy',12,[item('Original')]));a.system.evolvePath={demonName:'Evolved',level:6,partyLevel:8};
  const before={completed:[9,10],power:true,change:true,pending:false},other={power:false,change:true};eventLedger={[a.uuid]:structuredClone(before),'Actor.other':structuredClone(other)};
  const set=game.settings.set;
  if(kind!=='evolution')game.settings.set=async(s,k,value)=>{if(k==='partyState')throw Error('party write failed');return set(s,k,value);};
  else a.levelUp=async()=>{};
  party.cards=[card('b',demon('Beta','fairy',10,[item('Replacement')]))];
  try{
    const run=kind==='manifest'?()=>transform.manifestDemon({actor:a,cardId:'b',inheritNames:[]}):kind==='fusion'?()=>transform.fusePartyDemons({pcId:a.id,cardIds:['b'],inheritNames:[]}):()=>transform.evolveDemon({actor:a,inheritNames:[]});
    await assert.rejects(run(),kind==='evolution'?/Cancelled/:/party write failed/);
    assert.equal(a.system.species,'Alpha');assert.deepEqual(eventLedger[a.uuid],before);assert.deepEqual(eventLedger['Actor.other'],other);assert.equal(party.cards.length,1);
  }finally{game.settings.set=set;}
});
await check('early failed form write does not rewrite an unchanged event ledger',async()=>{
  const a=fakePC(demon('PC','fairy',12));eventLedger={[a.uuid]:{power:true,change:true}};party.cards=[card('b',demon('Form','fairy',10))];
  const set=game.settings.set,update=a.update;let fail=true,ledgerWrites=0;
  game.settings.set=async(s,k,v)=>{if(k==='levelEventLedger'){ledgerWrites++;throw Error('ledger unavailable');}return set(s,k,v);};
  a.update=async function(data){if(data.type&&fail){fail=false;throw Error('original form failure');}return update.call(this,data);};
  try{await assert.rejects(transform.manifestDemon({actor:a,cardId:'b',inheritNames:[]}),/original form failure/);assert.equal(ledgerWrites,0);assert.equal(eventLedger[a.uuid].power,true);}finally{game.settings.set=set;}
});
await check('ledger restoration failure preserves the original transaction error and reports incomplete repair',async()=>{
  const a=fakePC(demon('PC','fairy',12));eventLedger={[a.uuid]:{power:true}};party.cards=[card('b',demon('Form','fairy',10))];
  const set=game.settings.set,log=console.error;let ledgerWrites=0,warnings=0;globalThis.ui={notifications:{error:()=>warnings++}};console.error=()=>{};
  game.settings.set=async(s,k,v)=>{if(k==='partyState')throw Error('original party error');if(k==='levelEventLedger'&&++ledgerWrites>1)throw Error('rollback ledger error');return set(s,k,v);};
  try{await assert.rejects(transform.manifestDemon({actor:a,cardId:'b',inheritNames:[]}),/original party error/);assert.equal(a.system.species,'PC');assert.equal(warnings,1);}finally{game.settings.set=set;console.error=log;}
});
await check('Mitama fusion keeps the same demon per-form event limits',async()=>{
  const a=fakePC(demon('Alpha','fairy',12));eventLedger={[a.uuid]:{power:true,change:true}};party.cards=[card('m',demon('Saki Mitama','mitama',35))];
  await transform.fusePartyDemons({pcId:a.id,cardIds:['m'],inheritNames:[]});assert.deepEqual(eventLedger[a.uuid],{power:true,change:true});
});
console.log(`fusion-play: ${passed} passed, ${failed} failed`);
if (failed) process.exitCode = 1;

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
  stats("Michael", "seraph", 12), stats("Cursed Form", "vile", 20),
  // p.221 prints Sakahagi as a boss; the HP/MP here are synthetic, not the printed pools.
  stats("Sakahagi", "corpus", 69, { boss: true, hp: 999, mp: 555, skills: [{ name: "Boss Native" }] })];
const actors = new Map(); actors.filter = fn => [...actors.values()].filter(fn);
// The stat blocks come from the browser import's demon pack.
const demonPack = rows => new Map([["world.smt-demons", { getDocuments: async () => rows.map(d => ({ getFlag: (_s, k) => k === "sourceStatblock" ? structuredClone(d) : undefined })) }]]);
globalThis.game = { user: { isGM: true }, actors, packs: demonPack(corpus), settings: {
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
    toObject() {
      const items = this.items.map(({id, ...item}) => ({...item, _id: id}));
      return structuredClone({_id: this.id, name: this.name, type: this.type, system: this.system, items, flags: this.flags, _stats: this._stats});
    },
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
    async createEmbeddedDocuments(_type, rows, {keepId = false, keepEmbeddedIds = true} = {}) {
      const created = structuredClone(rows).map(item => {
        if (item.ownership) item.ownership.creatingGM = 3;
        if (!keepEmbeddedIds) for (const effect of item.effects ?? []) effect._id = `effect${++serial}`;
        return {...item, id: keepId && item._id ? item._id : `item${++serial}`};
      });
      this.items.push(...created);
      return created;
    },
    async updateEmbeddedDocuments(_type, rows) {
      for (const row of rows) Object.assign(this.items.find(i => i.id === row._id), structuredClone(row));
    },
    async levelUp() { await this.update({"system.level": this.system.level + 1, "system.strength": this.system.strength + 1}); }
  };
  actor.items.forEach((i, n) => i.id = `old${n}`); actors.set(id, actor); party.memberIds = [id]; return actor;
}
// A second party member sets the party level (p.19) without being an ingredient.
function raiseParty(pc, level) {
  actors.set("ally", { id: "ally", type: "human", system: { level } });
  party.memberIds = [pc.id, "ally"];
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
  const previousPartyWrites = writes;
  await transform.evolveDemon({actor, inheritNames: ["Keep"]});
  assert.equal(writes, previousPartyWrites);
  assert.equal(actor.system.level, 12); assert.equal(actor.system.strength, 7);
  assert.equal(actor.system.exp, 999); assert.deepEqual(actor.items.map(i => i.name), ["Native", "Keep"]);
});
await check("an old evolution preview cannot overwrite a newly manifested form", async () => {
  reset();
  const actor = fakePC(demon("Original", "fairy", 12, [item("Old skill")]));
  actor.system.evolvePath = { demonName: "Evolved", level: 6, partyLevel: 8 };
  party.cards = [card("new", demon("New form", "fairy", 12, [item("New skill")]))];
  const apps = foundry.applications, escape = foundry.utils.escapeHTML, format = game.i18n.format;
  let dialogOpened, confirm;
  const preview = new Promise(resolve => { dialogOpened = resolve; });
  foundry.applications = { api: { DialogV2: { prompt: () => new Promise(resolve => {
    confirm = resolve;
    dialogOpened();
  }) } } };
  foundry.utils.escapeHTML = String;
  game.i18n.format = key => key;
  try {
    const evolution = transform.evolveDemon({ actor });
    await preview;
    await transform.manifestDemon({ actor, cardId: "new", inheritNames: [] });
    const limits = { power: true, change: false, completed: [12] };
    eventLedger[actor.uuid] = structuredClone(limits);
    confirm({ names: ["Old skill"], hasWings: false });
    await assert.rejects(evolution, /Stale/);
    assert.equal(actor.system.species, "New form");
    assert.deepEqual(actor.items.map(i => i.name), ["New skill"]);
    assert.deepEqual(eventLedger[actor.uuid], limits);
    assert.equal(party.cards.length, 0);
  } finally {
    foundry.applications = apps;
    foundry.utils.escapeHTML = escape;
    game.i18n.format = format;
  }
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
await check("failed form preserves the identities of gear, skills and nested effects", async () => {
  const skill = {...item("Original"), effects:[{_id:"effectBefore"}], ownership:{default:0}};
  const gear = {name:"Keepsake", type:"gear", system:{quantity:3}};
  const actor = fakePC(demon("PC", "fairy", 12, [skill,gear]));
  const retained = actor.items.find(i=>i.type==="gear");
  const initial = actor.toObject().items;
  const write = actor.update;
  let once = true;
  actor.update = async function (changes) {
    if (changes.type && once) { once = false; throw Error("form write fails"); }
    return write.call(this, changes);
  };
  party.cards = [card("failed",demon("Form","fairy",10))];
  await assert.rejects(transform.manifestDemon({actor,cardId:"failed",inheritNames:[]}), /form write fails/);
  assert.equal(actor.items.find(i=>i.type==="gear"), retained);
  const byId = (a,b)=>a._id.localeCompare(b._id);
  assert.deepEqual(actor.toObject().items.sort(byId),initial.sort(byId));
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
  const actor = fakePC(demon("Alpha", "fairy", 2, [item("Keep")])); raiseParty(actor, 11);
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
  const actor=fakePC(demon("Alpha","fairy",2)); raiseParty(actor, 12); actor.system.fatePoints={value:2};actor._stats={modifiedTime:1};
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
  const actor=fakePC(demon("Alpha","fairy",2));raiseParty(actor, 12);actor.system.fatePoints={value:2};await actor.update({});
  party.cards=[card("b",demon("Beta","fairy",3)),card("s",demon("Sacrifice","brute",12))];phase=8;
  growthFaces=[1,3];let edited=false;
  foundry.applications.api.DialogV2.wait=async()=>{if(!edited){edited=true;await actor.update({"system.macca":1001});return"reroll";}return"accept";};
  await assert.rejects(transform.fusePartyDemons({pcId:actor.id,cardIds:["b","s"],inheritNames:[]}),/Stale/);
  assert.equal(actor.system.species,"Alpha");assert.equal(actor.system.fatePoints.value,2);
  assert.equal(actor.system.macca,1001);assert.equal(party.cards.length,2);
});
await check("stale queued fusion preserves the Actor and limits committed while waiting", async () => {
  reset();
  const pc = fakePC(demon("Alpha", "fairy", 2, [item("Original")])); raiseParty(pc, 11);
  const laterLimits = {power: true, change: true, completed: [2]};
  eventLedger = { [pc.uuid]: {power: false, change: false} };
  const {changeParty} = await import("../module/helpers/party.mjs");
  let resume;
  const block = new Promise(resolve => { resume = resolve; });
  const earlier = changeParty(async () => {
    await block;
    await pc.update({"system.macca": 876});
    eventLedger[pc.uuid] = structuredClone(laterLimits);
  });
  const waiting = transform.fusePartyDemons({pcId: pc.id, cardIds: ["b"], inheritNames: []});
  await new Promise(resolve => setImmediate(resolve));
  resume();
  await earlier;
  await assert.rejects(waiting, /Stale/);
  assert.equal(pc.system.macca, 876);
  assert.deepEqual(eventLedger[pc.uuid], laterLimits);
  assert.equal(pc.system.species, "Alpha");
  assert.equal(party.cards.length, 2);
});
for (const interveningChange of ["form","membership"]) {
  await check(`queued manifestation rechecks ${interveningChange} before consuming a card`, async () => {
    reset();
    const pc = fakePC(demon("Alpha","fairy",12,[item("Old inheritance choice")]));
    const ally = fakePC(demon("Other","fairy",12), "other");
    party.memberIds = [pc.id, ally.id];
    const snapshot = structuredClone(party.cards);
    const {changeParty} = await import("../module/helpers/party.mjs");
    const first = changeParty(async state => {
      if (interveningChange === "form") {
        await pc.update({"system.species":"Different form"});
        pc.items.length = 0;
      } else state.memberIds = [ally.id];
    });
    const next = transform.manifestDemon({actor:pc,cardId:"b",inheritNames:["Old inheritance choice"]});
    await first;
    await assert.rejects(next, /Stale/);
    assert.deepEqual(party.cards, snapshot);
    if (interveningChange === "membership") assert.deepEqual(party.memberIds, [ally.id]);
    else assert.equal(pc.system.species, "Different form");
  });
}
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
await check("fusion dialog refuses an Actor changed during inheritance preview", async () => {
  reset();
  const pc = fakePC(demon("Alpha", "fairy", 2)); raiseParty(pc, 11);
  const {showFusionDialog} = await import("../module/helpers/transformation-ui.mjs");
  const warnings = [];
  const originalUI = globalThis.ui;
  foundry.utils.escapeHTML = String;
  foundry.applications.api.DialogV2.prompt = async ({window, content}) => {
    if (window.title === "SMT.Fusion.Title") return ["pc:pc", "card:b"];
    assert.match(content, /Aeros/);
    await pc.update({"system.macca": 777});
    return {names: [], hasWings: false};
  };
  globalThis.ui = {notifications: {warn: msg => warnings.push(msg), info() {}}};
  try {
    assert.equal(await showFusionDialog(), null);
    assert.deepEqual(warnings, ["SMT.Transform.Stale"]);
    assert.equal(pc.system.species, "Alpha");
    assert.equal(pc.system.macca, 777);
    assert.deepEqual(party.cards.map(c => c.id), ["a", "b"]);
  } finally {
    globalThis.ui = originalUI;
    delete foundry.applications.api.DialogV2.prompt;
    delete foundry.utils.escapeHTML;
  }
});
await check("inheritance preview reports the sacrifice result level without changing its base stats", async () => {
  const {chooseInheritance} = await import("../module/helpers/transformation-ui.mjs");
  foundry.utils.escapeHTML = String;
  let preview = "";
  foundry.applications.api.DialogV2.prompt = async ({content}) => { preview = content; return null; };
  try {
    const payload = demon("Aeros", "element", 11);
    await chooseInheritance({payload, initial: [], candidates: [], allowed: 0, recipe: {kind: "element", level: 18}});
    assert.match(preview, /SMT\.Level 18</);
    assert.equal(payload.system.level, 11);
  } finally {
    delete foundry.applications.api.DialogV2.prompt;
    delete foundry.utils.escapeHTML;
  }
});
await check('Mitama fusion keeps the same demon per-form event limits',async()=>{
  const a=fakePC(demon('Alpha','fairy',12));eventLedger={[a.uuid]:{power:true,change:true}};party.cards=[card('m',demon('Saki Mitama','mitama',35))];
  await transform.fusePartyDemons({pcId:a.id,cardIds:['m'],inheritNames:[]});assert.deepEqual(eventLedger[a.uuid],{power:true,change:true});
});
await check("p.49 a human becoming a same-level demon moves to the demon EXP floor", async () => {
  const actor = fakePC({...demon("PC", "", 10), type: "human"}); actor.system.exp = 900;
  party.cards = [card("even", demon("Form", "fairy", 10))];
  await transform.manifestDemon({actor, cardId: "even", inheritNames: []});
  assert.equal(actor.system.exp, 1300);
});
// "your total amount never goes down" (p.49): banked EXP above the floor stays when the
// level does not change.
await check("p.49 a human becoming a same-level demon keeps banked EXP above the floor", async () => {
  const actor = fakePC({...demon("PC", "", 10), type: "human"}); actor.system.exp = 1500;
  party.cards = [card("even2", demon("Form", "fairy", 10))];
  await transform.manifestDemon({actor, cardId: "even2", inheritNames: []});
  assert.equal(actor.system.exp, 1500);
});
await check("p.84 Mitama keeps the card demon's current HP, MP, EXP, ailments and ledgers", async () => {
  const hurt = demon("Alpha", "fairy", 2, [item("Old")]);
  Object.assign(hurt.system, { hp: { value: 12, max: 40 }, mp: { value: 3, max: 20 }, exp: 77,
    ailment: "poison", curseAilment: true, useLedger: { "scenario:fortune": 1 } });
  party.cards = [card("a", hurt), card("m", demon("Saki Mitama", "mitama", 35))];
  const result = await transform.fusePartyDemons({ cardIds: ["a", "m"], inheritNames: [] });
  const sys = result.actorData.system;
  assert.deepEqual([sys.hp.value, sys.mp.value, sys.exp, sys.ailment, sys.curseAilment], [12, 3, 77, "poison", true]);
  assert.deepEqual(sys.useLedger, { "scenario:fortune": 1 });
});
await check("p.84 Mitama on a PC does not heal it or clear its ailment", async () => {
  const a = fakePC(demon("Alpha", "fairy", 12)); a.system.hp.value = 9; a.system.mp.value = 4; a.system.ailment = "mute";
  party.cards = [card("m", demon("Saki Mitama", "mitama", 35))];
  await transform.fusePartyDemons({ pcId: a.id, cardIds: ["m"], inheritNames: [] });
  assert.deepEqual([a.system.hp.value, a.system.mp.value, a.system.ailment], [9, 4, "mute"]);
});
await check("p.110 a second Luck Smiles can be inherited when both parents carry one", () => {
  const luckA = item("Luck Smiles"), luckB = item("Luck Smiles"), strike = item("Strike"), strike2 = item("Strike");
  assert.equal(transform.inheritanceOptions([luckA, luckB], {}, [item("Luck Smiles")], { count: 2 }).length, 2);
  assert.equal(transform.validateInheritance(["Luck Smiles", "Luck Smiles"], [luckA, luckB], {}, [], { count: 2 }).length, 2);
  assert.throws(() => transform.validateInheritance(["Luck Smiles", "Luck Smiles"], [luckA], {}, [], { count: 2 }), /InvalidInheritance/);
  assert.equal(transform.inheritanceOptions([strike, strike2], {}, [], { count: 2 }).length, 1, "an ordinary skill is still one copy");
});
// specialFusionPhase default "full": a starred three-demon recipe still needs Full
// Kagutsuchi. p.84 picks the third demon "like in sacrificial fusion", and p.80 allows
// that only at Full.
for (const [label, cards] of [
  ["Michael from three Seraphs", [card("u", demon("Uriel", "seraph", 1)), card("r", demon("Raphael", "seraph", 1)), card("g", demon("Gabriel", "seraph", 1))]],
  ["Shiva pair plus a sacrifice", [card("r", demon("Rangda", "femme", 1)), card("b", demon("Barong", "avatar", 1)), card("p", demon("Pixie", "fairy", 1))]]
]) {
  for (const p of [0, 1, 4, 7]) await check(`pp.80,84 ${label} refuses at phase ${p} without spending cards`, async () => {
    phase = p; party.cards = structuredClone(cards); const before = writes;
    await assert.rejects(transform.fusePartyDemons({ cardIds: cards.map(c => c.id), inheritNames: [] }), /FullRequired/);
    assert.equal(writes, before); assert.equal(party.cards.length, 3);
  });
}
// specialFusionPhase "any": the starred triples fuse at any phase; an ordinary
// sacrifice still needs Full.
await check("specialFusionPhase any: Michael from three Seraphs at phase 0", async () => {
  const get = game.settings.get;
  game.settings.get = (s, k) => k === "ruling-specialFusionPhase" ? "any" : get(s, k);
  try {
    phase = 0;
    party.cards = structuredClone([card("u", demon("Uriel", "seraph", 1)), card("r", demon("Raphael", "seraph", 1)), card("g", demon("Gabriel", "seraph", 1))]);
    const err = await transform.fusePartyDemons({ cardIds: party.cards.map(c => c.id), inheritNames: [] }).then(() => null, e => e);
    assert.ok(!/FullRequired/.test(String(err?.message ?? "")), `refused: ${err?.message}`);
    party.cards = structuredClone([card("r", demon("Rangda", "femme", 1)), card("b", demon("Barong", "avatar", 1)), card("p", demon("Pixie", "fairy", 1))]);
    const plain = await transform.fusePartyDemons({ cardIds: party.cards.map(c => c.id), inheritNames: [] }).then(() => null, e => e);
    assert.match(String(plain?.message ?? ""), /FullRequired/, "a sacrifice on a two-demon recipe still needs Full");
  } finally { game.settings.get = get; }
});
// M14: a demon PC's fusion result may not exceed the party level (pp.85, 87). Swept
// across the boundary: Alpha (2) + Beta (3) gives Aeros at level 11.
for (const partyLevel of [2, 9, 10, 11, 12, 30]) {
  await check(`pp.85,87 demon PC fusion into level 11 at party level ${partyLevel}`, async () => {
    phase = 0;
    const pc = fakePC(demon("Alpha", "fairy", 2)); raiseParty(pc, partyLevel);
    party.cards = [card("b", demon("Beta", "fairy", 3))]; const before = writes;
    const run = transform.fusePartyDemons({ pcId: pc.id, cardIds: ["b"], inheritNames: [] });
    if (partyLevel < 11) {
      await assert.rejects(run, /PartyLevel/);
      assert.equal(writes, before); assert.equal(pc.system.species, "Alpha"); assert.equal(party.cards.length, 1);
    } else {
      await run; assert.equal(pc.system.species, "Aeros"); assert.equal(pc.system.level, 11);
    }
  });
}
await check("pp.85,87 a card-only fusion above the party level still makes a card", async () => {
  phase = 0; const pc = fakePC(demon("Low", "fairy", 2));
  party.cards = [card("a", demon("Alpha", "fairy", 2)), card("b", demon("Beta", "fairy", 3))];
  const result = await transform.fusePartyDemons({ cardIds: ["a", "b"], inheritNames: [] });
  assert.equal(result.name, "Aeros"); assert.equal(pc.system.species, "Low");
});
await check("pp.85,87 sacrifice growth counts toward the PC's party-level cap", async () => {
  phase = 8; const pc = fakePC(demon("Alpha", "fairy", 2)); raiseParty(pc, 11);
  party.cards = [card("b", demon("Beta", "fairy", 3)), card("s", demon("Sacrifice", "brute", 12))];
  await assert.rejects(transform.fusePartyDemons({ pcId: pc.id, cardIds: ["b", "s"], inheritNames: [] }), /PartyLevel/);
  assert.equal(party.cards.length, 2);
});
// M17: Manikin restrictions (p.47).
const manikin = (level = 40, owned = [item("Item Pro"), item("Dark Null")], subclass = "manikin") => {
  const pc = fakePC({ ...demon("Manikin PC", "", level, owned), type: "human" });
  pc.system.subclass = subclass; pc.system.exp = 5; return pc;
};
for (const partyLevel of [40, 59, 60, 61, 80]) {
  await check(`p.47 a Manikin evolves to Sakahagi only from party level 60 (party ${partyLevel})`, async () => {
    const pc = manikin(); raiseParty(pc, partyLevel);
    assert.equal(transform.sakahagiAvailable(pc), partyLevel >= 60);
    const run = transform.evolveManikin({ actor: pc, evilTendency: true, inheritNames: ["Item Pro"] });
    if (partyLevel < 60) { await assert.rejects(run, /CannotEvolve/); assert.equal(pc.type, "human"); return; }
    await run;
    assert.equal(pc.type, "demon"); assert.equal(pc.system.species, "Sakahagi"); assert.equal(pc.system.level, 69);
    assert.equal(pc.system.isBoss, undefined, "a PC Sakahagi is not a boss");
    assert.deepEqual([pc.system.hpMaxOverride, pc.system.mpMaxOverride], [0, 0], "the doubled boss pools do not carry over");
    assert.equal(pc.system.exp, Math.floor(69 ** 3 * 1.3), "a human moves to the demon EXP curve");
    assert.deepEqual(pc.items.map(i => i.name), ["Boss Native", "Item Pro"]);
  });
}
await check("p.47 Sakahagi needs the GM to confirm a strong evil tendency", async () => {
  const pc = manikin(); raiseParty(pc, 60);
  await assert.rejects(transform.evolveManikin({ actor: pc, inheritNames: [] }), /SakahagiTendency/);
  assert.equal(pc.type, "human");
});
await check("p.47 only a Manikin evolves to Sakahagi", async () => {
  const pc = manikin(40, [], "potential"); raiseParty(pc, 70);
  assert.equal(transform.sakahagiAvailable(pc), false);
  await assert.rejects(transform.evolveManikin({ actor: pc, evilTendency: true, inheritNames: [] }), /CannotEvolve/);
});
await check("p.47 a Manikin loses Null Dark when it stops being a Manikin", async () => {
  const pc = manikin(); raiseParty(pc, 60);
  await assert.rejects(transform.evolveManikin({ actor: pc, evilTendency: true, inheritNames: ["Dark Null"] }), /InvalidInheritance/);
  const other = manikin(20, [item("Null Dark"), item("Item Pro")]);
  party.cards = [card("form", demon("Form", "fairy", 10))];
  await assert.rejects(transform.manifestDemon({ actor: other, cardId: "form", inheritNames: ["Null Dark"] }), /InvalidInheritance/);
  assert.equal(other.type, "human"); assert.equal(party.cards.length, 1);
});
await check("p.47 a non-Manikin human still inherits Null Dark on manifestation", async () => {
  const pc = manikin(20, [item("Null Dark")], "potential");
  party.cards = [card("form", demon("Form", "fairy", 10))];
  await transform.manifestDemon({ actor: pc, cardId: "form", inheritNames: ["Null Dark"] });
  assert.deepEqual(pc.items.map(i => i.name), ["Null Dark"]);
});
await check("p.48 the Manikin schedule's Dark Null grants the p.109 Null Dark passive", async () => {
  const { resolvePassiveEffect } = await import("../module/helpers/passives.mjs");
  assert.equal(resolvePassiveEffect({ name: "Dark Null", system: {} }, SMT.passiveEffects)?.id, "nullDark");
});
await check("p.47 a Manikin cannot be a fusion ingredient", async () => {
  const pc = manikin(); raiseParty(pc, 99);
  party.cards = [card("b", demon("Beta", "fairy", 3))];
  await assert.rejects(transform.fusePartyDemons({ pcId: pc.id, cardIds: ["b"], inheritNames: [] }), /InvalidPC/);
});
// p.80 names six inheritance traits (Mouth, Eye, Lunge, Bite, Claw, Weapon). The stat
// blocks also print "Maiden" (Kikuri-Hime's Maiden's Plea) and "Wings" (Wing Buffet);
// no demon carries those, and p.85 gives their own test instead.
await check("p.85 Maiden's Plea passes to a female result with no Maiden trait", () => {
  const plea = item("Maiden's Plea", "Maiden");
  const result = { behavior: { gender: "Female" }, inheritTraits: "Eye" };
  assert.equal(transform.inheritanceOptions([plea], result, [], { count: 1 }).length, 1);
  assert.equal(transform.inheritanceOptions([plea], { behavior: { gender: "Male" }, inheritTraits: "Eye" }, [], { count: 1 }).length, 0);
});
await check("p.85 Wing Buffet passes to a winged result with no Wings trait", () => {
  const buffet = item("Wing Buffet", "Wings");
  assert.equal(transform.inheritanceOptions([buffet], { inheritTraits: "Mouth" }, [], { count: 1, hasWings: true }).length, 1);
  assert.equal(transform.inheritanceOptions([buffet], { inheritTraits: "Mouth" }, [], { count: 1 }).length, 0);
});
// p.85 "Recalculate Values": formChangeResources keep (default) | refill and
// formChangeUses keep (default) | fresh.
await check("formChangeCarry keeps resources, ailments and spent uses by default", async () => {
  const { formChangeCarry } = await import("../module/helpers/transformations.mjs");
  const prior = { hp: { value: 12, max: 80 }, mp: { value: 3, max: 40 }, ailment: "poison", deathAilment: false, curseAilment: true, useLedger: { "scenario:luck smiles": 1 } };
  const def = formChangeCarry(prior, { resources: "keep", uses: "keep" });
  assert.equal(def.holdResources, true);
  assert.deepEqual(def.keep, { useLedger: { "scenario:luck smiles": 1 }, ailment: "poison", deathAilment: false, curseAilment: true });
  assert.deepEqual([def.hp, def.mp], [12, 3]);
  const old = formChangeCarry(prior, { resources: "refill", uses: "fresh" });
  assert.equal(old.holdResources, false);
  assert.deepEqual(old.keep, { useLedger: {}, endureUsed: false });
  assert.equal(SMT.rulings.formChangeResources.default, "keep");
  assert.equal(SMT.rulings.formChangeUses.default, "keep");
  const src = (await import("node:fs")).readFileSync(new URL("../module/helpers/transformations.mjs", import.meta.url), "utf8");
  assert.match(src, /const carry = formChangeCarry\(prior\.system\);/);
  assert.match(src, /if \(carry\.holdResources\)/);
});
// A form change is not a new turn or a new combat: the action budget and round markers
// stay, Endure stays spent with the other limited uses, and a kept Freeze/Shock keeps
// its failed save (p.68).
await check("formChangeCarry keeps the turn's budget, a spent Endure and a failed save", async () => {
  const { formChangeCarry } = await import("../module/helpers/transformations.mjs");
  const prior = { hp: { value: 9 }, mp: { value: 2 }, ailment: "shock", ailmentSaveFailed: true, deathAilment: false, curseAilment: false,
    endureUsed: true, useLedger: { "combat:x": 1 }, actionLedger: { key: "c:1:0", spent: 1, granted: 0, supportRound: "c:1" }, catchFailedRound: "c:1" };
  const kept = formChangeCarry(prior, { resources: "keep", uses: "keep" }).keep;
  assert.equal(kept.endureUsed, true);
  assert.equal(kept.ailmentSaveFailed, true);
  assert.deepEqual(kept.actionLedger, prior.actionLedger);
  assert.equal(kept.catchFailedRound, "c:1");
  const fresh = formChangeCarry(prior, { resources: "refill", uses: "fresh" }).keep;
  assert.equal(fresh.endureUsed, false);
  assert.equal(fresh.ailmentSaveFailed, undefined);
  assert.deepEqual(fresh.actionLedger, prior.actionLedger, "the turn's budget survives either choice");
  assert.equal(fresh.catchFailedRound, "c:1");
});

// cappedGrowth "choose" offers only the stats below 40.
await check("transformation growth offers only open stats when a roll lands on a capped one", async () => {
  const { increaseDemonStats } = await import("../module/helpers/transformations.mjs");
  const get = game.settings.get;
  game.settings.get = (s, k) => k === "ruling-cappedGrowth" ? "choose" : get(s, k);
  try {
    const system = { level: 1, favoredStat: "", strength: 40, magic: 1, vitality: 1, agility: 1, luck: 1 };
    let offered = null;
    const grown = await increaseDemonStats(system, 2, { rollD10: async () => 1, chooseStat: async list => { offered = list; return "magic"; } });
    assert.deepEqual(offered, ["magic", "vitality", "agility", "luck"]);
    assert.equal(grown.magic, 2);
    await assert.rejects(increaseDemonStats(system, 2, { rollD10: async () => 1, chooseStat: async () => "strength" }));
  } finally { game.settings.get = get; }
});
// "Fresh" means fresh: the new form does not inherit a spent Endure or a use ledger the
// incoming card or payload still carries.
await check("formChangeCarry fresh overrides spent trackers in the incoming form", async () => {
  const { formChangeCarry } = await import("../module/helpers/transformations.mjs");
  const keep = formChangeCarry({ endureUsed: true, useLedger: { "combat:x": 1 } }, { resources: "keep", uses: "fresh" }).keep;
  assert.deepEqual([keep.endureUsed, keep.useLedger], [false, {}]);
  const merged = { ...{ endureUsed: true, useLedger: { old: 1 } }, ...keep };
  assert.deepEqual([merged.endureUsed, merged.useLedger], [false, {}]);
});

// A demon with every stat at 40 still advances: a free-choice face has nothing to raise.
await check("growth with every stat capped advances the level on any face", async () => {
  const { increaseDemonStats } = await import("../module/helpers/transformations.mjs");
  const get = game.settings.get;
  for (const mode of ["lose", "choose"]) {
    game.settings.get = (s, k) => k === "ruling-cappedGrowth" ? mode : get(s, k);
    try {
      for (const face of [1, 6, 9, 10]) {
        const system = { level: 1, favoredStat: "magic", strength: 40, magic: 40, vitality: 40, agility: 40, luck: 40 };
        const grown = await increaseDemonStats(system, 2, { rollD10: async () => face, chooseStat: async () => "magic" });
        assert.equal(grown.level, 2, `${mode} face ${face}`);
      }
    } finally { game.settings.get = get; }
  }
});
// specialFusionPhase "any" covers every starred triple, including the two found only by
// their ordinary result plus the sacrifice's clan (Gurulu, Samael; p.84).
{
  const compendium = await import("../module/helpers/compendium.mjs");
  const realPacks = game.packs, get = game.settings.get;
  const rows = SMT.demons.map(d => stats(d.name, d.clan, d.level));
  const named = name => { const row = SMT.demons.find(d => d.name === name); return demon(row.name, row.clan, row.level); };
  game.packs = demonPack(rows);
  await compendium.loadDemonStats({ refresh: true });
  try {
    for (const [pair, sacrifice, result] of [[["Skadi", "Sudama"], "Mot", "Gurulu"], [["Scáthach", "Chimera"], "Mada", "Samael"]]) {
      const demons = [...pair, sacrifice].map(named);
      for (const choice of ["full", "any"]) for (const full of [false, true]) {
        await check(`p.84 ${result} under specialFusionPhase ${choice}, ${full ? "Full" : "not Full"}`, () => {
          game.settings.get = (s, k) => k === "ruling-specialFusionPhase" ? choice : get(s, k);
          try {
            if (choice === "full" && !full) assert.throws(() => transform.fusionRecipe(demons, { full }), /FullRequired/);
            else assert.equal(transform.fusionRecipe(demons, { full }).name, result);
          } finally { game.settings.get = get; }
        });
      }
    }
  } finally {
    game.packs = realPacks;
    await compendium.loadDemonStats({ refresh: true });
  }
}
// A refused write during a manifestation keeps the card and the old form (p.85).
for (const refuse of ["delete", "update", "create"]) {
  await check(`refused ${refuse} in a manifestation keeps the card and the old form`, async () => {
    const actor = fakePC(demon("PC", "fairy", 12, [item("Original")]));
    const del = actor.deleteEmbeddedDocuments, upd = actor.update, make = actor.createEmbeddedDocuments;
    let once = true;
    if (refuse === "delete") actor.deleteEmbeddedDocuments = async function (t, ids) { if (once) { once = false; return []; } return del.call(this, t, ids); };
    if (refuse === "update") actor.update = async function (changes, o) { if (changes.type && once) { once = false; return undefined; } return upd.call(this, changes, o); };
    if (refuse === "create") actor.createEmbeddedDocuments = async function (t, rows, o) { if (once && !o?.keepId) { once = false; return []; } return make.call(this, t, rows, o); };
    // Same type and level as the PC, so only the readback of the form tells them apart.
    party.cards = [card("refused", demon("New", "fairy", 12, [item("Replacement")]))];
    await assert.rejects(transform.manifestDemon({ actor, cardId: "refused", inheritNames: [] }), /SMT.Write.Refused/);
    assert.equal(party.cards.length, 1, "card kept");
    assert.equal(actor.system.species, "PC"); assert.equal(actor.system.level, 12);
    assert.deepEqual(actor.items.map(i => i.name), ["Original"]);
  });
}
// Foundry refuses a write a hook vetoes by resolving without it.
await check("a refused sacrifice-growth Fate debit is not counted as paid", async () => {
  const actor=fakePC(demon("Alpha","fairy",2)); raiseParty(actor, 12); actor.system.fatePoints={value:2};
  const update=actor.update.bind(actor);
  actor.update=async changes=>{ const keys=Object.keys(changes); if(keys.length===1&&keys[0]==="system.fatePoints.value") return; return update(changes); };
  party.cards=[card("b",demon("Beta","fairy",3)),card("s",demon("Sacrifice","brute",12))];phase=8;
  growthFaces=[1,3,3,3];growthChoices=["reroll","accept","accept","accept"];
  foundry.applications.api.DialogV2.wait=async()=>growthChoices.shift()??"accept";
  globalThis.ui={notifications:{warn(){},error(){}}};
  await transform.fusePartyDemons({pcId:actor.id,cardIds:["b","s"],inheritNames:[]});
  assert.equal(actor.system.species,"Aeros");assert.equal(actor.system.fatePoints.value,2);
});
await check("a refused form rollback is reported as incomplete", async () => {
  const a=fakePC(demon('PC','fairy',12));party.cards=[card('b',demon('Form','fairy',10))];
  const set=game.settings.set,update=a.update,log=console.error;let typeWrites=0,errors=0;
  globalThis.ui={notifications:{warn(){},error:()=>errors++}};console.error=()=>{};
  game.settings.set=async(s,k,v)=>{if(k==='partyState')throw Error('party write failed');return set(s,k,v);};
  a.update=async function(data){if(data.type&&++typeWrites>1)return;return update.call(this,data);};
  try{await assert.rejects(transform.manifestDemon({actor:a,cardId:'b',inheritNames:[]}),/party write failed/);assert.equal(errors,1);}
  finally{game.settings.set=set;console.error=log;}
});
await check("a refused EXP write during an evolution fails it and puts the old form back", async () => {
  const actor = fakePC(demon("PC", "fairy", 12, [item("Keep")]));
  actor.system.evolvePath = {demonName: "Evolved", level: 6, partyLevel: 8};
  const update = actor.update;
  actor.update = async function (changes) { const keys = Object.keys(changes); if (keys.length === 1 && keys[0] === "system.exp") return; return update.call(this, changes); };
  globalThis.ui={notifications:{warn(){},error(){}}};
  await assert.rejects(transform.evolveDemon({actor, inheritNames: ["Keep"]}), /SMT.Write.Refused/);
  assert.equal(actor.system.species, "PC"); assert.equal(actor.system.exp, 999);
});
console.log(`fusion-play: ${passed} passed, ${failed} failed`);
if (failed) process.exitCode = 1;

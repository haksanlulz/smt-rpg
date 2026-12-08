import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { SMT } from "../module/config.mjs";
globalThis.CONFIG = { SMT };
let ended = 0, actions = 0, rolls = 0, state = { memberIds: ["pc"] }, phase = 15;
const actors = [];
for (const [id, owner, disposition] of [["pc",true,1], ["ally",false,1], ["foe",false,-1]]) {
  const token = { disposition, hidden: false, async update(data) { Object.assign(this,data); } };
  actors.push({ id, uuid: "Actor." + id, name: id, hasPlayerOwner: owner, items: [], effects: [],
    system: { hp: { value: 10 }, luckTN: 30, dodgeTN: 40 }, prototypeToken: { disposition }, token,
    getActiveTokens: () => [{ document: token }], async setFlag() {}, canAct: () => true,
    async spendAction() { actions++; return true; }, async rollPercentile(tn) { rolls++; return { isSuccess: true, result: 20, tn }; } });
}
actors.get = id => actors.find(a => a.id === id); actors.contents = actors;
let combatants = actors.map(a => ({ id: a.id, actor: a, token: a.token }));
const combat = { id: "fight", started: true, combatants,
  getFlag: () => [], async setFlag() {},
  async deleteEmbeddedDocuments(_kind, ids) { this.combatants = this.combatants.filter(c => !ids.includes(c.id)); },
  async delete() { ended++; this.started = false; } };
globalThis.game = { user: { isGM: true }, actors, combat, i18n: { localize: k => k, format: k => k },
  settings: { get: (_s,k) => k === "partyState" ? state : k === "kagutsuchiPhase" ? phase : true,
    set: async (_s,k,v) => { if (k === "partyState") state = v; if (k === "kagutsuchiPhase") phase = v; } } };
globalThis.foundry = { applications: { api: { DialogV2: { confirm: async () => false } } } };
globalThis.ChatMessage = { create: async () => ({}), getSpeaker: () => ({}) };
globalThis.ui = { notifications: { warn: () => {} } };
const { allegiance, activePartyActors } = await import("../module/helpers/party.mjs");
const { attemptFlee, escapeParty } = await import("../module/helpers/flee.mjs");
const { advanceKagutsuchi } = await import("../module/helpers/kagutsuchi.mjs");
const { noticeCheck } = await import("../module/helpers/encounter.mjs");
let passed = 0; const eq = (a,b) => { assert.deepEqual(a,b); passed++; };
eq(allegiance(actors[1]), "pcs");
eq(activePartyActors().map(a => a.id), ["pc"]);
eq((await attemptFlee(actors[0])).escaped, true);
eq(actions, 1); eq(rolls, 0); eq(ended, 0);
eq(combat.combatants.map(c => c.id), ["ally","foe"]);
eq(actors[0].token.hidden, true);
await escapeParty(actors[1]);
eq(ended, 1);
eq(actors[1].token.hidden, true);
await advanceKagutsuchi();
eq(phase, 0); eq(state.cycle, 1); eq(rolls, 1);
actors[0].items = [{ name: "Mind's Eye", system: {} }, { name: "Good Instincts", system: {} }];
eq((await noticeCheck(actors[0], { ambush: true })).tn, 60);
eq((await noticeCheck(actors[0])).tn, 40);
// p.59 fixed power also applies to p.71 encounter initiative. The separate
// ambush bonus still rolls; the back-attacked side remains Agility-only.
const rolledFormulas = [], initiatives = [], tieBatches = [];
globalThis.Roll = class {
  constructor(formula, data = {}) { this.formula = formula.replace(/@agilityTotal/g, String(data.agilityTotal ?? 5)); this.dice = /d10/.test(this.formula) ? [{}] : []; }
  async evaluate() { rolledFormulas.push(this.formula); this.total = this.formula.replace(/1d10x10|1d10/g, "2").split("+").reduce((sum, term) => sum + Number(term.trim()), 0); return this; }
};
const originalSetting = game.settings.get;
game.settings.get = (scope, key) => key === "fixedPowerMode" ? "all" : originalSetting(scope, key);
for (const actor of actors) {
  actor.getRollData = () => ({ agilityTotal: 5 });
  actor.update = async data => Object.assign(actor.system, Object.fromEntries(Object.entries(data).map(([k,v])=>[k.replace("system.",""),v])));
}
combat.combatants = [combatants[0], combatants[2]];
combat.updateEmbeddedDocuments = async (_kind, updates) => initiatives.push(...updates);
combat.resolveInitiativeTies = async ids => tieBatches.push({ ids, afterInitiatives: initiatives.length });
const { applyEncounterEffect } = await import("../module/helpers/encounter.mjs");
await applyEncounterEffect(combat, { side: "pcs", severity: "backAttack" });
eq(initiatives.map(update => update.initiative), [12, 5]);
eq(rolledFormulas, ["5 + 5 + 1d10", "5"]);
eq(tieBatches, [{ ids: ["pc", "foe"], afterInitiatives: 2 }]);
// AppV2 may preserve the injected controls row across partial renders. Exercise
// the shipped listener callbacks after the tracker switches to another combat.
const entry = readFileSync(new URL("../smt-rpg.mjs", import.meta.url), "utf8");
const tracker = entry.slice(entry.indexOf('Hooks.on("renderCombatTracker"'));
const AsyncFunction = Object.getPrototypeOf(async function () {}).constructor;
for (const [variable, fnName] of [["encounter", "runEncounterCheck"], ["button", "grantCombatRewards"]]) {
  const source = tracker.match(new RegExp(variable + '\\.addEventListener\\("click", async \\(event\\) => \\{([\\s\\S]*?)\\n  \\}\\);'))?.[1];
  assert.ok(source, "shipped tracker callback must be reachable");
  const body = source.replace(/const \{[^}]+\} = await import\([^\n]+\);/, "");
  const callback = new AsyncFunction("event", "app", "game", "combat", fnName, body);
  const stale = { id: "deleted" }, selected = { id: "current" }, app = { viewed: selected }, calls = [];
  const event = { preventDefault() {}, shiftKey: true, altKey: false };
  const selectedGame = { combat: stale };
  await callback(event, app, selectedGame, stale, async actual => calls.push(actual.id));
  eq(calls, ["current"]);
  app.viewed = null; selectedGame.combat = null;
  await callback(event, app, selectedGame, stale, async actual => calls.push(actual.id));
  eq(calls, ["current"]);
}
// A fresh world can run the p.291 builder with hand-authored opponents.
// Distinct world documents may have the same name, so creating by name would
// lose the GM's selected form. Only skills, not a carried recovery item,
// determine whether a candidate is a healing demon.
const {showEncounterBuilder} = await import("../module/helpers/exploration-ui.mjs");
const {loadDemonStats} = await import("../module/helpers/compendium.mjs");
const pc = {id:"pc", type:"demon", name:"Party member", system:{level:2}, effects:[
  {getFlag:()=>({kind:"estoma", level:2})}
]};
const manual = (id, level, items = []) => ({
  id, name:"Same name", type:"npc", system:{level, affinities:{}, drops:{exp:8}}, items,
  async clone(data, {save}) { assert.deepEqual(data,{}); assert.equal(save,true); return {source:this.id, exp:this.system.drops.exp}; }
});
const guard = manual("fighter",2,[{type:"consumable", name:"Medicine", system:{element:"recovery"}}]);
const healer = manual("healer",2,[{type:"skill", name:"Handmade heal", system:{skillType:"recovery", element:"none"}}]);
healer.system.affinities={fire:"weak"};
const boss = manual("boss",9); boss.system.isBoss=true;
const secondPC = {...pc,id:"pc2",type:"human",effects:[]};
game.actors = [pc,secondPC,manual("weak",1),guard,healer,boss];
game.actors.get=id=>game.actors.find(actor=>actor.id===id);
state.memberIds=["pc","pc2"];
game.packs=new Map();
globalThis.fetch=async()=>({ok:false,status:404});
foundry.utils={escapeHTML:String};
await loadDemonStats({refresh:true});
let group="weak", indices=[1];
foundry.applications.api.DialogV2.prompt=async ({content})=>{
  eq(content.match(/Same name/g)?.length,2);
  return {group,indices};
};
eq(await showEncounterBuilder(),[{source:"healer",exp:8},{source:"healer",exp:8}]);
group="mixed"; indices=[0,1];
eq(await showEncounterBuilder(),[{source:"fighter",exp:8},{source:"fighter",exp:8}]);
game.actors = [pc,secondPC,boss];
let notice;
ui.notifications.info=message=>{ notice=message; };
eq(await showEncounterBuilder(),[]);
eq(notice,"SMT.Encounter.NoCandidates");
globalThis.fetch=async()=>({ok:true,json:async()=>({demons:[{name:"Imported",level:4,boss:false,skills:[]}]})});
await loadDemonStats({refresh:true});
let offered;
foundry.applications.api.DialogV2.prompt=async ({content})=>{offered=content;return null;};
eq(await showEncounterBuilder(),null);
assert.match(offered,/Imported \(4\)/); passed++;
console.log(passed + " passed, 0 failed");

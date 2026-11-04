import assert from "node:assert/strict";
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
console.log(passed + " passed, 0 failed");

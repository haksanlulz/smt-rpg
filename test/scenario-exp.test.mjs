// pp.48, 54, 88: at the Cooldown each PC who was with the story to the end gains
// Scenario EXP = Party Level x 10. Driven through the party dialog's Cooldown action.
import assert from "node:assert/strict";
import { SMT } from "../module/config.mjs";
globalThis.CONFIG = { SMT };
let party = { memberIds: [], session: 3 }, messages = [], prompts = [], answer = null;
const actors = new Map();
globalThis.game = { user: { isGM: true }, actors,
  settings: { get: (_s, key) => key === "partyState" ? structuredClone(party) : "shared", set: async (_s, _k, v) => { party = v; } },
  i18n: { localize: key => key, format: (key, data) => `${key} ${JSON.stringify(data)}` } };
globalThis.ui = { notifications: { warn: () => {}, info: () => {} } };
globalThis.ChatMessage = { getSpeaker: () => ({}), create: async data => { messages.push(data); } };
globalThis.foundry = { utils: { escapeHTML: String, randomID: () => "x" },
  applications: { api: { DialogV2: { prompt: async options => { prompts.push(options); return answer?.(options) ?? null; } } } } };
const rewards = await import("../module/helpers/rewards.mjs");
const { openCooldownDialog } = await import("../module/helpers/party-ui.mjs");
let passed = 0, failed = 0;
async function check(name, fn) { try { await fn(); passed++; } catch (error) { failed++; console.error(name, error.message); } }

const pc = (id, type, level, exp = 0) => {
  const actor = { id, name: id, type, flags: {}, system: { level, exp },
    getFlag(scope, key) { return this.flags[scope]?.[key]; },
    async update(changes) {
      for (const [path, value] of Object.entries(changes)) {
        const parts = path.split("."), last = parts.pop(); let row = this;
        for (const part of parts) row = row[part] ??= {};
        row[last] = value;
      }
    } };
  actors.set(id, actor); return actor;
};

await check("pp.48,54,88 Scenario EXP is Party Level x 10 at every level", () => {
  for (let level = 0; level <= 99; level++) assert.equal(rewards.scenarioExp(level), level * 10);
  for (const bad of [-5, NaN, undefined, "x"]) assert.equal(rewards.scenarioExp(bad), 0);
});

const fiend = pc("Fiend", "fiend", 12, 5), human = pc("Human", "human", 9, 0), demonPC = pc("Demon", "demon", 5, 40);
pc("Outsider", "human", 40);
party.memberIds = ["Fiend", "Human", "Demon"];
await check("p.54 the Cooldown pays each ticked PC the highest member's level x 10", async () => {
  answer = () => ["Fiend", "Demon"];
  const exp = await openCooldownDialog();
  assert.equal(exp, 120);
  assert.deepEqual([fiend.system.exp, human.system.exp, demonPC.system.exp], [125, 0, 160]);
  assert.match(prompts.at(-1).content, /"exp":120,"level":12/);
  assert.equal(messages.length, 1);
  assert.match(messages[0].content, /Fiend, Demon/);
});
await check("p.88 the dialog leaves this session's paid PCs unticked but never refuses them", async () => {
  answer = options => { assert.doesNotMatch(options.content, /value="Fiend" checked/); assert.match(options.content, /value="Human" checked/); return ["Human"]; };
  assert.equal(await openCooldownDialog(), 120);
  assert.equal(human.system.exp, 120); assert.equal(fiend.system.exp, 125);
  answer = () => ["Fiend"];
  await openCooldownDialog();
  assert.equal(fiend.system.exp, 245, "the GM may pay again; it is their ruling");
});
await check("a new session ticks every member again", async () => {
  party.session = 4;
  answer = options => { for (const id of party.memberIds) assert.match(options.content, new RegExp(`value="${id}" checked`)); return null; };
  assert.equal(await openCooldownDialog(), 0);
});
await check("a closed dialog pays nothing", async () => {
  const before = messages.length; answer = () => null;
  await openCooldownDialog();
  assert.equal(messages.length, before); assert.equal(demonPC.system.exp, 160);
});
await check("the party dialog offers the Cooldown to the GM", async () => {
  const { readFileSync } = await import("node:fs");
  const source = readFileSync(new URL("../module/helpers/party-ui.mjs", import.meta.url), "utf8");
  assert.match(source, /"reason", "cooldown", "close"\]/);
  const lang = JSON.parse(readFileSync(new URL("../lang/en.json", import.meta.url), "utf8"));
  for (const key of ["SMT.Party.Action.cooldown", "SMT.Cooldown.Title", "SMT.Cooldown.Hint", "SMT.Cooldown.Awarded"]) assert.ok(lang[key], key);
});
console.log(`scenario-exp: ${passed} passed, ${failed} failed`);
if (failed) process.exitCode = 1;

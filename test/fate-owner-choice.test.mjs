// A player's Fate prompt goes to that player when the GM's client runs the roll.
// Seen live: a player committed their attack, the relay ran it on the GM's client, and
// the power roll's Fate prompt opened for the GM, who then decided the player's Fate.
// `node test/fate-owner-choice.test.mjs` (exit 0 pass, 1 fail).
import { readFileSync } from "node:fs";
import { SMT } from "../module/config.mjs";
globalThis.CONFIG = { SMT };
Math.clamp ??= (x, a, b) => Math.max(a, Math.min(b, x));

const strings = JSON.parse(readFileSync(new URL("../lang/en.json", import.meta.url), "utf8"));
const fill = (key, data = {}) => (strings[key] ?? key).replace(/\{(\w+)\}/g, (_m, k) => String(data[k] ?? `{${k}}`));
let dialogs = 0, dialogAnswer = "accept";
const gm = { id: "gm", isGM: true, active: true };
const player = { id: "p1", isGM: false, active: true, character: null, queries: [], answer: "reroll",
  async query(name, data, options) { this.queries.push({ name, data, options }); if (this.answer instanceof Error) throw this.answer; return this.answer; } };
globalThis.game = { combat: null, user: gm, users: [gm, player], settings: { get: () => ({ memberIds: [] }) },
  i18n: { localize: k => strings[k] ?? k, format: fill } };
globalThis.foundry = { utils: { escapeHTML: s => String(s) },
  applications: { api: { DialogV2: { wait: async () => { dialogs++; return dialogAnswer; } } } } };
globalThis.Roll = class { constructor(f) { this.formula = f; } async evaluate() { this.total = 7; return this; } };

const fate = await import("../module/helpers/fate.mjs");
let passed = 0, failed = 0;
const ok = (c, label) => { if (c) passed++; else { failed++; console.log("  FAIL " + label); } };

const makePc = () => ({ id: "a", name: "Walk Human", type: "human", hasPlayerOwner: true, items: [], effects: [],
  testUserPermission: (u, level) => level === "OWNER" && u.id === "p1",
  update: async function (d) { if ("system.fatePoints.value" in d) this.system.fatePoints.value = d["system.fatePoints.value"]; },
  system: { fatePoints: { value: 1 }, curseAilment: false, deathAilment: false, hp: { value: 10 } } });
const npc = { ...makePc(), id: "n", hasPlayerOwner: false, type: "npc", testUserPermission: () => false, system: { ...makePc().system, isBoss: true } };

// The owner is asked, and their reroll is what happens.
{
  dialogs = 0; player.queries = []; player.answer = "reroll";
  const pc = makePc();
  const { roll } = await fate.settleFateRoll(pc, { total: 2 }, { label: "Power", formula: "1d10" });
  ok(player.queries.length >= 1 && player.queries[0].name === "smt-rpg.fateChoice", "the owning player is queried");
  ok(roll.total === 7 && pc.system.fatePoints.value === 0, "the player's reroll is spent and used");
  ok(dialogs === 0, "no dialog opens on the GM's client");
  ok(JSON.stringify(player.queries[0].data.actions) === JSON.stringify(["accept", "reroll"]), "a roll with no TN offers only accept and reroll");
}
// A choice the prompt did not offer is not taken; the GM's dialog decides instead.
{
  dialogs = 0; player.queries = []; player.answer = "lower"; dialogAnswer = "accept";
  const pc = makePc();
  await fate.settleFateRoll(pc, { total: 2 }, { label: "Power", formula: "1d10" });
  ok(pc.system.fatePoints.value === 1 && dialogs === 1, "an unoffered answer falls back to the local dialog");
}
// An unreachable player falls back to the dialog here.
{
  dialogs = 0; player.queries = []; player.answer = new Error("timed out"); dialogAnswer = "accept";
  const pc = makePc();
  await fate.settleFateRoll(pc, { total: 2 }, { label: "Power", formula: "1d10" });
  ok(dialogs === 1 && pc.system.fatePoints.value === 1, "a failed query opens the local dialog");
}
// A boss with no player owner is decided by the GM, with no query.
{
  dialogs = 0; player.queries = []; dialogAnswer = "accept";
  await fate.settleFateRoll(npc, { total: 2 }, { label: "Power", formula: "1d10" });
  ok(player.queries.length === 0 && dialogs === 1, "an NPC's Fate stays with the GM");
}
// The player's own client never queries itself.
{
  dialogs = 0; player.queries = []; game.user = player; dialogAnswer = "accept";
  await fate.settleFateRoll(makePc(), { total: 2 }, { label: "Power", formula: "1d10" });
  ok(player.queries.length === 0 && dialogs === 1, "a player's own roll opens their dialog directly");
  game.user = gm;
}
// The handler returns only known choices.
{
  dialogAnswer = "reroll";
  ok(await fate.answerFateChoice({ title: "x", content: "<p>x</p>", actions: ["accept", "reroll"] }) === "reroll", "handler returns the player's choice");
  ok(await fate.answerFateChoice({ title: "x", content: 5, actions: ["accept"] }) === "accept", "malformed data answers accept");
  ok(/CONFIG\.queries\["smt-rpg\.fateChoice"\]/.test(readFileSync(new URL("../smt-rpg.mjs", import.meta.url), "utf8")), "the query is registered");
}

console.log(`fate-owner-choice: ${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);

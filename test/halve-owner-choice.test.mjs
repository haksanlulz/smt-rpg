// A player decides whether their own Fate halves an incoming hit, even when the GM's
// client applies the damage: the "Fate: Halve Damage" dialog opens for the player.
// `node test/halve-owner-choice.test.mjs` (exit 0 pass, 1 fail).
import { readFileSync } from "node:fs";
import { SMT } from "../module/config.mjs";
globalThis.CONFIG = { SMT };
Math.clamp ??= (x, a, b) => Math.max(a, Math.min(b, x));

const strings = JSON.parse(readFileSync(new URL("../lang/en.json", import.meta.url), "utf8"));
const fill = (key, data = {}) => (strings[key] ?? key).replace(/\{(\w+)\}/g, (_m, k) => String(data[k] ?? `{${k}}`));
let dialogs = [], dialogCounts = null;
const gm = { id: "gm", isGM: true, active: true };
const player = { id: "p1", isGM: false, active: true, character: null, queries: [], answer: [1],
  async query(name, data, options) { this.queries.push({ name, data, options }); if (this.answer instanceof Error) throw this.answer; return this.answer; } };
globalThis.game = { combat: null, user: gm, users: [gm, player], scenes: { active: null },
  settings: { get: (_s, k) => (k === "targetingMode" ? "scene" : { memberIds: [] }) },
  i18n: { localize: k => strings[k] ?? k, format: fill }, user_targets: [] };
globalThis.canvas = { tokens: { placeables: [] }, scene: null };
globalThis.ui = { notifications: { warn: () => {}, info: () => {} } };
globalThis.foundry = { utils: { escapeHTML: s => String(s) },
  applications: { api: { DialogV2: { wait: async opts => {
    dialogs.push(opts);
    if (!dialogCounts) return null;
    const elements = Object.fromEntries(dialogCounts.map((v, i) => [`count-${i}`, { value: String(v) }]));
    return opts.buttons[0].callback(null, { form: { elements } });
  } } } } };

const { mitigateIncomingDamage, answerHalveDamage } = await import("../module/helpers/damage-mitigation.mjs");
let passed = 0, failed = 0;
const ok = (c, label) => { if (c) passed++; else { failed++; console.log("  FAIL " + label); } };

const makeActor = (id, owned) => ({ id, uuid: `Actor.${id}`, name: id, type: "human", hasPlayerOwner: owned, items: [], effects: [],
  testUserPermission: (u, level) => owned && level === "OWNER" && u.id === "p1",
  getActiveTokens: () => [],
  update: async function (d) { if ("system.fatePoints.value" in d) this.system.fatePoints.value = d["system.fatePoints.value"]; },
  system: { fatePoints: { value: 2 }, curseAilment: false, deathAilment: false, hp: { value: 10 }, isBoss: false } });

// The owning player is asked and their answer halves the hit; the GM sees no dialog.
{
  dialogs = []; player.queries = []; player.answer = [1];
  const pc = makeActor("Hero", true);
  const result = await mitigateIncomingDamage(pc, 16);
  ok(player.queries.length === 1 && player.queries[0].name === "smt-rpg.halveDamage", "the owning player is queried");
  ok(dialogs.length === 0, "no Halve Damage dialog opens on the GM's client");
  ok(result.damage === 8 && pc.system.fatePoints.value === 1, "the player's one point halves 16 to 8");
  const rows = player.queries[0]?.data?.rows ?? [];
  ok(rows.length === 1 && rows[0].name === "Hero" && rows[0].max === 2, "the query names the payer and their limit");
}
// An answer over the limit is clamped to what the payer can afford.
{
  dialogs = []; player.queries = []; player.answer = [9];
  const pc = makeActor("Hero", true);
  const result = await mitigateIncomingDamage(pc, 16);
  ok(pc.system.fatePoints.value === 0 && result.damage === 4, "an over-limit answer spends at most the payer's points");
}
// p.59: one Fate Point pays for one halving. Two hits resolving at once against a payer
// with one point left spend it once: the second payment waits for the first and finds
// nothing left.
{
  dialogs = []; player.queries = []; player.answer = [1];
  const pc = makeActor("Hero", true);
  pc.system.fatePoints.value = 1;
  pc.update = async function (d) {
    await new Promise(resolve => setTimeout(resolve, 5));
    if ("system.fatePoints.value" in d) this.system.fatePoints.value = d["system.fatePoints.value"];
  };
  const [a, b] = await Promise.all([mitigateIncomingDamage(pc, 16), mitigateIncomingDamage(pc, 16)]);
  ok(a.spent + b.spent === 1 && pc.system.fatePoints.value === 0, "two simultaneous hits spend the last point once");
}
// An unreachable player falls back to the dialog here.
{
  dialogs = []; player.queries = []; player.answer = new Error("timed out"); dialogCounts = [0];
  const pc = makeActor("Hero", true);
  const result = await mitigateIncomingDamage(pc, 16);
  ok(dialogs.length === 1 && result.damage === 16, "a failed query opens the local dialog");
  dialogCounts = null;
}
// A boss with no player owner is decided by the GM, with no query.
{
  dialogs = []; player.queries = []; dialogCounts = [1];
  const boss = makeActor("Boss", false); boss.type = "npc"; boss.system.isBoss = true;
  const result = await mitigateIncomingDamage(boss, 16);
  ok(player.queries.length === 0 && dialogs.length === 1 && result.damage === 8, "an NPC's Fate stays with the GM");
  dialogCounts = null;
}
// The player's own client never queries itself.
{
  dialogs = []; player.queries = []; game.user = player; dialogCounts = [0];
  await mitigateIncomingDamage(makeActor("Hero", true), 16);
  ok(player.queries.length === 0 && dialogs.length === 1, "a player applying damage to their own character sees the dialog directly");
  game.user = gm; dialogCounts = null;
}
// The handler builds its own dialog from plain data and returns whole, bounded counts.
{
  dialogs = []; dialogCounts = [3];
  const counts = await answerHalveDamage({ name: "Hero", damage: 16, rows: [{ name: "Hero", points: 2, max: 2 }] });
  ok(JSON.stringify(counts) === "[2]", "handler clamps the player's answer to the row's limit");
  ok(dialogs.length === 1 && /Hero/.test(dialogs[0].content), "handler shows the dialog on the player's client");
  dialogCounts = null;
  ok(JSON.stringify(await answerHalveDamage({ rows: "x" })) === "[]", "malformed data answers no spend");
  ok(/CONFIG\.queries\["smt-rpg\.halveDamage"\]/.test(readFileSync(new URL("../smt-rpg.mjs", import.meta.url), "utf8")), "the query is registered");
}

// A Fate debit that fails after an earlier one landed keeps the point already spent:
// the hit is halved for it, not charged with nothing to show.
{
  dialogs = []; player.queries = []; player.answer = [2];
  const pc = makeActor("Hero", true);
  const write = pc.update; let calls = 0;
  pc.update = async function (d) { if ("system.fatePoints.value" in d && ++calls === 2) throw new Error("second debit failed"); return write.call(this, d); };
  let result = null, threw = null;
  try { result = await mitigateIncomingDamage(pc, 16); } catch (e) { threw = e.message; }
  ok(threw === null, "a failed later debit does not throw away the hit");
  ok(pc.system.fatePoints.value === 1 && result?.damage === 8 && result?.spent === 1, "the one point spent halves the hit");
}

// The hit is applied on the GM's client; a payment that fell short is reported to the
// payer's player as well, not only to the GM.
{
  dialogs = []; player.queries = []; player.answer = [2];
  const pc = makeActor("Hero", true);
  const write = pc.update; let calls = 0;
  pc.update = async function (d) { if ("system.fatePoints.value" in d && ++calls === 2) throw new Error("second debit failed"); return write.call(this, d); };
  const sent = []; game.socket = { emit: (_n, packet, options) => sent.push({ packet, options }) };
  try { await mitigateIncomingDamage(pc, 16); } catch { /* reported below */ }
  delete game.socket;
  ok(sent.some(s => s.packet.type === "notify" && s.packet.key === "SMT.Combat.FateClamped"
    && s.packet.data?.points === 1 && s.options?.recipients?.includes("p1")), "the payer's player is told the Fate fell short");
}

console.log(`halve-owner-choice: ${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);

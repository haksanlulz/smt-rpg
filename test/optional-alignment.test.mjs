// Optional rule: Alignment (pp.88, 293-296, 300).
// p.88: "the GM ... determine[s] the Alignment most often given for each character and
// roll[s] 1d10. The character gains that many points towards that Alignment. If they
// have other points towards other Alignments, those Alignments each reduce by 1 point.
// Afterward, the character is the alignment they have the most points in."
// Pure maths swept over every roll and many point vectors; the Cooldown step driven
// through stand-ins for the dialog, Roll, the actor and ChatMessage.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { SMT } from "../module/config.mjs";
globalThis.CONFIG = { SMT };

let settings = {}, party = { memberIds: [], session: 1 }, messages = [], prompts = [], answers = [], rolls = [];
const actors = new Map();
globalThis.game = { user: { isGM: true }, actors,
  settings: { get: (_s, key) => key === "partyState" ? structuredClone(party) : settings[key], set: async (_s, key, v) => { if (key === "partyState") party = v; else settings[key] = v; } },
  i18n: { localize: key => key, format: (key, data) => `${key} ${JSON.stringify(data)}` } };
globalThis.ui = { notifications: { warn: () => {}, info: () => {} } };
globalThis.ChatMessage = { getSpeaker: () => ({}), create: async data => { messages.push(data); } };
globalThis.Roll = class { constructor(formula) { this.formula = formula; } async evaluate() { this.total = rolls.shift(); return this; } };
const escapeHTML = s => String(s).replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
globalThis.foundry = { utils: { escapeHTML, randomID: () => "x" },
  applications: { api: { DialogV2: { prompt: async options => { prompts.push(options); const a = answers.shift(); return a ? a(options) : null; } } } } };

let passed = 0, failed = 0;
async function check(name, fn) { try { await fn(); passed++; } catch (error) { failed++; console.error(`FAIL ${name}: ${error.message}`); } }

let alignment = {};
try { alignment = await import("../module/helpers/alignment.mjs"); } catch (error) { console.error(`alignment.mjs: ${error.message}`); }
const need = name => alignment[name] ?? (() => { throw new Error(`${name} missing`); });
const KEYS = ["lawful", "chaotic", "neutral", "light", "dark", "heeho"];

await check("p.88 the six Alignments, in the book's order", () => {
  assert.deepEqual(Object.keys(SMT.alignments ?? {}), KEYS);
  assert.equal(SMT.alignmentRoll?.die, "1d10");
  assert.equal(SMT.alignmentRoll?.decay, 1);
});

// Every vector with 0-3 points per Alignment (all ties and zeroes), plus large values.
const vectors = [];
for (let n = 0; n < 4 ** KEYS.length; n++) vectors.push(Object.fromEntries(KEYS.map((k, i) => [k, Math.floor(n / 4 ** i) % 4])));
let seed = 7;
const rnd = n => { seed = (seed * 48271) % 2147483647; return Math.floor((seed / 2147483647) * n); };
for (let i = 0; i < 200; i++) vectors.push(Object.fromEntries(KEYS.map(k => [k, rnd(60)])));

await check("p.88 roll sweep: the chosen Alignment gains the roll, every other one with points loses 1, none goes below 0", () => {
  const apply = need("applyAlignmentRoll");
  let n = 0;
  for (const points of vectors) for (const chosen of KEYS) for (let roll = 1; roll <= 10; roll++) {
    const held = need("heldAlignment")(points, "").key;
    const out = apply({ points, current: held }, chosen, roll);
    for (const k of KEYS) {
      const want = k === chosen ? points[k] + roll : Math.max(0, points[k] - 1);
      assert.equal(out.points[k], want, `${k} from ${points[k]} (chosen ${chosen}, roll ${roll})`);
    }
    assert.deepEqual(out.decayed, KEYS.filter(k => k !== chosen && points[k] > 0));
    // "the character is the alignment they have the most points in"
    const top = Math.max(...KEYS.map(k => out.points[k]));
    const tied = KEYS.filter(k => out.points[k] === top);
    // Tie rule: a tie keeps the Alignment already held; otherwise the one just rolled;
    // otherwise (a tie left over from before, not involving the roll) none yet.
    const want = tied.length === 1 ? tied[0] : tied.includes(held) ? held : tied.includes(chosen) ? chosen : "";
    assert.equal(out.current, want, `result for ${JSON.stringify(points)} + ${chosen} ${roll}`);
    if (out.current) assert.equal(out.points[out.current], top, "the result holds the most points");
    // A character who held an Alignment before the roll always holds one after it.
    if (held) assert.ok(out.current, "a held Alignment is never lost to a tie");
    n++;
  }
  assert.ok(n >= 4096 * 6 * 10);
});

await check("p.88 holding: no points means no Alignment; a unique top wins; a tie keeps the held one or stays open", () => {
  const held = need("heldAlignment");
  assert.deepEqual(held(Object.fromEntries(KEYS.map(k => [k, 0])), "lawful"), { key: "", tied: [] });
  assert.equal(held({ lawful: 3, chaotic: 5, neutral: 0, light: 0, dark: 0, heeho: 0 }, "lawful").key, "chaotic");
  assert.deepEqual(held({ lawful: 4, chaotic: 4, neutral: 0, light: 0, dark: 4, heeho: 0 }, "dark"), { key: "dark", tied: ["lawful", "chaotic", "dark"] });
  assert.deepEqual(held({ lawful: 4, chaotic: 4, neutral: 0, light: 0, dark: 1, heeho: 0 }, "dark"), { key: "", tied: ["lawful", "chaotic"] });
  // Missing or bad values read as 0, so an actor made before the field existed has none.
  assert.deepEqual(held(undefined, ""), { key: "", tied: [] });
  assert.deepEqual(held({ lawful: "x", dark: -3 }, ""), { key: "", tied: [] });
});

await check("p.88 a roll outside 1-10 or an unknown Alignment is refused, not applied", () => {
  assert.equal(typeof alignment.applyAlignmentRoll, "function");
  const apply = need("applyAlignmentRoll");
  const points = { lawful: 2, chaotic: 0, neutral: 0, light: 0, dark: 0, heeho: 0 };
  for (const roll of [0, 11, -1, 2.5, NaN]) assert.throws(() => apply({ points, current: "lawful" }, "dark", roll));
  assert.throws(() => apply({ points, current: "lawful" }, "chaos", 3));
});

// --- schema: persisted points on PC actors only, default zero -----------------------
class Field { constructor(options = {}) { this.options = options; } }
class SchemaField extends Field { constructor(fields, options) { super(options); this.fields = fields; } }
class ArrayField extends Field { constructor(element, options) { super(options); this.element = element; } }
class NumberField extends Field {}
class StringField extends Field {}
class HTMLField extends StringField {}
class ObjectField extends Field {}
class BooleanField extends Field {}
globalThis.foundry.data = { fields: { SchemaField, ArrayField, NumberField, StringField, HTMLField, ObjectField, BooleanField } };
globalThis.foundry.abstract = { TypeDataModel: class {} };
await check("pp.293-296 fiend, demon and human sheets carry Alignment points; NPCs do not", async () => {
  for (const [file, has] of [["fiend-data", true], ["demon-data", true], ["human-data", true], ["npc-data", false]]) {
    const { default: Model } = await import(`../module/data/${file}.mjs`);
    const field = Model.defineSchema().alignment;
    if (!has) { assert.equal(field, undefined, file); continue; }
    assert.ok(field instanceof SchemaField, file);
    assert.deepEqual(Object.keys(field.fields.points.fields), KEYS, file);
    for (const k of KEYS) {
      const f = field.fields.points.fields[k];
      assert.ok(f instanceof NumberField && f.options.initial === 0 && f.options.min === 0 && f.options.integer, `${file}.${k}`);
    }
    assert.ok(field.fields.current instanceof StringField && field.fields.current.options.initial === "", file);
  }
});

// --- the Cooldown step ---------------------------------------------------------------
const pc = (id, name, points = {}, current = "") => {
  const actor = { id, name, type: "fiend", flags: {}, system: { level: 5, exp: 0, alignment: { points: { ...Object.fromEntries(KEYS.map(k => [k, 0])), ...points }, current } },
    updates: [],
    getFlag(scope, key) { return this.flags[scope]?.[key]; },
    async update(changes) {
      this.updates.push(changes);
      for (const [path, value] of Object.entries(changes)) {
        const parts = path.split("."), last = parts.pop(); let row = this;
        for (const part of parts) row = row[part] ??= {};
        row[last] = value;
      }
    } };
  actors.set(id, actor); return actor;
};
const a = pc("a", "Ankh <b>", { lawful: 3, dark: 1 }, "lawful"), b = pc("b", "Pixie", {}, "");
party.memberIds = ["a", "b"];
const { openCooldownDialog } = await import("../module/helpers/party-ui.mjs");
const pick = map => options => { const select = name => ({ value: map[name] ?? "" });
  return options.ok.callback(null, { form: { elements: new Proxy({}, { get: (_t, name) => select(name) }), querySelectorAll: () => [] } }); };

await check("setting off: the Cooldown is the EXP step alone, no Alignment prompt, no roll", async () => {
  settings = {}; prompts = []; messages = [];
  answers = [() => []];
  await openCooldownDialog();
  assert.equal(prompts.length, 1);
  assert.equal(a.updates.length + b.updates.length, 0);
  assert.equal(messages.length, 0);
});

await check("p.88 setting on: the GM picks the most-given Alignment per PC, the system rolls 1d10 and applies gain and decay", async () => {
  settings = { optionalAlignment: true }; prompts = []; messages = [];
  answers = [() => [], pick({ "align-a": "dark", "align-b": "" })];
  rolls = [4];
  await openCooldownDialog();
  assert.equal(prompts.length, 2, "EXP step, then the Alignment step");
  assert.match(prompts[1].content, /Ankh &lt;b&gt;/, "PC names are escaped in the dialog");
  assert.doesNotMatch(prompts[1].content, /Ankh <b>/);
  for (const k of KEYS) assert.match(prompts[1].content, new RegExp(`value="${k}"`));
  assert.equal(a.updates.length, 1, "one batched update");
  assert.deepEqual(a.system.alignment.points, { lawful: 2, chaotic: 0, neutral: 0, light: 0, dark: 5, heeho: 0 });
  assert.equal(a.system.alignment.current, "dark");
  assert.equal(b.updates.length, 0, "a PC left blank is not rolled");
  assert.equal(messages.length, 1);
  assert.equal(messages[0].rolls?.length, 1);
  assert.match(messages[0].content, /Ankh &lt;b&gt;/);
  assert.doesNotMatch(messages[0].content, /Ankh <b>/);
});

await check("setting on: closing the EXP prompt cancels the whole Cooldown", async () => {
  prompts = []; messages = []; answers = [() => null]; a.updates = [];
  await openCooldownDialog();
  assert.equal(prompts.length, 1);
  assert.equal(a.updates.length, 0);
});

await check("only the GM rolls Alignment", async () => {
  game.user.isGM = false; a.updates = []; rolls = [3];
  const results = await need("rollAlignments")([{ actor: a, key: "light" }]);
  assert.equal(results.length, 0);
  assert.equal(a.updates.length, 0);
  game.user.isGM = true;
});

await check("p.88 one evaluation per PC per session: a retry after a failed batch rolls only the PCs not yet done", async () => {
  messages = []; a.updates = []; b.updates = [];
  const c = pc("c", "Kodama", {}, "");
  const failing = c.update; let fail = true;
  c.update = async function (changes) { if (fail) throw new Error("write failed"); return failing.call(this, changes); };
  rolls = [3, 6];
  await need("rollAlignments")([{ actor: a, key: "light" }, { actor: c, key: "dark" }], { session: 7 }).catch(() => null);
  assert.equal(a.updates.length, 1, "the first PC is evaluated");
  assert.equal(messages.length, 1, "the evaluations that landed are posted");
  fail = false; rolls = [5, 8]; messages = [];
  const again = await need("rollAlignments")([{ actor: a, key: "light" }, { actor: c, key: "dark" }], { session: 7 });
  assert.equal(a.updates.length, 1, "the retry does not roll the first PC again");
  assert.deepEqual(again.map(r => r.actor.id), ["c"]);
  const content = (await (async () => { let seen; answers = [o => { seen = o; return null; }]; prompts = [];
    await need("openAlignmentDialog")([a, c], { session: 7 }); return seen?.content ?? ""; })());
  assert.match(content, /SMT\.Optional\.Alignment\.AlreadyEvaluated|already/i, "the dialog marks PCs already evaluated this session");
  actors.delete("c");
});

await check("p.88 two evaluations started together for one session award the PC once", async () => {
  messages = []; a.updates = []; rolls = [5, 5];
  const before = structuredClone(a.system.alignment.points);
  const results = await Promise.all([
    need("rollAlignments")([{ actor: a, key: "neutral" }], { session: 31 }),
    need("rollAlignments")([{ actor: a, key: "neutral" }], { session: 31 })]);
  assert.equal(results.flat().length, 1, "one evaluation lands");
  assert.equal(a.updates.length, 1);
  assert.equal(a.system.alignment.points.neutral, (before.neutral ?? 0) + 5);
});

// Two GM clients each hold their own queue: only the active GM rolls, and a second GM
// hands the evaluation over instead of rolling it too.
await check("a GM who is not the active GM hands Alignment to the active GM", async () => {
  messages = []; a.updates = []; rolls = [4];
  const emitted = [];
  const users = game.users, socket = game.socket;
  game.users = { activeGM: { id: "gm2", isSelf: false }, get: () => null };
  game.socket = { emit: (_name, packet) => emitted.push(packet) };
  try {
    need("rollAlignments")([{ actor: a, key: "light" }], { session: 9 }).catch(() => null);
    await new Promise(r => setTimeout(r, 20));
  } finally { game.users = users; game.socket = socket; }
  assert.equal(a.updates.length, 0, "this client rolls nothing");
  assert.equal(emitted[0]?.action, "alignmentRoll");
  assert.deepEqual(emitted[0]?.data, { actorUuids: [a.uuid ?? a.id], keys: ["light"], session: 9, hasSession: true });
});

// The relay keeps "no session" as no session, and a failed or unanswered request is
// reported on the GM's screen instead of passing silently.
await check("a relayed evaluation keeps a missing session and reports a failed request", async () => {
  a.updates = []; const emitted = [], warned = [];
  const users = game.users, socket = game.socket, warn = ui.notifications.warn;
  game.users = { activeGM: { id: "gm2", isSelf: false }, get: () => null };
  const sock = await import("../module/helpers/socket.mjs");
  game.socket = { emit: (_name, packet) => { emitted.push(packet); } };
  ui.notifications.warn = key => warned.push(key);
  const timers = globalThis.setTimeout;
  globalThis.setTimeout = (fn, ms) => timers(fn, ms >= 300000 ? 0 : ms);
  try {
    await need("rollAlignments")([{ actor: a, key: "light" }]);
  } finally { game.users = users; game.socket = socket; ui.notifications.warn = warn; globalThis.setTimeout = timers; }
  assert.equal(emitted[0]?.data?.hasSession, false);
  assert.equal(sock.validRelayPayload("alignmentRoll", emitted[0].data), true);
  assert.ok(warned.includes("SMT.Optional.Alignment.RelayFailed"), "an unanswered relay is reported");
});

// A write a hook refuses resolves without changing the actor: the evaluation is not
// announced, and the retry applies the same roll instead of rolling again.
await check("p.88 a refused Alignment write is not reported, and the retry keeps the roll", async () => {
  messages = [];
  const d = pc("d", "Jack", {}, "");
  const real = d.update; let refuse = true;
  d.update = async function (changes) { if (refuse) { this.updates.push(changes); return undefined; } return real.call(this, changes); };
  rolls = [5];
  const error = await need("rollAlignments")([{ actor: d, key: "light" }], { session: 41 }).then(() => null, e => e);
  assert.match(String(error?.message), /SMT\.Write\.Refused/, "the refusal reaches the caller");
  assert.equal(messages.length, 0, "no card announces an evaluation that did not land");
  assert.equal(d.system.alignment.points.light, 0);
  refuse = false; rolls = [9];
  const again = await need("rollAlignments")([{ actor: d, key: "light" }], { session: 41 });
  assert.equal(again.length, 1);
  assert.equal(again[0].roll, 5, "the retry applies the pending roll");
  assert.equal(d.system.alignment.points.light, 5);
  assert.equal(d.system.alignment.current, "light");
  assert.equal(messages.length, 1);
  actors.delete("d");
});

// Seen when a hook keeps the points but drops the session mark: the points are put
// back, so the retry adds the kept roll once.
await check("p.88 a half-landed Alignment write is undone and the retry adds the roll once", async () => {
  messages = [];
  const e = pc("e", "Pyro", {}, "");
  const real = e.update; let partial = true;
  e.update = async function (changes) {
    if (!partial) return real.call(this, changes);
    partial = false; return real.call(this, Object.fromEntries(Object.entries(changes).filter(([k]) => k.startsWith("system."))));
  };
  rolls = [5];
  const error = await need("rollAlignments")([{ actor: e, key: "lawful" }], { session: 42 }).then(() => null, err => err);
  assert.match(String(error?.message), /SMT\.Write\.Refused/);
  assert.equal(e.system.alignment.points.lawful, 0, "the landed points are undone");
  rolls = [9];
  await need("rollAlignments")([{ actor: e, key: "lawful" }], { session: 42 });
  assert.equal(e.system.alignment.points.lawful, 5, "one roll of 5");
  actors.delete("e");
});

// A settled evaluation leaves the per-PC queue, so the map does not keep every actor.
await check("the Alignment queue drops an entry once its evaluation settles", () => {
  const src = readFileSync(new URL("../module/helpers/alignment.mjs", import.meta.url), "utf8");
  assert.match(src, /alignmentQueues\.get\(id\) === settled\) alignmentQueues\.delete\(id\)/);
});

// --- wiring scans ----------------------------------------------------------------------
const read = path => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");
await check("the setting is registered off by default, world scope, shown in the settings", () => {
  const entry = read("smt-rpg.mjs");
  const block = /register\("smt-rpg", "optionalAlignment", \{([\s\S]*?)\}\);/.exec(entry)?.[1] ?? "";
  assert.match(block, /scope: "world"/); assert.match(block, /config: true/);
  assert.match(block, /type: Boolean/); assert.match(block, /default: false/);
});
await check("the PC sheet shows the Alignment line only when the setting is on", () => {
  const template = read("templates/actor/actor-sheet.hbs");
  assert.match(template, /\{\{#if alignment\}\}[\s\S]*smt-alignment[\s\S]*\{\{\/if\}\}/);
  assert.match(read("module/sheets/actor-sheet.mjs"), /alignment: .*optionalAlignment/s);
});
await check("a demon PC that fuses or evolves keeps its Alignment", () => {
  assert.match(read("module/helpers/transformations.mjs"), /"bonds", "notes", "alignment"\]/);
});

console.log(`optional-alignment: ${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);

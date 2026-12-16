// Semi-Quick Start (p.35), Easing Level Restrictions (p.43) and the per-class
// EXP-to-level reading of a recommended level (p.23).
import { SMT } from "../module/config.mjs";
import { expThresholdForLevel } from "../module/helpers/advancement.mjs";
globalThis.CONFIG = { SMT };
let passed = 0, failed = 0;
function eq(actual, expected, label) {
  if (JSON.stringify(actual) === JSON.stringify(expected)) passed++;
  else { failed++; console.error(`${label}: expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`); }
}
let qs = {};
try { qs = await import("../module/helpers/quick-start.mjs"); } catch (error) { console.error("quick-start helper missing:", error.message); }
const { levelForExp, highestStats, semiQuickStats, easingApplies, demonCreationSources, demonCreationTarget } = qs;
const need = fn => typeof fn === "function" ? fn : () => { throw new Error("missing"); };
const safe = (fn, ...args) => { try { return need(fn)(...args); } catch (error) { return `threw ${error.message}`; } };

// p.23: 1100 EXP is a fiend at 10, a demon at 9 and a human at 11.
eq([1, 1.3, 0.8].map(mult => safe(levelForExp, 1100, mult)), [10, 9, 11], "p.23 1100 EXP reads as LV10 fiend, LV9 demon, LV11 human");
// Sweep: every threshold maps to its own level, one EXP short maps to the level below.
let sweepBad = 0;
for (const mult of [1, 1.3, 0.8]) for (let level = 2; level <= SMT.advancement.maxLevel; level++) {
  const at = expThresholdForLevel(level, mult);
  if (safe(levelForExp, at, mult) !== level || safe(levelForExp, at - 1, mult) !== level - 1) sweepBad++;
}
eq(sweepBad, 0, "levelForExp inverts the p.48 curve at every level and every class");
eq([safe(levelForExp, 0, 1), safe(levelForExp, -5, 1), safe(levelForExp, 1e12, 1)], [1, 1, SMT.advancement.maxLevel], "levelForExp clamps to 1..maxLevel");

// p.35 Semi-Quick Start: +1 all, +3 highest, 2 free points.
const base = { strength: 9, magic: 4, vitality: 7, agility: 6, luck: 5 };
eq(safe(highestStats, base), ["strength"], "single highest stat");
eq(safe(highestStats, { strength: 6, magic: 6, vitality: 2, agility: 6, luck: 1 }), ["strength", "magic", "agility"], "ties all count as highest");
eq(safe(semiQuickStats, base, { highest: "strength", free: { magic: 2 } }),
  { stats: { strength: 13, magic: 7, vitality: 8, agility: 7, luck: 6 }, lost: 0 }, "p.35 worked step");
eq(safe(semiQuickStats, base, { highest: "magic", free: { magic: 2 } })?.error, "SMT.Optional.QuickStart.NotHighest", "+3 must go to a highest stat");
eq(safe(semiQuickStats, base, { highest: "strength", free: { magic: 1 } })?.error, "SMT.Creation.InvalidAllocation", "free points must total exactly two");
eq(safe(semiQuickStats, base, { highest: "strength", free: { magic: 3, luck: -1 } })?.error, "SMT.Creation.InvalidAllocation", "no negative free points");
{
  // Free points that cannot fit under the cap are lost like the fixed ones, so a
  // character near the cap can still finish the step.
  const capped = { strength: 40, magic: 40, vitality: 40, agility: 40, luck: 39 };
  const out = safe(semiQuickStats, capped, { highest: "strength", free: {} });
  eq([out?.error ?? null, out?.stats?.luck, out?.lost], [null, 40, 9], "p.35 free points with no room under the cap are lost, not demanded");
  // The dialog asks for only the points that fit and counts every lost point.
  const src = (await import("node:fs")).readFileSync(new URL("../module/helpers/quick-start.mjs", import.meta.url), "utf8");
  eq([/points: owed/.test(src), /max="\$\{owed\}"/.test(src), /semiQuickRoom\(/.test(src)], [true, true, true], "p.35 the dialog states the points that fit");
  eq(typeof qs.semiQuickRoom === "function" ? qs.semiQuickRoom(capped, "strength") : null, { owed: 0, lost: 9 }, "p.35 room under the cap");
  const near = { strength: 40, magic: 38, vitality: 40, agility: 40, luck: 40 };
  eq(safe(semiQuickStats, near, { highest: "strength", free: { magic: 1 } })?.stats?.magic, 40, "p.35 only the points that fit are asked for");
}
eq(safe(semiQuickStats, base, { highest: "strength", free: { magic: 1.5, luck: 0.5 } })?.error, "SMT.Creation.InvalidAllocation", "whole free points only");
eq(safe(semiQuickStats, { ...base, strength: 39 }, { highest: "strength", free: { strength: 2 } })?.error, "SMT.Creation.InvalidAllocation", "free points may not pass the stat cap");
// Property sweep: any valid step adds exactly ten points (5 + 3 + 2) when nothing is capped.
let gainBad = 0, seed = 7;
const rand = n => (seed = (seed * 1103515245 + 12345) % 2147483648) % n;
const keys = Object.keys(SMT.stats);
for (let i = 0; i < 500; i++) {
  const stats = Object.fromEntries(keys.map(k => [k, 1 + rand(30)]));
  const top = safe(highestStats, stats);
  const free = {}; free[keys[rand(5)]] = 1; const second = keys[rand(5)]; free[second] = (free[second] ?? 0) + 1;
  const result = safe(semiQuickStats, stats, { highest: Array.isArray(top) ? top[rand(top.length)] : "x", free });
  const total = result?.stats ? keys.reduce((sum, k) => sum + result.stats[k] - stats[k], 0) : -1;
  if (total !== 10) gainBad++;
}
eq(gainBad, 0, "every uncapped Semi-Quick step adds exactly ten stat points");

// p.43 Easing Level Restrictions: applies when the recommended EXP puts a fiend at LV5 or lower.
let easingBad = 0;
for (let exp = 0; exp <= 400; exp++) if (safe(easingApplies, exp) !== (exp < expThresholdForLevel(6, 1))) easingBad++;
eq(easingBad, 0, "easing applies exactly while a fiend with that EXP is LV5 or lower");
eq(SMT.quickStart?.easingDemons?.map(row => `${row.clan}:${row.name}:${row.level}`),
  ["fairy:Pixie:2", "jirae:Kodama:3", "jirae:Hua Po:5", "brute:Shikigami:4"], "p.43 prints these four demons");
const rows = [
  { name: "Pixie", clan: "fairy", level: 2 }, { name: "Kodama", clan: "jirae", level: 3 },
  { name: "Hua Po", clan: "jirae", level: 5 }, { name: "Shikigami", clan: "brute", level: 4 },
  { name: "Slime", clan: "foul", level: 1 }, { name: "Pixie", clan: "fairy", level: 2, boss: true },
  { name: "Jack Frost", clan: "fairy", level: 7 }
];
const picked = opts => (safe(demonCreationSources, rows, opts) ?? []).map?.(e => `${e.row.name}${e.row.boss ? "*" : ""}${e.eased ? "+" : ""}`);
// Off: byte-for-byte the old filter, at every level.
let offBad = 0;
for (let level = 1; level <= 20; level++) {
  const old = rows.filter(row => !row.boss && row.level <= level).map(row => row.name).join();
  const now = (safe(demonCreationSources, rows, { level, exp: 0, multiplier: 1.3, easing: false }) ?? []).map?.(e => e.row.name).join();
  if (old !== now) offBad++;
}
eq(offBad, 0, "with the rule off the demon list is exactly today's filter");
eq(picked({ level: 1, exp: 0, multiplier: 1.3, easing: true }), ["Slime", "Pixie+", "Kodama+", "Hua Po+", "Shikigami+"], "LV1 with easing offers the four printed demons");
eq(picked({ level: 3, exp: 0, multiplier: 1.3, easing: true }), ["Pixie", "Kodama", "Slime", "Hua Po+", "Shikigami+"], "printed demons already in range are not marked eased");
eq(picked({ level: 6, exp: 0, multiplier: 1.3, easing: true }), ["Pixie", "Kodama", "Hua Po", "Shikigami", "Slime"], "a demon LV6 recommendation puts a fiend past LV5: no easing");
eq(picked({ level: 1, exp: 300, multiplier: 1.3, easing: true }), ["Slime"], "banked EXP past a fiend's LV5 turns easing off");
eq(safe(demonCreationTarget, { level: 5 }, { level: 1, multiplier: 1.3, eased: true }), { level: 5, exp: expThresholdForLevel(5, 1.3), exact: true },
  "an eased pick sits at its own level with just that level's EXP");
eq(safe(demonCreationTarget, { level: 2 }, { level: 4, multiplier: 1.3, eased: false }), { level: 4, exp: expThresholdForLevel(4, 1.3), exact: false },
  "an ordinary pick keeps the recommended level");

// p.35 near the cap: the fixed gains stop at the cap, and the step reports what it lost.
{
  const cap = SMT.creation.maxStat;
  const near = { ...base, strength: cap - 1 };
  const out = safe(semiQuickStats, near, { highest: "strength", free: { magic: 2 } });
  eq([out?.stats?.strength, out?.lost], [cap, 3], "p.35 +1 and +3 on a stat one under the cap: 3 points lost, and the step says so");
  eq(safe(semiQuickStats, base, { highest: "strength", free: { magic: 2 } })?.lost, 0, "nothing capped: nothing lost");
}
// p.43: with the rule on, a listed demon already in range is also set to just the
// recommended level's EXP, and no higher.
eq((safe(demonCreationSources, rows, { level: 3, exp: 0, multiplier: 1.3, easing: true }) ?? []).map?.(e => `${e.row.name}${e.listed ? "~" : ""}`),
  ["Pixie~", "Kodama~", "Slime", "Hua Po", "Shikigami"], "p.43 listed demons in range are marked listed");
eq(safe(demonCreationTarget, { level: 2 }, { level: 3, multiplier: 1.3, listed: true }), { level: 3, exp: expThresholdForLevel(3, 1.3), exact: true },
  "p.43 a listed demon in range sits at the recommended level with just that level's EXP");

// p.35 Semi-Quick Start, the whole step: nothing is written until every choice is made.
{
  const updates = [], warnings = [], cards = [], learned = [];
  let settings = {}, answers = [];
  globalThis.game = { user: { isGM: true }, settings: { get: (_s, key) => settings[key] },
    i18n: { localize: key => key, format: (key, data) => `${key} ${JSON.stringify(data)}` } };
  globalThis.ui = { notifications: { warn: key => warnings.push(key), info: () => {} } };
  globalThis.ChatMessage = { getSpeaker: () => ({}), create: async data => { cards.push(data.content); } };
  globalThis.foundry = { utils: { escapeHTML: s => String(s) },
    applications: { api: { DialogV2: { prompt: async () => { const next = answers.shift(); return next === undefined ? null : next; } } } } };
  const actor = () => ({ name: "Ankh", type: "fiend", system: { level: 1, exp: 0, expMultiplier: 1, strength: 9, magic: 4, vitality: 7, agility: 6, luck: 5,
    hp: { max: 50 }, mp: { max: 20 } }, async update(data) { updates.push(data); applyTo(this, data); } });
  const applyTo = (doc, data) => { for (const [k, v] of Object.entries(data)) { const p = k.split("."); let o = doc; for (const s of p.slice(0, -1)) o = o[s] ??= {}; o[p.at(-1)] = v; } };
  const learn = async (_actor, name) => learned.push(name);
  const run = async () => { try { return await need(qs.semiQuickStart)(actor(), { learn }); } catch (error) { return `threw ${error.message}`; } };

  settings = { semiQuickStart: true, characterOptions: {} };
  answers = [{ strength: 0, magic: 2, vitality: 0, agility: 0, luck: 0 }];
  await run();
  eq([updates.length, warnings.includes("SMT.Creation.ImportRequired")], [0, true], "p.35 no imported extra skills: refused before any change");

  settings = { semiQuickStart: true, characterOptions: { extraSkills: ["Dia", "Agi"] } };
  updates.length = 0; answers = [{ strength: 0, magic: 2, vitality: 0, agility: 0, luck: 0 }, null];
  await run();
  eq([updates.length, learned.length], [0, 0], "p.35 the extra-skill choice cancelled: the character is not advanced");

  answers = [{ strength: 0, magic: 2, vitality: 0, agility: 0, luck: 0 }, "Dia"];
  await run();
  eq([updates[0]?.["system.level"], learned], [11, ["Dia"]], "p.35 every choice made: ten levels and the chosen skill");
  updates.length = 0; cards.length = 0;
  answers = [{ strength: 0, magic: 2, vitality: 0, agility: 0, luck: 0 }, ""];
  const capped = actor(); capped.system.strength = SMT.creation.maxStat - 1;
  try { await need(qs.semiQuickStart)(capped, { learn }); } catch (error) { cards.push(`threw ${error.message}`); }
  eq(/QuickStart.Lost/.test(cards.join(" ")), true, "p.35 points lost to the cap are named on the card");

  // A chosen skill that cannot be learned (unknown, restricted, already held, a full
  // list with no replacement) leaves the character as it was: no ten levels without it.
  for (const [label, fail] of [["learns nothing", async () => []], ["throws", async () => { throw new Error("write failed"); }]]) {
    updates.length = 0; cards.length = 0; warnings.length = 0;
    answers = [{ strength: 0, magic: 2, vitality: 0, agility: 0, luck: 0 }, "Dia"];
    const live = actor();
    live.update = async data => { updates.push(data); for (const [k, v] of Object.entries(data)) { const p = k.split("."); let o = live; for (const s of p.slice(0, -1)) o = o[s] ??= {}; o[p.at(-1)] = v; } };
    let out; try { out = await need(qs.semiQuickStart)(live, { learn: fail }); } catch (error) { out = `threw ${error.message}`; }
    eq([live.system.level, live.system.magic, live.system.exp, cards.length], [1, 4, 0, 0], `p.35 the chosen skill ${label}: the character is not advanced`);
  }

  // The step is one unit to the end: a failed HP/MP refill puts the levels back and
  // takes the new skill away, so a retry does not advance another ten levels.
  // Two steps on one character run one after the other, so one's rollback cannot
  // undo the other's finished advancement.
  const liveActor = () => {
    const live = actor(); live.items = []; live.deleted = [];
    live.update = async data => { updates.push(data); for (const [k, v] of Object.entries(data)) { const p = k.split("."); let o = live; for (const s of p.slice(0, -1)) o = o[s] ??= {}; o[p.at(-1)] = v; } };
    live.deleteEmbeddedDocuments = async (_type, ids) => { live.deleted.push(...ids); live.items = live.items.filter(i => !ids.includes(i.id)); };
    return live;
  };
  const byTitle = skill => async options => /QuickStart\.Title/.test(JSON.stringify(options?.window ?? {}))
    ? { strength: 0, magic: 2, vitality: 0, agility: 0, luck: 0 } : skill;
  {
    const live = liveActor(); const write = live.update;
    live.update = async data => { if ("system.hp.value" in data) throw new Error("refill failed"); return write(data); };
    foundry.applications.api.DialogV2.prompt = byTitle("Dia");
    const teach = async (a, name) => { const item = { id: "s-" + name, type: "skill", name }; a.items.push(item); return [item]; };
    let out; try { out = await need(qs.semiQuickStart)(live, { learn: teach }); } catch (error) { out = `threw ${error.message}`; }
    eq([out, live.system.level, live.system.magic, live.items.length], ["threw refill failed", 1, 4, 0], "p.35 a failed refill: the step is undone, skill included");
  }
  // A vetoed write resolves without changing anything: the advancement or the refill
  // that does not land undoes the step and reports it, with no skill and no card.
  for (const [label, vetoed] of [["advancement", "system.level"], ["refill", "system.hp.value"]]) {
    const live = liveActor(); const write = live.update; cards.length = 0; warnings.length = 0;
    live.update = async data => { if (vetoed in data && data[vetoed] !== 1) return undefined; return write(data); };
    foundry.applications.api.DialogV2.prompt = byTitle("Dia");
    const teach = async (a, name) => { const item = { id: "v-" + name, type: "skill", name }; a.items.push(item); return [item]; };
    const out = await need(qs.semiQuickStart)(live, { learn: teach }).catch(error => `threw ${error.message}`);
    eq([out, live.system.level, live.system.magic, live.items.length, cards.length, warnings.includes("SMT.Write.Refused")],
      [null, 1, 4, 0, 0, true], `p.35 a vetoed ${label}: the step is undone and reported`);
  }
  {
    const live = liveActor();
    foundry.applications.api.DialogV2.prompt = byTitle("Dia");
    let release; const gate = new Promise(r => { release = r; });
    const slowFail = async () => { await gate; throw new Error("first failed"); };
    const teach = async (a, name) => { const item = { id: "s2-" + name, type: "skill", name }; a.items.push(item); return [item]; };
    const first = need(qs.semiQuickStart)(live, { learn: slowFail }).catch(error => `threw ${error.message}`);
    await new Promise(r => setTimeout(r, 20));
    foundry.applications.api.DialogV2.prompt = byTitle("Agi");
    const second = need(qs.semiQuickStart)(live, { learn: teach }).catch(error => `threw ${error.message}`);
    await new Promise(r => setTimeout(r, 20));
    release();
    await Promise.all([first, second]);
    eq([live.system.level, live.items.map(i => i.name)], [11, ["Agi"]], "two steps on one character: the failed one does not undo the finished one");
  }
  // On a full sheet the chosen skill replaces one; undoing the step brings that one back.
  const skillDoc = (id, name) => ({ id, type: "skill", name, toObject: () => ({ _id: id, type: "skill", name }) });
  const restoring = live => {
    live.createEmbeddedDocuments = async (_type, data) => { const made = data.map(d => skillDoc(d._id, d.name)); live.items.push(...made); return made; };
    return live;
  };
  {
    const live = restoring(liveActor()); live.items.push(skillDoc("old0", "Old0"));
    const write = live.update;
    live.update = async data => { if ("system.hp.value" in data) throw new Error("refill failed"); return write(data); };
    foundry.applications.api.DialogV2.prompt = byTitle("Dia");
    const replace = async (a, name) => { const made = skillDoc("new-" + name, name); a.items.push(made); a.items = a.items.filter(i => i.id !== "old0"); return [made]; };
    let out; try { out = await need(qs.semiQuickStart)(live, { learn: replace }); } catch (error) { out = `threw ${error.message}`; }
    eq([out, live.system.level, live.items.map(i => i.name)], ["threw refill failed", 1, ["Old0"]], "p.35 a failed refill puts a replaced skill back");
  }
  // A failed skill cleanup still puts the levels back.
  {
    const live = restoring(liveActor()); const write = live.update;
    live.update = async data => { if ("system.hp.value" in data) throw new Error("refill failed"); return write(data); };
    live.deleteEmbeddedDocuments = async () => { throw new Error("delete failed"); };
    foundry.applications.api.DialogV2.prompt = byTitle("Dia");
    const teach = async (a, name) => { const item = skillDoc("s3-" + name, name); a.items.push(item); return [item]; };
    try { await need(qs.semiQuickStart)(live, { learn: teach }); } catch { /* reported */ }
    eq([live.system.level, live.system.magic], [1, 4], "p.35 a failed cleanup still restores level and stats");
  }
  // The queue lives in one client: a GM who is not the active GM is refused.
  {
    const live = liveActor(); updates.length = 0; warnings.length = 0;
    game.users = { activeGM: { isSelf: false } };
    foundry.applications.api.DialogV2.prompt = byTitle("Dia");
    let out; try { out = await need(qs.semiQuickStart)(live, { learn: async () => [] }); } catch (error) { out = `threw ${error.message}`; }
    delete game.users;
    eq([out, updates.length, warnings.includes("SMT.Optional.QuickStart.ActiveGMOnly")], [null, 0, true], "p.35 only the active GM runs Semi-Quick Start");
  }
  // A refill that lands only in part is undone with the rest: no free HP or MP.
  {
    const live = liveActor(); live.system.hp = { value: 20, max: 80 }; live.system.mp = { value: 5, max: 20 };
    const write = live.update;
    live.update = async data => { const kept = { ...data }; if ("system.hp.value" in kept && kept["system.mp.value"] !== 5) delete kept["system.mp.value"]; return write(kept); };
    foundry.applications.api.DialogV2.prompt = byTitle("");
    const out = await need(qs.semiQuickStart)(live, { learn: async () => [] }).catch(error => `threw ${error.message}`);
    eq([out, live.system.level, live.system.hp.value, live.system.mp.value], [null, 1, 20, 5], "p.35 a refill refused in part: HP and MP go back with the levels");
  }
  // An undo a hook refuses is reported rather than passed over: the levels stay up.
  {
    const live = liveActor(); live.system.hp = { value: 20, max: 80 }; live.system.mp = { value: 5, max: 20 };
    const write = live.update;
    live.update = async data => { if (!("system.hp.value" in data)) return write(data); };
    foundry.applications.api.DialogV2.prompt = byTitle("");
    const logged = [], error = console.error;
    console.error = (...args) => logged.push(args[0]);
    try { await need(qs.semiQuickStart)(live, { learn: async () => [] }).catch(() => null); }
    finally { console.error = error; }
    eq(logged.includes("smt-rpg | Semi-Quick Start rollback"), true, "p.35 a refused undo of a failed step is logged");
  }
  // The dead stay dead (p.67): the step advances them without refilling HP and MP.
  {
    const live = liveActor(); live.system.hp = { value: 0, max: 50 }; live.system.mp = { value: 3, max: 20 }; live.system.deathAilment = true;
    foundry.applications.api.DialogV2.prompt = byTitle("");
    await need(qs.semiQuickStart)(live, { learn: async () => [] }).catch(() => null);
    eq([live.system.level, live.system.hp.value, live.system.mp.value], [11, 0, 3], "p.35 a dead character advances without recovering");
  }
  // A change made to the character while the dialogs were open is not overwritten.
  {
    const live = liveActor();
    foundry.applications.api.DialogV2.prompt = async options => {
      if (/QuickStart\.Title/.test(JSON.stringify(options?.window ?? {}))) { live.system.level = 2; live.system.strength = 10; return { strength: 0, magic: 2, vitality: 0, agility: 0, luck: 0 }; }
      return "";
    };
    warnings.length = 0;
    const out = await need(qs.semiQuickStart)(live, { learn: async () => [] }).catch(error => `threw ${error.message}`);
    eq([out, live.system.level, live.system.strength, warnings.includes("SMT.Optional.QuickStart.Changed")], [null, 2, 10, true], "p.35 a character changed during the step is not overwritten");
  }
  foundry.applications.api.DialogV2.prompt = async () => { const next = answers.shift(); return next === undefined ? null : next; };
}

// The extra-skill pickers (creation, every tenth level, Semi-Quick Start) offer only what
// the character can still learn: a known skill is left out unless it may be taken again.
{
  globalThis.CONFIG = { SMT };
  const cc = await import("../module/helpers/character-creation.mjs");
  const known = { items: [{ type: "skill", name: "Dia" }, { type: "skill", name: "Luck Smiles" }, { type: "consumable", name: "Agi" }] };
  eq(safe(cc.learnableExtraSkills, known, ["Dia", "Agi", "Luck Smiles", "Any 1 Talk Skill"]), ["Agi", "Luck Smiles", "Any 1 Talk Skill"],
    "a known skill is not offered again; a repeatable one and a talk choice still are");
  const src = readFileSync(new URL("../module/helpers/quick-start.mjs", import.meta.url), "utf8");
  eq(/learnableExtraSkills\(actor, /.test(src), true, "Semi-Quick Start filters its extra-skill list");
  const ccSrc = readFileSync(new URL("../module/helpers/character-creation.mjs", import.meta.url), "utf8");
  eq((ccSrc.match(/learnableExtraSkills\(actor, (?!names)/g) ?? []).length, 2, "creation and the tenth-level pick filter theirs");
}

// The creation flow and the sheet go through these helpers, behind their settings.
import { readFileSync } from "node:fs";
const creation = readFileSync(new URL("../module/helpers/character-creation.mjs", import.meta.url), "utf8");
eq(/demonCreationSources\(/.test(creation) && /easingLevelRestrictions/.test(creation), true, "creation builds the demon list through the easing helper");
const entry = readFileSync(new URL("../smt-rpg.mjs", import.meta.url), "utf8");
for (const key of ["semiQuickStart", "easingLevelRestrictions"]) {
  eq(new RegExp(`register\\("smt-rpg", "${key}"[\\s\\S]{0,240}default: false`).test(entry), true, `${key} is a world setting, off by default`);
}
console.log(`quick-start: ${passed} passed, ${failed} failed`);
process.exitCode = failed ? 1 : 0;

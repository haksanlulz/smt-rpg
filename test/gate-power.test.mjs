// Optional Gate Power guidelines (p.237, p.274) in the encounter group builder.
// `node test/gate-power.test.mjs` (exit 0 pass, 1 fail).
//
// p.274 prints six bands against an area's GP: GP-5 weak (up to twice the PCs when all
// are this weak), GP basic (equal to the PCs), GP+5(ish) mid-boss (1 or 2), GP+10(ish)
// boss (1 to 3 minions), GP+15-20(ish) powerful boss (no minions), GP+20 or more
// (never minions). The p.274 table alone sets the counts; p.237's looser guideline
// is not mixed in. Guidance only: the group is still built. With the setting off the builder is
// what p.277 alone gives (encounter-builder.test.mjs pins that).

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { SMT } from "../module/config.mjs";

globalThis.CONFIG = { SMT };
let settings = { gatePower: false };
const notices = { warn: [], info: [] };
globalThis.game = {
  user: { isGM: true }, actors: [], packs: new Map(),
  i18n: { localize: k => k, format: (k, d) => `${k}|${JSON.stringify(d)}` },
  settings: { get: (_s, k) => { if (!(k in settings)) throw new Error(`unregistered ${k}`); return settings[k]; } }
};
globalThis.ui = { notifications: { warn: m => notices.warn.push(m), info: m => notices.info.push(m) } };
globalThis.foundry = { utils: { escapeHTML: s => String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/"/g, "&quot;") },
  applications: { api: { DialogV2: {} } } };
globalThis.fetch = async () => ({ ok: false, status: 404 });

let gp = {};
try { gp = await import("../module/helpers/gate-power.mjs"); } catch (e) { console.error("gate-power.mjs:", e.message); }
const need = name => gp[name] ?? (() => { throw new Error(`${name} missing`); });

let passed = 0, failed = 0;
async function test(name, fn) {
  try { await fn(); passed++; } catch (e) { failed++; console.error(`FAIL ${name}: ${e.message}`); }
}

const ROOT = new URL("../", import.meta.url);
const read = path => readFileSync(new URL(path, ROOT), "utf8");

// ---------------------------------------------------------------- bands (p.274)
const expectedBand = offset => offset <= -5 ? "weak" : offset <= 0 ? "basic" : offset <= 7 ? "midBoss"
  : offset <= 12 ? "boss" : offset <= 19 ? "powerfulBoss" : "undefeatable";

await test("p.274 every level/GP pair falls in exactly the printed band", () => {
  const band = need("gatePowerBand");
  for (let g = 1; g <= 99; g++) for (let level = 1; level <= 99; level++) {
    assert.equal(band(level, g)?.key, expectedBand(level - g), `level ${level} at GP ${g}`);
  }
});
await test("p.274 the printed anchors sit in their own band", () => {
  const band = need("gatePowerBand");
  assert.equal(band(15, 20).key, "weak");        // GP-5
  assert.equal(band(20, 20).key, "basic");       // GP
  assert.equal(band(25, 20).key, "midBoss");     // GP+5
  assert.equal(band(30, 20).key, "boss");        // GP+10
  assert.equal(band(35, 20).key, "powerfulBoss"); // GP+15
  assert.equal(band(40, 20).key, "undefeatable"); // GP+20 or more
  assert.equal(band(NaN, 20), null);
});

// -------------------------------------------------------- counts against the party
await test("p.274 all-weak groups may reach twice the PCs and no further", () => {
  const warn = need("gatePowerWarnings");
  for (let pcs = 1; pcs <= 8; pcs++) for (let n = 1; n <= 3 * pcs; n++) {
    const w = warn(Array(n).fill(5), 20, pcs);
    assert.equal(w.length, n > 2 * pcs ? 1 : 0, `${n} weak vs ${pcs} PCs`);
    if (w.length) assert.deepEqual(w[0], { band: "weak", count: n, limit: 2 * pcs, kind: "count" });
  }
});
await test("p.274 basic foes, and weak foes mixed with them, come equal to the PCs", () => {
  const warn = need("gatePowerWarnings");
  for (let pcs = 1; pcs <= 8; pcs++) for (let basic = 1; basic <= pcs + 2; basic++) for (let weak = 0; weak <= 2; weak++) {
    const total = basic + weak;
    const w = warn([...Array(basic).fill(20), ...Array(weak).fill(10)], 20, pcs);
    assert.equal(w.length, total > pcs ? 1 : 0, `${basic} basic + ${weak} weak vs ${pcs} PCs`);
    if (w.length) assert.deepEqual(w[0], { band: weak ? "weak" : "basic", count: total, limit: pcs, kind: "count" });
  }
});
await test("p.274 mid-boss band: 1 or 2, whatever the party size", () => {
  const warn = need("gatePowerWarnings");
  for (let pcs = 1; pcs <= 8; pcs++) {
    const limit = 2;
    for (let n = 1; n <= 4; n++) {
      const w = warn(Array(n).fill(25), 20, pcs);
      assert.deepEqual(w, n > limit ? [{ band: "midBoss", count: n, limit, kind: "count" }] : [], `${n} mid-boss vs ${pcs} PCs`);
    }
  }
});
await test("p.274 a boss-band foe takes 1 to 3 minions; stronger ones none", () => {
  const warn = need("gatePowerWarnings");
  for (let minions = 0; minions <= 5; minions++) {
    const company = Array(minions).fill(18);
    assert.deepEqual(warn([30, ...company], 20, 6), minions > 3 ? [{ band: "boss", count: minions, limit: 3, kind: "minions" }] : []);
    for (const [level, key] of [[36, "powerfulBoss"], [45, "undefeatable"]]) {
      assert.deepEqual(warn([level, ...company], 20, 6), minions ? [{ band: key, count: minions, limit: 0, kind: "minions" }] : []);
    }
  }
  assert.deepEqual(warn([30, 31], 20, 4).filter(w => w.kind === "count"), [{ band: "boss", count: 2, limit: 1, kind: "count" }]);
});
await test("p.237 a party with a PC under level 10 is told the guidelines feel harder", () => {
  const low = need("lowLevelParty");
  for (let level = 1; level <= 20; level++) assert.equal(low([30, level]), level < 10);
});

// -------------------------------------------------------------- the scene's GP flag
function scene(value) {
  const s = { flags: { "smt-rpg": value === undefined ? {} : { gatePower: value } }, writes: [],
    getFlag(scope, key) { return this.flags[scope]?.[key]; },
    async setFlag(scope, key, v) { this.writes.push(["set", key, v]); this.flags[scope][key] = v; },
    async unsetFlag(scope, key) { this.writes.push(["unset", key]); delete this.flags[scope][key]; } };
  return s;
}
await test("a scene's GP is a positive whole number or nothing", () => {
  const read = need("sceneGatePower");
  assert.equal(read(scene(12)), 12);
  for (const bad of [undefined, 0, -3, 2.5, "12", null]) assert.equal(read(scene(bad)), null, String(bad));
  assert.equal(read(null), null);
});
await test("the builder's GP field writes the scene flag, and a cleared field removes it", async () => {
  const save = need("saveSceneGatePower");
  const s = scene(10);
  await save(s, "10"); assert.deepEqual(s.writes, []);
  await save(s, "14"); assert.deepEqual(s.writes.at(-1), ["set", "gatePower", 14]);
  await save(s, ""); assert.deepEqual(s.writes.at(-1), ["unset", "gatePower"]);
  await save(s, "abc"); assert.equal(s.writes.length, 2, "nothing to clear twice");
});

// ------------------------------------------------------------ the builder, end to end
const { showEncounterBuilder } = await import("../module/helpers/exploration-ui.mjs");
const party = [1, 2, 3, 4].map(i => ({ id: `pc${i}`, type: "human", name: `PC${i}`, hasPlayerOwner: true, effects: [], system: { level: 8 } }));
settings.partyState = { memberIds: party.map(p => p.id) };
const foe = (id, level) => ({ id, name: `Foe <${id}>`, type: "npc", hasPlayerOwner: false, system: { level, affinities: {}, drops: {} }, items: [],
  async clone() { return { from: id }; } });
game.actors = [...party, foe("a", 25), foe("b", 21)];
game.actors.get = id => game.actors.find(a => a.id === id);
let offered;
const run = async answer => {
  offered = null; notices.warn.length = 0; notices.info.length = 0;
  foundry.applications.api.DialogV2.prompt = async options => { offered = options; return answer; };
  return showEncounterBuilder();
};

await test("setting off: the dialog and the build are the p.277 builder alone", async () => {
  settings.gatePower = false;
  globalThis.canvas = { scene: scene(20) };
  const built = await run({ group: "weak", indices: [0] });
  assert.equal(built.length, 4);
  assert.ok(!/gatePower|GatePower/.test(offered.content), "no GP control");
  assert.ok(offered.content.includes(">Foe &lt;a> (25)</option>"), "labels unchanged");
  assert.equal(offered.render, undefined);
  assert.deepEqual(notices.warn, []);
});
await test("setting on: the GP field, banded labels, a warning, and the group still built", async () => {
  settings.gatePower = true;
  const s = scene(20);
  globalThis.canvas = { scene: s };
  const built = await run({ group: "weak", indices: [0], gatePower: "20" });
  assert.equal(built.length, 4, "guidance only: the group is created");
  assert.match(offered.content, /<input type="number" name="gatePower" min="1" step="1" value="20" \/>/);
  assert.match(offered.content, /SMT\.Optional\.GatePower\.Label/);
  assert.ok(offered.content.includes("Foe &lt;a> (25) SMT.Optional.GatePower.OptionBand|{&quot;offset&quot;:&quot;GP+5&quot;"), offered.content);
  assert.equal(typeof offered.render, "function");
  assert.equal(notices.warn.length, 1);
  assert.match(notices.warn[0], /WarnCount.*"count":4,"limit":2/);
  assert.match(notices.info[0], /LowLevel/, "the party is level 8 (p.237)");
});
await test("setting on: a GP typed in the dialog is saved and used for the warning", async () => {
  const s = scene(undefined);
  globalThis.canvas = { scene: s };
  await run({ group: "weak", indices: [1], gatePower: "30" });
  assert.deepEqual(s.writes, [["set", "gatePower", 30]]);
  assert.deepEqual(notices.warn, [], "4 level-21 foes at GP 30 are weak (GP-9) and within twice the PCs");
  assert.ok(!offered.content.includes("OptionBand"), "no GP yet when the dialog opened: plain labels");
});
await test("setting on, no viewed scene: no GP control and no warnings", async () => {
  globalThis.canvas = { scene: null };
  await run({ group: "weak", indices: [0] });
  assert.ok(!/gatePower/.test(offered.content));
  assert.deepEqual(notices.warn, []);
});

// -------------------------------------------------------------------- wiring
await test("the setting is a world boolean, off by default, shown in settings", () => {
  const src = read("smt-rpg.mjs");
  const block = src.slice(src.indexOf('register("smt-rpg", "gatePower"'), src.indexOf('register("smt-rpg", "bossList"'));
  assert.match(block, /scope: "world", config: true, type: Boolean, default: false/);
});
await test("every key the feature reads exists in lang", () => {
  const lang = JSON.parse(read("lang/en.json"));
  const keys = ["Setting", "SettingHint", "Label", "FieldHint", "OptionBand", "WarnCount", "WarnMinions", "LowLevel",
    ...SMT.gatePower.bands.map(b => `Band.${b.key}`), ...(SMT.gatePower.bandsP237 ?? []).map(b => `Band.${b.key}`)].map(k => `SMT.Optional.GatePower.${k}`);
  for (const k of keys) assert.ok(lang[k], k);
});

// Table ruling gatePowerGuide: p.237's own guideline as the other reading. Under GP:
// as the GM likes. GP to GP+10: about half the PCs. A boss near GP+10: 1 or 2 minions.
await test("gatePowerGuide p237: the p.237 counts replace the p.274 table", () => {
  assert.equal(SMT.rulings.gatePowerGuide?.default, "p274");
  const warn = need("gatePowerWarnings");
  const at = (offsets, pcs) => warn(offsets.map(o => 20 + o), 20, pcs).map(w => `${w.band}:${w.kind}:${w.count}/${w.limit}`);
  assert.deepEqual(at([0, 0, 0], 4), [], "p.274: three basic foes for four PCs");
  assert.deepEqual(at(Array(10).fill(-6), 2), ["weak:count:10/4"], "p.274: weak foes up to twice the PCs");
  assert.deepEqual(at([12, -6, -6, -6], 4), [], "p.274: a boss with three minions");
  settings["ruling-gatePowerGuide"] = "p237";
  try {
    assert.deepEqual(at([0, 0, 0], 4), ["strong:count:3/2"], "p.237: GP-level foes at about half the PCs");
    assert.deepEqual(at([0, 0, 0], 3), ["strong:count:3/2"], "p.237: half of three rounds up to two");
    assert.deepEqual(at(Array(10).fill(-6), 2), [], "p.237: under GP, as the GM likes");
    // The builder's candidates are never Boss-trait demons, and p.237 gives counts only
    // for non-boss foes up to GP+10: above it, nothing is counted and nothing is a boss.
    assert.deepEqual(at([12, -6, -6, -6], 4), [], "p.237: a non-boss above GP+10 has no printed count");
    assert.deepEqual(at([16, 16], 2), [], "p.237: no count for mighty foes");
    assert.notEqual(need("gatePowerBand")(32, 20)?.key, "boss", "p.237: a non-boss is never banded as a boss");
    assert.match(need("bandText")(20, 20), /Band\.strong/);
  } finally { delete settings["ruling-gatePowerGuide"]; }
});

await test("warnings name the page of the guideline in force", () => {
  const lang = JSON.parse(read("lang/en.json"));
  assert.match(lang["SMT.Optional.GatePower.WarnCount"], /\{page\}/);
  assert.match(lang["SMT.Optional.GatePower.WarnMinions"], /\{page\}/);
  notices.warn.length = 0;
  settings["ruling-gatePowerGuide"] = "p237";
  try { need("reportGatePower")([20, 20, 20], 20, 2, []); } finally { delete settings["ruling-gatePowerGuide"]; }
  assert.match(notices.warn.join(" "), /"page":"237"/);
});
console.log(`\nsmt-rpg gate-power tests: ${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);

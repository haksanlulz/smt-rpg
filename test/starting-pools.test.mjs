// A new actor starts with full HP and MP unless its data gives a current value, so a
// hand-made fiend with 40 max HP opens at 40, and an import or a duplicate keeps what
// it carries.
// `node test/starting-pools.test.mjs` (exit 0 pass, 1 fail).
import { readFileSync, existsSync } from "node:fs";

let passed = 0, failed = 0;
const ok = (c, label) => { if (c) passed++; else { failed++; console.log("  FAIL " + label); } };

const path = new URL("../module/helpers/starting-pools.mjs", import.meta.url);
ok(existsSync(path), "starting-pools helper exists");
if (existsSync(path)) {
  const { startingPools } = await import(path);
  const maxima = { hp: { value: 10, max: 40 }, mp: { value: 5, max: 22 } };

  const fresh = startingPools({ name: "Pixie", type: "demon" }, maxima);
  ok(fresh["system.hp.value"] === 40, "no HP given: starts at max HP");
  ok(fresh["system.mp.value"] === 22, "no MP given: starts at max MP");

  const empty = startingPools({ system: {} }, maxima);
  ok(empty["system.hp.value"] === 40 && empty["system.mp.value"] === 22, "an empty system object still fills both");

  const given = startingPools({ system: { hp: { value: 7 }, mp: { value: 0 } } }, maxima);
  ok(!("system.hp.value" in given), "a given HP is kept");
  ok(!("system.mp.value" in given), "a given MP of 0 is kept");

  const flat = startingPools({ "system.hp.value": 3 }, maxima);
  ok(!("system.hp.value" in flat) && flat["system.mp.value"] === 22, "a flat-key HP is kept, MP still fills");

  const unknown = startingPools({}, { hp: { value: 10 }, mp: { value: 5 } });
  ok(Object.keys(unknown).length === 0, "no derived max: nothing changes");
}

const actorSrc = readFileSync(new URL("../module/documents/actor.mjs", import.meta.url), "utf8");
const pre = actorSrc.slice(actorSrc.indexOf("async _preCreate("), actorSrc.indexOf("async _preCreate(") + 900);
ok(/startingPools\(data, this\.system\)/.test(pre), "Actor._preCreate applies the starting pools");

console.log(`starting-pools: ${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);

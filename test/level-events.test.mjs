import assert from "node:assert/strict";
import { parseLevelEvents } from "../module/importer/level-event-parse.mjs";
import { eventBand, skillEventChoice, rampageEffect } from "../module/helpers/level-event-rules.mjs";

let passed = 0;
const check = (name, fn) => { fn(); passed++; console.log(`PASS ${name}`); };
const table = Array.from({ length: 20 }, (_, i) => ({ min: i * 5 + 1, max: (i + 1) * 5,
  skills: [`spell${i}`, `spell${i}B`, i === 19 ? "(Affinity) Null" : `spell${i}C`],
  powered: [`area${i}`, `area${i}B`, i === 19 ? "(Affinity) Drain" : `area${i}C`] }));
table[19].skills[0] = "x"; table[19].skills[1] = "Anti-(Affinity)";
table[19].powered[1] = "(Affinity) Null";
const data = { changes: table, affinities: ["phys", "fire", "ice", "elec", "force", "light", "dark", "ruin", "nerve", "mind"] };
check("p91/93 every percentile face resolves exactly one inclusive band", () => {
  for (let roll = 1; roll <= 100; roll++) assert.equal(eventBand(table, roll), table[Math.floor((roll - 1) / 5)]);
  for (const roll of [0, 101, 1.5, NaN]) assert.equal(eventBand(table, roll), null);
});
check("p90 power-up keeps grade and uses post-power-up row", () => {
  assert.equal(skillEventChoice(data, "spell7B", "power").name, "area7B");
  assert.equal(skillEventChoice(data, "spell7B", "change", 11).name, "spell2B");
});
check("p90 blank change fails; random affinity uses d10 not percentile", () => {
  assert.equal(skillEventChoice(data, "spell0", "change", 97).name, null);
  assert.equal(skillEventChoice(data, "spell0B", "change", 97, 10).name, "Anti-Mind");
});
check("p90 affinity upgrade retains element; Anti only for drain-capable elements", () => {
  for (const element of data.affinities) {
    assert.equal(skillEventChoice(data, `Anti-${element}`, "power").name,
      data.affinities.indexOf(element) < 5 ? `Null ${element[0].toUpperCase()}${element.slice(1)}` : null);
  }
  assert.equal(skillEventChoice(data, "Null Fire", "power").name, "Fire Drain");
});
check("p92 closed effect grammar distinguishes self/allies/stat/ailment/no effect", () => {
  assert.deepEqual(rampageEffect("Fully recover HP & MP"), { kind: "recover", all: false });
  assert.deepEqual(rampageEffect("All allies fully recover HP & MP"), { kind: "recover", all: true });
  assert.deepEqual(rampageEffect("Increase Strength by 1"), { kind: "stat", stat: "strength" });
  assert.deepEqual(rampageEffect("You become Cursed"), { kind: "ailment", ailment: "curse" });
  assert.deepEqual(rampageEffect("You become Stunned"), { kind: "ailment", ailment: "stun" });
  assert.deepEqual(rampageEffect("You become Poisoned"), { kind: "ailment", ailment: "poison" });
  assert.deepEqual(rampageEffect("Nothing happens"), { kind: "none" });
  assert.equal(rampageEffect("Unrecognized prose"), null);
});
check("p91-93 incomplete import refuses every table before write", () => {
  assert.ok(parseLevelEvents({}).errs.length >= 4);
});
function syntheticPages() {
  const pages = { 93: [], 94: [], 95: [] };
  for (let i = 0; i < 20; i++) {
    const band = `${String(i * 5 + 1).padStart(2, "0")}-${String((i + 1) * 5 % 100).padStart(2, "0")}`;
    pages[93].push([75, 122 + i * 15, band], [122, 122 + i * 15, `Gift${i}`], [309, 122 + i * 15, band], [356, 122 + i * 15, `Rare${i}`]);
    const y = 62 + i * 31;
    pages[95].push([88, y, band]);
    for (let grade = 0; grade < 3; grade++) {
      pages[95].push([241 + grade * 80, y, `Skill${i}-${grade}`], [241 + grade * 80, y + 16, `Power${i}-${grade}`]);
    }
  }
  ["Phys", "Fire", "Ice", "Elec", "Force", "Light", "Dark", "Ruin", "Nerve", "Mind"].forEach((value, i) => pages[93].push([356, 500 + i * 15, value]));
  for (let c = 0; c < 2; c++) for (let i = 0; i < 12; i++) {
    const x = c ? 342.6 : 122, y = 102 + i * 45;
    pages[94].push([x - 50, y + 8, `Mag${c}-${i}`], [x, y, "1-9"], [x + 35, y, "Fully recover HP & MP"],
      [x, y + 15, "10"], [x + 35, y + 15, "Increase Strength by 1"]);
  }
  pages[95].push([498, 62 + 19 * 31 + 22, "093"]);
  return pages;
}
check("p91-93 columns, every row, last skill cell and footer boundary", () => {
  const result = parseLevelEvents(syntheticPages());
  assert.deepEqual(result.errs, []);
  assert.equal(result.options.gifts.b[19].name, "Rare19");
  assert.equal(result.options.rampages["Mag1-11"][1].effect.stat, "strength");
  assert.equal(result.options.changes[19].powered[2], "Power19-2");
  assert.equal(result.options.affinities[9], "mind");
});
check("a shifted range or unreadable effect refuses import, never fills a guess", () => {
  const overlap = syntheticPages(); overlap[93][0][2] = "02-06";
  assert.ok(parseLevelEvents(overlap).errs.some(err => err.includes("range")));
  const corrupt = syntheticPages(); corrupt[94][2][2] = "Unknown effect";
  assert.ok(parseLevelEvents(corrupt).errs.some(err => err.includes("effect")));
});
console.log(`${passed} passed, 0 failed`);

import { fileURLToPath } from "node:url";
import assert from "node:assert/strict";
import fs from "node:fs";
import { execFileSync } from "node:child_process";
import { SMT } from "../module/config.mjs";
globalThis.CONFIG = { SMT };
const { crossClanFusion } = await import("../module/helpers/fusion.mjs");
let passed = 0;
const eq = (a, b) => { assert.deepEqual(a, b); passed++; };
const { clanOrder, chart } = SMT.fusion.cursedChart;
eq(clanOrder.length, 29);
eq(Object.values(chart).reduce((n, row) => n + Object.keys(row).length, 0), 297);
for (const a of clanOrder) for (const b of clanOrder) {
  const result = crossClanFusion(a, b, {cursed: true});
  eq(result, crossClanFusion(b, a, {cursed: true}));
  eq(result === null || clanOrder.includes(result), true);
}
// Independently read visual page anchors (p.83), spanning both corners and middle.
eq(crossClanFusion("deity", "kishin", {cursed: true}), "vile");
eq(crossClanFusion("deity", "genma", {cursed: true}), "tyrant");
eq(crossClanFusion("brute", "femme", {cursed: true}), "haunt");
eq(crossClanFusion("avatar", "raptor", {cursed: true}), "wilder");
eq(crossClanFusion("av ian", "raptor", {cursed: true}), null);
// Parity with the first printing (its page frame); kept beside the current one.
const pdf = new URL("../Shin_Megami_Tensei_The_Roleplaying_Game_Tokyo_Conception_v1.0.pdf", import.meta.url);
if (fs.existsSync(pdf)) {
  // Optional local source parity. No licensed text is written to the repository.
  let raw;
  try { raw = execFileSync("pdftotext", ["-f", "86", "-l", "86", "-layout", fileURLToPath(pdf), "-"], {encoding: "utf8", stdio: ["ignore", "pipe", "ignore"]}); }
  catch (err) {
    if (err.code !== "ENOENT") throw err;
    console.log("cursed-chart: local PDF parity skipped (pdftotext unavailable)");
  }
  if (raw) {
    const aliases = {Vile: "vile", Foul: "foul", Nigh: "night", Wild: "wilder", Haun: "haunt", Tyra: "tyrant"};
    for (let i = 0; i < clanOrder.length; i++) {
      const row = raw.match(new RegExp(`^\\s*${clanOrder[i]}\\s+(.+)$`, "mi"))[1].trim().split(/\s+/);
      eq(row.length, clanOrder.length - i);
      for (let j = 0; j < row.length; j++) eq(crossClanFusion(clanOrder[i], clanOrder[i+j], {cursed: true}), aliases[row[j]] ?? null);
    }
  }
}
console.log(`cursed-chart: ${passed} passed, 0 failed`);

// Runs every `test/*.test.mjs` suite: `node test/run-tests.mjs` (exit 0 pass, 1 fail).
//
// Each suite is a standalone script that exits 0 on success, so each runs as a
// child process and is judged by its exit code.

import { readdirSync } from "node:fs";
import { join, dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "node:child_process";

const TEST_DIR = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(TEST_DIR, "..");

// The run fails when fewer suites are found than this, so a broken discovery
// cannot pass. Raise it when suites are added.
const MIN_SUITES = 140;

const suites = readdirSync(TEST_DIR).filter(f => f.endsWith(".test.mjs")).sort();

console.log(`smt-rpg test suites discovered: ${suites.length}`);
for (const s of suites) console.log(`  - test/${s}`);

if (suites.length < MIN_SUITES) {
  console.log(`\nFAIL: discovered ${suites.length} suite(s), floor is ${MIN_SUITES}.`);
  console.log("Check that the test folder is intact.");
  process.exit(1);
}

let failedSuites = 0;
const results = [];

for (const s of suites) {
  const r = spawnSync(process.execPath, [join(TEST_DIR, s)], { cwd: ROOT, encoding: "utf8" });
  const out = `${r.stdout ?? ""}${r.stderr ?? ""}`.trim();
  const summary = out.split("\n").find(l => /\d+ passed, \d+ failed/.test(l))?.trim() ?? "(no summary line)";
  const ok = r.status === 0;
  if (!ok) failedSuites++;
  const skipped = /SKIPPED/.test(out);
  results.push({ suite: `test/${s}`, ok, summary, out, skipped });
}

console.log("\nSuite                             Result");
console.log("--------------------------------- ------");
for (const r of results) {
  console.log(`${r.suite.padEnd(33)} ${r.ok ? "PASS" : "FAIL"}   ${r.summary}${r.skipped ? " (rulebook checks skipped)" : ""}`);
}
const skippedCount = results.filter(r => r.skipped).length;
if (skippedCount) console.log(`\n${skippedCount} suite(s) skipped their checks against the rulebook tables, which are local to each install.`);

if (failedSuites) {
  for (const r of results.filter(x => !x.ok)) {
    console.log(`\n--- ${r.suite} ---\n${r.out}`);
  }
  console.log(`\n${failedSuites} of ${suites.length} suite(s) failed.`);
  process.exit(1);
}

console.log(`\nAll ${suites.length} suites passed.`);
process.exit(0);

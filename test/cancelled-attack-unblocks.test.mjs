// A cancelled attack is finished: it no longer holds its attacker's actions or grid
// moves, and its card offers no "continue". Seen live: after a pending strike was
// cancelled, every later skill from that character warned "Resolve this part's
// attacks..." with nothing left to resolve.
// `node test/cancelled-attack-unblocks.test.mjs` (exit 0 pass, 1 fail).
import { readFileSync, existsSync } from "node:fs";

let passed = 0, failed = 0;
const ok = (c, label) => { if (c) passed++; else { failed++; console.log("  FAIL " + label); } };

const path = new URL("../module/helpers/attack-state.mjs", import.meta.url);
ok(existsSync(path), "attack-state helper exists");
if (existsSync(path)) {
  const { attackInFlight } = await import(path);
  for (const deferred of [undefined, false, true]) for (const cancelled of [undefined, false, true])
    for (const done of [undefined, false, true]) for (const resolved of [false, true]) {
      const check = { deferred, cancelled, resolved, sequence: done === undefined ? undefined : { done } };
      const want = deferred === true && cancelled !== true && done !== true;
      ok(attackInFlight(check) === want, `in flight=${want} for ${JSON.stringify(check)}`);
    }
  ok(attackInFlight(null) === false && attackInFlight(undefined) === false, "no check is not in flight");
}

const read = p => readFileSync(new URL(p, import.meta.url), "utf8");
for (const file of ["../module/documents/actor.mjs", "../module/helpers/tactical-grid.mjs", "../module/helpers/combat-sequence.mjs"]) {
  const src = read(file);
  ok(!/deferred\s*&&\s*!\s*\w+\.sequence\?\.done/.test(src) && !/deferred\s*&&\s*\w+\.resolved\s*&&\s*!\s*\w+\.sequence\?\.done/.test(src),
    `${file.split("/").pop()}: in-flight test goes through attackInFlight`);
}
const seq = read("../module/helpers/combat-sequence.mjs");
const cancel = seq.slice(seq.indexOf("export async function cancelPendingAttack"), seq.indexOf("export function registerCombatSequenceControls"));
ok(/cancelled: true[^;]{0,160}sequence:[^;]{0,60}done: true/.test(cancel), "cancelling marks the sequence done");

console.log(`cancelled-attack-unblocks: ${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);

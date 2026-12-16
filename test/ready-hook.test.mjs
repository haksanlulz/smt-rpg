// World start: the negotiation hooks and the GM relay are registered before the
// recovery steps for attacks left open, and each recovery step logs its own failure
// so the rest of the start still runs. A GM's import refreshes every client's demon
// and Magatama caches.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const entry = readFileSync(new URL("../smt-rpg.mjs", import.meta.url), "utf8");
let passed = 0, failed = 0;
function check(name, run) {
  try { run(); passed++; } catch (error) { failed++; console.error(`${name}: ${error.message}`); }
}

const start = entry.indexOf('Hooks.once("ready"');
const ready = entry.slice(start, entry.indexOf("\n});", start));

check("the ready hook is found", () => assert.ok(start >= 0 && ready.length > 0));
check("negotiation hooks and the relay are registered before recovery", () => {
  const first = Math.min(ready.indexOf("refreshSequenceControls()"), ready.indexOf("_endSettledCombats()"));
  assert.ok(ready.indexOf("registerNegotiationHooks()") >= 0 && ready.indexOf("registerNegotiationHooks()") < first);
  assert.ok(ready.indexOf("registerRelay()") >= 0 && ready.indexOf("registerRelay()") < first);
});
for (const step of ["refreshSequenceControls", "_endSettledCombats"]) {
  check(`${step} runs in its own try/catch that logs the error`, () => {
    assert.match(ready, new RegExp(`try \\{\\s*await ${step}\\(\\);\\s*\\} catch \\((\\w+)\\) \\{\\s*console\\.error\\([^)]*\\1\\)`));
  });
}
check("the world packs and onboarding follow recovery", () => {
  assert.ok(ready.indexOf("ensureWorldPacks()") > ready.indexOf("_endSettledCombats()"));
});

const at = entry.indexOf('register("smt-rpg", "characterOptions"');
const options = entry.slice(at, entry.indexOf("} });", at));
check("an import refreshes the demon and Magatama caches on every client", () => {
  assert.match(options, /onChange/);
  assert.match(options, /loadDemonStats\(\{ refresh: true \}\)/);
  assert.match(options, /loadMagatamaStats\(\{ refresh: true \}\)/);
});

console.log(`Ready hook: ${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);

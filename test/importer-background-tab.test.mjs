// The importer keeps going while its browser tab is in the background. Seen live: a
// re-import sat at "Verifying..." until the tab was shown again, because each status
// update waited for an animation frame, which browsers stop sending to hidden tabs.
// Waiting on a frame is fine only when a timer can settle the same wait.
// `node test/importer-background-tab.test.mjs` (exit 0 pass, 1 fail).
import { readFileSync, readdirSync } from "node:fs";

let passed = 0, failed = 0;
const ok = (c, label) => { if (c) passed++; else { failed++; console.log("  FAIL " + label); } };
const dir = new URL("../module/importer/", import.meta.url);
for (const name of readdirSync(dir).filter(f => f.endsWith(".mjs"))) {
  const lines = readFileSync(new URL(name, dir), "utf8").split(/\r?\n/).map(l => l.replace(/\/\/.*$/, ""));
  lines.forEach((line, i) => {
    if (line.includes("requestAnimationFrame")) ok(/setTimeout\(/.test(line), `${name}:${i + 1}: an animation-frame wait also settles on a timer`);
  });
}
console.log(`importer-background-tab: ${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);

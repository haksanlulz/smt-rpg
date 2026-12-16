// Active Effect change rows: v14 uses string `type`, v13 the numeric `mode`.
// CONST.ACTIVE_EFFECT_MODES is deprecated in v14 (removed in v16), so no module reads it.
import { fileURLToPath } from "node:url";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { SMT } from "../module/config.mjs";

globalThis.CONFIG = { SMT };
if (typeof Math.clamp !== "function") Math.clamp = (v, lo, hi) => Math.min(Math.max(v, lo), hi);

let passed = 0, failed = 0;
const failures = [];
const ok = (cond, label) => { if (cond) passed++; else { failed++; failures.push(label); } };

function walk(dir) {
  return readdirSync(dir).flatMap(n => {
    const p = join(dir, n);
    return statSync(p).isDirectory() ? walk(p) : p.endsWith(".mjs") ? [p] : [];
  });
}
const root = fileURLToPath(new URL("..", import.meta.url));
for (const file of [join(root, "smt-rpg.mjs"), ...walk(join(root, "module"))]) {
  const src = readFileSync(file, "utf8");
  ok(!/ACTIVE_EFFECT_MODES/.test(src), `no deprecated ACTIVE_EFFECT_MODES in ${file}`);
}

const mod = await import("../module/helpers/effects.mjs");
ok(typeof mod.addChange === "function", "effects.mjs exports addChange");
if (typeof mod.addChange === "function") {
  for (const generation of [13, 14, 15]) {
    globalThis.game = { release: { generation } };
    for (const value of [5, -3, 0, 20]) {
      const row = mod.addChange("system.buffs.resist", value);
      ok(row.key === "system.buffs.resist" && row.value === String(value), `key and value kept (v${generation}, ${value})`);
      if (generation >= 14) ok(row.type === "add" && !("mode" in row), `v${generation} uses type "add"`);
      else ok(row.mode === 2 && !("type" in row), `v${generation} uses numeric ADD mode`);
    }
  }
}

console.log(`effect-change-shape: ${passed} passed, ${failed} failed`);
if (failed) { for (const f of failures) console.log("  FAIL " + f); process.exit(1); }

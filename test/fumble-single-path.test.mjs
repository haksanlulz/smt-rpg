// A fumbled attack (p.58, p.64) resolves in one place, the attack sequence in
// combat-sequence.mjs. The item document carries no second copy, and every Fumble
// text in the language file is one the code shows.
import assert from "node:assert/strict";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("..", import.meta.url));
const read = path => readFileSync(join(root, path), "utf8");
let passed = 0, failed = 0;
function check(name, run) {
  try { run(); passed++; } catch (error) { failed++; console.error(`${name}: ${error.message}`); }
}

check("the attack sequence resolves a fumble on the user's side", () => {
  assert.match(read("module/helpers/combat-sequence.mjs"), /fumbleVictims\(/);
});
check("the item document has no fumble resolver of its own", () => {
  assert.ok(!/_resolveFumbledAttack|fumbleVictims/.test(read("module/documents/item.mjs")), "item.mjs resolves a fumble itself");
});

const sources = [];
const walk = dir => { for (const name of readdirSync(dir)) {
  const p = join(dir, name);
  if (statSync(p).isDirectory()) walk(p); else if (/\.(mjs|hbs)$/.test(p)) sources.push(readFileSync(p, "utf8"));
} };
walk(join(root, "module")); walk(join(root, "templates")); sources.push(read("smt-rpg.mjs"));
const code = sources.join("\n");
const keys = Object.keys(JSON.parse(read("lang/en.json"))).filter(k => k.startsWith("SMT.Fumble."));
check("the Fumble keys are found", () => assert.ok(keys.length > 0));
for (const key of keys) {
  check(`${key} is shown by the code`, () => assert.ok(new RegExp(`["'\`]${key.replace(/\./g, "\\.")}["'\`]`).test(code)));
}

console.log(`Fumble single path: ${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);

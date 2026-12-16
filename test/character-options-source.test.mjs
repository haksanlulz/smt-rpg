// Book data comes only from the browser import, saved in the world (the
// characterOptions setting and the world packs). A release ships no data-local folder
// and the system never asks for one: a fresh install logged four 404s on every world
// load while it did.
import assert from "node:assert/strict";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
const root = fileURLToPath(new URL("..", import.meta.url));
const files = [];
const walk = dir => { for (const name of readdirSync(dir)) { const p = join(dir, name); if (statSync(p).isDirectory()) walk(p); else if (p.endsWith(".mjs")) files.push(p); } };
walk(join(root, "module")); files.push(join(root, "smt-rpg.mjs"));
const asking = files.filter(f => /systems\/smt-rpg\/data-local/.test(readFileSync(f, "utf8")));
assert.deepEqual(asking, [], "no runtime module asks for data-local files");
assert.ok(files.length > 50, "the sweep read the modules");
console.log("Character options source: 2 checks passed");

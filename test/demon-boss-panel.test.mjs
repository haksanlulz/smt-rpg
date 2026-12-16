// The demon sheet carries the same Boss panel as the NPC sheet.
// `node test/demon-boss-panel.test.mjs` (exit 0 pass, 1 fail).
//
// A Boss demon gets the Boss HP/MP List figures in derived data (pp.124-125), but its
// sheet had no Boss toggle, no list figures and no row picker: only the NPC sheet did.

import { readFileSync, existsSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
let passed = 0, failed = 0;
const ok = (cond, label) => { if (cond) passed++; else { failed++; console.log(`  FAIL ${label}`); } };
const read = p => readFileSync(join(ROOT, p), "utf8");

const partialPath = "templates/actor/partials/boss-list.hbs";
ok(existsSync(join(ROOT, partialPath)), "one shared partial holds the Boss list block");
const partial = existsSync(join(ROOT, partialPath)) ? read(partialPath) : "";
ok(/system\.bossListRow/.test(partial) && /flags\.smt-rpg\.bossListLocation/.test(partial), "the partial shows the list figures and the row picker");
ok(/<label for="\{\{rootId\}\}-boss-list-location"/.test(partial), "the row picker has a label");

const npc = read("templates/actor/npc-sheet.hbs");
ok(/\{\{> "systems\/smt-rpg\/templates\/actor\/partials\/boss-list\.hbs"\}\}/.test(npc), "the NPC sheet uses the shared partial");
ok(!/name="flags\.smt-rpg\.bossListLocation"/.test(npc), "the NPC sheet no longer carries its own copy");

const sheet = read("templates/actor/actor-sheet.hbs");
const panel = sheet.match(/\{\{#if bossPanel\}\}([\s\S]*?)\{\{\/if\}\}\s*<!-- boss-panel -->/);
ok(!!panel, "the actor sheet has a Boss panel gated by bossPanel");
if (panel) {
  ok(/name="system\.isBoss"/.test(panel[1]), "the panel toggles the Boss trait");
  ok(/\{\{> "systems\/smt-rpg\/templates\/actor\/partials\/boss-list\.hbs"\}\}/.test(panel[1]), "the panel shows the shared Boss list block");
}

const js = read("module/sheets/actor-sheet.mjs");
ok(/bossPanel:\s*game\.user\.isGM && this\.document\.type === "demon"/.test(js), "only the GM sees the panel, and only on a demon");

const main = read("smt-rpg.mjs");
ok(main.includes('"systems/smt-rpg/templates/actor/partials/boss-list.hbs"'), "the partial is preloaded");

console.log(`demon-boss-panel: ${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);

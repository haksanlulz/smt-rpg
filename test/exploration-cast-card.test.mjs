// Casting Estoma, Riberama, Liftoma or Lightoma tells the table. Seen live: the skill
// spent its MP and set the effect, and the chat said nothing.
// `node test/exploration-cast-card.test.mjs` (exit 0 pass, 1 fail).
import { readFileSync } from "node:fs";
import { SMT } from "../module/config.mjs";
globalThis.CONFIG = { SMT };
const strings = JSON.parse(readFileSync(new URL("../lang/en.json", import.meta.url), "utf8"));
const fill = (key, data = {}) => (strings[key] ?? key).replace(/\{(\w+)\}/g, (_m, k) => String(data[k] ?? `{${k}}`));
const posted = [];
globalThis.game = { i18n: { localize: k => strings[k] ?? k, format: fill } };
globalThis.foundry = { utils: { escapeHTML: s => String(s) } };
globalThis.ChatMessage = { getSpeaker: () => ({}), create: async data => { posted.push(data); return data; } };

let passed = 0, failed = 0;
const ok = (c, label) => { if (c) passed++; else { failed++; console.log("  FAIL " + label); } };

const mod = await import("../module/helpers/exploration-effects.mjs");
ok(typeof mod.announceExplorationEffect === "function", "announceExplorationEffect exists");
if (typeof mod.announceExplorationEffect === "function") {
  const actor = { id: "a", name: "Zone Human", effects: [] };
  for (const [kind, skill] of [["estoma", "Estoma"], ["riberama", "Riberama"], ["liftoma", "Liftoma"], ["lightoma", "Lightoma"]]) {
    posted.length = 0;
    await mod.announceExplorationEffect(actor, skill, kind);
    const text = posted[0]?.content ?? "";
    ok(posted.length === 1, `${kind}: one card`);
    ok(text.includes("Zone Human") && text.includes(skill), `${kind}: names caster and skill`);
    ok(text.includes(strings[SMT.itemSpecialEffects[kind]]), `${kind}: states the effect`);
    ok(!/\{\w+\}/.test(text), `${kind}: no unfilled placeholder`);
  }
  posted.length = 0;
  await mod.announceExplorationEffect({ name: "x" }, "Agi", "fire");
  ok(posted.length === 0, "non-exploration kind posts nothing");
}

const item = readFileSync(new URL("../module/documents/item.mjs", import.meta.url), "utf8");
const at = item.indexOf('const exploration = ["estoma", "riberama", "liftoma", "lightoma"]');
ok(at > 0 && /announceExplorationEffect\(actor, this\.name, exploration\)/.test(item.slice(at, at + 500)), "skill path announces the cast");

console.log(`exploration-cast-card: ${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);

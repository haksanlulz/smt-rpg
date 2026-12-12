// The Fate settle prompt names whose roll it is, and a roll with no TN (an ailment or
// zone chance) shows no TN placeholder. Seen live: "rolled 34, TN —. ." with no name.
// `node test/fate-prompt-text.test.mjs` (exit 0 pass, 1 fail).
import { SMT } from "../module/config.mjs";
globalThis.CONFIG = { SMT };
Math.clamp ??= (x, a, b) => Math.max(a, Math.min(b, x));

const strings = JSON.parse((await import("node:fs")).readFileSync(new URL("../lang/en.json", import.meta.url), "utf8"));
const fill = (key, data = {}) => (strings[key] ?? key).replace(/\{(\w+)\}/g, (_m, k) => String(data[k] ?? `{${k}}`));
let seen = [];
globalThis.game = { combat: null, user: { isGM: true }, settings: { get: () => ({ memberIds: [] }) },
  i18n: { localize: k => strings[k] ?? k, format: fill } };
globalThis.foundry = { utils: { escapeHTML: s => String(s) },
  applications: { api: { DialogV2: { wait: async opts => { seen.push(opts.content); return "accept"; } } } } };

const { settleFateRoll } = await import("../module/helpers/fate.mjs");
let passed = 0, failed = 0;
const ok = (c, label) => { if (c) passed++; else { failed++; console.log("  FAIL " + label); } };

const pc = { id: "a", name: "Walk Human", type: "human", hasPlayerOwner: true, items: [], effects: [],
  system: { fatePoints: { value: 3 }, curseAilment: false, deathAilment: false, hp: { value: 10 } } };

for (const result of [1, 34, 100]) {
  seen = [];
  await settleFateRoll(pc, { total: result }, { label: fill("SMT.Combat.AilmentFate", { rate: 20 }) });
  const text = seen[0] ?? "";
  ok(text.includes("Walk Human"), `no-TN prompt names the actor (${result})`);
  ok(!/TN\s*[—-]/.test(text) && !/\.\s*\./.test(text), `no-TN prompt has no TN placeholder or doubled stop (${result})`);
  ok(text.includes(String(result)), `no-TN prompt shows the roll (${result})`);

  seen = [];
  await settleFateRoll(pc, { total: result }, { label: "Dodge TN", tn: 40 });
  const withTn = seen[0] ?? "";
  ok(withTn.includes("Walk Human") && withTn.includes("40"), `TN prompt names the actor and its TN (${result})`);
  ok(!/[.!]\s*\./.test(withTn), `TN prompt has no doubled stop after the outcome (${result})`);
}

console.log(`fate-prompt-text: ${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);

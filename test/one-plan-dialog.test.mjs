// An attacker has one attack-plan dialog open at a time. A second Strike or skill click
// while the first dialog waits is ignored; once that dialog closes, the next click asks
// again. Another attacker's dialog is its own.
// `node test/one-plan-dialog.test.mjs` (exit 0 pass, 1 fail).
import { SMT } from "../module/config.mjs";

globalThis.CONFIG = { SMT, sounds: {} };
Math.clamp ??= (x, a, b) => Math.max(a, Math.min(b, x));
let opened = 0;
const pending = [];
globalThis.game = { actors: new Map(), combat: null, user: { isGM: true, targets: new Set() },
  users: Object.assign([], { activeGM: null }),
  settings: { get: (_s, k) => k === "partyState" ? { memberIds: [], cards: [] } : "two" },
  i18n: { localize: x => x, format: x => x } };
globalThis.ui = { notifications: { info() {}, warn() {} } };
globalThis.foundry = { utils: { deepClone: structuredClone, escapeHTML: s => String(s) },
  applications: { api: { DialogV2: { prompt: () => { opened++; return new Promise(r => pending.push(r)); } } } } };

const { askAttackPlan } = await import("../module/helpers/combat-sequence.mjs");

let passed = 0, failed = 0;
const ok = (c, label) => { if (c) passed++; else { failed++; console.log("  FAIL " + label); } };

const fiend = id => ({ id, uuid: "Actor." + id, name: id, type: "fiend", items: [], effects: [],
  system: { isBoss: false, fatePoints: { value: 5 } }, getFlag: () => undefined });
const a = fiend("a"), b = fiend("b");
const pick = { points: 0, direction: "raise", parts: 1 };

const first = askAttackPlan(a, 80, { label: "Strike" });
const secondP = askAttackPlan(a, 80, { label: "Strike" });
ok(opened === 1, `second click while the first dialog waits opens nothing (opened ${opened})`);
if (opened > 1) { pending.splice(1).forEach(r => r(null)); opened = 1; }
ok(await secondP === null, "second click comes back as no plan");

const other = askAttackPlan(b, 80, { label: "Strike" });
ok(opened === 2, "another attacker opens its own dialog");

pending[0](pick);
ok((await first)?.parts === 1, "the first dialog's plan comes through");
pending[1](pick);
await other;

const again = askAttackPlan(a, 80, { label: "Strike" });
ok(opened === 3, "after the dialog closes, the next click asks again");
pending[2](null);
ok(await again === null, "a dismissed dialog gives no plan");

const afterDismiss = askAttackPlan(a, 80, { label: "Strike" });
ok(opened === 4, "a dismissed dialog frees the attacker too");
pending[3](pick);
await afterDismiss;

console.log(`one-plan-dialog: ${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);

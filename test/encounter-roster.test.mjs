// The encounter check rolls for the party roster's characters in the fight (p.70). An
// empty roster sends the GM to the Party window; a roster with nobody in the fight says
// the fight holds no player characters.
// `node test/encounter-roster.test.mjs` (exit 0 pass, 1 fail).
import { SMT } from "../module/config.mjs";

globalThis.CONFIG = { SMT };
Math.clamp ??= (x, a, b) => Math.max(a, Math.min(b, x));
let roster = [];
const warned = [];
globalThis.game = { actors: new Map(), user: { isGM: true },
  settings: { get: (_s, k) => k === "partyState" ? { memberIds: roster, cards: [] } : undefined },
  i18n: { localize: x => x, format: x => x } };
globalThis.ui = { notifications: { warn: m => warned.push(m), info() {} } };

const { runEncounterCheck } = await import("../module/helpers/encounter.mjs");

let passed = 0, failed = 0;
const ok = (c, label) => { if (c) passed++; else { failed++; console.log("  FAIL " + label); } };

const chloe = { id: "chloe", name: "Chloe", system: { luckTN: 30 } };
game.actors.set(chloe.id, chloe);
const pixie = { id: "pixie", name: "Pixie", system: { luckTN: 20 } };
const combat = { combatants: [{ actor: pixie }] };

roster = [];
ok(await runEncounterCheck(combat) === null, "empty roster: no check");
ok(warned.at(-1) === "SMT.Encounter.NoRoster", `empty roster: points at the Party window (got ${warned.at(-1)})`);

roster = ["chloe"];
ok(await runEncounterCheck(combat) === null, "roster nobody in the fight: no check");
ok(warned.at(-1) === "SMT.Encounter.NoPCs", `roster nobody in the fight: no player characters (got ${warned.at(-1)})`);

const en = JSON.parse((await import("node:fs")).readFileSync(new URL("../lang/en.json", import.meta.url), "utf8"));
ok(typeof en["SMT.Encounter.NoRoster"] === "string" && /Party/.test(en["SMT.Encounter.NoRoster"]),
  "NoRoster text names the Party window");

console.log(`encounter-roster: ${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);

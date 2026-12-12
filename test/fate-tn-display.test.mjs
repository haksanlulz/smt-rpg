// A Fate Point can lower a TN under 0. Cards and prompts show such a TN as 0%,
// never a negative percentage (seen live: "15 / -5%"), and the stored TN keeps its
// sign so a later raise undoes the lower. `node test/fate-tn-display.test.mjs`.
import { readFileSync } from "node:fs";
import { SMT } from "../module/config.mjs";
globalThis.CONFIG = { SMT };

const strings = JSON.parse(readFileSync(new URL("../lang/en.json", import.meta.url), "utf8"));
const fill = (key, data = {}) => (strings[key] ?? key).replace(/\{(\w+)\}/g, (_m, k) => String(data[k] ?? `{${k}}`));
let seen = [];
globalThis.game = { combat: null, user: { isGM: true }, settings: { get: () => ({ memberIds: [] }) },
  i18n: { localize: k => strings[k] ?? k, format: fill } };
globalThis.foundry = { utils: { escapeHTML: s => String(s) },
  applications: { api: { DialogV2: { wait: async opts => { seen.push(opts.content); return seen.length === 1 ? "lower" : "accept"; } } } } };

const { displayTn, evaluatePercentile } = await import("../module/helpers/checks.mjs");
const { settleFateRoll, fateShiftedTn } = await import("../module/helpers/fate.mjs");
let passed = 0, failed = 0;
const ok = (c, label) => { if (c) passed++; else { failed++; console.log("  FAIL " + label); } };

// Sweep: every TN a run of lowers and raises can reach.
for (let tn = -200; tn <= 300; tn++) {
  const shown = displayTn(tn);
  ok(shown >= 0, `shown TN ${shown} for ${tn} is not negative`);
  if (tn >= 0) ok(shown === tn, `TN ${tn} shows unchanged`);
  // A TN under 0 decides every roll the way 0 does, so showing 0 is honest.
  if (tn < 0) for (const r of [1, 2, 50, 95, 96, 100])
    ok(evaluatePercentile(r, tn).outcomeKey === evaluatePercentile(r, 0).outcomeKey, `roll ${r} at TN ${tn} reads as TN 0`);
}
ok(fateShiftedTn(fateShiftedTn(15, "lower"), "raise") === 15, "a raise after a lower restores the TN");

// The settle prompt after a lower past 0.
const pc = { id: "a", name: "Walk Human", type: "human", hasPlayerOwner: true, items: [], effects: [],
  system: { fatePoints: { value: 3 }, curseAilment: false, deathAilment: false, hp: { value: 10 } },
  async update(u) { this.system.fatePoints.value = u["system.fatePoints.value"]; } };
seen = [];
const settled = await settleFateRoll(pc, { total: 40 }, { label: "Dodge", tn: 15 });
ok(settled.tn === -5, "the stored TN keeps its sign");
ok(seen.length === 2 && !/-\d+%/.test(seen[1]) && seen[1].includes("TN 0%"), "the prompt after a lower shows 0%, not a negative TN");

// Every card that prints a TN goes through displayTn.
const src = p => readFileSync(new URL("../" + p, import.meta.url), "utf8");
ok(/tn: displayTn\(tn\), outcome, cssClass, fumbleNote/.test(src("module/documents/actor.mjs")), "check card TN is clamped");
ok((src("module/helpers/combat.mjs").match(/tn: displayTn\((currentTN|newTN)\)/g) ?? []).length === 2, "reroll and TN-change cards are clamped");
ok(/tn: displayTn\(tn\),\s*roll: result/.test(src("module/helpers/effects.mjs")), "ailment save card is clamped");
ok(/checkTn: displayTn\(check\?\.tn\)/.test(src("module/helpers/negotiation.mjs")) && src("templates/chat/negotiation.hbs").includes("{{checkTn}}%")
  && !src("templates/chat/negotiation.hbs").includes("{{check.tn}}"), "negotiation card is clamped");

console.log(`${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);

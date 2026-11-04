// Synthetic table geometry, not redistributed rulebook rows. The local corpus leg
// in importer-parity checks these same parsers against the user's own PDF.
import assert from "node:assert/strict";
import { parseSkillList, verifySkillList } from "../module/importer/skill-parse.mjs";

let passed = 0;
let failed = 0;
function eq(actual, expected, label) {
  try { assert.deepStrictEqual(actual, expected); passed++; }
  catch (err) { failed++; console.error(`  FAIL ${label}: ${err.message}`); }
}
const row = (y, values) => values.map(([x, text]) => [x, y, text]);
const header = (y) => [
  ...row(y - 8, [[210, "Impress"], [250, "Type"], [370, "Offend"], [410, "Type"]]),
  ...row(y, [[40, "Name"], [130, "Mod"], [170, "Use"]]),
  ...row(y + 8, [[210, "Speaker"], [290, "Subject"], [370, "Speaker"], [450, "Subject"]])
];
const words = [
  ...header(100),
  ...row(140, [[40, "Alpha"], [130, "20%"], [170, "Approach"],
    [210, "Adult"], [290, "Youth"], [450, "Child"]]),
  ...row(156, [[40, "A"], [48, "synthetic"], [90, "effect."]]),
  ...row(172, [[40, "It"], [49, "wraps."]]),
  // The name is vertically centred between two profile lines.
  ...row(196, [[210, "Female+Youth"], [290, "Male"]]),
  ...row(204, [[40, "Beta"], [130, "20%"], [170, "Appraoch"]]),
  ...row(212, [[210, "Child"], [290, "Adult/Youth"]]),
  ...row(228, [[40, "Another"], [80, "effect."]]),
  ...row(260, [[40, "Support"], [75, "Group"], [210, "Heading"], [250, "prose"]]),
  ...header(290),
  ...row(322, [[210, "Level"], [235, "lower"], [263, "than"], [293, "subject's"]]),
  ...row(330, [[40, "Gamma"], [130, "20%"], [170, "Support"]]),
  ...row(338, [[210, "Adult/Youth"], [290, "Child"]]),
  ...row(354, [[40, "Third"], [70, "effect."]]),
  ...row(390, [[40, "Delta"], [130, "20%"], [170, "Support"]]),
  ...row(406, [[40, "Final"], [70, "effect."]]),
  ...row(700, [[34, "112"]]),
  ...row(710, [[5, "Reader"], [40, "(Order"], [78, "#000)"]])
];
const { skills, junk } = parseSkillList({ 114: words });
eq(skills.length, 4, "both talk groups are included");
eq(junk, [], "the table has no rejected rows");
eq(skills[0], {
  name: "Alpha", kind: "talk", use: "approach", modifier: 20,
  impress: [{ speaker: "Adult", subject: "Youth" }],
  offend: [{ speaker: "", subject: "Child" }],
  effect: "A synthetic effect. It wraps.", page: 112
}, "talk fields and wrapped effect remain separate");
eq(skills[1]?.use, "approach", "the printed Appraoch typo is normalized");
eq(skills[1]?.impress, [
  { speaker: "Female+Youth", subject: "Male" },
  { speaker: "Child", subject: "Adult/Youth" }
], "paired profile lines around a centred name stay paired");
eq(skills[1]?.effect, "Another effect.", "next group heading never enters the last effect");
eq(skills[2]?.impress, [
  { speaker: "Level lower than subject's", subject: "" },
  { speaker: "Adult/Youth", subject: "Child" }
], "a merged comparison condition stays intact above the second profile");
eq(skills[3]?.impress, [], "blank profile cells stay empty");
eq(skills[3]?.effect, "Final effect.", "page number and watermark stay out");

// The whole-book verifier must refuse a missing talk table, including the former
// Jive Talk exception; its other corpus errors are expected with this tiny fixture.
const errors = verifySkillList([], [], [{ skills: [{ name: "Jive Talk" }] }], []).errs;
eq(errors.some(e => e.includes("Jive Talk")), true, "Jive Talk is no longer exempt from completeness");
eq(errors.some(e => e.includes("26") && e.includes("talk")), true, "a missing talk table is refused");
const malformed = { name: "Bad", kind: "talk", use: "attack", modifier: 999,
  impress: [{ speaker: 10, subject: "" }], offend: [], effect: "", page: 112 };
eq(verifySkillList([malformed], [], [], []).errs.some(e => e.includes("Bad")), true,
  "malformed talk metadata is refused");

console.log(`smt-rpg talk-import tests: ${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);

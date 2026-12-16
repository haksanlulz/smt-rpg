// Word placement for rotated pdf.js text runs. Each word's y is the top of its glyph
// box in a top-left page frame. `node test/rotated-text-runs.test.mjs` (exit 0 pass, 1 fail).
import assert from "node:assert/strict";
import { pageWords } from "../module/importer/extract.mjs";

let passed = 0, failed = 0;
const check = async (name, fn) => {
  try { await fn(); passed++; console.log(`PASS ${name}`); }
  catch (err) { failed++; console.log(`FAIL ${name}\n  ${err.message}`); }
};

// A 600x800 page holding one text run, 50pt of advance for 10 characters.
const page = (transform, str = "Alpha Beta") => ({ view: [0, 0, 600, 800],
  getTextContent: async () => ({ items: [{ str, transform, width: 50 }] }) });
const words = async (transform, str) => (await pageWords(page(transform, str))).words;

await check("a clockwise run reads down the page from its origin", async () => {
  // Origin 700pt up from the foot is y 100 from the top; "Beta" starts 6 of 10 characters in.
  assert.deepEqual(await words([0, -9, 9, 0, 100, 700]), [[100, 100, "Alpha"], [100, 130, "Beta"]]);
  assert.deepEqual(await words([0, -9, 9, 0, 100, 700], "Alpha"), [[100, 100, "Alpha"]]);
});

await check("a counterclockwise run reads up the page: its first word sits lowest", async () => {
  // Origin 100pt up from the foot is y 700 from the top, and the run climbs from there.
  // "Alpha" spans 700 to 675, "Beta" 670 to 650; each word's y is its upper end.
  const got = await words([0, 9, -9, 0, 100, 100]);
  assert.deepEqual(got, [[100, 675, "Alpha"], [100, 650, "Beta"]]);
  assert.ok(got[0][1] > got[1][1], "the first word is below the second");
});

await check("a single-word counterclockwise run puts its y at the word's upper end", async () => {
  assert.deepEqual(await words([0, 9, -9, 0, 100, 100], "Alpha"), [[100, 650, "Alpha"]]);
});

await check("a counterclockwise three-word run keeps reading order bottom to top", async () => {
  const got = await words([0, 9, -9, 0, 40, 200], "One Two Six");
  assert.deepEqual(got.map(w => w[2]), ["One", "Two", "Six"]);
  assert.ok(got[0][1] > got[1][1] && got[1][1] > got[2][1], JSON.stringify(got));
  assert.ok(got.every(w => w[1] >= 600 - 50 && w[1] <= 600), JSON.stringify(got));
});

console.log(`\nsmt-rpg rotated text run tests: ${passed} passed, ${failed} failed`);
process.exitCode = failed ? 1 : 0;

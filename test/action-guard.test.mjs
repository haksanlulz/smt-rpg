// Foundry calls a sheet action without awaiting it (ApplicationV2 #onClickAction), so a
// rejected action was silent: a refused level-up or a failed class change showed nothing.
// Every sheet action is guarded and warns whoever clicked with the reason.
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";

let passed = 0, failed = 0;
const failures = [];
async function check(label, fn) {
  try { await fn(); passed++; } catch (error) { failed++; failures.push(`${label}: ${error.message}`); }
}

const warned = [];
globalThis.game = { i18n: { localize: key => key === "SMT.Write.Refused" ? "A change was refused." : key } };
globalThis.ui = { notifications: { warn: message => warned.push(message) } };
const priorError = console.error;
console.error = () => {};

const { guardActions } = await import("../module/helpers/action-guard.mjs");
const { WriteRefused } = await import("../module/helpers/write-check.mjs");

await check("a refused write in an action warns with its reason", async () => {
  warned.length = 0;
  const { learn } = guardActions({ learn: async () => { throw new WriteRefused("Actor.a"); } });
  assert.equal(await learn.call({}), undefined);
  assert.deepEqual(warned, ["A change was refused."]);
});
await check("a reason already written out is shown as it is", async () => {
  warned.length = 0;
  const { change } = guardActions({ change: async () => { throw new Error("The change did not go through."); } });
  await change.call({});
  assert.deepEqual(warned, ["The change did not go through."]);
});
await check("a code fault shows a plain line, not the script's message", async () => {
  warned.length = 0;
  const { broken } = guardActions({ broken: async () => { null.x; } });
  await broken.call({});
  assert.deepEqual(warned, ["SMT.Warnings.ActionFailed"]);
});
await check("an action that works keeps its sheet and result", async () => {
  warned.length = 0;
  const sheet = { name: "sheet" };
  const { ok } = guardActions({ ok: async function (event, target) { return [this.name, event, target]; } });
  assert.deepEqual(await ok.call(sheet, "e", "t"), ["sheet", "e", "t"]);
  assert.deepEqual(warned, []);
});
await check("an action given with its mouse buttons keeps them", async () => {
  warned.length = 0;
  const { right } = guardActions({ right: { buttons: [2], handler: async () => { throw new WriteRefused("x"); } } });
  assert.deepEqual(right.buttons, [2]);
  await right.handler.call({});
  assert.deepEqual(warned, ["A change was refused."]);
});
await check("every sheet guards its actions", () => {
  const dir = new URL("../module/sheets/", import.meta.url);
  const open = [];
  for (const file of readdirSync(dir).filter(f => f.endsWith(".mjs"))) {
    const source = readFileSync(new URL(file, dir), "utf8");
    for (const match of source.matchAll(/\bactions:\s*(\S+)/g)) if (!match[1].startsWith("guardActions(")) open.push(file);
  }
  assert.deepEqual(open, []);
});
await check("the plain line exists", () => {
  const lang = JSON.parse(readFileSync(new URL("../lang/en.json", import.meta.url), "utf8"));
  assert.equal(typeof lang["SMT.Warnings.ActionFailed"], "string");
});

console.error = priorError;
console.log(`action-guard: ${passed} passed, ${failed} failed`);
if (failed) { for (const f of failures) console.log("  FAIL " + f); process.exit(1); }

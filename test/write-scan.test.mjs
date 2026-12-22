// Refused writes: Foundry refuses a write a hook vetoes by resolving without changing
// anything. A write the system depends on (a payment, a consumed item, a receipt, a
// claim) must go through module/helpers/write-check.mjs so a refusal is seen. Every
// other document write says why it is not read back, with a comment on the same line
// or the line above:  // not read back: <reason>
// `node test/write-scan.test.mjs` (exit 0 pass, 1 fail).

import { readFileSync, readdirSync, statSync } from "node:fs";
import { join, dirname, resolve, relative } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const rel = p => relative(ROOT, p).replace(/\\/g, "/");
const files = [];
(function walk(dir) {
  for (const entry of readdirSync(dir)) {
    const p = join(dir, entry);
    if (statSync(p).isDirectory()) walk(p);
    else if (p.endsWith(".mjs")) files.push(p);
  }
})(join(ROOT, "module"));
files.push(join(ROOT, "smt-rpg.mjs"));

// Document writes. `.delete(` counts only with no argument or an options object, which
// keeps Map and Set deletions out.
const WRITE = /\.(update|setFlag|unsetFlag|createEmbeddedDocuments|deleteEmbeddedDocuments|updateEmbeddedDocuments)\(|\.delete\(\s*(\)|\{)/;
const NOTE = /\/\/\s*not read back:\s*\S/;

export function unannotated(text) {
  const lines = text.split(/\r?\n/);
  const out = [];
  lines.forEach((line, i) => {
    const code = line.replace(/\/\/.*$/, "");
    if (!WRITE.test(code) || /^\s*\*/.test(line)) return;
    if (NOTE.test(line) || NOTE.test(lines[i - 1] ?? "")) return;
    out.push(i + 1);
  });
  return out;
}

let passed = 0, failed = 0;
const fail = msg => { failed++; console.log(`FAIL ${msg}`); };

// The scan itself must be able to fail.
const probe = unannotated([
  "await actor.update({ a: 1 });",
  "// not read back: chat card cosmetics",
  "await message.setFlag('s', 'k', 1);",
  "await doc.delete();",
  "locks.delete(id);",
  "await item.unsetFlag('s', 'k'); // not read back: UI state"
].join("\n"));
if (JSON.stringify(probe) === "[1,4]") passed++; else fail(`scan probe: expected [1,4], got ${JSON.stringify(probe)}`);

const sites = [];
for (const file of files) {
  if (file.endsWith("write-check.mjs")) continue;
  for (const line of unannotated(readFileSync(file, "utf8"))) sites.push(`${rel(file)}:${line}`);
}
if (sites.length) fail(`${sites.length} document write(s) neither checked nor annotated "// not read back: <reason>":\n  ${sites.join("\n  ")}`);
else passed++;

// v14 deletes a key with `_del` and deprecates the "-=key" form; a deletion goes through
// deletion() in write-check.mjs, which picks the form the running core accepts.
const legacy = [];
for (const file of files) {
  if (file.endsWith("write-check.mjs")) continue;
  readFileSync(file, "utf8").split(/\r?\n/).forEach((line, i) => {
    if (/[`"']system\.[\w.]*\.-=/.test(line) || /\.-=\$\{/.test(line)) legacy.push(`${rel(file)}:${i + 1}`);
  });
}
if (legacy.length) fail(`${legacy.length} deletion key(s) written as "-=" instead of deletion():\n  ${legacy.join("\n  ")}`);
else passed++;

console.log(`write-scan: ${passed} passed, ${failed} failed`);
process.exitCode = failed ? 1 : 0;

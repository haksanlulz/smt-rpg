// Every form control a dialog builds has an accessible name: it sits inside a <label>,
// or carries aria-label / aria-labelledby. A window title or a nearby heading does not
// name a control. Sweeps the HTML strings in every module.
// `node test/control-label-sweep.test.mjs` (exit 0 pass, 1 fail).
import { fileURLToPath } from "node:url";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";

const root = fileURLToPath(new URL("..", import.meta.url));
const files = [];
const walk = dir => { for (const name of readdirSync(dir)) { const p = join(dir, name); if (statSync(p).isDirectory()) walk(p); else if (p.endsWith(".mjs")) files.push(p); } };
walk(join(root, "module"));
files.push(join(root, "smt-rpg.mjs"));

const offenders = [];
for (const file of files) {
  const text = readFileSync(file, "utf8");
  for (const m of text.matchAll(/<(select|input|textarea)\b([^>]*)>?/g)) {
    const attrs = m[2];
    if (/type=\\?["']?(hidden|file)/.test(attrs) || /\bhidden\b/.test(attrs)) continue;
    if (/aria-label(ledby)?=/.test(attrs)) continue;
    // Inside a label: the nearest preceding <label> opened after the nearest </label>.
    const before = text.slice(Math.max(0, m.index - 400), m.index);
    const open = before.lastIndexOf("<label"), close = before.lastIndexOf("</label>");
    if (open > close) {
      // A label already naming an earlier control in it does not name this one too.
      const inLabel = before.slice(open);
      if (!/<(select|input|textarea)\b(?![^>]*type=\\?["']?hidden)/.test(inLabel.replace(/^<label[^>]*>/, ""))) continue;
    }
    const line = text.slice(0, m.index).split("\n").length;
    offenders.push(`${file.slice(root.length)}:${line}: <${m[1]}${attrs.slice(0, 50)}`);
  }
}
if (offenders.length) console.log(`  FAIL ${offenders.length} unnamed controls:\n    ` + offenders.join("\n    "));
console.log(`control-label-sweep: ${offenders.length ? "FAIL" : "pass"} (${offenders.length})`);
process.exit(offenders.length ? 1 : 0);

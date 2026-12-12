// Text that reaches chat cards and dialogs as HTML is escaped. Document names (actors,
// items, compendium labels) are user-written, and a name holding markup must show as
// literal text, not change the card. This sweeps every module for HTML strings that
// insert a localized format or a document name without escaping it.
// `node test/html-escape-sweep.test.mjs` (exit 0 pass, 1 fail).
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";

const root = new URL("..", import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, "$1");
const files = [];
const walk = dir => { for (const name of readdirSync(dir)) { const p = join(dir, name); if (statSync(p).isDirectory()) walk(p); else if (p.endsWith(".mjs")) files.push(p); } };
walk(join(root, "module"));
files.push(join(root, "smt-rpg.mjs"));

// An interpolation is safe when it is wrapped by an escaping call.
const SAFE = /^(esc|escape|escapeHTML|foundry\.utils\.escapeHTML|formatText|localizeText|htmlText)\(/;
const RISKY = /(^|[^\w])(game\.)?i18n\.format\(|(^|[.\w])name$|\.name\b(?!\s*[,)]?\s*=)/;

const offenders = [];
for (const file of files) {
  const text = readFileSync(file, "utf8");
  const lines = text.split(/\r?\n/);
  lines.forEach((line, i) => {
    if (/^\s*(\/\/|\*)/.test(line)) return;
    // Template literals that carry markup: look at each ${...} on a line holding a tag.
    if (/<[a-z][^>]*>|<\/[a-z]+>/.test(line)) {
      for (const m of line.matchAll(/\$\{([^{}]*(?:\{[^{}]*\}[^{}]*)*)/g)) {
        const expr = m[1].trim();
        if (SAFE.test(expr)) continue;
        if (/^(game\.)?i18n\.format\(/.test(expr) || /^[\w.?]+\.name$/.test(expr)) offenders.push(`${file.slice(root.length)}:${i + 1}: \${${expr.slice(0, 60)}}`);
      }
    }
    // String concatenation into markup.
    if (/['"]<[a-z]/.test(line) || /<\/[a-z]+>['"]/.test(line)) {
      for (const m of line.matchAll(/\+\s*((?:game\.)?i18n\.format\([^)]*\)|[\w.?]+\.name)\b/g)) offenders.push(`${file.slice(root.length)}:${i + 1}: + ${m[1].slice(0, 60)}`);
    }
  });
}
void RISKY;

let failed = 0;
if (offenders.length) { failed = 1; console.log(`  FAIL ${offenders.length} unescaped insertions into HTML:\n    ` + offenders.join("\n    ")); }

// The negotiation notice escapes at its HTML boundary, so callers pass plain text.
const neg = readFileSync(join(root, "module/helpers/negotiation.mjs"), "utf8");
const noticeBody = neg.match(/async function notice\(actor, text\) \{[\s\S]*?\n\}/)?.[0] ?? "";
if (!/esc(apeHTML)?\(/.test(noticeBody)) { failed = 1; console.log("  FAIL negotiation notice() inserts its text as HTML"); }

console.log(`html-escape-sweep: ${failed ? "FAIL" : "pass"} (${offenders.length} offenders)`);
process.exit(failed);

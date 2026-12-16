// Cosmetic 1d10 tables read from the user's own PDF: the Bond Table (p.24), the three
// background tables (p.37-38) and the Extra Contact Table (p.38). Rows are prose, so
// they are never shipped. Columns are found from the rows themselves: a column's first
// word sits at the same x in every row, and nothing else does. A table that does not
// read cleanly only warns; its roll then asks for the result (helpers/flavor.mjs).
export const FLAVOR_PAGES = [24, 37, 38];
const OFFSET = 2;
const ROW = 3;
const SLACK = 3;
const LINE = 4;

const TABLES = [
  { key: "bond", page: 24, title: ["BOND", "TABLE"] },
  { key: "fiend", page: 37, title: ["REASON", "FOR", "BECOMING"] },
  { key: "spared", page: 37, title: ["REASON", "FOR", "BEING", "SPARED"] },
  { key: "act", page: 38, title: ["REASON", "TO", "ACT"] },
  { key: "contact", page: 38, title: ["EXTRA", "CONTACT", "TABLE"] }
];
const FACES = ["1", "2", "3", "4", "5", "6", "7", "8", "9", "0"];

// y of a title whose words run left to right on one row.
function titleY(words, seq) {
  for (const first of words.filter(w => w[2] === seq[0])) {
    let x = first[0], hit = true;
    for (const text of seq.slice(1)) {
      const next = words.filter(w => w[2] === text && Math.abs(w[1] - first[1]) <= ROW && w[0] > x).sort((a, b) => a[0] - b[0])[0];
      if (!next) { hit = false; break; }
      x = next[0];
    }
    if (hit) return first[1];
  }
  return null;
}

// Words in reading order: lines by y, then x.
function text(words) {
  const sorted = [...words].sort((a, b) => a[1] - b[1]);
  const lines = [];
  for (const w of sorted) {
    const line = lines.at(-1);
    if (line && w[1] - line[0][1] <= LINE) line.push(w); else lines.push([w]);
  }
  return lines.map(line => line.sort((a, b) => a[0] - b[0]).map(w => w[2]).join(" ")).join(" ").replace(/\s+/g, " ").trim();
}

function parseTable(words, top, bottom) {
  const header = words.filter(w => w[2] === "1d10" && w[1] > top && w[1] < bottom).sort((a, b) => a[1] - b[1])[0];
  if (!header) return null;
  const contactX = words.find(w => w[2] === "Contact" && Math.abs(w[1] - header[1]) <= ROW)?.[0] ?? Infinity;
  const anchors = words.filter(w => /^\d$/.test(w[2]) && w[0] >= header[0] - SLACK && w[0] <= header[0] + 20
    && w[1] > header[1] + ROW && w[1] < bottom).sort((a, b) => a[1] - b[1]);
  if (anchors.map(a => a[2]).join() !== FACES.join()) return null;
  const gaps = anchors.slice(1).map((a, i) => a[1] - anchors[i][1]).sort((a, b) => a - b);
  const end = Math.min(bottom, anchors.at(-1)[1] + gaps[0]);
  const body = words.filter(w => w[1] > header[1] + ROW && w[1] < end && w[0] > anchors[0][0] + SLACK && !anchors.includes(w));
  const rowOf = w => anchors.reduce((best, a, i) => Math.abs(a[1] - w[1]) < Math.abs(anchors[best][1] - w[1]) ? i : best, 0);
  const rows = anchors.map(() => []);
  for (const w of body) rows[rowOf(w)].push(w);
  // Column starts: x positions present in (nearly) every row.
  const xs = [...new Set(body.filter(w => w[0] < contactX - SLACK).map(w => Math.round(w[0])))].sort((a, b) => a - b);
  const starts = [];
  for (const x of xs) {
    if (starts.length && x - starts.at(-1) <= 1) continue;
    const present = rows.filter(row => row.some(w => Math.abs(w[0] - x) <= 1)).length;
    if (present >= FACES.length - 1) starts.push(x);
  }
  if (starts.length !== 2) return null;
  const [nameX, descX] = starts;
  return rows.map((row, i) => {
    const out = {
      roll: Number(FACES[i]) || 10,
      name: text(row.filter(w => w[0] >= nameX - SLACK && w[0] < descX - SLACK)),
      text: text(row.filter(w => w[0] >= descX - SLACK && w[0] < contactX - SLACK))
    };
    if (Number.isFinite(contactX)) {
      const contact = text(row.filter(w => w[0] >= contactX - SLACK));
      const extra = /^Use Extra Contact Table$/i.test(contact);
      Object.assign(out, { contact: extra ? "" : contact, extraContact: extra });
    }
    return out;
  });
}

export function parseFlavorTables(pages) {
  const tables = {}, warns = [];
  for (const page of FLAVOR_PAGES) {
    const words = (pages[page + OFFSET] ?? []).filter(w => !/^0\d\d$/.test(w[2]));
    const here = TABLES.filter(t => t.page === page).map(t => ({ ...t, y: titleY(words, t.title) }));
    for (const table of here) {
      const below = here.filter(t => t.y !== null && table.y !== null && t.y > table.y).map(t => t.y);
      const rows = table.y === null ? null : parseTable(words, table.y, below.length ? Math.min(...below) : Infinity);
      const ok = rows && rows.every(r => r.name && r.text && (!("contact" in r) || r.contact || r.extraContact));
      tables[table.key] = ok ? rows : [];
      if (!ok) warns.push(`p${page}: the ${table.key} table could not be read; its roll will ask for the result`);
    }
  }
  return { tables, warns };
}

// Rag's Jewelry exchange lists (pp.120-121), read from the user's own PDF: Rag's
// Exchange List (item for gems), the Element Exchange Table and the Mitama Exchange
// Table (a fixed-stat demon for gems). Columns are located from each table's own header
// row, so the parse does not depend on absolute positions.
export const EXCHANGE_PAGES = [120, 121];
const OFFSET = 2;
const STATS = ["strength", "magic", "vitality", "agility", "luck"];
const STAT_HEADERS = ["St", "Ma", "Vi", "Ag", "Lu"];
const ROW = 4;
const SLACK = 3;

const join = words => [...words].sort((a, b) => a[0] - b[0]).map(w => w[2]).join(" ").replace(/\s+,/g, ",").trim();
const sameRow = (words, y) => words.filter(w => Math.abs(w[1] - y) <= ROW);
function parseGems(text) {
  const gems = [...String(text).matchAll(/([A-Z][A-Za-z]+)\s*x\s*(\d+)/g)].map(m => ({ name: m[1], count: Number(m[2]) }));
  const rest = String(text).replace(/([A-Z][A-Za-z]+)\s*x\s*(\d+)/g, "").replace(/[,\s]/g, "");
  return rest ? [] : gems;
}

function parseRag(words) {
  const header = words.find(w => w[2] === "Necessary" && words.some(v => v[2] === "Item" && Math.abs(v[1] - w[1]) <= ROW));
  if (!header) return [];
  const itemX = words.find(v => v[2] === "Item" && Math.abs(v[1] - header[1]) <= ROW)[0] - 10;
  const gemX = header[0] - SLACK;
  const end = words.find(w => w[2] === "ELEMENT" && w[1] > header[1])?.[1] ?? Infinity;
  const area = words.filter(w => w[0] >= itemX && w[1] > header[1] + ROW && w[1] < end);
  const anchors = area.filter(w => Math.abs(w[0] - header[0]) <= SLACK).sort((a, b) => a[1] - b[1]);
  return anchors.map(anchor => {
    const row = sameRow(area, anchor[1]);
    return { item: join(row.filter(w => w[0] < gemX)), gems: parseGems(join(row.filter(w => w[0] >= gemX))) };
  });
}

function parseDemonTable(words, title) {
  const top = words.find(w => w[2] === title && words.some(v => v[2] === "EXCHANGE" && Math.abs(v[1] - w[1]) <= ROW));
  if (!top) return [];
  const header = words.find(w => w[2] === "LV" && w[1] > top[1]);
  if (!header) return [];
  const row = sameRow(words, header[1]);
  const at = text => row.find(w => w[2] === text)?.[0];
  const edges = [header[0], ...STAT_HEADERS.map(at), at("Skills"), at("Gems")];
  if (edges.some(x => !Number.isFinite(x))) return [];
  const cuts = edges.map(x => x - SLACK);
  const cell = (words, i) => join(words.filter(w => w[0] >= cuts[i] && (i + 1 >= cuts.length || w[0] < cuts[i + 1])));
  const body = words.filter(w => w[1] > header[1] + ROW);
  const anchors = body.filter(w => w[0] >= cuts[0] && w[0] < cuts[1] && /^\d+$/.test(w[2])).sort((a, b) => a[1] - b[1]);
  return anchors.map(anchor => {
    const cells = sameRow(body, anchor[1]);
    const name = join(cells.filter(w => w[0] < cuts[0]));
    const stats = Object.fromEntries(STATS.map((stat, i) => [stat, Number(cell(cells, i + 1))]));
    const skills = cell(cells, 6).split(",").map(s => s.trim()).filter(Boolean);
    return { name, level: Number(cell(cells, 0)), stats, skills, gems: parseGems(cell(cells, 7)) };
  });
}

export function parseGemExchange(pages) {
  const first = pages[EXCHANGE_PAGES[0] + OFFSET] ?? [], second = pages[EXCHANGE_PAGES[1] + OFFSET] ?? [];
  const exchange = { rag: parseRag(first), element: parseDemonTable(first, "ELEMENT"), mitama: parseDemonTable(second, "MITAMA") };
  const errs = [];
  if (exchange.rag.length !== 15 || exchange.rag.some(r => !r.item || !r.gems.length)) errs.push("p120: invalid Rag's Exchange List");
  for (const kind of ["element", "mitama"]) {
    const rows = exchange[kind], names = new Set(rows.map(r => r.name));
    const bad = rows.some(r => !/^[A-Z][a-z]+$/.test(r.name) || !Number.isSafeInteger(r.level) || r.level < 1
      || STATS.some(stat => !Number.isSafeInteger(r.stats[stat]) || r.stats[stat] < 1) || r.skills.length < 2 || !r.gems.length);
    if (rows.length !== 20 || names.size !== 4 || bad) errs.push(`p120-121: invalid ${kind} exchange table`);
  }
  return { exchange, errs };
}

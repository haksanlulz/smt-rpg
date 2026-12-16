// The optional Boss HP/MP List (pp.124-125), read from the user's own PDF. Columns are
// located from each page's own header row (Location, Demon, HP, MP, Macca, EXP). A row
// whose Demon cell carries "(L<n>)" applies to that level only.
export const BOSS_LIST_PAGES = [124, 125];
export const BOSS_LIST_ROWS = 34;
const OFFSET = 2;
const ROW = 4;
const SLACK = 3;
const COLUMNS = ["Demon", "HP", "MP", "Macca", "EXP"];

const join = words => [...words].sort((a, b) => a[0] - b[0]).map(w => w[2]).join(" ").trim();

function parsePage(words) {
  const header = words.find(w => w[2] === "Demon" && COLUMNS.slice(1).every(c => words.some(v => v[2] === c && Math.abs(v[1] - w[1]) <= ROW)));
  if (!header) return [];
  const at = text => words.find(w => w[2] === text && Math.abs(w[1] - header[1]) <= ROW)[0];
  const cuts = COLUMNS.map(at).map(x => x - SLACK);
  const body = words.filter(w => w[1] > header[1] + ROW);
  const anchors = body.filter(w => w[0] >= cuts[1] && w[0] < cuts[2] && /^\d+$/.test(w[2])).sort((a, b) => a[1] - b[1]);
  return anchors.map(anchor => {
    const cells = body.filter(w => Math.abs(w[1] - anchor[1]) <= ROW);
    const cell = i => join(cells.filter(w => w[0] >= cuts[i] && (i + 1 >= cuts.length || w[0] < cuts[i + 1])));
    const demon = cell(0);
    const qualifier = /\(L(\d+)\)\s*$/.exec(demon);
    return {
      location: join(cells.filter(w => w[0] < cuts[0])),
      name: demon.replace(/\s*\(L\d+\)\s*$/, ""),
      level: qualifier ? Number(qualifier[1]) : null,
      hp: Number(cell(1)), mp: Number(cell(2)), macca: Number(cell(3)), exp: Number(cell(4))
    };
  });
}

export function parseBossList(pages) {
  const rows = BOSS_LIST_PAGES.flatMap(p => parsePage(pages[p + OFFSET] ?? []));
  const errs = [];
  const bad = rows.some(r => !r.location || !r.name
    || ["hp", "mp", "macca", "exp"].some(k => !Number.isSafeInteger(r[k]) || r[k] < 1));
  if (rows.length !== BOSS_LIST_ROWS || bad) errs.push("p124-125: invalid Boss HP/MP List");
  return { rows, errs };
}

import { rampageEffect } from "../helpers/level-event-rules.mjs";
export const LEVEL_EVENT_PAGES = [91, 92, 93];
const text = words => [...words].sort((a, b) => Math.abs(a[1] - b[1]) > 3 ? a[1] - b[1] : a[0] - b[0]).map(w => w[2]).join(" ");
const band = value => { const [a, b = a] = value.split("-").map(Number); return { min: a, max: b || 100 }; };
const between = (words, left, right) => words.filter(w => w[0] >= left && w[0] < right);
export function parseLevelEvents(pages) {
  const errs = [], options = { gifts: {}, rampages: {}, changes: [], affinities: [] };
  const giftWords = pages[93] ?? [];
  for (const [kind, left, right, itemX] of [["a", 50, 285, 122], ["b", 290, 500, 355]]) {
    const col = between(giftWords, left, right), anchors = col.filter(w => /^\d{2}-\d{2}$/.test(w[2]));
    // The item column starts at its "Item" header, which moves a fraction of a point between printings.
    const head = col.find(w => w[2] === "Item"), x = head ? head[0] - 1 : itemX;
    options.gifts[kind] = anchors.map(w => ({ ...band(w[2]), name: text(col.filter(v => v[0] >= x && v !== head && Math.abs(v[1] - w[1]) < 3)) }));
    if (anchors.length !== 20 || options.gifts[kind].some(row => !row.name)) errs.push(`p91: invalid gift table ${kind}`);
  }
  const aff = between(giftWords, 350, 480).filter(w => w[1] > 470);
  options.affinities = aff.filter(w => /^(Phys|Fire|Ice|Elec|Force|Light|Dark|Ruin|Nerve|Mind)$/.test(w[2]))
    .sort((a, b) => a[1] - b[1]).map(w => w[2].toLowerCase());
  if (options.affinities.length !== 10) errs.push("p91: invalid random affinity table");
  const rampageWords = pages[94] ?? [];
  for (const [left, right, rollX, effectX] of [[50, 275, 122, 156], [275, 500, 342, 376]]) {
    const col = between(rampageWords, left, right).filter(w => w[1] > 95 && w[1] < 700);
    const anchors = col.filter(w => Math.abs(w[0] - rollX) < 2 && /^\d+(?:-\d+)?$/.test(w[2])).sort((a, b) => a[1] - b[1]);
    const starts = anchors.filter(w => band(w[2]).min === 1);
    for (let i = 0; i < starts.length; i++) {
      const start = starts[i][1], end = starts[i + 1]?.[1] ?? 700;
      const name = text(col.filter(w => w[0] < rollX - 5 && w[1] >= start - 3 && w[1] < end - 3));
      const rolls = anchors.filter(w => w[1] >= start && w[1] < end);
      options.rampages[name] = rolls.map((w, index) => {
        const top = index ? (rolls[index - 1][1] + w[1]) / 2 : start - 8;
        const bottom = rolls[index + 1] ? (w[1] + rolls[index + 1][1]) / 2 : end - 8;
        const effect = rampageEffect(text(col.filter(v => v[0] >= effectX && v[1] >= top && v[1] < bottom)));
        if (!effect) errs.push(`p92: unknown rampage effect ${name} ${w[2]}`);
        return { ...band(w[2]), effect };
      });
    }
  }
  if (Object.keys(options.rampages).length !== 24) errs.push("p92: expected 24 Magatama rampage rows");
  const changes = pages[95] ?? [], anchors = changes.filter(w => w[0] < 120 && /^\d{2}-\d{2}$/.test(w[2])).sort((a, b) => a[1] - b[1]);
  options.changes = anchors.map((w, i) => {
    const next = anchors[i + 1]?.[1] ?? w[1] + 32;
    const cells = (top, bottom) => [[240, 320], [320, 400], [400, 500]].map(([left, right]) => text(between(changes, left, right).filter(v => v[1] >= top && v[1] < bottom)));
    return { ...band(w[2]), skills: cells(w[1] - 3, w[1] + 10), powered: cells(w[1] + 10, Math.min(next - 3, w[1] + 20)) };
  });
  if (anchors.length !== 20 || options.changes.some(row => [...row.skills, ...row.powered].some(v => !v))) errs.push("p93: invalid power-up/change table");
  for (const rows of [...Object.values(options.gifts), options.changes, ...Object.values(options.rampages)]) {
    const maximum = Object.values(options.rampages).includes(rows) ? 10 : 100;
    for (let roll = 1; roll <= maximum; roll++) if (rows.filter(row => row.min <= roll && row.max >= roll).length !== 1) {
      errs.push(`p91-93: incomplete or overlapping event range at ${roll}`); break;
    }
  }
  return { options, errs };
}

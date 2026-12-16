// ch4 skill-list parser for the in-Foundry importer. Pure; consumes word lists;
// record key order is stable.
//
// Three table shapes and the shape declares the cost resource: spells print an MP
// column, physical skills an HP one, passives neither. The affinity-changer pages
// print two tables side by side, so one header row carries the column set twice.
// Records are read from a band around each name anchor — a wrapped Effect prints one
// line above the name and one below it, which is what killed the row-at-a-time read.

import { num, clean, titleCase } from "./demon-parse.mjs";

export const SKILL_PAGES = [97, 110];
export const TALK_PAGES = [112, 113];
export const PRINTED_OFFSET = 2;
const DASH = "—";

const SKILL_HEADERS = new Map([
  ["Name|MP|Potency|Element|Effect|Note", "mp"],
  ["Name|HP|Potency|Element|Effect|Note", "hp"],
  ["Name|Effect", null],
]);
const SKILL_COL_TOL = 3.0;
const SKILL_PITCH_GAP = 1.5;

function rowsOf(ws, tol = 3.0) {
  const buckets = new Map();
  for (const [x, y, w] of ws) {
    let key;
    for (const k of buckets.keys()) {
      if (Math.abs(k - y) <= tol) { key = k; break; }
    }
    if (key === undefined) key = y;
    if (!buckets.has(key)) buckets.set(key, []);
    buckets.get(key).push([x, w]);
  }
  return [...buckets.entries()]
    .sort((a, b) => a[0] - b[0])
    .map(([k, v]) => [k, v.sort((a, b) => a[0] - b[0])]);
}

// Column groups on a header row: [[shapeKey, [[x, label], ...]], ...] or [].
function headerGroups(items) {
  const starts = items.map(([, w], i) => (w === "Name" ? i : -1)).filter(i => i >= 0);
  if (!starts.length) return [];
  const groups = [];
  for (let gi = 0; gi < starts.length; gi++) {
    const end = gi + 1 < starts.length ? starts[gi + 1] : items.length;
    const cols = items.slice(starts[gi], end);
    const shape = cols.map(([, w]) => w).join("|");
    if (!SKILL_HEADERS.has(shape)) return [];
    groups.push([shape, cols]);
  }
  return groups;
}

// Split one band's words into this group's columns, by x range. `continue`, not
// `break`, past the limit: words arrive in reading order (y then x), so a word past
// the limit is not the end of the row.
function cellsOf(band, cols, limit) {
  const out = cols.map(() => "");
  const bounds = cols.map(([x]) => x);
  for (const [x, w] of band) {
    if (x >= limit) continue;
    let i = null;
    for (let j = 0; j < bounds.length; j++) {
      if (x >= bounds[j] - SKILL_COL_TOL) i = j;
    }
    if (i === null) i = x >= bounds[0] - 12 ? 0 : null;
    if (i === null) continue;
    out[i] = (out[i] + " " + w).trim();
  }
  return out;
}

// Python str.isupper(): has a cased character and every cased character is upper.
const isUpper = (s) => /[a-zA-Z]/.test(s) && s === s.toUpperCase();

export function skillRow(resource, cell, printed) {
  const name = clean(cell[0]);
  if (!name || isUpper(name) || name.endsWith(" Group")) return null;

  if (resource === null) {                    // Name | Effect
    if (name.split(/\s+/).length > 4) return null;
    const effect = clean(cell[1]);
    if (!effect) return null;
    return { name: titleCase(name), kind: "passive", effect, page: printed };
  }

  let cost = clean(cell[1]);
  const element = clean(cell[3]);
  const effect = clean(cell[4]);
  // "All" is a printed cost, not a missing one (Last Resort, Sacrifice, Kamikaze).
  const spendsAll = cost.toLowerCase() === "all";
  if (spendsAll) cost = "0";
  if ([DASH, "-"].includes(String(cell[1] ?? "").trim())) cost = "0";
  // A dash in the potency column is a real value — the instant-kill and pure-ailment
  // skills deal no damage. Only a truly empty cell means this is not a skill row.
  const rawPotency = (cell[2] ?? "").trim();
  if (num(cost) === null || !rawPotency) return null;
  if (num(rawPotency) === null && rawPotency !== DASH && rawPotency !== "-") return null;
  // The corrected printings print a dash for an element-less skill (Double Tap); clean()
  // has emptied it, so an empty element counts only when the cell held a dash.
  const dashElement = [DASH, "-"].includes(String(cell[3] ?? "").trim());
  if (!/^[A-Za-z]+$/.test(element) && !dashElement) return null;

  const row = { name: titleCase(name), kind: "active",
    cost: { value: num(cost), resource },
    potency: num(rawPotency) ?? 0, element, effect, page: printed };
  if (num(rawPotency) === null) row.noDamage = true;
  if (spendsAll) row.spendsAll = true;
  const note = clean(cell[5]);
  if (note) row.note = note;
  return row;
}

function pageSkills(ws, printed) {
  const rows = rowsOf(ws);
  const headers = [];
  rows.forEach(([y, items], i) => {
    const groups = headerGroups(items);
    if (groups.length) headers.push([i, y, groups]);
  });

  const skills = [];
  const junk = [];
  for (let hi = 0; hi < headers.length; hi++) {
    const [, hy, groups] = headers[hi];
    const stop = hi + 1 < headers.length ? headers[hi + 1][1] : 10_000.0;
    const body = rows.filter(([y]) => hy + 4 < y && y < stop);
    if (!body.length) continue;

    for (let gi = 0; gi < groups.length; gi++) {
      const [shape, cols] = groups[gi];
      const limit = gi + 1 < groups.length ? groups[gi + 1][1][0][0] : 10_000.0;
      const resource = SKILL_HEADERS.get(shape);

      const nameX = cols[0][0];
      const anchors = body
        .filter(([, items]) => items.some(([x]) => Math.abs(x - nameX) <= 12 && x < limit))
        .map(([y]) => y);
      if (!anchors.length) continue;
      const gaps = anchors.slice(1).map((y, i) => y - anchors[i]).sort((a, b) => a - b);
      const pitch = gaps.length ? gaps[Math.floor(gaps.length / 2)] : 16.0;

      for (let ai = 0; ai < anchors.length; ai++) {
        const y = anchors[ai];
        const prev = ai > 0 ? anchors[ai - 1] : null;
        const nxt = ai + 1 < anchors.length ? anchors[ai + 1] : null;
        if (prev !== null && y - prev > pitch * SKILL_PITCH_GAP) break;
        const lo = prev !== null ? (prev + y) / 2 : y - pitch * 0.6;
        const hi2 = nxt !== null ? (y + nxt) / 2 : y + pitch * 0.6;
        // Reading order across the band is (y, then x).
        const band = body
          .filter(([by]) => lo <= by && by < hi2)
          .flatMap(([by, items]) => items.map(([x, w]) => [by, x, w]))
          .sort((a, b) => a[0] - b[0] || a[1] - b[1])
          .map(([, x, w]) => [x, w]);
        const cell = cellsOf(band, cols, limit);
        if (!cell[0]) continue;
        const row = skillRow(resource, cell, printed);
        if (row) skills.push(row);
        else junk.push(`p.${printed}: ${cell.filter(Boolean).join(" | ").slice(0, 70)}`);
      }
    }
  }
  return { skills, junk };
}

// Talk rows alternate a compact metadata row with full-width effect text. Some
// names are centred between two speaker/subject pairs, so name-centred bands from
// the combat tables cannot preserve this layout. The left-aligned effect lines
// delimit the metadata band; profile lines above and below the name stay paired.
function pageTalkSkills(ws, printed) {
  const rows = rowsOf(ws);
  const headers = rows.filter(([, items]) => items.map(([, w]) => w).join("|") === "Name|Mod|Use");
  const skills = [];
  const junk = [];
  for (const [hy, labels] of headers) {
    const sub = rows.find(([y, items]) => y > hy && y < hy + 20
      && items.map(([, w]) => w).join("|") === "Speaker|Subject|Speaker|Subject");
    if (!sub) { junk.push(`p.${printed}: talk column header incomplete`); continue; }
    const cols = [...labels, ...sub[1]];
    const [nameX, modX, useX, impressX, subjectX, offendX, offendedX] = cols.map(([x]) => x);
    const nextGroup = rows.find(([y, items]) => y > sub[0]
      && ["Approach", "Support"].includes(items[0]?.[1]) && items[1]?.[1] === "Group");
    const nextHeader = headers.find(([y]) => y > hy);
    const stop = Math.min(nextGroup?.[0] ?? Infinity, nextHeader?.[0] ?? Infinity);
    const body = rows.filter(([y]) => y > sub[0] && y < stop);
    const leftAligned = (items) => Math.abs(items[0]?.[0] - nameX) <= SKILL_COL_TOL;
    const anchors = body.filter(([, items]) =>
      items.some(([x, w]) => Math.abs(x - modX) <= SKILL_COL_TOL && /^\d+%$/.test(w))
      && items.some(([x, w]) => Math.abs(x - useX) <= SKILL_COL_TOL && /^(Approach|Appraoch|Support)$/.test(w)));
    for (let ai = 0; ai < anchors.length; ai++) {
      const [y, items] = anchors[ai];
      const nextY = anchors[ai + 1]?.[0] ?? stop;
      const effects = body.filter(([by, words]) => by > y && by < nextY && leftAligned(words));
      const effectStart = effects[0]?.[0] ?? nextY;
      const previous = body.filter(([by, words]) => by < y && leftAligned(words)).at(-1)?.[0] ?? sub[0];
      const profiles = body.filter(([by]) => by > previous && by < effectStart);
      const pairs = (start, subject, end) => profiles.flatMap(([, words]) => {
        const group = words.filter(([x]) => x >= start - SKILL_COL_TOL && x < end - SKILL_COL_TOL);
        if (!group.length) return [];
        const joined = clean(group.map(([, w]) => w).join(" "));
        // These printed comparisons occupy one merged cell across both columns.
        // Preserve the condition verbatim, without pretending to infer a subject.
        if (/^Level (higher|lower) than\b/.test(joined)) return [{ speaker: joined, subject: "" }];
        return [{
          speaker: clean(group.filter(([x]) => x < subject - SKILL_COL_TOL).map(([, w]) => w).join(" ")),
          subject: clean(group.filter(([x]) => x >= subject - SKILL_COL_TOL).map(([, w]) => w).join(" "))
        }];
      });
      const name = clean(items.filter(([x]) => x < modX - SKILL_COL_TOL).map(([, w]) => w).join(" "));
      const use = items.find(([x]) => Math.abs(x - useX) <= SKILL_COL_TOL)?.[1];
      skills.push({ name: titleCase(name), kind: "talk",
        use: use === "Support" ? "support" : "approach",
        modifier: num(items.find(([x]) => Math.abs(x - modX) <= SKILL_COL_TOL)?.[1]),
        impress: pairs(impressX, subjectX, offendX),
        offend: pairs(offendX, offendedX, Infinity),
        effect: clean(effects.flatMap(([, words]) => words.map(([, w]) => w)).join(" ")), page: printed });
    }
  }
  return { skills, junk };
}

export function parseSkillList(pages) {
  const skills = [];
  const junk = [];
  for (let printed = SKILL_PAGES[0]; printed <= SKILL_PAGES[1]; printed++) {
    const ws = pages[printed + PRINTED_OFFSET] ?? pages[String(printed + PRINTED_OFFSET)];
    if (!ws) continue;
    const r = pageSkills(ws, printed);
    skills.push(...r.skills);
    junk.push(...r.junk);
  }
  for (let printed = TALK_PAGES[0]; printed <= TALK_PAGES[1]; printed++) {
    const ws = pages[printed + PRINTED_OFFSET] ?? pages[String(printed + PRINTED_OFFSET)];
    if (!ws) continue;
    const r = pageTalkSkills(ws, printed);
    skills.push(...r.skills);
    junk.push(...r.junk);
  }
  return { skills, junk };
}

// ---------------------------------------------------------------- verification

const SKILL_NAME_VARIANTS = { agirao: "agilao" };

export function skillKey(name) {
  const k = String(name ?? "").replace(/[\s\-']/g, "").toLowerCase();
  return SKILL_NAME_VARIANTS[k] ?? k;
}

// verify_skills, ported: the ch4 list and the Ch.5 stat blocks are two independent
// printings, and the overlap checks itself. A disagreement is an error only when ch4
// is the odd one out; a lone dissenting stat block is a recorded book slip.
export function verifySkillList(skills, demons, magatama, junk) {
  const errs = [];
  const warns = [];

  const byKey = new Map();
  for (const s of skills) {
    const key = skillKey(s.name);
    if (byKey.has(key)) {
      const prior = byKey.get(key);
      const strip = (o) => JSON.stringify(Object.fromEntries(
        Object.entries(o).filter(([k]) => k !== "page")));
      if (strip(s) !== strip(prior)) {
        errs.push(`${s.name}: key ${JSON.stringify(key)} collides with ${JSON.stringify(prior.name)} `
          + `(p.${prior.page} and p.${s.page}) with different values`);
      }
      continue;
    }
    byKey.set(key, s);
  }

  if (byKey.size < 200) errs.push(`expected at least 200 distinct skills in the ch4 list, got ${byKey.size}`);

  const talk = [...byKey.values()].filter(s => s.kind === "talk");
  if (talk.length !== 26) errs.push(`expected 26 distinct talk skills, got ${talk.length}`);
  for (const [page, count] of [[112, 14], [113, 12]]) {
    const got = talk.filter(s => s.page === page).length;
    if (got !== count) errs.push(`p.${page}: expected ${count} talk skills, got ${got}`);
  }
  for (const [use, count] of [["approach", 16], ["support", 10]]) {
    const got = talk.filter(s => s.use === use).length;
    if (got !== count) errs.push(`expected ${count} ${use} talk skills, got ${got}`);
  }

  for (const s of skills) {
    if (/^\d+$/.test(s.name) || s.name.includes("Order #")) {
      errs.push(`p.${s.page}: page furniture imported as a skill: ${JSON.stringify(s.name)}`);
    }
    if (s.kind === "active" && !(s.potency >= 0 && s.potency <= 999)) {
      errs.push(`${s.name}: potency ${s.potency} out of range`);
    }
    if (s.kind === "talk") {
      const validPairs = (pairs) => Array.isArray(pairs) && pairs.every(p => p
        && typeof p.speaker === "string" && typeof p.subject === "string" && (p.speaker || p.subject));
      if (typeof s.name !== "string" || !s.name.trim()
        || !["approach", "support"].includes(s.use) || s.modifier !== 20
        || typeof s.effect !== "string" || !s.effect.trim()
        || !validPairs(s.impress) || !validPairs(s.offend)) {
        errs.push(`${s.name}: malformed talk skill fields`);
      }
    }
  }

  let checked = 0;
  const votes = new Map();
  const dissent = new Map();
  for (const d of demons) {
    for (const row of d.skills ?? []) {
      const ref = byKey.get(skillKey(row.name));
      if (!ref || ref.kind !== "active") continue;
      const m = /^(\d+)\s*(HP|MP)$/.exec(row.cost ?? "");
      if (!m) continue;
      checked += 1;
      const want = `${m[1]}|${m[2].toLowerCase()}`;
      if (!votes.has(ref.name)) votes.set(ref.name, new Map());
      votes.get(ref.name).set(want, (votes.get(ref.name).get(want) ?? 0) + 1);
      const got = `${ref.cost.value}|${ref.cost.resource}`;
      if (want !== got) {
        if (!dissent.has(ref.name)) dissent.set(ref.name, []);
        dissent.get(ref.name).push([d.name, d.page, row.cost]);
      }
    }
  }

  for (const name of [...dissent.keys()].sort()) {
    const ref = byKey.get(skillKey(name));
    const agree = votes.get(name).get(`${ref.cost.value}|${ref.cost.resource}`) ?? 0;
    const printed = `${ref.cost.value} ${ref.cost.resource.toUpperCase()}`;
    const where = dissent.get(name).slice(0, 3)
      .map(([n, p, c]) => `${n} (p.${p}) prints ${c}`).join(", ");
    if (agree) {
      warns.push(`${name}: ch4 prints ${printed} and ${agree} stat block(s) agree; ${where} - kept as printed`);
    } else {
      errs.push(`${name}: ch4 prints ${printed} and NO stat block agrees; ${where}`);
    }
  }

  if (checked < 500) {
    errs.push(`only ${checked} skill costs could be cross-checked against the `
      + `stat blocks; expected 500+ (the overlap did not resolve)`);
  }

  const wanted = new Set(magatama.flatMap(m => m.skills.map(s => s.name)));
  const inCorpus = new Set(demons.flatMap(d => (d.skills ?? []).map(r => skillKey(r.name))));
  const unknown = [...wanted].filter(n => !byKey.has(skillKey(n)));
  const omitted = unknown.filter(n => inCorpus.has(skillKey(n))).sort();
  const missing = unknown.filter(n => !inCorpus.has(skillKey(n))).sort();
  if (missing.length) {
    errs.push(`${missing.length} Magatama skill(s) found in NO printing: ` + missing.slice(0, 12).join(", "));
  }
  if (omitted.length) {
    warns.push(`${omitted.length} Magatama skill(s) the ch4 list omits but the stat `
      + `blocks print (resolved from the corpus): ` + omitted.join(", "));
  }

  for (const j of junk.slice(0, 8)) warns.push(`row skipped as not-a-skill: ${j}`);
  return { errs, warns, distinct: byKey.size, crossChecked: checked };
}

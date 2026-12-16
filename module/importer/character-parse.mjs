// Creation data remains local to the user's PDF import (pp.35,46-48).
import { proseLines } from "./magatama-parse.mjs";

export const CHARACTER_PAGES = [35, 46, 47, 48];
const OFFSET = 2;
const STATS = ["strength", "magic", "vitality", "agility", "luck"];

export function parseCharacterOptions(pages) {
  const options = { subclasses: {}, humanStarterSkills: [], extraSkills: [], extraSkillTable: [] };
  const errs = [];
  for (const page of [47, 48]) {
    const lines = proseLines(pages[page + OFFSET] ?? []).filter(line => !/Order #|^0\d\d$/.test(line));
    const starts = lines.flatMap((line, index) => /^[A-Z][a-z]+$/.test(line) && /^Description\s*:/.test(lines[index + 1] ?? "") ? [index] : []);
    for (let i = 0; i < starts.length; i++) {
      const name = lines[starts[i]];
      const body = lines.slice(starts[i] + 1, starts[i + 1] ?? lines.length).join(" ");
      const stats = {};
      for (const stat of STATS) {
        const match = new RegExp(`${stat}\\s*:?\\s*(\\d+)`, "i").exec(body);
        if (match) stats[stat] = Number(match[1]);
      }
      const itemsText = /Items\s*:\s*([\s\S]*?)Skill Acquisition\s*:/.exec(body)?.[1] ?? "";
      const items = itemsText.replace(/\([^)]*\)/g, "").split(",").map(text => text.trim()).filter(Boolean);
      const skills = [...body.matchAll(/LV\s*(\d+)\s*:\s*([^•]+?)(?=\s*•|CHARACTER ADVANCEMENT|$)/g)]
        .map(match => ({ level: Number(match[1]), name: match[2].trim() }));
      options.subclasses[name.toLowerCase()] = {
        name, stats, items: items.filter(item => !/Additional Contact/.test(item)), skills,
        extraContacts: /Additional Contact/.test(itemsText) ? 1 : 0,
        bullets: Number(/x(\d+) Bullets/i.exec(itemsText)?.[1] ?? 0)
      };
      if (Object.keys(stats).length !== 5 || !skills.length) errs.push(`Incomplete subclass: ${name}`);
    }
  }
  const humanLines = proseLines(pages[46 + OFFSET] ?? []);
  const start = humanLines.findIndex(line => /Class Starting Skills/.test(line));
  const end = humanLines.findIndex((line, index) => index > start && /1\. SUBCLASS/.test(line));
  options.humanStarterSkills = humanLines.slice(start + 1, end < 0 ? undefined : end)
    .flatMap(line => { const match = /^([A-Za-z][A-Za-z ]+?)(?:\s*\(Talk Skill\))?\s*:/.exec(line); return match ? [match[1].trim()] : []; });
  const words = pages[35 + OFFSET] ?? [];
  const rows = words.filter(([x, y, text]) => x > 60 && x < 90 && y > 90 && y < 250 && /^\d$/.test(text));
  for (const [, y, face] of rows.sort((a, b) => a[1] - b[1])) {
    const cells = [[], []];
    for (const [x, wy, text] of words) {
      if (Math.abs(y - wy) > 3 || x < 90 || x >= 265) continue;
      cells[x < 170 ? 0 : 1].push([x, text]);
    }
    const skills = cells.map(cell => cell.sort((a, b) => a[0] - b[0]).map(([, text]) => text).join(" "));
    options.extraSkillTable.push({ roll: Number(face) || 10, skills });
    options.extraSkills.push(...skills.filter(Boolean));
  }
  if (Object.keys(options.subclasses).length !== 8) errs.push("Expected eight human subclasses");
  if (options.humanStarterSkills.length !== 3) errs.push("Expected three human starting skills");
  if (options.extraSkillTable.length !== 10 || options.extraSkills.length !== 20) errs.push("Expected ten paired extra-skill rows");
  return { options, errs };
}

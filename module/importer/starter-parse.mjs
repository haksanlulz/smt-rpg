// Optional level-one demon choices (pp43-44), extracted from the user's own PDF.
// Keep these separate from the normal bestiary: several share a species name but
// deliberately have different starting statistics and skill schedules.
import { proseLines } from "./magatama-parse.mjs";
export const STARTER_DEMON_PAGE = 44;
export function parseStarterDemons(pages) {
  const lines = proseLines(pages[STARTER_DEMON_PAGE + 2] ?? [])
    .map(line => line.replace(/\s+:/g, ":"))
    .filter(line => !/Order #|^0\d\d$/.test(line));
  const anchors = lines.flatMap((line, i) => /^Clan:\s+/.test(line) ? [i - 1] : []);
  const demons = [], errs = [];
  for (let i = 0; i < anchors.length; i++) {
    const name = lines[anchors[i]];
    const body = lines.slice(anchors[i] + 1, anchors[i + 1] ?? lines.length).join(" ");
    const statsText = /Stats:\s*([\s\S]*?)Affinities:/.exec(body)?.[1] ?? "";
    const stats = {};
    let favoredStat = "";
    for (const stat of ["strength", "magic", "vitality", "agility", "luck"]) {
      const match = new RegExp(`${stat}\\s*:?\\s*(\\d+)(\\s*\\(\\*\\))?`, "i").exec(statsText);
      if (match) { stats[stat] = Number(match[1]); if (match[2]) favoredStat = stat; }
    }
    const clan = /^Clan:\s*(\w+)/.exec(body)?.[1]?.toLowerCase();
    const affinities = /Affinities:\s*([\s\S]*?)Skill Acquisition:/.exec(body)?.[1]?.trim();
    const acquisition = body.split("Skill Acquisition:")[1] ?? "";
    const skills = [...acquisition.matchAll(/LV\s*(\d+)\s*:\s*([^•]+?)(?=\s*•|\s*LV\d+\s*:|$)/g)]
      .map(m => ({ name: m[2].trim(), learnLv: Number(m[1]) }));
    const evolution = /When LV\s*(\d+)[\s\S]*?party level is\s*(\d+)[\s\S]*?evolve to\s*([^()]+)\(LV\d+\)/i.exec(body);
    const demon = { name, level: 1, clan, stats, favoredStat, affinities, skills, starter: true };
    if (evolution) demon.evolvePath = { demonName: evolution[3].trim(), level: Number(evolution[1]), partyLevel: Number(evolution[2]) };
    if (!name || !clan || !affinities || Object.keys(stats).length !== 5 || !favoredStat || !skills.length) errs.push(`p44: incomplete starter demon ${name ?? ""}`);
    demons.push(demon);
  }
  if (demons.length !== 6) errs.push(`p44: expected 6 starter demons, got ${demons.length}`);
  return { demons, errs };
}

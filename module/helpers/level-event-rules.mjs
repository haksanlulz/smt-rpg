// Optional advancement event rules (pp.89-93). Tables come from the user's PDF.
import { skillKey as key } from "./skill-compendium.mjs";
const title = value => value[0].toUpperCase() + value.slice(1);
export function eventBand(rows, roll) {
  if (!Number.isInteger(roll)) return null;
  return rows?.find(row => roll >= row.min && roll <= row.max) ?? null;
}
export function rampageEffect(text) {
  if (text === "Fully recover HP & MP") return { kind: "recover", all: false };
  if (text === "All allies fully recover HP & MP") return { kind: "recover", all: true };
  const stat = /^Increase (Strength|Magic|Vitality|Agility|Luck) by 1$/.exec(text);
  if (stat) return { kind: "stat", stat: stat[1].toLowerCase() };
  const ailment = { "You become Cursed": "curse", "You become Stunned": "stun", "You become Poisoned": "poison" }[text];
  if (ailment) return { kind: "ailment", ailment };
  return text === "Nothing happens" ? { kind: "none" } : null;
}
function skillPattern(name) {
  const normalized = key(name);
  let affinity = /^(anti|null|drain)(phys|fire|ice|elec|force|light|dark|ruin|nerve|mind)$/.exec(normalized);
  const reversed = /^(phys|fire|ice|elec|force|light|dark|ruin|nerve|mind)(null|drain)$/.exec(normalized);
  if (!affinity && reversed) affinity = [normalized, reversed[2], reversed[1]];
  if (!affinity) return { name: normalized, element: null };
  return { name: affinity[1] === "anti" ? "anti(affinity)" : `(affinity)${affinity[1]}`, element: affinity[2] };
}
export function skillEventChoice(data, current, mode, roll, affinityRoll) {
  const source = skillPattern(current);
  let grade = -1;
  const row = data.changes?.find(row => { grade = row.skills.findIndex(name => key(name) === source.name); return grade >= 0; });
  if (!row || !["power", "change"].includes(mode)) return { name: null };
  let result = mode === "power" ? row.powered[grade] : eventBand(data.changes, roll)?.skills[grade];
  if (!result || result === "x") return { name: null };
  if (mode === "power" && source.name === "anti(affinity)" && !["phys", "fire", "ice", "elec", "force"].includes(source.element)) return { name: null };
  if (result.includes("(Affinity)")) {
    const element = mode === "power" ? source.element : data.affinities?.[affinityRoll - 1];
    if (!element) return { name: null, needsAffinity: true };
    result = result.replace("(Affinity)", title(element));
    result = result.replace(/^(\w+) (Null)$/, "$2 $1");
  }
  return { name: result, grade };
}
export function eventSkillGrade(data, current) {
  const source = skillPattern(current);
  return data.changes?.some(row => row.skills.some(name => key(name) === source.name)) ?? false;
}

// The printed negotiation procedure (pp.72-77,112-113), without document effects.
import { ruling } from "./rulings.mjs";
export const talkKey = name => String(name ?? "").toLowerCase().replace(/[^a-z]/g, "");
export const demandForNode = node => CONFIG.SMT.talk.chart[node]?.[0] ?? null;
export function startNode(approach = "normal", relation = "neutral") {
  return ({ impress: "I", normal: "N", offend: "O" }[approach] ?? "N")
    + ({ same: "L", neutral: "M", opposed: "R" }[relation] ?? "M");
}
export function transitionNegotiation(node, met, outcome) {
  const chart = CONFIG.SMT.talk.chart;
  if (!chart[node]) return null;
  if (outcome === "fumble") return { node, terminal: "angry" };
  const success = outcome === "success" || outcome === "critical";
  if (!met && !success) return { node, terminal: chart[node][1] };
  const edge = met && success ? 2 : 3;
  const steps = met && outcome === "critical" ? 2 : 1;
  for (let i = 0; i < steps; i++) {
    const next = chart[node][edge];
    if (!next) return { node, terminal: chart[node][1] };
    if (next === "deal") return { node, terminal: "deal" };
    node = next;
  }
  return { node, terminal: null };
}
// An approach skill that demands macca or items (Pester, Begging, Threaten, Trade,
// Loan) makes only one Negotiation check after the space's demand (p.76). Success or
// a critical is the Deal: the defeat rewards, and the demon leaves. Any other result
// Breaks on the space the check was made from, so its Break field applies (p.75);
// a fumble's Break is Angry. The book does not say what a failure with the demand met
// does; the demandFailure table ruling: "break" (default) — the single check ends the
// talk on this space's Break; "arrow" — a met demand follows the black arrow and the
// talk ends on that space's Break, with no further check.
export function demandApproachOutcome(node, met, outcome, mode = ruling("demandFailure")) {
  const chart = CONFIG.SMT.talk.chart;
  if (!chart[node]) return null;
  if (outcome === "fumble") return { node, terminal: "angry" };
  if (outcome === "success" || outcome === "critical") return { node, terminal: "deal" };
  const next = mode === "arrow" && met ? chart[node][3] : null;
  if (next && next !== "deal" && chart[next]) return { node: next, terminal: chart[next][1] };
  return { node, terminal: chart[node][1] };
}
// p.76: an HP demand is damage that "cannot be reduced via any means", so paying it
// to 0 HP is Death. Whether a PC with less HP than the demand may pay is unstated.
export function hpDemandPayment(hp, amount, mode = ruling("hpDemandShort")) {
  const have = Math.max(0, Number(hp) || 0), owed = Math.max(0, Number(amount) || 0);
  if (have < owed && mode === "refuse") return { pay: false, hp: have, dies: false };
  const left = Math.max(0, have - owed);
  return { pay: true, hp: left, dies: left === 0 };
}

export function approachMode(name) {
  const key = talkKey(name);
  if (CONFIG.SMT.talk.demandApproaches.includes(key)) return "demand";
  return key === "stonehunt" ? "stone" : "ordinary";
}
function traitKey(value) {
  const key = String(value ?? "").trim().toLowerCase();
  return ({ woman: "female", man: "male" })[key] ?? key;
}
function matchesTrait(expression, actor) {
  const b = actor?.system?.behavior ?? {};
  const traits = [actor?.name, actor?.system?.species, actor?.system?.clan, b.personality,
    b.gender || actor?.system?.gender, b.age || actor?.system?.age]
    .filter(Boolean).map(traitKey);
  return String(expression).split("+").every(part => part.split(/[\/,]|\bor\b/i).some(v => {
    const key = traitKey(v);
    return !key || traits.includes(key);
  }));
}
export function conditionMatches(pair, speaker, subject) {
  const s = String(pair?.speaker ?? "").trim();
  const target = String(pair?.subject ?? "").trim();
  if (!s && !target) return false;
  if (/level higher/i.test(s)) return Number(speaker?.system?.level) > Number(subject?.system?.level);
  if (/level lower/i.test(s)) return Number(speaker?.system?.level) < Number(subject?.system?.level);
  return matchesTrait(s, speaker) && matchesTrait(target, subject);
}
export function classifyApproach(skill, speaker, subject, chance = 100) {
  if (!skill) return speaker?.type === "demon" ? "offend" : "normal";
  const key = talkKey(skill.name);
  if (key === "deathpact") return "impress";
  if (key === "beseech" && speaker.type === "demon" && speaker.system.level < subject.system.level) {
    return chance <= 65 ? "impress" : chance <= 90 ? "offend" : "normal";
  }
  if (key === "wooing" && speaker.type === "demon" && speaker.system.level > subject.system.level) {
    const extra = [{ speaker: "Female+Youth/Adult", subject: "Female+Child" }, { speaker: "Female+Adult", subject: "Female+Youth" }];
    if (extra.some(p => conditionMatches(p, speaker, subject))) return "impress";
  }
  const metadata = skill.system?.talk ?? skill.talk ?? {};
  if ((metadata.offend ?? []).some(p => conditionMatches(p, speaker, subject))) return "offend";
  if ((metadata.impress ?? []).some(p => conditionMatches(p, speaker, subject))) return "impress";
  return "normal";
}
export function supportPlan(name, state = {}) {
  const key = talkKey(name), failed = ["failure", "autoFail"].includes(state.outcome);
  let allowed = false;
  if (key === "haggle") allowed = state.phase === "demand" && state.demand === "macca";
  if (["arbitration", "maidensplea"].includes(key)) allowed = state.phase === "check" && state.terminal === "angry";
  if (key === "detain") allowed = state.phase === "check" && ["gift", "leave"].includes(state.terminal);
  if (key === "connection") allowed = failed && !!state.sameClan;
  if (["flatter", "intimidate", "nag"].includes(key)) allowed = failed && (!!state.met || !!state.impress);
  if (key === "wineparty") allowed = failed;
  if (key === "persuade") allowed = failed && String(state.subjectAge).toLowerCase() !== "child";
  return { allowed, key, restart: ["arbitration", "maidensplea", "detain"].includes(key),
    penalty: ["flatter", "intimidate", "nag"].includes(key),
    bonus: key === "maidensplea" ? 20 : key === "wineparty" ? 10 : 0 };
}

// Whether an actor update records the actor acting (p.75: an angry demon calms once
// it acts again). The ledger also carries the once-per-turn save lock and grid
// movement, and end-of-combat clears it; none of those is an action.
export function ledgerChangeIsAction(changed) {
  const ledger = changed?.system?.actionLedger ?? changed?.["system.actionLedger"];
  if (!ledger || typeof ledger !== "object") return false;
  return Object.keys(ledger).some(key => key !== "saveKey" && key !== "grid" && !key.startsWith("-="));
}

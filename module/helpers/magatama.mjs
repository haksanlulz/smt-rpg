// Magatama loadout rules (p.39). Pure: reads CONFIG.SMT, touches no documents.
//
// Rule, in brief (p.39): a Fiend may hold up to three Magatama at once but draws
// bonuses from only one. The active one may be switched freely out of combat, and
// not at all during it.
//
// Same rule as advancement.mjs and ailments.mjs: never import data/fields.mjs here.

// Whether an incoming update is a genuine switch of the active Magatama that combat
// forbids. Re-submitting the same id is not a switch — the sheet auto-saves on every
// change, so an unrelated edit must not be read as one.
export function blocksMagatamaSwitch({ current, incoming, inCombat = false } = {}) {
  if (!inCombat) return false;
  if (incoming === undefined || incoming === null) return false;
  return String(incoming) !== String(current ?? "");
}

// After the active Magatama changes, the stored current HP and MP that sit above the
// maximums it gives are lowered to them, so a later higher maximum does not raise them.
// `stored` is the actor's source system data, `derived` its prepared system data.
// Null when nothing needs lowering.
export function magatamaSwitchResources(stored = {}, derived = {}) {
  const update = {};
  for (const res of ["hp", "mp"]) {
    const value = Number(stored[res]?.value), max = Number(derived[res]?.max);
    if (Number.isFinite(value) && Number.isFinite(max) && value > max) update[`system.${res}.value`] = Math.max(0, max);
  }
  return Object.keys(update).length ? update : null;
}

// The ingested inventory flag and active selection are separate from carrying.
export function maxIngestedMagatama() {
  return CONFIG.SMT.magatama.maxIngested;
}

// Construction backlog only (p.34): all eligible class skills may be learned when
// creating a character above level one. Ordinary level-up chooses one through
// character-creation.mjs; changing the active Magatama never grants free skills.
export function magatamaLearnPlan({ skillList = [], level = 0, ownedNames = [], cap = null } = {}) {
  const limit = Number.isFinite(cap) ? cap : CONFIG.SMT.skillCap;
  const owned = new Set(ownedNames.map(n => String(n ?? "").trim().toLowerCase()));

  const earned = (skillList ?? [])
    .filter(s => s?.skillName && Number(s.learnLevel) <= Number(level))
    .sort((a, b) => (a.learnLevel - b.learnLevel) || a.skillName.localeCompare(b.skillName));

  const learn = [];
  const blocked = [];
  let room = limit - owned.size;
  for (const s of earned) {
    if (owned.has(s.skillName.trim().toLowerCase())) continue;
    if (room > 0) { learn.push(s); room -= 1; }
    else blocked.push(s);
  }
  return { learn, blocked, cap: limit };
}

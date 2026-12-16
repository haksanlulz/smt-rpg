// Optional Boss HP/MP List (pp.124-125): "If you'd like to align your boss HP and MP
// values to that of the original game, use the following list." With the bossList
// setting on, a Boss whose name is on the imported list takes the list's HP, MP, macca
// and EXP in place of the Boss trait's doubling and level bonus (p.123). The rows come
// from the user's PDF import (characterOptions.bossList); nothing is stored on actors.

export const LOCATION_FLAG = "bossListLocation";

export const bossListKey = name => String(name ?? "").normalize("NFKD").replace(/[^a-z0-9]/gi, "").toLowerCase();

export function bossListEnabled() {
  try { return game.settings.get("smt-rpg", "bossList") === true; } catch { return false; }
}

export function bossListRows() {
  try {
    const rows = game.settings.get("smt-rpg", "characterOptions")?.bossList;
    return Array.isArray(rows) ? rows : [];
  } catch { return []; }
}

// Every row that can describe this boss. A "(L80)" row applies at that level only and
// is preferred there; otherwise the unqualified rows, in book order.
export function bossListMatches(rows, { name, level }) {
  const key = bossListKey(name);
  if (!key) return [];
  const named = rows.filter(r => bossListKey(r?.name) === key);
  const leveled = named.filter(r => r.level !== null && r.level !== undefined && Number(r.level) === Number(level));
  return leveled.length ? leveled : named.filter(r => r.level === null || r.level === undefined);
}

// The row for this boss: the chosen location when it is one of the matches, else the first.
export function bossListRow(rows, { name, level, location }) {
  const matches = bossListMatches(rows, { name, level });
  return matches.find(r => r.location === location) ?? matches[0] ?? null;
}

// Called from a demon's or NPC's prepareDerivedData: the list row for this boss, or null.
export function bossListFor(system) {
  if (!system?.isBoss || !bossListEnabled()) return null;
  const actor = system.parent;
  const rows = bossListRows();
  const query = { level: system.level, location: actor?.getFlag?.("smt-rpg", LOCATION_FLAG) };
  const own = bossListRow(rows, { ...query, name: actor?.name });
  if (own) return { row: own, matches: bossListMatches(rows, { ...query, name: actor?.name }) };
  const printed = actor?.getFlag?.("smt-rpg", "sourceStatblock")?.name;
  const row = bossListRow(rows, { ...query, name: printed });
  return row ? { row, matches: bossListMatches(rows, { ...query, name: printed }) } : null;
}

// A foe's reward drops: the list's macca and EXP replace the entered ones for a listed boss.
export function foeDrops(system) {
  const drops = system?.drops ?? {};
  const row = system?.bossListRow;
  return row ? { ...drops, macca: row.macca, exp: row.exp } : drops;
}

// Current HP/MP after an isBoss toggle on a listed boss: the same fraction of the new
// maximum. Returns null when the list does not apply either side of the toggle.
export function listedToggleValues(system, willBeBoss) {
  if (!bossListEnabled()) return null;
  const listed = bossListFor({ isBoss: true, level: system.level, parent: system.parent });
  if (!listed) return null;
  const base = system._preBossMax;
  if (!base) return null;
  const out = {};
  for (const res of ["hp", "mp"]) {
    const from = willBeBoss ? base[res] : listed.row[res];
    const to = willBeBoss ? listed.row[res] : base[res];
    const value = Number(system[res]?.value) || 0;
    // p.53: multiply before dividing, and round the result down.
    out[res] = from > 0 ? Math.min(to, Math.floor(value * to / from)) : to;
  }
  return out;
}

// The HP/MP maxima a listed boss will have once an isBoss toggle lands: the list's
// row when it becomes a boss, the formula maxima when it stops. Null when the list
// does not apply, so the caller falls back to the p.123 doubling.
export function listedToggleMax(system, willBeBoss) {
  if (!bossListEnabled()) return null;
  const listed = bossListFor({ isBoss: true, level: system.level, parent: system.parent });
  const base = system._preBossMax;
  if (!listed || !base) return null;
  return willBeBoss ? { hp: listed.row.hp, mp: listed.row.mp } : { hp: base.hp, mp: base.mp };
}

// Re-derive every boss after the setting changes, and redraw its open sheet.
export function refreshBossActors() {
  const actors = [...(game.actors ?? [])];
  for (const scene of game.scenes ?? []) for (const token of scene.tokens ?? []) if (token.actor && !token.actorLink) actors.push(token.actor);
  for (const actor of actors) {
    if (!actor?.system?.isBoss) continue;
    actor.reset();
    if (actor.sheet?.rendered) actor.sheet.render();
  }
}

// Fiends and humans are player characters: their tokens link to the sheet, so damage,
// EXP, macca and rewards reach the character rather than a scene copy. Demons stay as
// the data gives them, because the same type serves the compendium's foes.
const PC_TYPES = new Set(["fiend", "human"]);
const FRIENDLY = 1;

// Prototype-token fields a new actor should get; explicit values in `data` win.
export function pcTokenDefaults(type, data = {}) {
  if (!PC_TYPES.has(type)) return {};
  const given = data.prototypeToken ?? {};
  const out = {};
  if (given.actorLink === undefined) out["prototypeToken.actorLink"] = true;
  if (given.disposition === undefined) out["prototypeToken.disposition"] = FRIENDLY;
  return out;
}

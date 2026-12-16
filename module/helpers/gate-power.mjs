// Optional Gate Power guidelines. Guidance for the GM: this names a demon's band
// against a scene's GP and reports where a group exceeds the counts of the p.274
// table, which alone sets them. It never blocks a group. Bands live in
// CONFIG.SMT.gatePower.

import { ruling } from "./rulings.mjs";

export const GP_FLAG = "gatePower";

export function gatePowerEnabled() {
  try { return game.settings.get("smt-rpg", "gatePower") === true; } catch { return false; }
}

// A scene's GP, or null when it has none.
export function sceneGatePower(scene) {
  const value = scene?.getFlag?.("smt-rpg", GP_FLAG);
  return Number.isSafeInteger(value) && value >= 1 ? value : null;
}

// The bands in force: p.274's table, or p.237's guideline (the gatePowerGuide ruling).
export function gatePowerBands() {
  return ruling("gatePowerGuide") === "p237" ? CONFIG.SMT.gatePower.bandsP237 : CONFIG.SMT.gatePower.bands;
}

export function gatePowerBand(level, gp) {
  const lv = Number(level), g = Number(gp);
  if (!Number.isFinite(lv) || !Number.isFinite(g)) return null;
  const offset = lv - g;
  return gatePowerBands().find(b => offset <= b.upTo) ?? null;
}

// How many of a band the guideline allows for this party size. "About half the number
// of PCs" rounds up, so a party of one or three still meets one or two.
export function bandLimit(band, partySize) {
  const pcs = Math.max(1, Math.floor(Number(partySize)) || 1);
  if (band.halfPcs) return Math.ceil(pcs / 2);
  return band.perPc ? band.perPc * pcs : band.max;
}

// Every guideline a group of levels exceeds, as { band, count, limit, kind }.
//   kind "count"   -- more of this band than the guideline allows
//   kind "minions" -- a boss-band foe has more company than printed
export function gatePowerWarnings(levels, gp, partySize) {
  const pcs = Math.max(1, Math.floor(Number(partySize)) || 1);
  const bands = levels.map(level => gatePowerBand(level, gp)).filter(Boolean);
  const count = new Map();
  for (const band of bands) count.set(band.key, (count.get(band.key) ?? 0) + 1);
  const warnings = [];
  const allWeak = bands.length > 0 && bands.every(b => b.key === "weak");
  for (const band of gatePowerBands()) {
    const n = count.get(band.key) ?? 0;
    if (!n) continue;
    if (band.allMustMatch) {
      // Weak foes alongside stronger ones count as basic encounter numbers (p.274).
      const limit = allWeak ? bandLimit(band, pcs) : pcs;
      const pool = allWeak ? n : n + (count.get("basic") ?? 0);
      if (pool > limit) warnings.push({ band: band.key, count: pool, limit, kind: "count" });
      continue;
    }
    if (band.key === "basic") {
      if (allWeak || count.has("weak")) continue;
      if (n > pcs) warnings.push({ band: band.key, count: n, limit: pcs, kind: "count" });
      continue;
    }
    const limit = bandLimit(band, pcs);
    if (n > limit) warnings.push({ band: band.key, count: n, limit, kind: "count" });
    if (Number.isInteger(band.minions)) {
      const company = bands.length - n;
      if (company > band.minions) warnings.push({ band: band.key, count: company, limit: band.minions, kind: "minions" });
    }
  }
  return warnings;
}

// below level 10 the guidelines "will feel more difficult" (p.237)
export function lowLevelParty(levels) {
  return levels.some(level => Number(level) < CONFIG.SMT.gatePower.lowLevelBelow);
}

// ---- encounter-builder controls (GM only, setting on) -------------------------------

const offsetText = (level, gp) => {
  const d = Number(level) - gp;
  return d === 0 ? "GP" : d > 0 ? `GP+${d}` : `GP${d}`;
};

// The text appended to a candidate's option: its offset and printed band.
export function bandText(level, gp) {
  const band = gp === null ? null : gatePowerBand(level, gp);
  if (!band) return "";
  return " " + game.i18n.format("SMT.Optional.GatePower.OptionBand", {
    offset: offsetText(level, gp), band: game.i18n.localize(`SMT.Optional.GatePower.Band.${band.key}`) });
}

export function gatePowerField(scene) {
  if (!scene) return "";
  const value = sceneGatePower(scene) ?? "";
  const label = foundry.utils.escapeHTML(game.i18n.localize("SMT.Optional.GatePower.Label"));
  const hint = foundry.utils.escapeHTML(game.i18n.localize("SMT.Optional.GatePower.FieldHint"));
  return `<div class="form-group"><label>${label} <input type="number" name="gatePower" min="1" step="1" value="${value}" /></label><p class="hint">${hint}</p></div>`;
}

// DialogV2 `render`: relabels every candidate as the GP field changes.
export function gatePowerRender(roster) {
  return (_event, dialog) => {
    const form = dialog.element.querySelector("form") ?? dialog.element;
    const input = form.querySelector('input[name="gatePower"]');
    const select = form.querySelector('select[name="demons"]');
    if (!input || !select) return;
    input.addEventListener("input", () => {
      const gp = readGatePower(input.value);
      for (const option of select.options) {
        const d = roster[Number(option.value)];
        if (d) option.textContent = `${d.name} (${d.level})${bandText(d.level, gp)}`;
      }
    });
  };
}

export function readGatePower(raw) {
  const n = Number(String(raw ?? "").trim());
  return String(raw ?? "").trim() && Number.isSafeInteger(n) && n >= 1 ? n : null;
}

// Store the GP the GM typed on the scene. A cleared field removes it.
export async function saveSceneGatePower(scene, raw) {
  if (!scene || raw === undefined) return;
  const gp = readGatePower(raw);
  if (gp === sceneGatePower(scene)) return;
  if (gp === null) await scene.unsetFlag("smt-rpg", GP_FLAG); // not read back: GM-typed guidance; a refusal keeps the old GP, which the next dialog shows
  else await scene.setFlag("smt-rpg", GP_FLAG, gp); // not read back: GM-typed guidance; a refusal keeps the old GP, which the next dialog shows
}

// Guidance only: warn about each exceeded guideline; the group is still built.
export function reportGatePower(levels, gp, partySize, partyLevels = []) {
  if (gp === null) return [];
  const warnings = gatePowerWarnings(levels, gp, partySize);
  const page = ruling("gatePowerGuide") === "p237" ? "237" : "274";
  for (const w of warnings) {
    ui.notifications.warn(game.i18n.format(w.kind === "minions" ? "SMT.Optional.GatePower.WarnMinions" : "SMT.Optional.GatePower.WarnCount", {
      gp, count: w.count, limit: w.limit, page, band: game.i18n.localize(`SMT.Optional.GatePower.Band.${w.band}`) }));
  }
  if (lowLevelParty(partyLevels)) ui.notifications.info(game.i18n.localize("SMT.Optional.GatePower.LowLevel"));
  return warnings;
}

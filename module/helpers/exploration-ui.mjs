import { allDemonStats, loadDemonStats, createDemonActor } from "./compendium.mjs";
import { activePartyActors } from "./party.mjs";
import { buildWeakGroup, buildMixedGroup } from "./encounter-builder.mjs";
import { isPlayerCharacter } from "./fate.mjs";
import * as gatePower from "./gate-power.mjs";

// Adapt owned skill fields to the p.277 composition rules. A world Actor is
// selected by document identity: two hand-built enemies can share a name.
function worldOpponents() {
  return game.actors.filter(actor => ["demon", "npc"].includes(actor.type) && !isPlayerCharacter(actor)).map(actor => ({
    actor, name: actor.name, level: actor.system.level, boss: actor.system.isBoss,
    affinities: actor.system.affinities,
    skills: actor.items.filter(item => item.type === "skill").map(item => ({
      name: item.name,
      element: item.system.skillType === "recovery" || item.system.element === "recovery" ? "healing" : item.system.element
    }))
  }));
}

// minimumEncounterLevel: Estoma's limit saved on a New-phase card, which still applies to
// that encounter after the spell itself has ended.
export async function showEncounterBuilder({ minimumEncounterLevel = 0 } = {}) {
  if (!game.user.isGM) return null;
  await loadDemonStats();
  const loc = key => game.i18n.localize(key), esc = value => foundry.utils.escapeHTML(String(value));
  const { explorationEffects, encounterPermitted } = await import("./exploration-effects.mjs");
  const current = explorationEffects(activePartyActors());
  const effects = { ...current, minimumEncounterLevel: Math.max(current.minimumEncounterLevel, Number(minimumEncounterLevel) || 0) };
  const imported = allDemonStats();
  const roster = (imported.length ? imported : worldOpponents())
    .filter(d => !d.boss && encounterPermitted({ level: d.level }, effects));
  if (!roster.length) {
    ui.notifications.info(loc("SMT.Encounter.NoCandidates"));
    return [];
  }
  // Optional Gate Power (p.274): the scene's GP labels each candidate's band.
  const gpScene = gatePower.gatePowerEnabled() ? globalThis.canvas?.scene ?? null : null;
  const gp = gatePower.sceneGatePower(gpScene);
  const result = await foundry.applications.api.DialogV2.prompt({
    window: { title: loc("SMT.Encounter.Builder") },
    classes: ["smt-scroll-dialog", "smt-multi-select-dialog"], position: { width: 560 },
    ...(gpScene ? { render: gatePower.gatePowerRender(roster) } : {}),
    content: "<p>" + loc("SMT.Encounter.BuilderHint") + "</p>" + gatePower.gatePowerField(gpScene) + '<select name="group" aria-label="' + foundry.utils.escapeHTML(loc("SMT.Encounter.GroupLabel")) + '"><option value="weak">' + loc("SMT.Encounter.WeakGroup") + '</option><option value="mixed">' + loc("SMT.Encounter.MixedGroup") + '</option></select><select name="demons" multiple size="12" aria-label="' + foundry.utils.escapeHTML(loc("SMT.Encounter.CandidatesLabel")) + '">' + roster.map((d, i) => '<option value="' + i + '">' + esc(d.name) + " (" + d.level + ")" + esc(gatePower.bandText(d.level, gp)) + "</option>").join("") + "</select>",
    ok: { label: loc("SMT.Encounter.Build"), callback: (_e, b) => ({
      group: b.form.elements.group.value,
      indices: [...b.form.elements.demons.selectedOptions].map(o => Number(o.value)),
      ...(gpScene ? { gatePower: b.form.elements.gatePower?.value } : {})
    }) }
  }).catch(() => null);
  if (!result) return null;
  const candidates = result.indices.map(i => roster[i]).filter(Boolean);
  if (!candidates.length) { ui.notifications.warn(loc("SMT.Encounter.NoneSelected")); return []; }
  const partySize = activePartyActors().length;
  const chosen = result.group === "mixed" ? buildMixedGroup(candidates, { partySize }) : buildWeakGroup(candidates, { partySize });
  if (gpScene) {
    await gatePower.saveSceneGatePower(gpScene, result.gatePower);
    gatePower.reportGatePower(chosen.map(d => d.level), gatePower.sceneGatePower(gpScene), partySize,
      activePartyActors().map(a => a.system?.level));
  }
  // p.277 keeps healing and debuffing demons out of a mixed group; say so rather than build nothing.
  if (!chosen.length) { ui.notifications.warn(loc("SMT.Encounter.NoMixedEligible")); return []; }
  const created = [];
  for (const row of chosen) {
    const actor = row.actor ? await row.actor.clone({}, {save: true}) : await createDemonActor(row.name);
    if (actor) created.push(actor);
  }
  return created;
}

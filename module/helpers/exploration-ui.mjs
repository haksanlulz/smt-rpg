import { allDemonStats, loadDemonStats, createDemonActor } from "./compendium.mjs";
import { activePartyActors } from "./party.mjs";
import { buildWeakGroup, buildMixedGroup } from "./encounter-builder.mjs";
import { isPlayerCharacter } from "./fate.mjs";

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

export async function showEncounterBuilder() {
  if (!game.user.isGM) return null;
  await loadDemonStats();
  const loc = key => game.i18n.localize(key), esc = value => foundry.utils.escapeHTML(String(value));
  const { explorationEffects, encounterPermitted } = await import("./exploration-effects.mjs");
  const effects = explorationEffects(activePartyActors());
  const imported = allDemonStats();
  const roster = (imported.length ? imported : worldOpponents())
    .filter(d => !d.boss && encounterPermitted({ level: d.level }, effects));
  if (!roster.length) {
    ui.notifications.info(loc("SMT.Encounter.NoCandidates"));
    return [];
  }
  const result = await foundry.applications.api.DialogV2.prompt({
    window: { title: loc("SMT.Encounter.Builder") },
    content: "<p>" + loc("SMT.Encounter.BuilderHint") + '</p><select name="group" aria-label="' + foundry.utils.escapeHTML(loc("SMT.Encounter.GroupLabel")) + '"><option value="weak">' + loc("SMT.Encounter.WeakGroup") + '</option><option value="mixed">' + loc("SMT.Encounter.MixedGroup") + '</option></select><select name="demons" multiple size="12" aria-label="' + foundry.utils.escapeHTML(loc("SMT.Encounter.CandidatesLabel")) + '">' + roster.map((d, i) => '<option value="' + i + '">' + esc(d.name) + " (" + d.level + ")</option>").join("") + "</select>",
    ok: { label: loc("SMT.Encounter.Build"), callback: (_e, b) => ({
      group: b.form.elements.group.value,
      indices: [...b.form.elements.demons.selectedOptions].map(o => Number(o.value))
    }) }
  }).catch(() => null);
  if (!result) return null;
  const candidates = result.indices.map(i => roster[i]).filter(Boolean);
  if (!candidates.length) { ui.notifications.warn(loc("SMT.Encounter.NoneSelected")); return []; }
  const partySize = activePartyActors().length;
  const chosen = result.group === "mixed" ? buildMixedGroup(candidates, { partySize }) : buildWeakGroup(candidates, { partySize });
  const created = [];
  for (const row of chosen) {
    const actor = row.actor ? await row.actor.clone({}, {save: true}) : await createDemonActor(row.name);
    if (actor) created.push(actor);
  }
  return created;
}

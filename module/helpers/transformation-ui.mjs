import { partyState, activePartyActors } from "./party.mjs";
import { fusePartyDemons, inheritanceOptions, manifestDemon, evolveDemon, evolveManikin, sakahagiAvailable, isManikin } from "./transformations.mjs";
import { formatText, htmlText } from "./text.mjs";
import { guardFormValidity } from "./dialog-validity.mjs";
const loc = key => game.i18n.localize(key);
const esc = value => foundry.utils.escapeHTML(String(value ?? ""));
const select = (name, options, label = null) => `<select name="${name}"${label ? ` aria-label="${esc(label)}"` : ""}>${options.map(([value, label]) => `<option value="${esc(value)}">${esc(label)}</option>`).join("")}</select>`;

export async function chooseInheritance({ payload, initial, candidates, allowed, recipe }) {
  const options = inheritanceOptions(candidates, payload.system, initial, { count: allowed, hasWings: true, mitama: recipe?.kind === "mitama" });
  const cap = Math.max(0, Math.min(allowed, CONFIG.SMT.fusion.skillCap - initial.length));
  const content = `<p>${esc(payload.name)} — ${loc("SMT.Level")} ${recipe?.level ?? payload.system.level}</p>`
    + `<p>${Object.keys(CONFIG.SMT.stats).map(stat => `${loc(CONFIG.SMT.stats[stat])}: ${payload.system[stat]}`).join(" · ")}</p>`
    + (payload.system.fateMaxPenalty ? `<p>${formatText("SMT.Transform.FatePenalty", { penalty: payload.system.fateMaxPenalty })}</p>` : "")
    + `<p>${loc("SMT.Transform.InitialSkills")}: ${initial.map(i => esc(i.name)).join(", ")}</p>`
    + `<fieldset class="smt-party-members"><legend>${formatText("SMT.Transform.ChooseSkills", { count: cap })}</legend>`
    + options.map(item => `<label><input type="checkbox" name="skill" value="${esc(item.name)}">${esc(item.name)}</label>`).join("") + "</fieldset>"
    + (options.some(item => /^wing buffet$/i.test(item.name)) ? `<p><label><input type="checkbox" name="hasWings">${loc("SMT.Transform.HasWings")}</label></p>` : "");
  return foundry.applications.api.DialogV2.prompt({
    window: { title: loc("SMT.Transform.Inheritance") }, classes: ["smt-scroll-dialog"], content,
    // A pick over the limit marks the group invalid, so confirming keeps the dialog open.
    render: (event, dialog) => {
      guardFormValidity(event, dialog);
      const boxes = [...dialog.element.querySelectorAll('[name="skill"]')];
      const message = game.i18n.format("SMT.Transform.ChooseSkills", { count: cap });
      const sync = () => boxes[0]?.setCustomValidity(boxes.filter(box => box.checked).length > cap ? message : "");
      dialog.element.addEventListener("change", sync);
      sync();
    },
    ok: { label: loc("SMT.Transform.Confirm"), callback: (_e, button) => ({
      names: [...button.form.querySelectorAll('[name="skill"]:checked')].map(input => input.value),
      hasWings: !!button.form.elements.hasWings?.checked
    }) }, rejectClose: false
  }).catch(() => null);
}

export async function showFusionDialog() {
  if (!game.user.isGM) { ui.notifications.warn(loc("SMT.Warnings.FusionGM")); return null; }
  const state = partyState();
  const cards = state.cards.map(card => [`card:${card.id}`, `${card.name} (${card.actorData.system.level})`]);
  const pcs = activePartyActors().filter(actor => actor.type === "demon").map(actor => [`pc:${actor.id}`, `${actor.name} (${actor.system.level})`]);
  if (cards.length < 1 || cards.length + pcs.length < 2) { ui.notifications.warn(loc("SMT.Transform.NeedCards")); return null; }
  const choice = await foundry.applications.api.DialogV2.prompt({
    window: { title: loc("SMT.Fusion.Title") },
    content: `<p>${loc("SMT.Transform.FusionHint")}</p>`
      + `<label>${loc("SMT.Fusion.IngredientA")}${select("first", cards.length === 1 ? [...pcs, ...cards] : [...cards, ...pcs])}</label>`
      + `<label>${loc("SMT.Fusion.IngredientB")}${select("second", cards.length > 1 ? [...cards.slice(1), cards[0]] : cards)}</label>`
      + `<label>${loc("SMT.Transform.Sacrifice")}${select("third", [["", loc("SMT.None")], ...cards])}</label>`,
    ok: { label: loc("SMT.Transform.Preview"), callback: (_e, b) => [b.form.elements.first.value, b.form.elements.second.value, b.form.elements.third.value].filter(Boolean) },
    rejectClose: false
  }).catch(() => null);
  if (!choice) return null;
  const options = { cardIds: choice.filter(value => value.startsWith("card:")).map(value => value.slice(5)),
    pcId: choice.find(value => value.startsWith("pc:"))?.slice(3) ?? "" };
  try {
    const result = await fusePartyDemons(options);
    if (result) ui.notifications.info(game.i18n.format("SMT.Transform.Completed", { name: result.name }));
    return result;
  } catch (error) { ui.notifications.warn(loc(error.message)); return null; }
}

export async function showManifestationDialog() {
  if (!game.user.isGM) return null;
  const cards = partyState().cards.map(card => [card.id, `${card.name} (${card.actorData.system.level})`]);
  const pcs = activePartyActors().filter(actor => ["human", "demon"].includes(actor.type)).map(actor => [actor.id, actor.name]);
  if (!cards.length || !pcs.length) { ui.notifications.warn(loc("SMT.Transform.NeedCards")); return null; }
  const choice = await foundry.applications.api.DialogV2.prompt({
    window: { title: loc("SMT.Transform.Manifest") },
    content: `<p>${loc("SMT.Transform.ManifestHint")}</p>${select("actor", pcs, loc("SMT.Transform.CharacterLabel"))}${select("card", cards, loc("SMT.Party.Cards"))}`,
    ok: { label: loc("SMT.Transform.Preview"), callback: (_e, b) => ({ actor: game.actors.get(b.form.elements.actor.value), cardId: b.form.elements.card.value }) }, rejectClose: false
  }).catch(() => null);
  if (!choice) return null;
  try { return await manifestDemon(choice); } catch (error) { ui.notifications.warn(loc(error.message)); return null; }
}

export async function showEvolutionDialog(actor = null) {
  if (!game.user.isGM) return null;
  // Demons follow their evolve path; a Manikin evolves to Sakahagi (p.47).
  const pcs = activePartyActors().filter(pc => (pc.type === "demon" && pc.system.evolvePath?.demonName) || sakahagiAvailable(pc));
  if (actor) pcs.splice(0, pcs.length, actor);
  if (!pcs.length) { ui.notifications.warn(loc("SMT.Transform.CannotEvolve")); return null; }
  const target = pc => isManikin(pc) ? CONFIG.SMT.manikin.evolution : pc.system.evolvePath?.demonName;
  const choice = await foundry.applications.api.DialogV2.prompt({
    window: { title: loc("SMT.Transform.Evolve") },
    content: select("actor", pcs.map(pc => [pc.id, `${pc.name} → ${target(pc)}`]), loc("SMT.Transform.CharacterLabel"))
      + `<label><input type="checkbox" name="starterException">${loc("SMT.Transform.StarterException")}</label>`
      + (pcs.some(isManikin) ? `<label><input type="checkbox" name="evilTendency">${loc("SMT.Transform.SakahagiTendencyConfirm")}</label>` : ""),
    ok: { label: loc("SMT.Transform.Preview"), callback: (_e, b) => ({ actor: game.actors.get(b.form.elements.actor.value),
      starterException: b.form.elements.starterException.checked, evilTendency: !!b.form.elements.evilTendency?.checked }) }, rejectClose: false
  }).catch(() => null);
  if (!choice) return null;
  try {
    if (isManikin(choice.actor)) return await evolveManikin({ actor: choice.actor, evilTendency: choice.evilTendency });
    return await evolveDemon({ actor: choice.actor, starterException: choice.starterException });
  } catch (error) { ui.notifications.warn(loc(error.message)); return null; }
}

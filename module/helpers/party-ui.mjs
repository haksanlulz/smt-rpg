import { reportActionError } from "./action-guard.mjs";
import { partyState, setPartyMembers, recordDemonCard, reconstructCard, consumeDemonCards, reconstructionPrice,
  activePartyActors, activePartyLevel } from "./party.mjs";
const loc = key => game.i18n.localize(key);
const esc = value => foundry.utils.escapeHTML(String(value ?? ""));
const select = (name, entries, label = null) => '<select name="' + name + '"' + (label ? ' aria-label="' + esc(label) + '"' : "") + '>' + entries.map(([id, label]) => '<option value="' + esc(id) + '">' + esc(label) + "</option>").join("") + "</select>";

// The Cooldown (pp.54, 88): scenario EXP for each PC the GM confirms stayed to the end.
export async function openCooldownDialog() {
  const { grantScenarioExp, scenarioExp, scenarioExpPaidFor } = await import("./rewards.mjs");
  const members = activePartyActors(), partyLevel = activePartyLevel(), session = partyState().session;
  if (!members.length) { ui.notifications.warn(loc("SMT.Cooldown.NoParty")); return 0; }
  const rows = members.map(actor => {
    const paid = scenarioExpPaidFor(actor, session);
    return '<label><input type="checkbox" name="pc" value="' + esc(actor.id) + '"' + (paid ? "" : " checked") + ">"
      + esc(actor.name) + (paid ? " (" + esc(loc("SMT.Cooldown.AlreadyPaid")) + ")" : "") + "</label>";
  }).join("");
  const ids = await foundry.applications.api.DialogV2.prompt({
    window: { title: loc("SMT.Cooldown.Title") },
    content: "<p>" + esc(game.i18n.format("SMT.Cooldown.Hint", { exp: scenarioExp(partyLevel), level: partyLevel })) + "</p>" + '<div class="smt-party-members">' + rows + "</div>",
    ok: { label: loc("SMT.Cooldown.Award"), callback: (_e, b) => [...b.form.querySelectorAll('input[name="pc"]:checked')].map(i => i.value) },
    rejectClose: false
  }).catch(() => null);
  // Optional Alignment (p.88): character evaluations follow the EXP, so an empty
  // EXP pick still reaches them; closing the prompt cancels the whole Cooldown.
  const { alignmentEnabled } = await import("./alignment.mjs");
  const evaluate = async () => {
    if (!alignmentEnabled()) return;
    const { openAlignmentDialog, rollAlignments } = await import("./alignment.mjs");
    await rollAlignments(await openAlignmentDialog(members, { session }), { session });
  };
  if (!ids?.length) { if (ids) await evaluate(); return 0; }
  const exp = await grantScenarioExp(members.filter(actor => ids.includes(actor.id)), { partyLevel, session });
  await evaluate();
  return exp;
}

export async function openPartyDialog({ members: pendingMembers = null } = {}) {
  const state = partyState();
  const checkedIds = pendingMembers ?? state.memberIds;
  const actors = game.actors.filter(a => ["fiend", "human", "demon"].includes(a.type));
  const members = actors.map(a => '<label><input type="checkbox" name="member" value="' + esc(a.id) + '" ' + (checkedIds.includes(a.id) ? "checked" : "") + (game.user.isGM ? "" : " disabled") + ">" + esc(a.name) + "</label>").join("");
  const cards = state.cards.map(c => [c.id, c.name + " (" + c.actorData.system.level + ")"]);
  const records = Object.entries(state.records).map(([key, c]) => [key, c.name + " — " + reconstructionPrice(c.actorData.system.level)]);
  const content = "<h3>" + loc("SMT.Party.Members") + '</h3><div class="smt-party-members">' + members + "</div>"
    + "<h3>" + loc("SMT.Party.Cards") + " (" + state.cards.length + ")</h3>" + select("card", cards, loc("SMT.Party.Cards"))
    + "<h3>" + loc("SMT.Party.Records") + "</h3>" + select("record", records, loc("SMT.Party.Records"))
    + "<label>" + loc("SMT.Party.Payer") + select("payer", actors.map(a => [a.id, a.name])) + "</label>"
    + "<p>" + loc("SMT.Party.Cycle") + ": " + state.cycle + "</p>"
    + "<p>" + loc("SMT.Kagutsuchi.Phase") + ": " + game.settings.get("smt-rpg", "kagutsuchiPhase") + "</p>";
  const actions = game.user.isGM ? ["save", "record", "reconstruct", "view", "discard", "fuse", "manifest", "evolve", "nextScene", "randomPhase", "sudden", "buildEncounter", "reason", "cooldown", "close"] : ["view", "reason", "close"];
  // Optional danger levels (p.56): a GM action, only while the rule is on.
  if (game.user.isGM && game.settings.get("smt-rpg", "optionalDangerLevels") === true) actions.splice(actions.indexOf("close"), 0, "danger");
  const actionLabel = action => action === "danger" ? "SMT.Optional.Flavor.Danger.Title" : "SMT.Party.Action." + action;
  const result = await foundry.applications.api.DialogV2.wait({
    classes: ["smt-party-dialog", "smt-scroll-dialog"], position: { width: 760 },
    window: { title: loc("SMT.Party.Title") }, content,
    buttons: actions.map(action => ({ action, label: loc(actionLabel(action)), callback: (_e, b) => ({
      action, card: b.form.elements.card?.value, record: b.form.elements.record?.value, payer: b.form.elements.payer?.value,
      members: [...b.form.querySelectorAll('input[name="member"]:checked')].map(i => i.value)
    }) })), rejectClose: false
  }).catch(() => null);
  if (!result || result.action === "close") return null;
  let failed = false;
  try {
    if (["fuse", "manifest", "evolve"].includes(result.action)) {
      const { showFusionDialog, showManifestationDialog, showEvolutionDialog } = await import("./transformation-ui.mjs");
      await ({ fuse: showFusionDialog, manifest: showManifestationDialog, evolve: showEvolutionDialog })[result.action]();
    }
    if (result.action === "reason") {
      const { openReasonDialog } = await import("./reason-ui.mjs");
      await openReasonDialog();
    }
    if (result.action === "cooldown") await openCooldownDialog();
    if (result.action === "danger") {
      const { openDangerDialog } = await import("./flavor.mjs");
      await openDangerDialog();
    }
    if (result.action === "save") await setPartyMembers(result.members);
    if (result.action === "record") await recordDemonCard(result.card);
    if (result.action === "reconstruct") await reconstructCard(result.record, game.actors.get(result.payer));
    if (result.action === "discard") {
      const card = state.cards.find(c => c.id === result.card);
      const sure = card && await foundry.applications.api.DialogV2.confirm({
        window: { title: loc("SMT.Party.Action.discard") },
        content: "<p>" + foundry.utils.escapeHTML(game.i18n.format("SMT.Party.DiscardConfirm", { name: card.name })) + "</p>",
        rejectClose: false
      });
      if (sure) await consumeDemonCards([result.card]);
    }
    if (result.action === "view") {
      const card = state.cards.find(c => c.id === result.card);
      if (card) new CONFIG.Actor.documentClass(card.actorData).sheet.render(true);
    }
    if (result.action === "nextScene") {
      const { advanceKagutsuchi } = await import("./kagutsuchi.mjs");
      await advanceKagutsuchi(1);
    }
    if (result.action === "randomPhase") {
      const { randomizeKagutsuchi } = await import("./kagutsuchi.mjs");
      await randomizeKagutsuchi();
    }
    if (result.action === "sudden") {
      const { startNegotiation } = await import("./negotiation.mjs");
      const target = game.user.targets.first()?.actor, talker = game.actors.get(result.payer);
      if (target && talker) await startNegotiation({ talker, target, sudden: true });
      else ui.notifications.warn(loc("SMT.Warnings.NoTargets"));
    }
    if (result.action === "buildEncounter") {
      const { showEncounterBuilder } = await import("./exploration-ui.mjs");
      await showEncounterBuilder();
    }
  } catch (error) { failed = true; reportActionError(error); }
  // Unsaved member ticks survive the other actions and a Save that did not land.
  const unsaved = game.user.isGM && (result.action !== "save" || failed)
    && [...result.members].sort().join() !== [...partyState().memberIds].sort().join();
  return openPartyDialog({ members: unsaved ? result.members : null });
}

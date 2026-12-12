import { partyState, activePartyActors, changeParty } from "./party.mjs";
import { contributeReason, grantHimorogi, useHimorogi, summonOuterGod, startNewSession } from "./reason.mjs";
export async function openReasonDialog() {
  const loc = key => game.i18n.localize(key), esc = value => foundry.utils.escapeHTML(String(value ?? ""));
  const select = (name, options, label = null) => '<select name="' + name + '"' + (label ? ' aria-label="' + esc(label) + '"' : "") + '>' + options.map(([id, text]) => '<option value="' + esc(id) + '">' + esc(text) + "</option>").join("") + "</select>";
  const state = partyState(), members = activePartyActors();
  const { canCancelPendingAttack } = await import("./combat-sequence.mjs");
  const messages = [...game.messages].filter(canCancelPendingAttack);
  const content = "<label>" + loc("SMT.Reason.Character") + select("actor", members.map(a => [a.id, a.name])) + "</label>"
    + "<p>" + members.map(a => esc(a.name) + ": " + Object.entries(a.system.endorsements)
      .map(([faction, points]) => esc(faction) + ": " + esc(points)).join(" · ")).join("<br>") + "</p>"
    + "<label>" + loc("SMT.Reason.Faction") + '<input name="faction" type="text"></label>'
    + "<h3>" + loc("SMT.Himorogi.Title") + "</h3>"
    + select("himorogi", state.himorogi.map(h => [h.id, h.name + " (" + h.magatsuhi + ")"]), loc("SMT.Himorogi.Title"))
    + select("effect", CONFIG.SMT.himorogi.effects.map(e => [e, loc("SMT.Himorogi.Effect." + e)]), loc("SMT.Himorogi.EffectLabel"))
    + "<label>" + loc("SMT.Himorogi.Pending") + select("message", messages.map(m => [m.id, m.speaker?.alias || m.id])) + "</label>"
    + "<label>" + loc("SMT.Himorogi.Stored") + '<input name="magatsuhi" type="number" min="0" step="1" value="' + (state.himorogi[0]?.magatsuhi ?? 0) + '"></label>'
    + "<h3>" + loc("SMT.Himorogi.Summon") + "</h3>"
    + select("god", CONFIG.SMT.himorogi.gods.map(g => [g, g]), loc("SMT.Himorogi.Summon"))
    + '<label><input type="checkbox" name="holy">' + loc("SMT.Himorogi.HolyGround") + "</label>";
  const actions = game.user.isGM ? ["contribute", "grant", "use", "setMagatsuhi", "summon", "session", "close"] : ["contribute", "close"];
  const result = await foundry.applications.api.DialogV2.wait({ window: { title: loc("SMT.Reason.Title") }, content,
    buttons: actions.map(action => ({ action, label: loc("SMT.Reason.Action." + action), callback: (_e,b) => ({
      action, actor: b.form.elements.actor.value, faction: b.form.elements.faction.value.trim(),
      himorogi: b.form.elements.himorogi.value, effect: b.form.elements.effect.value, message: b.form.elements.message.value,
      god: b.form.elements.god.value, holy: b.form.elements.holy.checked, magatsuhi: Number(b.form.elements.magatsuhi.value)
    }) })), rejectClose: false,
    render: (_event, dialog) => {
      const select = dialog.element.querySelector('[name="himorogi"]'), stored = dialog.element.querySelector('[name="magatsuhi"]');
      select?.addEventListener("change", () => {
        const chosen = state.himorogi.find(h => h.id === select.value);
        if (chosen && stored) stored.value = chosen.magatsuhi;
      });
    }
  }).catch(() => null);
  if (!result || result.action === "close") return;
  const actor = game.actors.get(result.actor);
  if (result.action === "contribute" && actor && result.faction) await contributeReason(actor, result.faction);
  if (result.action === "grant") await grantHimorogi();
  if (result.action === "session") await startNewSession();
  if (result.action === "setMagatsuhi" && Number.isInteger(result.magatsuhi) && result.magatsuhi >= 0) await changeParty(s => {
    const h = s.himorogi.find(i => i.id === result.himorogi); if (h) h.magatsuhi = result.magatsuhi;
  });
  if (result.action === "use") {
    const used = await useHimorogi(result.himorogi, result.effect, { target: actor, message: game.messages.get(result.message) });
    if (!used) ui.notifications.warn(loc("SMT.Himorogi.Unavailable"));
  }
  if (result.action === "summon") {
    const summoned = await summonOuterGod(actor, result.himorogi, result.god, { holyGround: result.holy });
    if (!summoned) ui.notifications.warn(loc("SMT.Himorogi.SummonBlocked"));
  }
  return openReasonDialog();
}

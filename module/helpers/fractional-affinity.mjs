// p.65 specifies affinity interactions with damage and ailments; p.102 separately
// describes direct HP reduction without a power value. Make the unresolved
// absolute-affinity interaction an explicit GM ruling for this particular use.
export async function adjudicateFractionalAffinity(target, { affinity, skillName }) {
  const esc = foundry.utils.escapeHTML ?? (s => s);
  let choice = "block";
  if (game.user.isGM && foundry.applications.api?.DialogV2?.wait) {
    choice = await foundry.applications.api.DialogV2.wait({
      window: { title: game.i18n.localize("SMT.Fractional.RulingTitle") },
      content: `<p>${esc(game.i18n.format("SMT.Fractional.RulingPrompt", { name: target.name, skill: skillName, affinity }))}</p>`,
      buttons: [
        { action: "block", label: game.i18n.localize("SMT.Fractional.Block"), default: true },
        { action: "apply", label: game.i18n.localize("SMT.Fractional.Apply") }
      ], close: () => "block"
    }).catch(() => "block");
  }
  const apply = choice === "apply";
  await ChatMessage.create({ speaker: ChatMessage.getSpeaker({ actor: target }),
    content: `<p>${esc(game.i18n.format("SMT.Fractional.RulingRecorded", { name: target.name, skill: skillName, affinity,
      choice: game.i18n.localize(apply ? "SMT.Fractional.Apply" : "SMT.Fractional.Block") }))}</p>` });
  return apply;
}

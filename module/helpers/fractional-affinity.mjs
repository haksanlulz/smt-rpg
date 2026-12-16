import { ruling } from "./rulings.mjs";

// p.65's Null, Drain and Repel speak of damage and ailments; p.97 says a skill that does
// not say "Deals damage" or "Drains" "does not deal damage at all"; p.102's skills that
// reduce HP to a fraction say neither. The fractionalAffinity table ruling: "apply"
// (default) lets the reduction land through Null/Drain/Repel, "block" stops it, "ask"
// puts each case to the GM.
export async function adjudicateFractionalAffinity(target, { affinity, skillName }) {
  const esc = foundry.utils.escapeHTML ?? (s => s);
  const mode = ruling("fractionalAffinity");
  let choice = mode === "apply" ? "apply" : "block";
  if (mode === "ask" && game.user.isGM && foundry.applications.api?.DialogV2?.wait) {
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

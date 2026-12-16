import { ledgerKey, spendUse } from "./uses.mjs";
import { bossSkillAllowed } from "./boss-skills.mjs";
import { isMuteSealed } from "./ailments.mjs";
import { checkedSetFlag, checkedUnsetFlag, WriteRefused } from "./write-check.mjs";

// A refused list position is reported; the next action reads the position that stands.
async function landedOrWarn(write) {
  try { await write(); return true; }
  catch (error) {
    if (!(error instanceof WriteRefused)) throw error;
    ui.notifications.warn(game.i18n.localize("SMT.Write.Refused")); return false;
  }
}

// Printed NPC procedure, p.69. The optional random method preserves the numbered
// rows: passive/empty results and 9/10 become a basic strike rather than rerolling.
export function npcActionPlan(actor, { index = 0, randomRoll = null } = {}) {
  const skills = actor.items.filter(i => i.type === "skill");
  const active = skills.filter(i => i.system.skillType !== "passive");
  let skill;
  if (randomRoll !== null) skill = randomRoll >= 1 && randomRoll <= CONFIG.SMT.skillCap ? skills[randomRoll - 1] : null;
  else {
    skill = actor.system.hp.value <= actor.system.hp.max / 2
      ? active.find(i => i.system.skillType === "recovery" && !i.system.revive && (i.system.power > 0 || i.system.healFull)) : null;
    skill ??= active[index % active.length];
  }
  const nextIndex = active.length ? (index + 1) % active.length : 0;
  if (!skill || skill.system.skillType === "passive" || !bossSkillAllowed(actor, skill)) return { basicStrike: true, nextIndex };
  const cost = skill.system.cost;
  if ((cost?.resource !== "none" && cost?.value > (actor.system[cost.resource]?.value ?? 0))
      || (actor.system.ailment === "mute" && isMuteSealed(skill.system))) return { basicStrike: true, nextIndex };
  const limit = skill.system.useLimit;
  if (limit && !spendUse({ ...limit, spent: actor.system.useLedger?.[ledgerKey(limit.period,skill.name)] ?? 0 }).allowed) return { basicStrike: true, nextIndex };
  return { skillId: skill.id, selfTarget: skill.system.skillType === "recovery", nextIndex };
}

// p.69 runs the list "starting from the top", so each encounter begins it afresh.
export async function resetNPCSequence(actor) {
  if (actor?.getFlag?.("smt-rpg", "npcActionIndex")) await landedOrWarn(() => checkedUnsetFlag(actor, "smt-rpg", "npcActionIndex"));
}

export async function takeNPCAction(actor, { random = false } = {}) {
  if (!game.user.isGM || !["demon", "npc"].includes(actor.type)) return;
  const index = Number(actor.getFlag("smt-rpg", "npcActionIndex")) || 0;
  const roll = random ? await new Roll("1d10").evaluate() : null;
  const plan = npcActionPlan(actor, { index, randomRoll: roll?.total ?? null });
  const { getAutoTargets, performBasicStrike } = await import("./combat.mjs");
  const item = plan.skillId ? actor.items.get(plan.skillId) : null;
  const previous = [...game.user.targets];
  const own = actor.getActiveTokens()[0];
  const choices = plan.selfTarget ? [own].filter(Boolean) : getAutoTargets(actor,"All Foes");
  // The procedure chooses the action; the GM's existing target wins when legal.
  // Otherwise choose one enemy, or the caster for the prescribed half-HP recovery.
  const selected = plan.selfTarget ? choices : previous.filter(t => choices.some(c => c.id === t.id));
  const target = selected[0] ?? choices[0];
  if (!target) { ui.notifications.warn(game.i18n.localize("SMT.Warnings.NoTargets")); return; }
  canvas.tokens.setTargets([target.id]);
  try {
    if (roll) await roll.toMessage({ speaker: ChatMessage.getSpeaker({actor}), flavor: game.i18n.localize("SMT.Combat.RandomNPC") });
    const before = JSON.stringify(actor.system.actionLedger ?? {});
    const result = await (item ? item.use() : performBasicStrike(actor));
    if (!random && (result || before !== JSON.stringify(actor.system.actionLedger ?? {}))) await landedOrWarn(() => checkedSetFlag(actor, "smt-rpg", "npcActionIndex", plan.nextIndex));
    return result;
  } finally { canvas.tokens.setTargets(previous.map(t => t.id)); }
}

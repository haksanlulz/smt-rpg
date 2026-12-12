import { formatText, htmlText } from "./text.mjs";
// Fleeing (p.70). Pure: reads CONFIG.SMT, touches no document.
//
// Rule, in brief (see p.70 for the printed text): fleeing is available in any
// non-Boss encounter. Opposing combatants choose whether to block it. Unblocked,
// it simply succeeds; no roll. If every member of a side flees, combat ends.
//
// Blocked, the escapee rolls a dodge check, with +20% when their side outnumbers
// the enemy. A critical takes one extra ally out with them. A fumble offers every
// enemy a chance at a basic strike against them, which cannot trigger Counter.
//
// ─── The default is SUCCESS, not a roll ──────────────────────────────────────
// Unblocked fleeing is automatic. A check only exists because somebody chose to stop it,
// which makes "was it blocked" the first question and the roll the exception. Prompting
// for a dodge check every time would quietly invent a failure mode the book does not
// have — and it is the shape most likely to be built by reflex, since every other
// escape-shaped rule in the system rolls for it.
//
// ─── The +20% is scoped to the blocked branch ────────────────────────────────
// "When this happens" refers to the dodge check, so the outnumbering bonus exists only
// where there is a roll to apply it to. It cannot make an automatic escape more
// automatic, and reading it as a general flee bonus would leave dead arithmetic sitting
// on the auto path.

// Whether an encounter can be fled at all: "any non-Boss encounter".
export function fleeAllowed({ enemyIsBoss = false } = {}) {
  return !(CONFIG.SMT.flee.bossBlocks && enemyIsBoss);
}

// "if there are more friendly combatants than enemy combatants". The fleeing character
// counts among the friendly ones — they are a combatant on that side, and the sentence
// draws no distinction. [inferred: the book does not say whether the escapee is counted]
export function fleeTnBonus({ allies = 0, enemies = 0 } = {}) {
  const a = Number.isFinite(allies) ? Math.floor(allies) : 0;
  const e = Number.isFinite(enemies) ? Math.floor(enemies) : 0;
  return a > e ? CONFIG.SMT.flee.outnumberedBonus : 0;
}

// What an attempt costs. `automatic` short-circuits everything below it.
export function fleePlan({ blocked = false, allies = 0, enemies = 0, dodgeTn = 0 } = {}) {
  if (!blocked) return { automatic: true, tn: 0, bonus: 0 };
  const bonus = fleeTnBonus({ allies, enemies });
  const base = Number.isFinite(dodgeTn) ? Math.max(0, Math.floor(dodgeTn)) : 0;
  return { automatic: false, tn: base + bonus, bonus };
}

// What a resolved blocked attempt produces.
//
// The fumble clause carries `noCounter` because p.70 says so in as many words, and the
// same flag already exists for it — the counterattack spec cites this exact sentence as
// one of its two carve-outs.
export function fleeResult({ isSuccess = false, isCritical = false, isFumble = false } = {}) {
  if (isFumble) {
    return { escaped: false, extraAllyMayFlee: false, freeStrikes: true, noCounter: true };
  }
  if (isCritical) {
    return { escaped: true, extraAllyMayFlee: true, freeStrikes: false, noCounter: true };
  }
  return { escaped: !!isSuccess, extraAllyMayFlee: false, freeStrikes: false, noCounter: true };
}

// "If all members of one side flee, then combat ends." Counts who is LEFT, not who left.
export function combatEndsOnFlee({ remainingOnSide = 0 } = {}) {
  const left = Number.isFinite(remainingOnSide) ? Math.floor(remainingOnSide) : 0;
  return left <= 0;
}

// ---------------------------------------------------------------- Foundry side

// Attempt to flee (p.70). Asks whether anyone is blocking, because the book gives that
// choice to the opposing combatants and nothing in the system can read their intent —
// "opposing combatants may DECIDE whether they wish to block". Defaulting either way
// would be answering for them.
export async function attemptFlee(actor) {
  if (!actor) return null;
  if (!game.user.isGM) {
    const { runRelayed } = await import("./socket.mjs");
    const { getTokenUuid } = await import("./combat.mjs");
    return runRelayed("fleeAttempt", { actorTokenUuid: getTokenUuid(actor) ?? actor.id });
  }
  const combat = game.combat;
  if (!combat?.started) {
    ui.notifications.warn(game.i18n.localize("SMT.Flee.NotInCombat"));
    return null;
  }

  const { allegiance, departActors } = await import("./party.mjs");
  const own = combat.combatants.find(c => c.actor?.uuid === actor.uuid);
  if (!own || (actor.canAct && !actor.canAct())) return null;
  const side = allegiance(actor, own);
  const mine = combat.combatants.filter(c => c.actor && allegiance(c.actor, c) === side);
  const foes = combat.combatants.filter(c => c.actor && allegiance(c.actor, c) !== side);

  if (!fleeAllowed({ enemyIsBoss: foes.some(c => c.actor?.system?.isBoss) })) {
    ui.notifications.warn(game.i18n.localize("SMT.Flee.BossEncounter"));
    return null;
  }

  const blocked = await foundry.applications.api.DialogV2.confirm({
    window: { title: game.i18n.localize("SMT.Flee.Attempt") },
    content: `<p>${formatText("SMT.Flee.BlockPrompt", { name: actor.name })}</p>`,
    yes: { label: game.i18n.localize("SMT.Flee.Blocked") },
    no: { label: game.i18n.localize("SMT.Flee.Unblocked") },
    rejectClose: false
  });
  // A dismissed dialog is not an answer, so nothing is attempted.
  if (blocked === null || blocked === undefined) return null;
  if (actor.spendAction && !await actor.spendAction()) return null;

  const plan = fleePlan({
    blocked, allies: mine.length, enemies: foes.length, dodgeTn: actor.system.dodgeTN
  });

  if (plan.automatic) {
    await departActors([actor]);
    await postFleeOutcome(actor, { escaped: true, automatic: true });
    return { escaped: true, automatic: true };
  }

  const label = plan.bonus
    ? `${game.i18n.localize("SMT.Flee.Attempt")} +${plan.bonus}%`
    : game.i18n.localize("SMT.Flee.Attempt");
  const check = await actor.rollPercentile(plan.tn, label);
  const result = fleeResult(check);

  if (CONFIG.SMT.debug) console.log("smt-rpg | Flee", { actor: actor.name, plan, check, result });

  await postFleeOutcome(actor, result);
  if (result.escaped) {
    const escapees = [actor];
    const allies = mine.filter(c => c.id !== own.id);
    if (result.extraAllyMayFlee && allies.length) {
      const id = await foundry.applications.api.DialogV2.prompt({
        window: { title: game.i18n.localize("SMT.Flee.ExtraAlly") },
        content: '<select name="ally" aria-label="' + foundry.utils.escapeHTML(game.i18n.localize("SMT.Flee.ExtraAlly")) + '">' + allies.map(c => '<option value="' + c.id + '">' + foundry.utils.escapeHTML(c.name) + "</option>").join("") + "</select>",
        ok: { label: game.i18n.localize("SMT.Talk.Choose"), callback: (_e, b) => b.form.elements.ally.value }
      }).catch(() => null);
      const extra = allies.find(c => c.id === id)?.actor;
      if (extra) escapees.push(extra);
    }
    await departActors(escapees);
  }

  // p.70: every enemy "gets a chance" at a basic strike. A chance is offered, not
  // taken: the GM gets one button per enemy on a chat card.
  if (result.freeStrikes) await postFleeStrikeOffer(actor, foes);
  return result;
}

// The card's flag data: who fumbled, and one untaken strike per enemy combatant.
export function fleeStrikeOffer(fumblerTokenUuid, foes = []) {
  const strikers = [];
  for (const foe of foes) {
    const tokenUuid = foe?.tokenUuid;
    if (typeof tokenUuid !== "string" || !tokenUuid) continue;
    strikers.push({ tokenUuid, name: String(foe.name ?? ""), taken: false });
  }
  return { fumblerTokenUuid, strikers };
}

async function renderFleeStrikeCard(fumblerName, data) {
  return foundry.applications.handlebars.renderTemplate("systems/smt-rpg/templates/chat/flee-strikes.hbs", {
    offer: game.i18n.format("SMT.Flee.FreeStrikeOffer", { name: fumblerName }),
    strikers: data.strikers.map(s => ({ ...s, label: game.i18n.format("SMT.Flee.FreeStrikeTake", { name: s.name }) }))
  });
}

export async function postFleeStrikeOffer(actor, foes) {
  const { getTokenUuid } = await import("./combat.mjs");
  const data = fleeStrikeOffer(getTokenUuid(actor) ?? actor.id,
    foes.filter(c => c.actor).map(c => ({ tokenUuid: getTokenUuid(c.actor) ?? c.actor.id, name: c.name ?? c.actor.name })));
  if (!data.strikers.length) return null;
  return ChatMessage.create({
    speaker: ChatMessage.getSpeaker({ actor }),
    content: await renderFleeStrikeCard(actor.name, data),
    flags: { "smt-rpg": { fleeStrikes: data } }
  });
}

// One enemy takes its offered strike. It goes through the ordinary strike path so
// damage, affinity and riders all behave, as a reaction — which carries noCounter,
// p.70's "These attacks cannot trigger the Counter skill". One claim runs per card at
// a time, against the card as it stands, and only a strike that was actually made is
// marked taken: a refused strike leaves the offer open.
const strikeLocks = new Set();
export async function takeFleeStrike(message, index, { strike: strikeWith = null } = {}) {
  if (!game.user.isGM || !message || !Number.isInteger(index) || strikeLocks.has(message.id)) return null;
  strikeLocks.add(message.id);
  try {
    const offer = message.getFlag("smt-rpg", "fleeStrikes");
    const striker = offer?.strikers?.[index];
    if (!striker || striker.taken) return null;
    const { getActorFromTokenUuid, performBasicStrike } = await import("./combat.mjs");
    const foe = getActorFromTokenUuid(striker.tokenUuid);
    const fumbler = getActorFromTokenUuid(offer.fumblerTokenUuid);
    // The token that fumbled, not just any token of its actor.
    const fumblerToken = globalThis.fromUuidSync?.(offer.fumblerTokenUuid);
    const target = fumblerToken?.documentName === "Token" ? fumblerToken.object : fumbler?.getActiveTokens?.()[0];
    if (!foe || !target) return null;
    const strike = await (strikeWith ?? performBasicStrike)(foe, {
      targets: [target],
      isReaction: true,
      label: game.i18n.localize("SMT.Flee.FreeStrike")
    });
    if (!strike) return null;
    const data = structuredClone(message.getFlag("smt-rpg", "fleeStrikes"));
    data.strikers[index] = { ...data.strikers[index], taken: true, checkMessageId: strike.id ?? null };
    await message.setFlag("smt-rpg", "fleeStrikes", data);
    await message.update({ content: await renderFleeStrikeCard(fumbler.name, data) });
    return strike;
  } finally {
    strikeLocks.delete(message.id);
  }
}

// Smoke items resolve a guaranteed nonboss escape after their own action/payment.
export async function escapeParty(actor) {
  const combat = game.combat;
  if (!combat?.started) return false;
  const { allegiance, departActors } = await import("./party.mjs");
  const own = combat.combatants.find(c => c.actor?.uuid === actor.uuid);
  const side = allegiance(actor, own);
  const foes = combat.combatants.filter(c => c.actor && allegiance(c.actor, c) !== side);
  if (!fleeAllowed({ enemyIsBoss: foes.some(c => c.actor.system.isBoss) })) return false;
  await departActors(combat.combatants.filter(c => c.actor && allegiance(c.actor, c) === side).map(c => c.actor));
  return true;
}

// An escape skill (p.101) after its cost is paid: the whole side leaves unless a boss
// is in the fight, which the skill's preflight already refused.
export async function escapeSkillEscape(actor, item) {
  if (!actor || !item?.isEscapeSkill || item.parent !== actor) return false;
  const escaped = await escapeParty(actor);
  if (escaped) await ChatMessage.create({
    speaker: ChatMessage.getSpeaker({ actor }),
    content: `<div class="smt-roll effect-notice"><p>${formatText("SMT.Flee.EscapeSkillUsed", { name: actor.name })}</p></div>`
  });
  return escaped;
}

async function postFleeOutcome(actor, result) {
  const key = result.automatic ? "SMT.Flee.Auto"
    : result.freeStrikes ? "SMT.Flee.Fumbled"
      : result.extraAllyMayFlee ? "SMT.Flee.Critical"
        : result.escaped ? "SMT.Flee.Escaped" : "SMT.Flee.Failed";
  await ChatMessage.create({
    speaker: ChatMessage.getSpeaker({ actor }),
    content: `<div class="smt-roll effect-notice"><p>${formatText(key, { name: actor.name })}</p></div>`
  });
}

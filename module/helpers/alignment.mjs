// Optional rule: Alignment (p.88; sheet boxes pp.293-296; review sheet p.300).
//
// p.88 ALIGNMENT ROLL: "the GM ... determine[s] the Alignment most often given for each
// character and roll[s] 1d10. The character gains that many points towards that
// Alignment. If they have other points towards other Alignments, those Alignments each
// reduce by 1 point. Afterward, the character is the alignment they have the most
// points in."
//
// "Most often given" is the GM's count of the review sheets, so the GM picks it; a tie
// in that count is the GM's call. The book does not settle a tie in "most points". The
// reading here: a tie keeps the Alignment the character already held; failing that, the
// one just rolled; failing that (only after a hand edit) no Alignment until it breaks.
// A roll only lets the rolled Alignment catch up with the held one, so after a roll
// the result is always one of the first two.
import { formatText, htmlText } from "./text.mjs";
import { checkedUpdateOrRestore } from "./write-check.mjs";

const keys = () => Object.keys(CONFIG.SMT.alignments);
const count = value => (Number.isInteger(value) && value > 0 ? value : 0);

export const alignmentEnabled = () => game.settings.get("smt-rpg", "optionalAlignment") === true;

export function alignmentPoints(points) {
  return Object.fromEntries(keys().map(key => [key, count(points?.[key])]));
}

// p.88 "the alignment they have the most points in", with the tie rule above.
export function heldAlignment(points, held = "") {
  const clean = alignmentPoints(points);
  const top = Math.max(...Object.values(clean));
  if (top <= 0) return { key: "", tied: [] };
  const tied = keys().filter(key => clean[key] === top);
  if (tied.length === 1) return { key: tied[0], tied: [] };
  return { key: tied.includes(held) ? held : "", tied };
}

// One Alignment roll. `current` is the Alignment held before it.
export function applyAlignmentRoll({ points, current = "" }, chosen, roll) {
  if (!keys().includes(chosen)) throw new Error(`Unknown Alignment: ${chosen}`);
  if (!Number.isInteger(roll) || roll < 1 || roll > 10) throw new Error(`Not a 1d10 result: ${roll}`);
  const before = alignmentPoints(points);
  const prior = heldAlignment(before, current).key;
  const decay = CONFIG.SMT.alignmentRoll.decay;
  const decayed = keys().filter(key => key !== chosen && before[key] > 0);
  const next = Object.fromEntries(keys().map(key => [key,
    key === chosen ? before[key] + roll : Math.max(0, before[key] - decay)]));
  const result = heldAlignment(next, prior);
  const held = result.key || (result.tied.includes(chosen) ? chosen : "");
  return { points: next, current: held, decayed };
}

const label = key => game.i18n.localize(CONFIG.SMT.alignments[key] ?? "SMT.Optional.Alignment.None");

const SESSION_FLAG = "alignmentSession";
const evaluatedIn = (actor, session) => session !== undefined && actor?.getFlag?.("smt-rpg", SESSION_FLAG) === session;

// Cooldown step: the GM picks the Alignment most often given for each PC. Blank skips.
// A PC already evaluated this session is marked, so a retried Cooldown is not doubled.
export async function openAlignmentDialog(members, { session } = {}) {
  if (!game.user.isGM || !members?.length) return [];
  const options = [["", game.i18n.localize("SMT.Optional.Alignment.Skip")], ...keys().map(key => [key, label(key)])]
    .map(([value, text]) => `<option value="${htmlText(value)}">${htmlText(text)}</option>`).join("");
  const done = ` (${htmlText(game.i18n.localize("SMT.Optional.Alignment.AlreadyEvaluated"))})`;
  const rows = members.map(actor => `<label>${htmlText(actor.name)}${evaluatedIn(actor, session) ? done : ""} <select name="align-${htmlText(actor.id)}" aria-label="${htmlText(actor.name)}">${options}</select></label>`).join("");
  const picks = await foundry.applications.api.DialogV2.prompt({
    window: { title: game.i18n.localize("SMT.Optional.Alignment.Title") },
    content: `<p>${htmlText(game.i18n.localize("SMT.Optional.Alignment.Hint"))}</p><div class="smt-party-members">${rows}</div>`,
    ok: { label: game.i18n.localize("SMT.Optional.Alignment.Roll"),
      callback: (_event, button) => members.map(actor => ({ actor, key: button.form.elements[`align-${actor.id}`]?.value ?? "" })) },
    rejectClose: false
  }).catch(() => null);
  return (picks ?? []).filter(pick => keys().includes(pick.key));
}

// Rolls 1d10 per pick, writes points, the held Alignment and the session receipt in one
// update each, and posts one card for the evaluations that landed, even when a later
// write fails. A PC with this session's receipt is skipped, so a retry rolls only the
// rest. Returns [{ actor, roll, chosen, points, current, decayed }].
// One evaluation at a time per PC: a second Cooldown started before the first wrote
// its receipt waits, then finds the receipt and skips the PC. A settled entry leaves
// the map. The queue lives in one client, so only the active GM evaluates.
// A refused write keeps its roll, so the retry for the same PC, session and Alignment
// applies that roll instead of rolling again.
const alignmentQueues = new Map();
const pendingRolls = new Map();
function evaluateOne(actor, key, session) {
  const id = actor?.uuid ?? actor?.id;
  const job = (alignmentQueues.get(id) ?? Promise.resolve()).then(async () => {
    if (evaluatedIn(actor, session)) return null;
    const pendingKey = `${id}|${session}|${key}`;
    const roll = pendingRolls.get(pendingKey) ?? await new Roll(CONFIG.SMT.alignmentRoll.die).evaluate();
    pendingRolls.set(pendingKey, roll);
    const state = actor.system.alignment ?? {};
    const out = applyAlignmentRoll({ points: state.points, current: state.current }, key, roll.total);
    const update = { "system.alignment.points": out.points, "system.alignment.current": out.current };
    if (session !== undefined) update[`flags.smt-rpg.${SESSION_FLAG}`] = session;
    await checkedUpdateOrRestore(actor, update);
    pendingRolls.delete(pendingKey);
    return { roll, result: { actor, roll: roll.total, chosen: key, ...out } };
  });
  const settled = job.catch(() => null);
  alignmentQueues.set(id, settled);
  settled.then(() => { if (alignmentQueues.get(id) === settled) alignmentQueues.delete(id); });
  return job;
}

export async function rollAlignments(picks, { session } = {}) {
  if (!game.user.isGM) return [];
  // A second GM hands the evaluation to the active GM, whose queue and receipts decide.
  const activeGM = game.users?.activeGM;
  if (activeGM && !activeGM.isSelf) {
    const valid = (picks ?? []).filter(pick => pick?.actor);
    const hasSession = Number.isInteger(session) && session >= 0;
    const { runOnActiveGM } = await import("./socket.mjs");
    const done = await runOnActiveGM("alignmentRoll", { actorUuids: valid.map(p => p.actor.uuid ?? p.actor.id), keys: valid.map(p => p.key),
      session: hasSession ? session : 0, hasSession });
    if (!done) ui.notifications.warn(game.i18n.localize("SMT.Optional.Alignment.RelayFailed"));
    return [];
  }
  const results = [], rolls = [];
  let failure = null;
  for (const { actor, key } of picks ?? []) {
    let done;
    try { done = await evaluateOne(actor, key, session); } catch (error) { failure = error; break; }
    if (!done) continue;
    rolls.push(done.roll);
    results.push(done.result);
  }
  if (!results.length) { if (failure) throw failure; return results; }
  const lines = results.map(r => `<li>${formatText("SMT.Optional.Alignment.Line", {
    name: r.actor.name, alignment: label(r.chosen), roll: r.roll,
    decayed: r.decayed.length ? r.decayed.map(label).join(", ") : game.i18n.localize("SMT.Optional.Alignment.NoDecay"),
    now: r.current ? label(r.current) : game.i18n.localize("SMT.Optional.Alignment.None") })}</li>`).join("");
  await ChatMessage.create({
    speaker: ChatMessage.getSpeaker({ alias: game.i18n.localize("SMT.Optional.Alignment.Title") }),
    content: `<div class="smt-alignment-card"><ul>${lines}</ul></div>`,
    rolls
  });
  if (failure) throw failure;
  return results;
}

// Sheet line: current Alignment and every point total, in book order.
export function alignmentSummary(system) {
  const points = alignmentPoints(system?.alignment?.points);
  const held = heldAlignment(points, system?.alignment?.current ?? "");
  return {
    label: held.key ? label(held.key) : game.i18n.localize("SMT.Optional.Alignment.None"),
    tied: held.key ? "" : held.tied.map(label).join(", "),
    rows: keys().map(key => ({ key, label: label(key), value: points[key], held: key === held.key }))
  };
}

import { formatText, htmlText } from "./text.mjs";
import { ruling } from "./rulings.mjs";
// The Kagutsuchi Chart (p.56, p.301). Pure: reads CONFIG.SMT, touches no document.
//
// p.55: "Starting from New, it takes eight steps to get to Full, then another eight
// steps to get back to New. With 16 phases altogether, we measure phase 0 (New) to
// phase 8 (full), then go to phase 15 before returning to phase 0 (New) again."
//
// p.301 progression, during a Dungeon Attack:
//   one chart step per scene.
//   one chart step per completed combat.
//   "Each time you pass 'New'/Phase 0, the PCs make a Luck check. If all PCs fail, or if
//    one PC auto-fails or fumbles, the party encounters enemy demons. If a PC rolls a
//    critical, something beneficial happens instead."
//
// Outside a dungeon the GM sets the phase freely (p.56), which is why nothing here
// advances on its own — the track is state the GM owns, and the automatic +1 is scoped
// to the two events the book names.
//
// p.56: the parenthesized d10 faces select a random phase outside fixed progression.
export const randomPhase = roll => CONFIG.SMT.kagutsuchi.randomPhases[(roll === 0 ? 10 : roll) - 1] ?? null;
// Moves of the track run one at a time, on the active GM only: two at once would read the
// same phase and lose a step, and a second GM's move would set the phase before the party
// bookkeeping refused it.
let trackQueue = Promise.resolve();
function onTrack(operation) {
  const active = game.users?.activeGM;
  if (active && !active.isSelf) {
    ui.notifications?.warn(game.i18n.localize("SMT.Kagutsuchi.ActiveGMOnly"));
    return Promise.resolve(null);
  }
  const job = trackQueue.then(operation);
  trackQueue = job.catch(() => null);
  return job;
}

export async function randomizeKagutsuchi() {
  if (!game.user.isGM) return null;
  return onTrack(async () => {
    const roll = await new Roll("1d10").evaluate();
    const phase = randomPhase(roll.total);
    await game.settings.set("smt-rpg", "kagutsuchiPhase", phase);
    return phase;
  });
}

// How many steps the advance crosses phase 0. Starting ON New and moving away is not
// "passing" it; landing on it is, and so is a full 16-step cycle back to it.
export function newPassings(from, steps) {
  const size = CONFIG.SMT.kagutsuchi.phases;
  const start = normalizePhase(from);
  const move = Number.isFinite(steps) && steps > 0 ? Math.floor(steps) : 0;
  return Math.floor((start + move) / size);
}

export function normalizePhase(phase) {
  const size = CONFIG.SMT.kagutsuchi.phases;
  const value = Number.isFinite(phase) ? Math.floor(phase) : 0;
  return ((value % size) + size) % size;
}

export function advancePhase(phase, steps = 1) {
  const move = Number.isFinite(steps) ? Math.floor(steps) : 0;
  return normalizePhase(normalizePhase(phase) + move);
}

export const isNew = (phase) => normalizePhase(phase) === CONFIG.SMT.kagutsuchi.newPhase;
export const isFull = (phase) => normalizePhase(phase) === CONFIG.SMT.kagutsuchi.fullPhase;

// Waxing from New up to Full, waning from Full back round to New. Phase 0 and phase 8
// are the turning points and belong to neither.
export function phaseTrend(phase) {
  const p = normalizePhase(phase);
  const full = CONFIG.SMT.kagutsuchi.fullPhase;
  if (p === CONFIG.SMT.kagutsuchi.newPhase) return "new";
  if (p === full) return "full";
  return p < full ? "waxing" : "waning";
}

// ── What Full changes (p.55, p.301) ──────────────────────────────────────────
// "Demons go wild, and won't engage in negotiations. Random encounter chances are
// higher. Sacrificial fusion is available."

// p.69 lists Full among the situations where PCs cannot take the talk action.
// The GM override is theirs and is not modelled: the book hands it to them in the same
// breath, and a rule that can always be waived is a prompt, not a gate.
export const negotiationBlocked = (phase) => isFull(phase);

// p.79: sacrificial fusion requires a Full Kagutsuchi.
export const sacrificialFusionAvailable = (phase) => isFull(phase);

// "Random encounter chances are higher" states no number, so none is invented — this
// reports the condition and the GM sets the odds. Returning a multiplier would be
// fabricating a rate the book withholds.
export const encountersHeightened = (phase) => isFull(phase);

// ── Passing New (p.301) ──────────────────────────────────────────────────────
// "If all PCs fail, or if one PC auto-fails or fumbles, the party encounters enemy
// demons. If a PC rolls a critical, something beneficial happens instead."
//
// `results` is the same outcome vocabulary the encounter check uses.
//
// The two triggers are reported independently rather than resolved against each other.
// "Instead" reads naturally when one thing happened, and the book does not say which
// wins when one PC fumbles and another crits in the same party — both conditions are
// literally met. Collapsing them here would decide a case the text leaves open, and
// choosing wrongly is invisible at the table.
// p.56: "If a PC rolls a critical, something beneficial happens instead." When one PC
// crits and another fumbles, the newPassCritFumble table ruling decides: "critical"
// (default) lets the critical replace the encounter; "both" reports both; "encounter"
// lets the fumble win.
export function newPassOutcome(results, mode = ruling("newPassCritFumble")) {
  const list = Array.isArray(results) ? results : [];
  if (!list.length) return { encounter: false, boon: false, allFailed: false };

  const succeeded = list.some(r => r === "success" || r === "critical");
  const disaster = list.some(r => r === "autoFail" || r === "fumble");
  let boon = list.some(r => r === "critical");
  let encounter = !succeeded || disaster;
  if (boon && encounter) {
    if (mode === "critical") encounter = false;
    else if (mode === "encounter") boon = false;
  }
  return { encounter, boon, allFailed: !succeeded };
}

// ---------------------------------------------------------------- Foundry side

export const currentPhase = () => normalizePhase(game.settings.get("smt-rpg", "kagutsuchiPhase"));

// Move the track and, for every crossing of New it makes, run the p.301 check. GM only.
//
// The check runs per passing rather than once for the move: a GM skipping the track
// forward two cycles owes two checks, and collapsing them to a boolean would silently
// drop the second. That is why newPassings returns a count.
export async function advanceKagutsuchi(steps = 1, { reason = "scene" } = {}) {
  if (!game.user.isGM) return null;
  return onTrack(async () => {
  const from = currentPhase();
  const to = advancePhase(from, steps);
  const passings = newPassings(from, steps);
  await game.settings.set("smt-rpg", "kagutsuchiPhase", to);

  if (CONFIG.SMT.debug) console.log("smt-rpg | Kagutsuchi", { from, to, steps, passings, reason });

  await ChatMessage.create({
    content: `<div class="smt-roll effect-notice"><p>${formatText("SMT.Kagutsuchi.Advanced", {
      from, to, trend: game.i18n.localize(`SMT.Kagutsuchi.Trend.${phaseTrend(to)}`)
    })}</p>${isFull(to) ? `<p><em>${game.i18n.localize("SMT.Kagutsuchi.FullNotice")}</em></p>` : ""}</div>`
  });

  // Phase by phase, in order, so moving the track several steps at once comes out the
  // same as moving it one step at a time. In each phase: poison outside combat drains
  // "for each Kagutsuchi phase (i.e., each scene), you lose 1d10 HP" (p.66), then a
  // damage zone costs HP and may poison (p.240), which drains from the next phase on.
  // The exploration effects read for a phase are the ones that held during it. Liftoma
  // or Riberama lasts "until the next New phase" (p.101). The explorationExpiry table
  // ruling: "afterNew" (default) still covers the phase that reaches New and the check
  // made there, and clears after; "beforeNew" clears on arrival, before either.
  const { advancePartyCycle, activePartyActors } = await import("./party.mjs");
  const { applyPoisonDrain } = await import("./effects.mjs");
  const { explorationEffects, clearExplorationEffects } = await import("./exploration-effects.mjs");
  const { applyDamageZonePhase, newPassingCheckCount } = await import("./zones.mjs");
  const start = normalizePhase(from);
  const moved = Number.isFinite(steps) && steps > 0 ? Math.floor(steps) : 0;
  let effects = explorationEffects(activePartyActors());
  for (let i = 1; i <= moved; i++) {
    if (!game.combat?.started) for (const actor of activePartyActors()) await applyPoisonDrain(actor);
    if (isNew(start + i) && ruling("explorationExpiry") === "beforeNew") {
      await clearExplorationEffects();
      effects = explorationEffects(activePartyActors());
    }
    await applyDamageZonePhase(effects);
    if (!isNew(start + i)) continue;
    await advancePartyCycle();
    if (game.settings.get("smt-rpg", "dungeonMode")) {
      for (let c = 0; c < newPassingCheckCount(effects); c++) await runNewPassingCheck(effects);
    }
    await clearExplorationEffects();
    effects = explorationEffects(activePartyActors());
  }
  return { from, to, passings };
  });
}

// p.301's check on passing New. Rolls Luck for every player character, then reports the
// outcome — it does not spawn an encounter or hand out an item, because the book names
// neither ("the party encounters enemy demons", "something beneficial happens") in terms
// any system could resolve. Rolling is the automatable half; what happens is the GM's.
// effects: the exploration effects that held for the check. An encounter it reports keeps
// Estoma's minimum level on its card, for the builder opened after the spell has ended.
export async function runNewPassingCheck(effects = null) {
  const { outcomeFromCheck } = await import("./encounter.mjs");
  const { activePartyActors } = await import("./party.mjs");
  const pcs = activePartyActors();
  if (!pcs.length) return null;

  const results = [];
  const lines = [];
  for (const actor of pcs) {
    const check = await actor.rollPercentile(
      actor.system.luckTN ?? 0, game.i18n.localize("SMT.Kagutsuchi.NewCheckLabel")
    );
    const outcome = outcomeFromCheck(check);
    results.push(outcome);
    lines.push(htmlText(`${actor.name}: ${game.i18n.localize(`SMT.Encounter.Outcome.${outcome}`)}`));
  }

  const verdict = newPassOutcome(results);
  const notes = [];
  if (verdict.encounter) notes.push(game.i18n.localize("SMT.Kagutsuchi.NewEncounter"));
  if (verdict.boon) notes.push(game.i18n.localize("SMT.Kagutsuchi.NewBoon"));
  if (!notes.length) notes.push(game.i18n.localize("SMT.Kagutsuchi.NewQuiet"));

  const minimumEncounterLevel = Math.max(0, Number(effects?.minimumEncounterLevel) || 0);
  const builder = verdict.encounter
    ? `<button type="button" data-action="new-encounter">${htmlText(game.i18n.localize("SMT.Kagutsuchi.BuildEncounter"))}</button>` : "";
  await ChatMessage.create({
    content: `<div class="smt-roll effect-notice">`
      + `<p><strong>${game.i18n.localize("SMT.Kagutsuchi.NewCheckLabel")}</strong></p>`
      + `<p>${lines.join("<br>")}</p><p>${notes.join("<br>")}</p>${builder}</div>`,
    ...(verdict.encounter ? { flags: { "smt-rpg": { newEncounter: { minimumEncounterLevel } } } } : {})
  });
  return verdict;
}

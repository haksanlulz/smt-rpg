// Optional level-up events (pp.89-93). Resolve on the GM so party recovery can
// update allies the leveling player does not own. The relay carries only actor ID.
import { eventBand, eventSkillGrade, skillEventChoice } from "./level-event-rules.mjs";
import { chooseValue } from "./character-creation.mjs";
import { skillKey } from "./skill-compendium.mjs";
import { resolveSkillItems } from "./skill-learning.mjs";
import { settleFateRoll } from "./fate.mjs";

const scope = "smt-rpg", stateKey = "levelEventState";
const localize = key => game.i18n.localize(key);
const notice = async (actor, key, data = {}) => ChatMessage.create({ speaker: ChatMessage.getSpeaker({ actor }),
  content: `<p>${foundry.utils.escapeHTML(game.i18n.format(key, data))}</p>` });
export function levelEventsEnabled(actor) {
  return ["human", "fiend", "demon"].includes(actor.type) && game.settings.get(scope, `${actor.type}LevelEvents`) === true;
}
export function hasPendingLevelEvent(actor) {
  const state = actor.getFlag?.(scope, stateKey);
  return levelEventsEnabled(actor) && !!state?.pending && state.level === actor.system.level;
}
export function levelEventsReady(actor) {
  if (!levelEventsEnabled(actor)) return true;
  if (!game.settings.get(scope, "characterOptions")?.levelEvents?.changes?.length) {
    ui.notifications.warn(localize("SMT.LevelEvent.ImportRequired")); return false;
  }
  if (!game.user.isGM && !game.users.activeGM) {
    ui.notifications.warn(localize("SMT.LevelEvent.GMRequired")); return false;
  }
  return true;
}
async function eventRoll(actor, formula) {
  let roll = await new Roll(formula).evaluate();
  ({ roll } = await settleFateRoll(actor, roll, { label: localize("SMT.LevelEvent.Title"), formula }));
  await roll.toMessage({ speaker: ChatMessage.getSpeaker({ actor }), flavor: localize("SMT.LevelEvent.Title") });
  return roll.total;
}
const active = new Set();
let ledgerQueue = Promise.resolve();
function writeLedger(actor, state) {
  const job = ledgerQueue.then(async () => {
    const ledger = structuredClone(game.settings.get(scope, "levelEventLedger") ?? {});
    if (state === null) delete ledger[actor.uuid];
    else ledger[actor.uuid] = structuredClone(state);
    await game.settings.set(scope, "levelEventLedger", ledger);
  });
  ledgerQueue = job.catch(() => {});
  return job;
}
export async function resetLevelEvents(actor) {
  if (!game.user.isGM) return false;
  await writeLedger(actor, null); return true;
}
export function snapshotLevelEvents(actor) {
  return structuredClone(game.settings.get(scope, "levelEventLedger")?.[actor.uuid] ?? null);
}
export async function restoreLevelEvents(actor, snapshot) {
  if (!game.user.isGM || JSON.stringify(snapshotLevelEvents(actor)) === JSON.stringify(snapshot)) return false;
  await writeLedger(actor, snapshot); return true;
}
export async function resolveLevelEvent(actor) {
  if (!actor || !game.user.isGM || active.has(actor.uuid) || !levelEventsEnabled(actor)) return false;
  const request = actor.getFlag(scope, stateKey);
  if (!request?.pending || request.level !== actor.system.level) return false;
  const data = game.settings.get(scope, "characterOptions")?.levelEvents;
  if (!data) return false;
  active.add(actor.uuid);
  // Owner-editable actor flags only request an event. Cached rolls, rewards and
  // per-form limits come exclusively from the GM-owned world setting.
  const prior = game.settings.get(scope, "levelEventLedger")?.[actor.uuid] ?? {};
  if (prior.completed?.includes(actor.system.level)) {
    active.delete(actor.uuid);
    await actor.setFlag(scope, stateKey, { pending: false }); return false;
  }
  let state = prior.pending && prior.level === actor.system.level ? structuredClone(prior)
    : { id: foundry.utils.randomID(), level: actor.system.level, pending: true,
      completed: prior.completed ?? [], power: !!prior.power, change: !!prior.change, learnedSkill: !!request.learnedSkill };
  const save = async changes => {
    state = { ...state, ...changes }; await writeLedger(actor, state);
    await actor.setFlag(scope, stateKey, { level: state.level, pending: state.pending });
  };
  const finish = async (changes = {}) => save({ ...changes, pending: false, completed: [...state.completed, state.level] });
  try {
    if (actor.type === "human") {
      if (!state.gift) {
        const check = await actor.rollPercentile(actor.system.luckTN, localize("SMT.LevelEvent.Title"));
        if (!check.isSuccess) { await notice(actor, "SMT.LevelEvent.NoEffect"); await finish(); return true; }
        let kind = check.isCritical ? "b" : "a";
        let row = eventBand(data.gifts[kind], await eventRoll(actor, "1d100"));
        if (kind === "a" && row.max === 100) row = eventBand(data.gifts.b, await eventRoll(actor, "1d100"));
        await save({ gift: row.name });
      }
      // The receipt lives on the new Item, so a lost actor acknowledgement does
      // not grant the gift twice. Do not merge with an existing stack here.
      if (!actor.getFlag(scope, "levelEventGiftsRetired")?.[state.id]
          && !actor.items.some(item => item.getFlag(scope, "levelEventGift") === state.id)) {
        const { resolveImportedItems } = await import("./character-creation.mjs");
        let payload = (await resolveImportedItems([state.gift], "consumable"))[0];
        if (!payload) {
          const gems = CONFIG.SMT.talk.gemTable.map(row => localize(row.label));
          if (!gems.some(name => skillKey(name) === skillKey(state.gift))) {
            ui.notifications.warn(game.i18n.format("SMT.LevelEvent.MissingItem", { name: state.gift })); return false;
          }
          payload = { name: state.gift, type: "consumable", system: { consumableType: "gem", quantity: 1 } };
        }
        payload.flags = { ...payload.flags, "smt-rpg": { ...payload.flags?.[scope], levelEventGift: state.id } };
        payload.system.quantity = 1;
        await actor.createEmbeddedDocuments("Item", [payload]);
      }
      await finish(); await notice(actor, "SMT.LevelEvent.Gift", { name: state.gift }); return true;
    }
    if (actor.type === "fiend") {
      const magatama = actor.items.get(actor.system.activeMagatama);
      const rows = magatama?.system.skillList ?? [], max = Math.max(0, ...rows.map(row => row.learnLevel));
      const claimed = actor.getFlag(scope, "classSkillsLearned") ?? [];
      const mastered = rows.filter(row => row.learnLevel === max).some(row =>
        actor.items.some(item => item.type === "skill" && skillKey(item.name) === skillKey(row.skillName))
        || claimed.some(value => value.endsWith(`:${row.learnLevel}:${skillKey(row.skillName)}`)));
      if (!magatama || !rows.length || mastered) { await finish(); return true; }
      if (!state.rampage) {
        const allow = await foundry.applications.api.DialogV2.confirm({ window: { title: localize("SMT.LevelEvent.Rampage") },
          content: `<p>${foundry.utils.escapeHTML(game.i18n.format("SMT.LevelEvent.RampagePrompt", { name: magatama.name }))}</p>`
        }).catch(() => false);
        if (!allow) { await finish(); return true; }
        const table = Object.entries(data.rampages).find(([name]) => skillKey(name) === skillKey(magatama.name))?.[1];
        if (!table) { ui.notifications.warn(localize("SMT.LevelEvent.ImportRequired")); return false; }
        await save({ rampage: eventBand(table, await eventRoll(actor, "1d10")).effect });
      }
      const effect = state.rampage;
      if (effect.kind === "stat") {
        if (actor.getFlag(scope, "levelEventStatReceipt") !== state.id) {
          await actor.update({ [`system.${effect.stat}`]: Math.min(CONFIG.SMT.statCap, actor._source.system[effect.stat] + 1),
            [`flags.${scope}.levelEventStatReceipt`]: state.id });
        }
        await finish();
      } else {
        if (effect.kind === "recover") {
          const { activePartyActors } = await import("./party.mjs");
          const targets = effect.all ? [...new Set([actor, ...activePartyActors()])] : [actor];
          for (const target of targets) {
            const receipts = target.getFlag(scope, "levelEventRecoveries") ?? [];
            if (receipts.includes(state.id)) continue;
            await target.update({ "system.hp.value": target.system.hp.max, "system.mp.value": target.system.mp.max,
              [`flags.${scope}.levelEventRecoveries`]: [...receipts, state.id] });
          }
        } else if (effect.kind === "ailment") {
          const { inflictAilment } = await import("./combat.mjs");
          await inflictAilment(actor, effect.ailment);
        }
        await finish();
      }
      await notice(actor, "SMT.LevelEvent.RampageResolved"); return true;
    }
    if (actor.type === "demon") {
      if (state.learnedSkill) { await finish(); return true; }
      const choicesFor = mode => actor.items.filter(item => {
        if (item.type !== "skill" || !eventSkillGrade(data, item.name)) return false;
        if (mode === "change") return true;
        const result = skillEventChoice(data, item.name, mode);
        return result.name && !actor.items.some(owned => owned.type === "skill" && skillKey(owned.name) === skillKey(result.name));
      });
      const modes = ["power", "change"].filter(mode => !state[mode] && choicesFor(mode).length);
      if (!modes.length && !state.replacement) { await finish(); return true; }
      if (!state.replacement) {
        const mode = await chooseValue("SMT.LevelEvent.Mode", modes.map(value => ({ value, label: localize(`SMT.LevelEvent.${value}`) })), { optional: true });
        if (!mode) { await finish(); return true; }
        const choices = choicesFor(mode);
        const id = await chooseValue("SMT.LevelEvent.Skill", choices.map(item => ({ value: item.id, label: item.name })), { optional: true });
        if (!id) { await finish(); return true; }
        const item = actor.items.get(id);
        const roll = mode === "change" ? await eventRoll(actor, "1d100") : undefined;
        let result = skillEventChoice(data, item.name, mode, roll);
        if (result.needsAffinity) result = skillEventChoice(data, item.name, mode, roll, await eventRoll(actor, "1d10"));
        if (!result.name || actor.items.some(owned => owned.type === "skill" && skillKey(owned.name) === skillKey(result.name))) {
          await finish(); await notice(actor, "SMT.LevelEvent.NoEffect"); return true;
        }
        const resolved = await resolveSkillItems([result.name]), replacement = resolved.items[0];
        if (!replacement) { ui.notifications.warn(game.i18n.format("SMT.LevelEvent.MissingItem", { name: result.name })); return false; }
        const trait = String(replacement.system.inheritanceType ?? "").toLowerCase();
        const traits = String(actor.system.inheritTraits ?? "").toLowerCase().split(/[\s,;/]+/);
        if (mode === "change" && trait && !traits.includes(trait)) {
          await finish(); await notice(actor, "SMT.LevelEvent.NoEffect"); return true;
        }
        await save({ replacement: { itemId: id, payload: replacement, mode } });
      }
      const { itemId, payload, mode } = state.replacement;
      const item = actor.items.get(itemId);
      if (!item) return false;
      await item.update({ name: payload.name, system: payload.system });
      await finish({ [mode]: true });
      await notice(actor, "SMT.LevelEvent.SkillResolved", { name: payload.name }); return true;
    }
    return false;
  } finally { active.delete(actor.uuid); }
}

export async function requestLevelEvent(actor) {
  const { runRelayedAwait } = await import("./socket.mjs");
  return runRelayedAwait("levelEvent", { actorTokenUuid: actor.uuid });
}

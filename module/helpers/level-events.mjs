// Optional level-up events (pp.89-93). Resolve on the GM so party recovery can
// update allies the leveling player does not own. The relay carries only actor ID.
import { eventBand, eventSkillGrade, skillEventChoice } from "./level-event-rules.mjs";
import { chooseValue } from "./character-creation.mjs";
import { skillKey } from "./skill-compendium.mjs";
import { resolveSkillItems } from "./skill-learning.mjs";
import { fateChoiceOwner, settleFateRoll } from "./fate.mjs";
import { inheritTraitAllows } from "./fusion.mjs";
import { checkedCreate, checkedUpdateOrRestore, landed, readPath, WriteRefused } from "./write-check.mjs";

const scope = "smt-rpg", stateKey = "levelEventState";
const localize = key => game.i18n.localize(key);
const notice = async (actor, key, data = {}) => ChatMessage.create({ speaker: ChatMessage.getSpeaker({ actor }),
  content: `<p>${foundry.utils.escapeHTML(game.i18n.format(key, data))}</p>` });
// A gift row by a printed name the item list does not use awards the listed item.
const giftName = name => Object.entries(CONFIG.SMT.advancement?.giftAliases ?? {})
  .find(([printed]) => skillKey(printed) === skillKey(name))?.[1] ?? name;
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
// The replacement's name and every system leaf the skill already holds, as dotted paths.
function replacementFields(source, payload) {
  const fields = { name: payload.name };
  const walk = (value, path) => {
    if (value && typeof value === "object" && !Array.isArray(value) && Object.keys(value).length) {
      for (const [key, inner] of Object.entries(value)) walk(inner, `${path}.${key}`);
    } else if (readPath(source, path) !== undefined) fields[path] = value;
  };
  walk(payload.system ?? {}, "system");
  return fields;
}
// p.89: the fiend's player chooses whether the rampage goes ahead, and the demon's player
// whether to power up or change a skill and which. The event resolves on the GM's client,
// so an online owning player is asked through a Foundry user query; the dialog opens on
// the GM's client only when no such player can be reached. An answer that was not
// offered counts as a decline.
export const LEVEL_EVENT_CHOICE_QUERY = "smt-rpg.levelEventChoice";
const CHOICE_TIMEOUT = 5 * 60 * 1000;
async function confirmDialog(title, text) {
  return foundry.applications.api.DialogV2.confirm({ window: { title: localize(title) },
    content: `<p>${foundry.utils.escapeHTML(text)}</p>` }).catch(() => false);
}
// The query handler, run on the player's client.
export async function answerLevelEventChoice(data) {
  if (data?.kind === "confirm") return await confirmDialog(String(data.title ?? ""), String(data.text ?? "")) === true;
  if (data?.kind !== "choose" || !Array.isArray(data.choices)) return "";
  const choices = data.choices.filter(row => typeof row?.value === "string" && typeof row?.label === "string")
    .map(row => ({ value: row.value, label: row.label }));
  const value = await chooseValue(String(data.title ?? ""), choices, { optional: true });
  return choices.some(row => row.value === value) ? value : "";
}
async function ownerChoice(actor, prompt) {
  const owner = fateChoiceOwner(actor);
  if (owner) {
    try {
      const answer = await owner.query(LEVEL_EVENT_CHOICE_QUERY, prompt, { timeout: CHOICE_TIMEOUT });
      if (prompt.kind === "confirm") return answer === true;
      return prompt.choices.some(row => row.value === answer) ? answer : "";
    } catch (_error) { /* the player could not be reached: decide here */ }
  }
  if (prompt.kind === "confirm") return await confirmDialog(prompt.title, prompt.text) === true;
  return chooseValue(prompt.title, prompt.choices, { optional: true });
}
const active = new Set();
let ledgerQueue = Promise.resolve();
function writeLedger(actor, state) {
  const job = ledgerQueue.then(async () => {
    const ledger = structuredClone(game.settings.get(scope, "levelEventLedger") ?? {});
    if (state === null) delete ledger[actor.uuid];
    else ledger[actor.uuid] = structuredClone(state);
    await game.settings.set(scope, "levelEventLedger", ledger);
    // The ledger holds the event's rolls and per-form limits: nothing goes ahead on a
    // ledger that did not save.
    const stored = game.settings.get(scope, "levelEventLedger")?.[actor.uuid] ?? null;
    if (JSON.stringify(stored) !== JSON.stringify(state)) throw new WriteRefused("levelEventLedger");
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
// The actor's request flag. setFlag merges into what the flag holds, so it is read back
// key by key; checkedSetFlag would compare the whole merged object.
async function requestFlag(actor, values) {
  // not read back: confirmed on the next line key by key
  await actor.setFlag(scope, stateKey, values);
  if (!landed(actor, Object.fromEntries(Object.entries(values).map(([key, value]) => [`flags.${scope}.${stateKey}.${key}`, value]))))
    throw new WriteRefused(`${actor.uuid ?? actor.id ?? ""} flag ${stateKey}`);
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
    await requestFlag(actor, { pending: false }); return false;
  }
  let state = prior.pending && prior.level === actor.system.level ? structuredClone(prior)
    : { id: foundry.utils.randomID(), level: actor.system.level, pending: true,
      completed: prior.completed ?? [], power: !!prior.power, change: !!prior.change, learnedSkill: !!request.learnedSkill };
  const save = async changes => {
    state = { ...state, ...changes }; await writeLedger(actor, state);
    await requestFlag(actor, { level: state.level, pending: state.pending });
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
        await save({ gift: giftName(row.name) });
      }
      // The receipt lives on the new Item, so a lost actor acknowledgement does
      // not grant the gift twice. Do not merge with an existing stack here.
      if (!actor.getFlag(scope, "levelEventGiftsRetired")?.[state.id]
          && !actor.items.some(item => item.getFlag(scope, "levelEventGift") === state.id)) {
        const { resolveImportedItems } = await import("./character-creation.mjs");
        const gift = giftName(state.gift);
        let payload = (await resolveImportedItems([gift], "consumable"))[0];
        if (!payload) {
          const gems = CONFIG.SMT.talk.gemTable.map(row => localize(row.label));
          if (!gems.some(name => skillKey(name) === skillKey(gift))) {
            ui.notifications.warn(game.i18n.format("SMT.LevelEvent.MissingItem", { name: gift })); return false;
          }
          payload = { name: gift, type: "consumable", system: { consumableType: "gem", quantity: 1 } };
        }
        payload.flags = { ...payload.flags, "smt-rpg": { ...payload.flags?.[scope], levelEventGift: state.id } };
        payload.system.quantity = 1;
        await checkedCreate(actor, "Item", [payload]);
      }
      await finish(); await notice(actor, "SMT.LevelEvent.Gift", { name: giftName(state.gift) }); return true;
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
        const allow = await ownerChoice(actor, { kind: "confirm", title: "SMT.LevelEvent.Rampage",
          text: game.i18n.format("SMT.LevelEvent.RampagePrompt", { name: magatama.name }) });
        if (!allow) { await finish(); return true; }
        const table = Object.entries(data.rampages).find(([name]) => skillKey(name) === skillKey(magatama.name))?.[1];
        if (!table) { ui.notifications.warn(localize("SMT.LevelEvent.ImportRequired")); return false; }
        await save({ rampage: eventBand(table, await eventRoll(actor, "1d10")).effect });
      }
      const effect = state.rampage;
      if (effect.kind === "stat") {
        if (actor.getFlag(scope, "levelEventStatReceipt") !== state.id) {
          await checkedUpdateOrRestore(actor, { [`system.${effect.stat}`]: Math.min(CONFIG.SMT.statCap, actor._source.system[effect.stat] + 1),
            [`flags.${scope}.levelEventStatReceipt`]: state.id });
        }
        await finish();
      } else {
        if (effect.kind === "recover") {
          const { activePartyActors } = await import("./party.mjs");
          const targets = effect.all ? [...new Set([actor, ...activePartyActors()])] : [actor];
          // A dead character is not recovered; revive them first.
          for (const target of targets) {
            if (target.system.deathAilment || target.system.hp.value <= 0) continue;
            const receipts = target.getFlag(scope, "levelEventRecoveries") ?? [];
            if (receipts.includes(state.id)) continue;
            await checkedUpdateOrRestore(target, { "system.hp.value": target.system.hp.max, "system.mp.value": target.system.mp.max,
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
        const mode = await ownerChoice(actor, { kind: "choose", title: "SMT.LevelEvent.Mode",
          choices: modes.map(value => ({ value, label: localize(`SMT.LevelEvent.${value}`) })) });
        if (!mode) { await finish(); return true; }
        const choices = choicesFor(mode);
        const id = await ownerChoice(actor, { kind: "choose", title: "SMT.LevelEvent.Skill",
          choices: choices.map(item => ({ value: item.id, label: item.name })) });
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
        if (mode === "change" && !inheritTraitAllows(actor.system.inheritTraits, replacement.system.inheritanceType)) {
          await finish(); await notice(actor, "SMT.LevelEvent.NoEffect"); return true;
        }
        await save({ replacement: { itemId: id, payload: replacement, mode } });
      }
      const { itemId, payload, mode } = state.replacement;
      const item = actor.items.get(itemId);
      if (!item) return false;
      // The whole replacement must land, its mechanics as well as its name. A field the
      // skill did not hold before is one the data model does not keep, and is not read.
      const fields = replacementFields(item._source ?? item, payload);
      // not read back: confirmed on the next line by the fields the data model keeps
      await item.update({ name: payload.name, system: payload.system });
      if (!landed(item, fields)) throw new WriteRefused(item.uuid ?? item.id ?? "");
      await finish({ [mode]: true });
      await notice(actor, "SMT.LevelEvent.SkillResolved", { name: payload.name }); return true;
    }
    return false;
  } finally { active.delete(actor.uuid); }
}

// A refused write throws on the GM's own client and answers false through the relay;
// either way the event stays pending, and whoever asked is told so once: a reason the
// GM's client already sent stands alone.
export async function requestLevelEvent(actor) {
  const { noticeCount, runRelayedAwait } = await import("./socket.mjs");
  const seen = noticeCount();
  let done;
  try { done = await runRelayedAwait("levelEvent", { actorTokenUuid: actor.uuid }); }
  catch (error) { if (!(error instanceof WriteRefused)) throw error; done = false; }
  if (!done && noticeCount() === seen && hasPendingLevelEvent(actor)) ui.notifications.warn(localize("SMT.LevelEvent.StillPending"));
  return done;
}

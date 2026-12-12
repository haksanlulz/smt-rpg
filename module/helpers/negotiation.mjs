// Stateful negotiation, pp.72-77: demand -> payment/check -> support/Fate -> commit.
import { SMT } from "../config.mjs";
import { displayTn, evaluatePercentile } from "./checks.mjs";
import { talkKey, startNode, demandForNode, transitionNegotiation, demandApproachOutcome, classifyApproach, approachMode, supportPlan, ledgerChangeIsAction } from "./negotiation-rules.mjs";
import { partyState, partyHasSpecies, addDemonCard, departActors } from "./party.mjs";
import { canUseFate, fateShiftedTn } from "./fate.mjs";
import { negotiationGearBonus, gearHoldRefusal } from "./gear.mjs";
import { hitReceipt, withHitReceipt } from "./hit-receipts.mjs";
const SCOPE = "smt-rpg", FLAG = "negotiationData", TALK_RECEIPTS = "talkReceipts", locks = new Set();
const loc = key => game.i18n.localize(key);
const esc = text => String(text ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
export function lookupBand(table, roll) {
  if (!Array.isArray(table) || !table.length) return null;
  const r = roll === 0 ? 10 : roll;
  return table.find(e => r >= e.min && r <= e.max) ?? table.at(-1);
}
export const maccaDemand = (level, die) => Math.max(0, Math.floor(Number(level) || 0)) * SMT.talk.demand.maccaPerLevel + Math.max(0, Math.floor(Number(die) || 0)) * SMT.talk.demand.maccaDieMultiplier;
export const hpDemand = hp => Math.floor(Math.max(0, Number(hp) || 0) * SMT.talk.demand.hpPercent / 100);
export const talkCheckBonus = (isSkill, modifier) => isSkill ? (Number.isFinite(modifier) ? modifier : SMT.negotiation.talkBonus) : 0;
export function negotiationBlockReason(system) {
  if (!system) return null;
  if (system.negotiable === false) return "SMT.Talk.Block.NotNegotiable";
  if (SMT.talk.bossBlocks && system.isBoss) return "SMT.Talk.Block.Boss";
  if (system.deathAilment || SMT.talk.cannotActAilments.includes(system.ailment)) return "SMT.Talk.Block.CannotAct";
  return null;
}
const outcomeOf = c => c.isFumble ? "fumble" : c.isCritical ? "critical" : c.isSuccess ? "success" : c.cssClass === "auto-fail" ? "autoFail" : "failure";
const rollDie = async formula => (await new Roll(formula).evaluate()).total;
const warn = key => ui.notifications.warn(loc(key));
const nodeLabel = node => loc("SMT.Talk.Approach." + ({ I: "impress", N: "normal", O: "offend" }[node?.[0]] ?? "normal"))
  + " / " + loc("SMT.Talk.Relation." + ({ L: "same", M: "neutral", R: "opposed" }[node?.[1]] ?? "neutral"));
async function actorsFor(data) {
  const { getActorFromTokenUuid } = await import("./combat.mjs");
  return { talker: getActorFromTokenUuid(data.talkerTokenUuid), target: getActorFromTokenUuid(data.targetTokenUuid) };
}
async function saveCard(message, data) {
  const { talker, target } = await actorsFor(data);
  const check = data.supportPending?.check ?? data.check;
  const owner = data.supportPending ? (await actorsFor({ talkerTokenUuid: data.supportPending.supporterTokenUuid, targetTokenUuid: data.targetTokenUuid })).talker : talker;
  const canFate = canUseFate(owner) && Number(owner?.system.fatePoints?.value) >= SMT.fate.cost;
  const waitingCheck = ["check", "support"].includes(data.phase);
  const content = await foundry.applications.handlebars.renderTemplate("systems/smt-rpg/templates/chat/negotiation.hbs", {
    ...data, check, talkerName: talker?.name, targetName: target?.name, positionLabel: nodeLabel(data.node),
    demandLabel: loc("SMT.Talk.Demand." + (data.demand?.kind ?? "none")),
    demandDetail: data.demand?.itemName || data.demand?.reason || data.demand?.amount || "",
    waitingDemand: data.phase === "demand", waitingCheck, delivering: data.phase === "delivering",
    adjustableDemand: data.phase === "demand" && ["macca", "hp", "item"].includes(data.demand?.kind),
    outcomeLabel: check ? loc(check.outcomeKey) : "", checkTn: displayTn(check?.tn),
    pendingLabel: data.supportPending ? loc("SMT.Talk.ResolveSupport") : data.mode === "information" ? informationLabel(data.check)
      : data.pending?.terminal ? loc("SMT.Talk.OutcomeLabel." + data.pending.terminal) : nodeLabel(data.pending?.node),
    canReroll: waitingCheck && canFate,
    canBoost: waitingCheck && canFate,
    canLower: waitingCheck && canFate
  });
  await message.setFlag("smt-rpg", "negotiationData", data);
  await message.update({ content });
}
async function guarded(message, fn) {
  if (!game.user.isGM || locks.has(message.id)) return null;
  locks.add(message.id);
  try {
    const data = structuredClone(message.getFlag(SCOPE, FLAG));
    if (!data || data.resolved || !SMT.talk.chart[data.node]) return null;
    const actors = await actorsFor(data);
    return actors.talker && actors.target ? await fn(data, actors) : null;
  } finally { locks.delete(message.id); }
}
// Gear carries no quantity: each owned piece is one item (p.113-114 trades and demands
// name gear as well as consumables).
export const inventoryCount = item => item?.type === "gear" ? 1 : Math.max(0, Number(item?.system?.quantity) || 0);
async function chooseInventory(actor, title, name = "") {
  const list = [...actor.items].filter(i => ["consumable", "gear"].includes(i.type) && inventoryCount(i) > 0 && (!name || talkKey(i.name) === talkKey(name)));
  if (!list.length) return null;
  if (list.length === 1) return list[0];
  const id = await foundry.applications.api.DialogV2.prompt({ window: { title: loc(title) },
    content: '<select name="item" aria-label="' + esc(loc(title)) + '">' + list.map(i => '<option value="' + esc(i.id) + '">' + esc(i.name) + "</option>").join("") + "</select>",
    ok: { label: loc("SMT.Talk.Choose"), callback: (_e, b) => b.form.elements.namedItem("item").value }
  }).catch(() => null);
  return actor.items.get(id) ?? null;
}
// `source` is the item being handed over, when there is one, so a piece the
// receiver has never owned keeps its own data instead of a pack lookup by name.
export async function grantTalkItem(actor, name, quantity = 1, source = null) {
  const owned = actor.items.find(i => talkKey(i.name) === talkKey(name) && ["gear", "consumable"].includes(i.type));
  if (owned && owned.type !== "gear") return owned.update({ "system.quantity": Number(owned.system.quantity ?? 0) + quantity });
  const pack = game.packs.get("world.smt-gear");
  let data = owned?.toObject() ?? source?.toObject?.();
  if (!data && pack) {
    const row = [...await pack.getIndex()].find(i => talkKey(i.name) === talkKey(name));
    if (row) data = (await pack.getDocument(row._id)).toObject();
  }
  data ??= { name, type: "consumable", system: { consumableType: "gem" } };
  delete data._id;
  // A fiend cannot hold Gear (p.34): it is set down where the fiend stands, for anyone
  // to pick up (p.115). Returns "setDown" so the card can say so.
  if (data.type === "gear" && gearHoldRefusal(actor.type, "gear")) {
    data.system.equipped = false;
    await setDownFor(actor, data, Math.max(1, quantity));
    return "setDown";
  }
  // A second piece of gear is a second document, received unequipped.
  if (data.type === "gear") {
    data.system.equipped = false;
    return actor.createEmbeddedDocuments("Item", Array.from({ length: Math.max(1, quantity) }, () => structuredClone(data)));
  }
  data.system.quantity = quantity;
  return actor.createEmbeddedDocuments("Item", [data]);
}
async function setDownFor(actor, data, quantity) {
  const token = actor.token ?? actor.getActiveTokens?.()[0]?.document;
  const scene = token?.parent ?? globalThis.canvas?.scene;
  if (!scene) throw new Error(game.i18n.format("SMT.Talk.NoSceneForGear", { name: actor.name, item: data.name }));
  const { withInventoryTransaction, groundItems } = await import("./inventory-transfer.mjs");
  await withInventoryTransaction(() => scene.setFlag(SCOPE, "droppedItems", [...groundItems(scene),
    ...Array.from({ length: quantity }, () => ({ id: foundry.utils.randomID(), itemData: structuredClone(data), x: token?.x ?? null, y: token?.y ?? null }))]));
}
async function removeItem(item) {
  if (item?.type === "gear") { await item.delete(); return true; }
  const q = inventoryCount(item);
  if (!q) return false;
  await item.update({ "system.quantity": q - 1 }); return true;
}
async function prepareDemand(data, target) {
  const kind = demandForNode(data.node), d = { kind, id: foundry.utils.randomID() };
  if (kind === "macca") d.amount = maccaDemand(target.system.level, await rollDie("1d10"));
  if (kind === "hp") d.amount = hpDemand(target.system.hp?.max);
  if (kind === "item") {
    const row = lookupBand(SMT.talk.itemDemandTable, await rollDie("1d10"));
    d.itemName = loc(row.label); d.gmChoice = row.label === "SMT.Talk.Item.GMChoice";
  }
  if (kind === "question") d.reason = target.system.reason || "";
  Object.assign(data, { demand: d, phase: "demand", check: null, pending: null, fateUsed: {} });
  return data;
}
export async function startNegotiation({ talker, target, skill, skillName = "", modifier, relation, rewardChoice = "", sudden = false, override = false, configured = false } = {}) {
  if (!talker || !target) return null;
  skill ??= talker.items.find(i => i.type === "skill" && i.name === skillName);
  const key = talkKey(skill?.name ?? skillName);
  const { currentPhase, negotiationBlocked } = await import("./kagutsuchi.mjs");
  const blocks = sudden ? [] : [negotiationBlockReason(target.system)];
  if (!sudden) {
    if (negotiationBlocked(currentPhase())) blocks.push("SMT.Talk.Block.Full");
    if (SMT.talk.darkClans.includes(target.system.clan) && key !== "jivetalk") blocks.push("SMT.Talk.Block.Dark");
    if (partyState().cards.length >= SMT.party.cardLimit && !partyHasSpecies(target)) blocks.push("SMT.Party.CapReached");
  }
  if (target.getFlag?.(SCOPE, "talkAngry")) blocks.push("SMT.Talk.Block.Angry");
  if (blocks.some(Boolean) && !override) {
    if (!game.user.isGM) { warn(blocks.find(Boolean)); return null; }
    override = await foundry.applications.api.DialogV2.confirm({ window: { title: loc("SMT.Talk.Override") },
      content: "<p>" + blocks.filter(Boolean).map(k => esc(loc(k))).join("<br>") + "</p>", rejectClose: false });
    if (!override) return null;
  }
  if (!configured && !relation) {
    const same = talker.system.reason && talker.system.reason === target.system.reason;
    relation = await foundry.applications.api.DialogV2.prompt({ window: { title: loc("SMT.Talk.ReasonRelation") },
      content: '<select name="relation" aria-label="' + esc(loc("SMT.Talk.ReasonRelation")) + '">' + ["same", "neutral", "opposed"].map(r => '<option value="' + r + '" ' + (r === (same ? "same" : "neutral") ? "selected" : "") + ">" + loc("SMT.Talk.Relation." + r) + "</option>").join("") + "</select>",
      ok: { label: loc("SMT.Talk.Begin"), callback: (_e, b) => b.form.elements.relation.value }
    }).catch(() => null);
    if (!relation) return null;
  }
  if (!game.user.isGM) {
    const { runRelayed } = await import("./socket.mjs");
    const { getTokenUuid } = await import("./combat.mjs");
    return runRelayed("negotiationStart", { talkerTokenUuid: getTokenUuid(talker) ?? talker.id, targetTokenUuid: getTokenUuid(target) ?? target.id, skillId: skill?.id ?? "", relation: relation ?? "neutral", sudden: false });
  }
  let tradeItem, tradeRewardName = "";
  if (["pester", "begging", "threaten"].includes(key) && !["macca", "item"].includes(rewardChoice)) {
    rewardChoice = await foundry.applications.api.DialogV2.prompt({ window: { title: loc("SMT.Talk.RequestReward") },
      content: '<select name="reward" aria-label="' + esc(loc("SMT.Talk.RequestReward")) + '"><option value="macca">' + loc("SMT.Talk.Demand.Macca") + '</option><option value="item">' + loc("SMT.Talk.Demand.Item") + "</option></select>",
      ok: { label: loc("SMT.Talk.Choose"), callback: (_e,b) => b.form.elements.reward.value }
    }).catch(() => null);
    if (!rewardChoice) return null;
  }
  if (key === "trade") {
    tradeItem = await chooseInventory(talker, "SMT.Talk.TradeOffer");
    if (!tradeItem) return null;
    const { parseDropItems } = await import("./rewards.mjs");
    const names = parseDropItems(target.system.drops?.normalItems);
    if (!names.length) names.push(...target.items.filter(i => ["gear", "consumable"].includes(i.type) && inventoryCount(i) > 0).map(i => i.name));
    if (!names.length) { warn("SMT.Talk.ItemMissing"); return null; }
    tradeRewardName = names.length === 1 ? names[0] : await foundry.applications.api.DialogV2.prompt({
      window: { title: loc("SMT.Talk.TradeReceive") },
      content: '<select name="item" aria-label="' + esc(loc("SMT.Talk.TradeReceive")) + '">' + names.map((name,i) => '<option value="' + i + '">' + esc(name) + "</option>").join("") + "</select>",
      ok: { label: loc("SMT.Talk.Choose"), callback: (_e,b) => names[Number(b.form.elements.namedItem("item").value)] }
    }).catch(() => null);
    if (!tradeRewardName) return null;
  }
  if (!sudden && talker.spendAction && !await talker.spendAction()) return null;
  if (skill) {
    const { offerHimorogiBless } = await import("./reason.mjs");
    if (await offerHimorogiBless(skill.name, { actor: talker, item: skill })) return null;
  }
  const approach = classifyApproach(skill, talker, target, key === "beseech" ? await rollDie("1d100") : 100);
  const { getTokenUuid } = await import("./combat.mjs");
  const data = { version: 1, talkerTokenUuid: getTokenUuid(talker) ?? talker.id, targetTokenUuid: getTokenUuid(target) ?? target.id,
    skillName: skill?.name ?? skillName, skillId: skill?.id ?? "", modifier: talkCheckBonus(!!skill, modifier ?? skill?.system?.talk?.modifier),
    mode: partyHasSpecies(target) ? "duplicate" : approachMode(skill?.name), approach,
    node: startNode(approach, relation), bonus: 0, supportUsed: [], sudden, override, rewardChoice, resolved: false, tradeItemId: tradeItem?.id ?? "", tradeRewardName };
  if (key === "loan" && await rollDie("1d100") <= 20) {
    const amount = Math.floor(talker.system.macca / 4);
    await talker.update({ "system.macca": talker.system.macca - amount });
    await notice(talker, game.i18n.format("SMT.Talk.LoanExtorted", { amount })); return null;
  }
  await prepareDemand(data, target);
  const message = await ChatMessage.create({ speaker: ChatMessage.getSpeaker({ actor: talker }), content: "", flags: { [SCOPE]: { [FLAG]: data } } });
  // A demand approach still faces the space's demand before its one check (p.74-76).
  if (data.mode === "duplicate") await checkNegotiation(data, talker, false, target);
  await saveCard(message, data); return message;
}
async function checkNegotiation(data, talker, met, target = null) {
  const tn = Number(talker.system.negotiationTN || 0) + data.modifier + data.bonus + negotiationGearBonus(talker, target);
  const result = await rollDie("1d100");
  const e = evaluatePercentile(result, tn, { cursed: !!talker.system.curseAilment, hasMight: data.mode === "demand" && data.approach === "impress" });
  data.check = { ...e, result, tn, outcome: outcomeOf(e), cursed: !!talker.system.curseAilment };
  data.met = met; data.phase = "check"; data.fateUsed = {}; updatePending(data); return data;
}
function updatePending(data) {
  if (data.mode === "information") { data.pending = { node: data.node, terminal: "information" }; return; }
  if (data.mode === "duplicate") data.pending = { node: data.node, terminal: "leave" };
  else if (data.mode === "demand") data.pending = demandApproachOutcome(data.node, data.met, data.check.outcome);
  else data.pending = transitionNegotiation(data.node, data.met, data.check.outcome);
}
export async function payNegotiationDemand(message, met) {
  return guarded(message, async (data, { talker, target }) => {
    if (data.phase !== "demand" || !["ordinary", "stone", "demand"].includes(data.mode)) return null;
    const d = data.demand;
    // A met demand is paid once. The talker's payment carries a receipt in the same
    // update, and an item handed over is staged on the card, so a retry after a later
    // failure resumes instead of charging again.
    const receiptKey = `${message.id}:${d.id ?? data.node}`;
    const paid = !!d.paid || !!hitReceipt(talker, receiptKey, TALK_RECEIPTS);
    const stamp = () => withHitReceipt(talker, { key: receiptKey }, TALK_RECEIPTS);
    if (met && !paid && d.kind === "macca") {
      if (talker.system.macca < d.amount) { warn("SMT.Party.CannotAfford"); return null; }
      await talker.update({ "system.macca": talker.system.macca - d.amount, ...stamp() });
    }
    if (met && !paid && d.kind === "hp") {
      if (talker.system.hp.value < d.amount) { warn("SMT.Talk.CannotPayHP"); return null; }
      await talker.update({ "system.hp.value": talker.system.hp.value - d.amount, ...stamp() });
    }
    if (met && !paid && d.kind === "item") {
      if (!d.paying) {
        const item = await chooseInventory(talker, "SMT.Talk.PayItem", d.gmChoice ? "" : d.itemName);
        if (!item || !inventoryCount(item)) { warn("SMT.Talk.ItemMissing"); return null; }
        d.paying = { itemId: item.id, name: item.name, source: item.toObject?.() ?? null, before: inventoryCount(item), removed: false };
        await message.setFlag(SCOPE, FLAG, data);
      }
      if (!d.paying.removed) {
        const item = talker.items.get(d.paying.itemId);
        const alreadyTaken = !item || inventoryCount(item) < d.paying.before;
        if (!alreadyTaken && !await removeItem(item)) { warn("SMT.Talk.ItemMissing"); return null; }
        d.paying.removed = true;
        await message.setFlag(SCOPE, FLAG, data);
      }
      const { name, source } = d.paying;
      await grantTalkItem(target, name, 1, source && { toObject: () => structuredClone(source) });
      d.paid = true;
      await message.setFlag(SCOPE, FLAG, data);
    }
    if (met && !paid && d.kind === "question") {
      if (!d.reason) {
        d.reason = await foundry.applications.api.DialogV2.prompt({ window: { title: loc("SMT.Talk.SpecifyReason") },
          content: '<input type="text" name="reason" aria-label="' + esc(loc("SMT.Talk.SpecifyReason")) + '">', ok: { label: loc("SMT.Talk.Choose"), callback: (_e, b) => b.form.elements.reason.value.trim() }
        }).catch(() => "");
        if (!d.reason) return null;
      }
      const endorsements = { ...(talker.system.endorsements ?? {}) };
      endorsements[d.reason] = Math.max(0, Number(endorsements[d.reason]) || 0) + 1;
      await talker.update({ "system.endorsements": endorsements, ...stamp() });
    }
    await checkNegotiation(data, talker, d.kind === "none" ? true : !!met, target);
    await saveCard(message, data); return data;
  });
}
// p.76 offers several optional higher demands without prescribing a level
// threshold or multiplier. The GM chooses one before anyone pays it.
export async function adjustNegotiationDemand(message) {
  return guarded(message, async (data) => {
    if (data.phase !== "demand" || !["macca", "hp", "item"].includes(data.demand?.kind)) return null;
    const item = data.demand.kind === "item";
    const value = await foundry.applications.api.DialogV2.prompt({
      window: { title: loc("SMT.Talk.AdjustDemand") },
      content: "<p>" + loc("SMT.Talk.AdjustDemandHint") + "</p><label>" + loc(item ? "SMT.Talk.DemandItem" : "SMT.Talk.DemandAmount")
        + '<input name="demand" type="' + (item ? "text" : "number") + '"' + (item ? "" : ' min="0" step="1"')
        + ' value="' + esc(item ? data.demand.itemName : data.demand.amount) + '"></label>',
      ok: { label: loc("SMT.Talk.Choose"), callback: (_e, b) => item ? b.form.elements.demand.value.trim() : b.form.elements.demand.value === "" ? null : Number(b.form.elements.demand.value) }
    }).catch(() => null);
    if (item) {
      if (typeof value !== "string" || !value.trim()) return null;
      data.demand.itemName = value.trim(); data.demand.gmChoice = false;
    } else {
      if (!Number.isSafeInteger(value) || value < 0) return null;
      data.demand.amount = value;
    }
    await saveCard(message, data); return data;
  });
}
export const resolveDemand = (message, kind) => payNegotiationDemand(message, kind === "met");
export const resolveNegotiationOutcome = message => confirmNegotiation(message);
export async function confirmNegotiation(message) {
  return guarded(message, async (data, { talker, target }) => {
    if (data.phase === "delivering") return deliverOutcome(message, data, talker, target);
    if (data.phase === "support") {
      await finishSupport(data, target);
      await saveCard(message, data); return data;
    }
    if (data.phase !== "check") return null;
    updatePending(data);
    if (data.check.isFumble) await talker.update({ "system.curseAilment": true });
    if (data.mode === "information") {
      data.resolved = true; data.phase = "resolved";
      await saveCard(message, data);
      await notice(talker, data.topic + ": " + informationLabel(data.check));
      return data;
    }
    const terminal = data.pending.terminal;
    if (talkKey(data.skillName) === "deathpact" && !data.met && !["gift", "leave", "deal"].includes(terminal)) {
      const { resolveAilment } = await import("./combat.mjs");
      await resolveAilment({ target, attacker: talker, ailmentType: "stone", baseRate: 65, element: "none",
        isPhysical: true, isCritical: false, dodgeFumble: false, targetTokenUuid: data.targetTokenUuid });
    }
    if (!terminal) {
      data.node = data.pending.node; await prepareDemand(data, target); await saveCard(message, data); return data;
    }
    if (data.tradeItemId && terminal === "deal" && !inventoryCount(talker.items.get(data.tradeItemId))) { warn("SMT.Talk.ItemMissing"); return null; }
    if (terminal === "deal" && data.mode === "ordinary" && !data.sudden && !data.override && partyState().cards.length >= SMT.party.cardLimit) {
      warn("SMT.Party.CapReached"); return null;
    }
    data.phase = "delivering"; data.delivered = [];
    await saveCard(message, data);
    return deliverOutcome(message, data, talker, target);
  });
}
// The outcome is delivered step by step, each step recorded on the card as it lands;
// the negotiation closes only after the last one, and a retry resumes where it failed.
async function deliverOutcome(message, data, talker, target) {
  const terminal = data.pending.terminal;
  const done = new Set(data.delivered ?? []);
  const step = async (id, fn) => {
    if (done.has(id)) return;
    await fn();
    done.add(id); data.delivered = [...done];
    await message.setFlag(SCOPE, FLAG, data);
  };
  if (data.mode === "duplicate") {
    for (let i = 0; i < (data.check.isCritical ? 2 : data.check.isSuccess ? 1 : 0); i++) await step(`gift${i}`, () => resolveGift(message, talker, target));
    await step("depart", () => departActors([target]));
  } else if (terminal === "deal") {
    if (data.mode === "demand") {
      if (data.tradeItemId) {
        await step("tradeTaken", async () => {
          const offered = talker.items.get(data.tradeItemId);
          data.tradeOffered = { name: offered.name, source: offered.toObject?.() ?? null };
          await removeItem(offered);
        });
        const { name, source } = data.tradeOffered;
        await step("tradeGiven", () => grantTalkItem(target, name, 1, source && { toObject: () => structuredClone(source) }));
      }
      const choice = talkKey(data.skillName) === "loan" ? "macca" : talkKey(data.skillName) === "trade" ? "item" : data.rewardChoice;
      // What the demon handed over is kept with the step, so a retried card still names it.
      await step("reward", async () => {
        const quantity = data.check.isCritical ? 2 : 1;
        if (data.tradeRewardName) {
          const given = await grantTalkItem(talker, data.tradeRewardName, quantity);
          data.received = [receivedItem(data.tradeRewardName, quantity, given)];
        } else data.received = await defeatGifts(talker, target, choice, quantity);
      });
    } else if (data.mode === "stone") await step("stone", () => stoneGift(talker));
    else await step("card", () => addDemonCard(target, { allowOverflow: data.sudden || data.override, ownerId: talker.id }));
    await step("depart", () => departActors([target]));
  } else if (terminal === "gift") {
    await step("gift0", () => resolveGift(message, talker, target));
    await step("depart", () => departActors([target]));
  } else if (terminal === "leave") await step("depart", () => departActors([target]));
  else await step("angry", () => target.setFlag(SCOPE, "talkAngry", true));
  data.resolved = true; data.phase = "resolved"; data.outcome = terminal;
  await saveCard(message, data);
  const noticeKey = terminal === "deal" && data.mode !== "ordinary" ? "RewardDeal" : terminal[0].toUpperCase() + terminal.slice(1);
  const received = noticeKey === "RewardDeal" ? receivedList(data.received) : "";
  await notice(talker, game.i18n.format("SMT.Talk.Outcome." + noticeKey + (received ? "Received" : ""), { name: target.name, items: received }));
  return data;
}
export async function adjustNegotiationFate(message, action) {
  return guarded(message, async (data, { talker }) => {
    const { getActorFromTokenUuid } = await import("./combat.mjs");
    const pending = data.supportPending;
    const owner = pending ? getActorFromTokenUuid(pending.supporterTokenUuid) : talker;
    const check = pending?.check ?? data.check, fate = pending?.fateUsed ?? data.fateUsed;
    // "boost" raises and "lower" lowers the TN by 20 (p.59, p.298).
    if (!["check", "support"].includes(data.phase) || !["reroll", "boost", "lower"].includes(action)) return null;
    const cost = SMT.fate.cost;
    if (!canUseFate(owner) || owner.system.fatePoints.value < cost) return null;
    await owner.update({ "system.fatePoints.value": owner.system.fatePoints.value - cost });
    fate[action] = (Number(fate[action]) || 0) + 1;
    if (action === "reroll") check.result = await rollDie("1d100");
    else check.tn = fateShiftedTn(check.tn, action === "lower" ? "lower" : "raise");
    const e = evaluatePercentile(check.result, check.tn, { cursed: check.cursed, hasMight: !pending && data.mode === "demand" && data.approach === "impress" });
    Object.assign(check, e, { outcome: outcomeOf(e) });
    if (!pending) updatePending(data);
    await saveCard(message, data); return data;
  });
}
export async function useTalkSupport(item, message) {
  const supporter = item.actor;
  if (!supporter) return null;
  message ??= [...game.messages].reverse().find(m => { const d = m.getFlag(SCOPE, FLAG); return d && !d.resolved; });
  if (!message) { warn("SMT.Talk.NoConversation"); return null; }
  if (!game.user.isGM) {
    const { runRelayed } = await import("./socket.mjs");
    const { getTokenUuid } = await import("./combat.mjs");
    return runRelayed("negotiationSupport", { messageId: message.id, supporterTokenUuid: getTokenUuid(supporter) ?? supporter.id, skillId: item.id });
  }
  return guarded(message, async (data, { talker, target }) => {
    const key = talkKey(item.name);
    if (data.supportPending || supporter.uuid === talker.uuid || ["demand", "duplicate", "information"].includes(data.mode) || data.supportUsed.includes(key)) return null;
    const impress = classifyApproach(item, supporter, target) === "impress";
    const plan = supportPlan(key, { phase: data.phase, demand: data.demand?.kind, outcome: data.check?.outcome,
      met: data.met, terminal: data.pending?.terminal, sameClan: supporter.system.clan && supporter.system.clan === target.system.clan,
      subjectAge: target.system.behavior?.age, impress });
    if (!plan.allowed) { warn("SMT.Talk.SupportUnavailable"); return null; }
    if (supporter.spendAction && !await supporter.spendAction({ support: true })) return null;
    data.supportUsed.push(key);
    const { offerHimorogiBless } = await import("./reason.mjs");
    if (await offerHimorogiBless(item.name, { actor: supporter, item })) {
      await saveCard(message, data); return data;
    }
    const tn = supporter.system.negotiationTN + talkCheckBonus(true, item.system.talk?.modifier);
    const result = await rollDie("1d100");
    const evaluated = evaluatePercentile(result, tn, { cursed: !!supporter.system.curseAilment });
    const { getTokenUuid } = await import("./combat.mjs");
    data.supportPending = { key, plan, impress, supporterTokenUuid: getTokenUuid(supporter) ?? supporter.id,
      resume: data.phase, fateUsed: {}, check: { ...evaluated, result, tn, cursed: !!supporter.system.curseAilment } };
    data.phase = "support";
    await saveCard(message, data); return data;
  });
}
async function finishSupport(data, target) {
  const pending = data.supportPending, { key, plan, impress, check } = pending;
  const { getActorFromTokenUuid } = await import("./combat.mjs");
  if (check.isFumble) await getActorFromTokenUuid(pending.supporterTokenUuid)?.update({ "system.curseAilment": true });
  data.phase = pending.resume; data.supportPending = null;
  if (check.isSuccess) {
    data.bonus += plan.bonus;
    if (key === "haggle") data.demand.amount = Math.floor(data.demand.amount / 2);
    else if (plan.restart) await prepareDemand(data, target);
    else {
      data.met = data.met || impress || key === "connection";
      Object.assign(data.check, { isSuccess: true, isCritical: false, isFumble: false, outcome: "success", outcomeKey: "SMT.Roll.Success", cssClass: "success" });
      updatePending(data);
    }
  } else if (plan.penalty) { data.check.outcome = "fumble"; data.pending = { node: data.node, terminal: "angry" }; }
}
// Returns a line per thing handed over, for the card that reports it.
async function defeatGifts(talker, target, kind, quantity = 1) {
  const received = [];
  if (["macca", "both"].includes(kind)) {
    const amount = Number(target.system.drops?.macca ?? 0) * quantity;
    await talker.update({ "system.macca": talker.system.macca + amount });
    if (amount) received.push(game.i18n.format("SMT.Talk.ReceivedMacca", { amount }));
  }
  if (["item", "both"].includes(kind)) {
    const { parseDropItems } = await import("./rewards.mjs");
    for (const name of parseDropItems(target.system.drops?.normalItems)) {
      const given = await grantTalkItem(talker, name, quantity);
      received.push(receivedItem(name, quantity, given));
    }
  }
  return received;
}
function receivedItem(name, quantity, given = null) {
  const line = quantity > 1 ? game.i18n.format("SMT.Talk.ReceivedItems", { name, quantity }) : name;
  return given === "setDown" ? game.i18n.format("SMT.Talk.ReceivedSetDown", { item: line }) : line;
}
function receivedList(received) {
  return (received ?? []).map(s => String(s)).join(", ");
}
export async function resolveGift(_message, talker, target) {
  const entry = lookupBand(SMT.talk.giftTable, await rollDie("1d10"));
  let received = [], healed = null;
  if (entry.kind === "hp") {
    const heal = await rollDie("1d10x10") + Number(target.system.baseMagicalPower ?? 0);
    const before = talker.system.hp.value;
    await talker.update({ "system.hp.value": Math.min(talker.system.hp.max, before + heal) });
    healed = talker.system.hp.value - before;
  } else if (["macca", "item"].includes(entry.kind)) received = await defeatGifts(talker, target, entry.kind);
  else if (entry.kind === "gem") {
    const gem = loc(lookupBand(SMT.talk.gemTable, await rollDie("1d10")).label);
    await grantTalkItem(talker, gem);
    received = [gem];
  }
  const items = receivedList(received);
  let text = game.i18n.format(items ? "SMT.Talk.GiftPrefixReceived" : "SMT.Talk.GiftPrefix", { name: target.name, gift: loc(entry.label), items });
  if (healed !== null) text += " " + game.i18n.format("SMT.Talk.Gift.HPLine", { name: talker.name, amount: healed });
  await notice(talker, text);
  return entry.kind;
}
async function stoneGift(talker) {
  const roll = await rollDie("1d10"); let name;
  if (roll === 1) name = loc("SMT.Talk.Item.Bead");
  else if (roll <= 4) name = SMT.talk.rocks[await rollDie("1d10") - 1];
  else if (roll <= 7) name = loc(lookupBand(SMT.talk.gemTable, await rollDie("1d10")).label);
  else name = SMT.talk.rareGems[Math.min(3, Math.floor((await rollDie("1d10") - 1) / 3))];
  await grantTalkItem(talker, name); await notice(talker, game.i18n.format("SMT.Talk.Gift.GemLine", { gem: name }));
}
export async function gatherInformation(actor, skill = null) {
  const skills = actor.items.filter(i => i.system.skillType === SMT.talk.approachType);
  const choice = await foundry.applications.api.DialogV2.prompt({ window: { title: loc("SMT.Talk.GatherInfo") },
    content: "<label>" + loc("SMT.Talk.Topic") + '<input name="topic" type="text"></label><label>' + loc("SMT.Talk.ApproachSkill") + '<select name="skill"><option value="">' + loc("SMT.Talk.Basic") + "</option>"
      + skills.map(i => '<option value="' + esc(i.id) + '">' + esc(i.name) + "</option>").join("") + "</select></label>",
    ok: { label: loc("SMT.Talk.Begin"), callback: (_e, b) => ({ topic: b.form.elements.topic.value, skillId: b.form.elements.skill.value }) }
  }).catch(() => null);
  if (!choice) return null;
  skill ??= actor.items.get(choice.skillId);
  if (skill) {
    const { offerHimorogiBless } = await import("./reason.mjs");
    if (await offerHimorogiBless(skill.name, { actor, item: skill })) return null;
  }
  const { getTokenUuid } = await import("./combat.mjs");
  const data = { version: 1, talkerTokenUuid: getTokenUuid(actor) ?? actor.id, targetTokenUuid: getTokenUuid(actor) ?? actor.id,
    node: "NM", mode: "information", topic: choice.topic, skillName: skill?.name ?? "", modifier: talkCheckBonus(!!skill, skill?.system.talk?.modifier),
    bonus: 0, supportUsed: [], resolved: false };
  await checkNegotiation(data, actor, true);
  const message = await ChatMessage.create({ speaker: ChatMessage.getSpeaker({ actor }), content: "", flags: { [SCOPE]: { [FLAG]: data } } });
  await saveCard(message, data); return message;
}
const informationLabel = check => loc("SMT.Talk.Information." + (check?.isFumble ? "None" : check?.isCritical ? "Extra" : check?.isSuccess ? "Special" : "Basic"));
export async function resolvePanicNegotiation(actor) {
  const { resolveTargets, performBasicStrike } = await import("./combat.mjs");
  const targets = resolveTargets(actor, "All Foes");
  if (!targets.length) return null;
  const target = targets[Math.floor(Math.random() * targets.length)].actor;
  const check = await actor.rollPercentile(actor.system.negotiationTN, loc("SMT.Talk.Panic"));
  if (check.isCritical) await defeatGifts(actor, target, "item");
  else if (!check.isSuccess) await performBasicStrike(target, { targets: actor.getActiveTokens(), isReaction: true });
  return check;
}
async function notice(actor, text) {
  return ChatMessage.create({ speaker: ChatMessage.getSpeaker({ actor }), content: '<div class="smt-roll effect-notice"><p>' + esc(text) + "</p></div>" });
}

export function registerNegotiationHooks() {
  Hooks.on("updateActor", async (actor, changed) => {
    if (!game.users.activeGM?.isSelf || !actor.getFlag("smt-rpg", "talkAngry")) return;
    if (ledgerChangeIsAction(changed)) await actor.unsetFlag("smt-rpg", "talkAngry");
  });
}

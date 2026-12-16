// Stateful negotiation, pp.72-77: demand -> payment/check -> support/Fate -> commit.
import { SMT } from "../config.mjs";
import { displayTn, evaluatePercentile } from "./checks.mjs";
import { talkKey, startNode, demandForNode, transitionNegotiation, demandApproachOutcome, classifyApproach, approachMode, supportPlan, hpDemandPayment, ledgerChangeIsAction } from "./negotiation-rules.mjs";
import { partyState, partyHasSpecies, addDemonCard, departActors } from "./party.mjs";
import { canUseFate, fateShiftedTn, spendFate } from "./fate.mjs";
import { negotiationGearBonus, gearHoldRefusal } from "./gear.mjs";
import { hitReceipt, withHitReceipt } from "./hit-receipts.mjs";
import { withInventoryTransaction } from "./inventory-queue.mjs";
import { checkedCreate, checkedDelete, checkedSetFlag, checkedUpdate, checkedUpdateOrRestore, setFlagReplacing, WriteRefused } from "./write-check.mjs";
import { warnActing } from "./notify.mjs";
import { usesFixedPower, fixedPowerFormula } from "./power.mjs";
import { ruling } from "./rulings.mjs";
const SCOPE = "smt-rpg", FLAG = "negotiationData", TALK_RECEIPTS = "talkReceipts", GIVEN = "talkGiftsGiven", locks = new Set();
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
// A sudden approach (p.73) talks even with a demon that does not normally converse.
export function negotiationBlockReason(system, { sudden = false } = {}) {
  if (!system) return null;
  if (system.negotiable === false && !sudden) return "SMT.Talk.Block.NotNegotiable";
  if (SMT.talk.bossBlocks && system.isBoss) return "SMT.Talk.Block.Boss";
  if (system.deathAilment || SMT.talk.cannotActAilments.includes(system.ailment)) return "SMT.Talk.Block.CannotAct";
  return null;
}
const outcomeOf = c => c.isFumble ? "fumble" : c.isCritical ? "critical" : c.isSuccess ? "success" : c.cssClass === "auto-fail" ? "autoFail" : "failure";
const rollDie = async formula => (await new Roll(formula).evaluate()).total;
// Named with the acting character, a warning also reaches its player (notify.mjs).
const warn = (key, actor = null) => actor ? warnActing(actor, key) : ui.notifications.warn(loc(key));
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
  await writeCard(message, data);
  // not read back: card text only; every button reads the state from the flag written above
  await message.update({ content });
}
// The card's data replaces the stored data: a merge would keep keys the card dropped,
// such as a paid demand's `paid`. Each write carries a fresh revision, and only the
// revision is read back.
export async function writeCard(message, data) {
  data.revision = foundry.utils.randomID();
  await setFlagReplacing(message, "smt-rpg", "negotiationData", data); // not read back: read back by its revision on the next line
  if (message.getFlag(SCOPE, FLAG)?.revision !== data.revision) throw new WriteRefused(`${message.uuid ?? message.id ?? ""} flag ${FLAG}`);
}
// The Death ailment or 0 HP: a dead character cannot act (p.67).
const isDead = actor => !!actor?.system?.deathAilment || Number(actor?.system?.hp?.value) <= 0;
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
// A grant that may be retried carries a receipt in the same write that gives the item:
// on the stack it adds to, on each new document, or on the row set down on the ground.
// A retry that finds the receipt gives nothing more. Once the grant reads back, the
// receiver also keeps the receipt in its own ledger (given), which outlives the item
// being used, sold or handed on.
function sceneFor(actor) {
  const token = actor?.token ?? actor?.getActiveTokens?.()[0]?.document;
  return { token, scene: token?.parent ?? globalThis.canvas?.scene };
}
async function receiptGiven(actor, receipt) {
  if (!receipt) return null;
  const ledger = givenLedger(actor)[receipt];
  if (ledger) return ledger;
  if (hitReceipt(actor, receipt, TALK_RECEIPTS) || [...(actor.items ?? [])].some(i => hitReceipt(i, receipt, TALK_RECEIPTS))) return true;
  const { scene } = sceneFor(actor);
  if (!scene) return null;
  const { groundItems } = await import("./inventory-transfer.mjs");
  return groundItems(scene).some(row => (row.itemData?.flags?.[SCOPE]?.[TALK_RECEIPTS] ?? []).some(r => r?.key === receipt)) ? "setDown" : null;
}
const givenLedger = actor => actor?.getFlag?.(SCOPE, GIVEN) ?? actor?.flags?.[SCOPE]?.[GIVEN] ?? {};
async function recordGiven(actor, receipt, given) {
  if (!receipt || givenLedger(actor)[receipt] === given) return;
  await checkedUpdate(actor, { [`flags.${SCOPE}.${GIVEN}.${receipt}`]: given });
}
function stampData(data, receipt) {
  if (!receipt) return data;
  const kept = (data.flags?.[SCOPE]?.[TALK_RECEIPTS] ?? []).filter(r => r?.key !== receipt).slice(-15);
  data.flags = { ...(data.flags ?? {}), [SCOPE]: { ...(data.flags?.[SCOPE] ?? {}), [TALK_RECEIPTS]: [...kept, { key: receipt }] } };
  return data;
}
// The stack is read and written in the shared inventory queue, and every write reads back.
export function grantTalkItem(actor, name, quantity = 1, source = null, receipt = null) {
  return withInventoryTransaction(async () => {
    const given = await grantTalkItemNow(actor, name, quantity, source, receipt);
    await recordGiven(actor, receipt, given);
    return given;
  });
}
async function grantTalkItemNow(actor, name, quantity, source, receipt) {
  const already = await receiptGiven(actor, receipt);
  if (already) return already;
  const offered = source?.toObject?.() ?? null;
  const named = [...actor.items].filter(i => talkKey(i.name) === talkKey(name) && ["gear", "consumable"].includes(i.type));
  // A stack takes the new pieces only when they are the same item: an offered piece
  // with other numbers starts its own stack.
  const owned = named.find(i => i.type !== "gear" && (!offered || (offered.type === i.type && sameMechanics(i, offered))));
  if (owned) {
    await checkedUpdateOrRestore(owned, { "system.quantity": Number(owned.system.quantity ?? 0) + quantity,
      ...(receipt ? withHitReceipt(owned, { key: receipt }, TALK_RECEIPTS) : {}) });
    return true;
  }
  const pack = game.packs.get("world.smt-gear");
  let data = offered ?? named[0]?.toObject();
  if (!data && pack) {
    const row = [...await pack.getIndex()].find(i => talkKey(i.name) === talkKey(name));
    if (row) data = (await pack.getDocument(row._id)).toObject();
  }
  data ??= { name, type: "consumable", system: { consumableType: "gem" } };
  delete data._id;
  stampData(data, receipt);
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
    await checkedCreate(actor, "Item", Array.from({ length: Math.max(1, quantity) }, () => structuredClone(data)));
    return true;
  }
  data.system.quantity = quantity;
  await checkedCreate(actor, "Item", [data]);
  return true;
}
// Everything but the count, compared without regard to key order.
function sameMechanics(item, offered) {
  const canon = value => Array.isArray(value) ? value.map(canon)
    : value && typeof value === "object" ? Object.fromEntries(Object.keys(value).sort().filter(k => value[k] !== undefined).map(k => [k, canon(value[k])]))
    : value;
  const { quantity: _a, ...mine } = item.toObject?.().system ?? item.system ?? {};
  const { quantity: _b, ...theirs } = offered.system ?? {};
  return JSON.stringify(canon(mine)) === JSON.stringify(canon(theirs));
}
// Runs inside the inventory queue its caller holds.
async function setDownFor(actor, data, quantity) {
  const { token, scene } = sceneFor(actor);
  if (!scene) throw new Error(game.i18n.format("SMT.Talk.NoSceneForGear", { name: actor.name, item: data.name }));
  const { groundItems } = await import("./inventory-transfer.mjs");
  await checkedSetFlag(scene, SCOPE, "droppedItems", [...groundItems(scene),
    ...Array.from({ length: quantity }, () => ({ id: foundry.utils.randomID(), itemData: structuredClone(data), x: token?.x ?? null, y: token?.y ?? null }))]);
}
// One piece leaves `actor`'s stock, read in the inventory queue; a removal that does
// not read back throws. With a receipt, the giver records the removal first, in the same
// queue turn, and the record is taken back when the removal does not land: the record
// alone says this piece was taken, whatever else later happens to the stock.
const removalRecorded = (actor, receipt) => !!receipt && !!hitReceipt(actor, receipt, TALK_RECEIPTS);
function removeItem(actor, item, receipt = null) {
  return withInventoryTransaction(async () => {
    if (removalRecorded(actor, receipt)) return true;
    item = item && (actor.items.get(item.id) ?? null);
    if (!item) return false;
    if (receipt && hitReceipt(item, receipt, TALK_RECEIPTS)) return true;
    const q = inventoryCount(item);
    if (!q) return false;
    const before = structuredClone(actor.getFlag?.(SCOPE, TALK_RECEIPTS) ?? actor.flags?.[SCOPE]?.[TALK_RECEIPTS] ?? null);
    if (receipt) await checkedUpdate(actor, withHitReceipt(actor, { key: receipt }, TALK_RECEIPTS));
    try {
      if (item.type === "gear") await checkedDelete(actor, "Item", [item.id]);
      else await checkedUpdate(item, { "system.quantity": q - 1 });
    } catch (error) {
      const gone = item.type === "gear" ? !actor.items.get(item.id) : false;
      if (receipt && !gone) await checkedUpdate(actor, { [`flags.${SCOPE}.${TALK_RECEIPTS}`]: before })
        .catch(undo => console.error("smt-rpg | removal record rollback", undo));
      throw error;
    }
    return true;
  });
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
  const blocks = [negotiationBlockReason(target.system, { sudden })];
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
    if (!names.length) { warn("SMT.Talk.ItemMissing", talker); return null; }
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
    const amount = await withInventoryTransaction(async () => {
      const taken = Math.floor(talker.system.macca / 4);
      await checkedUpdate(talker, { "system.macca": talker.system.macca - taken });
      return taken;
    });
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
    const dead = () => isDead(talker);
    // A talker already dead when the answer comes takes no action at all (p.67), paid
    // or not. A paid HP demand is the payment that killed them.
    if (dead()) {
      const terminal = paid && d.kind === "hp" ? "payerDied" : "talkerDied";
      if (paid) { d.paid = true; data.met = true; }
      Object.assign(data, { resolved: true, phase: "resolved", check: null, pending: { terminal } });
      await saveCard(message, data); return data;
    }
    // A target dead before the demand is answered takes no action either (p.67).
    if (isDead(target)) {
      if (paid) d.paid = true;
      Object.assign(data, { resolved: true, phase: "resolved", check: null, pending: { terminal: "targetDied" } });
      await saveCard(message, data); return data;
    }
    // Every payment reads back before the demand counts as met; the purse is read and
    // written in the shared inventory queue.
    if (met && !paid && d.kind === "macca") {
      const afforded = await withInventoryTransaction(async () => {
        if (talker.system.macca < d.amount) return false;
        await checkedUpdateOrRestore(talker, { "system.macca": talker.system.macca - d.amount, ...stamp() });
        return true;
      });
      if (!afforded) { warn("SMT.Party.CannotAfford", talker); return null; }
    }
    if (met && !paid && d.kind === "hp") {
      const owed = hpDemandPayment(talker.system.hp.value, d.amount);
      if (!owed.pay) { warn("SMT.Talk.CannotPayHP", talker); return null; }
      await checkedUpdateOrRestore(talker, { "system.hp.value": owed.hp, ...(owed.dies ? { "system.deathAilment": true } : {}), ...stamp() });
    }
    // A dead PC cannot act (p.67), so the talk ends with the payment. Read from the
    // talker rather than the payment, so a retry after a failed card write ends it too,
    // whichever answer the retry gives.
    if ((met || paid) && d.kind === "hp" && dead()) {
      Object.assign(data, { met: true, resolved: true, phase: "resolved", check: null, pending: { terminal: "payerDied" } });
      d.paid = true;
      await saveCard(message, data); return data;
    }
    if (met && !paid && d.kind === "item") {
      if (!d.paying) {
        const item = await chooseInventory(talker, "SMT.Talk.PayItem", d.gmChoice ? "" : d.itemName);
        if (!item || !inventoryCount(item)) { warn("SMT.Talk.ItemMissing", talker); return null; }
        d.paying = { itemId: item.id, name: item.name, source: item.toObject?.() ?? null, before: inventoryCount(item), removed: false };
        await writeCard(message, data);
      }
      if (!d.paying.removed) {
        const taken = `${receiptKey}-taken`;
        if (!removalRecorded(talker, taken) && !await removeItem(talker, talker.items.get(d.paying.itemId), taken)) {
          // The chosen piece is gone and this demand never took it: choose again.
          delete d.paying;
          await writeCard(message, data);
          warn("SMT.Talk.ItemMissing", talker); return null;
        }
        d.paying.removed = true;
        await writeCard(message, data);
      }
      const { name, source } = d.paying;
      await grantTalkItem(target, name, 1, source && { toObject: () => structuredClone(source) }, `${receiptKey}-given`);
      d.paid = true;
      await writeCard(message, data);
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
      await checkedUpdateOrRestore(talker, { "system.endorsements": endorsements, ...stamp() });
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
    if (data.phase === "delivering") {
      // A retried delivery after either side died closes the talk (p.67). Steps that
      // already landed keep their receipts; nothing further is given.
      const died = isDead(talker) ? "talkerDied" : isDead(target) ? "targetDied" : null;
      if (died) {
        Object.assign(data, { resolved: true, phase: "resolved", pending: { terminal: died } });
        await saveCard(message, data); return data;
      }
      return deliverOutcome(message, data, talker, target);
    }
    if (data.phase === "support") {
      await finishSupport(data, target);
      await saveCard(message, data); return data;
    }
    if (data.phase !== "check") return null;
    // A talker who died before this answer takes no action (p.67): the talk ends.
    if (isDead(talker)) {
      Object.assign(data, { resolved: true, phase: "resolved", check: null, pending: { terminal: "talkerDied" } });
      await saveCard(message, data); return data;
    }
    // Nor does a target who died before it (p.67): no deal, card or gift from the dead.
    if (isDead(target)) {
      Object.assign(data, { resolved: true, phase: "resolved", check: null, pending: { terminal: "targetDied" } });
      await saveCard(message, data); return data;
    }
    updatePending(data);
    if (data.check.isFumble) await checkedUpdate(talker, { "system.curseAilment": true });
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
    if (data.tradeItemId && terminal === "deal" && !inventoryCount(talker.items.get(data.tradeItemId))) { warn("SMT.Talk.ItemMissing", talker); return null; }
    if (terminal === "deal" && data.mode === "ordinary" && !data.sudden && !data.override && partyState().cards.length >= SMT.party.cardLimit) {
      warn("SMT.Party.CapReached", talker); return null;
    }
    data.phase = "delivering"; data.delivered = [];
    await saveCard(message, data);
    return deliverOutcome(message, data, talker, target);
  });
}
// The outcome is delivered step by step, each step recorded on the card as it lands;
// the negotiation closes only after the last one, and a retry resumes where it failed.
// A step is claimed on the card before it runs and the claim is dropped if it throws,
// so a step whose effect landed but whose record failed is not run twice.
async function deliverOutcome(message, data, talker, target) {
  const terminal = data.pending.terminal;
  const done = new Set(data.delivered ?? []);
  // A step that fails, or whose completion was not recorded, runs again on retry. Each
  // write in it carries a receipt (`<card>-<step>-<part>`), so a retry gives what never
  // landed and nothing twice. Rolls a step needs are saved on the card first (plan), so
  // a retry gives the same thing.
  // Plans are kept per step, nested: Foundry stores a flag's dotted keys as nested
  // objects, so a flat "step.key" would not be found again on the retry.
  data.plans ??= {};
  const plan = async (path, make) => {
    const [stepId, key] = path.split(".");
    const saved = data.plans[stepId] ??= {};
    if (!Object.hasOwn(saved, key)) {
      saved[key] = await make();
      // Nothing is given on a roll the card did not keep: a retry would roll again.
      try { await writeCard(message, data); }
      catch (error) { delete saved[key]; throw error; }
    }
    return saved[key];
  };
  const step = async (id, fn) => {
    if (done.has(id)) return;
    await fn(`${message.id}-${id}`, (key, make) => plan(`${id}.${key}`, make));
    done.add(id); data.delivered = [...done];
    await writeCard(message, data);
  };
  if (data.mode === "duplicate") {
    for (let i = 0; i < (data.check.isCritical ? 2 : data.check.isSuccess ? 1 : 0); i++) await step(`gift${i}`, (receipt, plan) => resolveGift(message, talker, target, { receipt, plan }));
    await step("depart", () => departActors([target]));
  } else if (terminal === "deal") {
    if (data.mode === "demand") {
      if (data.tradeItemId) {
        await step("tradeTaken", async (receipt, plan) => {
          data.tradeOffered = await plan("offered", () => {
            const offered = talker.items.get(data.tradeItemId);
            return { name: offered.name, source: offered.toObject?.() ?? null };
          });
          await removeItem(talker, talker.items.get(data.tradeItemId), receipt);
        });
        const { name, source } = data.tradeOffered;
        await step("tradeGiven", receipt => grantTalkItem(target, name, 1, source && { toObject: () => structuredClone(source) }, receipt));
      }
      const choice = talkKey(data.skillName) === "loan" ? "macca" : talkKey(data.skillName) === "trade" ? "item" : data.rewardChoice;
      // What the demon handed over is kept with the step, so a retried card still names it.
      await step("reward", async receipt => {
        const quantity = data.check.isCritical ? 2 : 1;
        if (data.tradeRewardName) {
          const given = await grantTalkItem(talker, data.tradeRewardName, quantity, null, receipt);
          data.received = [receivedItem(data.tradeRewardName, quantity, given)];
        } else data.received = await defeatGifts(talker, target, choice, quantity, receipt);
      });
    } else if (data.mode === "stone") await step("stone", (receipt, plan) => stoneGift(talker, { receipt, plan }));
    else await step("card", receipt => addDemonCard(target, { allowOverflow: data.sudden || data.override, ownerId: talker.id, id: receipt }));
    await step("depart", () => departActors([target]));
  } else if (terminal === "gift") {
    await step("gift0", (receipt, plan) => resolveGift(message, talker, target, { receipt, plan }));
    await step("depart", () => departActors([target]));
  } else if (terminal === "leave") await step("depart", () => departActors([target]));
  else await step("angry", () => checkedSetFlag(target, SCOPE, "talkAngry", true));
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
    // Through the shared Fate queue, so two cards cannot both spend one point.
    if (!canUseFate(owner) || !await spendFate(owner, 1)) return null;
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
    if (!plan.allowed) { warn("SMT.Talk.SupportUnavailable", item.parent); return null; }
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
  const supporter = getActorFromTokenUuid(pending.supporterTokenUuid);
  if (check.isFumble && supporter) await checkedUpdate(supporter, { "system.curseAilment": true });
  data.phase = pending.resume; data.supportPending = null;
  if (check.isSuccess) {
    data.bonus += plan.bonus;
    if (key === "haggle") data.demand.amount = Math.floor(data.demand.amount / 2);
    // p.113: Wine Party only raises later checks; the failed check stands.
    else if (key === "wineparty") return;
    else if (plan.restart) await prepareDemand(data, target);
    else {
      data.met = data.met || impress || key === "connection";
      Object.assign(data.check, { isSuccess: true, isCritical: false, isFumble: false, outcome: "success", outcomeKey: "SMT.Roll.Success", cssClass: "success" });
      updatePending(data);
    }
  } else if (plan.penalty) { data.check.outcome = "fumble"; data.pending = { node: data.node, terminal: "angry" }; }
}
// Returns a line per thing handed over, for the card that reports it.
// receipt: each write is stamped `<receipt>-m` (macca) or `<receipt>-i<n>` (the nth
// item), so a retried reward gives only what has not landed.
async function defeatGifts(talker, target, kind, quantity = 1, receipt = null) {
  const received = [];
  if (["macca", "both"].includes(kind)) {
    const { actorDefeatMacca } = await import("./rewards.mjs");
    const amount = actorDefeatMacca(target) * quantity;
    const key = receipt && `${receipt}-m`;
    await withInventoryTransaction(async () => {
      if (key && hitReceipt(talker, key, TALK_RECEIPTS)) return;
      await checkedUpdateOrRestore(talker, { "system.macca": talker.system.macca + amount, ...(key ? withHitReceipt(talker, { key }, TALK_RECEIPTS) : {}) });
    });
    if (amount) received.push(game.i18n.format("SMT.Talk.ReceivedMacca", { amount }));
  }
  if (["item", "both"].includes(kind)) {
    const { parseDropItems } = await import("./rewards.mjs");
    const names = parseDropItems(target.system.drops?.normalItems);
    for (const [n, name] of names.entries()) {
      const given = await grantTalkItem(talker, name, quantity, null, receipt && `${receipt}-i${n}`);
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
// plan(key, make): the roll is made once and kept on the card; receipt: what the gift's
// writes are stamped with, so a retried gift gives the same thing once.
const unplanned = (_key, make) => make();
export async function resolveGift(_message, talker, target, { receipt = null, plan = unplanned } = {}) {
  const entry = lookupBand(SMT.talk.giftTable, await plan("gift", () => rollDie("1d10")));
  let received = [], healed = null;
  if (entry.kind === "hp") {
    // The power roll is the giving demon's, so the p.59 fixed power rule fixes it as it does an attack's.
    const power = async () => usesFixedPower(target) ? Number(fixedPowerFormula("", ruling("fixedPowerDice"))) : rollDie("1d10x10");
    const heal = await plan("heal", async () => await power() + Number(target.system.baseMagicalPower ?? 0));
    const key = receipt && `${receipt}-hp`;
    const landed = key ? hitReceipt(talker, key, TALK_RECEIPTS) : null;
    if (landed) healed = Number(landed.healed) || 0;
    else {
      const before = talker.system.hp.value;
      const after = Math.min(talker.system.hp.max, before + heal);
      await checkedUpdateOrRestore(talker, { "system.hp.value": after, ...(key ? withHitReceipt(talker, { key, healed: after - before }, TALK_RECEIPTS) : {}) });
      healed = after - before;
    }
  } else if (["macca", "item"].includes(entry.kind)) received = await defeatGifts(talker, target, entry.kind, 1, receipt);
  else if (entry.kind === "gem") {
    const gem = loc(lookupBand(SMT.talk.gemTable, await plan("gem", () => rollDie("1d10"))).label);
    await grantTalkItem(talker, gem, 1, null, receipt && `${receipt}-gem`);
    received = [gem];
  }
  const items = receivedList(received);
  let text = game.i18n.format(items ? "SMT.Talk.GiftPrefixReceived" : "SMT.Talk.GiftPrefix", { name: target.name, gift: loc(entry.label), items });
  if (healed !== null) text += " " + game.i18n.format("SMT.Talk.Gift.HPLine", { name: talker.name, amount: healed });
  await notice(talker, text);
  return entry.kind;
}
async function stoneGift(talker, { receipt = null, plan = unplanned } = {}) {
  const roll = await plan("kind", () => rollDie("1d10"));
  const sub = roll === 1 ? 0 : await plan("pick", () => rollDie("1d10"));
  let name;
  if (roll === 1) name = loc("SMT.Talk.Item.Bead");
  else if (roll <= 4) name = SMT.talk.rocks[sub - 1];
  else if (roll <= 7) name = loc(lookupBand(SMT.talk.gemTable, sub).label);
  else name = SMT.talk.rareGems[Math.min(3, Math.floor((sub - 1) / 3))];
  await grantTalkItem(talker, name, 1, null, receipt); await notice(talker, game.i18n.format("SMT.Talk.Gift.GemLine", { gem: name }));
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
    // not read back: a refused clear is tried again on the actor's next action
    if (ledgerChangeIsAction(changed)) await actor.unsetFlag("smt-rpg", "talkAngry");
  });
}

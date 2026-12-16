// Shop services (pp.119-121): the Fountain of Life and heal spots, Skill Recording and
// Relearning at the Cathedral of Shadows, and Rag's Jewelry gem exchange. Prices are
// rules (CONFIG.SMT.shopServices); the exchange lists are book data and arrive with the
// user's PDF import (importer/exchange-parse.mjs -> characterOptions.gemExchange).
// Every purchase is GM-approved and re-reads the documents it charges.
import { withInventoryTransaction, removeItemQuantity } from "./inventory-transfer.mjs";
import { guardFormValidity } from "./dialog-validity.mjs";
import { skillKey } from "./skill-compendium.mjs";
import { checkedCreate, checkedSetFlag, checkedUpdate } from "./write-check.mjs";

const SERVICES = ["hp", "mp", "revive", "curse", "ailment"];

// One quote line: HP/MP amounts plus every cure bought, so the price is legible.
function fountainLine(name, quote) {
  const cures = ["revive", "curse", "ailment"].filter(key => quote[key])
    .map(key => game.i18n.localize(`SMT.Services.Offer.${key}`));
  return game.i18n.format("SMT.Services.FountainLine", {
    name, hp: quote.healedHp, mp: quote.healedMp, cost: quote.cost,
    cures: cures.length ? `, ${cures.join(", ")}` : "" });
}
const STATS = ["strength", "magic", "vitality", "agility", "luck"];
const warn = (key, data) => ui.notifications.warn(data ? game.i18n.format(key, data) : game.i18n.localize(key));
// Each GM client keeps its own purse queue, so only the active GM sells a service.
export function serviceGM() {
  if (!game.user?.isGM) { warn("SMT.Shop.GMApproval"); return false; }
  const active = game.users?.activeGM;
  if (active && !active.isSelf) { warn("SMT.Shop.ActiveGMOnly"); return false; }
  return true;
}
const validAmount = value => Number.isSafeInteger(value) && value >= 0;
export const nameKey = value => String(value ?? "").normalize("NFKD").replace(/\p{Diacritic}/gu, "")
  .toLowerCase().replace(/[^a-z0-9]/g, "");

// --- Fountain of Life / heal spot (p.119, p.303) -----------------------------------

// The printed prices, with a heal spot's GM changes laid over them (p.119). A price
// that is not a non-negative integer is refused, not coerced.
export function fountainRates(overrides = {}) {
  const rates = { ...CONFIG.SMT.shopServices.fountain };
  for (const key of SERVICES) if (overrides[key] !== undefined && overrides[key] !== null && overrides[key] !== "") {
    const value = Number(overrides[key]);
    if (!validAmount(value)) return null;
    rates[key] = value;
  }
  return rates;
}

// What one character's Fountain order costs and leaves them at. Pure.
//   target:  { hp, hpMax, mp, mpMax, dead, cursed, ailment }
//   request: { hp, mp, revive, curse, ailment }   hp/mp are amounts asked for
//   offered: which services this spot provides (all, at the Fountain itself)
// HP and MP are charged per point actually healed (p.119), so an order larger than the
// missing amount is charged only for what it restores.
export function fountainQuote(target, request = {}, rates = CONFIG.SMT.shopServices.fountain, offered = {}) {
  const fail = error => ({ ok: false, error, cost: 0 });
  if (!target || !rates) return fail("SMT.Services.Invalid");
  const hpAsk = Number(request.hp ?? 0), mpAsk = Number(request.mp ?? 0);
  if (!validAmount(hpAsk) || !validAmount(mpAsk)) return fail("SMT.Services.Invalid");
  const wants = { hp: hpAsk > 0, mp: mpAsk > 0, revive: !!request.revive, curse: !!request.curse, ailment: !!request.ailment };
  if (!SERVICES.some(key => wants[key])) return fail("SMT.Services.Nothing");
  if (SERVICES.some(key => wants[key] && offered[key] === false)) return fail("SMT.Services.NotOffered");
  if (wants.revive && !target.dead) return fail("SMT.Services.NotDead");
  if (target.dead && !wants.revive) return fail("SMT.Services.DeadFirst");
  if (wants.curse && !target.cursed) return fail("SMT.Services.NotCursed");
  const ailment = target.ailment && target.ailment !== "none" ? target.ailment : null;
  if (wants.ailment && !ailment) return fail("SMT.Services.NoAilment");
  const hpStart = wants.revive ? Math.min(CONFIG.SMT.shopServices.reviveHp, target.hpMax) : target.hp;
  const healedHp = Math.max(0, Math.min(hpAsk, target.hpMax - hpStart));
  const healedMp = Math.max(0, Math.min(mpAsk, target.mpMax - target.mp));
  const cost = healedHp * rates.hp + healedMp * rates.mp + (wants.revive ? rates.revive : 0)
    + (wants.curse ? rates.curse : 0) + (wants.ailment ? rates.ailment : 0);
  if (!validAmount(cost)) return fail("SMT.Services.Invalid");
  return { ok: true, cost, healedHp, healedMp, revive: wants.revive, curse: wants.curse,
    ailment: wants.ailment ? ailment : null,
    result: { hp: hpStart + healedHp, mp: target.mp + healedMp, dead: false,
      cursed: target.cursed && !wants.curse, ailment: wants.ailment ? "none" : (target.ailment ?? "none") } };
}

export function fountainTarget(actor) {
  const sys = actor.system;
  return { hp: sys.hp.value, hpMax: sys.hp.max, mp: sys.mp.value, mpMax: sys.mp.max,
    dead: !!sys.deathAilment || sys.hp.value <= 0, cursed: !!sys.curseAilment, ailment: sys.ailment ?? "none" };
}

function fountainUpdate(quote) {
  const update = { "system.hp.value": quote.result.hp, "system.mp.value": quote.result.mp };
  if (quote.revive) update["system.deathAilment"] = false;
  if (quote.curse) update["system.curseAilment"] = false;
  if (quote.ailment) { update["system.ailment"] = "none"; update["system.ailmentSaveFailed"] = false; }
  return update;
}

const snapshot = actor => ({ "system.macca": actor.system.macca, "system.hp.value": actor.system.hp?.value,
  "system.mp.value": actor.system.mp?.value, "system.deathAilment": actor.system.deathAilment,
  "system.curseAilment": actor.system.curseAilment, "system.ailment": actor.system.ailment,
  "system.ailmentSaveFailed": actor.system.ailmentSaveFailed });

// Charge `payer` for every order and apply them. All-or-nothing: an order that does
// not quote, or a total the payer cannot cover, refuses the whole purchase.
export async function purchaseFountain({ payer, orders = [], rates: overrides = {}, offered = {}, approved = false }) {
  if (!serviceGM()) return false;
  if (approved !== true) { warn("SMT.Shop.GMApproval"); return false; }
  return withInventoryTransaction(async () => {
    const rates = fountainRates(overrides);
    if (!payer || !rates || !orders.length) { warn("SMT.Services.Invalid"); return false; }
    const seen = new Set(), quotes = [];
    for (const { actor, request } of orders) {
      if (!actor || actor.type === "npc" || seen.has(actor.id)) { warn("SMT.Services.Invalid"); return false; }
      seen.add(actor.id);
      const quote = fountainQuote(fountainTarget(actor), request, rates, offered);
      if (!quote.ok) { warn(quote.error); return false; }
      quotes.push({ actor, quote });
    }
    const total = quotes.reduce((sum, row) => sum + row.quote.cost, 0), balance = payer.system.macca;
    if (!validAmount(total) || !validAmount(balance)) { warn("SMT.Services.Invalid"); return false; }
    if (balance < total) { warn("SMT.Shop.CannotAfford"); return false; }
    const touched = [payer, ...quotes.map(row => row.actor).filter(actor => actor.id !== payer.id)];
    const before = new Map(touched.map(actor => [actor.id, snapshot(actor)]));
    const done = [];
    try {
      for (const actor of touched) {
        const update = {};
        if (actor.id === payer.id) update["system.macca"] = balance - total;
        const row = quotes.find(entry => entry.actor.id === actor.id);
        if (row) Object.assign(update, fountainUpdate(row.quote));
        // Listed first: a write that lands in part is put back with the rest.
        done.push(actor);
        await checkedUpdate(actor, update);
      }
    } catch (_error) {
      // not read back: rollback of a refused purchase, reported below; a refusal here cannot itself be undone
      for (const actor of done) await actor.update(before.get(actor.id)).catch(() => {});
      warn("SMT.Services.Failed"); return false;
    }
    const lines = quotes.map(({ actor, quote }) => fountainLine(actor.name, quote));
    await notice(payer, [game.i18n.format("SMT.Services.FountainPaid", { payer: payer.name, cost: total }), ...lines]);
    return true;
  });
}

async function notice(actor, lines) {
  const esc = foundry.utils.escapeHTML;
  await ChatMessage.create({ speaker: ChatMessage.getSpeaker({ actor }),
    content: lines.map(line => `<p>${esc(line)}</p>`).join("") }).catch(() => warn("SMT.Shop.NoticeFailed"));
}

// --- Skill Recording / Relearning (pp.119-120) --------------------------------------

export const relearnCost = level => Number.isSafeInteger(level) && level > 0
  ? level * CONFIG.SMT.shopServices.skillRelearnPerLevel : null;
export const recordedSkill = actor => {
  const record = actor?.getFlag?.("smt-rpg", "recordedSkill");
  return record?.data?.type === "skill" && typeof record.name === "string" ? record : null;
};

async function charge(payer, cost, write) {
  const balance = payer.system.macca;
  if (!validAmount(balance) || !validAmount(cost)) { warn("SMT.Services.Invalid"); return false; }
  if (balance < cost) { warn("SMT.Shop.CannotAfford"); return false; }
  try { await checkedUpdate(payer, { "system.macca": balance - cost }); }
  catch (_error) { warn("SMT.Services.Failed"); return false; }
  try { await write(); }
  catch (_error) {
    // not read back: refund of a service whose record failed, reported below; a refusal here cannot itself be undone
    await payer.update({ "system.macca": balance }).catch(() => {});
    warn("SMT.Services.Failed"); return false;
  }
  return true;
}

// Record one of the character's currently-learned skills for 200 macca (p.119). One
// record at a time: a new record replaces the old one (p.120). The copies known at
// recording bound what relearning may restore for a repeatable skill.
export async function recordSkill({ actor, payer = actor, itemId, approved = false }) {
  if (!serviceGM()) return false;
  if (approved !== true) { warn("SMT.Shop.GMApproval"); return false; }
  return withInventoryTransaction(async () => {
    const item = actor?.items.get(itemId);
    if (!actor || !payer || actor.type === "npc" || item?.type !== "skill") { warn("SMT.Services.Invalid"); return false; }
    const data = item.toObject(); delete data._id; delete data.folder; delete data.ownership;
    if (data.effects) data.effects = data.effects.map(({ _id, ...effect }) => effect);
    const cost = CONFIG.SMT.shopServices.skillRecord;
    const copies = actor.items.filter(row => row.type === "skill" && skillKey(row.name) === skillKey(item.name)).length;
    const ok = await charge(payer, cost, () => checkedSetFlag(actor, "smt-rpg", "recordedSkill", { name: item.name, data, copies }));
    if (ok) await notice(payer, [game.i18n.format("SMT.Services.Recorded", { name: actor.name, skill: item.name, cost })]);
    return ok;
  });
}

// Why the character cannot relearn their own record now, as a lang key, or null.
// Only the actor's own record is ever read, so nobody learns another's (p.120).
// Relearning restores a skill "should those skills be discarded" (p.119): a repeatable
// skill is refused while every copy known at recording is still known.
export function relearnRefusal(actor) {
  const record = recordedSkill(actor);
  if (!record) return "SMT.Services.NoRecord";
  const skills = actor.items.filter(item => item.type === "skill");
  const repeatable = CONFIG.SMT.creation.repeatableSkills.some(name => skillKey(name) === skillKey(record.name));
  const known = skills.filter(item => skillKey(item.name) === skillKey(record.name)).length;
  const recorded = repeatable && Number.isSafeInteger(record.copies) && record.copies > 1 ? record.copies : 1;
  if (known >= recorded) return "SMT.Warnings.SkillKnown";
  if (skills.length >= CONFIG.SMT.skillCap) return "SMT.Warnings.SkillCap";
  if (relearnCost(actor.system.level) === null) return "SMT.Services.Invalid";
  return null;
}

// Relearn the recorded skill for the character's level x 200 macca (p.120).
export async function relearnSkill({ actor, payer = actor, approved = false }) {
  if (!serviceGM()) return false;
  if (approved !== true) { warn("SMT.Shop.GMApproval"); return false; }
  return withInventoryTransaction(async () => {
    if (!actor || !payer || actor.type === "npc") { warn("SMT.Services.Invalid"); return false; }
    const refusal = relearnRefusal(actor);
    if (refusal) { warn(refusal); return false; }
    const record = recordedSkill(actor), cost = relearnCost(actor.system.level);
    const ok = await charge(payer, cost, async () => {
      await checkedCreate(actor, "Item", [structuredClone(record.data)]);
    });
    if (ok) await notice(payer, [game.i18n.format("SMT.Services.Relearned", { name: actor.name, skill: record.name, cost })]);
    return ok;
  });
}

// --- Rag's Jewelry (pp.120-121) -----------------------------------------------------

// The exchange lists from the user's import, or null when they have not been imported.
export function gemExchangeTables() {
  const tables = game.settings.get("smt-rpg", "characterOptions")?.gemExchange;
  return tables?.rag?.length || tables?.element?.length || tables?.mitama?.length ? tables : null;
}

// Gems an actor holds, by name: gems are consumables named for the stone (p.73, p.119).
export function gemHoldings(actor) {
  const held = new Map();
  for (const item of actor?.items ?? []) {
    if (item.type !== "consumable") continue;
    const key = nameKey(item.name), quantity = Number(item.system.quantity) || 0;
    if (!key || quantity <= 0) continue;
    const row = held.get(key) ?? { count: 0, items: [] };
    row.count += quantity; row.items.push(item);
    held.set(key, row);
  }
  return held;
}

// The gems still missing for a price, [] when the actor can pay. Pure over holdings.
export function gemShortfall(holdings, gems = []) {
  const need = new Map();
  for (const { name, count } of gems) need.set(nameKey(name), { name, count: (need.get(nameKey(name))?.count ?? 0) + count });
  return [...need.entries()].flatMap(([key, { name, count }]) => {
    const missing = count - (holdings.get(key)?.count ?? 0);
    return missing > 0 ? [{ name, count: missing }] : [];
  });
}

// Take the gems. A payment that fails part way gives back every gem it already took,
// so a failed exchange never costs anything.
async function payGems(actor, gems) {
  const holdings = gemHoldings(actor);
  const taken = [];
  try {
    for (const { name, count } of gems) {
      let owed = count;
      for (const item of holdings.get(nameKey(name))?.items ?? []) {
        if (owed <= 0) break;
        const held = actor.items.get(item.id);
        if (!held) continue;
        const take = Math.min(owed, held.system.quantity);
        const before = held.toObject();
        await removeItemQuantity(actor, held, take);
        taken.push({ id: held.id, before, take });
        owed -= take;
      }
      if (owed > 0) throw new Error("gem shortfall");
    }
  } catch (error) {
    for (const { id, before, take } of taken.reverse()) {
      const still = actor.items.get(id);
      // not read back: gems handed back after a failed exchange, which the caller reports; a refusal here cannot itself be undone
      if (still) await still.update({ "system.quantity": (Number(still.system.quantity) || 0) + take });
      // not read back: a whole gem stack handed back after a failed exchange; a refusal here cannot itself be undone
      else await actor.createEmbeddedDocuments("Item", [before], { keepId: true });
    }
    throw error;
  }
}

// The first visible compendium document of this kind and name; `subtype` narrows Items
// to one item type, so a consumable that shares a skill's name is never taken for it.
async function findPackDocument(type, name, subtype = null) {
  for (const pack of game.packs.values()) {
    if (pack.documentName !== type || pack.visible === false) continue;
    const index = await pack.getIndex({ fields: ["type"] });
    const row = [...index.values()].find(entry => nameKey(entry.name) === nameKey(name)
      && (!subtype || !entry.type || entry.type === subtype));
    if (!row) continue;
    const document = await pack.getDocument(row._id);
    if (!subtype || document?.type === subtype) return document;
  }
  return null;
}

// The demon an Element or Mitama row describes: its imported species document with the
// row's level, stats and skills (pp.120-121). Skills come from the imported skill pack.
export function exchangeDemonData(source, row, skillItems) {
  const data = structuredClone(source);
  delete data._id; delete data.folder; delete data.ownership; delete data._stats;
  data.type = "demon";
  data.system = { ...data.system, level: row.level, exp: 0, ailment: "none", deathAilment: false, curseAilment: false };
  for (const stat of STATS) data.system[stat] = row.stats[stat];
  data.items = [...(data.items ?? []).filter(item => item.type !== "skill"), ...skillItems].map(item => {
    const copy = structuredClone(item); delete copy._id; return copy;
  });
  return data;
}

// Trade the row's gems to Rag for an item, Element or Mitama (pp.120-121).
export async function exchangeGems({ actor, kind, index, approved = false }) {
  if (!serviceGM()) return false;
  if (approved !== true) { warn("SMT.Shop.GMApproval"); return false; }
  return withInventoryTransaction(async () => {
    const row = gemExchangeTables()?.[kind]?.[index];
    if (!actor || actor.type === "npc" || !row || !["rag", "element", "mitama"].includes(kind)) { warn("SMT.Services.Invalid"); return false; }
    const missing = gemShortfall(gemHoldings(actor), row.gems);
    if (missing.length) {
      warn("SMT.Services.MissingGems", { gems: missing.map(gem => `${gem.name} ×${gem.count}`).join(", ") });
      return false;
    }
    const name = kind === "rag" ? row.item : row.name;
    let created = null;
    try {
      const source = await findPackDocument(kind === "rag" ? "Item" : "Actor", name);
      if (!source) { warn("SMT.Services.NotImported", { name }); return false; }
      if (kind === "rag") {
        const data = source.toObject(); delete data._id; delete data.folder; delete data.ownership; delete data._stats;
        if (data.type === "consumable") data.system.quantity = 1;
        if (data.type === "gear") data.system.equipped = false;
        created = (await checkedCreate(actor, "Item", [data]))[0];
      } else {
        const skills = [], unknown = [];
        for (const skill of row.skills) {
          const found = await findPackDocument("Item", skill, "skill");
          if (found?.type === "skill") skills.push(found.toObject()); else unknown.push(skill);
        }
        if (unknown.length) { warn("SMT.Services.NotImported", { name: unknown.join(", ") }); return false; }
        const data = exchangeDemonData(source.toObject(), row, skills);
        const { addDemonCard, consumeDemonCards } = await import("./party.mjs");
        // An Element or Mitama is a fusion ingredient (p.120): it joins the party's
        // demon cards, where fusion takes its ingredients from.
        const card = await addDemonCard(data, { starter: false, ownerId: actor.id });
        created = { name: card.name, delete: () => consumeDemonCards([card.id]) };
      }
      await payGems(actor, row.gems);
    } catch (error) {
      // not read back: rollback of an exchange whose gems were not taken, reported below; a refusal here cannot itself be undone
      if (created) await created.delete().catch(() => {});
      warn(error?.message === "SMT.Party.CapReached" ? "SMT.Party.CapReached" : "SMT.Services.GemsReturned"); return false;
    }
    const gems = row.gems.map(gem => `${gem.name} ×${gem.count}`).join(", ");
    await notice(actor, [game.i18n.format("SMT.Services.Exchanged", { name: actor.name, gems, result: created.name })]);
    return true;
  });
}

// --- Dialogs ------------------------------------------------------------------------

async function serviceParty(actor) {
  const { activePartyActors } = await import("./party.mjs");
  const rows = [actor, ...activePartyActors()].filter(a => a && a.type !== "npc");
  return [...new Map(rows.map(a => [a.id, a])).values()];
}
const field = (form, name) => form.elements.namedItem(name);
const esc = value => foundry.utils.escapeHTML(String(value));
const local = key => game.i18n.localize(key);
const payerSelect = people => `<label>${local("SMT.Services.Payer")}<select name="payer">`
  + people.map(a => `<option value="${a.id}">${esc(game.i18n.format("SMT.Services.PayerOption", { name: a.name, macca: a.system.macca }))}</option>`).join("")
  + `</select></label>`;
const approval = `<label><input type="checkbox" name="available" required>${local("SMT.Services.Approve")}</label>`;

export async function openFountain(actor) {
  if (!serviceGM()) return false;
  const people = await serviceParty(actor), base = CONFIG.SMT.shopServices.fountain;
  const rows = people.map(a => {
    const t = fountainTarget(a), id = a.id;
    return `<fieldset><legend>${esc(a.name)}</legend>`
      + `<label>${local("SMT.Services.HP")}<input type="number" name="hp-${id}" min="0" step="1" value="${Math.max(0, t.hpMax - (t.dead ? 0 : t.hp))}"></label>`
      + `<label>${local("SMT.Services.MP")}<input type="number" name="mp-${id}" min="0" step="1" value="${Math.max(0, t.mpMax - t.mp)}"></label>`
      + `<label><input type="checkbox" name="revive-${id}" ${t.dead ? "checked" : "disabled"}>${local("SMT.Services.Revive")}</label>`
      + `<label><input type="checkbox" name="curse-${id}" ${t.cursed ? "checked" : "disabled"}>${local("SMT.Services.Curse")}</label>`
      + `<label><input type="checkbox" name="ailment-${id}" ${t.ailment !== "none" ? "checked" : "disabled"}>${local("SMT.Services.Ailment")}</label>`
      + `<label><input type="checkbox" name="include-${id}" ${a.id === actor.id ? "checked" : ""}>${local("SMT.Services.Include")}</label></fieldset>`;
  }).join("");
  const spot = SERVICES.map(key => `<label><input type="checkbox" name="offer-${key}" checked>${local(`SMT.Services.Offer.${key}`)}`
    + `<input type="number" name="rate-${key}" min="0" step="1" value="${base[key]}" aria-label="${esc(game.i18n.format("SMT.Services.RateLabel", { service: local(`SMT.Services.Offer.${key}`) }))}"></label>`).join("");
  const choice = await foundry.applications.api.DialogV2.prompt({
    render: guardFormValidity,
    window: { title: local("SMT.Services.Fountain") }, classes: ["smt-scroll-dialog"],
    content: `<p>${esc(local("SMT.Services.FountainRule"))}</p>${payerSelect(people)}${rows}`
      + `<fieldset><legend>${local("SMT.Services.HealSpot")}</legend>${spot}</fieldset>${approval}`,
    ok: { label: local("SMT.Services.Quote"), callback: (_event, button) => {
      const form = button.form;
      return { payer: field(form, "payer").value, approved: field(form, "available").checked,
        rates: Object.fromEntries(SERVICES.map(key => [key, field(form, `rate-${key}`).value])),
        offered: Object.fromEntries(SERVICES.map(key => [key, field(form, `offer-${key}`).checked])),
        orders: people.filter(a => field(form, `include-${a.id}`).checked).map(a => ({ id: a.id, request: {
          hp: Number(field(form, `hp-${a.id}`).value), mp: Number(field(form, `mp-${a.id}`).value),
          revive: field(form, `revive-${a.id}`).checked, curse: field(form, `curse-${a.id}`).checked,
          ailment: field(form, `ailment-${a.id}`).checked } })) };
    } }
  }).catch(() => null);
  if (!choice) return false;
  const payer = people.find(a => a.id === choice.payer), rates = fountainRates(choice.rates);
  const orders = choice.orders.map(order => ({ actor: people.find(a => a.id === order.id), request: order.request }));
  if (!payer || !rates || !orders.length) { warn("SMT.Services.Nothing"); return false; }
  const quotes = orders.map(({ actor: a, request }) => ({ a, quote: fountainQuote(fountainTarget(a), request, rates, choice.offered) }));
  const refused = quotes.find(row => !row.quote.ok);
  if (refused) { warn(refused.quote.error); return false; }
  const total = quotes.reduce((sum, row) => sum + row.quote.cost, 0);
  const confirmed = await foundry.applications.api.DialogV2.confirm({
    window: { title: local("SMT.Services.Fountain") }, classes: ["smt-scroll-dialog"],
    content: quotes.map(({ a, quote }) => `<p>${esc(fountainLine(a.name, quote))}</p>`).join("")
      + `<p><strong>${esc(game.i18n.format("SMT.Services.Total", { payer: payer.name, cost: total, macca: payer.system.macca }))}</strong></p>`
  }).catch(() => false);
  if (!confirmed) return false;
  return purchaseFountain({ payer, orders, rates: choice.rates, offered: choice.offered, approved: choice.approved });
}

export async function openSkillRecording(actor) {
  if (!serviceGM()) return false;
  const people = await serviceParty(actor), record = recordedSkill(actor);
  const skills = actor.items.filter(item => item.type === "skill");
  const relearn = relearnCost(actor.system.level);
  const options = [
    ...skills.map(item => `<option value="record:${item.id}">${esc(game.i18n.format("SMT.Services.RecordOption",
      { skill: item.name, cost: CONFIG.SMT.shopServices.skillRecord }))}</option>`),
    ...(record ? [`<option value="relearn">${esc(game.i18n.format("SMT.Services.RelearnOption", { skill: record.name, cost: relearn }))}</option>`] : [])
  ];
  if (!options.length) { warn("SMT.Services.NoRecord"); return false; }
  const current = record ? game.i18n.format("SMT.Services.CurrentRecord", { skill: record.name }) : local("SMT.Services.NoRecord");
  const choice = await foundry.applications.api.DialogV2.prompt({
    render: guardFormValidity,
    window: { title: local("SMT.Services.SkillRecording") }, classes: ["smt-scroll-dialog"],
    content: `<p>${esc(local("SMT.Services.SkillRecordingRule"))}</p><p>${esc(current)}</p>${payerSelect(people)}`
      + `<label>${local("SMT.Services.Service")}<select name="service">${options.join("")}</select></label>${approval}`,
    ok: { label: local("SMT.Services.SkillRecording"), callback: (_event, button) => ({
      service: field(button.form, "service").value, payer: field(button.form, "payer").value,
      approved: field(button.form, "available").checked }) }
  }).catch(() => null);
  if (!choice) return false;
  const payer = people.find(a => a.id === choice.payer);
  if (choice.service === "relearn") return relearnSkill({ actor, payer, approved: choice.approved });
  return recordSkill({ actor, payer, itemId: choice.service.slice("record:".length), approved: choice.approved });
}

export async function openGemExchange(actor) {
  if (!serviceGM()) return false;
  const tables = gemExchangeTables();
  if (!tables) { warn("SMT.Services.NoExchange"); return false; }
  const holdings = gemHoldings(actor);
  const gemText = gems => gems.map(gem => `${gem.name} ×${gem.count}`).join(", ");
  const options = [];
  for (const kind of ["rag", "element", "mitama"]) (tables[kind] ?? []).forEach((row, index) => {
    const label = kind === "rag" ? row.item
      : game.i18n.format("SMT.Services.DemonOption", { name: row.name, level: row.level, skills: row.skills.join(", ") });
    const short = gemShortfall(holdings, row.gems).length > 0;
    options.push(`<option value="${kind}:${index}" ${short ? "disabled" : ""}>${esc(`${label} — ${gemText(row.gems)}`)}</option>`);
  });
  const choice = await foundry.applications.api.DialogV2.prompt({
    render: guardFormValidity,
    window: { title: local("SMT.Services.Rag") }, classes: ["smt-scroll-dialog"],
    content: `<p>${esc(local("SMT.Services.RagRule"))}</p><label>${local("SMT.Services.Exchange")}<select name="row">${options.join("")}</select></label>${approval}`,
    ok: { label: local("SMT.Services.Exchange"), callback: (_event, button) => ({
      row: field(button.form, "row").value, approved: field(button.form, "available").checked }) }
  }).catch(() => null);
  if (!choice?.row) return false;
  const [kind, index] = choice.row.split(":");
  return exchangeGems({ actor, kind, index: Number(index), approved: choice.approved });
}

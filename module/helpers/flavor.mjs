// Optional rule: cosmetic tables and danger levels.
//
// Rolls (1d10, faces 1-9 and 0): the Bond Table (p.24: "either by rolling on the table
// or by choosing"), the background tables (p.33: "select two Backgrounds ... either by
// choosing them directly from the table or rolling randomly. If you roll and the result
// isn't to your liking, you may reroll"; tables p.37-38, each limited to the classes its
// title names), the Extra Contact Table (p.33: "each PC should have two [contacts] ...
// from the Contact Table on Pg. 38") and the Extra Skills Table (p.34-35, "Pick
// Either"). Each roll posts a card; the result is written into the sheet's matching bio
// field only when the roller confirms, since the book lets them choose or reroll.
// Rows come from the PDF import; without them the card gives the page and the roller
// types the result.
//
// p.56 DANGER LEVEL: "danger levels are represented by a color. Use the following:
// Blue: Safe, Yellow: Low Danger, Red: Danger." Set per scene by the GM.
import { formatText, htmlText } from "./text.mjs";
import { guardFormValidity } from "./dialog-validity.mjs";
import { checkedSetFlag, checkedUnsetFlag, WriteRefused } from "./write-check.mjs";

const SCOPE = "smt-rpg";
const PC_TYPES = ["fiend", "demon", "human"];
const loc = key => game.i18n.localize(key);
const enabled = key => game.settings.get(SCOPE, key) === true;
export const flavorEnabled = () => enabled("optionalFlavorTables");
export const dangerEnabled = () => enabled("optionalDangerLevels");

export function tableRow(rows, total) {
  return (rows ?? []).find(row => row.roll === total) ?? null;
}

export function backgroundTables(type) {
  return Object.entries(CONFIG.SMT.flavorTables)
    .filter(([, table]) => table.field === "background" && table.classes?.includes(type)).map(([key]) => key);
}

export function appendBioLine(html, text) {
  return `${html ?? ""}<p>${htmlText(text)}</p>`;
}

const tableTitle = key => loc(`SMT.Optional.Flavor.Table.${key}`);
const options = rows => rows.map(([value, label]) => `<option value="${htmlText(value)}">${htmlText(label)}</option>`).join("");
const ask = (title, content, callback, extra = {}) => foundry.applications.api.DialogV2.prompt({
  window: { title }, content, ok: { label: loc("SMT.Optional.Flavor.Write"), callback }, rejectClose: false, ...extra
}).catch(() => null);
const confirm = (title, text) => foundry.applications.api.DialogV2.confirm({
  window: { title }, content: `<p>${text}</p>`, rejectClose: false
}).catch(() => false);

function imported(key) {
  const data = game.settings.get(SCOPE, "characterOptions") ?? {};
  return key === "extraSkill" ? data.extraSkillTable ?? [] : data.flavorTables?.[key] ?? [];
}

async function postCard(actor, key, total, row, roll) {
  const page = CONFIG.SMT.flavorTables[key].page;
  const lines = [`<h3>${htmlText(`${tableTitle(key)} (p.${page})`)}</h3>`,
    `<p>${formatText("SMT.Optional.Flavor.Rolled", { name: actor.name, total })}</p>`];
  if (!row) lines.push(`<p>${formatText("SMT.Optional.Flavor.NoRows", { page })}</p>`);
  else if (key === "extraSkill") lines.push(`<p>${formatText("SMT.Optional.Flavor.PickEither", { skills: row.skills.filter(Boolean).join(" / ") })}</p>`);
  else {
    lines.push(`<p><strong>${htmlText(row.name)}</strong>: ${htmlText(row.text)}</p>`);
    if (row.contact) lines.push(`<p>${formatText("SMT.Optional.Flavor.ContactGained", { contact: row.contact })}</p>`);
    if (row.extraContact) lines.push(`<p>${htmlText(loc("SMT.Optional.Flavor.UseExtraContact"))}</p>`);
  }
  await ChatMessage.create({ speaker: ChatMessage.getSpeaker({ actor }), content: `<div class="smt-flavor-card">${lines.join("")}</div>`, rolls: [roll] });
}

async function typedResult(key, extraFields = "") {
  const title = tableTitle(key);
  return ask(title, `<label>${htmlText(loc("SMT.Optional.Flavor.EnterResult"))} <input type="text" name="result" required aria-label="${htmlText(title)}"></label>${extraFields}`,
    (_event, button) => ({ result: button.form.elements.result.value.trim(), slot: button.form.elements.slot?.value }), { render: guardFormValidity });
}

const slotSelect = actor => `<label>${htmlText(loc("SMT.Background"))} <select name="slot" aria-label="${htmlText(loc("SMT.Background"))}">${options([
  ["background1", `${loc("SMT.Background")} 1`], ["background2", `${loc("SMT.Background")} 2`]])}</select></label>`
  .replace(`value="${actor.system.background1 ? "background2" : "background1"}"`, `value="${actor.system.background1 ? "background2" : "background1"}" selected`);

// p.23: a Bond is with another PC. The party when there is one, else the characters a
// player owns, else every character, so a GM preparing alone still gets a list.
export function bondPartners(actor) {
  const pcs = [...(game.actors?.values?.() ?? [])].filter(other => PC_TYPES.includes(other.type) && other.id !== actor.id);
  const members = new Set(game.settings.get("smt-rpg", "partyState")?.memberIds ?? []);
  const party = pcs.filter(other => members.has(other.id));
  if (party.length) return party;
  const owned = pcs.filter(other => other.hasPlayerOwner);
  return owned.length ? owned : pcs;
}

// kind: "bond" | "background" | "contact" | "extraSkill". Returns the row (or typed
// result) or null when nothing was rolled.
export async function rollFlavorTable(actor, kind, { learn } = {}) {
  if (!flavorEnabled() || !actor?.isOwner || !PC_TYPES.includes(actor.type)) return null;
  let key = kind, partner = "";
  if (kind === "bond") {
    const others = bondPartners(actor);
    const pick = await foundry.applications.api.DialogV2.prompt({
      window: { title: tableTitle("bond") },
      content: `<label>${htmlText(loc("SMT.Optional.Flavor.BondWith"))} <select name="partner" aria-label="${htmlText(loc("SMT.Optional.Flavor.BondWith"))}">${options([["", loc("SMT.Optional.Flavor.NoPartner")], ...others.map(o => [o.id, o.name])])}</select></label>`,
      ok: { label: loc("SMT.Optional.Flavor.Roll"), callback: (_event, button) => button.form.elements.partner.value }, rejectClose: false
    }).catch(() => null);
    if (pick === null) return null;
    partner = game.actors.get(pick)?.name ?? "";
  } else if (kind === "background") {
    const choices = backgroundTables(actor.type);
    if (!choices.length) return null;
    key = choices.length === 1 ? choices[0] : await foundry.applications.api.DialogV2.prompt({
      window: { title: loc("SMT.Optional.Flavor.Table.background") },
      content: `<select name="table" aria-label="${htmlText(loc("SMT.Optional.Flavor.Table.background"))}">${options(choices.map(c => [c, `${tableTitle(c)} (p.${CONFIG.SMT.flavorTables[c].page})`]))}</select>`,
      ok: { label: loc("SMT.Optional.Flavor.Roll"), callback: (_event, button) => button.form.elements.table.value }, rejectClose: false
    }).catch(() => null);
    if (!choices.includes(key)) return null;
  } else if (!["contact", "extraSkill"].includes(kind)) return null;

  const roll = await new Roll("1d10").evaluate();
  const row = tableRow(imported(key), roll.total);
  await postCard(actor, key, roll.total, row, roll);

  if (key === "extraSkill") {
    // p.34: an extra skill is owed at levels 1, 10, 20 and every ten after. The GM
    // judges whether this character is owed one, so only the GM's roll grants it; a
    // player's roll posts the result for the GM to grant.
    if (!game.user.isGM) {
      globalThis.ui?.notifications?.info(loc("SMT.Optional.Flavor.ExtraSkillGM"));
      return row;
    }
    let name;
    if (!row) name = (await typedResult(key))?.result;
    else {
      const skills = row.skills.filter(Boolean);
      const pick = await foundry.applications.api.DialogV2.prompt({
        window: { title: tableTitle("extraSkill") },
        content: `<select name="choice" aria-label="${htmlText(tableTitle("extraSkill"))}">${options([["", loc("SMT.Creation.Skip")], ...skills.map(s => [s, s])])}</select>`,
        ok: { label: loc("SMT.Optional.Flavor.Learn"), callback: (_event, button) => button.form.elements.choice.value }, rejectClose: false
      }).catch(() => null);
      name = skills.includes(pick) ? pick : "";
    }
    if (name) {
      const learnSkill = learn ?? (await import("./character-creation.mjs")).learnChosenSkill;
      await learnSkill(actor, name);
    }
    return row ?? (name ? { name } : null);
  }

  const field = CONFIG.SMT.flavorTables[key].field;
  const fieldLabel = loc(field === "bonds" ? "SMT.Bonds" : field === "contacts" ? "SMT.Contacts" : "SMT.Background");
  if (field === "background") {
    let slot, result = row?.name, withContact = false;
    if (!row) ({ result, slot } = await typedResult(key, slotSelect(actor)) ?? {});
    else {
      const contactBox = row.contact || row.extraContact
        ? `<label><input type="checkbox" name="contact" checked> ${htmlText(row.contact
          ? game.i18n.format("SMT.Optional.Flavor.AlsoContact", { contact: row.contact }) : loc("SMT.Optional.Flavor.RollExtraContact"))}</label>` : "";
      const answer = await ask(tableTitle(key), `<p>${formatText("SMT.Optional.Flavor.WriteAsk", { result: row.name, field: fieldLabel })}</p>${slotSelect(actor)}${contactBox}`,
        (_event, button) => ({ slot: button.form.elements.slot.value, contact: !!button.form.elements.contact?.checked }));
      slot = answer?.slot; withContact = !!answer?.contact;
    }
    if (!result || !["background1", "background2"].includes(slot)) return row;
    const update = { [`system.${slot}`]: appendBioLine(actor.system[slot], result) };
    if (withContact && row?.contact) update["system.contacts"] = appendBioLine(actor.system.contacts, row.contact);
    await actor.update(update); // not read back: bio text the roller confirmed; a refusal leaves the sheet field as it was
    if (withContact && row?.extraContact) await rollFlavorTable(actor, "contact", { learn });
    return row ?? { name: result };
  }

  let result = row?.name;
  if (!row) result = (await typedResult(key))?.result;
  else if (!await confirm(tableTitle(key), formatText("SMT.Optional.Flavor.WriteAsk", { result: partner ? `${partner}: ${row.name}` : row.name, field: fieldLabel }))) return row;
  if (!result) return row;
  // not read back: bio text the roller confirmed; a refusal leaves the sheet field as it was
  await actor.update({ [`system.${field}`]: appendBioLine(actor.system[field], partner ? `${partner}: ${result}` : result) });
  return row ?? { name: result };
}

// --- danger level (p.56) ----------------------------------------------------------------
const DANGER_CLASS = { safe: "smt-danger smt-danger-safe", low: "smt-danger smt-danger-low", danger: "smt-danger smt-danger-danger" };
export const dangerLevelOf = scene => {
  const level = scene?.getFlag?.(SCOPE, "dangerLevel");
  return level in CONFIG.SMT.dangerLevels ? level : "";
};

export async function setDangerLevel(scene, level) {
  if (!dangerEnabled() || !game.user.isGM || !scene) return null;
  // A refused write is not announced.
  const written = async write => {
    try { await write(); return true; }
    catch (error) {
      if (!(error instanceof WriteRefused)) throw error;
      ui.notifications.warn(loc("SMT.Write.Refused")); return false;
    }
  };
  if (!level) return await written(() => checkedUnsetFlag(scene, SCOPE, "dangerLevel")) ? "" : null;
  if (!(level in CONFIG.SMT.dangerLevels)) return null;
  if (!await written(() => checkedSetFlag(scene, SCOPE, "dangerLevel", level))) return null;
  await ChatMessage.create({
    speaker: ChatMessage.getSpeaker({ alias: loc("SMT.Optional.Flavor.Danger.Title") }),
    content: `<p>${formatText("SMT.Optional.Flavor.Danger.Set", { scene: scene.name })} <span class="${DANGER_CLASS[level]}">${htmlText(loc(CONFIG.SMT.dangerLevels[level]))}</span></p>`
  });
  return level;
}

export async function openDangerDialog(scene = globalThis.canvas?.scene) {
  if (!dangerEnabled() || !game.user.isGM) return null;
  if (!scene) { ui.notifications.warn(loc("SMT.Optional.Flavor.Danger.NoScene")); return null; }
  const current = dangerLevelOf(scene);
  const rows = [["", loc("SMT.Optional.Flavor.Danger.None")], ...Object.entries(CONFIG.SMT.dangerLevels).map(([key, label]) => [key, loc(label)])];
  const level = await foundry.applications.api.DialogV2.prompt({
    window: { title: loc("SMT.Optional.Flavor.Danger.Title") },
    content: `<label>${htmlText(scene.name)} <select name="level" aria-label="${htmlText(loc("SMT.Optional.Flavor.Danger.Title"))}">${rows.map(([value, label]) =>
      `<option value="${htmlText(value)}"${value === current ? " selected" : ""}>${htmlText(label)}</option>`).join("")}</select></label>`,
    ok: { label: loc("SMT.Optional.Flavor.Danger.Apply"), callback: (_event, button) => button.form.elements.level.value }, rejectClose: false
  }).catch(() => null);
  return level === null ? null : setDangerLevel(scene, level);
}

// Scene Navigation: a coloured badge on each scene with a danger level.
export function decorateSceneNavigation(element) {
  if (!dangerEnabled()) return;
  for (const entry of element?.querySelectorAll?.("li.scene[data-scene-id]") ?? []) {
    for (const old of entry.querySelectorAll(".smt-danger")) old.remove();
    const level = dangerLevelOf(game.scenes.get(entry.dataset.sceneId));
    if (!level) continue;
    const badge = document.createElement("span");
    badge.className = DANGER_CLASS[level];
    badge.textContent = loc(CONFIG.SMT.dangerLevels[level]);
    entry.append(badge);
  }
}

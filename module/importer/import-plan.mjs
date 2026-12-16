// The pages a rulebook import reads and the parse-and-verify gate it must pass before
// anything is written. One copy, shared by the live importer and the extraction suite,
// so the suite's "a live import would write" is the live import's own gate.

import { GENERAL_PAGES, BOSS_PAGES, PRINTED_OFFSET, parseDemons, verifyDemons } from "./demon-parse.mjs";
import { MAGATAMA_PAGE, MAGATAMA_PROSE, MAGATAMA_PRICE_PAGE, parseMagatama, verifyMagatama } from "./magatama-parse.mjs";
import { SKILL_PAGES, TALK_PAGES, parseSkillList, verifySkillList } from "./skill-parse.mjs";
import { ITEM_PAGES, GEAR_PAGE, parseGearItems, verifyGearItems } from "./gear-parse.mjs";
import { CHARACTER_PAGES, parseCharacterOptions } from "./character-parse.mjs";
import { STARTER_DEMON_PAGE, parseStarterDemons } from "./starter-parse.mjs";
import { LEVEL_EVENT_PAGES, parseLevelEvents } from "./level-event-parse.mjs";
import { EXCHANGE_PAGES, parseGemExchange } from "./exchange-parse.mjs";
import { BOSS_LIST_PAGES, parseBossList } from "./boss-list-parse.mjs";
import { FLAVOR_PAGES, parseFlavorTables } from "./flavor-parse.mjs";

// PDF page indices (printed page + offset) every parser below reads.
export function importPageIndices() {
  const indices = [];
  for (let p = GENERAL_PAGES[0]; p <= GENERAL_PAGES[1]; p++) indices.push(p + PRINTED_OFFSET);
  for (let p = BOSS_PAGES[0]; p <= BOSS_PAGES[1]; p++) indices.push(p + PRINTED_OFFSET);
  for (let p = MAGATAMA_PROSE[0]; p <= MAGATAMA_PAGE; p++) indices.push(p + PRINTED_OFFSET);
  indices.push(MAGATAMA_PRICE_PAGE + PRINTED_OFFSET);
  for (let p = SKILL_PAGES[0]; p <= SKILL_PAGES[1]; p++) indices.push(p + PRINTED_OFFSET);
  for (let p = TALK_PAGES[0]; p <= TALK_PAGES[1]; p++) indices.push(p + PRINTED_OFFSET);
  for (let p = ITEM_PAGES[0]; p <= GEAR_PAGE; p++) indices.push(p + PRINTED_OFFSET);
  for (const p of CHARACTER_PAGES) indices.push(p + PRINTED_OFFSET);
  indices.push(STARTER_DEMON_PAGE + PRINTED_OFFSET);
  for (const p of LEVEL_EVENT_PAGES) indices.push(p + PRINTED_OFFSET);
  for (const p of EXCHANGE_PAGES) indices.push(p + PRINTED_OFFSET);
  for (const p of BOSS_LIST_PAGES) indices.push(p + PRINTED_OFFSET);
  for (const p of FLAVOR_PAGES) indices.push(p + PRINTED_OFFSET);
  return indices;
}

// Parse every corpus from the extracted pages and verify all of them. A non-empty
// `errs` means the import must write nothing.
export function parseAndVerify(pages) {
  const demons = parseDemons(pages);
  const { entries: magatama, errs: tableErrs, ignored } = parseMagatama(pages);
  const { skills, junk } = parseSkillList(pages);
  const { consumables, gear, errs: gearTableErrs } = parseGearItems(pages);
  const { options: characterOptions, errs: characterErrs } = parseCharacterOptions(pages);
  const { demons: starterDemons, errs: starterErrs } = parseStarterDemons(pages);
  characterOptions.starterDemons = starterDemons;
  const { options: levelEvents, errs: eventErrs } = parseLevelEvents(pages);
  characterOptions.levelEvents = levelEvents;
  const { exchange: gemExchange, errs: exchangeErrs } = parseGemExchange(pages);
  characterOptions.gemExchange = gemExchange;
  const { rows: bossList, errs: bossListErrs } = parseBossList(pages);
  characterOptions.bossList = bossList;
  // Cosmetic tables (optional rule): an unreadable one warns and never blocks the import.
  const { tables: flavorTables, warns: flavorWarns } = parseFlavorTables(pages);
  characterOptions.flavorTables = flavorTables;

  const dv = verifyDemons(demons);
  const mv = verifyMagatama(magatama);
  const sv = verifySkillList(skills, demons, magatama, junk);
  const gv = verifyGearItems(consumables, gear, gearTableErrs);
  const errs = [...dv.errs, ...tableErrs, ...mv.errs, ...sv.errs, ...gv.errs, ...characterErrs, ...starterErrs, ...eventErrs, ...exchangeErrs, ...bossListErrs];
  const warns = [...dv.warns, ...mv.warns, ...sv.warns, ...gv.warns, ...flavorWarns];
  return { demons, magatama, ignored, skills, junk, consumables, gear, characterOptions, errs, warns };
}

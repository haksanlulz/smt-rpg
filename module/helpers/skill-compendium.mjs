// Skill compendium: the ch4 skill lists (p.97-110, p.112-113), so a skill can be built by NAME
// rather than only as a copy of some demon's row.
//
// Same arrangement as the demon and Magatama compendiums: the data file is not shipped
// and comes from the user's own rulebook PDF via `tools/import-rulebook.py`. Absent, it
// degrades to "unavailable".
//
// TWO SOURCES, deliberately. The ch4 list is the authoritative printing of what a skill
// costs and how hard it hits, but it prints no type, target or TN column. The Ch.5 stat
// blocks print all three, for every skill some demon happens to know. So a skill is
// built from ch4 where ch4 has it and filled in from the corpus where it does not --
// and a name the ch4 list omits entirely (Makajamaon) still resolves, because six demons
// print it.

import { mapSkillType, mapElement, parseAilment } from "./compendium.mjs";
import { allDemonStats } from "./compendium.mjs";
import { parseUseLimit } from "./uses.mjs";
import { parsePressGrant } from "./actions.mjs";
import { parseBarrier } from "./barriers.mjs";

const DATA_PATH = "systems/smt-rpg/data-local/skill-stats.json";

let _cache;
let _loading;
let _corpus;         // name key -> a stat-block skill row, built on first use

// Match key for a skill name. Folds case and spacing, which is the whole of the
// Warcry / "War Cry" difference between the p.42 table and the ch4 list. `agirao` is a
// recorded spelling variant: the book prints Agirao on p.42 and Agilao on p.97.
const NAME_VARIANTS = { agirao: "agilao", arbitrate: "arbitration", darkblade: "darksword",
  hassahappo: "hassohappa", makajam: "makajama", medirama: "mediarama", muteeye: "mutegaze" };
export function skillKey(name) {
  const k = String(name ?? "").replace(/[\s\-']/g, "").toLowerCase();
  const reversedNull = /^(phys|fire|ice|elec|force|light|dark|ruin|nerve|mind)null$/.exec(k);
  return NAME_VARIANTS[k] ?? (reversedNull ? `null${reversedNull[1]}` : k);
}

export async function loadSkillStats() {
  if (_cache !== undefined) return _cache;
  if (_loading) return _loading;

  _loading = (async () => {
    try {
      const res = await fetch(DATA_PATH);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const payload = await res.json();
      const list = Array.isArray(payload?.skills) ? payload.skills : null;
      if (!list?.length) throw new Error("no skills in payload");
      _cache = new Map(list.map(s => [skillKey(s.name), s]));
      console.log(`smt-rpg | skill compendium: ${list.length} skills loaded`);
    } catch (err) {
      _cache = null;
      console.log(`smt-rpg | skill compendium unavailable (${err.message}). `
        + "Run tools/import-rulebook.py against your own rulebook PDF to enable skill creation.");
    }
    return _cache;
  })();

  return _loading;
}

export function skillStatsAvailable() {
  return _cache instanceof Map && _cache.size > 0;
}

// The richest stat-block row printing this skill. Indexed lazily because the demon
// compendium may load after this one.
function corpusRowFor(name) {
  if (!_corpus) {
    _corpus = new Map();
    for (const d of allDemonStats()) {
      for (const row of d.skills ?? []) {
        const key = skillKey(row.name);
        // Prefer a row that fills the columns ch4 lacks.
        const prior = _corpus.get(key);
        if (!prior || (!prior.type && row.type)) _corpus.set(key, row);
      }
    }
  }
  return _corpus.get(skillKey(name)) ?? null;
}

export function resetSkillCorpusIndex() {
  _corpus = null;
}

export function skillStatsFor(name) {
  const key = skillKey(name);
  const listed = _cache instanceof Map ? _cache.get(key) ?? null : null;
  const corpus = corpusRowFor(name);
  return listed || corpus ? { name, listed, corpus } : null;
}

// "Deal Fire damage to all targets." -> "all". The book states the target count only in
// the effect sentence; the stat blocks have a real column, so that wins when present.
export function targetsFrom(effect, corpusTarget, { friendly = false } = {}) {
  const text = String(effect ?? "");
  if (/all allies and all enemies|everyone/i.test(text)) return "Everyone";
  if (/all (?:allies|friendly)/i.test(text)) return "All Allies";
  if (/all (?:foes|enemies)/i.test(text)) return "All Foes";
  const fromColumn = String(corpusTarget ?? "").trim();
  if (/^all$/i.test(fromColumn) || /\ball targets\b/i.test(text)) return friendly ? "All Allies" : "All Foes";
  if (fromColumn) return fromColumn;
  if (/\b(?:the user|the caster|user|caster)\b/i.test(text)
      && !/\b(?:target|enemy|enemies|ally|allies)\b/i.test(text)) return "Self";
  return "1";
}

// p.96 states the rule this reads off: "Spell Skills ... They cost MP, and use Magic for
// checks", against physical skills which cost HP and check Strength. So where the stat
// blocks print no type, the COST RESOURCE decides it -- that is the book's own division,
// not an inference of ours. Element still overrides for the two non-attacking columns.
export function skillTypeFrom({ listed, corpus }) {
  if (listed?.kind === "talk") {
    return listed.use === "support" ? CONFIG.SMT.talk.supportType : CONFIG.SMT.talk.approachType;
  }
  if (listed?.kind === "passive") return "passive";
  const element = String(listed?.element ?? corpus?.element ?? "").toLowerCase();
  if (element === "healing") return "recovery";
  if (element === "support") return (listed?.effect ?? corpus?.effect)?.match(/\breduce\b/i) ? "debuff" : "support";
  if (corpus?.type) return mapSkillType(corpus.type);
  if (!listed) return "support";
  return listed.cost?.resource === "hp" ? "physical-attack" : "spell";
}

// The ch4 list states an ailment inside a SENTENCE -- "20% chance to inflict Freeze" --
// where the stat-block effect column states it as a bare "Panic 30%". `parseAilment`
// reads the terse column form and cannot see the sentence at all, so a skill built from
// ch4 alone silently lost its ailment. Both forms are tried, terse first.
export function parseAilmentSentence(effect) {
  const m = String(effect ?? "").match(/(\d+)\s*%\s*chance\s+to\s+(?:inflict\s+)?([A-Za-z][A-Za-z ]*)/i);
  if (!m) return null;
  const label = m[2].trim().toLowerCase().replace(/\s+(on|to)\b.*$/, "").trim();
  const keys = Object.keys(CONFIG.SMT.ailments);
  const type = /instant\s*kill/.test(label) ? keys.find(k => k === "death") : keys.find(k => k === label);
  if (!type) return null;
  return { type, rate: Math.min(Math.max(Number(m[1]), 0), 100) };
}

// Attack riders stated inside effect sentences, in BOTH printings' grammars.
// ch4 writes prose ("targets hit are reduced to half their current HP", "Fate points
// cannot reduce this amount", "Drain HP from 1 target"); the stat blocks write terse
// cells ("HP Halved", "HP 1/5", "HP 1", "If target is Stoned, Instant Kill 30%").
// Both resolve to the same schema fields, and only non-defaults are returned.
export function attackRiders(effect) {
  const s = String(effect ?? "");
  const out = {};

  if (/reduced to half their current HP/i.test(s) || /^HP Halved$/i.test(s.trim())) {
    out.fractionalHP = "half";
  } else {
    const pct = /reduced to (\d+)% of their current HP/i.exec(s);
    if (pct) { out.fractionalHP = "toPercent"; out.fractionalPercent = Number(pct[1]); }
    else if (/^HP 1\/5$/i.test(s.trim())) { out.fractionalHP = "toPercent"; out.fractionalPercent = 20; }
    else if (/reduced? (?:the target |targets |affected targets )?to 1 HP/i.test(s)
      || /^HP 1$/i.test(s.trim())) {
      out.fractionalHP = "toOne";
    }
  }

  if (/[Ff]ate points cannot reduce/i.test(s)) out.fpImmune = true;

  if (/Drains? HP/i.test(s)) out.drainsHP = true;
  if (/Drains? MP/i.test(s) || /equal amount of MP/i.test(s)) out.drainsMP = true;
  if (/drains? HP & MP/i.test(s)) { out.drainsHP = true; out.drainsMP = true; }

  const stoned = /(\d+)% chance to Instant Kill (?:a )?Stoned targets?/i.exec(s)
    ?? (/If target is Stoned, Instant Kill (\d+)%/i.exec(s));
  if (stoned) out.killCondition = { ailment: "stone", rate: Number(stoned[1]) };
  else if (/Instant Kill all Sleeping targets/i.test(s) || /If target is Sleeping, Instant Kill/i.test(s)) {
    out.killCondition = { ailment: "sleep", rate: 100 };
  }

  // Use limits (p.96) are stated in the effect text and nowhere else.
  const limit = parseUseLimit(s);
  if (limit) out.useLimit = limit;

  // Press skills (p.96). The GRANT is printed — "Gain two actions this round" — but the
  // LIMIT is not, on either row. It comes from the prose on the same page ("using Dragon
  // Eye in succession to gain unlimited actions just wouldn't be fair") and from the GM
  // chapter, which states it as a rule: "skills that grant additional actions, like
  // Dragon Eye, should be limited to being used once per turn". Stamped here because
  // nothing downstream reads chapter prose, and an unlimited press skill is an infinite
  // turn. A limit the row DOES state still wins — this only fills a gap.
  const grant = parsePressGrant(s);
  if (grant) {
    out.grantsActions = grant;
    if (!out.useLimit) out.useLimit = { period: "round", count: 1 };
  }

  // Four one-off printed rules (p.102, p.103, p.106, p.108). Matched on the printed
  // SENTENCE rather than the skill name, so a homebrew skill copying the wording gets
  // the mechanic and a rename does not lose it. Each is stated for exactly one skill in
  // the book, which is why none of them generalises into a shared rider above.
  if (/treat critical rate as 20%/i.test(s)) out.widensCrit = true;
  if (/resistance and dodge rate as being halved/i.test(s)) {
    out.halvesTargetResist = true;
    out.halvesTargetDodge = true;
  }
  if (/learn all info in their statblock/i.test(s)) out.analyzes = true;
  if (/Roll 1d10:/i.test(s) && /chance to inflict ailment/i.test(s)) out.randomAilment = true;

  // Barrier skills (p.101). The kind is all the row carries; what it grants and how it
  // expires are printed rules, and live in CONFIG rather than being re-parsed per skill.
  const barrier = parseBarrier(s);
  if (barrier) out.barrier = barrier;

  return out;
}

// Build the Item payload for a skill. Pure apart from CONFIG reads.
export function buildSkillSystem(entry) {
  const { listed, corpus } = entry ?? {};
  const effect = listed?.effect || corpus?.effect || "";
  // Talk has its own columns; combat fields in a stat-block printing must not
  // overwrite the approach/support classification or the negotiation modifier.
  if (listed?.kind === "talk") {
    // p.112-113 name the one demon that may learn some talk skills in the Effect cell.
    const only = /May only be learned by ([^.]+)\./i.exec(effect)?.[1]?.trim();
    return {
      ...(only ? { userRestriction: only } : {}),
      skillType: skillTypeFrom({ listed, corpus }),
      element: "none",
      cost: { value: 0, resource: "none" },
      power: 0,
      targets: "1",
      effectDescription: effect,
      inheritanceType: String(corpus?.traits ?? "").trim(),
      talk: {
        modifier: listed.modifier,
        impress: (listed.impress ?? []).map(row => ({ ...row })),
        offend: (listed.offend ?? []).map(row => ({ ...row }))
      }
    };
  }
  const system = {
    skillType: skillTypeFrom({ listed, corpus }),
    element: listed ? mapElement(listed.element) : mapElement(corpus?.element),
    cost: listed?.kind === "active"
      ? { value: listed.cost.value, resource: listed.cost.resource }
      : listed?.kind === "passive"
        ? { value: 0, resource: "none" }
        : costFromCorpus(corpus),
    power: listed?.kind === "active" ? listed.potency : (corpus?.potency ?? 0),
    targets: targetsFrom(effect, corpus?.target, { friendly: skillTypeFrom({ listed, corpus }) === "recovery" }),
    effectDescription: effect,
    inheritanceType: String(corpus?.traits ?? "").trim()
  };
  // Statblock TN belongs to that particular demon, never to a transferable skill.
  system.checkStat = system.skillType === "physical-attack" ? "strength"
    : system.skillType === "ranged-attack" ? "agility" : "magic";
  if (/auto[\s-]*(?:success|succeeds)/i.test(`${effect} ${corpus?.effect ?? ""}`)
      || /\bAuto\b/i.test(listed?.note ?? "")) system.autoSuccess = true;
  const ailment = parseAilment(corpus?.effect) ?? parseAilmentSentence(effect);
  if (ailment) system.ailment = ailment;

  // Riders from either printing's sentence; the ch4 prose wins where both state one.
  const riders = { ...attackRiders(corpus?.effect), ...attackRiders(listed?.effect) };
  // A conditional kill is not an ailment roll: "30% chance to Instant Kill a Stoned
  // target" must never degrade into an unconditional 30% death.
  if (riders.killCondition) delete system.ailment;
  Object.assign(system, riders);
  Object.assign(system, mechanicalFields(entry, system));
  return system;
}

// Convert the printed semantic fields into the existing runtime contracts. This is
// shared by standalone compendium skills, advancement and embedded demon skills.
function mechanicalFields(entry, system) {
  const { listed, corpus } = entry;
  const text = system.effectDescription;
  const name = skillKey(entry.name ?? listed?.name ?? corpus?.name);
  const out = {};
  const buff = Object.keys(CONFIG.SMT.buffEffectChoices).find(k => k !== "none" && skillKey(k) === name);
  if (buff) { out.buffEffect = buff; out.autoSuccess = true; }
  const passive = Object.entries(CONFIG.SMT.passiveEffects).find(([, def]) =>
    def.legacyNames?.some(n => skillKey(n) === name));
  if (system.skillType === "passive" && passive) out.passiveEffect = passive[0];
  if (system.skillType === "recovery") {
    out.autoSuccess = true;
    if (/recover(?:s)? all HP/i.test(text)) out.healFull = true;
    if (/recover(?:s)? all HP and MP/i.test(text)) out.healMPFull = true;
    if (/\brevive\b/i.test(text)) { out.revive = true; out.reviveFull = !!out.healFull; }
    if (/remove all ailments/i.test(text)) out.curesAilment = CONFIG.SMT.skillCureAll;
    else if (/\bremove\b/i.test(text)) {
      const cures = Object.keys(CONFIG.SMT.ailments).filter(k => k !== "none"
        && new RegExp(`\\b${k}\\b`, "i").test(text));
      if (cures.length) out.curesAilment = cures.join(" ");
    }
  }
  if (/\bfirearm\b|\bshoot twice\b/i.test(text)) {
    out.skillType = "ranged-attack"; out.checkStat = "agility";
    if (/shoot twice/i.test(text)) out.shots = 2;
  }
  if (listed?.spendsAll || /all\s*HP/i.test(corpus?.cost ?? "")) out.spendsAll = true;
  if (/caster dying|loses all HP and dies/i.test(text)) out.selfKO = true;
  // p.97: a skill deals damage only when its text says so ("Deals damage", "Drains
  // HP/MP"). An attack row with a printed potency but no such wording (Mirage)
  // makes its attack for the ailment alone.
  const attackType = ["physical-attack", "magical-attack", "spell"].includes(out.skillType ?? system.skillType);
  if (listed?.noDamage || (listed?.kind === "active" && attackType && listed.potency > 0
    && !/damag|drain/i.test(text))) out.noDamage = true;
  if (/may not be used for multi-actions/i.test(text)) out.noMultiAction = true;
  if (/target becomes Weak to Phys/i.test(text)) out.weakensPhys = true;
  if (system.randomAilment) {
    const rate = /(\d+)% chance to inflict ailment/i.exec(text);
    if (rate) out.ailment = { type: "none", rate: Number(rate[1]) };
  }
  const note = listed?.note ?? "";
  if (/\bOnly\b/i.test(note)) out.userRestriction = note;
  if (/\bBoss\b/i.test(note)) {
    out.bossOnly = true;
    const level = /LV\s*(\d+)/i.exec(note);
    if (level) out.bossMinLevel = Number(level[1]);
  }
  // p96's explicitly named once-per-round example, independent of its 0 MP cost.
  if (name === "icydeath") {
    out.useLimit = { period: "round", count: 1 };
    out.bossOnly = true;
  }
  return out;
}

function costFromCorpus(corpus) {
  const m = String(corpus?.cost ?? "").match(/^(\d+)\s*(HP|MP)$/i);
  if (m) return { value: Number(m[1]), resource: m[2].toLowerCase() };
  return { value: 0, resource: "none" };
}

// The richest stat-block row per skill key, from an explicit demon list. The importer
// uses this with freshly-parsed demons; the module-level cache above serves the
// data-local path. Same preference: a row that fills the columns ch4 lacks wins.
export function corpusIndexFrom(demons) {
  const idx = new Map();
  for (const d of demons ?? []) {
    for (const row of d.skills ?? []) {
      const k = skillKey(row.name);
      const prior = idx.get(k);
      if (!prior || (!prior.type && row.type)) idx.set(k, row);
    }
  }
  return idx;
}

// Entries for a FULL skill pack: every skill either printing defines — the ch4 list
// where it has one, filled from the stat blocks where it does not, plus the
// corpus-only names the list omits (Makajamaon, the boss uniques, the talk skills
// that demons print). Sorted by name so the pack order is stable across imports.
export function skillPackEntries(listedSkills, demons) {
  const corpus = corpusIndexFrom(demons);
  const listedBy = new Map();
  for (const s of listedSkills ?? []) {
    const k = skillKey(s.name);
    if (!listedBy.has(k)) listedBy.set(k, s);
  }
  const entries = [];
  for (const s of listedBy.values()) {
    entries.push({ name: s.name, listed: s, corpus: corpus.get(skillKey(s.name)) ?? null });
  }
  for (const [k, row] of corpus) {
    if (!listedBy.has(k)) entries.push({ name: row.name, listed: null, corpus: row });
  }
  return entries.sort((a, b) => a.name.localeCompare(b.name));
}

// Item payloads for a list of skill names. Names with no definition in either printing
// are returned separately rather than created as blanks. A blank Item is worse
// than a stated gap.
export function buildSkillItems(names) {
  const items = [];
  const unknown = [];
  for (const name of names) {
    const entry = skillStatsFor(name);
    if (!entry) { unknown.push(name); continue; }
    items.push({ name, type: "skill", system: buildSkillSystem(entry) });
  }
  return { items, unknown };
}

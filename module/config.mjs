export const SMT = {};

SMT.elements = {
  phys: "SMT.Element.Phys",
  fire: "SMT.Element.Fire",
  ice: "SMT.Element.Ice",
  elec: "SMT.Element.Elec",
  force: "SMT.Element.Force",
  mind: "SMT.Element.Mind",
  nerve: "SMT.Element.Nerve",
  ruin: "SMT.Element.Ruin",
  dark: "SMT.Element.Dark",
  light: "SMT.Element.Light",
  almighty: "SMT.Element.Almighty",
  recovery: "SMT.Element.Recovery",
  support: "SMT.Element.Support",
  none: "SMT.Element.None"
};

// The p.65 attack categories — not elements. Labels for the magatama and actor sheets.
SMT.affinityCategories = {
  magic: "SMT.AffinityCategory.Magic",
  ailment: "SMT.AffinityCategory.Ailment"
};

SMT.affinityRatings = {
  normal: "SMT.Affinity.Normal",
  strong: "SMT.Affinity.Strong",
  null: "SMT.Affinity.Null",
  drain: "SMT.Affinity.Drain",
  repel: "SMT.Affinity.Repel",
  weak: "SMT.Affinity.Weak"
};

SMT.ailmentAffinityRatings = {
  normal: "SMT.Affinity.Normal",
  strong: "SMT.Affinity.Strong",
  null: "SMT.Affinity.Null",
  weak: "SMT.Affinity.Weak"
};

SMT.ailments = {
  death: "SMT.Ailment.Death",
  stone: "SMT.Ailment.Stone",
  fly: "SMT.Ailment.Fly",
  stun: "SMT.Ailment.Stun",
  charm: "SMT.Ailment.Charm",
  poison: "SMT.Ailment.Poison",
  mute: "SMT.Ailment.Mute",
  restrain: "SMT.Ailment.Restrain",
  freeze: "SMT.Ailment.Freeze",
  sleep: "SMT.Ailment.Sleep",
  panic: "SMT.Ailment.Panic",
  shock: "SMT.Ailment.Shock",
  curse: "SMT.Ailment.Curse"
};

// Lower number = higher priority (p.68). Only the top common ailment holds the shared slot.
SMT.ailmentPriority = {
  stone: 1, fly: 2, stun: 3, charm: 4,
  poison: 5, mute: 6, restrain: 7, freeze: 8,
  sleep: 9, panic: 10, shock: 11
};

// p.67 — separate flags outside the common slot; stack alongside the common ailment.
SMT.specialAilments = ["death", "curse"];

// Common ailments whose entries read "ends once combat ends" (p.66-67). Stun, Poison
// and Mute do not, and carry over until cured or saved.
SMT.combatEndAilments = ["stone", "fly", "charm", "restrain", "freeze", "sleep", "panic", "shock"];

// Elements that use ailment affinities instead of damage affinities
SMT.ailmentElements = new Set(["mind", "nerve", "ruin", "dark"]);

SMT.stats = {
  strength: "SMT.Stat.Strength",
  magic: "SMT.Stat.Magic",
  vitality: "SMT.Stat.Vitality",
  agility: "SMT.Stat.Agility",
  luck: "SMT.Stat.Luck"
};

SMT.statsAbbr = {
  strength: "SMT.Stat.St",
  magic: "SMT.Stat.Ma",
  vitality: "SMT.Stat.Vi",
  agility: "SMT.Stat.Ag",
  luck: "SMT.Stat.Lu"
};

SMT.actorClasses = {
  fiend: "SMT.Class.Fiend",
  demon: "SMT.Class.Demon",
  human: "SMT.Class.Human"
};

SMT.humanSubclasses = {
  potential: "SMT.Subclass.Potential",
  reporter: "SMT.Subclass.Reporter",
  brawler: "SMT.Subclass.Brawler",
  swordsman: "SMT.Subclass.Swordsman",
  maiden: "SMT.Subclass.Maiden",
  sorcerer: "SMT.Subclass.Sorcerer",
  manikin: "SMT.Subclass.Manikin",
  soldier: "SMT.Subclass.Soldier"
};

SMT.creation = { fiendBaseStat: 2, maxStat: 40, repeatableSkills: ["Luck Smiles", "Once a Snake"] };

SMT.demonClans = {
  deity: "SMT.Clan.Deity",
  megami: "SMT.Clan.Megami",
  fury: "SMT.Clan.Fury",
  lady: "SMT.Clan.Lady",
  kishin: "SMT.Clan.Kishin",
  holy: "SMT.Clan.Holy",
  yoma: "SMT.Clan.Yoma",
  fairy: "SMT.Clan.Fairy",
  night: "SMT.Clan.Night",
  divine: "SMT.Clan.Divine",
  fallen: "SMT.Clan.Fallen",
  snake: "SMT.Clan.Snake",
  beast: "SMT.Clan.Beast",
  jirae: "SMT.Clan.Jirae",
  brute: "SMT.Clan.Brute",
  femme: "SMT.Clan.Femme",
  vile: "SMT.Clan.Vile",
  tyrant: "SMT.Clan.Tyrant",
  wilder: "SMT.Clan.Wilder",
  haunt: "SMT.Clan.Haunt",
  foul: "SMT.Clan.Foul",
  seraph: "SMT.Clan.Seraph",
  wargod: "SMT.Clan.Wargod",
  genma: "SMT.Clan.Genma",
  dragon: "SMT.Clan.Dragon",
  avatar: "SMT.Clan.Avatar",
  avian: "SMT.Clan.Avian",
  raptor: "SMT.Clan.Raptor",
  entity: "SMT.Clan.Entity",
  mitama: "SMT.Clan.Mitama",
  element: "SMT.Clan.Element",
  corpus: "SMT.Clan.Corpus",
  zoa: "SMT.Clan.Zoa",
  hallel: "SMT.Clan.Hallel",
  light: "SMT.Clan.Light"
};

SMT.skillTypes = {
  "physical-attack": "SMT.SkillType.PhysicalAttack",
  "ranged-attack": "SMT.SkillType.RangedAttack",
  "magical-attack": "SMT.SkillType.MagicalAttack",
  spell: "SMT.SkillType.Spell",
  recovery: "SMT.SkillType.Recovery",
  support: "SMT.SkillType.Support",
  debuff: "SMT.SkillType.Debuff",
  passive: "SMT.SkillType.Passive",
  "talk-approach": "SMT.SkillType.TalkApproach",
  "talk-support": "SMT.SkillType.TalkSupport"
};

SMT.gearTypes = {
  "weapon-melee": "SMT.GearType.WeaponMelee",
  "weapon-ranged": "SMT.GearType.WeaponRanged",
  armor: "SMT.GearType.Armor",
  accessory: "SMT.GearType.Accessory"
};

SMT.consumableTypes = {
  medicine: "SMT.ConsumableType.Medicine",
  gem: "SMT.ConsumableType.Gem",
  rock: "SMT.ConsumableType.Rock",
  grenade: "SMT.ConsumableType.Grenade",
  bead: "SMT.ConsumableType.Bead",
  key: "SMT.ConsumableType.Key",
  ammo: "SMT.ConsumableType.Ammo"
};

SMT.itemSpecialEffects = {
  none: "SMT.None", muscle: "SMT.ItemEffect.Muscle", escape: "SMT.ItemEffect.Escape",
  analyze: "SMT.ItemEffect.Analyze", estoma: "SMT.ItemEffect.Estoma", riberama: "SMT.ItemEffect.Riberama",
  liftoma: "SMT.ItemEffect.Liftoma", lightoma: "SMT.ItemEffect.Lightoma"
};
SMT.muscleDrink = {
  1: { healHP: 50 }, 2: { healFullHP: true }, 3: { healMP: 50 },
  4: { healFullMP: true }, 5: { healHP: 25, healMP: 25 },
  6: { healFullHP: true, healFullMP: true }, 7: { ailment: "sleep" },
  8: { ailment: "stun" }, 9: { curse: true }, 10: {}
};

// HP/MP = (vitality|magic + level) x multiplier (p.36), keyed by actor type.
SMT.hpMultipliers = {
  fiend: 6,
  demon: 6,
  human: 4,
  npc: 6
};

SMT.mpMultipliers = {
  fiend: 3,
  demon: 3,
  human: 2,
  npc: 3
};

// Passive-skill effect registry (p.109-110). A skill points here via system.passiveEffect;
// resolver falls back to a case-insensitive legacyNames match for older skills.
// Entry: label (i18n) | legacyNames (name fallback) | kind "amplify"|"might"
//   amplify: resource "hp"|"mp" + value added to that multiplier (max per resource, no stack).
//   might: widens phys crit threshold to TN/mightCritDivisor (p.110).
SMT.passiveEffects = {
  none: { label: "SMT.PassiveEffect.None", legacyNames: [], kind: "none" },
  lifeBonus: { label: "SMT.PassiveEffect.LifeBonus", legacyNames: ["Life Bonus"], kind: "amplify", resource: "hp", value: 1 },
  lifeGain: { label: "SMT.PassiveEffect.LifeGain", legacyNames: ["Life Gain"], kind: "amplify", resource: "hp", value: 2 },
  lifeSurge: { label: "SMT.PassiveEffect.LifeSurge", legacyNames: ["Life Surge"], kind: "amplify", resource: "hp", value: 3 },
  manaBonus: { label: "SMT.PassiveEffect.ManaBonus", legacyNames: ["Mana Bonus"], kind: "amplify", resource: "mp", value: 1 },
  manaGain: { label: "SMT.PassiveEffect.ManaGain", legacyNames: ["Mana Gain"], kind: "amplify", resource: "mp", value: 2 },
  manaSurge: { label: "SMT.PassiveEffect.ManaSurge", legacyNames: ["Mana Surge"], kind: "amplify", resource: "mp", value: 3 },
  might: { label: "SMT.PassiveEffect.Might", legacyNames: ["Might"], kind: "might" },
  // shootTn: flat + to the ranged-weapon (Shoot) TN. dodgeTn: flat + to the dodge TN.
  // powerDie: extra die on the power roll, for the `scope` of attack named.
  // elementBoost: multiplies base power + potency for one element, before the power roll.
  // combatEndRecovery: percentage of max HP/MP restored when combat ends.
  // endure: a lethal hit leaves 1 HP instead, once per combat.
  sureShot: { label: "SMT.PassiveEffect.SureShot", legacyNames: ["Sure Shot"], kind: "shootTn", value: 10 },
  expertDodge: { label: "SMT.PassiveEffect.ExpertDodge", legacyNames: ["Expert Dodge"], kind: "dodgeTn", value: 5 },
  powerfulStrikes: { label: "SMT.PassiveEffect.PowerfulStrikes", legacyNames: ["Powerful Strikes"], kind: "powerDie", scope: "physical", value: "1d10" },
  powerfulSpells: { label: "SMT.PassiveEffect.PowerfulSpells", legacyNames: ["Powerful Spells"], kind: "powerDie", scope: "magical", value: "1d10" },
  fireBoost: { label: "SMT.PassiveEffect.FireBoost", legacyNames: ["Fire Boost"], kind: "elementBoost", element: "fire", value: 1.5 },
  iceBoost: { label: "SMT.PassiveEffect.IceBoost", legacyNames: ["Ice Boost"], kind: "elementBoost", element: "ice", value: 1.5 },
  elecBoost: { label: "SMT.PassiveEffect.ElecBoost", legacyNames: ["Elec Boost"], kind: "elementBoost", element: "elec", value: 1.5 },
  forceBoost: { label: "SMT.PassiveEffect.ForceBoost", legacyNames: ["Force Boost"], kind: "elementBoost", element: "force", value: 1.5 },
  lifeAid: { label: "SMT.PassiveEffect.LifeAid", legacyNames: ["Life Aid"], kind: "combatEndRecovery", hpPct: 20 },
  manaAid: { label: "SMT.PassiveEffect.ManaAid", legacyNames: ["Mana Aid"], kind: "combatEndRecovery", mpPct: 20 },
  victoryCry: { label: "SMT.PassiveEffect.VictoryCry", legacyNames: ["Victory Cry"], kind: "combatEndRecovery", hpPct: 100, mpPct: 100 },
  endure: { label: "SMT.PassiveEffect.Endure", legacyNames: ["Endure"], kind: "endure" },
  // counter: on taking a Phys attack, a chance at one free basic strike back.
  // `value` multiplies the damage dealt, not the power (p.110).
  counter: { label: "SMT.PassiveEffect.Counter", legacyNames: ["Counter"], kind: "counter", value: 1 },
  retaliate: { label: "SMT.PassiveEffect.Retaliate", legacyNames: ["Retaliate"], kind: "counter", value: 2 },
  avenge: { label: "SMT.PassiveEffect.Avenge", legacyNames: ["Avenge"], kind: "counter", value: 3 },
  // drainOnStrike: fraction of the damage a basic strike dealt, recovered as HP (p.110).
  // Reads the damage actually dealt, not the damage computed, so an overkill drains only
  // what was there.
  drainAttack: { label: "SMT.PassiveEffect.DrainAttack", legacyNames: ["Drain Attack"], kind: "drainOnStrike", value: 0.25 },
  // attackAll: basic strikes hit every enemy (p.96). The exclusion is printed on
  // the same line and is carried by the existing noCounter flag rather than a new one.
  attackAll: { label: "SMT.PassiveEffect.AttackAll", legacyNames: ["Attack All"], kind: "attackAll" },
  // itemPowerDie: an extra die on a consumable's power roll (p.110). Distinct from
  // powerDie, whose scope is physical/magical attacks — an item is neither, so folding
  // the two would have given Item Pro to every spell.
  itemPro: { label: "SMT.PassiveEffect.ItemPro", legacyNames: ["Item Pro"], kind: "itemPowerDie", value: "1d10" },
  luckyFind: { label: "SMT.PassiveEffect.LuckyFind", legacyNames: ["Lucky Find"], kind: "bonusDrop" },
  // nullifyAttack: nullifies an attack's effects on the holder, once per scenario (p.96).
  // The budget is the ordinary use ledger (p.96), and p.110's "may be learned multiple
  // times" is already what useBudget's `copies` means.
  luckSmiles: { label: "SMT.PassiveEffect.LuckSmiles", legacyNames: ["Luck Smiles"], kind: "nullifyAttack", period: "scenario", count: 1 },
  magicNull: { label: "SMT.PassiveEffect.MagicNull", legacyNames: ["Magic Null", "Null Magic"], kind: "categoryAffinityChange", category: "magic", rating: "null" }
};

// Affinity Changers (p.109): ten elements x four ratings = forty skills, every one
// of which reads "Gain <rating> against <element> attacks."
//
// Generated rather than hand-written. Forty near-identical literals is forty chances
// to typo an element key, and the element list is already CONFIG-owned; the p.109
// tables cover every element except Almighty, which has no affinity changer at all.
//
// Naming is asymmetric in the book and reproduced as printed: Anti-X and Null X are
// prefixed, X Drain and X Repel are suffixed.
// Derived from SMT.elements rather than restated: the damage elements, minus the
// three non-damage entries and minus Almighty, which the p.109 tables omit.
SMT.affinityChangeElements = Object.keys(SMT.elements)
  .filter(e => !["almighty", "recovery", "support", "none"].includes(e));
const AFFINITY_CHANGE_FORMS = {
  strong: { key: e => `anti${e[0].toUpperCase()}${e.slice(1)}`, name: n => `Anti-${n}` },
  null: { key: e => `null${e[0].toUpperCase()}${e.slice(1)}`, name: n => `Null ${n}` },
  drain: { key: e => `${e}Drain`, name: n => `${n} Drain` },
  repel: { key: e => `${e}Repel`, name: n => `${n} Repel` }
};

for (const element of SMT.affinityChangeElements) {
  const display = element[0].toUpperCase() + element.slice(1);
  for (const [rating, form] of Object.entries(AFFINITY_CHANGE_FORMS)) {
    const key = form.key(element);
    const printed = form.name(display);
    SMT.passiveEffects[key] = {
      label: `SMT.PassiveEffect.${key[0].toUpperCase()}${key.slice(1)}`,
      legacyNames: [printed],
      kind: "affinityChange",
      element,
      rating
    };
  }
}

// p.65's ladder, highest priority first: "Repel > Drain > Null > Strong > Weak".
// `normal` sits below all of them so any granted rating beats an unmodified one.
// SSoT for both the affinity-changer resolver and damage.mjs's absolute short-circuit.
SMT.affinityPriority = ["repel", "drain", "null", "strong", "weak", "normal"];

// Counter / Retaliate / Avenge (p.96, p.110). Fires only on the Phys element, and
// only ever grants a basic strike — p.96: "you may only make a basic strike. Even if
// you have the Attack All skill, it may not be applied to this counterattack."
// It is an opportunity, not an obligation, which is why the automation offers a
// button instead of resolving it: p.96 says you may decline.
SMT.counter = { chancePct: 50, element: "phys" };

// Endure (p.110): "No effect when Stoned." Stated here so the guard is a book cite,
// not a condition buried in the damage path.
SMT.endure = { survivesAt: 1, blockedByAilments: ["stone"] };

// Focus (p.105): "the caster doubles the total power of their next basic strike or
// physical attack." A power multiplier, applied after the roll — not a TN bonus like
// Concentrate and Aid, which is why it does not live in SMT.actionEffects.
SMT.focus = { multiplier: 2, statusId: "smtFocus", label: "SMT.Action.Focus",
  icon: "icons/skills/melee/strike-slashes-orange.webp" };

// Limited skills (p.96). The period a use budget resets on; "scenario" has no
// automatic boundary and is cleared by the GM.
SMT.useLimits = { periods: ["none", "round", "combat", "scenario"] };

// Random-encounter group composition (p.277). Only the checkable clauses live here —
// at most one buff-type demon. The page's round-count intentions ("roughly 3
// rounds", "4-5 rounds") have no formula behind them and are deliberately absent rather
// than turned into a level band nobody printed.
SMT.encounterBuilder = { maxBuffers: 1 };

// Optional Gate Power guidelines (p.274, p.237), keyed by demon level minus GP. Each
// band's `upTo` is its highest offset. The "(ish)" anchors split at the midpoints:
// GP+5 covers +1..+7, GP+10 +8..+12, GP+15-20 +13..+19, "GP+20 or more" +20 up.
//   weak     "you can have up to twice the number of PCs" when all enemies are this weak
//   basic    "at this level or below ... in equal numbers to the PCs"
//   midBoss  "1 or 2 of these will be enough" (p.274); a non-Boss foe over GP, "about
//            half the number of PCs" (p.237) -- the smaller of the two applies
//   boss     "accompanied by 1 to 3 minions"
//   powerfulBoss "should appear without minions"; undefeatable "never give them minions"
SMT.gatePower = {
  bands: [
    { key: "weak", upTo: -5, perPc: 2, allMustMatch: true },
    { key: "basic", upTo: 0, perPc: 1 },
    { key: "midBoss", upTo: 7, max: 2 },
    { key: "boss", upTo: 12, max: 1, minions: 3 },
    { key: "powerfulBoss", upTo: 19, max: 1, minions: 0 },
    { key: "undefeatable", upTo: Infinity, max: 1, minions: 0 }
  ],
  // p.237's own guideline, the gatePowerGuide ruling's other reading. Under GP: "as
  // the GM likes". GP to around GP+10, not Boss: "about half the number of PCs". A Boss
  // at or around GP+10: "1 or 2 minion demons". GP+15 or higher: a mighty foe, with no
  // count printed.
  // The builder never offers Boss-trait demons, and p.237 counts only non-boss foes
  // up to GP+10; above that it prints no count, so none is warned about.
  bandsP237: [
    { key: "under", upTo: -1, max: Infinity },
    { key: "strong", upTo: 10, halfPcs: true },
    { key: "beyond", upTo: 14, max: Infinity },
    { key: "mighty", upTo: Infinity, max: Infinity }
  ],
  // below level 10 the guidelines "will feel more difficult" (p.237)
  lowLevelBelow: 10
};

// Fleeing (p.70). `bossBlocks` is "PCs may attempt to escape from any non-Boss
// encounter"; the bonus applies only on the blocked branch, where there is a dodge check
// to add it to.
SMT.flee = { outnumberedBonus: 20, bossBlocks: true };

// The Kagutsuchi Chart (p.56, p.301). p.55: "With 16 phases altogether, we measure
// phase 0 (New) to phase 8 (full), then go to phase 15 before returning to phase 0
// (New) again." Full is what changes rules — no negotiation, heightened encounters,
// sacrificial fusion — and New is what triggers the passing check.
SMT.kagutsuchi = { phases: 16, newPhase: 0, fullPhase: 8 };

// Defenseless (p.71): what an ambushed side carries until its first turn arrives. Its
// whole mechanical cost is the lost dodge — see helpers/effects.mjs for why the printed
// sentence has to be read that way to terminate at all.
SMT.defenseless = {
  label: "SMT.Defenseless.Label",
  statusId: "smtDefenseless",
  icon: "icons/magic/control/debuff-chains-shackle-movement-red.webp"
};

// Encounter check, ambush and back attack (p.70-71). The one check in the system whose
// result belongs to the party rather than to a character: every PC's Luck check
// contributes a signed value, the totals are summed, and one band decides the situation
// for both sides. Bands are inclusive and printed gapless; `null` is an open end.
SMT.encounter = {
  values: { critical: 2, success: 1, failure: -1, autoFail: -2, fumble: -3 },
  bands: [
    { id: "pcsBackAttack", min: 5, max: null, side: "pcs", severity: "backAttack" },
    { id: "pcsAmbush", min: 3, max: 4, side: "pcs", severity: "ambush" },
    { id: "none", min: 0, max: 2, side: null, severity: null },
    { id: "pcsAmbushed", min: -3, max: -1, side: "demons", severity: "ambush" },
    { id: "pcsBackAttacked", min: null, max: -4, side: "demons", severity: "backAttack" }
  ],
  surpriseTnBonus: 20,
  initiativeBonus: "1d10",
  // The ordinary initiative roll (p.63) and the back-attacked side's replacement for it:
  // initiative equals Agility alone (p.71) — not a modifier on the
  // roll, a substitution for it.
  initiativeFormula: "1d10x10 + @agilityTotal",
  initiativeFlatFormula: "@agilityTotal",
  backAttackAilment: "shock"
};

// Damage zones and dark zones (p.240). Marked by Scene Region behaviors.
SMT.zones = {
  damageHpPercent: 10,
  damagePoisonChance: 20,
  darkAmbushChance: 50,
  darkInitiativeBonus: "1d10"
};

// God's Curse (p.103): "Roll 1d10: 1-2: Charm; 3-4: Panic; 5-6: Sleep; 7-8: Restrain;
// 9-10: Stun." The d10 picks which ailment; the printed 60% is the ordinary effect rate
// and still runs the affinity/crit/dodge-fumble modifiers, so the two rolls stay apart.
SMT.godsCurse = {
  table: [
    { min: 1, max: 2, ailment: "charm" },
    { min: 3, max: 4, ailment: "panic" },
    { min: 5, max: 6, ailment: "sleep" },
    { min: 7, max: 8, ailment: "restrain" },
    { min: 9, max: 10, ailment: "stun" }
  ]
};

// The Fumble Effect Chart (p.58), as a chart. `automated` is whether the system
// resolves the row itself; the two GM rows carry a prompt so a fumble the engine does
// not act on still says what the book says, instead of passing silently.
SMT.fumbleChart = {
  hit: { label: "SMT.Fumble.Hit", automated: true },
  dodge: { label: "SMT.Fumble.Dodge", automated: true },
  negotiation: { label: "SMT.Fumble.Negotiation", automated: false },
  save: { label: "SMT.Fumble.Save", automated: true },
  other: { label: "SMT.Fumble.Other", automated: false }
};

// Barrier skills (p.101). `rounds` is the round clock — "until the end of the next
// round" is +1 from the cast — and `charges` is the use clock. Each kind uses exactly
// one of the two: Tetraja is spent by nullifying, the -karn pair by time. Makarakarn
// writes to the magic category axis (p.65) while Tetrakarn writes to the phys element;
// that asymmetry is the book's, and helpers/barriers.mjs explains why it has to survive.
SMT.barriers = {
  tetraja: {
    label: "SMT.Barrier.Tetraja",
    affinities: { light: "null", dark: "null" }, categories: {},
    charges: 1, rounds: null,
    icon: "icons/magic/defensive/shield-barrier-glowing-blue.webp"
  },
  makarakarn: {
    label: "SMT.Barrier.Makarakarn",
    affinities: {}, categories: { magic: "repel" },
    charges: 0, rounds: 1,
    icon: "icons/magic/defensive/barrier-shield-dome-blue-purple.webp"
  },
  tetrakarn: {
    label: "SMT.Barrier.Tetrakarn",
    affinities: { phys: "repel" }, categories: {},
    charges: 0, rounds: 1,
    icon: "icons/magic/defensive/shield-barrier-flaming-diamond-orange.webp"
  }
};

// The action budget (p.63): one action per combatant per turn, against the boss
// trait's two actions per turn (p.275). Press skills (p.96) add to
// this and nothing else does — see helpers/actions.mjs for why the grant is stored
// gross rather than as the book's "effectively one additional action" net figure.
SMT.actions = { base: 1, boss: 2 };

// Skill-sheet passive-effect dropdown (key -> label), derived from the registry.
SMT.passiveEffectChoices = Object.fromEntries(
  Object.entries(SMT.passiveEffects).map(([key, entry]) => [key, entry.label])
);

// p.39: "stats have a maximum of 40; no matter what kind of modifiers you receive
// from your Magatama, you can never exceed this maximum." Owned here because it was
// a bare literal in two places — base-actor's total, and the fusion averager — and two
// restatements of one printed number is one edit away from disagreeing.
SMT.statCap = 40;

// p.36: starting macca is level times fifty. Character creation pays it.
SMT.startingMaccaPerLevel = 50;

// Fiends (p.39): up to three Magatama ingested at once, only one active, and the
// active one "cannot be switched at all" while in combat.
SMT.magatama = { maxIngested: 3 };

// Multi-action (p.59-60): a TN of 100%+ may be spent as repeats of the same action
// against the same target, with the TN divided between them.
//
// p.59 permits repeats at 100%+, while p.60 requires "over 200%" for three.
// Respect that strict threshold; exactly 200 does not gain an inferred third part.
SMT.multiAction = {
  bands: [{ min: 201, actions: 3 }, { min: 100, actions: 2 }],
  maxActions: 3
};

// Percentile check thresholds (actor.rollPercentile / combat._evaluatePercentile)
SMT.check = {
  fumble: 100,        // d100 == 100 is always a fumble
  autoFailMin: 96,    // d100 >= 96 auto-fails
  curseAutoFailMin: 86, // Curse widens that band to 86-99 (p.57, p.67)
  critDivisor: 10,    // crit if roll <= floor(TN / 10)
  mightCritDivisor: 5 // with Might, crit if roll <= floor(TN / 5)
};

// Fate Point mechanics (combat.mjs resolve* + base-actor.mjs fatePoints.max)
SMT.fate = {
  boostTN: 20,         // Boost TN: +20 to TN, re-evaluate same roll
  halveDivisor: 2,     // Halve Damage: floor(damage / 2)
  cost: 1,             // FP spent per reroll/boost/halve
  maxBase: 5,          // fatePoints.max = floor(luck / maxLuckDivisor) + maxBase
  maxLuckDivisor: 5
};

// Ailment infliction rate clamp (resolveAilment, p.67)
SMT.ailmentRate = {
  min: 5,
  max: 95
};

// Derived stat modifiers (base-actor.mjs prepareDerivedData)
SMT.tnPerStat = 5;     // TN = (stat x tnPerStat) + level
SMT.dodgeBonus = 10;   // dodgeTN = agility + dodgeBonus (p.35, not level-based)
SMT.negotiation = {    // negotiationTN = (luck x multiplier) + bonus (p.35)
  multiplier: 2,
  bonus: 20,
  talkBonus: 20,        // any talk skill grants +20% to the check (p.75, p.112)
  impressCritDivisor: 5 // matching impress type widens crit to TN/5 (p.76)
};

// Boss trait: double HP and MP (p.123)
SMT.bossHpMpMultiplier = 2;
// Assigned bosses add this many EXP and macca per level on defeat (p.123).
SMT.bossRewardPerLevel = 10;

// Max skills an actor may have (base-actor-sheet.mjs drop/create enforcement)
SMT.skillCap = 8;

// Character advancement (p.48). EXP to reach a level = level^expCurvePower x expMultiplier
// (fiend ×1, demon ×1.3, human ×0.8); maxLevel is the schema ceiling. helpers/advancement.mjs
// is the one definition; base-actor derives expNext/canLevelUp, setLevel + fusion reuse it.
SMT.advancement = {
  expCurvePower: 3,
  maxLevel: 100
};

// Buffs / debuffs (p.96)
// Flat 1d10 per stack; effects on the same axis share one 4-stack cap.
SMT.buffMaxStacks = 4;
SMT.buffDie = "d10"; // per-stack die, rolled as `${stacks}d10`, non-exploding. Must be "d10" not "1d10" (string-concat -> "11d10")

// Buff axes; keys match system.buffs.<axis>. "accuracy" = attack-check TNs, "dodge" = dodge TN.
SMT.buffAxes = {
  physicalPower: { label: "SMT.Buff.AxisPhysicalPower" },
  magicalPower: { label: "SMT.Buff.AxisMagicalPower" },
  resist: { label: "SMT.Buff.AxisResist" },
  accuracy: { label: "SMT.Buff.AxisAccuracy" },
  dodge: { label: "SMT.Buff.AxisDodge" }
};

// Castable buff/debuff: axes moved, sign, group (kaja/nda for Dekaja/Dekunda), label, status id.
// Keyed by system.buffEffect. Tarunda lowers both power axes (p.96).
SMT.buffs = {
  tarukaja: { axes: ["physicalPower"], sign: 1, group: "kaja", label: "SMT.Buff.Tarukaja", statusId: "smtBuffPower", icon: "icons/magic/control/buff-strength-muscle-damage-orange.webp" },
  makakaja: { axes: ["magicalPower"], sign: 1, group: "kaja", label: "SMT.Buff.Makakaja", statusId: "smtBuffMagic", icon: "icons/magic/control/buff-flight-wings-blue.webp" },
  rakukaja: { axes: ["resist"], sign: 1, group: "kaja", label: "SMT.Buff.Rakukaja", statusId: "smtBuffResist", icon: "icons/magic/defensive/shield-barrier-glowing-blue.webp" },
  sukukaja: { axes: ["accuracy", "dodge"], sign: 1, group: "kaja", label: "SMT.Buff.Sukukaja", statusId: "smtBuffAgility", icon: "icons/magic/movement/trail-streak-zigzag-yellow.webp" },
  tarunda: { axes: ["physicalPower", "magicalPower"], sign: -1, group: "nda", label: "SMT.Buff.Tarunda", statusId: "smtDebuffPower", icon: "icons/svg/downgrade.svg" },
  rakunda: { axes: ["resist"], sign: -1, group: "nda", label: "SMT.Buff.Rakunda", statusId: "smtDebuffResist", icon: "icons/svg/downgrade.svg" },
  sukunda: { axes: ["accuracy", "dodge"], sign: -1, group: "nda", label: "SMT.Buff.Sukunda", statusId: "smtDebuffAgility", icon: "icons/magic/movement/trail-streak-impact-blue.webp" },
  // p.96 names Fog Breath as the example of a differently-named skill sharing the
  // 4-stack cap ("if you are hit with Fog Breath twice, then Sukunda... can only be
  // applied to you twice more"). Sharing the axes is what makes stacksOnSharedAxes
  // enforce that; the mechanism existed here before the example did.
  fogBreath: { axes: ["accuracy", "dodge"], sign: -1, group: "nda", label: "SMT.Buff.FogBreath", statusId: "smtDebuffAgility", icon: "icons/magic/movement/trail-streak-impact-blue.webp" },
  warCry: { axes: ["physicalPower", "magicalPower"], sign: -1, group: "nda", label: "SMT.Buff.WarCry", statusId: "smtDebuffPower", icon: "icons/svg/downgrade.svg" },
  // p.105: physical power, magical power, hit rate, and both resistances. Dodge is
  // deliberately absent — the book lists hit rate only.
  debilitate: { axes: ["physicalPower", "magicalPower", "accuracy", "resist"], sign: -1, group: "nda", label: "SMT.Buff.Debilitate", statusId: "smtDebuffPower", icon: "icons/svg/downgrade.svg" }
};

// Sentinel for a Remedy skill that clears every common ailment (Prayer, p.104).
// Read by helpers/recovery.mjs; never restate the literal.
SMT.skillCureAll = "all";

// Dispels: which group each strips (p.96).
SMT.buffDispels = {
  dekaja: "kaja",
  dekunda: "nda"
};

// Skill-sheet dropdown for system.buffEffect: "none" plus every buff and dispel.
SMT.buffEffectChoices = {
  none: "SMT.None",
  tarukaja: "SMT.Buff.Tarukaja",
  makakaja: "SMT.Buff.Makakaja",
  rakukaja: "SMT.Buff.Rakukaja",
  sukukaja: "SMT.Buff.Sukukaja",
  tarunda: "SMT.Buff.Tarunda",
  rakunda: "SMT.Buff.Rakunda",
  sukunda: "SMT.Buff.Sukunda",
  fogBreath: "SMT.Buff.FogBreath",
  warCry: "SMT.Buff.WarCry",
  debilitate: "SMT.Buff.Debilitate",
  provoke: "SMT.Buff.Provoke",
  dekaja: "SMT.Buff.Dekaja",
  dekunda: "SMT.Buff.Dekunda"
};

// Combat setup actions (p.64) — ActiveEffects feeding system.concentrate/defend.amount.
SMT.actionEffects = {
  concentrate: { statusId: "smtConcentrate", label: "SMT.Action.Concentrate", icon: "icons/magic/perception/eye-ringed-glow-angry-red.webp" },
  aid: { statusId: "smtAid", label: "SMT.Action.Aid", icon: "icons/magic/life/heart-shadow-red.webp" },
  defend: { statusId: "smtDefend", label: "SMT.Action.Defend", icon: "icons/magic/defensive/shield-barrier-flaming-diamond-blue.webp" }
};

SMT.concentrate = { bonusPct: 20 }; // +20% to the named action's hit check (p.64)
// Aid (p.64): one ally, +20% to the TN of their next named action. Unlike Concentrate
// it comes from someone else and aid from multiple sources stacks, so there is no
// same-action reset — every aider adds. The p.64 block lists "Check: Luck", so the
// aider rolls. The block gives no result for a failed check; here a failure aids
// nobody.
SMT.aid = { bonusPct: 20, checkStat: "luck" };
SMT.defend = { dodgeBonus: 20 };    // +20% dodge until the start of next turn (p.64)

// Ailment combat effects
// Defender's common ailment makes an incoming Phys attack auto-crit (p.66).
// Stone is deliberately not here: p.66 gives it a shatter roll, not a critical.
SMT.critOnPhysAilments = ["restrain", "freeze", "shock"];

// p.68 Dodge column reads N for these five. Stone is the one that can still act,
// which is why it is absent from cannotActAilments below.
SMT.cannotDodgeAilments = ["stone", "restrain", "freeze", "sleep", "shock"];

// Stone (p.66): halves damage from every element except these three, and a Phys
// hit carries shatterPct% to kill outright.
SMT.stone = {
  shatterPct: 30,
  shatterElements: ["phys"],
  halveExceptElements: ["phys", "force", "almighty"]
};

// Fly (p.66): "All stats other than Agility are treated as though they are 1. All
// damage received is doubled."
//
// The flattening reaches TNs, base power, resistances and saves. Whether it reaches the
// HP and MP maximums is the flyPools table ruling (RULINGS.md). Read by
// helpers/ailments.mjs flyStatTotals() and flyPoolStats().
SMT.fly = { damageMultiplier: 2, exemptStats: ["agility"], flattenedValue: 1 };

// Poison: drain 1d10 HP per non-reactive action (p.66).
SMT.poison = { die: "1d10", outgoingMultiplier: 0.5 };
SMT.makatora = { recoveryMP: 10 };
SMT.tacticalGrid = { metersPerSquare: 2, ranges: { basic: 1, physical: 3 } };
SMT.fixedPower = { dieValue: 5, modes: { none: "SMT.Settings.FixedPowerNone", npc: "SMT.Settings.FixedPowerNPC", all: "SMT.Settings.FixedPowerAll" } };
SMT.auroraElements = ["ice", "fire", "force", "elec"];
SMT.bossSkills = {
  "foul union": { bonusPerMember: 10 }, "replicate": { maxCopies: 3 }, "aurora": {}, "phase shift": {},
  "conjuration": { summons: ["Urthona", "Urizen", "Luvah", "Tharmas"] },
  "divine will": { summons: ["Ose Hallel", "Flauros Hallel"] },
  // Gather prints a count only once: the first Specter "summon[s] six other Specters"
  // (ch5, p.214). Elsewhere the GM chooses, and the dialog starts from this figure or 1.
  // Night Howls and Wild Laughter each "Summons a demon" (p.105): one, no choice.
  "gather": { printedCopies: { specter: 6 } }, "night howls": { copies: 1 }, "wild laughter": { copies: 1 }
};

// Stun: attack hit checks capped at <=25% (p.66).
SMT.stun = { hitCapPct: 25 };

// Mute: blocked skill types while Muted (p.66), checked in SMTItem.use.
SMT.muteBlockedSkillTypes = ["spell", "magical-attack"];

// Ailment turn interaction (p.66-68)
// Common-slot ailments that forfeit the whole turn (p.66, p.68). Stone still acts; Charm/Panic aren't flat skips.
SMT.cannotActAilments = ["freeze", "sleep", "shock", "restrain"];

// Auto-recover at the start of the afflicted combatant's next turn — i.e. only once a
// save has already been failed (p.66, p.68 "Can only fail to save once"). Read together
// with ailmentSave.eligible by helpers/ailments.mjs turnStartPlan; recovering on the
// first turn start instead makes both of these cosmetic.
SMT.autoRecoverAtTurnStart = ["freeze", "shock"];

// p.58 Fumble Effect Chart, Save row: "The ailment remains, and your HP and MP are halved."
SMT.fumbleEffects = { saveResourceDivisor: 2 };

// Curse (p.57, p.67): widens the auto-fail band (check.curseAutoFailMin) and carries a
// per-action chance of a GM-narrated mishap. Cleared only at a Fountain of Life.
SMT.curse = { mishapPct: 30 };

// Sleep regens HP and MP by (Vitality + level) each of the sleeper's turns (p.66).
SMT.sleep = { regenStat: "vitality" };

// Start-of-turn ailment save (p.69). eligible = the p.68 Save column, which reads Y for
// exactly six. Freeze and Shock belong here too: they get a save like the rest, and their
// free recovery is what happens the turn after that save is failed, not instead of it.
// Stone and Fly read N. stat selects the save check's stat (Vitality), reusing saveTN.
SMT.ailmentSave = {
  eligible: ["charm", "restrain", "freeze", "sleep", "panic", "shock"],
  stat: "vitality"
};

// Cleared when the afflicted actor takes real attack damage (p.66); read by SMTActor.applyDamage.
SMT.wakeOnDamageAilments = ["sleep"];

// Panic (p.67): chancePct% to take a random action. 1d10 table, inclusive [min,max];
// labels are narration except `inflicts`, which the automation applies.
SMT.panic = {
  chancePct: 50,
  die: "1d10",
  table: [
    { min: 1, max: 2, label: "SMT.Panic.Macca" },
    { min: 3, max: 4, label: "SMT.Panic.Spacing" },
    { min: 5, max: 6, label: "SMT.Panic.Negotiate" },
    { min: 7, max: 8, label: "SMT.Panic.Sleep", inflicts: "sleep" },
    { min: 9, max: 10, label: "SMT.Panic.Dance" }
  ]
};

// Initiative (p.63) — "1d10x10 + Agility" lives in system.json. Ties broken by a flat die-off,
// highest first; plain d-size so it never explodes.
SMT.initiativeTieBreakDie = 10;

// Combat-end rewards (p.46, p.48) — read by helpers/rewards.mjs.
// EXP is granted in full to every participant, never divided (p.48).
SMT.rewards = {
  // p.48 "Notice": multiplier is factor ^ floor(gap / step) once gap >= threshold, else 1.
  expBonus: {
    threshold: 10,
    step: 10,
    factor: 2
  },

  // Macca distribution (p.48 leaves it to the table); mirrored by the maccaDistribution world setting.
  // "shared" splits the total evenly (remainder dropped); "per-pc" gives the full total to each PC.
  maccaDistributionDefault: "shared",
  maccaDistributionModes: {
    shared: "SMT.Rewards.MaccaShared",
    "per-pc": "SMT.Rewards.MaccaPerPc"
  },

  // Dispositions excluded from the foe harvest (p.48): a downed friendly is a casualty, not loot.
  // foundry.CONST.TOKEN_DISPOSITIONS values, read via rewards.harvestFoes.
  excludedFoeDispositions: ["FRIENDLY"]
};
// Scenario EXP at the Cooldown = Party Level x 10 (pp.48, 54, 88).
SMT.rewards.scenarioExpPerLevel = 10;
// A raised demon grants +10% EXP and macca per level or special effect added (p.275).
SMT.rewards.raisedPercentPerStep = 10;
// Aides that provide 0 EXP and macca when used in the same fight as their master (pp.224-225).
SMT.rewards.aidesWithoutReward = { "Ose Hallel": "Baal Avatar", "Flauros Hallel": "Baal Avatar" };

// Manikin restrictions (p.47): evolution to Sakahagi from party level 60.
SMT.manikin = { sakahagiPartyLevel: 60, evolution: "Sakahagi" };
// The Manikin schedule prints "Dark Null" (p.48) for the Null Dark passive (p.109).
SMT.passiveEffects.nullDark.legacyNames.push("Dark Null");

// Demon fusion (p.79-82) — read by helpers/fusion.mjs.
SMT.fusion = {
  // Result level: (L1 + L2) / 2 + 2, then the new clan's nearest demon no lower (p.80).
  levelDivisor: 2,
  levelBonus: 2,

  // Max skills a fused demon may hold, including initial skills (p.80).
  skillCap: 8,

  // Inherited-skill count by combined ingredient skill total (p.80 table); inclusive [min,max], 24+ caps at 7.
  inheritBands: [
    { min: 1, max: 3, count: 1 },
    { min: 4, max: 7, count: 2 },
    { min: 8, max: 11, count: 3 },
    { min: 12, max: 15, count: 4 },
    { min: 16, max: 19, count: 5 },
    { min: 20, max: 23, count: 6 },
    { min: 24, max: Infinity, count: 7 }
  ],

  // Same-clan fusion yields an Element clan demon regardless of level (p.81); ingredient clan -> Element.
  elementBorn: {
    holy: "flaemis", seraph: "flaemis",
    yoma: "aquans", snake: "aquans", femme: "aquans",
    fairy: "aeros", divine: "aeros", beast: "aeros", wilder: "aeros",
    night: "erthys", fallen: "erthys", jirae: "erthys", brute: "erthys"
  },

  // Labels for the Element clans above. Fusion-only results; deliberately not in SMT.demonClans.
  elementClans: {
    flaemis: "SMT.Fusion.ElementFlaemis",
    aquans: "SMT.Fusion.ElementAquans",
    aeros: "SMT.Fusion.ElementAeros",
    erthys: "SMT.Fusion.ElementErthys"
  },

  // Demons normal fusion cannot produce (p.80); engine flags these. Lower-cased for matching.
  exceptionDemons: [
    "amaterasu", "shiva", "wu kong", "skadi", "parvati", "makami", "senri",
    "ifrit", "karasu tengu", "high pixie", "naga raja", "ongyo-ki", "qing long",
    "genbu", "samael", "girimekhala", "aciel", "lilith", "queen mab", "michael",
    "gabriel", "raphael", "uriel", "ganesha", "valkyrie", "arahabaki",
    "kurama tengu", "hanuman", "cu chulainn", "garuda", "gurulu", "albion",
    // The fusion text (p.80) uses older names for three entries the compendium prints
    // as Qitian Dasheng, Efreet and Xuanwu.
    "qitian dasheng", "efreet", "xuanwu"
  ],

  // Cross-clan Normal Fusion Chart (p.82) — the config-authoritative SSoT for what two
  // Different clans normally fuse into. Read by helpers/fusion.mjs#crossClanFusion, which
  // is fail-closed: any key not in clanOrder, any same-clan/unknown input, or any absent
  // cell yields null and never throws. Same-clan results are elementBorn's job (the chart
  // diagonal is blank); a "-" cell in the book has no normal result and is omitted here.
  normalChart: {
    // p.82 axis order (left-edge rows top->bottom, top columns left->right). This is the
    // chart's own clan order and differs from SMT.demonClans; the lookup trusts this list.
    clanOrder: [
      "deity", "megami", "fury", "lady", "kishin", "holy", "yoma", "fairy", "divine", "fallen", "snake", "beast", "jirae", "brute", "femme", "vile", "tyrant", "night", "wilder", "haunt", "foul", "seraph", "wargod", "genma", "dragon", "avatar", "avian", "raptor", "entity"
    ],

    // Cross-clan Normal Fusion result keys (p.82), stored as the upper triangle only:
    // chart[rowClan][colClan] where colClan comes after rowClan in clanOrder. The lookup
    // canonicalises (a,b) to that order and mirrors, so it is commutative. Same-clan (the
    // blank diagonal) and "-" cells from the book are simply absent here -> null on lookup.
    chart: {
      deity: { kishin: "fury", holy: "megami", yoma: "megami", fairy: "night", divine: "megami", fallen: "fury", snake: "kishin", beast: "avatar", jirae: "brute", brute: "kishin", femme: "lady", night: "vile", wargod: "kishin", genma: "megami", avatar: "megami", avian: "megami", raptor: "tyrant", entity: "megami" },
      megami: { fury: "deity", lady: "fury", kishin: "lady", holy: "divine", yoma: "kishin", fairy: "fallen", divine: "holy", fallen: "divine", snake: "fairy", beast: "holy", jirae: "lady", brute: "femme", femme: "fairy", vile: "fury", night: "fallen", wilder: "vile", seraph: "deity", wargod: "deity", genma: "divine", dragon: "avatar", avatar: "deity", avian: "deity", raptor: "tyrant", entity: "deity" },
      fury: { lady: "vile", kishin: "lady", holy: "kishin", yoma: "holy", fairy: "brute", divine: "deity", fallen: "vile", snake: "kishin", beast: "avatar", jirae: "femme", brute: "lady", femme: "lady", vile: "tyrant", tyrant: "deity", night: "lady", seraph: "vile", wargod: "deity", genma: "lady", avatar: "holy", avian: "kishin", raptor: "tyrant", entity: "lady" },
      lady: { kishin: "fury", holy: "avatar", yoma: "night", fairy: "yoma", divine: "megami", fallen: "fury", snake: "femme", beast: "snake", jirae: "beast", brute: "fury", femme: "kishin", night: "kishin", wilder: "haunt", haunt: "vile", foul: "vile", seraph: "deity", wargod: "kishin", genma: "femme", avatar: "fury", raptor: "kishin", entity: "fury" },
      kishin: { holy: "lady", yoma: "femme", fairy: "brute", divine: "vile", fallen: "night", snake: "femme", beast: "holy", jirae: "snake", brute: "snake", femme: "lady", night: "femme", seraph: "divine", wargod: "fury", genma: "megami", dragon: "fury", avatar: "holy", avian: "lady", raptor: "tyrant", entity: "fury" },
      holy: { yoma: "divine", fairy: "megami", divine: "fairy", fallen: "beast", snake: "kishin", beast: "avatar", jirae: "beast", brute: "femme", femme: "lady", night: "fairy", seraph: "divine", wargod: "kishin", genma: "yoma", dragon: "snake", avatar: "megami", avian: "lady", raptor: "wilder", entity: "kishin" },
      yoma: { fairy: "holy", divine: "snake", fallen: "jirae", snake: "night", beast: "fallen", jirae: "beast", brute: "femme", femme: "brute", vile: "jirae", tyrant: "night", night: "divine", wilder: "beast", haunt: "jirae", foul: "snake", seraph: "megami", dragon: "avatar", avatar: "divine", avian: "night", raptor: "haunt", entity: "megami" },
      fairy: { divine: "megami", fallen: "yoma", snake: "yoma", beast: "divine", jirae: "yoma", brute: "night", femme: "haunt", vile: "night", tyrant: "night", night: "snake", wilder: "yoma", haunt: "night", foul: "haunt", seraph: "holy", dragon: "snake", avatar: "divine", avian: "night", raptor: "haunt", entity: "megami" },
      divine: { fallen: "vile", snake: "fairy", beast: "holy", jirae: "night", brute: "yoma", femme: "beast", vile: "fallen", tyrant: "vile", night: "snake", wilder: "fallen", haunt: "jirae", foul: "fairy", seraph: "megami", wargod: "holy", genma: "megami", dragon: "megami", avatar: "megami", avian: "snake", raptor: "foul", entity: "megami" },
      fallen: { snake: "beast", beast: "night", jirae: "brute", brute: "jirae", femme: "wilder", vile: "brute", tyrant: "fury", night: "haunt", wilder: "night", haunt: "night", foul: "vile", seraph: "lady", wargod: "lady", genma: "lady", dragon: "snake", avatar: "divine", avian: "snake", raptor: "foul", entity: "kishin" },
      snake: { beast: "brute", jirae: "fallen", brute: "beast", femme: "kishin", vile: "kishin", tyrant: "brute", night: "fallen", wilder: "night", haunt: "brute", foul: "fallen", wargod: "kishin", genma: "femme", dragon: "lady", avatar: "lady", avian: "kishin", raptor: "foul", entity: "fury" },
      beast: { jirae: "yoma", brute: "femme", femme: "foul", vile: "foul", tyrant: "night", night: "fairy", wilder: "jirae", haunt: "wilder", foul: "wilder", wargod: "holy", genma: "fairy", dragon: "snake", avatar: "snake", avian: "femme", raptor: "wilder", entity: "holy" },
      jirae: { brute: "fairy", femme: "wilder", vile: "haunt", tyrant: "wilder", night: "foul", wilder: "brute", haunt: "vile", foul: "femme", wargod: "kishin", genma: "lady", dragon: "kishin", avatar: "kishin", avian: "kishin", raptor: "foul", entity: "fury" },
      brute: { femme: "beast", vile: "haunt", tyrant: "haunt", night: "kishin", wilder: "fairy", haunt: "foul", foul: "wilder", genma: "divine", dragon: "night", avatar: "kishin", avian: "kishin", raptor: "fury", entity: "fury" },
      femme: { vile: "brute", tyrant: "lady", night: "jirae", wilder: "fallen", haunt: "foul", foul: "wilder", genma: "night", dragon: "night", avatar: "kishin", avian: "brute", raptor: "foul", entity: "lady" },
      vile: { tyrant: "fury", night: "lady", wilder: "foul", haunt: "foul", foul: "haunt", seraph: "divine", wargod: "kishin", genma: "yoma", dragon: "snake", avatar: "deity", raptor: "fury" },
      tyrant: { night: "lady", wilder: "night", haunt: "foul", foul: "haunt", seraph: "fallen", genma: "yoma", raptor: "fury" },
      night: { wilder: "beast", haunt: "yoma", foul: "brute", seraph: "fallen", genma: "holy", dragon: "femme", avatar: "holy", avian: "femme", raptor: "vile", entity: "brute" },
      wilder: { haunt: "jirae", foul: "beast", genma: "yoma", raptor: "vile", entity: "brute" },
      haunt: { foul: "brute", seraph: "fallen", raptor: "vile", entity: "brute" },
      foul: { seraph: "fallen", dragon: "snake", raptor: "vile", entity: "brute" },
      seraph: { wargod: "kishin", genma: "megami", dragon: "holy", avatar: "deity", avian: "megami", entity: "deity" },
      wargod: { genma: "holy", dragon: "lady", avatar: "deity", avian: "kishin", entity: "fury" },
      genma: { dragon: "holy", avatar: "kishin", avian: "megami", raptor: "lady", entity: "fury" },
      dragon: { avatar: "kishin", avian: "fury", entity: "lady" },
      avatar: { avian: "holy", raptor: "wilder", entity: "fury" },
      avian: { raptor: "megami", entity: "deity" },
      raptor: { entity: "vile" }
    }
  },

  // Rank Up/Down Table (p.81): fusing an Element demon with a non-Element demon yields a
  // demon of the non-Element clan, one rank higher ("up") or lower ("down"). Direction
  // depends on the Element and the non-Element clan, per this table. Keyed
  // rankShift[nonElementClan][elementClan] -> "up" | "down". Read by helpers/fusion.mjs
  // rankShiftFusion. Cells transcribed from p.81 and independently re-verified by positional
  // PDF extraction (84/84 cells, 0 mismatches). A Cursed fusion reverses the direction
  // (p.81) — that flip is the GM's call. The actual rank-resolved demon (the level lookup
  // within the clan one step up/down) needs the demon roster and is not resolved here.
  rankShift: {
    deity: { flaemis: "down", aquans: "down", aeros: "down", erthys: "down" },
    megami: { flaemis: "down", aquans: "down", aeros: "down", erthys: "down" },
    fury: { flaemis: "down", aquans: "down", aeros: "down", erthys: "down" },
    lady: { flaemis: "down", aquans: "down", aeros: "down", erthys: "up" },
    kishin: { flaemis: "down", aquans: "down", aeros: "down", erthys: "up" },
    holy: { flaemis: "up", aquans: "down", aeros: "down", erthys: "down" },
    yoma: { flaemis: "down", aquans: "up", aeros: "up", erthys: "down" },
    fairy: { flaemis: "down", aquans: "up", aeros: "down", erthys: "up" },
    night: { flaemis: "down", aquans: "down", aeros: "up", erthys: "down" },
    divine: { flaemis: "up", aquans: "up", aeros: "down", erthys: "down" },
    fallen: { flaemis: "up", aquans: "down", aeros: "up", erthys: "down" },
    snake: { flaemis: "up", aquans: "up", aeros: "down", erthys: "down" },
    beast: { flaemis: "up", aquans: "down", aeros: "up", erthys: "down" },
    jirae: { flaemis: "down", aquans: "down", aeros: "up", erthys: "up" },
    brute: { flaemis: "up", aquans: "up", aeros: "down", erthys: "up" },
    femme: { flaemis: "up", aquans: "up", aeros: "down", erthys: "up" },
    vile: { flaemis: "down", aquans: "down", aeros: "down", erthys: "down" },
    tyrant: { flaemis: "down", aquans: "down", aeros: "down", erthys: "down" },
    wilder: { flaemis: "up", aquans: "up", aeros: "down", erthys: "down" },
    haunt: { flaemis: "down", aquans: "down", aeros: "up", erthys: "down" },
    foul: { flaemis: "down", aquans: "up", aeros: "down", erthys: "down" }
  }
};

// Negotiation / demon-talk (p.72-78, p.112) — read by helpers/negotiation.mjs.
// The GM supplies narrative choices; the printed chart resolves their consequences.
SMT.talk = {
  // The two talk-skill types (p.72); same keys as SMT.skillTypes. Approach begins a talk, support interjects.
  approachType: "talk-approach",
  supportType: "talk-support",

  // Conversation stoppers (p.73) the engine can read off actor state; the rest are GM overrides.
  //  - bossBlocks: a Boss demon cannot be talked to (p.73).
  //  - cannotActAilments: a target unable to act by these cannot be talked to (p.73; Death is the deathAilment flag).
  bossBlocks: true,
  cannotActAilments: ["stone", "shock", "freeze", "restrain", "sleep", "panic"],

  // Demon demands (p.75); GM picks which a space shows, engine rolls the amount.
  //  - macca: (maccaPerLevel x level) + (1d10 x maccaDieMultiplier).
  //  - hp: hpPercent% of the demon's own max HP (p.76). - item: roll itemDemandTable.
  demands: ["none", "macca", "hp", "item", "question"],
  demand: {
    maccaPerLevel: 10,       // macca = (10 x level) + (1d10 x 10), p.75
    maccaDie: "1d10",
    maccaDieMultiplier: 10,
    hpPercent: 10            // 10% of the demon's own max HP, p.76
  },

  // Item Demand Table (1d10, p.76); inclusive [min,max], 0 face (10) is GM's choice.
  itemDemandTable: [
    { min: 1, max: 4, label: "SMT.Talk.Item.LifeStone" },
    { min: 5, max: 7, label: "SMT.Talk.Item.ChakraDrop" },
    { min: 8, max: 8, label: "SMT.Talk.Item.RevivalBead" },
    { min: 9, max: 9, label: "SMT.Talk.Item.Bead" },
    { min: 10, max: 10, label: "SMT.Talk.Item.GMChoice" }
  ],

  // Gift Table (1d10, p.73); inclusive [min,max]. `gem` chains into gemTable, `hp` heals the talker.
  giftTable: [
    { min: 1, max: 3, kind: "cheer", label: "SMT.Talk.Gift.Cheer" },
    { min: 4, max: 5, kind: "hp", label: "SMT.Talk.Gift.HP" },
    { min: 6, max: 7, kind: "macca", label: "SMT.Talk.Gift.Macca" },
    { min: 8, max: 9, kind: "item", label: "SMT.Talk.Gift.Item" },
    { min: 10, max: 10, kind: "gem", label: "SMT.Talk.Gift.Gem" }
  ],

  // Random Gem Table (1d10, p.73); 0 face is Aquamarine.
  gemTable: [
    { min: 1, max: 1, label: "SMT.Talk.Gem.Sapphire" },
    { min: 2, max: 2, label: "SMT.Talk.Gem.Ruby" },
    { min: 3, max: 3, label: "SMT.Talk.Gem.Opal" },
    { min: 4, max: 4, label: "SMT.Talk.Gem.Amethyst" },
    { min: 5, max: 5, label: "SMT.Talk.Gem.Agate" },
    { min: 6, max: 6, label: "SMT.Talk.Gem.Turquoise" },
    { min: 7, max: 7, label: "SMT.Talk.Gem.Garnet" },
    { min: 8, max: 8, label: "SMT.Talk.Gem.Onyx" },
    { min: 9, max: 9, label: "SMT.Talk.Gem.Coral" },
    { min: 10, max: 10, label: "SMT.Talk.Gem.Aquamarine" }
  ],

  // Terminal negotiation outcomes (p.75): deal recruits, gift rolls giftTable then leaves,
  // leave/angry end the talk, break drops to the space's Break field.
  outcomes: ["deal", "gift", "leave", "angry", "break"]
};

// p.74/302, independently checked against both printed charts. Each row stores
// demand, break, white arrow, black arrow. Missing black arrows break at that node.
SMT.talk.chart = {
  IL: ["none", "gift", "deal", null], IM: ["question", "leave", "deal", null],
  IR: ["macca", "angry", "deal", "NR"], NL: ["hp", "angry", "IM", "NM"],
  NM: ["macca", "leave", "IM", "NR"], NR: ["item", "angry", "IR", "NM"],
  OL: ["macca", "angry", "NL", "OM"], OM: ["item", "angry", "NM", "OL"],
  OR: ["question", "angry", "OM", null]
};
SMT.talk.darkClans = ["tyrant", "vile", "raptor", "wilder", "haunt", "foul"];
SMT.passiveEffects.mindsEye = { kind: "awarenessTn", value: 20, label: "SMT.Passive.MindsEye", legacyNames: ["Mind's Eye"] };
SMT.passiveEffects.goodInstincts = { kind: "noticeTn", value: 10, label: "SMT.Passive.GoodInstincts", legacyNames: ["Good Instincts"] };
SMT.talk.demandApproaches = ["pester", "begging", "threaten", "trade", "loan"];
SMT.talk.rocks = ["Maragi Rock", "Mabufu Rock", "Mazio Rock", "Mazan Rock", "Mahama Rock", "Mamudo Rock", "Megido Rock", "Dekaja Rock", "Makajam Rock", "Tetraja Rock"];
SMT.talk.rareGems = ["Emerald", "Jade", "Pearl", "Diamond"];
SMT.party = { cardLimit: 8, reconstructionLevelRate: 100 };
SMT.himorogi = {
  startingMagatsuhi: 100, effectCost: 20, defeatFraction: 0.1, endorsementRequirement: 200, summoningMagatsuhi: 50000,
  gods: ["Albion", "Skadi", "Aciel", "Vishnu", "Shiva", "Amaterasu", "Horus", "Odin", "Michael"],
  effects: ["balance", "bless", "restore", "release"]
};
SMT.kagutsuchi.randomPhases = [0, 1, 3, 5, 7, 8, 9, 11, 13, 15];

// Demon roster (Ch.5 Demon Compendium, p.126-235). Name / clan / level only -- the
// fusion result lookup (p.80) needs nothing else. Extracted from the book's stat-block
// headers; every clan is checked against normalChart.clanOrder by the test suite.
//
//  marks the p.213-235 boss-only list, which is not part of the fusion pool
// (p.123: bosses that later join the general pool are already listed among the general
// demons). Entries follow the corrected printing: the first printing's "DIETY" for
// Baal Avatar (p.223) and LVL 440 for Specter (3rd Time) (p.218) read DEITY and 40.
// Printed skill costs this system corrects, keyed by skillKey. Every
// printing lists Fog Breath (p.106 and its stat-block rows) at 30 HP; the support skill
// is an MP skill in the source game and is played as one here.
SMT.skillCostErrata = { fogbreath: "mp" };

// Table rulings (helpers/rulings.mjs, RULINGS.md). Each is a world setting in the
// Table Rulings menu. `default` is the system's reading (RULINGS.md says why); the
// other choices are readings a table may prefer. Choice labels are lang keys.
const rulingChoices = (id, keys) => Object.fromEntries(keys.map(k => [k, `SMT.Rulings.${id}.Choice.${k}`]));
SMT.rulings = {
  // p.66 Fly: "All stats other than Agility are treated as though they are 1." HP and
  // MP are not stats (p.20 lists five); whether their maxima follow is the question.
  flyPools: { page: "66", default: "keep", derived: true, choices: rulingChoices("flyPools", ["keep", "recompute"]) },
  // p.270 Favorite Subject "Requires: Human or Fiend"; p.271 School Life lets a demon
  // in Human Form be a student, whose "Expert skill" is read as Favorite Subject.
  favoriteSubjectDemons: { page: "270", default: "humanForm", derived: true, choices: rulingChoices("favoriteSubjectDemons", ["humanForm", "printed"]) },
  // p.237 and p.274 print different encounter counts against an area's GP.
  gatePowerGuide: { page: "274", default: "p274", choices: rulingChoices("gatePowerGuide", ["p274", "p237"]) },
  certainKill: { page: "104", default: "certain", choices: rulingChoices("certainKill", ["certain", "effectRate"]) },
  // p.240 dark zones: "the chance of being ambushed goes up to 50%".
  darkAmbush: { page: "240", default: "exactly50", choices: rulingChoices("darkAmbush", ["exactly50", "extraRoll"]) },
  // p.240 "+1d10 bonus to their initiative" beside p.71's ambusher "+1d10".
  darkInitiative: { page: "240", default: "stack", choices: rulingChoices("darkInitiative", ["stack", "one"]) },
  // p.240 damage zones: "loses 10% of their HP" (current or maximum unstated).
  damageZoneHp: { page: "240", default: "current", choices: rulingChoices("damageZoneHp", ["current", "max"]) },
  // p.59: two actions at "100 to 199%", three "over 200%"; exactly 200 is unplaced.
  multiAction200: { page: "59", default: "two", choices: rulingChoices("multiAction200", ["two", "three"]) },
  // p.65 Repel: "damage equal to the damage they would have inflicted".
  repelResistance: { page: "65", default: "target", choices: rulingChoices("repelResistance", ["target", "attacker"]) },
  // p.56: a critical on the New-phase Luck check means "something beneficial happens instead".
  newPassCritFumble: { page: "56", default: "critical", choices: rulingChoices("newPassCritFumble", ["critical", "both", "encounter"]) },
  // p.101: Estoma, Riberama, Liftoma, Lightoma last "until the next New phase".
  explorationExpiry: { page: "101", default: "afterNew", choices: rulingChoices("explorationExpiry", ["afterNew", "beforeNew"]) },
  // p.65 Null/Drain/Repel against p.102's reduce-to-a-fraction skills (p.97: they deal no damage).
  fractionalAffinity: { page: "65", default: "apply", choices: rulingChoices("fractionalAffinity", ["apply", "block", "ask"]) },
  // p.84 starred three-demon recipes pick the third "like in sacrificial fusion" (p.80: Full only).
  specialFusionPhase: { page: "84", default: "full", choices: rulingChoices("specialFusionPhase", ["full", "any"]) },
  // p.64 Concentrate and Aid, p.105 Focus: no end-of-combat expiry is printed.
  setupAtCombatEnd: { page: "64", default: "keep", choices: rulingChoices("setupAtCombatEnd", ["keep", "clear"]) },
  // p.71: a back attack is "an ambush executed with flawless efficiency", plus Shock.
  backAttackDefenseless: { page: "71", default: "both", choices: rulingChoices("backAttackDefenseless", ["both", "shockOnly"]) },
  // p.49: stats "can never go above 40"; demons "apply the point as specified".
  cappedGrowth: { page: "49", default: "lose", choices: rulingChoices("cappedGrowth", ["lose", "choose"]) },
  // p.59 fixed power: "do not roll any dice"; the roll counts as 5.
  fixedPowerDice: { page: "59", default: "whole", choices: rulingChoices("fixedPowerDice", ["whole", "each"]) },
  // p.66 Stone "halve damage", Fly "damage received is doubled": before or after resistance.
  ailmentDamageOrder: { page: "66", default: "after", choices: rulingChoices("ailmentDamageOrder", ["after", "before"]) },
  // pp.126, 131 "Strong All", undefined; p.40 sets apart "all elements besides Almighty".
  allIncludesAlmighty: { page: "40", default: "include", choices: rulingChoices("allIncludesAlmighty", ["include", "exclude"]) },
  // p.76 demand approaches make "only one Negotiation check"; a failure is unstated.
  demandFailure: { page: "76", default: "break", choices: rulingChoices("demandFailure", ["break", "arrow"]) },
  // p.76 HP demand is unreducible damage; paying more than the HP held is unstated.
  hpDemandShort: { page: "76", default: "lethal", choices: rulingChoices("hpDemandShort", ["lethal", "refuse"]) },
  // p.70 bars Counter only for flee-fumble strikes; chains and fumbles are unstated.
  counterChains: { page: "70", default: "printed", choices: rulingChoices("counterChains", ["printed", "noChains"]) },
  // p.96 four-stack cap when a multi-axis effect meets one full axis.
  debuffAxisCap: { page: "96", default: "perAxis", choices: rulingChoices("debuffAxisCap", ["perAxis", "refuse"]) },
  // p.101 Dekunda removes "-nda" debuff spells; Fog Breath, War Cry, Debilitate, Provoke are not.
  dekundaScope: { page: "101", default: "named", choices: rulingChoices("dekundaScope", ["named", "debuffs", "provoke"]) },
  // p.96 buff and debuff changes are "a roll of 1d10"; one roll or one per target.
  aoeBuffRoll: { page: "96", default: "shared", choices: rulingChoices("aoeBuffRoll", ["shared", "each"]) },
  // p.85 manifestation, fusion and evolution "Recalculate Values"; no recovery is printed.
  formChangeResources: { page: "85", default: "keep", choices: rulingChoices("formChangeResources", ["keep", "refill"]) },
  formChangeUses: { page: "96", default: "keep", choices: rulingChoices("formChangeUses", ["keep", "fresh"]) },
  // p.70 "more friendly combatants than enemy combatants"; the escapee is not addressed.
  escapeeCounted: { page: "70", default: "include", choices: rulingChoices("escapeeCounted", ["include", "exclude"]) },
  // p.110 Endure works when "hit with an attack from an enemy"; Repel's reflection (p.65).
  endureReflect: { page: "110", default: "no", choices: rulingChoices("endureReflect", ["no", "yes"]) }
};

// Skill types the stat blocks print that are not p.80 inheritance traits ("Mouth,
// Eye, Lunge, Bite, Claw, and Weapon"). p.85 gates them: Maiden's Plea goes to a
// female result without the Granny or Witch behavior, Wing Buffet to a winged one.
SMT.fusion.specialInheritanceTypes = ["maiden", "wings"];

// Gift Table A (p.91) prints "Dis-Para"; the item list (p.116) names the Stun cure
// Dis-Stun, so a gift by the printed name awards that item.
SMT.advancement.giftAliases = { "Dis-Para": "Dis-Stun" };

// Demon Stat Growth Table (p.34). A demon's level-up point is rolled, not chosen:
// "Fiends and humans may apply this point to any stat they prefer. Demons, however,
// apply the point randomly." Keyed by the 1d10 face, where the book's "0" is 10.
// `null` means the book hands the point back to the player.
SMT.advancement.statGrowth = {
  die: "1d10",
  table: {
    1: "strength",
    2: "magic",
    3: "vitality",
    4: "agility",
    5: "luck",
    6: "favored",
    7: "favored",
    8: "favored",
    9: null,
    10: null
  }
};

SMT.demons = [
  { name: "Vishnu", clan: "deity", level: 93 },  // p.126
  { name: "Mitra", clan: "deity", level: 78 },  // p.126
  { name: "Odin", clan: "deity", level: 65 },  // p.127
  { name: "Amaterasu", clan: "deity", level: 56 },  // p.127
  { name: "Atavaka", clan: "deity", level: 47 },  // p.128
  { name: "Horus", clan: "deity", level: 38 },  // p.128
  { name: "Scáthach", clan: "megami", level: 64 },  // p.129
  { name: "Lakshmi", clan: "megami", level: 54 },  // p.129
  { name: "Sati", clan: "megami", level: 48 },  // p.130
  { name: "Sarasvati", clan: "megami", level: 30 },  // p.130
  { name: "Ame-No-Uzume", clan: "megami", level: 18 },  // p.131
  { name: "Shiva", clan: "fury", level: 95 },  // p.131
  { name: "Beidou Xingjun", clan: "fury", level: 61 },  // p.132
  { name: "Qitian Dasheng", clan: "fury", level: 54 },  // p.132
  { name: "Dionysus", clan: "fury", level: 44 },  // p.133
  { name: "Skadi", clan: "lady", level: 74 },  // p.133
  { name: "Kali", clan: "lady", level: 67 },  // p.134
  { name: "Parvati", clan: "lady", level: 57 },  // p.134
  { name: "Kushinada", clan: "lady", level: 41 },  // p.135
  { name: "Kikuri-Hime", clan: "lady", level: 24 },  // p.135
  { name: "Thor", clan: "kishin", level: 76 },  // p.136
  { name: "Bishamonten", clan: "kishin", level: 72 },  // p.136
  { name: "Jikokuten", clan: "kishin", level: 52 },  // p.137
  { name: "Take-Mikazuchi", clan: "kishin", level: 45 },  // p.137
  { name: "Okuninushi", clan: "kishin", level: 39 },  // p.138
  { name: "Koumokuten", clan: "kishin", level: 33 },  // p.138
  { name: "Zouchouten", clan: "kishin", level: 27 },  // p.139
  { name: "Take-Minakata", clan: "kishin", level: 17 },  // p.139
  { name: "Chimera", clan: "holy", level: 55 },  // p.140
  { name: "Baihu", clan: "holy", level: 43 },  // p.140
  { name: "Zhuque", clan: "holy", level: 36 },  // p.141
  { name: "Senri", clan: "holy", level: 27 },  // p.141
  { name: "Unicorn", clan: "holy", level: 21 },  // p.142
  { name: "Shiisaa", clan: "holy", level: 13 },  // p.142
  { name: "Flaemis", clan: "element", level: 20 },  // p.143
  { name: "Aquans", clan: "element", level: 15 },  // p.143
  { name: "Aeros", clan: "element", level: 11 },  // p.144
  { name: "Erthys", clan: "element", level: 7 },  // p.144
  { name: "Saki Mitama", clan: "mitama", level: 35 },  // p.145
  { name: "Kushi Mitama", clan: "mitama", level: 32 },  // p.145
  { name: "Nigi Mitama", clan: "mitama", level: 29 },  // p.146
  { name: "Ara Mitama", clan: "mitama", level: 25 },  // p.146
  { name: "Efreet", clan: "yoma", level: 52 },  // p.147
  { name: "Pulukishi", clan: "yoma", level: 48 },  // p.147
  { name: "Jinn", clan: "yoma", level: 44 },  // p.148
  { name: "Ongkhot", clan: "yoma", level: 37 },  // p.148
  { name: "Karasu Tengu", clan: "yoma", level: 28 },  // p.149
  { name: "Dís", clan: "yoma", level: 23 },  // p.149
  { name: "Koppa Tengu", clan: "yoma", level: 19 },  // p.150
  { name: "Isora", clan: "yoma", level: 14 },  // p.150
  { name: "Apsaras", clan: "yoma", level: 8 },  // p.151
  { name: "Titania", clan: "fairy", level: 57 },  // p.151
  { name: "Oberon", clan: "fairy", level: 46 },  // p.152
  { name: "Setanta", clan: "fairy", level: 43 },  // p.152
  { name: "Troll", clan: "fairy", level: 38 },  // p.153
  { name: "Kelpie", clan: "fairy", level: 26 },  // p.153
  { name: "Jack-o'-Lantern", clan: "fairy", level: 19 },  // p.154
  { name: "High Pixie", clan: "fairy", level: 10 },  // p.154
  { name: "Jack Frost", clan: "fairy", level: 7 },  // p.155
  { name: "Pixie", clan: "fairy", level: 2 },  // p.155
  { name: "Throne", clan: "divine", level: 64 },  // p.156
  { name: "Dominion", clan: "divine", level: 50 },  // p.156
  { name: "Virtue", clan: "divine", level: 41 },  // p.157
  { name: "Power", clan: "divine", level: 33 },  // p.157
  { name: "Principality", clan: "divine", level: 28 },  // p.158
  { name: "Archangel", clan: "divine", level: 18 },  // p.158
  { name: "Angel", clan: "divine", level: 11 },  // p.159
  { name: "Flauros", clan: "fallen", level: 68 },  // p.159
  { name: "Decarabia", clan: "fallen", level: 58 },  // p.160
  { name: "Ose", clan: "fallen", level: 45 },  // p.160
  { name: "Berith", clan: "fallen", level: 37 },  // p.161
  { name: "Eligor", clan: "fallen", level: 29 },  // p.161
  { name: "Forneus", clan: "fallen", level: 20 },  // p.162
  { name: "Yurlungur", clan: "snake", level: 66 },  // p.162
  { name: "Quetzalcoatl", clan: "snake", level: 55 },  // p.163
  { name: "Naga Raja", clan: "snake", level: 37 },  // p.163
  { name: "Mizuchi", clan: "snake", level: 34 },  // p.164
  { name: "Naga", clan: "snake", level: 28 },  // p.164
  { name: "Nozuchi", clan: "snake", level: 14 },  // p.165
  { name: "Cerberus", clan: "beast", level: 61 },  // p.165
  { name: "Suparna", clan: "beast", level: 54 },  // p.166
  { name: "Orthrus", clan: "beast", level: 34 },  // p.166
  { name: "Badb Catha", clan: "beast", level: 23 },  // p.167
  { name: "Nekomata", clan: "beast", level: 18 },  // p.167
  { name: "Inugami", clan: "beast", level: 13 },  // p.168
  { name: "Gogmagog", clan: "jirae", level: 55 },  // p.168
  { name: "Titan", clan: "jirae", level: 49 },  // p.169
  { name: "Sarutahiko", clan: "jirae", level: 35 },  // p.169
  { name: "Sudama", clan: "jirae", level: 13 },  // p.170
  { name: "Hua Po", clan: "jirae", level: 5 },  // p.170
  { name: "Kodama", clan: "jirae", level: 3 },  // p.171
  { name: "Ongyo-Ki", clan: "brute", level: 81 },  // p.171
  { name: "Fuu-Ki", clan: "brute", level: 66 },  // p.172
  { name: "Sui-Ki", clan: "brute", level: 62 },  // p.172
  { name: "Kin-Ki", clan: "brute", level: 59 },  // p.173
  { name: "Shiki-Ouji", clan: "brute", level: 54 },  // p.173
  { name: "Yomotsu-Ikusa", clan: "brute", level: 44 },  // p.174
  { name: "Oni", clan: "brute", level: 25 },  // p.174
  { name: "Momunofu", clan: "brute", level: 20 },  // p.175
  { name: "Shikigami", clan: "brute", level: 4 },  // p.175
  { name: "Rangda", clan: "femme", level: 72 },  // p.176
  { name: "Atropos", clan: "femme", level: 67 },  // p.176
  { name: "Lachesis", clan: "femme", level: 63 },  // p.177
  { name: "Clotho", clan: "femme", level: 58 },  // p.177
  { name: "Dakini", clan: "femme", level: 52 },  // p.178
  { name: "Yaksini", clan: "femme", level: 43 },  // p.178
  { name: "Yomotsu-Shikome", clan: "femme", level: 32 },  // p.179
  { name: "Taraka", clan: "femme", level: 20 },  // p.179
  { name: "Datsue-Ba", clan: "femme", level: 7 },  // p.180
  { name: "Mada", clan: "vile", level: 83 },  // p.180
  { name: "Samael", clan: "vile", level: 73 },  // p.181
  { name: "Taotie", clan: "vile", level: 65 },  // p.181
  { name: "Girimekhala", clan: "vile", level: 58 },  // p.182
  { name: "Pazuzu", clan: "vile", level: 45 },  // p.182
  { name: "Baphomet", clan: "vile", level: 33 },  // p.183
  { name: "Arahabaki", clan: "vile", level: 30 },  // p.183
  { name: "Mot", clan: "tyrant", level: 91 },  // p.184
  { name: "Aciel", clan: "tyrant", level: 77 },  // p.184
  { name: "Surt", clan: "tyrant", level: 74 },  // p.185
  { name: "Abaddon", clan: "tyrant", level: 69 },  // p.185
  { name: "Loki", clan: "tyrant", level: 52 },  // p.186
  { name: "Lilith", clan: "night", level: 80 },  // p.186
  { name: "Nyx", clan: "night", level: 70 },  // p.187
  { name: "Queen Mab", clan: "night", level: 56 },  // p.187
  { name: "Loa", clan: "night", level: 53 },  // p.188
  { name: "Kaiwan", clan: "night", level: 47 },  // p.188
  { name: "Succubus", clan: "night", level: 37 },  // p.189
  { name: "Incubus", clan: "night", level: 25 },  // p.189
  { name: "Fomorian", clan: "night", level: 18 },  // p.190
  { name: "Lilim", clan: "night", level: 8 },  // p.190
  { name: "Hresvelgr", clan: "wilder", level: 75 },  // p.191
  { name: "Mothman", clan: "wilder", level: 43 },  // p.191
  { name: "Nue", clan: "wilder", level: 31 },  // p.192
  { name: "Raiju", clan: "wilder", level: 25 },  // p.192
  { name: "Bicorn", clan: "wilder", level: 15 },  // p.193
  { name: "Zhen", clan: "wilder", level: 6 },  // p.193
  { name: "Vetala", clan: "haunt", level: 63 },  // p.194
  { name: "Legion", clan: "haunt", level: 49 },  // p.194
  { name: "Pisaca", clan: "haunt", level: 28 },  // p.195
  { name: "Chatterskull", clan: "haunt", level: 20 },  // p.195
  { name: "Yaka", clan: "haunt", level: 17 },  // p.196
  { name: "Choronzon", clan: "haunt", level: 11 },  // p.196
  { name: "Preta", clan: "haunt", level: 4 },  // p.197
  { name: "Shadow", clan: "foul", level: 52 },  // p.197
  { name: "Phantom", clan: "foul", level: 42 },  // p.198
  { name: "Black Ooze", clan: "foul", level: 28 },  // p.198
  { name: "Blob", clan: "foul", level: 16 },  // p.199
  { name: "Mou-Ryo", clan: "foul", level: 7 },  // p.199
  { name: "Slime", clan: "foul", level: 6 },  // p.200
  { name: "Will o' Wisp", clan: "foul", level: 1 },  // p.200
  { name: "Michael", clan: "seraph", level: 90 },  // p.201
  { name: "Gabriel", clan: "seraph", level: 87 },  // p.201
  { name: "Raphael", clan: "seraph", level: 84 },  // p.202
  { name: "Uriel", clan: "seraph", level: 73 },  // p.202
  { name: "Ganesha", clan: "wargod", level: 58 },  // p.203
  { name: "Valkyrie", clan: "wargod", level: 33 },  // p.203
  { name: "Cu Chulainn", clan: "genma", level: 52 },  // p.204
  { name: "Hanuman", clan: "genma", level: 46 },  // p.204
  { name: "Kurama Tengu", clan: "genma", level: 38 },  // p.205
  { name: "Qing Long", clan: "dragon", level: 44 },  // p.205
  { name: "Xuanwu", clan: "dragon", level: 24 },  // p.206
  { name: "Barong", clan: "avatar", level: 60 },  // p.206
  { name: "Yatagarasu", clan: "avatar", level: 46 },  // p.207
  { name: "Xiezhai", clan: "avatar", level: 26 },  // p.207
  { name: "Makami", clan: "avatar", level: 22 },  // p.208
  { name: "Gurulu", clan: "raptor", level: 63 },  // p.208
  { name: "Garuda", clan: "avian", level: 63 },  // p.209
  { name: "Albion", clan: "entity", level: 64 },  // p.209
  { name: "Manikin 1", clan: "corpus", level: 13 },  // p.210
  { name: "Manikin 2", clan: "corpus", level: 13 },  // p.210
  { name: "Manikin 3", clan: "corpus", level: 13 },  // p.211
  { name: "Forneus", clan: "fallen", level: 20, boss: true },  // p.213
  { name: "Specter", clan: "foul", level: 9, boss: true },  // p.214
  { name: "Specter (After Merging, Normal)", clan: "foul", level: 15, boss: true },  // p.215
  { name: "Specter (After Merging, Powerful)", clan: "fallen", level: 20, boss: true },  // p.216
  { name: "Specter (2nd Time)", clan: "foul", level: 40, boss: true },  // p.217
  { name: "Specter (3rd Time)", clan: "foul", level: 40, boss: true },  // p.218
  { name: "Mara", clan: "tyrant", level: 85, boss: true },  // p.219
  { name: "Futomimi", clan: "corpus", level: 57, boss: true },  // p.220
  { name: "Sakahagi", clan: "corpus", level: 69, boss: true },  // p.221
  { name: "Black Frost", clan: "night", level: 70, boss: true },  // p.222
  { name: "Baal Avatar", clan: "deity", level: 85, boss: true },  // p.223
  { name: "Ose Hallel", clan: "hallel", level: 70, boss: true },  // p.224
  { name: "Flauros Hallel", clan: "hallel", level: 70, boss: true },  // p.225
  { name: "Urthona", clan: "zoa", level: 30, boss: true },  // p.226
  { name: "Urizen", clan: "zoa", level: 30, boss: true },  // p.227
  { name: "Luvah", clan: "zoa", level: 30, boss: true },  // p.228
  { name: "Tharmas", clan: "zoa", level: 30, boss: true },  // p.229
  { name: "Ahriman (1st Form)", clan: "tyrant", level: 80, boss: true },  // p.230
  { name: "Ahriman (2nd Form)", clan: "tyrant", level: 99, boss: true },  // p.231
  { name: "Noah (1st Form)", clan: "vile", level: 80, boss: true },  // p.232
  { name: "Noah (2nd Form)", clan: "vile", level: 80, boss: true },  // p.233
  { name: "Kagutsuchi (1st Form)", clan: "light", level: 85, boss: true },  // p.234
  { name: "Kagutsuchi (2nd Form)", clan: "light", level: 90, boss: true },  // p.235
];

// pp.83–85: raw transformation rules; all demon payloads still require import.
SMT.fusion.cursedChart = { clanOrder: SMT.fusion.normalChart.clanOrder, chart: {
  "deity": {
    "kishin": "vile",
    "holy": "foul",
    "yoma": "foul",
    "fairy": "night",
    "divine": "foul",
    "fallen": "vile",
    "snake": "vile",
    "beast": "wilder",
    "jirae": "haunt",
    "brute": "vile",
    "wargod": "vile",
    "genma": "tyrant",
    "dragon": "wilder",
    "avatar": "wilder",
    "avian": "tyrant",
    "entity": "vile"
  },
  "megami": {
    "lady": "vile",
    "holy": "foul",
    "yoma": "vile",
    "fairy": "night",
    "divine": "foul",
    "fallen": "foul",
    "snake": "foul",
    "beast": "wilder",
    "jirae": "night",
    "femme": "vile",
    "vile": "tyrant",
    "night": "wilder",
    "wilder": "night",
    "haunt": "foul",
    "foul": "haunt",
    "seraph": "tyrant",
    "wargod": "foul",
    "genma": "foul",
    "dragon": "wilder",
    "avatar": "wilder",
    "avian": "tyrant",
    "entity": "vile"
  },
  "fury": {
    "lady": "vile",
    "holy": "vile",
    "yoma": "wilder",
    "fairy": "haunt",
    "divine": "vile",
    "fallen": "vile",
    "snake": "vile",
    "beast": "vile",
    "jirae": "haunt",
    "tyrant": "vile",
    "seraph": "vile",
    "wargod": "foul",
    "dragon": "foul",
    "avatar": "wilder",
    "avian": "vile",
    "entity": "vile"
  },
  "lady": {
    "kishin": "tyrant",
    "holy": "vile",
    "yoma": "haunt",
    "fairy": "haunt",
    "divine": "foul",
    "fallen": "haunt",
    "snake": "haunt",
    "jirae": "haunt",
    "brute": "haunt",
    "femme": "vile",
    "vile": "foul",
    "night": "vile",
    "wilder": "haunt",
    "haunt": "foul",
    "foul": "haunt",
    "seraph": "foul",
    "wargod": "vile",
    "genma": "haunt",
    "dragon": "foul",
    "avatar": "wilder",
    "avian": "vile",
    "entity": "vile"
  },
  "kishin": {
    "yoma": "haunt",
    "fairy": "haunt",
    "divine": "haunt",
    "fallen": "night",
    "snake": "haunt",
    "beast": "wilder",
    "vile": "foul",
    "seraph": "foul",
    "wargod": "vile",
    "genma": "tyrant",
    "dragon": "vile",
    "avatar": "wilder",
    "entity": "vile"
  },
  "holy": {
    "yoma": "foul",
    "fairy": "wilder",
    "divine": "foul",
    "fallen": "wilder",
    "snake": "night",
    "beast": "night",
    "brute": "wilder",
    "vile": "foul",
    "night": "wilder",
    "wilder": "night",
    "haunt": "night",
    "foul": "wilder",
    "seraph": "foul",
    "wargod": "vile",
    "genma": "night",
    "dragon": "foul",
    "avatar": "tyrant",
    "raptor": "wilder",
    "entity": "vile"
  },
  "yoma": {
    "fairy": "wilder",
    "divine": "wilder",
    "fallen": "haunt",
    "snake": "haunt",
    "beast": "night",
    "jirae": "haunt",
    "brute": "haunt",
    "vile": "haunt",
    "tyrant": "night",
    "night": "foul",
    "wilder": "haunt",
    "haunt": "foul",
    "foul": "wilder",
    "seraph": "foul",
    "wargod": "haunt",
    "genma": "wilder",
    "dragon": "foul",
    "avatar": "wilder",
    "raptor": "foul",
    "entity": "night"
  },
  "fairy": {
    "divine": "foul",
    "fallen": "foul",
    "snake": "haunt",
    "beast": "wilder",
    "jirae": "wilder",
    "brute": "foul",
    "femme": "wilder",
    "vile": "haunt",
    "tyrant": "night",
    "night": "wilder",
    "wilder": "haunt",
    "haunt": "foul",
    "foul": "night",
    "seraph": "foul",
    "wargod": "night",
    "genma": "night",
    "dragon": "foul",
    "avatar": "wilder",
    "raptor": "foul",
    "entity": "night"
  },
  "divine": {
    "fallen": "wilder",
    "snake": "haunt",
    "beast": "foul",
    "jirae": "night",
    "brute": "night",
    "femme": "wilder",
    "vile": "wilder",
    "tyrant": "vile",
    "night": "foul",
    "wilder": "foul",
    "foul": "haunt",
    "seraph": "foul",
    "wargod": "wilder",
    "genma": "tyrant",
    "dragon": "foul",
    "avatar": "wilder",
    "raptor": "foul",
    "entity": "night"
  },
  "fallen": {
    "snake": "haunt",
    "beast": "haunt",
    "jirae": "wilder",
    "brute": "haunt",
    "femme": "haunt",
    "vile": "haunt",
    "tyrant": "vile",
    "night": "haunt",
    "wilder": "night",
    "haunt": "foul",
    "foul": "haunt",
    "dragon": "foul",
    "avatar": "foul",
    "raptor": "foul",
    "entity": "night"
  },
  "snake": {
    "beast": "night",
    "jirae": "haunt",
    "brute": "foul",
    "femme": "vile",
    "vile": "wilder",
    "tyrant": "haunt",
    "night": "haunt",
    "wilder": "night",
    "haunt": "foul",
    "foul": "haunt",
    "wargod": "vile",
    "genma": "haunt",
    "avatar": "wilder",
    "raptor": "foul",
    "entity": "haunt"
  },
  "beast": {
    "jirae": "haunt",
    "brute": "wilder",
    "femme": "wilder",
    "vile": "foul",
    "tyrant": "night",
    "night": "wilder",
    "wilder": "haunt",
    "haunt": "wilder",
    "foul": "wilder",
    "seraph": "foul",
    "wargod": "vile",
    "genma": "night",
    "avatar": "wilder",
    "raptor": "wilder",
    "entity": "haunt"
  },
  "jirae": {
    "brute": "haunt",
    "femme": "haunt",
    "vile": "haunt",
    "tyrant": "wilder",
    "night": "wilder",
    "wilder": "night",
    "haunt": "wilder",
    "foul": "wilder",
    "wargod": "wilder",
    "genma": "night",
    "avatar": "wilder",
    "raptor": "foul",
    "entity": "haunt"
  },
  "brute": {
    "femme": "haunt",
    "vile": "haunt",
    "tyrant": "haunt",
    "night": "haunt",
    "wilder": "night",
    "haunt": "foul",
    "foul": "haunt",
    "wargod": "haunt",
    "genma": "night",
    "dragon": "haunt",
    "avatar": "haunt",
    "raptor": "foul",
    "entity": "haunt"
  },
  "femme": {
    "vile": "haunt",
    "night": "foul",
    "haunt": "foul",
    "foul": "haunt",
    "wargod": "vile",
    "dragon": "vile",
    "avatar": "vile",
    "raptor": "foul",
    "entity": "haunt"
  },
  "vile": {
    "tyrant": "haunt",
    "night": "haunt",
    "wilder": "foul",
    "haunt": "foul",
    "foul": "haunt",
    "genma": "foul",
    "avatar": "wilder",
    "avian": "tyrant",
    "raptor": "tyrant",
    "entity": "foul"
  },
  "tyrant": {
    "wilder": "night",
    "haunt": "foul",
    "foul": "haunt",
    "genma": "night",
    "avatar": "wilder",
    "raptor": "foul",
    "entity": "foul"
  },
  "night": {
    "wilder": "foul",
    "haunt": "foul",
    "foul": "wilder",
    "seraph": "foul",
    "avatar": "wilder",
    "raptor": "foul",
    "entity": "foul"
  },
  "wilder": {
    "haunt": "foul",
    "foul": "haunt",
    "seraph": "foul",
    "avatar": "foul",
    "raptor": "haunt",
    "entity": "foul"
  },
  "haunt": {
    "foul": "wilder",
    "avatar": "wilder",
    "entity": "foul"
  },
  "foul": {
    "avatar": "wilder",
    "entity": "haunt"
  },
  "seraph": {
    "wargod": "vile",
    "genma": "tyrant",
    "dragon": "wilder",
    "avatar": "tyrant",
    "avian": "tyrant"
  },
  "wargod": {
    "genma": "wilder",
    "avatar": "wilder",
    "avian": "vile"
  },
  "genma": {
    "dragon": "wilder",
    "avatar": "vile",
    "avian": "tyrant"
  },
  "dragon": {
    "avatar": "vile",
    "avian": "vile"
  },
  "avatar": {
    "avian": "wilder",
    "raptor": "wilder"
  },
  "avian": {
    "raptor": "tyrant"
  },
  "raptor": {},
  "entity": {}
} };
SMT.fusion.mitamaRecipes = {
  "aquans+flaemis": "Saki Mitama", "aeros+flaemis": "Ara Mitama",
  "erthys+flaemis": "Kushi Mitama", "aeros+aquans": "Kushi Mitama",
  "aquans+erthys": "Ara Mitama", "aeros+erthys": "Nigi Mitama"
};
SMT.fusion.mitamaStats = {
  sakimitama: ["vitality", "luck"], kushimitama: ["vitality", "agility"],
  nigimitama: ["magic", "luck"], aramitama: ["strength", "agility"]
};
SMT.fusion.specialRecipes = [
  { ingredients: ["Rangda", "Barong"], name: "Shiva" },
  { ingredients: ["Dominion", "Uriel"], name: "Raphael" },
  { ingredients: ["Throne", "Raphael"], name: "Gabriel" },
  { ingredients: ["Yatagarasu", "Take-Mikazuchi", "Ame no Uzume"], name: "Amaterasu", triple: true },
  { ingredients: ["Uriel", "Raphael", "Gabriel"], name: "Michael", triple: true },
  { ingredients: ["Kin-Ki", "Sui-Ki", "Fuu-Ki"], name: "Ongyo-Ki", triple: true },
  { normalResult: "Suparna", sacrificeClan: "tyrant", name: "Gurulu", triple: true },
  { normalResult: "Throne", sacrificeClan: "vile", name: "Samael", triple: true },
  { normalResult: "Pulukishi", sacrificeClan: "vile", name: "Girimekhala", triple: false }
];
SMT.fusion.mitamaStatIncrease = 2;
SMT.fusion.mitamaFatePenalty = 1;
SMT.fusion.evolutionInherited = 2;
SMT.fusion.manifestInheritanceDivisor = 10;
SMT.fusion.sacrificeGrowth = { levels: 10, all: 1, favored: 3, chosen: 2 };

// Shop services (pp.119-120), read by helpers/shop-services.mjs. Fountain prices are the
// printed defaults; a heal spot may offer fewer services or change the price (p.119).
// The book gives no HP for a Fountain revival: the character returns at 1 HP, as with
// the Revival Bead (p.116), and buys any further HP at the HP rate.
SMT.shopServices = {
  fountain: { hp: 1, mp: 2, revive: 400, curse: 400, ailment: 100 },
  reviveHp: 1,
  skillRecord: 200,
  skillRelearnPerLevel: 200
};

// Optional rules, group B: Semi-Quick Start (p.35), Easing Level Restrictions (p.43)
// and Before the Conception (pp.269-270). Each is gated by its own world setting.
SMT.quickStart = {
  // p.35: "For every 10 levels, give +1 to all stats, +3 to your highest stat, then
  // spend the last two points as you like." Plus one extra skill.
  semiQuick: { levels: 10, all: 1, highest: 3, free: 2 },
  // p.43: relaxed while the recommended level puts fiends at LV5 or lower.
  easingFiendMaxLevel: 5,
  easingDemons: [
    { name: "Pixie", clan: "fairy", level: 2 },
    { name: "Kodama", clan: "jirae", level: 3 },
    { name: "Hua Po", clan: "jirae", level: 5 },
    { name: "Shikigami", clan: "brute", level: 4 }
  ]
};
SMT.preConception = {
  yenPerLuck: 20000,      // p.269: "yen equal to 20,000 times their Luck stat"
  yenPerMacca: 1000,      // p.269: "1 macca is equivalent to 1,000 yen" when buying
  subjectBonus: 20,       // p.270: Favorite Subject "+20% bonus to checks"
  outfitDodgeBonus: 5     // p.270: "+5% bonus to your Evasion TN", lost with armor
};
// Optional rules, group A: Alignment and Flavor.
// p.88: the six Alignments, in the book's order. Keys are stored on PC actors
// (system.alignment.points.<key>); the labels are the p.88 words.
SMT.alignments = {
  lawful: "SMT.Optional.Alignment.Lawful",
  chaotic: "SMT.Optional.Alignment.Chaotic",
  neutral: "SMT.Optional.Alignment.Neutral",
  light: "SMT.Optional.Alignment.Light",
  dark: "SMT.Optional.Alignment.Dark",
  heeho: "SMT.Optional.Alignment.HeeHo"
};
// p.88: "roll 1d10 ... those Alignments each reduce by 1 point."
SMT.alignmentRoll = { die: "1d10", decay: 1 };
// p.56: "danger levels are represented by a color" -- Blue: Safe, Yellow: Low Danger, Red: Danger.
SMT.dangerLevels = {
  safe: "SMT.Optional.Flavor.Danger.safe",
  low: "SMT.Optional.Flavor.Danger.low",
  danger: "SMT.Optional.Flavor.Danger.danger"
};
// Cosmetic 1d10 tables. Rows come from the user's PDF import (importer/flavor-parse.mjs,
// characterOptions.flavorTables; the Extra Skills rows are characterOptions.extraSkillTable).
// `classes` limits a background table to the classes its title names (p.37-38).
SMT.flavorTables = {
  bond: { page: 24, field: "bonds" },
  fiend: { page: 37, field: "background", classes: ["fiend"] },
  spared: { page: 37, field: "background", classes: ["human", "fiend"] },
  act: { page: 38, field: "background", classes: ["fiend", "demon", "human"] },
  contact: { page: 38, field: "contacts" },
  extraSkill: { page: 35 }
};

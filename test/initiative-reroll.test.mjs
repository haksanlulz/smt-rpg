// An encounter's initiative treatment (p.71) holds for a later roll from the combat
// tracker: the aggressor keeps its +1d10, a back-attacked side keeps Agility alone,
// and a dark zone (p.240) still adds the enemies' die on top. A formula passed in
// explicitly is used as given.
import { SMT } from "../module/config.mjs";
globalThis.CONFIG = { SMT, sounds: {} };
globalThis.ui = { notifications: { warn() {}, info() {} } };
globalThis.Actor = class {};
globalThis.Combat = class { _sortCombatants() { return 0; } };
globalThis.game = { user: { isGM: true }, actors: new Map(),
  settings: { get: (_s, k) => k === "fixedPowerMode" ? "none" : k === "partyState" ? { memberIds: [] } : undefined },
  i18n: { localize: k => k, format: k => k } };
globalThis.foundry = { utils: { escapeHTML: s => s, mergeObject: (a, b) => ({ ...a, ...b }) },
  applications: { handlebars: { renderTemplate: async () => "" } } };
globalThis.ChatMessage = { getSpeaker: () => ({}), create: async () => {} };
let rolled = [];
globalThis.Roll = class {
  constructor(formula) { this.formula = formula; this.dice = []; rolled.push(formula); }
  async evaluate() { this.total = 7; return this; }
  async toMessage(data) { return data; }
};
const { default: SMTCombat } = await import("../module/documents/combat.mjs");
const { applyEncounterEffect } = await import("../module/helpers/encounter.mjs");

let passed = 0, failed = 0;
function eq(actual, expected, label) {
  if (JSON.stringify(actual) === JSON.stringify(expected)) passed++;
  else { failed++; console.error(`${label}: expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`); }
}
function setPath(object, path, value) {
  const keys = path.split(".");
  const last = keys.pop();
  let target = object;
  for (const key of keys) target = target[key] ??= {};
  target[last] = value;
}
const enc = SMT.encounter;
const ambushing = `${enc.initiativeFormula} + ${enc.initiativeBonus}`;

function fight({ dark = false } = {}) {
  const combat = new SMTCombat();
  const combatant = (id, disposition) => {
    const actor = { id, uuid: `Actor.${id}`, name: id, isOwner: true, effects: [], items: [],
      system: { isBoss: false, ailment: "none", ailmentAffinities: {}, fatePoints: { value: 0 } },
      prototypeToken: { disposition }, getRollData: () => ({}), getActiveTokens: () => [],
      async update(changes) { for (const [k, v] of Object.entries(changes)) setPath(this, k, v); return this; },
      async createEmbeddedDocuments(_type, rows) {
        const made = rows.map((row, i) => ({ ...row, id: `${id}-e${i}` })); this.effects.push(...made); return made;
      } };
    const row = { id, actor, isOwner: true, name: id, initiative: null, hidden: false, flags: {},
      token: { disposition, regions: dark ? [{ behaviors: [{ type: "darkZone" }] }] : [] },
      getFlag(scope, key) { return this.flags[scope]?.[key]; },
      _getInitiativeFormula: () => enc.initiativeFormula,
      getInitiativeRoll(formula) { return new Roll(formula || this._getInitiativeFormula()); } };
    return row;
  };
  combat.combatants = new Map([["pc", combatant("pc", 1)], ["foe", combatant("foe", -1)]]);
  combat.combatants[Symbol.iterator] = function* () { yield* this.values(); };
  combat.combatants.map = function (fn) { return [...this.values()].map(fn); };
  combat.updateEmbeddedDocuments = async (_type, updates) => {
    for (const { _id, ...changes } of updates) {
      const row = combat.combatants.get(_id);
      for (const [k, v] of Object.entries(changes)) setPath(row, k, v);
    }
    return updates;
  };
  combat.resolveInitiativeTies = async () => combat;
  return combat;
}
async function reroll(combat, id, options) {
  rolled = [];
  await combat.rollInitiative([id], options);
  return rolled[0];
}

{
  const combat = fight();
  await applyEncounterEffect(combat, { side: "pcs", severity: "backAttack" });
  eq(await reroll(combat, "pc"), ambushing, "the aggressor's reroll keeps the ambush die");
  eq(await reroll(combat, "foe"), enc.initiativeFlatFormula, "a back-attacked reroll stays Agility alone");
  eq(await reroll(combat, "foe", { formula: "1d10" }), "1d10", "an explicit formula is used as given");
}
{
  const combat = fight({ dark: true });
  await applyEncounterEffect(combat, { side: "demons", severity: "ambush" });
  eq(await reroll(combat, "foe"), `${ambushing} + ${SMT.zones.darkInitiativeBonus}`,
    "in a dark zone the ambushing enemies' reroll keeps both dice");
  eq(await reroll(combat, "pc"), enc.initiativeFormula, "the ambushed side rerolls normally");
}
{
  const combat = fight({ dark: true });
  await applyEncounterEffect(combat, { side: "pcs", severity: "backAttack" });
  eq(await reroll(combat, "foe"), enc.initiativeFlatFormula, "a back-attacked enemy gains no dark-zone die");
}
{
  const combat = fight();
  eq(await reroll(combat, "pc"), enc.initiativeFormula, "with no encounter effect the tracker rolls normally");
}

console.log(`Initiative reroll: ${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);

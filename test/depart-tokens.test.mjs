// Leaving a combat hides the departing combatants' own tokens. Another token of the
// same linked actor, outside that combat, stays as it is. With no combat the actor's
// active tokens are hidden.
import { SMT } from "../module/config.mjs";
globalThis.CONFIG = { SMT };
globalThis.game = { user: { isGM: true }, actors: new Map(), settings: { get: () => ({ memberIds: [] }) } };
const party = await import("../module/helpers/party.mjs");

let passed = 0, failed = 0;
function eq(actual, expected, label) {
  if (JSON.stringify(actual) === JSON.stringify(expected)) passed++;
  else { failed++; console.error(`${label}: expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`); }
}
const tokenDoc = (id, disposition = 1) => ({ id, disposition, hidden: false, async update(changes) { Object.assign(this, changes); } });
const placed = doc => ({ id: doc.id, document: doc });
function actor(id, docs) {
  return { id, uuid: `Actor.${id}`, setFlag: async () => {}, getActiveTokens: () => docs.map(placed), system: { hp: { value: 10 } } };
}
function combatOf(rows) {
  const combat = { id: "cbt", started: true, flags: {}, combatants: rows,
    getFlag: (_s, k) => combat.flags[k], setFlag: async (_s, k, v) => { combat.flags[k] = v; },
    deleteEmbeddedDocuments: async (_t, ids) => { combat.combatants = combat.combatants.filter(c => !ids.includes(c.id)); },
    delete: async () => {} };
  return combat;
}

{
  const inCombat = tokenDoc("inCombat"), elsewhere = tokenDoc("elsewhere"), foeToken = tokenDoc("foe", -1);
  const pc = actor("pc", [inCombat, elsewhere]);
  const foe = actor("foe", [foeToken]);
  const combat = combatOf([{ id: "c1", actor: pc, token: inCombat }, { id: "c2", actor: foe, token: foeToken }]);
  await party.departActors([pc], { combat });
  eq([inCombat.hidden, elsewhere.hidden, foeToken.hidden], [true, false, false], "only the departing combatant's token is hidden");
  eq(combat.combatants.map(c => c.id), ["c2"], "the departing combatant leaves the combat");
}
{
  const a = tokenDoc("a"), b = tokenDoc("b");
  await party.departActors([actor("pc", [a, b])], { combat: null });
  eq([a.hidden, b.hidden], [true, true], "with no combat, the actor's active tokens are hidden");
}

console.log(`Depart tokens: ${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);

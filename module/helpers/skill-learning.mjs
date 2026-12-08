// Resolve the Item payloads a Magatama teaches from persisted compendiums first.
// The browser importer creates world.smt-skills, not data-local JSON; reading its
// index and documents on demand also works after a reload or a later re-import.
import { buildSkillItems, loadSkillStats, skillKey } from "./skill-compendium.mjs";

// Copy mechanics, not the pack document's identity, folder or permissions. The
// source object is cloned so two learners never share mutable system/effect data.
function ownedSkillPayload(source) {
  const payload = { name: source.name, type: "skill", system: source.system };
  for (const key of ["img", "flags"]) {
    if (source[key] !== undefined) payload[key] = source[key];
  }
  if (source.effects) {
    payload.effects = source.effects.map(({ _id, _stats, ...effect }) => effect);
  }
  return structuredClone(payload);
}

export async function resolveSkillItems(names) {
  if (!names.length) return { items: [], unknown: [] };
  const wanted = new Set(names.map(skillKey));
  const resolved = new Map();
  // A published Item pack can replace the importer. Prefer the user's imported
  // world pack, then use stable collection order rather than sidebar order.
  const packs = [...(globalThis.game?.packs?.values() ?? [])]
    .filter(pack => pack.documentName === "Item" && pack.visible !== false)
    .sort((a, b) => Number(b.collection === "world.smt-skills")
      - Number(a.collection === "world.smt-skills")
      || a.collection.localeCompare(b.collection));

  for (const pack of packs) {
    if (resolved.size === wanted.size) break;
    const index = await pack.getIndex({ fields: ["type"] });
    for (const row of index.values()) {
      const key = skillKey(row.name);
      if (row.type !== "skill" || !wanted.has(key) || resolved.has(key)) continue;
      // get() is only a local cache lookup. getDocument() loads the persisted
      // document, including its full system fields and embedded effects.
      const document = await pack.getDocument(row._id);
      const source = document?.toObject();
      if (!source || source.type !== "skill" || skillKey(source.name) !== key) {
        throw new Error(`smt-rpg | invalid skill document ${pack.collection}.${row._id}`);
      }
      resolved.set(key, ownedSkillPayload(source));
    }
  }

  // A table without a rulebook import can author the same mechanics in its
  // Items directory. Only copy documents this learner is allowed to inspect.
  if (resolved.size < wanted.size) {
    const worldSkills = [...(globalThis.game?.items?.values() ?? [])]
      .filter(item => item.type === "skill" && wanted.has(skillKey(item.name))
        && item.testUserPermission(game.user, "OBSERVER"))
      .sort((a, b) => a.id.localeCompare(b.id));
    for (const document of worldSkills) {
      const key = skillKey(document.name);
      if (!resolved.has(key)) resolved.set(key, ownedSkillPayload(document.toObject()));
    }
  }

  // Missing entries retain the CLI/stat-block fallback; a pack read error is
  // deliberately not caught and must not be mislabeled as an unknown skill.
  const missing = names.filter(name => !resolved.has(skillKey(name)));
  if (missing.length) {
    await loadSkillStats();
    for (const item of buildSkillItems(missing).items) resolved.set(skillKey(item.name), item);
  }

  const items = [];
  const unknown = [];
  for (const name of names) {
    const item = resolved.get(skillKey(name));
    if (item) items.push({ ...structuredClone(item), name });
    else unknown.push(name);
  }
  return { items, unknown };
}

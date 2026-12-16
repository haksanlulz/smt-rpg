// Foundry refuses a write that a hook vetoes by resolving without changing anything,
// not by throwing. Code that charges for, consumes or claims something must know the
// write landed, so these helpers read the document back and throw SMT.Write.Refused
// when it did not. Callers pass the values the document will hold: a value the data
// model clamps (HP above max) reads back clamped and counts as refused.

// A "-=" or "==" key ends its path: its value is the whole deleted or replacement value.
const isOperator = key => /^(-=|==)/.test(key.split(".").at(-1));
function flatten(value, prefix = "", out = {}) {
  for (const [key, inner] of Object.entries(value ?? {})) {
    const path = prefix ? `${prefix}.${key}` : key;
    if (!isOperator(key) && inner && typeof inner === "object" && !Array.isArray(inner) && Object.keys(inner).length) flatten(inner, path, out);
    else out[path] = inner;
  }
  return out;
}
// v14 deletes a key with the `_del` operator and deprecates "-=key"; v13 has only "-=key".
const isDeletion = value => globalThis._del !== undefined && value === globalThis._del;
export function deletion(path) {
  if (globalThis._del !== undefined) return { [path]: globalThis._del };
  const parts = path.split(".");
  return { [[...parts.slice(0, -1), `-=${parts.at(-1)}`].join(".")]: null };
}
// setFlag merges an object into the stored one, so keys the new value leaves out stay.
// This replaces it: v14's ForcedReplacement, or a "==key" where that does not exist.
export function setFlagReplacing(doc, scope, key, value) {
  const Forced = globalThis.foundry?.data?.operators?.ForcedReplacement;
  if (Forced?.create) return doc.setFlag(scope, key, Forced.create(value));
  return doc.setFlag(scope, `==${key}`, value);
}
export const readPath = (doc, path) => path.split(".").reduce((value, part) => value?.[part], doc);
// Deep equality that ignores object key order (Foundry's merge keeps the stored order)
// but not array order.
function same(a, b) {
  if (a === b) return true;
  if (typeof a !== "object" || typeof b !== "object" || a === null || b === null) return false;
  if (Array.isArray(a) !== Array.isArray(b)) return false;
  if (Array.isArray(a)) return a.length === b.length && a.every((value, i) => same(value, b[i]));
  const keys = Object.keys(a).filter(key => a[key] !== undefined);
  const others = Object.keys(b).filter(key => b[key] !== undefined);
  return keys.length === others.length && keys.every(key => same(a[key], b[key]));
}

// Every path of `update` holds its value on `doc`. Keys like "-=x" (deletions) and
// "==x" (forced replacement) are checked for absence and for the replaced value.
export function landed(doc, update) {
  return Object.entries(flatten(update)).every(([path, value]) => {
    const parts = path.split(".");
    const last = parts.at(-1);
    if (last.startsWith("-=")) return readPath(doc, [...parts.slice(0, -1), last.slice(2)].join(".")) === undefined;
    if (last.startsWith("==")) return same(readPath(doc, [...parts.slice(0, -1), last.slice(2)].join(".")), value);
    if (isDeletion(value)) return readPath(doc, path) === undefined;
    return same(readPath(doc, path), value);
  });
}

export async function checkedUpdate(doc, update, options = {}) {
  await doc.update(update, options);
  if (!landed(doc, update)) throw new WriteRefused(doc.uuid ?? doc.id ?? "");
  return doc;
}

// For an update whose parts only make sense together (a benefit and its receipt, a
// payment and its record): when part of it lands and part does not, the landed part is
// put back before the error is rethrown, so a retry starts from the state before.
// An update that landed whole but reported an error is left alone.
export async function checkedUpdateOrRestore(doc, update, options = {}) {
  const paths = Object.keys(flatten(update)).filter(path => !isOperator(path));
  const prior = Object.fromEntries(paths.map(path => [path, structuredClone(readPath(doc._source ?? doc, path) ?? null)]));
  try { return await checkedUpdate(doc, update, options); }
  catch (error) {
    if (!landed(doc, update)) {
      const values = flatten(update);
      const back = Object.fromEntries(paths
        .filter(path => same(readPath(doc, path), values[path]) && !same(readPath(doc, path) ?? null, prior[path]))
        .map(path => [path, prior[path]]));
      if (Object.keys(back).length) await checkedUpdate(doc, back).catch(undo => console.error("smt-rpg | partial write rollback", undo));
    }
    throw error;
  }
}

// setFlag merges an object value into the stored one, so the keys it left alone are
// not compared: only what it set must read back.
export async function checkedSetFlag(doc, scope, key, value) {
  await doc.setFlag(scope, key, value);
  const stored = doc.getFlag(scope, key);
  const set = value && typeof value === "object" && !Array.isArray(value) && Object.keys(value).length
    ? stored && typeof stored === "object" && landed(stored, value)
    : same(stored, value);
  if (!set) throw new WriteRefused(`${doc.uuid ?? doc.id ?? ""} flag ${key}`);
  return doc;
}

export async function checkedUnsetFlag(doc, scope, key) {
  await doc.unsetFlag(scope, key);
  if (doc.getFlag(scope, key) !== undefined) throw new WriteRefused(`${doc.uuid ?? doc.id ?? ""} flag ${key}`);
  return doc;
}

// All of `data` must be created; a partial result is deleted again before throwing.
export async function checkedCreate(parent, type, data, options = {}) {
  const created = (await parent.createEmbeddedDocuments(type, data, options)) ?? [];
  if (created.length !== data.length) {
    if (created.length) await parent.deleteEmbeddedDocuments(type, created.map(d => d.id)).catch(() => {});
    throw new WriteRefused(`${type} create`);
  }
  return created;
}

const collectionOf = (parent, type) => parent[CONFIG?.[type]?.documentClass?.metadata?.collection ?? ""]
  ?? parent[{ Item: "items", ActiveEffect: "effects", Token: "tokens", Combatant: "combatants" }[type]];

// Each row of `updates` ({ _id, ...changes }) must read back on its document.
export async function checkedUpdateEmbedded(parent, type, updates, options = {}) {
  if (!updates.length) return [];
  await parent.updateEmbeddedDocuments(type, updates, options);
  const collection = collectionOf(parent, type);
  const missed = updates.filter(({ _id, ...changes }) => {
    const doc = collection?.get?.(_id) ?? (Array.isArray(collection) ? collection.find(d => d.id === _id) : null);
    return !doc || !landed(doc, changes);
  });
  if (missed.length) throw new WriteRefused(`${type} update ${missed.map(row => row._id).join(", ")}`);
  return updates;
}

export async function checkedDelete(parent, type, ids, options = {}) {
  if (!ids.length) return [];
  await parent.deleteEmbeddedDocuments(type, ids, options);
  const collection = collectionOf(parent, type);
  const left = ids.filter(id => collection?.get?.(id) ?? (Array.isArray(collection) ? collection.find(d => d.id === id) : null));
  if (left.length) throw new WriteRefused(`${type} delete`);
  return ids;
}

// Declared last: class bodies are scanned to the end of the file.
export class WriteRefused extends Error {
  constructor(what = "") { super("SMT.Write.Refused"); this.what = what; }
}

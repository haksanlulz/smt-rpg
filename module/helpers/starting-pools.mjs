// A new actor's HP and MP start at their derived maxima unless its data gives a
// current value (an import, a duplicate, a compendium copy).
const given = (data, key) => {
  if (Object.hasOwn(data ?? {}, `system.${key}.value`)) return true;
  const pool = data?.system?.[key];
  return !!pool && typeof pool === "object" && pool.value !== undefined;
};

export function startingPools(data, system) {
  const out = {};
  for (const key of ["hp", "mp"]) {
    const max = Number(system?.[key]?.max);
    if (!given(data, key) && Number.isFinite(max) && max > 0) out[`system.${key}.value`] = max;
  }
  return out;
}

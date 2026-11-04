// Browser imports persist their metadata in the world. The optional CLI path
// fills only an empty setting, so loading a client never overwrites GM edits.
export async function loadCharacterOptions() {
  const current = game.settings.get("smt-rpg", "characterOptions") ?? {};
  if (Object.keys(current).length || !game.user.isGM) return current;
  try {
    const response = await fetch("systems/smt-rpg/data-local/character-options.json");
    if (!response.ok) return current;
    const payload = await response.json();
    const data = payload.options ?? payload;
    if (!data?.subclasses || !Array.isArray(data.extraSkills) || !Array.isArray(data.starterDemons)) return current;
    await game.settings.set("smt-rpg", "characterOptions", data);
    return data;
  } catch { return current; }
}

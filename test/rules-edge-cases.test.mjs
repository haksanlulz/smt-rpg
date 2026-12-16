// Rewards, Fate, shop services, zones and the Kagutsuchi track: the cases where a rule
// held for the usual input and failed at an edge.
// `node test/rules-edge-cases.test.mjs` (exit 0 pass, 1 fail).
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { SMT } from "../module/config.mjs";

globalThis.CONFIG = { SMT };
Math.clamp ??= (x, a, b) => Math.max(a, Math.min(b, x));
let settings = { partyState: { memberIds: [] } };
const posted = [];
globalThis.game = { user: { isGM: true, isActiveGM: true }, actors: new Map(), packs: new Map(), messages: [],
  settings: { get: (_s, key) => settings[key], set: async (_s, key, value) => { settings[key] = structuredClone(value); } },
  i18n: { localize: k => k, format: (k, d) => `${k}:${JSON.stringify(d ?? {})}` } };
globalThis.ui = { notifications: { warn() {}, info() {} } };
globalThis.foundry = { CONST: { TOKEN_DISPOSITIONS: { SECRET: -2, HOSTILE: -1, NEUTRAL: 0, FRIENDLY: 1 } },
  utils: { escapeHTML: s => String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;"),
    randomID: () => Math.random().toString(36).slice(2, 10) } };
globalThis.ChatMessage = { getSpeaker: () => ({}), create: async data => { posted.push(data); return data; } };
const read = p => readFileSync(new URL(p, import.meta.url), "utf8");

let passed = 0, failed = 0;
async function check(name, fn) {
  try { await fn(); passed++; } catch (error) { failed++; console.error("FAIL", name, "\n ", error.message); }
}

const rewards = await import("../module/helpers/rewards.mjs");
const fate = await import("../module/helpers/fate.mjs");
const shop = await import("../module/helpers/shop-services.mjs");
const zones = await import("../module/helpers/zones.mjs");

// --- rewards ------------------------------------------------------------------------
function foe({ id, hp = 0, death = false, defeated = false, boss = false, printed = false, level = 10 }) {
  const flags = printed ? { sourceStatblock: { name: id, boss: true } } : {};
  const actor = { id, name: id, type: "demon", hasPlayerOwner: false,
    system: { hp: { value: hp }, deathAilment: death, isBoss: boss, level, drops: { exp: 50, macca: 20 } },
    flags: { "smt-rpg": flags }, getFlag: (_s, k) => flags[k] };
  return { id: `c-${id}`, uuid: `Combat.x.Combatant.c-${id}`, actor, isDefeated: defeated, token: { disposition: -1 } };
}
await check("p.63 a foe that has the Death ailment is paid for, as it ends the fight", () => {
  const foes = rewards.harvestFoes({ combatants: [foe({ id: "dead", hp: 12, death: true }), foe({ id: "up", hp: 12 })] });
  assert.deepEqual(foes.map(f => f.actorId), ["dead"]);
});
await check("p.123 a harvested printed boss adds no assigned-boss bonus; an assigned boss does", () => {
  const [printed, assigned] = rewards.harvestFoes({ combatants: [
    foe({ id: "printed", boss: true, printed: true }), foe({ id: "assigned", boss: true })] });
  assert.equal(rewards.assignedBossBonus(printed), 0);
  assert.equal(rewards.assignedBossBonus(assigned), SMT.bossRewardPerLevel * 10);
});
await check("p.34 Gear an all-fiend party cannot hold is set down on the ground", () => {
  const loot = [{ type: "gear", name: "Sword" }, { type: "consumable", name: "Medicine" }];
  const { holders, loot: held, ground } = rewards.lootStash([{ id: "a", type: "fiend" }], loot);
  assert.deepEqual(holders.map(h => h.id), ["a"]);
  assert.deepEqual(held.map(i => i.name), ["Medicine"]);
  assert.deepEqual(ground.map(i => i.name), ["Sword"]);
  const human = rewards.lootStash([{ id: "a", type: "fiend" }, { id: "b", type: "human" }], loot);
  assert.deepEqual([human.holders[0].id, human.ground.length], ["b", 0]);
});
await check("the reward card names the Gear that was set down", () => {
  assert.match(read("../templates/chat/reward-result.hbs"), /groundItems/);
  assert.ok(JSON.parse(read("../lang/en.json"))["SMT.Rewards.LootGround"]);
});

await check("pp.224-225 Ose Hallel and Flauros Hallel pay 0 EXP and macca in a fight with Baal Avatar", () => {
  const named = (id, name, hp = 0) => { const c = foe({ id, hp }); c.actor.name = name; return c; };
  const tally = combatants => rewards.tallyFoeRewards(rewards.harvestFoes({ combatants }), 10);
  for (const baalHp of [0, 500]) {
    const result = tally([named("baal", "Baal Avatar", baalHp), named("ose", "Ose Hallel"), named("flauros", "Flauros Hallel"), named("pixie", "Pixie")]);
    const paid = Object.fromEntries(result.breakdown.map(row => [row.name, [row.exp, row.macca]]));
    assert.deepEqual(paid["Ose Hallel"], [0, 0]);
    assert.deepEqual(paid["Flauros Hallel"], [0, 0]);
    assert.notDeepEqual(paid["Pixie"], [0, 0]);
  }
  const alone = tally([named("ose", "Ose Hallel"), named("flauros", "Flauros Hallel")]);
  assert.ok(alone.breakdown.every(row => row.exp > 0 && row.macca > 0), "without Baal Avatar they keep their rewards");
  const numbered = tally([named("baal", "Baal Avatar 1"), named("ose", "Ose Hallel 2")]);
  assert.deepEqual(numbered.breakdown.find(row => row.name === "Ose Hallel 2").exp, 0);
});

// --- Fate -----------------------------------------------------------------------------
await check("p.123 two minions spending one boss's last Fate Point: only one spend lands", async () => {
  const boss = { uuid: "Actor.boss", system: { fatePoints: { value: SMT.fate.cost } },
    async update(changes) { await new Promise(r => setTimeout(r, 5)); boss.system.fatePoints.value = changes["system.fatePoints.value"]; } };
  const warned = [], warn = ui.notifications.warn;
  ui.notifications.warn = m => warned.push(m);
  try {
    const results = await Promise.all([fate.spendFate(boss), fate.spendFate(boss)]);
    assert.deepEqual(results.sort(), [false, true]);
  } finally { ui.notifications.warn = warn; }
  assert.equal(boss.system.fatePoints.value, 0, "never below zero");
  assert.equal(warned.length, 1, "the refused spend says why");
  assert.match(warned[0], /SMT\.FateNoneLeft/);
});
await check("every Fate debit goes through the shared spend", () => {
  for (const file of ["../module/helpers/fate.mjs", "../module/helpers/combat.mjs", "../module/helpers/combat-sequence.mjs"]) {
    assert.doesNotMatch(read(file), /fatePoints\.value"\s*:\s*payer\.system\.fatePoints\.value\s*-/, file);
  }
});
await check("p.123 a fallen boss pays for no minion: 0 HP, Defeated or Death", () => {
  const minion = { id: "m", type: "demon", system: { isBoss: false } };
  const bossWith = (system, isDefeated = false) => ({ actor: { id: "b", type: "npc", hasPlayerOwner: false,
    system: { isBoss: true, fatePoints: { value: 5 }, hp: { value: 10 }, deathAilment: false, ...system } }, isDefeated, token: { disposition: -1 } });
  const row = { actor: minion, token: { disposition: -1 } };
  assert.equal(fate.minionBossFor(minion, [row, bossWith({})])?.id, "b");
  assert.equal(fate.minionBossFor(minion, [row, bossWith({ hp: { value: 0 } })]), null);
  assert.equal(fate.minionBossFor(minion, [row, bossWith({}, true)]), null);
  assert.equal(fate.minionBossFor(minion, [row, bossWith({ deathAilment: true })]), null);
});

// --- shop services ----------------------------------------------------------------
await check("pp.119-120 a repeatable skill is relearned only once a recorded copy is discarded", () => {
  for (const name of SMT.creation.repeatableSkills) {
    const actor = copies => ({ system: { level: 5 }, items: [{ type: "skill", name }],
      getFlag: () => ({ name, data: { type: "skill", name }, copies }) });
    assert.equal(shop.relearnRefusal(actor(2)), null, `${name}: one of two recorded copies discarded`);
    assert.equal(shop.relearnRefusal(actor(1)), "SMT.Warnings.SkillKnown", `${name}: the one recorded copy is still known`);
  }
  const other = { system: { level: 5 }, items: [{ type: "skill", name: "Agi" }], getFlag: () => ({ name: "Agi", data: { type: "skill" } }) };
  assert.equal(shop.relearnRefusal(other), "SMT.Warnings.SkillKnown");
});

// The Table Rulings menu sends a user to RULINGS.md, so an installed release carries it.
await check("the release archive ships RULINGS.md, which the rulings menu cites", async () => {
  const { readFileSync, existsSync } = await import("node:fs");
  const root = new URL("../", import.meta.url);
  const release = readFileSync(new URL(".github/workflows/release.yml", root), "utf8");
  const archive = release.match(/git archive[^\n]*\n\s*([^\n]+)/)?.[1] ?? "";
  assert.ok(existsSync(new URL("RULINGS.md", root)));
  assert.match(archive, /(^|\s)RULINGS\.md(\s|$)/);
});
// --- zones ------------------------------------------------------------------------
const darkBehavior = { type: "darkZone", disabled: false };
function partyToken(id, actor) { return { uuid: `Scene.s.Token.${id}`, actor, regions: new Set() }; }
function luckActor(id, roll) {
  return { id, uuid: `Actor.${id}`, name: id, type: "human", system: { luckTN: 30 }, items: [], effects: [],
    rolls: 0, async rollPercentile() { this.rolls++; await new Promise(r => setTimeout(r, 2)); return { result: roll, isSuccess: roll <= 30, isCritical: false, isFumble: false }; } };
}
function darkRegion(tokens) {
  const flags = {};
  return { uuid: "Scene.s.Region.dark", behaviors: [darkBehavior], tokens: new Set(tokens),
    getFlag: (_s, k) => flags[k], setFlag: async (_s, k, v) => { flags[k] = v; } };
}
await check("p.240 the party entering a dark zone together checks Luck once", async () => {
  const a = luckActor("a", 10), b = luckActor("b", 90);
  game.actors = new Map([["a", a], ["b", b]]); settings.partyState = { memberIds: ["a", "b"] };
  const ta = partyToken("ta", a), tb = partyToken("tb", b);
  const region = darkRegion([ta, tb]);
  posted.length = 0;
  await Promise.all([zones.onDarkZoneEntered(region, ta), zones.onDarkZoneEntered(region, tb)]);
  assert.equal(a.rolls + b.rolls, 2, "one roll per member, from one entry");
  assert.equal(posted.filter(m => /SMT\.Zone\.DarkCheck/.test(m.content)).length, 1);
  // A member who steps out and back while the others stay does not re-roll.
  region.tokens.delete(tb); await zones.onDarkZoneExited(region, tb);
  region.tokens.add(tb); await zones.onDarkZoneEntered(region, tb);
  assert.equal(a.rolls + b.rolls, 2);
  // The whole party leaves and comes back: a new entry.
  region.tokens.clear(); await zones.onDarkZoneExited(region, ta); await zones.onDarkZoneExited(region, tb);
  assert.deepEqual(region.getFlag("smt-rpg", "partyInside"), [], "the stored record empties as the party leaves");
  region.tokens.add(ta); await zones.onDarkZoneEntered(region, ta);
  assert.equal(a.rolls + b.rolls, 4);
});
// Two dark-zone behaviors on one region each report the same entry.
await check("p.240 one entry reported twice for a lone member checks Luck once", async () => {
  const a = luckActor("solo", 10);
  game.actors = new Map([["solo", a]]); settings.partyState = { memberIds: ["solo"] };
  const ta = partyToken("tsolo", a);
  const region = darkRegion([ta]); region.uuid = "Scene.s.Region.dark-solo";
  await zones.onDarkZoneEntered(region, ta);
  await zones.onDarkZoneEntered(region, ta);
  assert.equal(a.rolls, 1);
});
await check("p.240 a token that is not in the party makes no dark-zone check", async () => {
  const stranger = luckActor("x", 10), a = luckActor("a", 10);
  game.actors = new Map([["a", a], ["x", stranger]]); settings.partyState = { memberIds: ["a"] };
  const region = darkRegion([partyToken("tx", stranger)]);
  assert.equal(await zones.onDarkZoneEntered(region, partyToken("tx", stranger)), null);
  assert.equal(stranger.rolls + a.rolls, 0);
});
await check("dark zones listen for every token entry and exit event", () => {
  const src = read("../module/helpers/zones.mjs");
  assert.match(src, /REGION_EVENTS\.TOKEN_ENTER/);
  assert.match(src, /REGION_EVENTS\.TOKEN_EXIT/);
  assert.doesNotMatch(src, /TOKEN_MOVE_IN/);
});
await check("p.240 one actor with two tokens in a damage zone loses HP once", () => {
  const a = { id: "a", uuid: "Actor.a" };
  const zone = { behaviors: [{ type: "damageZone", disabled: false }] };
  const scene = { tokens: [{ actor: a, regions: [zone] }, { actor: a, regions: [zone] }] };
  assert.equal(zones.partyActorsInZone([a], zones.ZONE_TYPES.damage, [scene]).length, 1);
});
await check("damage-zone notices HTML-encode the character's name", async () => {
  const actor = { id: "v", uuid: "Actor.v", name: "<img src=x onerror=alert(1)>", type: "human",
    system: { hp: { value: 50, max: 50 }, categoryAffinities: { ailment: "null" } }, async update(c) { actor.system.hp.value = c["system.hp.value"]; } };
  game.actors = new Map([["v", actor]]); settings.partyState = { memberIds: ["v"] };
  game.scenes = { active: { tokens: [{ actor, regions: [{ behaviors: [{ type: "damageZone", disabled: false }] }] }] } };
  posted.length = 0;
  try { await zones.applyDamageZonePhase({}); } finally { game.scenes = undefined; }
  assert.equal(actor.system.hp.value, 45);
  assert.ok(posted.length && posted.every(m => !m.content.includes("<img")), "no raw markup in the notice");
});
await check("p.66 / p.240 each Kagutsuchi phase drains poison, then charges the damage zone, in order", () => {
  const src = read("../module/helpers/kagutsuchi.mjs");
  const body = src.slice(src.indexOf("export async function advanceKagutsuchi"));
  const loop = body.slice(body.indexOf("for (let i = 1; i <= moved"));
  const poison = loop.indexOf("applyPoisonDrain"), zone = loop.indexOf("applyDamageZonePhase");
  assert.ok(poison > 0 && zone > poison, "both inside the per-phase loop, poison first");
  assert.equal((body.match(/applyPoisonDrain\(/g) ?? []).length, 1, "no separate poison pass before the phases");
});

// --- trade and gift Gear to a fiend -------------------------------------------------
const talk = await import("../module/helpers/negotiation.mjs");
await check("p.34 Gear handed to a fiend in a trade is set down where it stands", async () => {
  const flags = {};
  const scene = { getFlag: (_s, k) => flags[k], setFlag: async (_s, k, v) => { flags[k] = structuredClone(v); } };
  const fiend = { name: "Fiend", type: "fiend", token: { parent: scene, x: 100, y: 200 }, items: [],
    createEmbeddedDocuments: async () => { throw new Error("a fiend cannot hold gear"); } };
  const source = { toObject: () => ({ name: "Sword", type: "gear", system: { equipped: true } }) };
  assert.equal(await talk.grantTalkItem(fiend, "Sword", 1, source), "setDown");
  assert.deepEqual(flags.droppedItems.map(r => [r.itemData.name, r.itemData.system.equipped, r.x, r.y]), [["Sword", false, 100, 200]]);
});

// --- a cancelled attack's commit ---------------------------------------------------
await check("a cancelled attack check cannot be committed afterwards", () => {
  const src = read("../module/helpers/combat-sequence.mjs");
  const finalize = src.slice(src.indexOf("export async function finalizeAttackCheck"), src.indexOf("export async function finalizeAttackCheck") + 600);
  assert.match(finalize, /data\.cancelled/);
  const cancel = src.slice(src.indexOf("export async function cancelPendingAttack"));
  assert.match(cancel, /cancelled: true[^;]{0,80}finalizing: null/);
  assert.match(src, /check\?\.deferred && !check\.cancelled/);
});

// Foundry expands dotted keys into nested objects; a key that is also the prefix of
// another ("SMT.Fate" and "SMT.Fate.NoneLeft") makes the expansion fail, and every
// system string then shows as its raw key.
await check("no lang key is the prefix of another", () => {
  const keys = Object.keys(JSON.parse(read("../lang/en.json")));
  const all = new Set(keys);
  const clashes = keys.filter(key => key.split(".").some((_, i, parts) => i > 0 && all.has(parts.slice(0, i).join("."))));
  assert.deepEqual(clashes, []);
});

console.log(`rules-edge-cases: ${passed} passed, ${failed} failed`);
if (failed) process.exitCode = 1;

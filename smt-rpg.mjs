import { SMT } from "./module/config.mjs";
import SMTActor from "./module/documents/actor.mjs";
import SMTItem from "./module/documents/item.mjs";
import SMTCombat from "./module/documents/combat.mjs";
import SMTTokenDocument from "./module/documents/token.mjs";
import { configureTacticalScene } from "./module/helpers/tactical-grid.mjs";
import FiendData from "./module/data/fiend-data.mjs";
import DemonData from "./module/data/demon-data.mjs";
import HumanData from "./module/data/human-data.mjs";
import NPCData from "./module/data/npc-data.mjs";
import SkillData from "./module/data/skill-data.mjs";
import MagatamaData from "./module/data/magatama-data.mjs";
import GearData from "./module/data/gear-data.mjs";
import ConsumableData from "./module/data/consumable-data.mjs";
import SMTActorSheet from "./module/sheets/actor-sheet.mjs";
import SMTNPCSheet from "./module/sheets/npc-sheet.mjs";
import SMTItemSheet from "./module/sheets/item-sheet.mjs";
import SMTImporterApp from "./module/importer/app.mjs";
import SMTRulingsApp from "./module/apps/rulings-app.mjs";
import { registerRulings } from "./module/helpers/rulings.mjs";
import { registerZoneBehaviors } from "./module/helpers/zones.mjs";
import { refreshFleeCards } from "./module/helpers/flee.mjs";
import { registerRelay, runRelayed, runRelayedSettled, isResponsibleClient } from "./module/helpers/socket.mjs";
import { relayFromControls, relayReachable } from "./module/helpers/chat-controls.mjs";
import { guardListener } from "./module/helpers/action-guard.mjs";
import {
  SETTING_ONBOARDED, ensureWorldPacks, needsOnboarding, showOnboarding, noticeEmptyPack
} from "./module/helpers/onboarding.mjs";

// Token-HUD ailment icons, keyed by CONFIG.SMT.ailments id (p.67-68). Mirror system.ailment; see syncAilmentStatus.
const AILMENT_ICONS = {
  death: "icons/svg/skull.svg",
  stone: "icons/svg/paralysis.svg",
  fly: "icons/svg/wing.svg",
  stun: "icons/svg/daze.svg",
  charm: "icons/svg/heal.svg",
  poison: "icons/svg/poison.svg",
  mute: "icons/svg/silenced.svg",
  restrain: "icons/svg/net.svg",
  freeze: "icons/svg/frozen.svg",
  sleep: "icons/svg/sleep.svg",
  panic: "icons/svg/stoned.svg",
  shock: "icons/svg/lightning.svg",
  curse: "icons/svg/terror.svg"
};

Hooks.once("init", () => {
  console.log("smt-rpg | Initializing Shin Megami Tensei: Tokyo Conception");

  CONFIG.SMT = SMT;
  // A player answers their own Fate prompt when the GM's client runs the roll (p.59).
  CONFIG.queries["smt-rpg.fateChoice"] = async data => (await import("./module/helpers/fate.mjs")).answerFateChoice(data);
  CONFIG.queries["smt-rpg.saveChoice"] = async data => (await import("./module/helpers/effects.mjs")).answerSaveChoice(data);
  CONFIG.queries["smt-rpg.halveDamage"] = async data => (await import("./module/helpers/damage-mitigation.mjs")).answerHalveDamage(data);
  CONFIG.queries["smt-rpg.levelEventChoice"] = async data => (await import("./module/helpers/level-events.mjs")).answerLevelEventChoice(data);
  for (const key of ["partyState", "levelEventLedger"]) {
    game.settings.register("smt-rpg", key, { scope: "world", config: false, type: Object, default: {} });
  }
  // An import can bring the optional Boss HP/MP List (pp.124-125): redraw listed bosses.
  // It also fills the demon and Magatama packs, so every client reloads those caches.
  game.settings.register("smt-rpg", "characterOptions", { scope: "world", config: false, type: Object, default: {},
    onChange: async () => {
      const { bossListEnabled, refreshBossActors } = await import("./module/helpers/boss-list.mjs");
      if (bossListEnabled()) refreshBossActors();
      import("./module/helpers/compendium.mjs").then(m => m.loadDemonStats({ refresh: true }));
      import("./module/helpers/magatama-compendium.mjs").then(m => m.loadMagatamaStats({ refresh: true }));
    } });
  game.settings.register("smt-rpg", "dungeonMode", {
    name: "SMT.Kagutsuchi.DungeonMode", hint: "SMT.Kagutsuchi.DungeonModeHint",
    scope: "world", config: true, type: Boolean, default: false
  });
  for (const type of ["human", "fiend", "demon"]) {
    game.settings.register("smt-rpg", `${type}LevelEvents`, {
      name: `SMT.LevelEvent.${type}`, hint: "SMT.LevelEvent.SettingHint",
      scope: "world", config: true, type: Boolean, default: false
    });
  }
  game.settings.register("smt-rpg", "fixedPowerMode", {
    name: "SMT.Settings.FixedPower", hint: "SMT.Settings.FixedPowerHint",
    scope: "world", config: true, type: String, default: "none", choices: CONFIG.SMT.fixedPower.modes
  });
  game.settings.register("smt-rpg", "tacticalGrid", {
    name: "SMT.Grid.Setting", hint: "SMT.Grid.SettingHint",
    scope: "world", config: true, type: Boolean, default: false,
    onChange: enabled => { if (enabled) return configureTacticalScene(canvas.scene); }
  });
  game.settings.register("smt-rpg", "tacticalRangedSquares", {
    name: "SMT.Grid.RangedRange", hint: "SMT.Grid.RangedRangeHint",
    scope: "world", config: true, type: Number, default: 0
  });
  // Optional rules, group B: QuickStart (pp.35, 43) and PreConception (pp.269-270).
  game.settings.register("smt-rpg", "semiQuickStart", {
    name: "SMT.Optional.QuickStart.SemiSetting", hint: "SMT.Optional.QuickStart.SemiSettingHint",
    scope: "world", config: true, type: Boolean, default: false, requiresReload: true
  });
  game.settings.register("smt-rpg", "easingLevelRestrictions", {
    name: "SMT.Optional.QuickStart.EasingSetting", hint: "SMT.Optional.QuickStart.EasingSettingHint",
    scope: "world", config: true, type: Boolean, default: false
  });
  game.settings.register("smt-rpg", "preConceptionYen", {
    name: "SMT.Optional.PreConception.YenSetting", hint: "SMT.Optional.PreConception.YenSettingHint",
    scope: "world", config: true, type: Boolean, default: false, requiresReload: true
  });
  game.settings.register("smt-rpg", "preConceptionSkills", {
    name: "SMT.Optional.PreConception.SkillsSetting", hint: "SMT.Optional.PreConception.SkillsSettingHint",
    scope: "world", config: true, type: Boolean, default: false, requiresReload: true
  });
  // Optional rules: Gate Power guidelines (p.237, p.274) and the Boss HP/MP List (pp.124-125).
  game.settings.register("smt-rpg", "gatePower", {
    name: "SMT.Optional.GatePower.Setting", hint: "SMT.Optional.GatePower.SettingHint",
    scope: "world", config: true, type: Boolean, default: false
  });
  game.settings.register("smt-rpg", "bossList", {
    name: "SMT.Optional.BossList.Setting", hint: "SMT.Optional.BossList.SettingHint",
    scope: "world", config: true, type: Boolean, default: false,
    onChange: async () => (await import("./module/helpers/boss-list.mjs")).refreshBossActors()
  });
  // Optional rules, group A: Alignment (p.88) and Flavor (pp.24, 34-38, 56).
  game.settings.register("smt-rpg", "optionalAlignment", {
    name: "SMT.Optional.Alignment.Setting", hint: "SMT.Optional.Alignment.SettingHint",
    scope: "world", config: true, type: Boolean, default: false,
    onChange: () => { for (const app of foundry.applications.instances.values()) if (app.document?.documentName === "Actor") app.render(); }
  });
  game.settings.register("smt-rpg", "optionalFlavorTables", {
    name: "SMT.Optional.Flavor.TablesSetting", hint: "SMT.Optional.Flavor.TablesSettingHint",
    scope: "world", config: true, type: Boolean, default: false,
    onChange: () => { for (const app of foundry.applications.instances.values()) if (app.document?.documentName === "Actor") app.render(); }
  });
  game.settings.register("smt-rpg", "optionalDangerLevels", {
    name: "SMT.Optional.Flavor.DangerSetting", hint: "SMT.Optional.Flavor.DangerSettingHint",
    scope: "world", config: true, type: Boolean, default: false,
    onChange: () => ui.nav?.render()
  });
  game.settings.registerMenu("smt-rpg", "partyTools", {
    name: "SMT.Party.Title", label: "SMT.Party.Title", hint: "SMT.Party.Hint",
    icon: "fas fa-people-group", type: SMTPartyMenu, restricted: false
  });
  SMT.debug = false; // toggle: CONFIG.SMT.debug = true

  // Whether the first-launch importer prompt has been shown. Hidden from the settings
  // UI: it is bookkeeping, not a preference, and the importer has its own menu entry.
  game.settings.register("smt-rpg", SETTING_ONBOARDED, {
    scope: "world",
    config: false,
    type: Boolean,
    default: false
  });

  game.settings.register("smt-rpg", "targetingMode", {
    name: "SMT.Settings.TargetingMode",
    hint: "SMT.Settings.TargetingModeHint",
    scope: "world",
    config: true,
    type: String,
    default: "combat",
    choices: {
      combat: "SMT.Settings.TargetingCombat",
      scene: "SMT.Settings.TargetingScene"
    }
  });

  // Macca split model for combat-end rewards (p.48). EXP is always full per participant.
  game.settings.register("smt-rpg", "maccaDistribution", {
    name: "SMT.Settings.MaccaDistribution",
    hint: "SMT.Settings.MaccaDistributionHint",
    scope: "world",
    config: true,
    type: String,
    default: SMT.rewards.maccaDistributionDefault,
    choices: SMT.rewards.maccaDistributionModes
  });

  // The Kagutsuchi phase (p.56, p.301). World state the GM owns — p.56 says outside a
  // dungeon they "may decide the phase of Kagutsuchi as they please", so this is stored
  // and editable rather than derived from anything.
  game.settings.register("smt-rpg", "kagutsuchiPhase", {
    name: "SMT.Kagutsuchi.Phase",
    hint: "SMT.Kagutsuchi.PhaseHint",
    scope: "world",
    config: true,
    type: Number,
    default: 0,
    range: { min: 0, max: 15, step: 1 }
  });

  // p.301 advances the track "1 step per combat completed". The per-scene step is not
  // automated: Foundry has no concept of a scene in the book's sense (p.55: "scenes are
  // a unit of measurement all their own"), and advancing on a canvas scene change would
  // move the track every time the GM looked at a map.
  game.settings.register("smt-rpg", "advanceKagutsuchiOnCombat", {
    name: "SMT.Kagutsuchi.AutoAdvance",
    hint: "SMT.Kagutsuchi.AutoAdvanceHint",
    scope: "world",
    config: true,
    type: Boolean,
    default: true
  });

  // Homebrew extension of the round-clocked -karn barriers beyond combat.
  // Tetraja already persists by its printed p.101 one-nullified-hit lifetime.
  game.settings.register("smt-rpg", "barriersPersistAfterCombat", {
    name: "SMT.Settings.BarriersPersist",
    hint: "SMT.Settings.BarriersPersistHint",
    scope: "world",
    config: true,
    type: Boolean,
    default: false
  });

  // Auto-pay combat rewards on encounter end (p.46, p.48); off = manual via tracker control.
  game.settings.register("smt-rpg", "autoGrantRewards", {
    name: "SMT.Settings.AutoGrantRewards",
    hint: "SMT.Settings.AutoGrantRewardsHint",
    scope: "world",
    config: true,
    type: Boolean,
    default: true
  });

  // GM keybind opens the fusion dialog (p.79). Dynamic import keeps fusion.mjs out of init.
  game.keybindings.register("smt-rpg", "openFusion", {
    name: "SMT.Keybind.OpenFusion",
    hint: "SMT.Keybind.OpenFusionHint",
    editable: [{ key: "KeyF", modifiers: ["Control", "Shift"] }],
    restricted: true, // GM only
    onDown: () => {
      import("./module/helpers/fusion.mjs").then(m => m.openFusionDialog());
      return true;
    }
  });

  // GM keybind opens the demon compendium picker. Same dynamic-import pattern.
  game.keybindings.register("smt-rpg", "openDemonPicker", {
    name: "SMT.Keybind.OpenDemonPicker",
    hint: "SMT.Keybind.OpenDemonPickerHint",
    editable: [{ key: "KeyD", modifiers: ["Control", "Shift"] }],
    restricted: true, // GM only
    onDown: () => {
      import("./module/helpers/compendium.mjs").then(m => m.openDemonPicker());
      return true;
    }
  });

  // And the Magatama picker (p.42), the fiend-side equivalent.
  game.keybindings.register("smt-rpg", "openMagatamaPicker", {
    name: "SMT.Keybind.OpenMagatamaPicker",
    hint: "SMT.Keybind.OpenMagatamaPickerHint",
    editable: [{ key: "KeyM", modifiers: ["Control", "Shift"] }],
    restricted: true, // GM only
    onDown: () => {
      import("./module/helpers/magatama-compendium.mjs").then(m => m.openMagatamaPicker());
      return true;
    }
  });

  // The rulebook importer (1.0 ten-minute path): a settings-menu button so a new GM
  // can find it, plus a keybind. The class is a plain AppV2 the menu instantiates
  // natively; pdf.js itself stays lazy inside the app until an import actually runs.
  game.settings.registerMenu("smt-rpg", "importer", {
    name: "SMT.Importer.MenuName",
    label: "SMT.Importer.MenuLabel",
    hint: "SMT.Importer.MenuHint",
    icon: "fa-solid fa-file-import",
    restricted: true,
    type: SMTImporterApp
  });
  // Table rulings: where the book leaves a choice open (helpers/rulings.mjs, RULINGS.md).
  registerRulings(game.settings);
  game.settings.registerMenu("smt-rpg", "tableRulings", {
    name: "SMT.Rulings.Title",
    label: "SMT.Rulings.MenuLabel",
    hint: "SMT.Rulings.MenuHint",
    icon: "fa-solid fa-scale-balanced",
    restricted: true,
    type: SMTRulingsApp
  });
  // Scenario-scoped use budgets (p.96) have no automatic boundary — Fortune, Luck
  // Smiles and Once a Snake reset when the GM says the scenario ended and at no other
  // moment. A button is the honest interface for a rule the book hands to a person.
  game.settings.registerMenu("smt-rpg", "clearScenarioUses", {
    name: "SMT.ClearScenarioUses",
    label: "SMT.ClearScenarioUses",
    hint: "SMT.ClearScenarioUsesHint",
    icon: "fa-solid fa-rotate-left",
    restricted: true,
    type: SMTScenarioResetMenu
  });

  game.keybindings.register("smt-rpg", "openImporter", {
    name: "SMT.Importer.Keybind",
    hint: "SMT.Importer.KeybindHint",
    // Not Ctrl+Shift+I: that is DevTools in the Electron client, and AMD Adrenalin
    // additionally captures it globally on many machines. Rebindable per user in
    // Configure Controls either way.
    editable: [{ key: "KeyU", modifiers: ["Control", "Shift"] }],
    restricted: true, // GM only
    onDown: () => {
      new SMTImporterApp().render(true);
      return true;
    }
  });

  CONFIG.Actor.dataModels.fiend = FiendData;
  CONFIG.Actor.dataModels.demon = DemonData;
  CONFIG.Actor.dataModels.human = HumanData;
  CONFIG.Actor.dataModels.npc = NPCData;

  CONFIG.Item.dataModels.skill = SkillData;
  CONFIG.Item.dataModels.magatama = MagatamaData;
  CONFIG.Item.dataModels.gear = GearData;
  CONFIG.Item.dataModels.consumable = ConsumableData;
  // Damage zones and dark zones (p.240) as Scene Region behaviors.
  registerZoneBehaviors();

  CONFIG.Actor.documentClass = SMTActor;
  CONFIG.Item.documentClass = SMTItem;
  // SMTCombat adds the initiative tie-break die-off (p.63).
  CONFIG.Combat.documentClass = SMTCombat;
  CONFIG.Token.documentClass = SMTTokenDocument;

  // Mirror the system.json initiative formula (p.298) so runtime roll paths agree with it.
  if (game.system.initiative) {
    CONFIG.Combat.initiative = { formula: game.system.initiative, decimals: 0 };
  }

  _registerStatusEffects();

  foundry.documents.collections.Actors.unregisterSheet("core", foundry.appv1.sheets.ActorSheet);
  foundry.documents.collections.Actors.registerSheet("smt-rpg", SMTActorSheet, {
    types: ["fiend", "demon", "human"],
    makeDefault: true,
    label: "SMT.Sheet.Actor"
  });
  foundry.documents.collections.Actors.registerSheet("smt-rpg", SMTNPCSheet, {
    types: ["npc"],
    makeDefault: true,
    label: "SMT.Sheet.NPC"
  });

  foundry.documents.collections.Items.unregisterSheet("core", foundry.appv1.sheets.ItemSheet);
  foundry.documents.collections.Items.registerSheet("smt-rpg", SMTItemSheet, {
    makeDefault: true,
    label: "SMT.Sheet.Item"
  });

  CONFIG.Actor.trackableAttributes = {
    fiend: { bar: ["hp", "mp"], value: ["fatePoints"] },
    demon: { bar: ["hp", "mp"], value: ["fatePoints"] },
    human: { bar: ["hp", "mp"], value: ["fatePoints"] },
    npc: { bar: ["hp", "mp"], value: [] }
  };

  foundry.applications.handlebars.loadTemplates([
    "systems/smt-rpg/templates/actor/partials/stats.hbs",
    "systems/smt-rpg/templates/actor/partials/combat.hbs",
    "systems/smt-rpg/templates/actor/partials/skills.hbs",
    "systems/smt-rpg/templates/actor/partials/affinities.hbs",
    "systems/smt-rpg/templates/actor/partials/conditions.hbs",
    "systems/smt-rpg/templates/actor/partials/effects.hbs",
    "systems/smt-rpg/templates/actor/partials/boss-list.hbs",
    "systems/smt-rpg/templates/chat/percentile-roll.hbs",
    "systems/smt-rpg/templates/chat/power-roll.hbs",
    "systems/smt-rpg/templates/chat/auto-success.hbs",
    "systems/smt-rpg/templates/chat/damage-result.hbs",
    "systems/smt-rpg/templates/chat/attack-pending.hbs",
    "systems/smt-rpg/templates/chat/dodge-result.hbs",
    "systems/smt-rpg/templates/chat/ailment-result.hbs",
    "systems/smt-rpg/templates/chat/ailment-save.hbs",
    "systems/smt-rpg/templates/chat/item-use.hbs",
    "systems/smt-rpg/templates/chat/fusion-result.hbs",
    "systems/smt-rpg/templates/chat/negotiation.hbs",
    "systems/smt-rpg/templates/chat/reward-result.hbs",
    "systems/smt-rpg/templates/chat/counter-offer.hbs"
  ]);

  console.log("smt-rpg | System initialized");
});

// Register buff/stance/ailment statuses on the HUD, concatenating onto core defaults.
// Ailment ids reuse CONFIG.SMT.ailments keys; ids matching a core status override it in place.
function _registerStatusEffects() {
  const list = [...CONFIG.statusEffects];
  const indexById = new Map(list.map((s, i) => [s.id, i]));

  const upsert = (id, name, img) => {
    if (indexById.has(id)) {
      list[indexById.get(id)] = { ...list[indexById.get(id)], id, name, img };
    } else {
      indexById.set(id, list.length);
      list.push({ id, name, img });
    }
  };

  // Buff / debuff statuses (p.96).
  for (const def of Object.values(SMT.buffs)) upsert(def.statusId, def.label, def.icon);
  // Concentrate / Defend (p.64).
  for (const def of Object.values(SMT.actionEffects)) upsert(def.statusId, def.label, def.icon);
  // Ailment slot icons (p.67-68); overrides any core status sharing the id.
  for (const [id, label] of Object.entries(SMT.ailments)) {
    upsert(id, label, AILMENT_ICONS[id] ?? "icons/svg/aura.svg");
  }

  CONFIG.statusEffects = list;
}

// Preload the imported demon stat blocks and Magatama once the world is up. Both are
// absent by design in a fresh world (the importer builds them from the user's own
// rulebook PDF), so each logs and moves on rather than failing.
Hooks.once("ready", async () => {
  const { registerNegotiationHooks } = await import("./module/helpers/negotiation.mjs");
  registerNegotiationHooks();
  // The GM-proxy relay for remote play: player clicks on cross-permission buttons
  // are executed by the active GM's client. See helpers/socket.mjs for the payload rule.
  registerRelay();
  import("./module/helpers/compendium.mjs").then(m => m.loadDemonStats());
  import("./module/helpers/magatama-compendium.mjs").then(m => m.loadMagatamaStats());
  const { registerCombatSequenceControls, refreshSequenceControls } = await import("./module/helpers/combat-sequence.mjs");
  registerCombatSequenceControls();
  // Each recovery step logs its own failure, so the rest of the start still runs.
  try {
    await refreshSequenceControls();
  } catch (error) {
    console.error("smt-rpg | refreshing attack controls failed", error);
  }
  // An attack whose last card settled while the GM's client was away closes now.
  try {
    await _endSettledCombats();
  } catch (error) {
    console.error("smt-rpg | closing settled attacks failed", error);
  }

  // A world with no imported PDF signposts the importer. The packs exist from the first
  // launch so the sidebar is populated and named; a GM with nothing imported is told
  // once, with a button that opens the importer.
  await ensureWorldPacks();
  if (needsOnboarding({
    isGM: game.user.isGM,
    dismissed: game.settings.get("smt-rpg", SETTING_ONBOARDED),
    packs: game.packs.map(p => ({ collection: p.collection, count: p.index?.size ?? 0 }))
  })) await showOnboarding();
});

// Opening one of our own empty packs says how to fill it — Foundry's pack metadata has
// no description field, so this is the closest the API allows to putting the guidance
// on the pack, and it lands exactly where the confusion does.
Hooks.on("renderCompendium", (app) => noticeEmptyPack(app.collection));

// Optional danger levels (p.56): a coloured badge per scene in Scene Navigation.
Hooks.on("renderSceneNavigation", (_app, element) => {
  if (game.settings.get("smt-rpg", "optionalDangerLevels") !== true) return;
  import("./module/helpers/flavor.mjs").then(m => m.decorateSceneNavigation(element));
});
Hooks.on("updateScene", (_scene, changed) => {
  // Setting and clearing (a deletion key in v13, a deletion marker in v14) both land here.
  const flags = changed.flags?.["smt-rpg"] ?? {};
  if (Object.keys(flags).some(key => key.replace(/^-=/, "") === "dangerLevel")) ui.nav?.render();
});

// Chat message button handlers
Hooks.on("renderChatMessageHTML", (message, html) => {
  _bindAttackButtons(message, html);
  _showFateChange(message, html);
  _showCheckCancelled(message, html);
  _bindFateCheckButtons(message, html);
  _bindFateDamageButtons(message, html);
  _bindNegotiationButtons(message, html);
  _bindCounterButton(message, html);
  _bindFleeStrikeButtons(message, html);
  _bindNewEncounterButton(message, html);
});

// The New-phase check's encounter card opens the builder with the Estoma limit that held
// for the check (p.101, p.301). Only the GM builds encounters.
function _bindNewEncounterButton(message, html) {
  const data = message.getFlag("smt-rpg", "newEncounter");
  const btn = html.querySelector('[data-action="new-encounter"]');
  if (!data || !btn) return;
  if (!game.user.isGM) { btn.remove(); return; }
  btn.addEventListener("click", guardListener(async () => {
    const { showEncounterBuilder } = await import("./module/helpers/exploration-ui.mjs");
    await showEncounterBuilder({ minimumEncounterLevel: data.minimumEncounterLevel });
  }));
}

// p.70: a fumbled escape offers each enemy one basic strike. Only the GM takes them.
async function _bindFleeStrikeButtons(message, html) {
  const data = message.getFlag("smt-rpg", "fleeStrikes");
  if (!data) return;
  const { fleeOfferOpen } = await import("./module/helpers/flee.mjs");
  const open = fleeOfferOpen(data, game.combat);
  for (const btn of html.querySelectorAll('[data-action="flee-strike"]')) {
    const index = Number(btn.dataset.index);
    if (!open && !data.strikers?.[index]?.taken) btn.title = game.i18n.localize("SMT.Flee.StrikeExpired");
    if (!game.user.isGM || data.strikers?.[index]?.taken || !open) { btn.disabled = true; continue; }
    btn.addEventListener("click", guardListener(async (event) => {
      event.preventDefault();
      btn.disabled = true;
      const { takeFleeStrike } = await import("./module/helpers/flee.mjs");
      const strike = await takeFleeStrike(message, index);
      if (strike) return;
      // A refused click re-enables the button only while the offer is still open.
      const now = message.getFlag("smt-rpg", "fleeStrikes");
      const stillOpen = fleeOfferOpen(now, game.combat);
      btn.disabled = !!now?.strikers?.[index]?.taken || !stillOpen;
      if (!stillOpen) btn.title = game.i18n.localize("SMT.Flee.StrikeExpired");
    }));
  }
}

// Elect one responsible client so a hook that fires everywhere writes once: active GM if
// any is connected, else the lowest-id connected owner.
function _isResponsibleClient(actor) {
  return isResponsibleClient(actor);
}

// Lowest-id active GM, for a world-wide write (e.g. reward payout) that must run on one client
// even with several GMs connected.
// The client Foundry elects as active GM (role before id), the same one that settles
// rewards and receives relayed actions.
function _isResponsibleGM() {
  return game.users.activeGM?.isSelf === true;
}

// Toggling a buff/stance status from the token HUD makes a bare ActiveEffect (statuses only).
// Backfill one cast's worth of magnitude/changes so a HUD toggle matches casting once.
Hooks.on("createActiveEffect", async (effect, options, userId) => {
  if (game.user.id !== userId) return;
  const actor = effect.parent;
  if (!(actor instanceof Actor)) return;

  // A real cast already carries our flag + changes — leave it untouched.
  const flags = effect.flags?.["smt-rpg"];
  if (flags?.buff || flags?.concentrate || flags?.defend !== undefined) return;
  const { addChange, effectChanges, changeRows } = await import("./module/helpers/effects.mjs");
  if (changeRows(effect).length) return;

  const statusId = [...effect.statuses][0];
  if (!statusId) return;

  // Only buff/stance statuses backfill; ailments are mirrored from system.ailment and skipped.
  const buffKey = Object.keys(SMT.buffs).find(k => SMT.buffs[k].statusId === statusId);
  const isConcentrate = statusId === SMT.actionEffects.concentrate.statusId;
  const isDefend = statusId === SMT.actionEffects.defend.statusId;
  if (!buffKey && !isConcentrate && !isDefend) return;

  if (!(game.user.isGM || actor.canUserModify(game.user, "update"))) return;

  if (buffKey) {
    const def = SMT.buffs[buffKey];
    // One signed buffDie as an add change per axis; mirrors applyBuff's first-stack branch (p.96).
    const roll = await new Roll(SMT.buffDie).evaluate();
    const magnitude = (Number(roll.total) || 0) * def.sign;
    const changes = def.axes.map(axis => addChange(`system.buffs.${axis}`, magnitude));
    // not read back: fills in a status set from the token HUD; a refusal leaves the bare icon, unnamed and without a modifier
    await effect.update({
      name: `${game.i18n.localize(def.label)} ×1`,
      ...effectChanges(changes),
      "flags.smt-rpg.buff": { effect: buffKey, group: def.group, stacks: 1 }
    });
  } else if (isConcentrate) {
    const bonus = SMT.concentrate.bonusPct;
    // not read back: fills in a status set from the token HUD; a refusal leaves the bare icon, unnamed and without a modifier
    await effect.update({
      name: `${game.i18n.localize(SMT.actionEffects.concentrate.label)} +${bonus}%`,
      ...effectChanges([addChange("system.concentrate.amount", bonus)]),
      // Empty action: consumeConcentrate treats a falsy held action as "any" (p.64).
      "flags.smt-rpg.concentrate": { action: "" }
    });
  } else {
    const bonus = SMT.defend.dodgeBonus;
    // not read back: fills in a status set from the token HUD; a refusal leaves the bare icon, unnamed and without a modifier
    await effect.update({
      name: `${game.i18n.localize(SMT.actionEffects.defend.label)} +${bonus}%`,
      ...effectChanges([addChange("system.defend.amount", bonus)]),
      "flags.smt-rpg.defend": true
    });
  }
});

// Ailment automation: a new common ailment drops Concentrate (p.64), then re-mirror the HUD
// icons from system.ailment + death/curse flags. Idempotent; the HUD-to-slot direction is
// the effect hooks below _syncAilmentStatus.
Hooks.on("updateActor", async (actor, changed) => {
  const ailmentChanged = changed.system?.ailment !== undefined;
  const deathChanged = changed.system?.deathAilment !== undefined;
  const curseChanged = changed.system?.curseAilment !== undefined;
  if (!ailmentChanged && !deathChanged && !curseChanged) return;
  if (!_isResponsibleClient(actor)) return;

  const { dropConcentrateOnAilment, setupLostOnUpdate } = await import("./module/helpers/effects.mjs");

  if (setupLostOnUpdate(changed)) await dropConcentrateOnAilment(actor);

  await _syncAilmentStatus(actor);
});

// Combat ends once one side has all died (p.63), through the same ending as flight and
// negotiation. One elected GM decides, so several clients do not each delete it. An
// action released from flight (p.58) checks again.
Hooks.on("updateActor", async (actor, changed) => {
  const released = changed.flags?.["smt-rpg"]?.actionsInFlight !== undefined;
  if (changed.system?.deathAilment !== true && changed.system?.hp?.value === undefined && !released) return;
  if (!_isResponsibleGM()) return;
  const { endCombatIfDecided } = await import("./module/helpers/party.mjs");
  const fought = (game.combats?.contents ?? []).filter(combat => combat.started
    && combat.combatants.some(c => c.actor?.uuid === actor.uuid));
  for (const combat of fought) await endCombatIfDecided(combat);
});
Hooks.on("updateCombatant", async (combatant, changed) => {
  if (changed.defeated !== true || !_isResponsibleGM()) return;
  const { endCombatIfDecided } = await import("./module/helpers/party.mjs");
  await endCombatIfDecided(combatant.parent);
});
// A decided fight that waited for its last attack ends once that attack settles.
async function _endSettledCombats() {
  if (!_isResponsibleGM()) return;
  // An attack whose fight ended mid-resolution finishes once its cards settle.
  const { finishSettledSequences } = await import("./module/helpers/combat-sequence.mjs");
  await finishSettledSequences();
  const waiting = (game.combats?.contents ?? []).filter(c => c.started && c.getFlag("smt-rpg", "endWhenSettled"));
  if (!waiting.length) return;
  const { endCombatIfDecided } = await import("./module/helpers/party.mjs");
  for (const combat of waiting) await endCombatIfDecided(combat);
}
Hooks.on("updateChatMessage", () => _endSettledCombats());
Hooks.on("deleteChatMessage", () => _endSettledCombats());

// Mirror system.ailment + death/curse flags onto the HUD icons (p.67-68). One common-slot
// icon at a time; Death/Curse stack alongside. Removes stale ailment effects first.
async function _syncAilmentStatus(actor) {
  const ailmentIds = Object.keys(SMT.ailments);

  // Desired ids: the common slot plus any active special flags.
  const desired = new Set();
  const current = actor.system.ailment ?? "none";
  if (current !== "none") desired.add(current);
  if (actor.system.deathAilment) desired.add("death");
  if (actor.system.curseAilment) desired.add("curse");

  // Remove any owned ailment effect whose id is no longer desired.
  const stale = actor.effects.filter(e => {
    if (e.getFlag("smt-rpg", "ailment") === undefined) return false;
    return [...e.statuses].some(s => ailmentIds.includes(s) && !desired.has(s));
  });
  // not read back: icon mirror of system.ailment, which holds the state; rebuilt on every ailment change
  if (stale.length) await actor.deleteEmbeddedDocuments("ActiveEffect", stale.map(e => e.id), { smtAilmentMirror: true });

  // Add an icon for any desired ailment not already shown.
  const toCreate = [];
  for (const id of desired) {
    if (actor.effects.some(e => e.statuses.has(id))) continue;
    toCreate.push({
      name: game.i18n.localize(SMT.ailments[id] ?? id),
      img: AILMENT_ICONS[id] ?? "icons/svg/aura.svg",
      statuses: [id],
      flags: { "smt-rpg": { ailment: id } }
    });
  }
  // not read back: icon mirror of system.ailment, which holds the state; rebuilt on every ailment change
  if (toCreate.length) await actor.createEmbeddedDocuments("ActiveEffect", toCreate, { smtAilmentMirror: true });
}

// The other direction (p.67-68): an ailment icon toggled on the token HUD sets or clears
// the ailment itself. The HUD's own icon is replaced by the mirrored one, so the slot
// and the icons stay one state; a refused infliction (priority) leaves no icon behind.
Hooks.on("createActiveEffect", async (effect, options, userId) => {
  if (game.user.id !== userId || options?.smtAilmentMirror) return;
  const actor = effect.parent;
  if (!(actor instanceof Actor) || effect.getFlag("smt-rpg", "ailment") !== undefined) return;
  const { ailmentForStatus, ailmentStatusAdded } = await import("./module/helpers/ailment-status.mjs");
  const id = ailmentForStatus(effect.statuses);
  if (!id) return;
  // not read back: the HUD's own icon, replaced by the mirrored one; a refusal leaves a second icon and no other state
  await effect.delete({ smtAilmentMirror: true });
  if (!(await ailmentStatusAdded(actor, id))) await _syncAilmentStatus(actor);
});
Hooks.on("deleteActiveEffect", async (effect, options, userId) => {
  if (game.user.id !== userId || options?.smtAilmentMirror) return;
  const actor = effect.parent;
  if (!(actor instanceof Actor)) return;
  const { ailmentForStatus, ailmentStatusRemoved } = await import("./module/helpers/ailment-status.mjs");
  const id = ailmentForStatus(effect.statuses);
  if (id) await ailmentStatusRemoved(actor, id);
});

// Start-of-turn automation (p.64, p.66-68): expire Defend, then resolve the common ailment's
// start-of-turn effect. Defend clears first. Funnelled through the responsible client.
Hooks.on("updateCombat", async (combat, changed) => {
  if (!("turn" in changed || "round" in changed)) return;
  // Every client redraws its open free-strike cards when their round passes (p.70).
  if ("round" in changed) refreshFleeCards(combat.id);

  // A new round retires every round-scoped use budget (p.96's boss skills: Icy Death
  // may not go twice back to back). Done for the whole encounter by one elected GM,
  // because it is not the acting combatant's own bookkeeping.
  if ("round" in changed && game.user.isGM && _isResponsibleGM()) {
    const { expireBarriers } = await import("./module/helpers/effects.mjs");
    for (const combatant of combat.combatants) {
      await combatant.actor?.clearUseLimits("round");
      // Barriers whose "end of the next round" has passed (p.101). Derived data already
      // stops reading an expired one; this clears the token icon that would otherwise
      // keep advertising protection the ally no longer has.
      if (combatant.actor) await expireBarriers(combatant.actor, combat.round);
    }
  }

  // Panic on a turn that passed with no action (p.67): resolved for the combatant
  // whose turn just ended, before the next turn's automation.
  const previous = combat.previous?.combatantId ? combat.combatants.get(combat.previous.combatantId)?.actor : null;
  if (previous && _isResponsibleClient(previous)) {
    const { idlePanicCheck } = await import("./module/helpers/ailments.mjs");
    const { turnKey } = await import("./module/helpers/actions.mjs");
    const key = `${combat.id ?? "combat"}:${turnKey(combat.previous.round, combat.previous.turn)}`;
    if (idlePanicCheck(previous.system.ailment, previous.system.actionLedger, key) && previous.system.hp.value > 0) {
      const { resolvePanicAction } = await import("./module/helpers/effects.mjs");
      await resolvePanicAction(previous);
    }
  }

  const actor = combat.combatant?.actor;
  if (!actor) return;
  if (!_isResponsibleClient(actor)) return;
  const { clearDefend, clearDefenseless, processAilmentTurnStart } = await import("./module/helpers/effects.mjs");
  await clearDefend(actor);
  // Defenseless ends when the ambushed character's first turn arrives (p.71). Cleared
  // alongside Defend for the same reason: both are states that last "until you act".
  await clearDefenseless(actor);
  // Includes the optional start-of-turn save (p.69), offered to whoever controls the
  // character, before the ailment's own turn effects.
  await processAilmentTurnStart(actor);
});

// An ended combat's open free-strike cards redraw on every client, disabled (p.70).
Hooks.on("deleteCombat", combat => refreshFleeCards(combat.id));

// Encounter end: SMTCombat._preDelete has already settled optional rewards while
// its ledger could still be persisted. Clear temporary combat state afterward.
Hooks.on("deleteCombat", async (combat) => {
  if (!_isResponsibleGM()) return;

  // Attacks with nothing left to resolve stop holding their attackers.
  const { finishSequencesOfCombat } = await import("./module/helpers/combat-sequence.mjs");
  await finishSequencesOfCombat(combat);

  // A combat deleted before it started was never fought: it completes nothing and
  // earns no combat-end recovery. Its leftover pre-fight effects are still cleared.
  const fought = !!combat.started;

  // p.301: "Move 1 step on the Kagutsuchi Chart per combat completed." One elected GM
  // so several GM clients cannot each advance it.
  if (fought && game.settings.get("smt-rpg", "dungeonMode") && game.settings.get("smt-rpg", "advanceKagutsuchiOnCombat")) {
    const { advanceKagutsuchi } = await import("./module/helpers/kagutsuchi.mjs");
    await advanceKagutsuchi(1, { reason: "combat" });
  }

  const {
    clearDefend, clearDefenseless, clearCombatEndAilments, dropConcentrateOnAilment, applyCombatEndRecovery, clearBarriers
  } = await import("./module/helpers/effects.mjs");
  const { resetNPCSequence } = await import("./module/helpers/npc-actions.mjs");
  const finishedActors = new Map(combat.combatants.filter(c => c.actor).map(c => [c.actor.uuid, c.actor]));
  // Focus (p.105), Concentrate and Aid (p.64) end when their action is taken; none names
  // the end of combat. The setupAtCombatEnd table ruling: "keep" (default) or "clear".
  const { ruling } = await import("./module/helpers/rulings.mjs");
  const clearSetup = ruling("setupAtCombatEnd") === "clear";
  for (const uuid of combat.getFlag("smt-rpg", "departedActors") ?? []) {
    const actor = fromUuidSync(uuid);
    if (actor) finishedActors.set(actor.uuid, actor);
  }
  for (const actor of finishedActors.values()) {
    // Limited skills (p.96): ending a combat retires both round- and combat-scoped
    // budgets. Scenario-scoped ones survive — nothing but the GM knows when a
    // scenario ends.
    await actor.clearUseLimits("combat");
    if (clearSetup) await actor.clearFocus();
    // NPC demons start their skill list from the top in the next encounter (p.69).
    await resetNPCSequence(actor);
    // The action budget (p.63) resets on its own turn key, so this is housekeeping
    // rather than the reset — it stops a spent ledger sitting on the sheet after the
    // fight, where it would read as a live restriction it is not.
    await actor.clearActionBudget();
    // p.101 Tetraja lasts until it nullifies an attack; ending an encounter does
    // not spend that charge. Only round-clocked barriers retire here by default.
    if (!game.settings.get("smt-rpg", "barriersPersistAfterCombat")) await clearBarriers(actor, { timedOnly: true });
    await clearDefend(actor);
    // Defenseless ends at the ambushed character's first turn (p.71); a fight that ends
    // before that turn must not leave it standing. Stone, Fly, Charm, Restrain, Freeze,
    // Sleep, Panic and Shock end with the fight (p.66-67).
    await clearDefenseless(actor);
    await clearCombatEndAilments(actor);
    // Despite the name, this just clears the Concentrate and Aid effects.
    if (clearSetup) await dropConcentrateOnAilment(actor);
    // Life Aid / Mana Aid / Victory Cry (p.110), and the once-per-combat trackers.
    if (fought) await applyCombatEndRecovery(actor);
  }
});

// Inject a GM-only "pay out rewards" button into the Combat Tracker controls (p.46, p.48).
// Added once per render; calls the same idempotent grantCombatRewards the auto-payout uses.
// Native control rather than a header-control hook: hook-added AppV2 header controls can't run
// a custom click handler.
Hooks.on("renderCombatTracker", (app, html, data) => {
  if (!game.user.isGM) return;
  const root = html instanceof HTMLElement ? html : html?.[0];
  if (!root?.querySelector) return;

  const combat = data?.combat ?? app?.viewed ?? game.combat;
  if (!combat) return;

  // Re-render safety: never add a second button. Keyed on our own attribute, not
  // data-action — see the note on the button below.
  if (root.querySelector("[data-smt-action='grant-rewards']")) return;

  // Controls bar across v13/v14 markup; fall back to root if the container class shifts.
  const controls = root.querySelector(".combat-controls")
    ?? root.querySelector("#combat-controls")
    ?? root.querySelector("nav.combat-controls")
    ?? root.querySelector(".combat-tracker-controls")
    ?? root;

  // Its own row, built out of Foundry's own container and control classes rather than
  // a bespoke one, so it inherits v14's theming, spacing and disabled styling for free
  // (verified against 14.365.0's templates/sidebar/tabs/combat/footer.hbs).
  //
  // A second `combat-controls` nav rather than appending into the existing one: that
  // nav is `display: flex` with no wrap, and in the GM round state already holds five
  // buttons including one `combat-control-lg`. A sixth would compete for width in a
  // narrow sidebar. Its own row keeps `flex: 1` meaningful.
  const row = document.createElement("nav");
  // Core's row class for the look; ours lets the three labelled controls wrap and grow
  // to their labels instead of squeezing into one nowrap row.
  row.className = "combat-controls smt-tracker-row";
  row.dataset.tooltipDirection = "UP";
  if (controls !== root && controls.parentNode) controls.after(row);
  else root.appendChild(row);

  // Markup mirrors core's own labelled control (the End Combat button): icon marked
  // inert so it is not an event target, label in a span.
  const button = document.createElement("button");
  button.type = "button";
  // Not data-action. The tracker is an AppV2 and its click delegation grabs every
  // [data-action] inside its root, looks the name up in its own actions map, and throws
  // "Cannot read properties of null" on a miss — which it did on every click even though
  // our own listener had already run. A private attribute keeps core's dispatcher out.
  button.dataset.smtAction = "grant-rewards";
  button.className = "combat-control combat-control-lg";
  const icon = document.createElement("i");
  icon.className = "fa-solid fa-coins";
  icon.toggleAttribute("inert", true);
  const label = document.createElement("span");
  label.textContent = game.i18n.localize("SMT.Rewards.PayOut");
  button.append(icon, label);
  button.dataset.tooltip = game.i18n.localize("SMT.Rewards.PayOutHint");
  button.setAttribute("aria-label", game.i18n.localize("SMT.Rewards.PayOut"));
  // Never disabled, and never disabled-on-click: the GM decides when to press this, so it
  // stays live for the whole encounter and pays out whatever is defeated and not yet
  // rewarded (RULINGS.md, "Paying rewards").
  button.addEventListener("click", guardListener(async (event) => {
    event.preventDefault();
    const { grantCombatRewards } = await import("./module/helpers/rewards.mjs");
    const current = app.viewed ?? game.combat;
    if (current) await grantCombatRewards(current, { notifyEmpty: true });
  }));

  row.appendChild(button);

  const bonus = document.createElement("button");
  bonus.type = "button";
  bonus.dataset.smtAction = "bonus-drop";
  bonus.className = "combat-control";
  bonus.dataset.tooltip = game.i18n.localize("SMT.Rewards.BonusHint");
  bonus.textContent = game.i18n.localize("SMT.Rewards.Bonus");
  bonus.addEventListener("click", guardListener(async event => {
    event.preventDefault();
    const { grantCombatBonus } = await import("./module/helpers/bonus-drop.mjs");
    await grantCombatBonus(app.viewed ?? game.combat);
  }));
  row.appendChild(bonus);

  // Encounter check (p.70). Same row, same private-attribute trick, same reasoning about
  // staying live: p.70 gives the GM the say on whether a check happens at all, so this
  // is a button they press rather than a hook that fires itself.
  //
  // Shift-click declares an ambush setup instead of rolling neutrally: +20% for the PCs
  // (p.71 "lying in wait"), alt-click -20% for the demon side. Modifier keys rather than
  // a dialog because the common case is neither, and a prompt on every check would be
  // three clicks for the answer "no".
  const encounter = document.createElement("button");
  encounter.type = "button";
  encounter.dataset.smtAction = "encounter-check";
  encounter.className = "combat-control combat-control-lg";
  const encIcon = document.createElement("i");
  encIcon.className = "fa-solid fa-eye";
  encIcon.toggleAttribute("inert", true);
  const encLabel = document.createElement("span");
  encLabel.textContent = game.i18n.localize("SMT.Encounter.Check");
  encounter.append(encIcon, encLabel);
  encounter.dataset.tooltip = game.i18n.localize("SMT.Encounter.CheckHint");
  encounter.setAttribute("aria-label", game.i18n.localize("SMT.Encounter.Check"));
  encounter.addEventListener("click", guardListener(async (event) => {
    event.preventDefault();
    const { runEncounterCheck } = await import("./module/helpers/encounter.mjs");
    const current = app.viewed ?? game.combat;
    if (current) await runEncounterCheck(current, {
      pcsPrepared: event.shiftKey,
      demonsPrepared: event.altKey
    });
  }));

  row.appendChild(encounter);
});

async function _bindAttackButtons(message, html) {
  const attackData = message.getFlag("smt-rpg", "attackData");
  if (!attackData || !Array.isArray(attackData.targets)) return;
  if (attackData.resolved) {
    html.querySelectorAll(".attack-buttons").forEach(el => el.remove());
    return;
  }
  const { getActorFromTokenUuid } = await import("./module/helpers/combat.mjs");

  // Bind each target row independently; only the GM/target-owner may resolve that row.
  for (const rowEl of html.querySelectorAll(".attack-target-row")) {
    const index = Number(rowEl.dataset.index);
    const row = attackData.targets[index];
    const dodgeBtn = rowEl.querySelector("[data-action='dodge']");
    const applyBtn = rowEl.querySelector("[data-action='apply-damage']");
    if (!row || row.resolved) {
      rowEl.querySelector(".attack-buttons")?.remove();
      continue;
    }

    const target = getActorFromTokenUuid(row.targetTokenUuid);
    if (!target || !(game.user.isGM || target.canUserModify(game.user, "update"))) {
      if (dodgeBtn) dodgeBtn.disabled = true;
      if (applyBtn) applyBtn.disabled = true;
      continue;
    }

    // Luck Smiles (p.110): "Completely nullify the effects of an attack on you,
    // 1/scenario only." injected rather than templated, because the button must not
    // appear for the overwhelming majority of targets who do not hold the passive, and
    // must vanish once the scenario budget is spent — a template can render neither
    // condition without the actor in hand.
    const { luckSmilesAvailable } = await import("./module/helpers/combat.mjs");
    let luckBtn = null;
    if (luckSmilesAvailable(target)) {
      luckBtn = document.createElement("button");
      luckBtn.type = "button";
      luckBtn.dataset.action = "luck-smiles";
      luckBtn.dataset.index = String(index);
      luckBtn.textContent = game.i18n.localize("SMT.LuckSmilesButton");
      rowEl.querySelector(".attack-buttons")?.appendChild(luckBtn);
    }

    // Lock every button in this row on first click so an in-flight dodge can't be
    // raced against Apply, or either against a Luck Smiles that spends a scenario use.
    // A request that never reaches a GM, or fails, unlocks the row again.
    const rowControls = [dodgeBtn, applyBtn, luckBtn];
    const relayRow = (action, data) => relayFromControls(rowControls, () => runRelayedSettled(action, data), relayReachable);

    luckBtn?.addEventListener("click", guardListener(async (event) => {
      event.preventDefault();
      await relayRow("luckSmiles", { messageId: message.id, index });
    }));
    dodgeBtn?.addEventListener("click", guardListener(async (event) => {
      event.preventDefault();
      await relayRow("resolveAttack", { messageId: message.id, index, skipDodge: false });
    }));
    applyBtn?.addEventListener("click", guardListener(async (event) => {
      event.preventDefault();
      await relayRow("resolveAttack", { messageId: message.id, index, skipDodge: true });
    }));
  }
}

async function _showCheckCancelled(message, html) {
  const { cancelledCheckNote } = await import("./module/helpers/combat-sequence.mjs");
  const note = cancelledCheckNote(message.getFlag("smt-rpg", "checkData"));
  if (!note || html.querySelector(".smt-check-cancelled")) return;
  const line = document.createElement("p");
  line.className = "smt-check-cancelled";
  line.textContent = game.i18n.localize(note);
  (html.querySelector(".smt-roll") ?? html.querySelector(".message-content") ?? html).append(line);
}

async function _showFateChange(message, html) {
  const checkData = message.getFlag("smt-rpg", "checkData");
  if (!checkData?.fateShown) return;
  const { applyFateChangeToCard } = await import("./module/helpers/fate.mjs");
  applyFateChangeToCard(html, checkData);
}

async function _bindFateCheckButtons(message, html) {
  const { fatePayer } = await import("./module/helpers/fate.mjs");
  const checkData = message.getFlag("smt-rpg", "checkData");
  if (!checkData || checkData.resolved) return;
  const { getActorFromTokenUuid } = await import("./module/helpers/combat.mjs");
  const actor = getActorFromTokenUuid(checkData.actorTokenUuid);
  // A minion spends its boss's Fate (p.123).
  const payer = fatePayer(actor);
  if (!payer || payer.system.fatePoints.value <= 0) return;
  // Only the GM or an owner of the acting and paying actors may spend Fate Points.
  if (!(game.user.isGM || (actor.canUserModify(game.user, "update") && payer.canUserModify(game.user, "update")))) return;
  const container = html.querySelector(".fate-buttons");
  if (!container || container.hasChildNodes()) return;

  const rerollBtn = document.createElement("button");
  rerollBtn.type = "button";
  rerollBtn.dataset.action = "fate-reroll";
  rerollBtn.textContent = game.i18n.localize("SMT.FateReroll");
  rerollBtn.addEventListener("click", guardListener(async (event) => {
    event.preventDefault();
    await runRelayed("rerollCheck", { messageId: message.id });
  }));

  const boostBtn = document.createElement("button");
  boostBtn.type = "button";
  boostBtn.dataset.action = "fate-boost";
  boostBtn.textContent = game.i18n.localize("SMT.FateBoostTN");
  boostBtn.addEventListener("click", guardListener(async (event) => {
    event.preventDefault();
    await runRelayed("boostCheck", { messageId: message.id, direction: "raise" });
  }));

  // p.298: the same Fate Point may lower the TN instead.
  const lowerBtn = document.createElement("button");
  lowerBtn.type = "button";
  lowerBtn.dataset.action = "fate-lower";
  lowerBtn.textContent = game.i18n.localize("SMT.FateLowerTN");
  lowerBtn.addEventListener("click", guardListener(async (event) => {
    event.preventDefault();
    await runRelayed("boostCheck", { messageId: message.id, direction: "lower" });
  }));

  container.append(rerollBtn, boostBtn, lowerBtn);
}

async function _bindFateDamageButtons(message, html) {
  const damageData = message.getFlag("smt-rpg", "damageData");
  if (!damageData) return;
  const { getActorFromTokenUuid } = await import("./module/helpers/combat.mjs");
  const { canOfferHalve } = await import("./module/helpers/damage.mjs");
  const target = getActorFromTokenUuid(damageData.targetTokenUuid);
  if (!target) return;
  // One predicate decides the offer — including the p.102-103 "Fate points cannot
  // reduce this amount" refusal — so the render gate and the resolver guard agree.
  if (!canOfferHalve({
    fpImmune: damageData.fpImmune,
    resolved: damageData.resolved,
    currentDamage: damageData.currentDamage,
    fatePoints: target.system.fatePoints.value
  })) return;
  // Only the GM or an owner of the damaged target may spend its Fate Points.
  if (!(game.user.isGM || target.canUserModify(game.user, "update"))) return;
  const container = html.querySelector(".fate-buttons");
  if (!container || container.hasChildNodes()) return;

  const halveBtn = document.createElement("button");
  halveBtn.type = "button";
  halveBtn.dataset.action = "fate-halve";
  halveBtn.textContent = game.i18n.localize("SMT.FateHalveDamage");
  halveBtn.addEventListener("click", guardListener(async (event) => {
    event.preventDefault();
    await runRelayed("halveDamage", { messageId: message.id });
  }));

  container.append(halveBtn);
}

// Bind the Counter/Retaliate/Avenge offer button (p.96). Only the defender's owner or
// a GM may take it up, and the offer is declined simply by never clicking.
async function _bindCounterButton(message, html) {
  const counterData = message.getFlag("smt-rpg", "counterData");
  if (!counterData) return;
  if (counterData.resolved) {
    html.querySelectorAll(".counter-offer .card-buttons, .counter-offer .counter-note").forEach(el => el.remove());
    return;
  }
  const { getActorFromTokenUuid } = await import("./module/helpers/combat.mjs");
  const btn = html.querySelector('[data-action="counterAttack"]');
  if (!btn) return;
  const defender = getActorFromTokenUuid(counterData.defenderTokenUuid);
  // Shown disabled, like the attack and negotiation controls, to anyone who cannot take it.
  if (!defender || !(game.user.isGM || defender.canUserModify(game.user, "update"))) {
    btn.disabled = true;
    return;
  }
  btn.addEventListener("click", guardListener(async (event) => {
    event.preventDefault();
    await relayFromControls([btn], () => runRelayedSettled("counterAttack", { messageId: message.id }), relayReachable);
  }));
}

// Bind the negotiation card's demand and outcome buttons (p.73-76). Demands stay live across
// clicks; an outcome spends the card, so all outcome buttons disable on the first outcome click.
async function _bindNegotiationButtons(message, html) {
  const data = message.getFlag("smt-rpg", "negotiationData");
  if (!data) return;
  if (data.resolved) {
    html.querySelector(".negotiation-buttons")?.remove();
    return;
  }
  const { getActorFromTokenUuid } = await import("./module/helpers/combat.mjs");
  const talker = getActorFromTokenUuid(data.talkerTokenUuid);
  const target = getActorFromTokenUuid(data.targetTokenUuid);
  const supporter = data.supportPending ? getActorFromTokenUuid(data.supportPending.supporterTokenUuid) : null;

  const buttons = [...html.querySelectorAll(".negotiation-buttons button")];
  // Gate: GM, or an owner of either side a resolver mutates.
  const permitted = game.user.isGM || (supporter
    ? supporter.canUserModify(game.user, "update")
    : (talker && talker.canUserModify(game.user, "update")) || (target && target.canUserModify(game.user, "update")));
  if (!permitted) {
    for (const btn of buttons) btn.disabled = true;
    return;
  }

  for (const btn of buttons) {
    if (btn.dataset.action === "negotiation-adjust" && !game.user.isGM) { btn.remove(); continue; }
    btn.addEventListener("click", guardListener(async (event) => {
      event.preventDefault();
      for (const button of buttons) button.disabled = true;
      try {
        if (btn.dataset.action === "negotiation-pay") await runRelayed("negotiationPay", { messageId: message.id, met: btn.dataset.choice === "met" });
        else if (btn.dataset.action === "negotiation-fate") await runRelayed("negotiationFate", { messageId: message.id, action: btn.dataset.choice });
        else if (btn.dataset.action === "negotiation-confirm") await runRelayed("negotiationConfirm", { messageId: message.id });
        else if (btn.dataset.action === "negotiation-adjust" && game.user.isGM) {
          const { adjustNegotiationDemand } = await import("./module/helpers/negotiation.mjs");
          await adjustNegotiationDemand(message);
        }
      } finally {
        for (const button of buttons) button.disabled = false;
      }
    }));
  }
}

/**
 * The scenario-reset settings menu (p.96). Scenario-scoped use budgets have no
 * automatic boundary — the book gives that judgement to the GM, so this is a button
 * rather than a hook. An ApplicationV2 with no UI of its own: registerMenu constructs
 * and renders it, and the work happens on render.
 */
class SMTPartyMenu extends foundry.applications.api.ApplicationV2 {
  async render() {
    const { openPartyDialog } = await import("./module/helpers/party-ui.mjs");
    await openPartyDialog();
    return this;
  }
}

class SMTScenarioResetMenu extends foundry.applications.api.ApplicationV2 {
  async render() {
    if (!game.user.isGM) return this;
    const confirmed = await foundry.applications.api.DialogV2.confirm({
      window: { title: game.i18n.localize("SMT.ClearScenarioUses") },
      content: `<p>${game.i18n.localize("SMT.ClearScenarioUsesHint")}</p>`
    });
    if (!confirmed) return this;

    let count = 0;
    for (const actor of game.actors) {
      if (await actor.clearUseLimits?.("scenario")) count += 1;
    }
    ui.notifications.info(game.i18n.format("SMT.ClearScenarioUsesDone", { count }));
    return this;
  }
}

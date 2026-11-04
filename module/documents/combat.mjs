// SMTCombat: initiative tie-break via a stored die-off (p.63), since core breaks ties by name/id.
import { settleFateRoll } from "../helpers/fate.mjs";

const FLAG_SCOPE = "smt-rpg";
const TIEBREAK_KEY = "initiativeTieBreak";

export default class SMTCombat extends Combat {

  // Foundry awaits this only on the deleting client. Reward receipts must be
  // persisted while the Combat exists; a post-delete hook is too late. A failed
  // payout leaves the document and its pending plan available for a safe retry.
  async _preDelete(options, user) {
    const allowed = await super._preDelete(options, user);
    if (allowed === false) return false;
    if (game.user.isGM) {
      const { finishCombatRewardsBeforeDelete } = await import("../helpers/rewards.mjs");
      await finishCombatRewardsBeforeDelete(this, { autoGrant: game.settings.get("smt-rpg", "autoGrantRewards") });
    }
    return allowed;
  }

  // Roll initiative, then stamp each combatant with a flat tie-break die (p.63).
  async rollInitiative(ids, options = {}) {
    const idList = typeof ids === "string" ? [ids] : ids;
    const updates = [], messages = [];
    // Core commits initiative immediately after evaluation. Settle p.59 Fate
    // first, then preserve its updateTurn and hidden-message behavior.
    for (const id of idList) {
      const combatant = this.combatants.get(id);
      if (!combatant?.isOwner) continue;
      let roll = combatant.getInitiativeRoll(options.formula ?? null);
      const hasDice = !!roll.dice.length;
      const mode = game.settings?.get("smt-rpg", "fixedPowerMode");
      const fixed = mode === "all" || (mode === "npc" && !combatant.actor?.hasPlayerOwner);
      // p.63 initiative is a power roll plus Agility. The optional p.59 rule
      // replaces that rolled subtotal with 5; a back-attacked flat initiative
      // has no power roll and keeps its printed Agility-only formula.
      if (fixed && hasDice) roll = new Roll(`${CONFIG.SMT.fixedPower.dieValue} + ${combatant.actor.system.agilityTotal}`);
      await roll.evaluate();
      if (hasDice && !fixed) ({ roll } = await settleFateRoll(combatant.actor, roll, {
        formula: roll.formula, label: game.i18n.localize("SMT.Combat.Initiative")
      }));
      updates.push({ _id: id, initiative: roll.total });
      const message = await roll.toMessage(foundry.utils.mergeObject({
        speaker: ChatMessage.getSpeaker({ actor: combatant.actor, token: combatant.token, alias: combatant.name }),
        flavor: game.i18n.format("COMBAT.RollsInitiative", { name: foundry.utils.escapeHTML(combatant.name) }),
        flags: { core: { initiativeRoll: true } }
      }, options.messageOptions ?? {}), { create: false, messageMode: options.messageMode ?? (combatant.hidden ? "gm" : undefined) });
      if (messages.length) message.sound = null;
      messages.push(message);
    }
    if (updates.length) {
      await this.updateEmbeddedDocuments("Combatant", updates, { turnEvents: false,
        ...(options.updateTurn === false ? { combatTurn: this.turn } : {}) });
      await ChatMessage.create(messages);
    }
    const die = `1d${CONFIG.SMT.initiativeTieBreakDie}`;
    const results = new Map();
    for (const combatant of this.combatants) {
      const old = combatant.getFlag(FLAG_SCOPE, TIEBREAK_KEY);
      results.set(combatant.id, Array.isArray(old) ? [...old] : Number.isFinite(old) ? [old] : []);
    }
    for (const id of idList) {
      const combatant = this.combatants.get(id);
      // Only stamp combatants that actually have an initiative to tie on.
      if (!combatant || combatant.initiative === null) continue;
      results.set(id, []);
    }
    // A second tie is still a tie: repeat the die-off within just that tied group.
    // Store the roll history so comparisons preserve already-resolved groups.
    while (true) {
      const groups = new Map();
      for (const c of this.combatants) {
        if (!Number.isFinite(c.initiative)) continue;
        const key = `${c.initiative}:${results.get(c.id).join(",")}`;
        const group = groups.get(key) ?? []; group.push(c.id); groups.set(key, group);
      }
      const tied = [...groups.values()].filter(g => g.length > 1);
      if (!tied.length) break;
      for (const group of tied) for (const id of group) {
        const combatant = this.combatants.get(id);
        let roll = await new Roll(die).evaluate();
        ({ roll } = await settleFateRoll(combatant.actor, roll, {
          formula: die, label: game.i18n.localize("SMT.Combat.InitiativeTie")
        }));
        results.get(id).push(roll.total);
      }
    }
    const tieUpdates = [...results].map(([id, value]) => ({ _id: id, [`flags.${FLAG_SCOPE}.${TIEBREAK_KEY}`]: value }));
    if (tieUpdates.length) await this.updateEmbeddedDocuments("Combatant", tieUpdates);
    return this;
  }

  // Sort by initiative (higher first), break ties on the stored die-off, then core name/id.
  _sortCombatants(a, b) {
    // null/undefined initiative (not yet rolled) sorts last, matching core.
    const ia = Number.isFinite(a.initiative) ? a.initiative : -Infinity;
    const ib = Number.isFinite(b.initiative) ? b.initiative : -Infinity;
    if (ia !== ib) return ib - ia;

    const asRolls = value => Array.isArray(value) ? value : Number.isFinite(value) ? [value] : [];
    const ta = asRolls(a.getFlag(FLAG_SCOPE, TIEBREAK_KEY));
    const tb = asRolls(b.getFlag(FLAG_SCOPE, TIEBREAK_KEY));
    for (let i = 0; i < Math.max(ta.length, tb.length); i++) {
      const va = ta[i] ?? -Infinity, vb = tb[i] ?? -Infinity;
      if (va !== vb) return vb - va;
    }

    return super._sortCombatants(a, b);
  }
}

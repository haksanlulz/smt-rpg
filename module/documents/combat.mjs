// SMTCombat: initiative tie-break via a stored die-off (p.63), since core breaks ties by name/id.
import { settleFateRoll } from "../helpers/fate.mjs";
import { evaluateInitiativeRoll } from "../helpers/power.mjs";
import { checkedUpdateEmbedded, WriteRefused } from "../helpers/write-check.mjs";

const FLAG_SCOPE = "smt-rpg";
const TIEBREAK_KEY = "initiativeTieBreak";

export default class SMTCombat extends Combat {

  // Core starts deletion inside the modal Yes callback. Finish the confirmation
  // first: _preDelete may need the GM to answer a Fate or bonus-item dialog.
  async endCombat() {
    const confirmed = await foundry.applications.api.DialogV2.confirm({
      window: { icon: "fa-solid fa-xmark", title: "COMBAT.EndTitle" },
      content: `<p>${game.i18n.localize("COMBAT.EndConfirmation")}</p>`,
      modal: true
    });
    if (confirmed) await this.delete(); // not read back: a refused deletion leaves the combat in the tracker, as shown
    return this;
  }

  // Foundry awaits this only on the deleting client. Reward receipts must be
  // persisted while the Combat exists; a post-delete hook is too late. A failed
  // payout leaves the document and its pending plan available for a safe retry.
  async _preDelete(options, user) {
    const allowed = await super._preDelete(options, user);
    if (allowed === false) return false;
    if (game.user.isGM) {
      const { finishCombatRewardsBeforeDelete } = await import("../helpers/rewards.mjs");
      if (!await finishCombatRewardsBeforeDelete(this, { autoGrant: game.settings.get("smt-rpg", "autoGrantRewards") })) return false;
    }
    return allowed;
  }

  // Roll initiative, then stamp each combatant with a flat tie-break die (p.63).
  async rollInitiative(ids, options = {}) {
    const idList = typeof ids === "string" ? [ids] : ids;
    const updates = [], messages = [];
    // p.240: in a dark zone the enemies add 1d10 to their initiative rolls.
    const { darkZoneActive, darkInitiativeFor } = await import("../helpers/zones.mjs");
    const dark = await darkZoneActive(this);
    const { allegiance } = dark ? await import("../helpers/party.mjs") : {};
    // p.71: with no formula given, a combatant keeps its side's encounter treatment
    // (the aggressor's +1d10, or a back-attacked side's Agility alone).
    // Core commits initiative immediately after evaluation. Settle p.59 Fate
    // first, then preserve its updateTurn and hidden-message behavior.
    for (const id of idList) {
      const combatant = this.combatants.get(id);
      if (!combatant?.isOwner) continue;
      const kept = combatant.getFlag(FLAG_SCOPE, "encounterInitiative");
      const given = options.formula || (typeof kept === "string" && kept ? kept : null);
      const formula = dark ? darkInitiativeFor(given || combatant._getInitiativeFormula(),
        allegiance(combatant.actor, combatant)) : given;
      const roll = await evaluateInitiativeRoll(combatant.actor, combatant.getInitiativeRoll(formula));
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
      // Initiative the tracker refused is not posted as rolled.
      try {
        await checkedUpdateEmbedded(this, "Combatant", updates, { turnEvents: false,
          ...(options.updateTurn === false ? { combatTurn: this.turn } : {}) });
      } catch (error) {
        if (!(error instanceof WriteRefused)) throw error;
        ui.notifications.warn(game.i18n.localize("SMT.Write.Refused")); return this;
      }
      await ChatMessage.create(messages);
    }
    return this.resolveInitiativeTies(idList);
  }

  // Encounter ambush/back-attack batches already evaluated their main rolls.
  // Resolve only the p.63 die-off here, preserving those results and modifiers.
  async resolveInitiativeTies(ids) {
    const idList = typeof ids === "string" ? [ids] : ids;
    const die = `1d${CONFIG.SMT.initiativeTieBreakDie}`;
    const results = new Map(), before = new Map();
    for (const combatant of this.combatants) {
      const old = combatant.getFlag(FLAG_SCOPE, TIEBREAK_KEY);
      results.set(combatant.id, Array.isArray(old) ? [...old] : Number.isFinite(old) ? [old] : []);
      before.set(combatant.id, JSON.stringify(results.get(combatant.id)));
    }
    // A player may only write the combatants it owns. A tie that includes someone
    // else's combatant is left for the GM's client to break, rather than half-written.
    const canWrite = c => game.user?.isGM || c?.isOwner === true;
    const skipped = new Set();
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
      const tied = [];
      for (const [key, group] of groups) {
        if (group.length < 2 || skipped.has(key)) continue;
        if (group.every(id => canWrite(this.combatants.get(id)))) tied.push(group);
        else skipped.add(key);
      }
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
    // Only what changed: rewriting every combatant's flag would be a permission error
    // on a player client and a no-op write on the GM's.
    const tieUpdates = [...results]
      .filter(([id, value]) => JSON.stringify(value) !== before.get(id) && canWrite(this.combatants.get(id)))
      .map(([id, value]) => ({ _id: id, [`flags.${FLAG_SCOPE}.${TIEBREAK_KEY}`]: value }));
    if (tieUpdates.length) {
      try { await checkedUpdateEmbedded(this, "Combatant", tieUpdates); }
      catch (error) {
        if (!(error instanceof WriteRefused)) throw error;
        ui.notifications.warn(game.i18n.localize("SMT.Write.Refused"));
      }
    }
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

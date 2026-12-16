import { commitGridMovement, reserveGridMovement, tacticalGridEnabled, validateGridPlacement } from "../helpers/tactical-grid.mjs";

export default class SMTTokenDocument extends foundry.documents.TokenDocument {
  async _preCreate(data, options, user) {
    if (await super._preCreate(data, options, user) === false) return false;
    if (!tacticalGridEnabled(this.parent) || !this.actor) return;
    this.updateSource({ width: 1, height: 1 });
    if (!validateGridPlacement(this)) {
      ui.notifications.warn(game.i18n.localize("SMT.Grid.Occupied")); return false;
    }
  }

  async _preUpdateMovement(movement, operation) {
    if (await super._preUpdateMovement(movement, operation) === false) return false;
    return reserveGridMovement(this, movement, { deferCommit: true });
  }

  _onUpdateMovement(movement, operation, user) {
    super._onUpdateMovement(movement, operation, user);
    if (user.id === game.user.id) void commitGridMovement(this, movement);
  }
}

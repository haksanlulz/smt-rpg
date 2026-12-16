import { attackInFlight } from "./attack-state.mjs";
import { sameActor } from "./actions.mjs";
import { checkedUpdate, WriteRefused } from "./write-check.mjs";
import { chargeAction, refundAction } from "./action-charge.mjs";
// Optional square-grid combat, p.71. The printed range diagram includes diagonals.
const movementLocks = new WeakSet();
const pendingMovement = new WeakMap();
const movementWrites = new WeakMap();
const documentOf = token => token?.document ?? token;
const sourceToken = actor => actor?.token ?? actor?.getActiveTokens?.()[0]?.document;
const warn = key => ui.notifications.warn(game.i18n.localize(key));
// A movement record the actor refused is reported. Returns whether it landed.
async function recordMovement(actor, state) {
  try { await checkedUpdate(actor, { "system.actionLedger.grid": state }); return true; }
  catch (error) {
    if (!(error instanceof WriteRefused)) throw error;
    warn("SMT.Write.Refused"); return false;
  }
}

export function tacticalGridEnabled(scene = globalThis.canvas?.scene) {
  return game.settings?.get("smt-rpg", "tacticalGrid") === true && scene?.grid?.type === (globalThis.CONST?.GRID_TYPES?.SQUARE ?? 1);
}

export function squareDistance(a, b, size) {
  return Math.max(Math.abs(a.x - b.x), Math.abs(a.y - b.y)) / size;
}

function bounds(scene) {
  return scene.dimensions?.sceneRect ?? { x: 0, y: 0, width: scene.width, height: scene.height };
}

function onMap(doc, scene) {
  if (!doc || doc.parent?.id !== scene.id) return false;
  const r = bounds(scene), size = scene.grid.size;
  return doc.x >= r.x && doc.y >= r.y && doc.x + size <= r.x + r.width && doc.y + size <= r.y + r.height;
}

const center = (point, size) => ({ x: point.x + size / 2, y: point.y + size / 2 });

export function validateAttackTargets(actor, targets, { kind = "magic", warn: showWarning = true, source: explicitSource = null } = {}) {
  const source = explicitSource ?? sourceToken(actor), scene = source?.parent ?? globalThis.canvas?.scene;
  if (!tacticalGridEnabled(scene)) return targets;
  const ranged = Math.max(0, Number(game.settings.get("smt-rpg", "tacticalRangedSquares")) || 0);
  const size = scene.grid.size, range = kind === "ranged" ? ranged || Infinity : CONFIG.SMT.tacticalGrid.ranges[kind] ?? Infinity;
  const valid = !onMap(source, scene) ? [] : targets.filter(token => {
    const target = documentOf(token);
    if (!onMap(target, scene) || squareDistance(source, target, size) > range) return false;
    if (source.id === target.id) return true;
    // v14 Token.checkCollision uses central points and the sight polygon backend.
    const object = source.object;
    if (!object?.checkCollision) return false;
    return !object.checkCollision(center(target, size), { origin: center(source, size), type: "sight", mode: "any" });
  });
  if (showWarning && valid.length !== targets.length) warn("SMT.Grid.InvalidTarget");
  return valid;
}

function movementKey(actor) {
  const combat = game.combat;
  return `${combat?.id}:${combat?.round}:${combat?.turn}:${actor.actionState().spent}`;
}

function movementState(actor) {
  const key = movementKey(actor), held = pendingMovement.get(actor)?.state ?? actor.system.actionLedger?.grid;
  return held?.key === key ? held : { key, moved: 0, doubleMove: false };
}

export function canTakeGridAction(actor) {
  if (!tacticalGridEnabled(sourceToken(actor)?.parent) || !game.combat?.started) return true;
  return !pendingMovement.has(actor) && !movementState(actor).doubleMove;
}

function occupied(doc, position) {
  const size = doc.parent.grid.size;
  return [...doc.parent.tokens].some(other => other.id !== doc.id && other.actor
    && Math.abs(other.x - position.x) < size && Math.abs(other.y - position.y) < size);
}

export async function reserveGridMovement(doc, movement, { deferCommit = false } = {}) {
  const scene = doc.parent;
  if (!tacticalGridEnabled(scene) || !doc.actor) return true;
  const actor = doc.actor, destination = movement.destination;
  if (!onMap({ ...destination, parent: scene }, scene) || occupied(doc, destination)) { warn("SMT.Grid.Occupied"); return false; }
  // v14 splits movement at checkpoints: passed is the traversed path, while
  // pending belongs to later updates and must not be charged a second time.
  const points = [movement.origin, ...(movement.passed?.waypoints ?? []), destination];
  let distance = 0;
  for (let i = 1; i < points.length; i++) {
    const from = points[i - 1], to = points[i];
    distance += squareDistance(from, to, scene.grid.size);
    if (doc.object?.checkCollision(center(to, scene.grid.size), { origin: center(from, scene.grid.size), type: "move", mode: "any" })) {
      warn("SMT.Grid.Blocked"); return false;
    }
  }
  if (!game.combat?.started || !distance) return true;
  const prior = pendingMovement.get(actor);
  const continues = prior && (prior.id === movement.id || movement.chain?.includes(prior.id));
  if (movementLocks.has(actor) || (prior && !continues)) return false;
  movementLocks.add(actor);
  try {
    const state = movementState(actor);
    const pending = [...(game.messages ?? [])].some(message => {
      const check = message.getFlag?.("smt-rpg", "checkData");
      return attackInFlight(check) && [doc.uuid, actor.id].includes(check.actorTokenUuid);
    });
    if (pending) { warn("SMT.Combat.ResolvePending"); return false; }
    if (!sameActor(game.combat.combatant?.actor, actor) || !actor.canAct()
        || (!state.doubleMove && actor.actionState().remaining <= 0)) { warn("SMT.Grid.BeforeAction"); return false; }
    const limit = Math.max(0, actor.system.agilityTotal ?? actor.system.agility ?? 0) * (state.doubleMove ? 2 : 1);
    if (state.moved + distance > limit + 0.00001) { warn("SMT.Grid.TooFar"); return false; }
    const next = { ...state, moved: state.moved + distance };
    if (deferCommit) pendingMovement.set(actor, { id: movement.id, state: next });
    // A move whose squares were not recorded does not happen.
    else if (!(await recordMovement(actor, next))) return false;
    return true;
  } finally { movementLocks.delete(actor); }
}

export async function commitGridMovement(doc, movement) {
  const held = pendingMovement.get(doc.actor);
  if (!held || held.id !== movement.id) return;
  const previousWrite = movementWrites.get(doc.actor) ?? Promise.resolve();
  const write = (async () => {
    // Each post-update callback covers a committed checkpoint. The whole
    // movement.finished promise also waits for future checkpoints, so waiting
    // for it here would deadlock continuations or erase already-travelled cost.
    await movement.animation?.ended;
    await previousWrite;
    await recordMovement(doc.actor, held.state);
  })();
  movementWrites.set(doc.actor, write);
  try {
    await write;
  } finally {
    if (pendingMovement.get(doc.actor) === held) pendingMovement.delete(doc.actor);
    if (movementWrites.get(doc.actor) === write) movementWrites.delete(doc.actor);
  }
}

export async function beginDoubleMove(actor) {
  if (!tacticalGridEnabled(sourceToken(actor)?.parent) || !game.combat?.started || !canTakeGridAction(actor)) return false;
  const before = movementState(actor);
  const receipt = await chargeAction(actor, game.i18n.localize("SMT.Grid.DoubleMove"));
  if (!receipt) return false;
  if (await recordMovement(actor, { key: movementKey(actor), moved: before.moved, doubleMove: true })) return true;
  await refundAction(receipt); return false;
}

export async function finishDoubleMove(actor) {
  if (!tacticalGridEnabled(sourceToken(actor)?.parent)) return;
  while (movementWrites.has(actor)) await movementWrites.get(actor);
  if (pendingMovement.has(actor)) { warn("SMT.Grid.FinishFirst"); return false; }
  const state = movementState(actor);
  if (state.doubleMove) return recordMovement(actor, { key: state.key, moved: 0, doubleMove: false });
}

export async function configureTacticalScene(scene) {
  if (!game.user.isGM || !scene || game.settings.get("smt-rpg", "tacticalGrid") !== true) return;
  const square = CONST.GRID_TYPES.SQUARE;
  if (scene.grid.type !== square || scene.grid.distance !== CONFIG.SMT.tacticalGrid.metersPerSquare || scene.grid.units !== "m") {
    // not read back: GM scene setup; a refusal leaves the grid as the scene config shows it
    await scene.update({ "grid.type": square, "grid.distance": CONFIG.SMT.tacticalGrid.metersPerSquare, "grid.units": "m" });
  }
  const updates = [...scene.tokens].filter(t => t.actor && (t.width !== 1 || t.height !== 1)).map(t => ({ _id: t.id, width: 1, height: 1 }));
  if (updates.length) await scene.updateEmbeddedDocuments("Token", updates); // not read back: GM scene setup; a refused resize stays visible on the map
}

// A combat token is placed on a free square inside the map (p.71).
export function validateGridPlacement(doc) {
  return !tacticalGridEnabled(doc.parent) || !doc.actor || (onMap(doc, doc.parent) && !occupied(doc, doc));
}

export function freeSummonSquares(scene, source, count) {
  const r = bounds(scene), size = scene.grid.size, candidates = [];
  for (let y = r.y; y + size <= r.y + r.height; y += size) {
    for (let x = r.x; x + size <= r.x + r.width; x += size) {
      if (![...scene.tokens].some(t => t.actor && Math.abs(t.x - x) < size && Math.abs(t.y - y) < size)) candidates.push({ x, y });
    }
  }
  candidates.sort((a,b) => squareDistance(a,source,size) - squareDistance(b,source,size) || a.y-b.y || a.x-b.x);
  return candidates.slice(0,count);
}

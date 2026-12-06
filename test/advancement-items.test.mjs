// Printed pp.34,49,114,116-119: document-level advancement and item regressions.
import { SMT } from "../module/config.mjs";
import { buildConsumableSystem } from "../module/helpers/gear-compendium.mjs";
import { equipGear, reloadWeapon, effectiveEquipment, setMagatamaIngested } from "../module/helpers/gear.mjs";
globalThis.CONFIG = { SMT };
Math.clamp = (value, min, max) => Math.min(Math.max(value, min), max);
globalThis.Actor = class {};
globalThis.Item = class {};
globalThis.game = {
  user: { isGM: true, targets: new Set() }, packs: new Map(),
  i18n: { localize: key => key, format: key => key },
  settings: { get: () => ({}) }
};
globalThis.ui = { notifications: { warn() {}, info() {} } };
globalThis.ChatMessage = { getSpeaker: () => ({}), create: async () => ({}) };
globalThis.foundry = {
  utils: { deepClone: structuredClone, escapeHTML: String },
  applications: { api: { DialogV2: { prompt: async () => "vitality" } },
    handlebars: { renderTemplate: async () => "" } }
};
globalThis.Roll = class { constructor() { this.total = 3; } async evaluate() { return this; } };
const { default: SMTActor } = await import("../module/documents/actor.mjs");
const { default: SMTItem } = await import("../module/documents/item.mjs");
let passed = 0, failed = 0;
function eq(actual, expected, label) {
  if (JSON.stringify(actual) === JSON.stringify(expected)) passed++;
  else { failed++; console.error(`${label}: expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`); }
}
function setPath(object, path, value) {
  const keys = path.split(".");
  const last = keys.pop();
  let target = object;
  for (const key of keys) target = target[key] ??= {};
  target[last] = value;
}
function actorFixture(type = "demon") {
  const actor = new SMTActor();
  Object.assign(actor, { id: "a", name: "Synthetic", type,
    system: { level: 1, exp: 100, expMultiplier: type === "demon" ? 1.3 : 1,
      strength: 2, magic: 2, vitality: 2, agility: 2, luck: 2,
      hp: { value: 1, max: 12 }, mp: { value: 1, max: 6 }, canLevelUp: true, classSkills: [] },
    items: [], canUserModify: () => true,
    async update(changes) {
      for (const [key, value] of Object.entries(changes)) setPath(this, key, value);
      this.system.hp.max = (this.system.level + this.system.vitality) * 4;
      this.system.mp.max = (this.system.level + this.system.magic) * 2;
      return this;
    },
    async createEmbeddedDocuments(type, rows) { return rows; }
  });
  actor.items.get = id => actor.items.find(item => item.id === id);
  return actor;
}
for (const type of ["demon", "fiend", "human"]) {
  const actor = actorFixture(type);
  await actor.levelUp({ stat: "vitality", classSkill: null, extraSkill: null });
  eq(actor.system.exp, 100, `${type}: ordinary advancement preserves banked EXP`);
  eq(actor.system.level, 2, `${type}: advances exactly one level`);
  eq(actor.system.vitality, 3, `${type}: growth choice/roll is applied`);
  eq(actor.system.hp.value, actor.system.hp.max, `${type}: heal follows growth`);
}
const bead = buildConsumableSystem({ name: "Synthetic HP", effect: "One ally recovers all HP." }).system;
const chakra = buildConsumableSystem({ name: "Synthetic MP", effect: "One ally recovers all MP." }).system;
for (const [system, expected, label] of [[bead, [20, 2], "HP-only"], [chakra, [3, 30], "MP-only"]]) {
  const target = { name: "Synthetic", system: { hp: { value: 3, max: 20 }, mp: { value: 2, max: 30 } },
    async update(changes) { for (const [key, value] of Object.entries(changes)) setPath(this, key, value); } };
  await SMTItem.prototype._applyHealing.call({}, target, system);
  eq([target.system.hp.value, target.system.mp.value], expected, `${label} item only restores its printed pool`);
}
const cures = buildConsumableSystem({ name: "Synthetic Cure", effect: "All allies recover from Restrain, Sleep, and Panic." }).system;
for (const current of ["restrain", "sleep", "panic", "stone"]) {
  const target = { system: { ailment: current }, async update(changes) {
    for (const [key, value] of Object.entries(changes)) setPath(this, key, value);
  } };
  await SMTItem.prototype._applyAilmentCure.call({}, target, cures.curesAilment);
  eq(target.system.ailment, current === "stone" ? "stone" : "none", `multi-cure ${current}`);
}

function inventoryActor(type = "human") {
  const actor = actorFixture(type);
  actor.getFlag = () => false;
  actor.effects = [];
  actor.canAct = () => true;
  actor.actions = 0;
  actor.spendAction = async options => {
    if (actor.allowed === false) return false;
    const spent = await SMTActor.prototype.spendAction.call(actor, options);
    if (spent && !options?.dryRun) actor.actions++;
    return spent;
  };
  actor.updateEmbeddedDocuments = async (type, rows) => {
    for (const row of rows) {
      const item = actor.items.find(item => item.id === row._id);
      for (const [key, value] of Object.entries(row)) if (key !== "_id") setPath(item, key, value);
    }
  };
  return actor;
}
function itemFixture(actor, id, system, type = "consumable") {
  const item = new SMTItem();
  Object.assign(item, { id, parent: actor, name: id, type, system,
    async update(changes) { for (const [key, value] of Object.entries(changes)) setPath(this, key, value); } });
  actor.items.push(item);
  return item;
}
const gearActor = inventoryActor();
const sword = itemFixture(gearActor, "sword", { gearType: "weapon-melee", equipped: true }, "gear");
const gun = itemFixture(gearActor, "gun", { gearType: "weapon-ranged", equipped: false, ammo: { value: 1, max: 9 } }, "gear");
await equipGear(gearActor, gun, true);
eq([sword.system.equipped, gun.system.equipped, gearActor.actions], [false, true, 1], "weapon swap removes old weapon and spends action");
const helmet = itemFixture(gearActor, "helmet", { gearType: "armor", slot: "Head", equipped: true }, "gear");
const plate = itemFixture(gearActor, "plate", { gearType: "armor", slot: "Head/Body/Leg", equipped: false }, "gear");
await equipGear(gearActor, plate, true);
eq([helmet.system.equipped, plate.system.equipped], [false, true], "full-body armor removes overlapping slots");
sword.system.equipped = true;
eq(effectiveEquipment(gearActor).filter(item => item.system.gearType.startsWith("weapon-")).length, 1, "invalid legacy weapons cannot stack");
const bullets = itemFixture(gearActor, "bullets", { consumableType: "ammo", quantity: 3 });
const loaded = await reloadWeapon(gearActor, gun);
eq([loaded, gun.system.ammo.value, bullets.system.quantity], [3, 4, 0], "reload transfers available rounds without inventing ammunition");
const before = gearActor.actions;
await reloadWeapon(gearActor, gun);
eq(gearActor.actions, before, "empty reserve does not spend an action");

const medicineActor = inventoryActor();
foundry.applications.api.DialogV2.prompt = async () => ({ parts: 1, eligibilityStat: "magic", predivisionFate: 0 });
const medicine = itemFixture(medicineActor, "medicine", { quantity: 2, healHP: 5, consumableType: "medicine" });
medicineActor.allowed = false;
await medicine.useConsumable();
eq([medicine.system.quantity, medicineActor.system.hp.value], [2, 1], "rejected action consumes neither medicine nor healing");
medicineActor.allowed = true;
await medicine.useConsumable();
eq([medicine.system.quantity, medicineActor.system.hp.value], [1, 6], "legal medicine applies once and spends one quantity");
const demon = inventoryActor("demon");
const forbidden = itemFixture(demon, "forbidden", { quantity: 1, healHP: 5, consumableType: "medicine" });
await forbidden.useConsumable();
eq([demon.actions, forbidden.system.quantity], [0, 1], "ordinary demons cannot use items");
const ordinaryNPC = inventoryActor("npc");
const npcMedicine = itemFixture(ordinaryNPC, "npc medicine", { quantity: 1, healHP: 5, consumableType: "medicine" });
await npcMedicine.useConsumable({ parts: 1 });
eq([ordinaryNPC.actions, npcMedicine.system.quantity], [0, 1], "nonboss NPC demons need an enabling item ability too");
medicineActor.system.deathAilment = true;
medicineActor.system.hp.value = 5;
const revive = itemFixture(medicineActor, "revive", { quantity: 1, revive: true, consumableType: "medicine" });
await revive.useConsumable();
eq([medicineActor.system.deathAilment, medicineActor.system.hp.value], [false, 1], "revival clears separate Death flag even with nonzero HP");
const fiend = inventoryActor("fiend");
for (let i = 0; i < 4; i++) itemFixture(fiend, `mag${i}`, { ingested: i < 3 }, "magatama");
eq(await setMagatamaIngested(fiend, fiend.items[3], true), false, "fourth ingested Magatama refused");
eq(fiend.items[3].system.ingested, false, "carried Magatama remains un-ingested");
const multiActor = inventoryActor();
multiActor.system.magicTN = 220;
const multi = itemFixture(multiActor, "multi", { quantity: 3, healHP: 5, consumableType: "medicine" });
await multi.useConsumable({ parts: 3, eligibilityTN: 220 });
eq([multiActor.actions, multi.system.quantity, multiActor.system.hp.value], [1, 0, 12], "three item uses spend one action and three quantities, healing stays capped");
const illegal = itemFixture(multiActor, "illegal", { quantity: 4, healHP: 5, consumableType: "medicine" });
await illegal.useConsumable({ parts: 4, eligibilityStat: "magic" });
eq(illegal.system.quantity, 4, "multi-action cap rejects a fourth use before spending");
foundry.applications.api.DialogV2.prompt = async () => null;
const noRuling = itemFixture(multiActor, "unruled", { quantity: 2, healHP: 5, consumableType: "medicine" });
await noRuling.useConsumable({parts: 2, eligibilityStat: "magic"});
eq(noRuling.system.quantity, 2, "ordinary multi-action cannot infer Magic eligibility without a GM ruling");
const cancelled = itemFixture(multiActor, "cancelled", { quantity: 1, healHP: 5, consumableType: "medicine" });
const beforeCancel = multiActor.actions;
await cancelled.useConsumable({requestMulti: true});
eq([multiActor.actions, cancelled.system.quantity], [beforeCancel, 1], "cancelled item planning spends no action or quantity");
multiActor.system.magicTN = 90;
multiActor.system.fatePoints = {value: 2};
multiActor.system.hp.value = 1;
const boosted = itemFixture(multiActor, "boosted", { quantity: 2, healHP: 3, consumableType: "medicine" });
await boosted.useConsumable({parts: 2, predivisionFate: 1, eligibilityTN: 90});
eq([multiActor.system.fatePoints.value, boosted.system.quantity, multiActor.system.hp.value], [1, 0, 7], "predivision Fate enables two item uses and is paid exactly once");
const delayedActor = inventoryActor();
delayedActor.system.fatePoints = { value: 1 };
const delayedItem = itemFixture(delayedActor, "delayed", { quantity: 2, healHP: 3, consumableType: "medicine" });
foundry.applications.api.DialogV2.prompt = async () => {
  await delayedActor.update({ "system.fatePoints.value": 0 }); // Spent while the GM considers the request.
  return 80;
};
await delayedItem.useConsumable({ relayed: true, parts: 2, predivisionFate: 1 });
eq([delayedActor.system.fatePoints.value, delayedActor.actions, delayedItem.system.quantity, delayedActor.system.hp.value],
  [0, 0, 2, 1], "a GM ruling cannot use a Fate point spent while the request was open");
const single = itemFixture(multiActor, "single", {quantity: 1, healHP: 1, consumableType: "medicine"});
await single.useConsumable();
eq(single.system.quantity, 0, "ordinary single use requires no planning or unprinted TN");
let faces = [1, 3], decisions = ["reroll", "accept"], formulas = [];
globalThis.Roll = class { constructor(formula) { formulas.push(formula); this.total = faces.shift(); } async evaluate() { return this; } };
foundry.applications.api.DialogV2.wait = async () => decisions.shift() ?? "accept";
const growingPC = actorFixture("demon"); growingPC.hasPlayerOwner = true; growingPC.system.fatePoints = {value: 2};
await growingPC.levelUp({classSkill:null,extraSkill:null,offerEvolution:false});
eq([growingPC.system.strength,growingPC.system.vitality,growingPC.system.fatePoints.value], [2,3,1],
  "demon growth settles a paid Fate reroll before applying the stat");
eq(formulas, ["1d10","1d10"], "growth Fate reroll retains the growth die");
faces=[9,1];decisions=["reroll","accept"];formulas=[];
const drinkingPC=inventoryActor();drinkingPC.system.fatePoints={value:2};drinkingPC.system.curseAilment=false;
const drink=itemFixture(drinkingPC,"drink",{quantity:1,consumableType:"special",specialEffect:"muscle"});
await drink.useConsumable();
eq([drinkingPC.system.hp.value,drinkingPC.system.curseAilment,drinkingPC.system.fatePoints.value,drink.system.quantity], [12,false,1,0],
  "Muscle Drink settles the user's Fate reroll before the table effect");
eq(formulas, ["1d10","1d10"], "Muscle Drink Fate reroll retains its table die");
// p.114 gives every grenade an Agility check; Smoke changes the effect (p.118),
// not that check. Fate settles before the party can leave.
CONFIG.sounds={dice:''};game.actors=[];let escaped=0,checks=[];
foundry.applications.handlebars.renderTemplate=async(path,data)=>{if(path.endsWith('percentile-roll.hbs'))checks.push(data);return '';};
function smokeFixture({parts=1,tn=50,fate=0,boss=false}={}) {
  const a=inventoryActor();a.system.agilityTN=tn;a.system.fatePoints={value:fate};a.system.curseAilment=false;
  game.combat={started:true,combatants:boss?[{actor:{system:{isBoss:true}}}]:[],delete:async()=>{escaped++;}};
  return itemFixture(a,'smoke',{quantity:parts,consumableType:'grenade',specialEffect:'escape'});
}
let smoke=smokeFixture();faces=[80];decisions=[];checks=[];escaped=0;
await smoke.useConsumable();
eq([checks.map(c=>c.tn),smoke.parent.actions,smoke.system.quantity,escaped], [[50],1,0,0],
  'failed Smoke Grenade spends its action and grenade without escaping');
smoke=smokeFixture({fate:1});faces=[80,30];decisions=['reroll'];checks=[];escaped=0;
await smoke.useConsumable();
eq([checks.map(c=>c.result),smoke.parent.system.fatePoints.value,smoke.system.quantity,escaped], [[30],0,0,1],
  'Smoke Grenade settles paid Fate reroll before successful escape');
smoke=smokeFixture({parts:2,tn:120});faces=[80,30];decisions=[];checks=[];escaped=0;
await smoke.useConsumable({parts:2});
eq([checks.map(c=>c.tn),smoke.parent.actions,smoke.system.quantity,escaped], [[60,60],1,0,1],
  'Smoke Grenade multi-actions retain divided Agility and consume one grenade per attempt');
smoke=smokeFixture({parts:2,tn:120});faces=[30];checks=[];escaped=0;
await smoke.useConsumable({parts:2});
eq([checks.map(c=>c.tn),smoke.system.quantity,escaped], [[60],1,1],
  'successful first Smoke Grenade stops the sequence without spending a second grenade');
smoke=smokeFixture();smoke.system.consumableType='special';checks=[];escaped=0;
await smoke.useConsumable();
eq([checks.length,smoke.system.quantity,escaped], [0,0,1],
  'ordinary Smoke Ball escapes automatically without a grenade check');
smoke=smokeFixture({boss:true});checks=[];escaped=0;
await smoke.useConsumable();
eq([checks.length,smoke.parent.actions,smoke.system.quantity,escaped], [0,0,1,0],
  'boss encounter refuses Smoke Grenade before check, action and consumption');
game.combat=null;
console.log(`advancement-items: ${passed} passed, ${failed} failed`);
process.exitCode = failed ? 1 : 0;

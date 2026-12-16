// p.115: printed purchase and sale prices, with no invented price for unlisted Magatama.
import assert from "node:assert/strict";
import * as parser from "../module/importer/magatama-parse.mjs";
import { buildMagatamaSystem } from "../module/helpers/magatama-compendium.mjs";

let passed = 0, failed = 0;
const test = (name, fn) => { try { fn(); passed++; } catch (err) { failed++; console.error(name, err.message); } };
const words = [[311,87,"Name"], [364,80,"Purchase"], [434,87,"Sale"],
  [303,109,"Example"], [364,108,"2,000"], [434,108,"1,000"],
  [310,124,"Free"], [364,124,"0"], [434,124,"0"],
  [100,109,"Decoy"], [160,109,"99,999"], [220,109,"88,888"],
  [310,400,"After"], [364,400,"999"], [434,400,"999"]];
test("parse printed columns with commas and zero", () => {
  const result = parser.parseMagatamaPrices(words);
  assert.deepEqual(result.entries, [{name:"Example",buy:2000,sell:1000},{name:"Free",buy:0,sell:0}]);
  assert.deepEqual(result.errs, []);
});
test("refuse incomplete table row", () => {
  assert.equal(parser.parseMagatamaPrices(words.filter(([,y]) => y !== 108)).errs.length, 1);
});
test("refuse malformed amount", () => {
  assert.equal(parser.parseMagatamaPrices(words.map(w => w[2] === "2,000" ? [w[0],w[1],"2x"] : w)).errs.length, 1);
});
test("builder preserves explicit purchase/sale values", () => {
  const system = buildMagatamaSystem({ buy:2000,sell:1000 }).system;
  assert.equal(system.price,2000); assert.equal(system.sellPrice,1000); assert.equal(system.priceQuantity,1);
});
test("unlisted prices remain null", () => {
  const system = buildMagatamaSystem({}).system;
  assert.equal(system.price,null); assert.equal(system.sellPrice,null);
});
test("free means zero rather than unavailable", () => {
  const system = buildMagatamaSystem({buy:0,sell:0}).system;
  assert.equal(system.price,0); assert.equal(system.sellPrice,0);
});
console.log(`smt-rpg Magatama price tests: ${passed} passed, ${failed} failed`);
if (failed) process.exit(1);

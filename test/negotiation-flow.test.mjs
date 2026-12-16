import assert from "node:assert/strict";
import { SMT } from "../module/config.mjs";
globalThis.CONFIG = { SMT };
const rules = await import("../module/helpers/negotiation-rules.mjs");
let passed = 0;
const eq = (actual, expected) => { assert.deepEqual(actual, expected); passed++; };
// p.74 chart independently read from the printed arrows, not copied from config.
const chart = {
  IL: ["none", "gift", "deal", null], IM: ["question", "leave", "deal", null],
  IR: ["macca", "angry", "deal", "NR"], NL: ["hp", "angry", "IM", "NM"],
  NM: ["macca", "leave", "IM", "NR"], NR: ["item", "angry", "IR", "NM"],
  OL: ["macca", "angry", "NL", "OM"], OM: ["item", "angry", "NM", "OL"],
  OR: ["question", "angry", "OM", null]
};
for (const [node, [demand, end, white, black]] of Object.entries(chart)) {
  eq(rules.demandForNode(node), demand);
  for (const paid of [false, true]) for (const outcome of ["critical", "success", "failure", "autoFail", "fumble"]) {
    let next = node, terminal = null;
    if (outcome === "fumble") terminal = "angry";
    else if (!paid && ["failure", "autoFail"].includes(outcome)) terminal = end;
    else {
      const success = paid && ["success", "critical"].includes(outcome);
      const steps = paid && outcome === "critical" ? 2 : 1;
      for (let i = 0; i < steps; i++) {
        const edge = chart[next][success ? 2 : 3];
        if (!edge) { terminal = chart[next][1]; break; }
        if (edge === "deal") { terminal = "deal"; break; }
        next = edge;
      }
    }
    eq(rules.transitionNegotiation(node, paid, outcome), { node: next, terminal });
  }
}
eq(rules.startNode("impress", "same"), "IL");
eq(rules.startNode("offend", "opposed"), "OR");
eq(rules.startNode("normal", "neutral"), "NM");
const speaker = { name: "Example", type: "demon", system: { level: 8, behavior: { gender: "Female", age: "Adult" } } };
const subject = { name: "Subject", system: { level: 3, clan: "brute", behavior: { gender: "Male", age: "Child" } } };
eq(rules.conditionMatches({ speaker: "Female+Youth/Adult", subject: "Male" }, speaker, subject), true);
eq(rules.conditionMatches({ speaker: "Level higher than subject's", subject: "" }, speaker, subject), true);
// An empty row in a hand-built talk skill has no condition yet.
eq(rules.conditionMatches({ speaker: "  ", subject: "" }, speaker, subject), false);
eq(rules.conditionMatches({ speaker: "", subject: "Male" }, speaker, subject), true);
eq(rules.conditionMatches({ speaker: "Child", subject: "Adult/Youth" }, speaker, subject), false);
for (const gender of ["Woman", "Female"]) for (const otherGender of ["Man", "Male"]) {
  const a={type:"demon",system:{behavior:{gender,age:"Youth"}}};
  const b={type:"demon",system:{behavior:{gender:otherGender,age:"Adult"}}};
  eq(rules.classifyApproach({name:"Fixture approach",system:{talk:{impress:[{speaker:"Female+Youth",subject:"Male"}]}}},a,b),"impress");
}
eq(rules.conditionMatches({speaker:"Woman+Youth",subject:"Man"},
  {system:{gender:"Female",age:"Youth",behavior:{gender:"",age:""}}},
  {system:{gender:"Male",behavior:{gender:""}}}),true);
eq(rules.approachMode("Pester"), "demand");
eq(rules.approachMode("Stone Hunt"), "stone");
eq(rules.approachMode("Jive Talk"), "ordinary");
eq(rules.supportPlan("persuade", { outcome: "failure", met: false, terminal: "leave", subjectAge: "Child" }).allowed, false);
eq(rules.supportPlan("haggle", { phase: "demand", demand: "macca" }).allowed, true);
eq(rules.supportPlan("detain", { phase: "check", terminal: "gift" }).allowed, true);
eq(rules.supportPlan("flatter", { phase: "check", outcome: "failure", met: false, impress: false }).allowed, false);
// p.113 Wine Party says any failed Negotiation check; p.76's met-demand
// restriction belongs specifically to Flatter / Intimidate / Nag.
for (const outcome of ["failure", "autoFail"]) {
  eq(rules.supportPlan("wineparty", { phase: "check", outcome, met: false, impress: false }).allowed, true);
}
eq(rules.supportPlan("wineparty", { phase: "check", outcome: "success" }).allowed, false);
// p.76 HP demand: damage that "cannot be reduced via any means". Paying it to 0 HP
// is Death like any other damage; a PC short of the amount pays under "lethal".
const pay = (hp, amount, mode) => { try { return rules.hpDemandPayment(hp, amount, mode); } catch (error) { return `threw ${error.message}`; } };
eq(pay(50, 10, "lethal"), { pay: true, hp: 40, dies: false });
eq(pay(10, 10, "lethal"), { pay: true, hp: 0, dies: true });
eq(pay(5, 10, "lethal"), { pay: true, hp: 0, dies: true });
eq(pay(10, 10, "refuse"), { pay: true, hp: 0, dies: true });
eq(pay(5, 10, "refuse"), { pay: false, hp: 5, dies: false });
eq(pay(5, 10), { pay: true, hp: 0, dies: true });
let sweepBad = 0;
for (let hp = 0; hp <= 60; hp++) for (let amount = 1; amount <= 30; amount++) for (const mode of ["lethal", "refuse"]) {
  const r = pay(hp, amount, mode);
  if (typeof r === "string" || (r.pay && r.hp !== Math.max(0, hp - amount)) || (r.pay && r.dies !== (r.hp === 0)) || (!r.pay && (mode !== "refuse" || hp >= amount))) sweepBad++;
}
eq(sweepBad, 0);
console.log(`${passed} passed, 0 failed`);

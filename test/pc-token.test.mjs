// New fiend and human actors get linked, friendly tokens; demons and NPCs keep what the
// data says. Seen live: a hand-made human's unlinked token took a combat's EXP and macca
// while its sheet kept none. `node test/pc-token.test.mjs` (exit 0 pass, 1 fail).
import { readFileSync, existsSync } from "node:fs";

let passed = 0, failed = 0;
const ok = (c, label) => { if (c) passed++; else { failed++; console.log("  FAIL " + label); } };

const path = new URL("../module/helpers/pc-token.mjs", import.meta.url);
ok(existsSync(path), "pc-token helper exists");
if (existsSync(path)) {
  const { pcTokenDefaults } = await import(path);
  for (const type of ["fiend", "human"]) {
    for (const link of [undefined, true, false]) for (const disposition of [undefined, -1, 0, 1]) {
      const proto = {};
      if (link !== undefined) proto.actorLink = link;
      if (disposition !== undefined) proto.disposition = disposition;
      const out = pcTokenDefaults(type, { prototypeToken: proto });
      ok(link === undefined ? out["prototypeToken.actorLink"] === true : !("prototypeToken.actorLink" in out),
        `${type}: link default only when unset (${link})`);
      ok(disposition === undefined ? out["prototypeToken.disposition"] === 1 : !("prototypeToken.disposition" in out),
        `${type}: friendly default only when unset (${disposition})`);
    }
    ok(pcTokenDefaults(type)["prototypeToken.actorLink"] === true, `${type}: no data still links`);
  }
  for (const type of ["demon", "npc"]) ok(Object.keys(pcTokenDefaults(type, {})).length === 0, `${type} is left as given`);
}

const actorSrc = readFileSync(new URL("../module/documents/actor.mjs", import.meta.url), "utf8");
const pre = actorSrc.slice(actorSrc.indexOf("async _preCreate("), actorSrc.indexOf("async _preCreate(") + 800);
ok(/pcTokenDefaults\(this\.type, data\)/.test(pre), "Actor._preCreate applies the PC token defaults");

console.log(`pc-token: ${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);

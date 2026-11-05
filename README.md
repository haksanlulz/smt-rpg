# Shin Megami Tensei: Tokyo Conception

A Foundry VTT game system for the Tokyo Conception tabletop RPG, a d100 percentile system. Fiends, Demons, Humans, and NPCs, with the combat math automated.

## Requirements

Foundry VTT v13+ (verified on v14).

## Install

In Foundry, use Install System and paste the manifest URL:

```
https://raw.githubusercontent.com/haksanlulz/smt-rpg/main/system.json
```

Or install manually: put this folder at `Data/systems/smt-rpg/` (copy or symlink), restart Foundry, and pick the system when you make a world.

## What works

- Actors: Fiend, Demon, Human (player sheets), NPC.
- Items: Skill, Magatama, Gear, Consumable.
- Percentile checks with crits and fumbles, power rolls, affinity damage (weak/strong/null/drain/repel), dodge, and Fate Points (reroll, boost TN, halve damage).
- Ailments: infliction rates, start-of-turn recovery/effects, and Vitality saves. Death and Curse stack alongside the normal ailment slot.
- Buffs and debuffs (-kaja/-nda, Dekaja/Dekunda), Concentrate, and Defend, via Active Effects and the token HUD.
- Demon fusion, negotiation and recruitment, combat-end rewards, and level-up.
- Optional level-up gifts, Magatama rampages and demon skill power-up/change (pp.89–93). Import the rulebook again to load these tables, then enable each rule in system settings. A connected GM resolves the event with the player.

Initiative is `1d10x10 + agility`, grid is 2m, HP and MP are the token bars.

To play without a PDF, choose **Later** at first launch. Create PCs and opponents in the Actors directory. Create reusable skills and loot in the Items directory, then enter their names on the character’s skill schedule or the opponent’s drop list. Level-up and payout copy those items with their mechanics.

## Dev notes

No build step; the source is plain ES modules. Tests are described under Testing below. Set `CONFIG.SMT.debug = true` in the console for verbose combat logging.

The rulebook PDF is not included; page references in the comments line up with it.

## Testing

Offline suite, plain node, no framework and nothing to install:

```
node test/run-tests.mjs
```

It discovers every `test/*.test.mjs`, runs each as a child process, and exits 1 if any suite fails or fewer than 78 suites are found. A single suite runs on its own, e.g. `node test/encounter.test.mjs`. Two probes sit outside the aggregate and run when the rungs themselves change: `node test/mutation-probe.mjs` plants one defect per contract rung in a scratch copy and requires red, and `node test/assertion-audit.mjs` counts matches for every source-grep assertion, since one matching 2+ places cannot tell which use it pins.

There is no live tier. Nothing under `test/` loads Foundry; anything that has to be seen in a running client is a manual rung in `SMOKE.md`, with the expected result written down before the click.

Counts as of 2026-09-11: 13,467 lines of app source (`find module smt-rpg.mjs -name '*.mjs' | xargs wc -l`; the Python CLI importer in `tools/` is another 1,449), 7,528 lines of tests across 35 suites (`find test -name '*.test.mjs' | xargs wc -l`), 13,096 assertions passing (summed from each suite's `N passed` line in the aggregate output).

What they cover: pure rules helpers (checks, damage, affinities, ailments, fusion, action budget, barriers, fumbles, encounter and flee maths) called directly; the rulebook data tables cross-checked against each other and against printed anchors (roster, boss HP, stat growth, sample characters, importer parity); and static contract scans over the shipped modules, templates, lang file and manifest (parse, import resolution, partial paths, data-model fields, i18n). Sheet wiring and chat rendering are pinned by anchored source greps, not by Foundry.

Mutation probe, 2026-09-11: changed `>=` to `>` in `outcomeFromCheck` (`module/helpers/encounter.mjs`, the auto-fail band edge). Result: 1 of 35 suites red, `test/encounter.test.mjs` 80 passed, 1 failed, the failing assertion named `the band edge reads from CONFIG`. Source restored afterwards.

No mock or spy call assertions exist in the suite (grep for `toHaveBeenCalled`, `mock.calls`, `calledWith`, `assert.called`: 0 hits), so nothing was pruned. Policy: assert behavior and payloads, never that a function was called.

## License

Code is MIT (see LICENSE). Shin Megami Tensei: Tokyo Conception and its game content belong to their respective rights holders (ATLUS; English translation by LionWing Publishing); no rulebook text or assets are reproduced here beyond short cited excerpts in source comments, where they document the printed format the importer parses, and you need your own copy of the book to play.

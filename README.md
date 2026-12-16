# Shin Megami Tensei: Tokyo Conception for Foundry VTT

A complete game system for *Shin Megami Tensei: The Roleplaying Game — Tokyo Conception*, the d100 tabletop RPG. Build Humans, Fiends and Demons, fight with every check, affinity and ailment resolved at the click of a button, negotiate and fuse demons, and play the whole book at the table or online.

## Requirements

- Foundry Virtual Tabletop v13 or v14
- Your copy of the *Tokyo Conception* rulebook PDF, to fill the compendiums with the book's demons, skills, Magatama and gear

## Installation

In Foundry's **Game Systems** tab, choose **Install System** and paste this manifest URL:

```
https://github.com/haksanlulz/smt-rpg/releases/latest/download/system.json
```

Create a world with the *Shin Megami Tensei: Tokyo Conception* system and launch it.

## Getting started

On first launch the system offers the **Rulebook Importer**. Point it at your rulebook PDF and it builds four world compendiums, with a progress bar as it goes. The import runs in your browser and the PDF stays on your machine. The system itself carries an index of the book's demons (name, clan and level, with page references) for fusion and encounters; every stat block, skill and item comes from your PDF.

| Compendium | Contents |
|---|---|
| Demons | 194 demons with stats, affinities and skills |
| Skills | 281 skills, including demon talk skills |
| Magatama | 25 Magatama with their skills and affinities |
| Gear | Weapons, armour, accessories and consumables |

Drag a demon onto a scene and it is ready to fight. Drop a skill on a character to add it, a Magatama on a Fiend to ingest and select it, and gear on a Human to equip it.

To start building before you have the PDF to hand, choose **Later**. Sheets, rolls and combat run on characters and items you create yourself. Guided creation, Semi-Quick Start and the services that read the book's tables open once the rulebook is imported. The importer is in **Game Settings → Rulebook Importer** whenever you are ready.

## Features

**Characters**
- Human, Fiend, Demon and NPC sheets with every derived value calculated from the book's formulas
- Guided character creation and Semi-Quick Start
- Level-up with stat growth, skill learning and demon evolution
- Magatama ingestion, the Human-to-Fiend change and Fiend gear

**Combat**
- Percentile checks with criticals, fumbles and the multi-action split
- Attack, dodge and damage cards with affinities, resistances, ailments and Fate Point options
- Buffs, debuffs, Concentrate, Defend, Aid, barriers and passive skills
- Counterattacks, fleeing, ambushes and back attacks
- An optional tactical grid with movement and range on a 2 m square grid
- Experience, macca and item rewards at the end of each fight

**Exploration and the world**
- Encounter checks, the Kagutsuchi track and dungeon zones
- Demon negotiation with talk skills, demands and recruitment
- Fusion, including special fusions and rank shifts
- Shops, the party roster and item trading

**Your table, your rules**
- Every optional rule in the book, each a world setting: Alignment, Semi-Quick Start, Easing Level Restrictions, Gate Power, the boss list, Pre-Conception and the flavour tables
- A **Table Rulings** menu for the places where the text leaves a choice to the GM. [RULINGS.md](RULINGS.md) explains each one.

**Online play**
- Players act on their own characters from their own screens. The GM's client applies every shared change, so the table stays in step.

## Support

Report a bug or ask for a feature on the [issue tracker](https://github.com/haksanlulz/smt-rpg/issues). Release notes are in [CHANGELOG.md](CHANGELOG.md), and [CONTRIBUTING.md](CONTRIBUTING.md) covers development.

## License

The system's code is released under the [MIT License](LICENSE).

*Shin Megami Tensei* and *Tokyo Conception* are trademarks of ATLUS. The English edition of the roleplaying game is published by LionWing Publishing. This system is an unofficial fan project. Game content enters your world through the importer, from the rulebook you own.

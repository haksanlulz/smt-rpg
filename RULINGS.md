# Table Rulings

*Shin Megami Tensei: The Roleplaying Game — Tokyo Conception* leaves some questions open. In places the text is silent on something a program has to decide, two passages disagree, or a sentence reads more than one way. This page lists every such place the system has to settle, what it does by default, and how to change it.

Page numbers are the printed page numbers of the corrected printing (v1.2).

There are two kinds of entry:

- **Settings.** Where the choice changes how play works, it is a world setting. Open **Game Settings → Configure Settings → System Settings → Table Rulings** (GM only). Each entry shows its page, its default and the other readings; *Reset to defaults* puts every entry back. The default is the system's reading, which is usually the one the text most directly supports; where it is not, the entry says why.
- **Data and reading notes.** Where the choice is a single correction or reading that would make a poor switch, it is explained below with instructions for changing it in your own game.

## Settings

### Fly and the HP/MP maximums — `flyPools` (p.66)

> "All stats other than Agility are treated as though they are 1."

HP and MP are not stats: the book names exactly five (Strength, Magic, Vitality, Agility, Luck). But the HP and MP formulas (p.36) are built from Vitality and Magic, so a table could read Fly as shrinking the maximums too.

- **Default — maximums keep the normal Vitality and Magic.** Fly changes checks, power, resistances and saves, and leaves the HP and MP pools alone.
- *Maximums use the flattened stats.* While Flied, maximum HP and MP are worked out with Vitality and Magic at 1, and current HP and MP are capped at the lower maximums. Damage taken in that state stays taken when Fly ends. A printed boss maximum (p.123) and a maximum the GM has set by hand are not worked out from stats, so they stay as they are.

### Dark zone ambush chance — `darkAmbush` (p.240)

> "Should combat happen in a dark zone, the chance of being ambushed goes up to 50%."

The book does not say how this combines with the encounter check (p.70).

- **Default — exactly 50% in total.** One d100 decides whether the enemy has the jump. On 1–50 the enemy ambushes (or keeps a back attack the encounter check already gave them). On 51–100 an enemy result from the check becomes no surprise, and a player ambush from the check stands.
- *Extra roll.* The encounter check's result stands as rolled, and the dark adds a separate 50% chance that the enemy ambushes.

### Dark zone and ambush initiative dice — `darkInitiative` (p.240, p.71)

> "Enemies gain a +1d10 bonus to their initiative rolls." (p.240) / "The side that successfully ambushes the other gains a +1d10 bonus to their initiative rolls." (p.71)

- **Default — both dice.** These are two separate printed bonuses with no rule against combining them, so ambushing enemies in the dark roll both.
- *One die only.* An ambushing enemy side gets only its ambush die.

A back-attacked side sets initiative from Agility alone (p.71); neither die applies to it.

### Damage zone HP loss — `damageZoneHp` (p.240)

> "For each Kagutsuchi phase spent in a damage zone, a character loses 10% of their HP."

Where the book means maximum HP it says so ("10% of their max HP" for the HP demand on p.78; "recover 20% of max HP" on p.110). This sentence does not.

- **Default — 10% of current HP**, rounded down. A character at 9 HP or less loses nothing, so a damage zone alone cannot kill.
- *10% of maximum HP*, rounded down. The loss is the same at any HP and can bring a character to 0.

### Multi-action at exactly 200% — `multiAction200` (p.59)

> "If the TN … reaches 100 to 199%, the action is taken twice; if the TN reaches over 200%, then the action is taken three times."

A TN of exactly 200% is in neither band.

- **Default — two actions.** Three actions needs a TN *over* 200%.
- *Three actions.* 200% counts as the top band.

### Repelled damage and resistance — `repelResistance` (p.65)

> "Damage is nullified, and instead the attacker takes damage equal to the damage they would have inflicted."

- **Default — the damage the target would have taken.** Work the hit out against the target as normal, resistance included, and the attacker takes that.
- *The attacker's resistance.* The attacker takes the reflected power less the attacker's own resistance.

A critical hit or a fumbled dodge skips resistance either way.

### New-phase check: a critical and a fumble together — `newPassCritFumble` (p.56)

> "If all PCs fail, or if one PC auto-fails or fumbles, the party encounters enemy demons. If a PC rolls a critical, something beneficial happens instead."

The book does not say what happens when one PC rolls a critical and another fumbles on the same check.

- **Default — the critical happens instead.** "Instead" sets the beneficial event in place of the encounter.
- *Both happen.* The encounter and the beneficial event are both reported.
- *The encounter happens.* The fumble wins and the critical is lost.

### Exploration spells and the New phase — `explorationExpiry` (p.101)

> "Until the next New phase, doubles the random encounter rate." (Riberama; Estoma, Liftoma and Lightoma read the same way.)

- **Default — they cover the phase that reaches New, and end after it.** The random encounter check is made on passing New (p.56). If these spells ended on arrival, Riberama and Estoma would never touch a check.
- *They end on reaching New.* Read "until" strictly: the effect is gone before the phase that reaches New, its damage zone and its check.

### HP-fraction skills against Null, Drain and Repel — `fractionalAffinity` (p.65, p.97, p.102)

> "Skills that inflict damage to a target will explicitly say something to the effect of, 'Deals damage' or 'Drains HP/MP.' If a skill does not say that, then it does not deal damage at all." (p.97)

Skills such as Godly Light say "the target is reduced to 20% of their current HP". p.65 defines Null as "No damage, and ailments cannot be applied", and Drain and Repel as turning damage around. An HP reduction is neither damage nor an ailment.

- **Default — the reduction lands.** Null, Drain and Repel have nothing to stop. A dodge still avoids it, as with any skill that makes an attack.
- *Null, Drain and Repel stop it.* The element's absolute rating blocks the whole effect, and nothing is drained or reflected.
- *Ask the GM each time.* A prompt offers both, and the choice is recorded in chat.

Strong and Weak never change the fraction under any choice: they halve or double damage, and this is not damage.

### Three-demon special fusions and Full Kagutsuchi — `specialFusionPhase` (p.80, p.84)

> "Sacrificial fusion may be performed when Kagutsuchi is Full." (p.80) / "For these fusions, a third demon is selected, like in sacrificial fusion, but the final demon does not inherit the sacrificed demon's level." (p.84)

- **Default — they need Full Kagutsuchi.** The comparison to sacrificial fusion carries its phase requirement.
- *Any phase.* The comparison covers only how the third demon is chosen; a starred three-demon recipe fuses whatever the phase. A sacrifice added to an ordinary two-demon fusion still needs Full.

### Focus, Concentrate and Aid after combat — `setupAtCombatEnd` (p.64, p.105)

> "Once you take the named action, the concentrate bonus is lost, regardless of success or failure. If you would take an ailment while holding a concentration bonus, you lose the bonus." (p.64)

Aid falls off the same way, and Focus doubles "the next attack you make". None of the three mentions the end of combat.

- **Default — they carry over until used.** A Focus or Concentrate bonus held when the fight ends waits for its action.
- *They end with the combat.*

### Back attacks and defenseless — `backAttackDefenseless` (p.71)

> "A back attack is an ambush executed with flawless efficiency … Additionally, the side being back attacked is inflicted with Shock."

An ambushed side is defenseless until each character's first action.

- **Default — defenseless and Shocked.** A back attack is an ambush, so the ambush's defenseless state applies, and Shock comes on top of it. The difference shows when a character saves against Shock before acting.
- *Shocked only.*

### Demon stat growth into a stat at 40 — `cappedGrowth` (p.49)

> "When leveling up, characters have 1 point to add to their stats. They can never go above 40. Humans and fiends may apply this point to any stat of their choice. Demons must refer to the Demon Stat Growth Table on Pg. 34, roll 1d10, and apply the point as specified."

- **Default — the point is lost.** The table decides where a demon's point goes, and it cannot go there.
- *The player picks another stat.* The point is kept and placed in a stat below 40.

This applies to level-ups, demon creation above the listed level, and fusion or evolution level gains. A table face that is the player's choice anyway (9 and 0) is always chosen.

### Fixed power and bonus dice — `fixedPowerDice` (p.59)

> "When using fixed power, do not roll any dice, but rather treat the roll as though it had been a 5."

Only matters when the optional fixed power rule is on (System Settings → Fixed power (optional)).

- **Default — the whole roll is 5.** No dice are rolled, so bonus dice from Powerful Strikes, Powerful Spells or Item Pro add nothing.
- *Every die counts as 5.* The ordinary die and each bonus die count 5 apiece, so Powerful Strikes makes the roll 10.

### Stone and Fly: halving and doubling damage — `ailmentDamageOrder` (p.66)

> "You halve damage from all attacks that are not Phys, Force, or Almighty elements." (Stone) / "All damage received is doubled." (Fly)

The order of these against resistance is not stated. Poison's "halve damage from your attacks" and Retaliate's "damage dealt is doubled" apply to the damage, after resistance.

- **Default — after resistance.** Work out the damage as normal, then halve or double it.
- *Before resistance.* Scale the power together with the affinity multiplier, then subtract resistance. This makes Stone stronger and Fly weaker.

### "Strong All" and Almighty — `allIncludesAlmighty` (p.40, pp.126, 131)

Vishnu, Amaterasu and others print "Strong All". The book never says what "All" covers. Masakados gives "a Null affinity to all elements besides Almighty" (p.40), which has to name Almighty as the exception, and Noah shows that Almighty can be resisted.

- **Default — "All" includes Almighty.**
- *"All" leaves Almighty out.* Almighty stays normal unless the block names it.

This is read when the rulebook is imported. After changing it, import the rulebook again (Game Settings → Configure Settings → System Settings → Rulebook Importer → Open Importer); demons already placed in the world keep the affinities they were created with.

### A failed demand approach — `demandFailure` (p.76)

> "When you use an approach talk skill that demands macca or items to start a negotiation, you only make one Negotiation check."

The book says what success and a critical do, and a fumble is Angry as always. It does not say what an ordinary failure does when the space's demand was met, which would normally follow the black arrow.

- **Default — the talk ends on this space's Break.** There is only one check, so there is no next space.
- *A met demand follows the black arrow.* The talk then ends on that space's Break, with no further check.

### What can trigger Counter — `counterChains` (p.70, p.110)

> "These attacks cannot trigger the Counter skill." (the free strikes after a fumbled flee, p.70)

Counter, Retaliate and Avenge trigger when hit by a Phys attack (p.110). The book excludes nothing else.

- **Default — only the printed exclusion.** A counterattack can be countered in turn (each link is its own 50% chance), and so can the strike a demon makes after a failed talk, or an attack that a fumble turned onto an ally.
- *No chains.* Counterattacks, failed-talk strikes and fumble-redirected attacks cannot trigger the Counter family either.

### A buff or debuff that meets one full stat — `debuffAxisCap` (p.96)

> "the same effect may only stack up to four times ... skills that produce similar effects, such as Fog Breath, count towards this limit."

Debilitate lowers physical power, magical power, hit rate and resistance at once. If four Rakunda are already on the target, the resistance part is full; the book does not say whether the rest still lands.

- **Default — it lowers the stats with room.** Each stat takes the cast up to its own limit; a full stat gets nothing.
- *It has no effect at all.* The fullest stat decides for the whole skill.

### What Dekunda removes — `dekundaScope` (p.101, p.105)

> "Remove the effect of all "-nda" debuff spells from all allies." (Dekunda)

Fog Breath, War Cry and Debilitate lower the same stats and count toward the same four-stack limit, and Provoke lowers resistance while raising power. None of them is an "-nda" spell.

- **Default — only Tarunda, Sukunda and Rakunda.**
- *Every debuff except Provoke.*
- *Every debuff, Provoke included.* Provoke's power boost goes with it.

Dekaja is unaffected: every "-kaja" buff is already named "-kaja".

### Group buffs and debuffs: one roll or one each — `aoeBuffRoll` (p.96)

> "the stat changes these skills provide are always determined by a roll of 1d10"

- **Default — one roll for the whole cast.** Like a group attack's single power roll, every target gets the same amount.
- *Each target rolls its own.*

### HP, MP and ailments through a form change — `formChangeResources` (p.85)

> "Recalculate Values" (manifestation)

A demon PC that manifests a new demon, fuses or evolves becomes a new form. The book recalculates its values and says nothing about recovery or ailments. A real level-up still recovers as normal (p.49).

- **Default — keep current HP, MP and ailments.** HP and MP stay where they were, lowered to the new maximum if it is smaller. Curse, Death and other ailments stay.
- *The new form starts full and healthy.* It takes the card's condition and full HP and MP.

### Limited-use skills through a form change — `formChangeUses` (p.96, p.110)

- **Default — uses already spent stay spent** until their period (combat, scenario) ends.
- *The new form starts with fresh uses.*

### Fleeing: does the escapee count — `escapeeCounted` (p.70)

> "if there are more friendly combatants than enemy combatants"

- **Default — the escapee counts.** They are a combatant on their side until they get away.
- *Only the escapee's allies count.*

### Endure against reflected damage — `endureReflect` (p.110, p.65)

> "When hit with an attack from an enemy that would reduce you to 0 HP, instead survive the attack with 1 HP." (Endure)

When a target Repels, "the attacker takes damage" (p.65). The attacker is not hit with an attack from an enemy; their own attack came back.

- **Default — no.** Reflected damage can knock out a character with Endure.
- *Yes.* Endure saves them from their own reflected attack too.

### An HP demand larger than the HP held — `hpDemandShort` (p.76)

> "The demon demands an amount of the PC's HP equal to 10% of the demon's own max HP. This damage cannot be reduced via any means, such as resistance or fate points."

The demand is damage, so paying it down to 0 HP is Death, and nothing (resistance, Fate, Endure) softens it. The book does not say whether a PC with less HP than the demand may still choose to pay.

- **Default — the PC may pay.** HP drops to 0 and the PC dies, as with any other damage.
- *The PC cannot pay more HP than they have.* The demand cannot be met, and the talk goes on as for any unmet demand.

### Gate Power encounter counts — `gatePowerGuide` (pp.237, 274)

> "Assuming they are not Boss enemies, then you can have a number of these demons appear equal to about half the number of PCs." (p.237)

p.237 and p.274 both give encounter sizes against an area's Gate Power, and they disagree. p.237 puts demons from GP to about GP+10 at about half the number of PCs and gives a Boss one or two minions. p.274's table allows GP-level demons up to the number of PCs, calls GP+10 a boss, and gives bosses one to three minions. Both are guidance only: the encounter builder warns and never blocks a group.

- **Default — the p.274 table.** Its "(ish)" bands are split at the midpoints between the printed figures (+7, +12, +19).
- *The p.237 guideline.* Below GP, as many as the GM likes; GP to GP+10, about half the PCs; above that, no printed count. p.237's boss counts (a Boss near GP+10 with one or two minions) are not used: the encounter builder never offers Boss-trait demons.

"About half" rounds up, so a party of one or three still meets one or two. Rounding down (p.53) would give a lone PC no powerful foe at all, which the word "about" does not suggest.

### Kills printed without a chance — `certainKill` (p.104, p.65, p.69)

> "Instant Kill all Sleeping targets." (Eternal Rest, p.104) / "an effect rate can never be lower than 5% nor higher than 95%." (p.69)

Eternal Rest prints no chance for its kill. Instant Kill is still an ailment, and effect rates are modified by affinity and kept between 5% and 95%.

- **Default — certain.** No chance is printed, so none is rolled: every sleeping target dies unless its affinity stops the ailment outright (Null, Drain or Repel).
- *A 100% effect rate.* The kill is rolled as a 100% effect rate: Strong halves it, Weak doubles it, and the result is kept between 5% and 95%.

### Favorite Subject for demons — `favoriteSubjectDemons` (pp.270–271)

> "Requires: Human or Fiend" (p.270)

School Life (p.271) lets a demon in Human Form be a student, and a student's "Expert skill" is read as Favorite Subject (see the reading note below). The Requires line on p.270 leaves demons out.

- **Default — a demon in Human Form may take it.** Its benefits apply only while in Human Form, as for a Fiend.
- *Humans and Fiends only, as printed.* Demons can take Professional but not Favorite Subject.

## Data and reading notes

### Fog Breath costs MP (p.106)

Every printing lists Fog Breath, in the skill chapter and in each stat block that has it, with a cost of 30 **HP**. It is a support skill that is an MP skill in the source game, and the system charges **30 MP**.

To play it as printed, add this to a world script or macro that runs at startup:

```js
Hooks.once("init", () => { delete CONFIG.SMT.skillCostErrata.fogbreath; });
```

Then re-import the rulebook (Game Settings → Configure Settings → System Settings → Rulebook Importer → Open Importer). Fog Breath items already in the world keep the cost they were imported with; edit them on the item sheet, or re-import.

### Aid is rolled on Luck (p.64)

Aid prints "Check: Luck" and "Type: Magical Attack". The system rolls Luck. Mute stops "spells or magic attack skills" (p.66); Aid is a basic action, not a skill, so a Muted character can still Aid. A table that reads the Type line as making Aid a magic attack can have the GM disallow it while Muted.

### Misprinted skill names in stat blocks (pp.173–174)

Shiki-Ouji's block lists "Mute Eye" and Oni's lists "Dark Blade". No skill by either name exists; the skill list has Mute Gaze and Dark Sword. The importer reads them as Mute Gaze and Dark Sword. Other spelling variants it treats the same way are listed in `NAME_VARIANTS` in `module/helpers/skill-compendium.mjs`.

### Pixie learns Zio at level 2 (pp.44–45)

The starter-demon page gives Zio at LV2 and the stat block on the next page at LV1. The importer uses p.44 and reports the mismatch on every import. Edit the skill's level on the demon's sheet to use the other.

### Summoning an outer god spends the Magatsuhi (p.62)

Reason to Act's outer-god summon "use[s] the Magatsuhi": the 50,000 points are spent, not just needed. To play it as a threshold, add the points back on the party sheet after the summon.

### Alignment ties (p.88)

A character's Alignment is "the alignment they have the most points in". On a tie the system keeps the Alignment already held; with none held, it takes the one just rolled. Change it on the character sheet if your table breaks ties another way.

### Fountain of Life revives to 1 HP (p.119)

"Revive from Death — 400 macca" does not say how much HP the revived character has. The Fountain revives to 1 HP; further healing is bought separately at the usual price. The figure is `CONFIG.SMT.shopServices.reviveHp`.

### Riberama checks twice (pp.101, 117)

Riberama "doubles the random encounter rate". The book prints no base rate to double, so the New-phase encounter check is made twice while it lasts.

### Getting lost in a dark zone (p.240)

The book says a party that fails to see its way "waste[s] time wandering around, lost", without a figure. The system reports it and leaves the time lost to the GM (advance Kagutsuchi by hand if you want it to cost a phase).

### Holding Counter, Retaliate and Avenge together (p.110)

Each prints its own 50% chance. The book does not say what happens when one character has more than one. The system gives one chance per hit, using the strongest skill held.

### Which boss pays Fate for a minion (p.123)

Bosses "can use fate points on their minions". The system treats a non-PC on the same side as a living boss as its minion, and when there are several bosses the one with the most Fate pays. Give each minion its own Fate on its sheet if your table tracks this differently.

### School Life's "Expert skill" is Favorite Subject (pp.270–271)

School Life says a student gets an "Expert skill". No skill by that name exists. The system reads it as Favorite Subject, which is a student's specialist subject. Whether a demon in Human Form can take Favorite Subject is the `favoriteSubjectDemons` setting.

### Outfits give +5 Dodge once, chosen by the GM (p.270)

A Professional or Favorite Subject keyword can come with clothes that give +5% Dodge, and some subjects "have no archetypal clothes". The GM picks the outfit worn on the sheet, which is how the GM judges whether a keyword has clothes. One outfit is worn at a time, so the bonus is +5 at most.

### Semi-Quick Start (p.35)

Semi-Quick Start replaces ten levels of advancement with "+1 to all stats, +3 to your highest stat" and one extra skill. The system grants no class skills for the ten levels skipped. A fixed gain that would take a stat past 40 is lost, and the prompt and chat card say how many points the cap swallowed. Only the GM can apply it.

### A dead character's level-up and session recovery (pp.49, 66–69)

Death is cured only by revival magic, items or the Fountain of Life (p.67). A level-up's full recovery and the end-of-session recovery skip a dead character; revive them first.

### When the dodge roll comes before Curse's mishap (p.67)

Curse's mishap is rolled when a character takes an action. A dodge is not one of the actions p.63 lists and does not roll a mishap; a cursed character's attack does.

### A declined save (p.69)

"You may choose to make a save" at the start of a turn. Freeze and Shock end automatically after a failed save; declining is not failing, so a character who declines gets another chance to save next turn instead of the automatic recovery.

### Bonus drops and Lucky Find (p.69, p.110)

After combat the GM rolls for a bonus drop; a character with Lucky Find "make[s] this roll instead of the GM". With more than one Lucky Find holder the system asks which one rolls, and the party rolls once.

### Splitting macca (pp.69, 123)

The book says how much macca a defeated demon gives, not how the party shares it. By default the total is divided evenly, rounded down. **System Settings → Macca Distribution → Per Character** gives the full amount to every PC instead.

### Magatsuhi uses the printed EXP (p.62)

Gathering Magatsuhi gives "10% of the demon's EXP value". The system uses the EXP printed in the demon's drops, before boss, Boss List, raised-demon or party-level adjustments.

### Firearms on the optional grid (pp.71, 114)

The grid rules give physical attack skills a range of three squares and say nothing about firearms or grenades. They reach anywhere in line of sight by default. **System Settings → GM ruling: firearm and grenade range** sets a limit in squares.

### Noah's affinities before the first Aurora (pp.105, 232–233)

Noah's first form starts with the affinities its stat block prints. Each Aurora sets the weakness to the next of Ice, Fire, Force and Elec in turn, starting from Ice, and repels the other three.

### Replicate's copies (p.105)

"Create three copies of the caster." Copies start with full HP and MP and no ailments or Death; everything else is copied.

### Summoned combatants roll initiative (p.105)

Demons a boss summons are "add[ed] to the combat" and roll initiative normally; they act this round if their place in the order has not passed.

### Icy Death once per round (pp.96, 213)

The profile says Black Frost uses Icy Death "only once he is half HP or lower". That is advice for running him, so the system enforces only the once-per-round limit and leaves the HP threshold to the GM.

### Selling before the Conception (p.269)

With pre-Conception money on, "When buying things" prices are in yen. Sales still pay macca, because only buying is mentioned.

### Ammunition (pp.48, 63, 114, 118)

A newly built gun is fully loaded. Reloading tops up a gun that is not empty. A shotgun's two-target shot uses one check, one power roll and one bullet. Change ammunition on the item sheet if your table plays these differently.

### Handing items over (pp.114–115)

One throw or hand-over moves any quantity of one item, and picking an item up checks only that it is on the same scene, not the distance.

### Item Pro and grenades (pp.110, 114)

Item Pro works "when using items"; grenades are items, so they get its bonus die.

### Stone shattering (p.66)

A Stoned character "struck with a Phys element attack" may shatter. Any Phys hit counts, including one their affinities null, drain or repel.

### Sleep and the save (pp.66, 69)

At the start of a sleeping character's turn the optional save is offered first (p.69). HP and MP recover only if Sleep remains after that save.

### Poison and the action it rides on (pp.58, 66)

Poison drains HP when a character takes an action, before the action's cost is paid. If the drain kills them, the action is cancelled.

### Panic's "lowest-cost skill" (p.67)

When Panic makes a character pay "the cost of your lowest-cost skill", costs are compared by their printed numbers whatever the resource, and a cost larger than what remains takes what remains.

### Drain counts the HP actually lost (pp.103, 110)

Drain skills take back a share of "the damage dealt". The system uses the HP the target actually lost, so overkill damage drains nothing extra.

### Criticals against HP-fraction skills (pp.64, 103)

A critical doubles a skill's effects. Skills that set HP to a fraction (such as "reduced to 20% of their current HP") keep their printed result on a critical.

### Fate stays open until the card is committed (p.59)

Fate can be spent on a roll until "the game has moved on". The system treats committing the roll's chat card as moving on.

### A Counter strike is one strike (pp.59, 96)

Counter grants "one free opportunity to make a basic strike". It cannot be split into a multi-action.

### Double Tap's two Shoot actions share targets (p.106)

Both Shoot actions use the targets chosen when Double Tap is used.

### An NPC's heal does not hold its place in the list (p.69)

An NPC that heals at half HP still moves on to the next skill in its sequence.

### Negotiation inside one action (pp.72, 75)

Starting a negotiation costs the action that starts it; the whole conversation then runs within that action.

### A duplicate demon leaves, even on a fumble (pp.73, 75)

A demon the party already has a card for "will simply leave". The system keeps that even when the check fumbles.

### Talking to a duplicate with eight cards (p.73)

With eight or more cards the party cannot start a negotiation that could add a card. A demon whose species the party already holds can still be talked to, since it cannot give a new card.

### Rag's Jewelry and the card limit (pp.73, 120–121)

The eight-card limit also stops an Element or Mitama from Rag's Jewelry joining when the party is full.

### Fusion results above the party level (pp.43, 80, 85)

A PC fusing themselves cannot become a demon above the party level. A fusion that makes a card can make one above it; the card cannot be manifested until the party catches up.

### Rank fusion uses the demon's current level (p.81)

"One rank higher or lower" is measured from the ingredient's current level, not its species' listed level.

### Mitama's Fate penalty (pp.84–85)

Mitama fusion gives "-1 to the demon's maximum fate points". The penalty stays through further Mitama fusions and is dropped when the demon becomes a different species.

### Phases per scene and per combat (pp.55–56, 301)

Kagutsuchi advances one phase "per combat completed" automatically in dungeons, and the GM advances it for scenes from the Kagutsuchi tracker.

### Remote party members and exploration (pp.56, 101, 240)

Checks that "someone in the party" makes, and effects such as Estoma, use the whole active roster, wherever its members are.

### Estoma remembers the caster's level (pp.101, 117)

Estoma keeps away demons "a level lower than the user", measured when it is cast.

### Damage zones and Poison (p.240)

A damage zone's "20% chance to inflict Poison" is modified by each character's Ailment rating, as any ailment chance is.

### Previously learned class skills (pp.34, 49)

"You may not select a skill you've already learned": a class skill once learned and later forgotten cannot be picked again as a free class skill.

### Viles and Tyrants as PCs (p.43)

The book advises limiting Vile and Tyrant demons to bosses. Character creation offers them anyway; the GM decides.

### Eased beginner demons keep their level (p.43)

With Easing Level Restrictions on, a beginner demon listed above the recommended level keeps its listed level.

### Special pre-Conception skills and the skill limit (pp.34, 269–270)

Human Form, Professional and Favorite Subject do not count toward the eight-skill limit. The book leaves this open: p.34 limits a character to eight learned skills, p.270 lists all three as Passive skills, and p.269 grants Human Form "in addition to their normal starting skills" without saying the same of the other two. The system keeps them on the sheet's Pre-Conception section rather than as skill items, so they never take a slot. A table that wants them to count can have the player forget one ordinary skill by hand for each special skill taken.

### Prayer does not cure Death or Curse (pp.67, 104)

Prayer removes "all ailments other than Fly". p.67 says Death is cured only by revival and Curse only at a Fountain of Life. The system keeps those two limits, so Prayer cures every other ailment. A table that lets Prayer's own wording win can clear Death or Curse by hand on the sheet after a Prayer.

### Multi-action at 201% or more (p.59)

At 201% or more "the action is taken three times". The system lets the player take it twice instead (dividing the TN by two), since choosing to multi-action at all is optional. A table that reads the band as fixing the count can hold players to three.

### Demand approaches pay the space's demand first (pp.74–76)

Pester, Begging, Threaten, Trade and Loan start a negotiation on its starting space, so the system asks for that space's demand before their single check, as any negotiation does. The single check then decides the outcome.

### A demand approach that succeeds without the demand met (pp.75–76)

"Should the check succeed, you gain" the rewards: the system gives the Deal on a success whether or not the space's demand was met.

### Support-check fumbles (pp.75–76)

A fumbled support talk skill check gives Curse, as any fumble does. Only the skills whose text names the penalty (Flatter, Intimidate, Nag and the like) also make the Break Angry.

### Semi-Quick Start's highest stat (pp.35, 57)

"+3 to your highest stat" picks the highest base stat, before Magatama and gear bonuses.

### Changing Magatama (pp.36, 39)

Swapping a fiend's Magatama keeps current HP and MP, lowered to a new, smaller maximum. A higher maximum does not raise current HP or MP.

### Boss Fate (pp.59, 69, 123)

Party Fate refreshes when a new session starts. Bosses outside the party keep whatever Fate their sheet holds; set it on the sheet for each appearance.

### Shared loot (p.69)

"You gain the item drops listed": item drops go to one PC's inventory (the first eligible by actor order) and can be handed round from there.

### Bonus drops with no foe defeated (p.69)

"After combat, the GM makes a percentile roll". The bonus-drop roll is offered after any combat that started, even one where no foe was defeated; the GM can skip it.

### A New-phase boon and an encounter together (pp.56, 301)

The `newPassCritFumble` setting covers every character's roll within one New-phase check: one character's critical and another's fumble are read together under it. Only separate party checks, such as Riberama's two checks, give independent results, which are reported together for the GM to resolve in the order they like.

### Paying rewards (p.69)

Rewards are gained "at the end of combat". The combat tracker's Pay Out button pays for every foe marked defeated and not yet paid, whenever the GM presses it, so the GM can pay at the end or after each kill. It never pays the same foe twice.

### Attacks left open when a fight ends

The book does not say what happens to an attack whose Dodge or damage is still unanswered when the fight ends. Ending the combat cancels it: each target still waiting is marked cancelled, an unanswered counterattack offer lapses, and the attacker is free to act again. A target already resolved keeps its result, and a card being resolved at that moment finishes first. To let such a hit land, press Apply Damage before ending the combat.

### Items before the Conception (p.271)

> "No items other than Medicine exist."

With pre-Conception money on, the shop sells Medicine alone, and a purchase of anything else is refused. Gear a character starts with, and items demons drop, still arrive as usual ("anything beyond that comes from demons as item drops"). To sell more before the Conception, turn pre-Conception money off for the shopping trip.

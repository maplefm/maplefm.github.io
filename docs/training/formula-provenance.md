# Combat formula provenance and replacement status (Dev Cycle 2, Dec 18 2026)

**The prohibited fan database was not opened, searched or used to make this file.** Everything below comes from
Club FM's own records: `reference/game-mechanics.md` ("Where sources disagree", where W is the MapleStory Classic
Wiki and M is the legacy source), `tools/training/provenance.json`, the code, and approved game data in the repository.

Source classes: **GD** is Classic World game data (maplestory.io, versions 1 and 1.2). **wiki** is the MapleStory
Classic Wiki (approved bot account, copy of Nov 29 2026). **legacy** means the formula was taken before Nov 19 2026
from the source the project no longer allows. **assumption** is Club FM's own modelling choice.

Production keeps the legacy formulas until a replacement is measured and the owner approves it. Every training
result is marked provisional ("legacy-combat" in its provenance, low confidence).

## How much the rankings depend on them

`tools/training/formula-compare.cjs` swaps one legacy formula at a time for the wiki's form, in a copy of the
engine, and reruns the fastest ranking for every job at levels 1 to 100 (1,374 cases; live world, Dec 18).

| Swap to the wiki form | Best pick changes | New best outside old top 3 | EXP/h change: median (10th to 90th percentile) |
|---|---|---|---|
| Accuracy = DEX/3 + LUK/6 + 5 | **1,072 (78.0%)** | 563 | **-24.4%** (-59.6% to 0%) |
| Hit curve 5 x gap + 255 (band not specified) | 120 (8.7%) | 78 | 0% (0% to +2.3%) |
| Spells never miss | 104 (7.6%) | 97 | 0% (0% to +1%) |
| Mastery x 0.8 | 63 (4.6%) | 19 | 0% (0% to +5.3%) |
| Thief secondary = DEX | 5 (0.4%) | 0 | 0% |
| Claw flat attack /100 | 4 (0.3%) | 0 | 0% |
| All six together | 814 (59.2%) | 527 | 0% (-44.8% to +10.2%) |

**Conclusion:** player accuracy is the one formula that decides most recommendations. It is also the cheapest to
measure, because the in-game Stats window shows accuracy directly (protocol M4). It should be measured first.
Full output: `evidence/formula-compare.json` in the Cycle 2 handoff.

## Formula by formula

| Formula | Where | Current provenance | Approved evidence we hold | Inputs, units | Replacement status | Validation |
|---|---|---|---|---|---|---|
| Physical damage range | classic-dmg.js phys | legacy (mastery x0.7, AP/50, thief STR+DEX). Weapon multipliers: GD and wiki agree | wiki: mastery x0.8, AP/100, thief DEX | STR/DEX/LUK (points), weapon attack, skill % (GD), mastery level → damage per line | **Candidate (wiki form) built and compared; not adopted.** The custom preset already bypasses it with the player's own Stats-window range | M1: Stats-window range at 3 stat splits x 3 weapons per class |
| Magic damage range | classic-dmg.js magic | legacy: mad/100 x (INT/2 + MATK) x (1 + INT x mastery/125) | wiki: (Basic + Magic/7) x ((2 Magic + INT)/100 + 1). Our record doesn't define Basic and Magic | INT, magic attack, spell base (GD) | **Unavailable**: can't be implemented from our record; the wiki is down (522 since Nov 30). Energy Bolt 20 example: 435 to 507 (wiki) vs 854 to 908 (legacy), so the two forms differ by about 2x | M2: 50 hit numbers of one spell at fixed INT and MATK on a 0-MDEF monster |
| Monster defense | classic-dmg.js defMult | legacy: damage x 100/(DEF + 100) | none: the wiki states no alternative | WDEF/MDEF (GD) | **Unavailable**: no approved form. Kept, provisional. Matters for Iron Hog and Fairies | M3: the same attack on a 0-defense and a high-defense monster of equal level |
| Player accuracy | classic-dmg.js acc() | legacy: per class, with level (Lv 30 warrior 49) | wiki: DEX/3 + LUK/6 + 5 (Lv 30 warrior 15) | DEX, LUK, level; skill bonuses (GD) | **Candidate built and compared (78% of best picks change). Not adopted.** Custom preset takes the player's own accuracy | **M4 first**: one Stats-window screenshot per class at 3 levels |
| Hit chance curve | classic-dmg.js hitChance | legacy: A = ACC x 100/(10 x gap + 255), f-band | wiki: 5 x gap + 255, "wider band" (band width not recorded) | accuracy, monster avoid and level (GD) | **Partial candidate** (divisor only, legacy band) | M5: hits vs misses over 200 attacks on 3 monsters |
| Spells can miss | classic-dmg.js | legacy: same roll | wiki: never miss | | **Candidate built and compared** | M5 on a mage |
| Attack speed, cast time | classic-dmg.js | frames GD; rounding rule and 810 ms legacy | wiki: staff cast 870 ms | weapon speed tier, frames (GD) | Kept. Frame data is approved. The rounding is checked by M6 | M6: casts counted over 60 s per speed tier (video) |
| Critical hits | classic-dmg.js crit | wiki (Critical hit page Nov 6): 5% +20%; skill numbers GD | wiki, GD | | **Approved**. Warrior base 6% (wiki) vs 5%: small | none needed |
| Skill multipliers, targets, MP | classic-skills.json | GD | GD | per skill level | **Approved** | none |
| Elements | classic-dmg.js elemMult | GD codes; multipliers wiki-confirmed | GD, wiki | | **Approved** | none |
| Level gap penalty | classic-dmg.js gapMult | wiki (the legacy source says the same) | wiki | levels | **Approved (wiki)** | none |
| Damage variance | min/max/avg | follows from the mastery and range formulas above | as physical and magic | | **Inherits** physical and magic status | M1, M2 |
| Hits per kill, time per kill | onMob | arithmetic on the above, plus the 80% / 8 s bar (assumption) | derivation only | HP (GD) / average line | **Derived**, so it carries every input's status | M9 runs |
| Incoming damage (potions) | train-model.js touch() | assumption (GEAR, TOUCH tables), unsourced | none | monster attack, accuracy (GD); class defense (assumption) | **Unavailable as a fact**: kept as a labelled estimate | M9: potions used per hour on 5 maps per class |
| Respawn supply | classic-dmg.js mapHour | assumption 7.56 s, 3 of 4 points | wiki timers on a few maps | | Kept. It rarely limits kills (Cycle 1) | M7 |
| Walking between kills | trainwalk.json | simulation + 1 owner run | empirical n=1 | | Kept, low confidence | M9 |

## What would replace a formula

1. Collect a protocol's readings (screenshots or counts only: no memory reading, no automation).
2. Put them in a data file with date, class, level, stats and game version.
3. A test compares the legacy form and the wiki form against the readings. Whichever falls inside the measured range
   in 95% of readings wins. If neither does, the readings fit a new form, documented with its data.
4. The owner approves the switch, which then becomes a normal pull request with before and after rankings.

Ordered by impact per effort: **M4** (accuracy: about 12 screenshots), then M5 (hit counts), then M2 (magic: one
mage, 50 hits), then M1, M3, M6, M9.

## Version

These statements apply to Classic World game data 1.2 and the Nov 29 2026 wiki copy. The Dec 9 update (v3.0.0) is not
in published game data yet, so no formula here is confirmed for it.

## Dev Cycle 3 update (Dec 19 2026)

1. **Population.** The comparison now covers only characters that can exist (1st jobs from 10, 2nd jobs from 30): 1,174 job-levels instead of 1,374. Player accuracy alone changes **77.5%** of best picks (910), 413 outside the old top 3, median EXP/h -22.6%. All six wiki forms together: 58.6%.
2. **Competing accuracy formulas** (tools/training/measure.cjs): legacy (per class, with level); wiki DEX/3 + LUK/6 + 5, rounded down or to nearest (rounding not stated); and, as a labelled hypothesis from older game versions only, 0.8 DEX + 0.5 LUK, rounded down or to nearest. None is verified. No approved source other than the wiki states a formula, and the wiki has been down since Nov 30.
3. **Existing evidence can't decide.** The one logged run (Assassin 44, West Rocky Mountain III) fights monsters of level 4 to 23: every candidate gives 100% hits there, so it is consistent with all of them. No other observation in the repository records accuracy.
4. **M4 is therefore the next step, and it is small.** 2 Stats-window readings would separate all 10 pairs of candidates in theory; the plan uses 12 so each class family is read at two levels and DEX and LUK weights are each checked twice (`node tools/training/measure.cjs design`). A reading is an exact integer, so one disagreement rules a candidate out. If no candidate fits, the result says the formula is unknown and the legacy one stays, labelled provisional.
5. **Weapon multipliers (new lineage finding, thread 05).** The v3.0.0 changes to one-handed swords, axes, blunts and crossbows (WMULT, RANGED) came from the Dec 9 client readings, which thread 05 traced to screenshots of a post by the prohibited source's author. They are now listed as `weapon-multipliers-v3` (provisional, low confidence) in provenance.json; whether the Dec 9 owner exception still stands is the owner's decision. Replacement: maplestory.io v3 data, or M1 damage ranges.
6. **OSMS Data Explorer** formulas (thread 05: research only, licence and method unstated) were not used; they could only suggest another candidate to add to M4, never a value.

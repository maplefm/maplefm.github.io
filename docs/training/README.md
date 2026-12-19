# Training model (branch `training-model`, Dec 18 2026; result/2 and plan/2 from Dev Cycle 2)

Status: **Implemented offline, tested offline.** Not linked from any page, not used by any workflow, not published. Nothing on main changes until the owner approves a merge. Owner: thread 04 (game accuracy). The page that will use it is thread 01's `training-ui` prototype.

## What it does

Given a character (job, level, world, mesos, gear preset, whether they're still on Maple Island) it returns every map they could train on, checked for access first, then ranked eight ways, with EXP an hour, mesos an hour (gross, liquid, market, jackpot drops, HP, MP and other costs, net), what each number rests on, and what it can't say.

| File | What |
|---|---|
| `assets/train-access.js` | `TrainAccess`: map eligibility. A map graph from world.json portals, boats, cabs and VIP taxis; who can reach what; four states. Runs before any ranking. |
| `assets/train-model.js` | `TrainModel`: combat and EXP (through the existing engine), money, ranking modes, Pareto set, progression planner. |
| `assets/classic-dmg.js` | Unchanged engine apart from the Maple Island fix (branch `fix/maple-island-eligibility`, PR 950). |
| `tools/training/provenance.json` | Where every formula and constant comes from, and what replaces the ones from the prohibited source. |
| `tools/training/coverage.cjs` | Every job and build at every level: what ranks, what doesn't, and the old ranking beside it. |
| `tools/training/export-eligibility.cjs` | The eligibility rules in thread 06's proposed `clubfm.training.eligibility/1` file shape. |
| `tests/training-model.cjs`, `tests/training-model-faults.cjs` | 101 checks on a made-up world (106 with the live world.json); 17 planted faults, each caught by a named check. |

## Interface

```js
// browser: <script src="/assets/classic-dmg.js"></script><script src="/assets/train-access.js"></script><script src="/assets/train-model.js"></script>
// node: const TrainModel = require("./assets/train-model.js")
const model = TrainModel.create({
  world,                         // live branch data/world.json
  skills,                        // assets/classic-skills.json
  mobs,                          // data/mobs.json (meso and drop rates)
  itemdb,                        // data/itemdb.json (NPC sell prices)
  prices: { windia, zenith },    // data/summary-public.json, data/summary-zenith-public.json (public, after the members' hold)
  runs,                          // data/trainruns.json (optional: observed EXP and walk tuning)
  shops,                         // optional: the item guide (live data/itemguide.json): NPC shop prices for arrows
  expTable                       // optional { source, levels: { "1": 15, ... } }; without it time-to-level is null
});
model.evaluate(character, { objective, now, include_unknown_access, weights }) // -> clubfm.training.result/2
model.plan(character, targetLevel, objective)                                 // -> clubfm.training.plan/3 (greedy, money simulated)
model.plan_best(character, targetLevel)                                       // -> clubfm.training.plan/3, method "best_funded"
model.expToNext(level)       // { value: number|null, source: string|null }; null today (no approved EXP table in the repo)
model.advancement()          // [{ from, to, level, source }]: 1st job 10, 2nd job 30 (Nexon), 3rd job null (not released)
TrainModel.RANK_MODES        // fastest, profit, balanced, self_sustaining, low_capital, low_consumable, valuable_drops (+ custom)
```

### Character

| Field | Meaning |
|---|---|
| `job` (or `class`, or `class_id` 0/100/110/.../420) | Job name as in `classic-dmg.js` JOBS, e.g. "Fire Poison Wizard". |
| `type` | Build type from `ClassicDmg.buildTypes(job)` (e.g. "sindit", "dexless"); default typical. |
| `level` | 1 to 200 (game data and model cover 1 to 100 today). |
| `world` | "windia" or "zenith" (any case). |
| `mesos` | Starting mesos, or omitted for unknown. |
| `preset` | "starter", "typical" (default), "well" (or "well-equipped"), "custom". |
| `stats`, `range`, `rangeW`, `skills` | Custom preset: STR/DEX/INT/LUK/acc, the Stats-window damage range, skill levels. |
| `island_status` (or `left_maple_island` true/false/null) | "on_island", "left" or "unknown" (default). Only a Beginner can be on the island; any job means left; unknown ranks as left. |
| `path` | Planner only: jobs to take at the advancement levels, e.g. ["Warrior", "Fighter"]. |
| `exp_pct` | Planner only: progress into the current level, 0 to 100. |

### What kind of value each field is (Dev Cycle 2)

| Kind | Meaning | Fields |
|---|---|---|
| game fact | from approved game data or the wiki, unchanged | map_id, region_id, mobs[].mob_id, monster stats behind kill, eligibility statuses (except unknown), shop and potion prices, advancement levels |
| modeled | computed by this model from facts and named assumptions (`assumptions`) | exp_hr.theoretical/sustainable/conservative, kill.*, mesos_hr.* (except observed), supplies.*, start_capital, break_even_hours, every rank |
| observed | a logged real run | exp_hr.observed, observed{} |
| provisional | modeled on formulas of legacy lineage or v3.0.0 client readings | every combat-derived number (provenance "legacy-combat"); confidence "low" |
| unknown | null, with an entry in `unavailable[]` naming the field and why | net when income or a cost is unknown, ammo_cost for throwing stars, exp_to_next, hours |
| unsupported | input the model refuses | `status: "invalid_input"`, `invalid[]` |

A null is never 0. A total with any unknown part is null; the known part is given under its own name (`counted_income`, `known_costs`, `net_counted_part`, `mesos_floor_at_end`) and never ranked as a total.

### Result `clubfm.training.result/2` (field dictionary)

Changes from /1: `status`; `objective_status {objective, evaluable, comparable, insufficient_evidence, message, alternative}`; `best` (null when the objective can't judge any map); `rank[mode]` null when that mode's deciding figure is unknown (those maps follow the ranked ones); `rank.pareto` null without a known net; `mesos_hr` adds `ammo_cost`, `travel_cost`, `net_status` (estimated, income_incomplete, costs_incomplete, income_and_costs_incomplete), `counted_income`, `known_costs`, `drop_coverage`; `net` also needs measured drop rates on half the kills and every cost known; maps add `supplies {hp (with `touch {monster, touch_rate, hit_chance, damage_per_touch}`, the unsourced incoming-damage assumptions), mp, ammo: {item, per_hr, mesos_hr, unit_price}, restock: {cycle_hours, trips_hr, return_scroll, mesos_hr}, cycle_cost, fares}` and `break_even_hours`.


Top level: `schema`, `status`, `calc_version` ("train-model/0.2.0"), `access_version`, `data_as_of {world, wiki_copy, prices}`, `character` (as evaluated: job, level, preset, world, mesos, island_status, ranked_as, forced_left, assumptions[]), `objective`, `eligibility[]`, `maps[]` (ranked, in the objective's order), `not_ranked[]`, `pareto[]` (map keys), `assumptions` (every constant used), `advancement[]`, `exp_to_next {value, source}`, `unavailable[] {field, reason}`.

`eligibility[]`: `map_id` (game map id), `map_key` (world.json key), `status` (accessible, accessible_with_requirements, inaccessible, unknown), `rankable`, `reasons[] {code, text, source}`, `requirements[] {code, text, cost, source}`. Codes: left_maple_island, still_on_island, npc_entry, behind_npc_entry, entrance_unknown, hidden_portal, boat_fare, cab_fare, level_gate, fare_unconfirmed, spawns_partial, no_exit.

`maps[]` (all money in mesos an hour, all EXP in EXP an hour, rounded):

| Field | Unit and meaning |
|---|---|
| `map_id`, `map_key`, `name`, `region_id`, `near_town` | Identity. `map_id` is the stable id; `map_key` is today's world.json key (two maps can share a display name). |
| `access` | `{status, requirements, reasons}` from eligibility. |
| `exp_hr.theoretical` | Kill speed alone, capped at the full respawn supply. Upper bound. |
| `exp_hr.sustainable` | The engine's number (walking, 0.8 of supply). What the page ranks by. |
| `exp_hr.conservative` | 0.6 of supply plus town trips for potions. |
| `exp_hr.observed` | A logged real run on this map within 3 levels and the same job family, else null. Never simulated. |
| `exp_hr.if_respawn_half_speed` | Sensitivity: sustainable EXP if monsters refilled half as fast. Not an estimate. |
| `kill` | hits_to_kill, hit_chance (0-1), sec_per_kill, kills_hr, respawn_limited, supply_hr (monsters the map refills an hour, from the unsourced 7.56 s refill), supply_share (kills_hr / supply_hr), attack. |
| `mesos_hr.meso_drops` | Measured (wiki) meso drops only. Null when no monster on the map has a measured meso drop (never a bare 0). `npc_sales` and `market_firm` are null the same way when no monster has measured drop rates. |
| `mesos_hr.npc_sales` | Drops valued at the NPC price (no firm, fresh board price above it). |
| `mesos_hr.market_firm` | Drops the board calls firm (sold, not flagged, not a lead, 3+ sales) and fresh (24h, 3d or clean basis), at the quarter-low sale price, capped by what the board sells (sales a day / 4 play hours a day; the rest at NPC). Equipment at its Clean grade. Null with no or stale prices. |
| `mesos_hr.liquid` | meso_drops + npc_sales + market_firm: money you can count on. |
| `mesos_hr.market_dependent` | What selling at the typical price instead would add. Asking-only and flagged prices never count. Null with no or stale prices. Not in net. |
| `mesos_hr.rare_expected`, `rare_share` | Drops under 1%: expected value, and its share of gross. Kept out of net. |
| `mesos_hr.gross` | liquid + market_dependent + rare_expected. |
| `mesos_hr.hp_cost`, `mp_cost`, `ammo_cost`, `travel_cost`, `other_cost`, `total_cost` | Cheapest potion per HP/MP in that world (NPC or board). MP is an upper bound (no regeneration credit). Arrows at the wiki shop price per arrow; throwing stars null (set size and recharge price not in approved data). Travel: one Return Scroll - Nearest Town per supply cycle. `other_cost` = ammo + travel. `total_cost` null if any part is null. |
| `mesos_hr.net` | liquid - total_cost: reliable operating profit. **Null when measured meso drops or measured drop rates cover under half the kills, or a cost is unknown.** `net_status` says which. |
| `mesos_hr.net_expected` | net + market_dependent + rare_expected: expected profit including valuable drops. |
| `mesos_hr.net_counted_part`, `income_coverage` | What net would be from the counted part only (a floor), and the share of kills with measured meso drops. |
| `mesos_hr.legacy_meso_not_counted` | What the frozen pre-ban meso file would add. Shown, never counted. |
| `mesos_hr.potions` | Potion names and potions an hour. |
| `drops[]` | Jackpot items: item, probability, NPC value, board value, liquidity. |
| `start_capital` | Mesos for one full supply cycle (potions up to 200 of each, arrows, the return scroll) plus fares from Lith Harbor. Null if a cost is unknown. A short level can need less: the planner's `infeasible.minimum_funding` is the exact figure for a level. |
| `break_even_hours` | start_capital / net, when net is known and positive. |
| `why`, `to_beat_fastest` | The engine's one-line reason; how much more EXP the leader makes. |
| `confidence`, `confidence_notes[]` | "low" for every map until the combat formulas are replaced; notes say why. |
| `provenance[]` | Ids into `tools/training/provenance.json`. |
| `unavailable[]` | Per map: what the number leaves out, and why. |
| `rank` | Position in every mode, and `pareto` (no other map has more EXP and more net). |

`access_unconfirmed[]`: maps whose way in isn't in our data, with full numbers and a `label`, sorted by EXP. Never ranked by default (`include_unknown_access` defaults to false); a page may show them only as labelled alternatives. With `include_unknown_access: true` they enter `maps[]` but rank after every confirmed map in every mode, so one is never the best pick.

`not_ranked[]`: maps within 6 levels the character can reach but shouldn't train on: `reason` hit_chance (with `acc_needed`), immune, kill_time, access_unknown.

Examples: `docs/training/example-result.json` (Fighter 35, profit), `docs/training/example-result-unknown-net.json` (Fighter 55: no winner), `docs/training/example-plan.json` (Beginner 8 to 32 with 0 mesos: illustrative). Real data, trimmed, marked `example: true`.

### Ranking modes

| Mode | Order |
|---|---|
| fastest | sustainable EXP |
| profit | net. Maps without a net get rank null and follow, never as zero |
| balanced / custom | 0.5 x EXP share of the best + 0.5 x net share of the best (weights adjustable); only maps with a known net |
| self_sustaining | maps known to pay for themselves (by EXP), then known losses; unknown net unranked |
| low_capital | with mesos given: affordable maps first (by EXP); without: by start capital; unknown capital unranked |
| low_consumable | total supply cost; unknown cost unranked. When only ammunition is unpriced on every map (claw users), ranked on potions and travel and `objective_status.basis` says so |
| valuable_drops | expected jackpot value; unranked when drop rates are unmeasured or prices stale |

When no map has the mode's figure, `best` is null and `objective_status.message` says so; `alternative` names a mode that works (fastest).

### Planner `clubfm.training.plan/3` (Dev Cycle 3; plan/2 fields kept)

Level by level, money simulated in supply cycles: at the start of each cycle the character buys that cycle's supplies (potions, arrows, the return scroll) with money in hand, then earns while they last. Fares are paid when the route enters another region (a map in the current region costs nothing more), and the Southperry ship fare when leaving Maple Island.

1. Each level takes the objective's best map the character can pay for through the whole level. If the best one is unaffordable, `chosen_for` names the shortfall.
2. If no map can be paid for, `infeasible {level, available, minimum_funding, minimum_to_start {map_key, mesos, shortfall}, best_pick, best_pick_needs, why}` says where and how much is missing. From there on every level is `illustrative: true`, `funded: false`, with no balance: an unfunded step earns nothing.
3. A level whose income is unknown leaves `mesos_at_end` null and gives `mesos_floor_at_end` (costs only). Every later balance stays null.
4. When the objective can't judge any map at a level, that level follows EXP and says so (`objective_unavailable`, `unavailable[]`).
5. `route_type`: executable, executable_with_unknown_money, unfunded_unchecked (no starting mesos given: steps have `funded: null`, `illustrative: false`, no balances), illustrative_after_infeasible (only these steps carry `illustrative: true`). `end_mesos` is a number only for an executable route with time known.
6. Steps group consecutive levels on one map; `levels[]` inside keeps each level's own EXP, net, hours and balances.
7. Invalid input (negative or non-number mesos, level outside 1-200, exp_pct outside 0-100, target not above the level, unknown job or world) returns `status: "invalid_input"` and `invalid[]`.
8. Job advancement (plan/3). The graph (`model.jobGraph()`): Beginner -> Warrior, Magician, Bowman or Thief from level 10; each 1st job -> its own 2nd jobs only, from level 30 (Fighter, Page, Spearman; Fire Poison Wizard, Ice Lightning Wizard, Cleric; Hunter, Crossbowman; Assassin, Bandit). No 3rd job. Level cap 100. Sources: Nexon notices (levels, cap), job ids in the game data (who follows whom), quests 20000/20100/20200/20300 (2nd job at 30, one family each). Magician's 1st job is taken at 10 like the others (Nexon's notice gives one level); older versions of the game used 8, not confirmed for Classic World.
9. `path`: job names, or `{ job, level }` for a later advancement, in the order taken. The current job and its 1st job may be written first (the plan/2 form `["Warrior", "Fighter"]` still works). Without `level`, a change happens at the earliest level it is allowed. A Beginner with no path stays a Beginner (the plan says so). A change to a job that doesn't follow the one before, before its first level, or back to an earlier job is refused before anything is calculated: `status: "invalid_input"`, `route_status: "invalid_advancement"`. `evaluate` also refuses a job the character can't be at that level (a level 20 Fighter): `status: "invalid_input"`, `code: "invalid_advancement"`; above level 100 it returns `status: "unsupported_level"`.
10. `route_status` (new; the reviewer's nine classes): `executable` (every level has a confirmed map, an EXP requirement, money checked from the starting mesos, no condition), `conditional` (complete, but money is unknown somewhere or the route depends on an advancement or an entry rule we don't have: listed in `conditions[]`), `illustrative` (no starting mesos given, money not checked), `insufficient_funds`, `no_eligible_location`, `insufficient_game_data` (no EXP requirement for a level, or no EXP table at all), `invalid_advancement`, `unsupported_level`, `incomplete_route`. `executable` (boolean) is true only for the first.
11. The first unsupported level stops the dependable projection: `stopped_at {level, status, why}`, `dependable_to` (the level the route reaches dependably), `dependable_hours` (time up to there, when known). Levels from the stop on are kept as an illustration (`dependable: false`, `illustrative: true`, no balances); `total_hours` and `end_mesos` are null.
12. `route_type` is kept for plan/2 readers with its old values (executable, executable_with_unknown_money, unfunded_unchecked, illustrative_after_infeasible) plus `not_executable` for the new blocking statuses. A conditional route with money known keeps the old `executable`; read `route_status` for the full meaning.

`plan_best(character, target)`: the fastest route that never runs out of money, using only maps whose money is known (label-setting search over map and balance; tests compare it with brute force). Needs starting mesos and an EXP table. The greedy `plan` is not claimed to be optimal; `plan_best` is optimal only for the maps and numbers given.

Hours, total hours and money carried forward need an EXP table: without one they are null and listed under `unavailable`. No approved EXP table exists yet (see formula-provenance.md and protocol M10).

## Drop valuation rules (agreed with thread 03, dev-cycle-1/03/A-market)

1. Each drop is valued once: NPC price, or the firm, fresh board price at its quarter-low. Never both.
2. Asking-only and flagged prices are never income. A dropped equip is priced at its Clean grade.
3. The board only absorbs so much: units an hour above (sales a day / 4 play hours) go at the NPC price.
4. Drops under 1% are jackpot income, kept out of net (thread 03's reference module uses 0.1%; both are parameters, not game facts).
5. Windia and Zenith are never mixed. Only the public summaries are read.

## The respawn ceiling (thread 02's finding, Dec 18)

The engine assumes every spawn point refills every 7.56 s at 3 of 4 points. No approved source states this. With it, a top recommendation uses a median 11% of the map's supply (90th percentile 19%, highest 53%; 455 top picks, every job, every third level), so the cap never binds. That is consistent with thread 02's check of the published rankings. If refills were twice as slow, 5 of those 455 top picks would change. The result now shows `supply_hr`, `supply_share` and `if_respawn_half_speed` so the page can say how close a map is to the ceiling. A real number needs measurement M7 in `tools/training/provenance.json`.

## Compatibility

1. `classic-dmg.js` keeps every export and `Engine()` member. Added: `onMapleIsland`, `islandState`, and `rankMaps(...).island/offIsland`. Changed results: Beginner lists no longer include Maple Island unless `{island: true}` (PR 950).
2. `tools/trainrank.cjs` output keeps its shape and adds one build key, "Beginner (Maple Island)". Every other key is identical (compared Dec 18).
3. The new files add globals `TrainAccess` and `TrainModel` and read only public files. Nothing else reads them yet.
4. Thread 06's v1 files: `export-eligibility.cjs` writes `clubfm.training.eligibility/1` and validates against thread 06's schema (0 errors, Dec 18). Both agree that a map whose way in isn't in our data ("unknown", 22 maps for a level 30 Warrior today) never enters normal rankings.

## Rollback

Nothing is live. To roll back after a future merge: revert the merge commit; the two new asset files are only loaded by pages that opt in, so removing the script tags is enough to stop their use.

## Maintenance proposals (inactive; no workflow changed)

1. Run `tests/training-model.cjs <world.json>` and `tests/maple-island.cjs <world.json>` in smoke.yml after world.json builds (thread 01 owns smoke.yml).
2. Weekly: `tools/training/coverage.cjs` against the last run; flag a build-level whose top map changes without a data change, a new "nothing fits" gap, or a ranked map whose access turned inaccessible.
3. When game data publishes a new version (tools/gamefiles.py probes): re-run eligibility export; any map changing zone or losing its entrance needs review, not an automatic change.
4. Prices older than 12 hours (by the summary's own `at`): market and jackpot income are withheld and items fall back to NPC prices (`stale_price_hours`). Pass `now` to `evaluate` to turn the check on.
5. Keep the last good world.json: the model reads whatever file it is given, so the generator must not overwrite a good file with a failed one (already true of the world build).

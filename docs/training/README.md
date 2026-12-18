# Training model (branch `training-model`, Dec 18 2026)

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
  expTable                       // optional { source, levels: { "1": 15, ... } }; without it time-to-level is null
});
model.evaluate(character, { objective, now, include_unknown_access, weights }) // -> clubfm.training.result/1
model.plan(character, targetLevel, objective)                                 // -> clubfm.training.plan/1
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

### Result `clubfm.training.result/1` (field dictionary)

Top level: `schema`, `calc_version` ("train-model/0.1.0"), `access_version`, `data_as_of {world, wiki_copy, prices}`, `character` (as evaluated: job, level, preset, world, mesos, island_status, ranked_as, forced_left, assumptions[]), `objective`, `eligibility[]`, `maps[]` (ranked, in the objective's order), `not_ranked[]`, `pareto[]` (map keys), `assumptions` (every constant used), `advancement[]`, `exp_to_next {value, source}`, `unavailable[] {field, reason}`.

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
| `mesos_hr.meso_drops` | Measured (wiki) meso drops only. |
| `mesos_hr.npc_sales` | Drops valued at the NPC price (no firm, fresh board price above it). |
| `mesos_hr.market_firm` | Drops the board calls firm (sold, not flagged, not a lead, 3+ sales) and fresh (24h, 3d or clean basis), at the quarter-low sale price, capped by what the board sells (sales a day / 4 play hours a day; the rest at NPC). Equipment at its Clean grade. Null with no or stale prices. |
| `mesos_hr.liquid` | meso_drops + npc_sales + market_firm: money you can count on. |
| `mesos_hr.market_dependent` | What selling at the typical price instead would add. Asking-only and flagged prices never count. Null with no or stale prices. Not in net. |
| `mesos_hr.rare_expected`, `rare_share` | Drops under 1%: expected value, and its share of gross. Kept out of net. |
| `mesos_hr.gross` | liquid + market_dependent + rare_expected. |
| `mesos_hr.hp_cost`, `mp_cost`, `other_cost`, `total_cost` | Cheapest potion per HP/MP in that world (NPC or board). MP is an upper bound (no regeneration credit). `other_cost` null for claws, bows and crossbows (ammo prices not in our data). |
| `mesos_hr.net` | liquid - total_cost: reliable operating profit. **Null when measured meso drops cover under half the kills.** |
| `mesos_hr.net_expected` | net + market_dependent + rare_expected: expected profit including valuable drops. |
| `mesos_hr.net_counted_part`, `income_coverage` | What net would be from the counted part only (a floor), and the share of kills with measured meso drops. |
| `mesos_hr.legacy_meso_not_counted` | What the frozen pre-ban meso file would add. Shown, never counted. |
| `mesos_hr.potions` | Potion names and potions an hour. |
| `drops[]` | Jackpot items: item, probability, NPC value, board value, liquidity. |
| `start_capital` | Mesos to start: one trip of potions (up to 200 of each) plus fares. |
| `why`, `to_beat_fastest` | The engine's one-line reason; how much more EXP the leader makes. |
| `confidence`, `confidence_notes[]` | "low" for every map until the combat formulas are replaced; notes say why. |
| `provenance[]` | Ids into `tools/training/provenance.json`. |
| `unavailable[]` | Per map: what the number leaves out, and why. |
| `rank` | Position in every mode, and `pareto` (no other map has more EXP and more net). |

`access_unconfirmed[]`: maps whose way in isn't in our data, with full numbers and a `label`, sorted by EXP. Never ranked by default (`include_unknown_access` defaults to false); a page may show them only as labelled alternatives. With `include_unknown_access: true` they enter `maps[]` but rank after every confirmed map in every mode, so one is never the best pick.

`not_ranked[]`: maps within 6 levels the character can reach but shouldn't train on: `reason` hit_chance (with `acc_needed`), immune, kill_time, access_unknown.

Examples: `docs/training/example-result.json`, `docs/training/example-plan.json` (real data, trimmed, marked `example: true`).

### Ranking modes

| Mode | Order |
|---|---|
| fastest | sustainable EXP |
| profit | net; maps without a net come last, never as zero |
| balanced / custom | 0.5 x EXP share of the best + 0.5 x net share of the best (weights adjustable) |
| self_sustaining | maps known to pay for themselves (by EXP), then unknown net, then known losses |
| low_capital | with mesos given: affordable maps first (by EXP); without: by start capital |
| low_consumable | total potion cost |
| valuable_drops | expected jackpot value |

### Planner `clubfm.training.plan/1`

Level by level: the objective's best map; if the character can't afford its start, the best self-sustaining map they can afford; if none, it says so (`funded: false`). Consecutive levels on the same map merge into one step. The job changes at the advancement levels along `path`. Hours, total hours and money carried forward need an EXP table: without one they are null and listed under `unavailable`.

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

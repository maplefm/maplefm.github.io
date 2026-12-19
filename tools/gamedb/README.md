# MapleFM canonical game database (schema gamedb/0.2)

This is an offline foundation built from real approved data. Nothing reads it in production yet.

## Four layers (Cycle 4)

| Layer | Where | What it holds |
|---|---|---|
| 1. Evidence | `observation` table; private data sets outside this repository | what each source said, when it was read, the file hash, and whether it may be public (`source.public_ok`) |
| 2. Normalized | `entity`, `fact`, `relation` tables (each fact links to its `evidence_id`) | stable ids, standard names and units |
| 3. Validated | `validated` table (`validate.py`) | the best-supported value per attribute, its confidence, open disagreements, and `public_note` when private evidence differs |
| 4. Public | `public.py` -> `out/public/gamedb-public.json.gz` (`gamedb.public/1`) | public-source values only, plus a `review` flag. Never private values, evidence or file details |

Private research inputs (for example, client data dumps) are read with `--private-dataset DIR` and never committed here.
`tests/test_layers.py` proves the separation with a canary value that must never reach the public file or any site output.

New modules:
- `fetchlib.py`: a bounded, cached fetcher with per-host rate limits, a request budget, and 404 memory;
- `fetch_wzdump.py`: reads a private client dump;
- `signals.py`: reads the `maplefm.install-diff.v1` events from the owner's PC tool;
- `history.py`: current, previous, when, evidence, disagreements and dependents;
- `trainbridge.py` and `trainbridge.cjs`: run the real training model before and after a change;
- `public.py`: the public export.

Integration guide: `dev-cycle-4/06/13-integration-guide.md` in the project files.

```
python3 build.py                      # snapshot/ -> out/gamedb.sqlite, out/gamedb-current.json.gz, out/history.jsonl.gz
python3 -m unittest discover -s tests  # tests (stdlib only, no network)
```

## Why SQLite plus JSON

It runs on the Python standard library, so it needs no new service, account or cost. The database is rebuilt from
git-tracked snapshots, so git provides history, review and rollback for the inputs, and the database is fully
reproducible. The site keeps reading static JSON: `out/public/gamedb-public.json.gz` is the export a GitHub job would write
next to today's files.

## Ids

Each id has the form `<type>:<game id>`:

| Type | Example | Notes |
|---|---|---|
| item | `item:2000000` | game id from maplestory.io |
| map | `map:10001000` | Classic World map id |
| mob | `mob:16` | Classic World mob id, which is what maplestory.io `/api/MCW/{v}/mob/{id}` uses |
| quest | `quest:1001` | |
| skill | `skill:4001003` | |
| class | `class:410` | game job id |

When no approved source gives a game id, the id is `<type>:cfm-<slug>` and `game_id` is null. Types that use this form today:

| Type | Example | Why |
|---|---|---|
| npc | `npc:cfm-grandma-benson` | NPC ids are not in Club FM's files yet |
| region | `region:victoria-island` | |
| recipe | `recipe:cfm-processed-wood-2` | |
| new item or map from patch notes | `item:cfm-sky-snowboard` | no published id yet |

A `cfm-` id is replaced, and the change recorded, once a game id is known.

## Tables

| Table | What it holds |
|---|---|
| `source` | Each input, with `approval` (approved, approved-exception, pending, research-only, prohibited-lineage) and `lineage_root`. Two sources with the same root never count as independent. |
| `game_version` | Patches (`3.0.0`) and data sets (`io:MCW-1.2`, `wiki:2026-11-29`). |
| `entity` | id, type, game_id, name, status (current, provisional, removed, unreleased). |
| `fact` | One attribute value from one source at one version. Append only: a change adds a new fact with `supersedes`, and the old one becomes `superseded`. |
| `relation` | Typed edges with the same provenance fields. |
| `conflict` | Disagreeing values. The current view shows `CONFLICTING` and picks no winner. |
| `quarantine` | Changes the patch pipeline holds back until checked. |
| `current_fact` (view) | Current facts, with open conflicts shown as `CONFLICTING`. |

Each fact carries:

| Field | What it is |
|---|---|
| `entity_id`, `attr`, `value_json` | the value; null only with `UNKNOWN` |
| `unit` | |
| `source_id` | |
| `game_version` | |
| `acquired_at`, `verified_at` | |
| `confidence` | one of the 9 owner classes |
| `method` | |
| `status` | |
| `supersedes`, `superseded_by` | links to the value it replaced and the value that replaced it |
| `version_status` | `current-version`, or `carried-forward`: read from data older than the newest patch, with no announced change |
| `flags` | |
| `note` | |

## Edge types

| Group | Edges |
|---|---|
| Maps and monsters | `spawns_on` (mob→map {count}), `in_region`, `portal` (map→map {kind,x,y,portal}), `transport` (map→map {mode,fare}) |
| NPCs and shops | `npc_on` (npc→map {x,y,role}), `shop_on`, `sells` (npc or map→item {price}) |
| Drops | `drops` (mob→item {rate_pct}) |
| Quests | `quest_starts_at`, `quest_prerequisite`, `quest_requires_item`, `quest_requires_kill`, `quest_rewards` |
| Crafting | `recipe_makes`, `recipe_uses` |
| Classes and skills | `teaches` (class→skill), `advances_to` (class→class {min_level}) |

## Export shape (`gamedb-current.json.gz`)

```
{schema, built_at, newest_patch, sources[], confidence_classes[],
 entities: {"mob:16": {type, game_id, name, status,
            facts: {"hp": {v, conf, src, ver, unit?, vs?, flags?}, ...}}},
 edges: [{t, s, d, p?, conf, src, ver, flags?}],
 conflicts: [{entity, attr, values, independent, status}]}
```

When two current values exist for one attribute (an open conflict), `facts[attr]` is a list.

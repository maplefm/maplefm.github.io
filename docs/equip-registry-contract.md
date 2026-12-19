# Equipment-stat registry: consumer contract

Owner: thread 04 (Game Data and Accuracy). Consumers: the exact-stat pricing engine (`tools/equipprice`, thread 06), the
equipment listings and search (thread 01), connected tools. Schema `clubfm.equip_registry/1`, classifier version
`2026-12-19.c6d`.

## Files

| File | Who may use it | What it holds |
|---|---|---|
| `equip-registry.private.json` | private research only | everything, plus client-data stat requirements |
| `equip-registry.public.json` | anywhere | labels and statuses only, no client-data-only values |
| `equip-registry.slim.json` | site and engine | what `classify()` / `resolve()` read, plus page labels. Built from the PUBLIC file only (`tools/gamedata/equip_registry_slim.py` refuses anything else). 1,244 items, ~600 KB, ~36 KB gzipped |

The slim file gives the same answer as the full public file on every case (tests; 4,988 cases on the full registry,
0 differ).

## Code

`assets/equip-registry.js` (browser and Node) and `tools/gamedata/equip_registry.py` give identical answers. Both
expose a classifier version (`classifierVersion` / `CLASSIFIER_VERSION`). They must match.

### classify(item, category, copy)

`copy` = `{stats: {STAT: int | null}, slots_left: int | null, passed: int | null, tooltip_complete: bool}`

- A stat given as `null` was seen but not read. It stays unknown.
- A stat that is absent from `stats`:
  - is `0` only when the read is complete and a natural roll can take that stat to 0. A read is complete when `tooltip_complete` is true AND `slots_left` was read, because the slots line is the tooltip's last line.
  - otherwise it is `null`.
  - On a complete read, a missing line for a base stat that cannot reach 0 is a misread. It gets the flag `base_line_missing:STAT`.

Returns:

| Field | Meaning |
|---|---|
| `stats` | every stat the item can carry: integer or `null`. Never text, NaN or undefined |
| `condition` | `clean` / `enhanced` / `slots used, no gain` / `slots used, gain uncertain` / `unknown` (slots not read, or impossible) |
| `variant_key` | the EXACT comparison identity, see below |
| `natural`, `scroll_gain` | ranges of the roll and scroll parts of each stat (exact only on a clean copy) |
| `unknown_stats` | stats that matter and were not read |
| `complete` | no unknown stat and slots known |
| `flags` | review flags, see below. A flag never removes or changes a value |

### variant_key: exact vs stat-only

Grammar: `<item id>|<condition>|slots_left=<n or ?>|<STAT>=<n or ?>,...`

The stats in the key are every stat any class prices on that item, in a fixed order.

- **Exact comparison:** copies with the same `variant_key`. Same item, condition, slots left and value of every priced stat. Only exact comparisons may be called "exact" or used as "the price of this copy".
- **Stat-only comparison:** copies grouped by one stat's value, such as "all 9 ATT Work Gloves". Their slots, condition and other stats may differ. Label it so (thread 06 uses `comparison: "stat only: ..."`). Never call it exact (Cycle 6 finding F).
- A `?` in a key means unknown. Copies with `?` are never merged with known values.

### Flags (complete vocabulary)

`above_computed_ceiling`, `unexplained_by_scroll_table`, `outside_natural_roll`, `stat_this_item_cannot_have`,
`slots_impossible`, `passed_impossible`, `not_a_number`, `base_line_missing`.

`slots_impossible`, `passed_impossible`, `not_a_number`, `above_computed_ceiling` and `stat_this_item_cannot_have`
suggest a misread or the wrong item. The engine keeps such copies but does not price from them.
`base_line_missing` keeps the copy priced, with that stat unknown.

### resolve(registry, name, copy)

Several items share a name (12 names; Blue Moon is an earring and a top). Never take the first item with a name. Use
`resolve()`:

- `id`: the one item the copy fits, or `null`.
- `ambiguous`: more than one item still fits.
- `same_stats` / `price_id`: twins that have identical stats share the lowest id as one price id.

## Versioning

- `tests/fixtures/equip-registry-golden.json` records `classify()` / `resolve()` answers for 31 fixed cases.
- `node tests/equip-registry-contract.cjs` fails when:
  - an answer changes without a classifier version bump;
  - Python and JS disagree;
  - the slim file differs from the full public file;
  - the slim file carries build or private fields;
  - a key or flag outside this document appears.
- To change an answer:
  1. bump the version in both files;
  2. review the diff;
  3. run `--update`;
  4. tell the consumers.
- Adding a field is a minor change. Changing a field's meaning or the key grammar needs a new schema major (`/2`), and both the engine and the site must accept it first.

## Tests

| Test | Result |
|---|---|
| `node tests/equip-registry.cjs` (fixture) | 705/705 |
| same, on the full public registry | 19,830/19,830 |
| `python3 tests/equip_registry_test.py` (builder) | 85/85 |
| `node tests/equip-registry-contract.cjs` | 698/698 |
| `node tests/equip-registry-faults.cjs` | 25/25 planted faults caught by the intended check |

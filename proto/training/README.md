# Training prototype (Workstream A, thread 01)

Status: **Implemented offline, tested offline** (Dec 18 2026). Inactive. Not linked from any page. Not for merging as is: a file on main is public at maplefm.gg, so this folder would become a public page.

## What it is

A working prototype of the training and maps redesign. Two layouts share every control:

- **Concept A, answer first** (the chosen direction): the character bar, an objective row, one "best for you" card with its four key numbers, a ranked list with compare boxes, the details behind each number, and a trade-off chart.
- **Concept B, workbench**: a wide sortable table, with the chart and details in a side panel. Kept for comparison. It doesn't fit a phone (see the handoff for the numbers).

Both show the level plan.

## Where the numbers come from

**Thread 04's training model, by default.** `model/` holds unchanged copies of its files from branch `training-model` at `53165a9fe` (train-model/0.2.0, result/2 and plan/2; `classic-dmg.js`, `train-access.js`, `train-model.js`; see `model/README.md`). `real.js` connects it to the page. It only renames and regroups the model's fields; it computes no number of its own. The level plan is the model's own planner (`plan()`), following the job path (1st job at 10, 2nd at 30).

Maps whose way in isn't in our map data are never ranked. The page lists them separately under "Way in not confirmed". Anything the model can't state, such as time to level (there is no approved EXP table yet) or net mesos where too few kills have measured meso drops, is shown as not available. It is never estimated.

**The stand-in, for comparison.** Add `model=standin` to the address. `adapter.js` reproduces today's production formulas (`classic-dmg.js` and `map.html`'s hourly math) with the Maple Island rule added. It doesn't count MP, ammo or travel, and it has only the typical gear preset.

## Data

`data/` is a frozen copy of public files, taken with `tools/snapshot.cjs`, with the date in `data/SNAPSHOT.json`:

- the live branch's `world.json`;
- both worlds' public price summaries, taken after the members' hold. `prices-*.json` are cut down for the stand-in. `summary-*.json` keep the fields thread 04's model reads; results on them match the full files exactly (1,020 cases checked);
- main's `data/itemdb.json` (NPC sell prices), first row per item name, rows with a price;
- main's `data/mobs.json` and `data/trainruns.json`.

It contains no account, pay or personal data.

## Run it

```
python3 -m http.server 8765            # from the repository root
open http://127.0.0.1:8765/proto/training/
```

You can also build one self-contained file and open it from disk, with no server: `node proto/training/tools/build-standalone.cjs out.html`.

The view is kept in the address, for example `#cls=Beginner&lv=8&island=unknown&obj=fastest&concept=a&tab=train`.

## Tests

| Command | What it checks |
|---|---|
| `node proto/training/tests/contract.cjs [--matrix out.csv]` | The model interface for all 15 jobs at every level from 1 to 200: island rules, eligibility, no NaN, rankings 1..k among compared maps, unknown net never ranked by a money objective, no winner when the model says it can't evaluate, every missing number explained. Runs the stand-in; `TRAIN_MODEL=proto/training/model/train-model.js` runs thread 04's model |
| `node proto/training/tests/ui.cjs [base-url]` | Named browser checks on desktop and phone: Maple Island regression scenarios, every objective, unavailable values, worlds, compare, unconfirmed access, the stand-in view, level plan and job path, phone layout, keyboard, speed. `AXE=path/to/axe.min.js` adds an accessibility scan |
| `node proto/training/tests/planted_faults.cjs` | Plants 17 faults one at a time (ONLY=F12,F13 re-runs some) in a copy (in the page, the stand-in and the copied model). Each must be caught by its named check. A crash does not count |

`ui.cjs` and `planted_faults.cjs` need Playwright with Chromium.

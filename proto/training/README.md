# Training prototype (Workstream A, thread 01)

Status: **Implemented offline, tested offline** (Dec 18 2026). Inactive. Not linked from any page. Not for merging as is: a file on main is public at maplefm.gg, so this folder would become a public page.

## What it is

A working prototype of the training and maps redesign. Two layouts share every control:

- **Concept A, answer first** (the chosen direction): the character bar, an objective row, one "best for you" card with its four key numbers, a ranked list with compare boxes, the details behind each number, and a trade-off chart.
- **Concept B, workbench**: a wide sortable table, with the chart and details in a side panel. Kept for comparison. It doesn't fit a phone (see the handoff for the numbers).

Both show the level plan.

## Where the numbers come from

The UI only calls the model interface agreed with thread 04:
`TrainModel.create({ world, skills, mobs, prices: { windia, zenith }, runs }).evaluate(character)` returns `clubfm.training.result/1`.

Until thread 04's model lands (branch `training-model`: `assets/train-access.js`, `assets/train-model.js`), `adapter.js` is a **stand-in**:

- EXP, kills and hits come from today's engine, `assets/classic-dmg.js`, unchanged.
- Mesos, drop value and HP potion cost come from `map.html`'s hourly math (copied, then split into gross, market-dependent and cost).
- Eligibility is a stand-in rule. Maple Island is never ranked unless a Beginner says they are still there.

Whatever today's code doesn't compute (MP cost, ammo and travel, conservative EXP, time to level, starter and well-equipped presets) is returned as null and shown as not available. It is never estimated.

When `window.TrainModel` is loaded, the page uses it instead of the stand-in.

## Data

`data/` is a frozen copy of public files, taken with `tools/snapshot.cjs`, with the date in `data/SNAPSHOT.json`:

- the live branch's `world.json`;
- both worlds' public price summaries, cut down to what training needs and taken after the members' hold;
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
| `node proto/training/tests/contract.cjs [--matrix out.csv]` | The model interface for all 15 jobs at every level from 1 to 200: island rules, eligibility, no NaN, rankings 1..n, unavailable fields listed. Set `TRAIN_MODEL=path` to run it against thread 04's model |
| `node proto/training/tests/ui.cjs [base-url]` | Named browser checks on desktop and phone: Maple Island regression scenarios, every objective, unavailable values, worlds, compare, level plan, phone layout, keyboard, speed. `AXE=path/to/axe.min.js` adds an accessibility scan |
| `node proto/training/tests/planted_faults.cjs` | Plants 8 faults one at a time in a copy. Each must be caught by its named check. A crash does not count |

`ui.cjs` and `planted_faults.cjs` need Playwright with Chromium.

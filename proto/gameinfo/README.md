# Game database prototype (not published)

An offline demo of the information architecture in Dev Cycle 3, section 9: one search for every kind of game record, one
page per record, links both ways, and every fact with its source, game version and confidence class.

Nothing here is linked from the site, and nothing is deployed. The pages carry `noindex`.

| File | What it is |
|---|---|
| `data/gamedb/` | Thread 06's canonical database export (gamedb/0.1, built 2026-12-19 00:56 UTC) and its history rows, copied unchanged |
| `data/summary-*.json`, `data/gamepatch.json` | Public market summaries (after the members' hold, Dec 18) and the site's patch notes record |
| `tools/import-gamedb.cjs` | Makes `data/records.json` from the export. Adds three separate layers: market prices, update records, and calculated figures |
| `adapter.js` | The only code that knows the record format |
| `app.js`, `app.css`, `index.html` | The page |
| `tools/build-standalone.cjs` | Builds one HTML file that opens from disk with no network |
| `tests/ui.cjs` | 18 named checks in Chromium. `--fault F1`…`F8` plants a known mistake to show which check catches it |
| `tests/offline.cjs` | Opens the standalone file with the network off |

```
node proto/gameinfo/tools/import-gamedb.cjs
python3 -m http.server 8765        # from the repository root
open http://localhost:8765/proto/gameinfo/index.html
NODE_PATH=$(npm root -g) node proto/gameinfo/tests/ui.cjs          # add --quick to render 1 in 25 pages
node proto/gameinfo/tools/build-standalone.cjs /tmp/gamedb.html && NODE_PATH=$(npm root -g) node proto/gameinfo/tests/offline.cjs /tmp/gamedb.html
```

The accessibility checks need axe-core. Set `AXE` to the path of `axe.min.js`.

Rules the page keeps:
- **Unknown is never 0.**
- **Conflicts.** A conflict shows every value and picks no winner.
- **Worked-out figures.** A worked-out figure is never rated above its weakest input.
- **Every drop is shown (source policy of Dec 19).** Each drop says what kind of claim it is (Confirmed, Measured or Reported drop), its rate or "rate unknown", its confidence and its source. MeowDB is an approved research source; nothing is hidden because of where it came from.

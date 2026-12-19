# Equipment listings prototype (Cycle 5, inactive)

Offline prototype of three equipment listing designs (A stat table, B exact-stat ladder, C stat badge cards)
with exact-stat search and filters. Not linked from the site; it does not change the live board.

- Open `index.html` through any local web server, or build one file with
  `node proto/equip/tools/build-standalone.cjs out.html`.
- Data: `data/equip-sample.json` is built from the recorded market pack `tests/fixtures/market-a`
  (made-up seller and shop names) by `tools/extract.cjs` and `tools/compact.py`.
  `data/equip-registry.slim.json` and `model/equip-registry.js` come from the equipment registry on the
  `training-model` branch.
- Tests (Playwright, offline): `tests/ui.cjs` (51 checks), `tests/faults.cjs` (12 planted faults),
  `tests/compare.cjs` (task measurements per design), `tests/examples.cjs` (owner's example searches).

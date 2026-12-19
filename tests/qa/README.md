# Site quality checks (tests/qa, Cycle 4, thread 01)

All run offline: this checkout's pages served as https://maplefm.gg inside Playwright, on the recorded market pack
(`tests/fixtures/market-a` through `tests/fixture.cjs`), fixed clock, fonts from disk, game icons replaced by one
blank square, animations off. Signed-out reads (member and Earn endpoints) answer 401 as the Worker does without a session.

- `site.cjs` the shared harness (`SITE_ROOT` picks the checkout, `SITE_OVERLAY` lays changed files over it).
- `visual.cjs` 34 page states (pricing first) at desktop 1440, tablet 820, phone 390 and phone 320. Layout rules with
  no baseline (sideways scroll, content past the screen edge or cut off by its box, text cut off without "…", text on
  text, broken images, layout shift while loading, script errors) plus a picture compared with `baseline/`.
  Over 0.2% of pixels different is "changed" and needs a person. Baselines change only with `--approve "<why>"`, which
  keeps the old picture in `baseline/history/<date>/` and adds a line to `baseline/HISTORY.md`.
- `known-issues.json` findings already in the issue register: shown as known, not raised again; new findings still fail.
- `visual-faults.cjs` six planted faults (through an overlay, the checkout is never edited); each must fail its named rule.

    SITE_ROOT=<main checkout> AXE=<axe.min.js> NODE_PATH=$(npm root -g):<dir with pixelmatch@5 and pngjs@7> node tests/qa/visual.cjs
    SITE_ROOT=<main checkout> NODE_PATH=... node tests/qa/visual-faults.cjs

Inactive: nothing here is wired into a workflow. The baseline was made from main a1782406f0a (Dec 18) and is a proposal
until a person approves it.

// The fixture pack replays market data only. Files that ship with the site under data/ (the equipment registry the
// equipment card loads, PR 969) must come from this checkout, never count as a pack miss. Found Dec 19 2026: main's
// Smoke market job failed "could not answer: https://maplefm.gg/data/equip-registry.json" after PR 969 merged.
//   NODE_PATH=$(npm root -g) FIXTURE=market-a node tests/fixture-site-files.cjs
"use strict";
process.env.FIXTURE = process.env.FIXTURE || "market-a";
const fs = require("fs"), path = require("path"), pw = require("playwright"), F = require("./fixture.cjs");
(async () => {
  const b = await pw.chromium.launch(), ctx = await b.newContext(); await F.use(ctx);
  const p = await ctx.newPage(); await p.route("https://maplefm.gg/", (r) => r.fulfill({ status: 200, contentType: "text/html", body: "<!doctype html><title>t</title>" }));
  await p.goto("https://maplefm.gg/");
  const got = await p.evaluate(async () => { const r = await fetch("/data/equip-registry.json?v=test"); return { s: r.status, n: (await r.text()).length }; });
  const want = fs.statSync(path.join(__dirname, "..", "data", "equip-registry.json")).size;
  await b.close();
  const ok = got.s === 200 && got.n === want;
  console.log((ok ? "ok   " : "FAIL ") + "data/equip-registry.json comes from the checkout in replay | " + JSON.stringify(got) + " want " + want);
  process.exitCode = ok ? 0 : 1;
})().catch((e) => { console.error("CRASH", e); process.exit(2); });

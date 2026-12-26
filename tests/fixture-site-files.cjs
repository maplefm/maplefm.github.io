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
  // the search index too (Dec 26 2026: a pointer resting over the search box during a link test asked for it, and the
  // market job failed "could not answer: https://maplefm.gg/data/sitesearch.json")
  let bad = 0;
  for (const f of ["equip-registry.json", "sitesearch.json"]) {
    const got = await p.evaluate(async (f) => { const r = await fetch("/data/" + f + "?v=test"); return { s: r.status, n: (await r.text()).length }; }, f);
    const want = fs.readFileSync(path.join(__dirname, "..", "data", f), "utf8").length;
    const ok = got.s === 200 && got.n === want; bad += !ok;
    console.log((ok ? "ok   " : "FAIL ") + "data/" + f + " comes from the checkout in replay | " + JSON.stringify(got) + " want " + want);
  }
  const miss = F.misses ? F.misses() : [];
  if (miss.length) { bad++; console.log("FAIL counted as missing from the pack: " + miss.join(", ")); }
  await b.close();
  process.exitCode = bad ? 1 : 0;
})().catch((e) => { console.error("CRASH", e); process.exit(2); });

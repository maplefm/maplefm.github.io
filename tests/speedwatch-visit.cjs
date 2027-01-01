// Every wait the daily speed watch times still comes on this version's front page: prices, search, the preview beside the
// mouse, opening an item. A redesign that renames one of them fails here, not as a false "too slow" on the live site later.
// Recorded data (FIXTURE=market-a), no limits: times are the live job's business.
//   FIXTURE=market-a node tests/speedwatch-visit.cjs     ROOT=<checkout> tests another copy of the page
process.env.FIXTURE = process.env.FIXTURE || "market-a";
const fs = require("fs"), path = require("path"), FX = require("./fixture.cjs"), W = require("../tools/speedwatch.cjs");
const ROOT = process.env.ROOT || path.join(__dirname, ".."), MIME = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".json": "application/json", ".png": "image/png", ".svg": "image/svg+xml" };
const ready = async (c) => {
  await c.route(/^https:\/\/maplefm\.gg\//, (r) => { let f = path.join(ROOT, decodeURIComponent(new URL(r.request().url()).pathname)); if (f.endsWith(path.sep)) f += "index.html"; return fs.existsSync(f) && fs.statSync(f).isFile() ? r.fulfill({ status: 200, contentType: MIME[path.extname(f)] || "application/octet-stream", body: fs.readFileSync(f) }) : r.fulfill({ status: 404, body: "" }); });
  await FX.use(c);
};
(async () => {
  let bad = 0;
  for (const w of ["Windia", "Zenith"]) for (const [, prof, opts] of W.RUNS.slice(0, 2)) {
    const v = await W.visit(prof, opts, 1, w, ready).catch((e) => ({ err: String(e.message || e).slice(0, 200) }));
    for (const m of W.WAITS[prof]) { const ok = v[m] > 0; if (!ok) bad++; console.log((ok ? "ok   " : "FAIL ") + w + " " + prof + ": " + W.WORDS[m] + (ok ? "" : " never came" + (v.err ? " | " + v.err : ""))); }
  }
  console.log(bad ? bad + " FAILED" : "all came"); process.exit(bad ? 1 : 0);
})();

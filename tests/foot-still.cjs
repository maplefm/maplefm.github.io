// The room for the phone's bottom bar, at the foot of each page, takes no part in what moves while a page comes in.
// Until the bar's own style is there, half a page has its foot in the middle of the screen: browsers counted that empty
// strip as a move of the page (Dec 26 2026). It keeps its room, so the last line never ends under the bar.
// Each page is served in two halves, the second after the first has been drawn. Nothing but this checkout is asked.
// Run: NODE_PATH=$(npm root -g) node tests/foot-still.cjs
const pw = require("playwright"), fs = require("fs"), path = require("path"), http = require("http");
const ROOT = process.env.PAGE_ROOT || path.join(__dirname, "..");
const TYPE = { ".html": "text/html; charset=utf-8", ".js": "text/javascript", ".css": "text/css", ".json": "application/json", ".png": "image/png", ".svg": "image/svg+xml", ".ico": "image/x-icon" };
const PAGES = ["/item/rudolph-slippers/", "/quest/medicine-money/", "/monster/green-mushroom/", "/recap/2026-12-20/", "/terms.html", "/quests.html"];
let bad = 0; const ok = (n, c, x) => { console.log((c ? "ok   " : "FAIL ") + n + (c ? "" : " | " + JSON.stringify(x).slice(0, 300))); if (!c) bad++; };
(async () => {
  let go = null;
  const srv = http.createServer(async (q, r) => {
    let f = path.join(ROOT, decodeURIComponent(new URL(q.url, "http://x").pathname)); if (f.endsWith("/")) f += "index.html";
    if (!f.startsWith(path.resolve(ROOT)) || !fs.existsSync(f) || fs.statSync(f).isDirectory()) { r.writeHead(404); return r.end(); }
    const t = TYPE[path.extname(f)] || "application/octet-stream", s = fs.readFileSync(f); r.writeHead(200, { "content-type": t });
    if (!/html/.test(t) || !go) return r.end(s);
    // the first half ends behind the top menu, so that the foot stands on the screen
    const cut = s.indexOf("</nav>") + 6; r.write(s.subarray(0, cut)); await go; r.end(s.subarray(cut));
  }).listen(0, "127.0.0.1"); await new Promise((f) => srv.on("listening", f)); const at = "http://127.0.0.1:" + srv.address().port;
  const b = await pw.chromium.launch(), o = Object.assign({ serviceWorkers: "block" }, pw.devices["iPhone 13"]); delete o.defaultBrowserType;
  for (const pg of PAGES) {
    const c = await b.newContext(o), p = await c.newPage(); await c.route((u) => u.origin !== at, (r) => r.abort());
    await p.addInitScript(() => { window.__strip = []; new PerformanceObserver((l) => l.getEntries().forEach((e) => e.sources.forEach((s) => { if (!s.node && s.previousRect.width >= innerWidth - 1 && s.previousRect.height <= 100) __strip.push([s.previousRect.y, s.currentRect.y]); }))).observe({ type: "layout-shift", buffered: true }); });
    let rest; go = new Promise((f) => { rest = f; }); const came = p.goto(at + pg, { waitUntil: "load" });
    // half a page is there and drawn, its foot on the screen
    await p.waitForFunction(() => document.body && document.querySelector("nav") && getComputedStyle(document.documentElement).getPropertyValue("--bbh"), null, { timeout: 20000 });
    const half = await p.evaluate(() => new Promise((f) => requestAnimationFrame(() => requestAnimationFrame(() => f(document.body.getBoundingClientRect().bottom < innerHeight)))));
    rest(); await came; await p.waitForTimeout(500);
    const r = await p.evaluate(() => { window.scrollTo(0, 1e6); const bar = [...document.querySelectorAll(".nb, .sitenav .sn-links")].find((e) => e.getClientRects().length).getBoundingClientRect(), last = Math.max(...[...document.body.children].filter((e) => getComputedStyle(e).position === "static" && e.getBoundingClientRect().height).map((e) => e.getBoundingClientRect().bottom)); return { strip: window.__strip, bar: bar.top, last, room: parseFloat(getComputedStyle(document.body, "::after").height) || 0 }; });
    ok(pg + ": half the page was drawn first", half, half);
    ok(pg + ": the empty strip at the foot is not a move of the page", !r.strip.length, r.strip);
    ok(pg + ": the last line ends above the bar", r.room >= 58 && r.last <= r.bar + 1, r); await c.close();
  }
  await b.close(); srv.close(); console.log(bad ? "\n" + bad + " FAILED" : "\nall passed"); process.exit(bad ? 1 : 0);
})().catch((e) => { console.log("FAIL the test itself broke | " + e.message); process.exit(1); });

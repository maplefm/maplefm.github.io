// The Live sign can be seen at every window size (Jan 1 2027). Between two sizes it once lay under the world buttons, where
// nobody could read or tap it. Here every word of it is looked at from 320 to 1440 px, upright and on its side, on Prices and
// Deals: nothing lies over it, and the line that says how old the prices are opens inside the window.
// Recorded market. Without PLANT it also puts the fault back into a copy of the styles and must catch it.
// Run: NODE_PATH=$(npm root -g) node tests/live-sign-seen.cjs     ENGINE=webkit|firefox
process.env.FIXTURE = process.env.FIXTURE || "market-a";
const pw = require("playwright"), fs = require("fs"), path = require("path"), { execFile } = require("child_process"), ROOT = path.join(__dirname, ".."), FX = require("./fixture.cjs"), ENG = process.env.ENGINE || "chromium";
const MIME = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".json": "application/json", ".png": "image/png", ".svg": "image/svg+xml", ".woff2": "font/woff2" };
const FIX = "  .fr .top-right { position: static; }", HDR = { "access-control-allow-origin": "https://maplefm.gg", "access-control-allow-credentials": "true" };
const SIZES = [[320, 640], [390, 844], [669, 867], [820, 1180], [821, 900], [844, 390], [867, 669], [900, 600], [900, 700], [960, 700], [999, 700], [1000, 700], [1101, 620], [1279, 800], [1440, 900]];
let bad = 0, n = 0; const ok = (t, c, note) => { n++; if (!c) bad++; console.log((c ? "ok   " : "FAIL ") + ENG + " " + t + (c || note === undefined ? "" : " | " + JSON.stringify(note).slice(0, 500))); };
(async () => {
  const b = await pw[ENG].launch(process.env.PW_EXE ? { executablePath: process.env.PW_EXE } : {}), c = await b.newContext({ viewport: { width: 867, height: 669 }, hasTouch: true, serviceWorkers: "block" });
  await c.route(/^https:\/\/maplefm\.gg\//, (r) => {
    let f = path.join(ROOT, decodeURIComponent(new URL(r.request().url()).pathname)); if (f.endsWith(path.sep)) f += "index.html";
    if (!fs.existsSync(f) || !fs.statSync(f).isFile()) return r.fulfill({ status: 404, body: "" });
    return r.fulfill({ status: 200, contentType: MIME[path.extname(f)] || "application/octet-stream", body: fs.readFileSync(f) });
  });
  await FX.use(c, {});
  // after the recorded market's own answers, so that the styles with the fault are the ones the page gets
  if (process.env.PLANT) await c.route(/^https:\/\/maplefm\.gg\/assets\/front\.css/, (r) => { const t = fs.readFileSync(path.join(ROOT, "assets/front.css"), "utf8"); if (t.split(FIX).length !== 2) { console.log("could not be planted"); process.exit(3); } return r.fulfill({ status: 200, contentType: "text/css", body: t.replace(FIX, "") }); });
  await c.route(/^https:\/\/api\.maplefm\.gg\/me$/, (r) => r.fulfill({ status: 200, headers: HDR, contentType: "application/json", body: '{"signedIn":false}' }));
  const p = await c.newPage(), errs = []; p.on("pageerror", (e) => errs.push(e.message));
  await p.goto("https://maplefm.gg/", { waitUntil: "domcontentloaded" }); await p.waitForFunction(() => window.fmD && fmD() && fmD().snap && document.querySelector("#rows tr"), null, { timeout: 60000 });
  for (const tab of ["prices", "mega"]) {
    if (tab !== "prices") { await p.setViewportSize({ width: 1440, height: 900 }); await p.evaluate(() => { location.hash = "mega"; }); await p.waitForFunction(() => document.body.dataset.tab !== "prices", null, { timeout: 15000 }); }
    for (const [width, height] of SIZES) {
      await p.setViewportSize({ width, height }); await p.evaluate(() => scrollTo(0, 0)); await p.waitForTimeout(250);
      // the words as they are really drawn, set by hand so that each size sees all three; then the tip by a press
      const r = await p.evaluate(async () => {
        const e = document.getElementById("livepill"), t = document.getElementById("livetxt"), was = [e.className, t.textContent], out = {};
        for (const w of ["Live", "Delayed", "Loading"]) {
          e.classList.toggle("stale", w !== "Live"); t.textContent = w; const q = e.getBoundingClientRect(); let seen = 0, all = 0, by = "";
          for (let x = q.left + 1.5; x < q.right - 1; x += 3) { all++; const h = document.elementFromPoint(x, q.top + q.height / 2); if (h && e.contains(h)) seen++; else by = h ? (h.closest("[id]") || h).id || h.tagName : "outside"; }
          if (!all || seen < all) out[w] = [seen + " of " + all, by, Math.round(q.left), Math.round(q.top)];
        }
        e.className = was[0]; t.textContent = was[1];
        const tip = document.getElementById("livetip"); if (!tip.hidden) e.click(); e.click(); await new Promise((d) => setTimeout(d, 60)); const k = tip.getBoundingClientRect(), fits = !tip.hidden && k.width > 0 && k.left >= 0 && k.right <= innerWidth + 0.5; if (!tip.hidden) e.click();
        return { out, tip: fits || [tip.hidden, Math.round(k.left), Math.round(k.right), innerWidth] };
      });
      ok(tab + " " + width + "x" + height + ": Live, Delayed and Loading can be read", !Object.keys(r.out).length, r.out); ok(tab + " " + width + "x" + height + ": its line opens inside the window", r.tip === true, r.tip);
    }
  }
  ok("no script errors", !errs.length, errs); await b.close();
  if (!process.env.PLANT) { const o = await new Promise((done) => execFile(process.execPath, [__filename], { env: { ...process.env, PLANT: "1" }, encoding: "utf8", timeout: 200000, maxBuffer: 1e7 }, (e, out) => done(out || ""))); ok("planted fault caught: the sign's place counted from the worlds' box again", ["821x900", "867x669", "960x700", "999x700"].every((s) => o.split("\n").some((l) => l.startsWith("FAIL") && l.includes("prices " + s + ": Live"))), o.slice(-400)); }
  console.log(bad ? bad + " of " + n + " checks failed" : "all " + n + " ok"); process.exit(bad ? 1 : 0);
})().catch((e) => { console.log("FAIL crashed: " + e.message); process.exit(1); });

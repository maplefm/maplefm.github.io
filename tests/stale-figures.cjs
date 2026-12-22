// Figures that count from the clock, not from the newest scan (Dec 22 2026). Zenith's scans stopped for a day and the
// board kept showing yesterday's movement arrows and "for sale now" counts as if they were current, because both counted
// back from the newest scan. They now count back from the clock, so when scans stop they drop out by themselves.
// Offline: recorded pack market-a, page clock at the pack's moment and moved 30 h past it, both worlds.
// Run: FIXTURE=market-a NODE_PATH=$(npm root -g) node tests/stale-figures.cjs   (exit 1 on any failure)
const path = require("path"); process.env.FIXTURE = process.env.FIXTURE || "market-a";
const S = require(path.join(__dirname, "qa", "site.cjs")), F = require(path.join(__dirname, "fixture.cjs"));
const log = []; const ok = (n, c, x) => log.push((c ? "ok   " : "FAIL ") + n + (c ? "" : " | " + String(x).slice(0, 300)));
(async () => {
  const { browser, context } = await S.start();
  const zlib = require("zlib"), fs = require("fs"), dir = path.join(__dirname, "fixtures", process.env.FIXTURE), ix = JSON.parse(fs.readFileSync(path.join(dir, "index.json"), "utf8"));
  const raw = (w) => { const e = ix.entries["https://api.maplefm.gg/data/fast" + (w ? "?world=" + w : "")]; const j = JSON.parse(zlib.gunzipSync(fs.readFileSync(path.join(dir, e.file))).toString()); return { ["data/" + (w ? "inbox-zenith" : "fast") + ".json"]: j.docs || [] }; };
  const read = async (hours, w) => {
    const c = await context("desktop");
    // the raw listings the board builds from (as the pump's own build does): the pack's latest upload, NOT moved forward,
    // so with the clock 30 h on they are 30 h old, exactly what a stopped scanner leaves
    await c.route(/api\.maplefm\.gg\/data\/(sig|live)(\?|$)/, (r) => /\/data\/sig/.test(r.request().url())
      ? r.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ v: "pack" }) })
      : r.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(raw(w)) }));
    // a moved clock asks for raw listings the pack never recorded: there is nothing newer to give
    if (hours) await c.addInitScript(F.clock(Date.now() + hours * 36e5));   // on top of the pack's clock
    const p = await c.newPage(); const errs = []; p.on("pageerror", (e) => errs.push(e.message));
    await p.goto("https://maplefm.gg/" + (w ? "?w=" + w : ""), { waitUntil: "domcontentloaded" });
    await p.waitForFunction(() => { const D = window.fmD && window.fmD(); return D && !D.preview && D.list && D.list.length; }, null, { timeout: 60000 }).catch(() => {});
    const r = await p.evaluate(() => {
      const D = window.fmD && window.fmD(); if (!D || !D.list) return { n: 0 };
      const now = Date.now(), mv = D.list.filter((i) => i.mv && i.mv[0] != null).length;
      return { n: D.list.length, active: (D.active || []).length, mv, chg: D.list.filter((i) => i.chg !== -9).length,
        today: (D.sales || []).filter((l) => now - l.t <= 864e5).length, newest: D.latest || 0, built: !D.snap, L: (D.L || []).length, now };
    });
    await c.close(); return Object.assign(r, { errs });
  };
  for (const w of ["", "zenith"]) {
    const name = w ? "Zenith" : "Windia";
    const a = await read(0, w), b = await read(30, w);
    ok(name + ", at the pack's moment: the board has prices, listings for sale and movement (or this test proves nothing)", a.n > 0 && a.active > 0 && a.mv > 0, JSON.stringify(a));
    if (process.env.DBG) console.log(JSON.stringify({ a, b }));
    ok(name + ", 30 h without a scan: the board still has prices to show", b.n > 0, JSON.stringify(b));
    ok(name + ", 30 h without a scan: the newest scan really is over a day old", b.newest && b.now - b.newest > 864e5, JSON.stringify(b));
    ok(name + ", 30 h without a scan: nothing counts as for sale now", b.active === 0, b.active);
    ok(name + ", 30 h without a scan: no movement arrows or Rising/Falling today", b.mv === 0 && b.chg === 0, b.mv + " / " + b.chg);
    ok(name + ", no page errors", !a.errs.length && !b.errs.length, a.errs.concat(b.errs).join(" | "));
  }
  await browser.close();
  console.log(log.join("\n")); const bad = log.filter((l) => l.startsWith("FAIL")).length;
  console.log(bad ? bad + " failed" : "all ok"); process.exit(bad ? 1 : 0);
})().catch((e) => { console.log("FAIL stale-figures crashed: " + e.message); process.exit(1); });

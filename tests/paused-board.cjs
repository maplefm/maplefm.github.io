// Prices paused (Dec 22 2026, owner section 24): when no scan has arrived for about three days the board has no prices
// left to show. It must say since when, never "No prices yet. Waiting for the first scan.", and the header must not
// say "No scans yet". Offline: recorded pack market-a, page clock moved 72 h past the pack.
// Run: FIXTURE=market-a NODE_PATH=$(npm root -g) node tests/paused-board.cjs   (exit 1 on any failure)
const path = require("path"); process.env.FIXTURE = process.env.FIXTURE || "market-a";
const S = require(path.join(__dirname, "qa", "site.cjs")), F = require(path.join(__dirname, "fixture.cjs"));
const log = []; const ok = (n, c, x) => log.push((c ? "ok   " : "FAIL ") + n + (c ? "" : " | " + String(x).slice(0, 300)));
(async () => {
  const { browser, context } = await S.start();
  const at = async (hours, view) => {
    const c = await context(view);
    // the raw-listings reads a moved clock asks for, which the pack never recorded: nothing newer to give
    await c.route(/api\.maplefm\.gg\/data\/(sig|live)(\?|$)/, (r) => r.fulfill({ status: 404, contentType: "application/json", body: "{}" }));
    await c.addInitScript(F.clock(Date.now() + hours * 36e5));   // on top of the pack's clock: that many hours after it
    const p = await c.newPage(); const errs = []; p.on("pageerror", (e) => errs.push(e.message));
    await p.goto("https://maplefm.gg/", { waitUntil: "domcontentloaded" });
    await p.waitForFunction(() => { const e = document.getElementById("empty"), t = document.getElementById("livetxt"); return (e && /\S/.test(e.innerText) && t && t.textContent !== "Loading") || document.querySelectorAll("#rows tr[data-item]").length > 5; }, null, { timeout: 60000 }).catch(() => {});
    await p.waitForTimeout(3000);
    const r = await p.evaluate(() => ({ empty: (document.getElementById("empty") || {}).innerText || "", pill: (document.getElementById("livetxt") || {}).textContent || "", title: (document.getElementById("livepill") || {}).title || "" }));
    await c.close(); return Object.assign(r, { errs });
  };
  for (const v of ["desktop", "phone"]) {
    const r = await at(72, v);
    ok(v + ", 72 h after the last scan: the board says prices are paused", /Prices are paused/.test(r.empty), r.empty);
    ok(v + ", 72 h after the last scan: it says since when", /No new scans since [A-Z][a-z]{2} \d{1,2}, \d{1,2}:\d{2}/.test(r.empty), r.empty);
    ok(v + ", 72 h after the last scan: never \"No prices yet\" or \"Waiting for the first scan\"", !/No prices yet|first scan/.test(r.empty), r.empty);
    ok(v + ", 72 h after the last scan: the header says Delayed with the scan's age, not \"No scans yet\"", r.pill === "Delayed" && /Newest scan \d+d ago/.test(r.title), r.pill + " / " + r.title);
    ok(v + ", no page errors", !r.errs.length, r.errs.join(" | "));
  }
  // scanning resumes while the paused board is open: within a couple of minutes the note goes, prices come back and the
  // header says Live. The pack's newest fast-lane upload stands in for the new scan, moved forward to "now".
  {
    const c = await context("desktop"); let resumed = false;
    const zlib = require("zlib"), fs = require("fs"), ix = JSON.parse(fs.readFileSync(path.join(__dirname, "fixtures", process.env.FIXTURE, "index.json"), "utf8"));
    const fast = JSON.parse(zlib.gunzipSync(fs.readFileSync(path.join(__dirname, "fixtures", process.env.FIXTURE, ix.entries["https://api.maplefm.gg/data/fast"].file))).toString());
    const shift = 72 * 36e5, doc = fast.docs[0];
    const fresh = Object.assign({}, doc, { at: new Date(Date.parse(doc.at) + shift).toISOString(), rows: doc.rows.map((x) => Object.assign({}, x, { t: x.t + shift / 1000 })) });
    await c.route(/api\.maplefm\.gg\/data\/(sig|live)(\?|$)/, (r) => {
      if (!resumed) return r.fulfill({ status: 404, contentType: "application/json", body: "{}" });
      if (/\/data\/sig/.test(r.request().url())) return r.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ v: "resumed" }) });
      return r.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ "data/fast.json": [fresh] }) });
    });
    await c.addInitScript(F.clock(Date.now() + shift));
    const p = await c.newPage(); const errs = []; p.on("pageerror", (e) => errs.push(e.message));
    await p.goto("https://maplefm.gg/", { waitUntil: "domcontentloaded" });
    const st = () => p.evaluate(() => ({ empty: ((e) => e && !e.hidden && e.getClientRects().length ? e.innerText : "")(document.getElementById("empty")),   // what a visitor can see
      pill: (document.getElementById("livetxt") || {}).textContent || "", rows: document.querySelectorAll("#rows tr[data-item]").length }));
    await p.waitForFunction(() => /Prices are paused/.test((document.getElementById("empty") || {}).innerText || ""), null, { timeout: 60000 }).catch(() => {});
    const before = await st();
    ok("paused board before scanning resumes (desktop)", /Prices are paused/.test(before.empty) && before.pill === "Delayed", before.pill + " / " + before.empty);
    resumed = true;
    await p.waitForFunction(() => document.querySelectorAll("#rows tr[data-item]").length > 0, null, { timeout: 150000 }).catch(() => {});
    await p.waitForTimeout(2000);
    const after = await st();
    ok("scanning resumes: prices come back without a reload", after.rows > 0, after.rows + " rows");
    ok("scanning resumes: the paused note is gone", !/Prices are paused/.test(after.empty), after.empty);
    ok("scanning resumes: the header says Live", after.pill === "Live", after.pill);
    ok("scanning resumes: no page errors", !errs.length, errs.join(" | "));
    await c.close();
  }
  const r0 = await at(0, "desktop");
  ok("with fresh scans the board shows no paused note", !/Prices are paused/.test(r0.empty), r0.empty);
  await browser.close();
  console.log(log.join("\n")); const bad = log.filter((l) => l.startsWith("FAIL")).length;
  console.log(bad ? bad + " of " + log.length + " checks FAILED" : "all " + log.length + " checks passed"); process.exit(bad ? 1 : 0);
})().catch((e) => { console.log("FAIL crashed: " + e.message); process.exit(1); });

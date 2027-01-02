// A count worked out from an item's usual stack is a guess, also on a listing that came in live: it is no "Cheapest now",
// no deal and no "under your price" notice, and the next board doesn't list it twice. And the price list still sorts by
// Cheapest now. Made-up shops only. Run: FIXTURE=market-a NODE_PATH=$(npm root -g) node tests/no-guess-live.cjs
const pw = require("playwright"), fs = require("fs"), path = require("path");
const ROOT = process.env.PAGE_ROOT || path.join(__dirname, "..");
let bad = 0; const ok = (n, c, x) => { console.log((c ? "ok   " : "FAIL ") + n + (c ? "" : " | " + JSON.stringify(x).slice(0, 400))); if (!c) bad++; };
const TYPE = { js: "application/javascript", css: "text/css", png: "image/png" };
(async () => {
  const b = require("./fixture.cjs").attach(await pw.chromium.launch());
  const visit = async (docs, watch) => {
    const c = await b.newContext({ viewport: { width: 1400, height: 900 } }), p = await c.newPage(); p.errs = []; p.on("pageerror", (e) => { if (!/^Transition was /.test(e.message)) p.errs.push(e.message); });
    await c.route(/classicrank\.com|api\.maplefm\.gg\/hit/, (r) => r.fulfill({ status: 204, body: "" }));
    await c.route(/^https:\/\/maplefm\.gg\/(\?[^#]*)?$|^https:\/\/maplefm\.gg\/assets\/[\w@.-]+\.(js|css|png)/, (r) => { const u = new URL(r.request().url()), f = path.join(ROOT, u.pathname === "/" ? "index.html" : u.pathname); return fs.existsSync(f) ? r.fulfill({ status: 200, contentType: TYPE[f.split(".").pop()] || "text/html", body: fs.readFileSync(f) }) : r.fallback(); });
    await p.addInitScript((w) => { if (w) localStorage.setItem("fm-watch", JSON.stringify(w)); window.__notes = []; window.Notification = function (t, o) { window.__notes.push(t + " | " + o.body); }; window.Notification.permission = "granted"; }, watch);
    p.docs = docs; await p.route(/data\/fast/, (r) => r.fulfill({ status: 200, contentType: "application/json", headers: { "access-control-allow-origin": "*" }, body: JSON.stringify({ at: 1, docs: p.docs }) }));
    await p.goto("https://maplefm.gg/", { waitUntil: "domcontentloaded" }); await p.waitForFunction(() => window.fmD && fmD() && fmD().snap && window.FM_FRESH, null, { timeout: 60000 }); return p;
  };
  const N = "Mystery Fashion Crate", p = await visit([], { [N]: { t: 1, under: 100000 } });
  // the second visit knows the usual stack (11 of these crates) from the first one's summary
  await p.reload({ waitUntil: "domcontentloaded" }); const ready = () => p.waitForFunction(() => window.fmD && fmD() && fmD().snap && window.FM_FRESH, null, { timeout: 60000 }); await ready();
  const now = await p.evaluate(() => Math.floor(Date.now() / 1000)), doc = (rows) => [{ at: new Date(now * 1000).toISOString(), src: "watcher-shop", who: "Tester", rows: rows.map((r) => Object.assign({ i: N, r: "FM7", c: 3, t: now - 30 }, r)) }];
  const next = async (rows) => { await p.evaluate(() => { window.FM_FRESH = null; }); p.docs = doc(rows); await ready(); await p.waitForTimeout(600); };
  const look = () => p.evaluate((n) => { const i = fmD().byName[n], m = i.buy.filter((x) => /^Made Up/.test(x.s)); return { rows: m.map((x) => [x.s, x.p, x.q, x.qg || 0, Math.floor(x.t / 1000)]).sort(), pick: i.bestL && [i.bestL.s, i.bestL.p, i.bestL.q], best: i.best, deal: i.deal, notes: window.__notes.slice() }; }, N);
  const r0 = await look(), ub = await p.evaluate((n) => ((JSON.parse(localStorage.getItem("fm-summary")).rows || []).find((r) => r.item === n) || {}).ub, N);
  ok("the crate's usual stack is known here", ub && ub[0] === 11, ub);
  await next([{ s: "Made Up One", p: 1045000, q: 1 }]); const r1 = await look();
  ok("a live listing without a count is filled in from the usual stack and marked as a guess", r1.rows.length === 1 && r1.rows[0][2] === 11 && r1.rows[0][3] === 1, r1);
  ok("the guess is no Cheapest now and no deal", JSON.stringify(r1.pick) === JSON.stringify(r0.pick) && r1.best === r0.best && r1.deal === r0.deal, [r0, r1]);
  ok("no notice for 95,000 each under a limit of 100,000", !r1.notes.length, r1.notes);
  await next([{ s: "Made Up One", p: 1045000, q: 1, t: now - 5 }, { s: "Made Up Two", p: 1056000, q: 11 }]); const r2 = await look();
  ok("seen again it stays one listing, still a guess, with the newer time", r2.rows.length === 2 && r2.rows[0][3] === 1 && r2.rows[0][4] === now - 5, r2);
  ok("a count that came with the listing counts: Cheapest now and the notice are that one", r2.pick[0] === "Made Up Two" && r2.best === 96000 && r2.notes.length === 1 && /96,000/.test(r2.notes[0]), r2);
  await next([{ s: "Made Up One", p: 1045000, q: 11, t: now - 3 }]); const r3 = await look();
  ok("once its count is read it is the same listing and no guess any more", r3.rows.length === 2 && r3.rows[0][3] !== 1 && r3.pick[0] === "Made Up One" && r3.best === 95000, r3);
  // the price list, sorted by Cheapest now
  const order = () => p.evaluate(() => [...document.querySelectorAll("#rows tr")].map((t) => t.innerText.split("\n")[0]).slice(0, 12).join("|")), o0 = await order();
  await p.evaluate(() => document.querySelector('#prices-view thead [data-k="best"]').click()); await p.waitForTimeout(500);
  ok("the list sorts by Cheapest now", (await order()) !== o0 && (await p.evaluate(() => /ascending|descending/.test(document.querySelector('#prices-view thead [data-k="best"]').closest("th").getAttribute("aria-sort") || ""))), [o0, await order()]);
  ok("no script errors", !p.errs.length, p.errs);
  await b.close(); console.log(bad ? "\n" + bad + " FAILED" : "\nall passed"); process.exit(bad ? 1 : 0);
})().catch((e) => { console.log("FAIL the test itself broke | " + e.message); process.exit(1); });

// New scans, asked for every 20 seconds, are put into their items without looking through every listing again and again
// (Dec 27 2026). A listing seen again stays one listing with a newer time, also
// when it comes twice in one answer; another price, another bundle or another shop is a listing of its own.
// Made-up shops only. Run: FIXTURE=market-a NODE_PATH=$(npm root -g) node tests/fresh-merge.cjs
const pw = require("playwright"), fs = require("fs"), path = require("path");
const ROOT = process.env.PAGE_ROOT || path.join(__dirname, "..");
let bad = 0; const ok = (n, c, x) => { console.log((c ? "ok   " : "FAIL ") + n + (c ? "" : " | " + JSON.stringify(x).slice(0, 300))); if (!c) bad++; };
const TYPE = { js: "application/javascript", css: "text/css", png: "image/png" };
(async () => {
  const b = require("./fixture.cjs").attach(await pw.chromium.launch());
  const visit = async (docs) => {
    const c = await b.newContext({ viewport: { width: 390, height: 844 } }), p = await c.newPage(); p.errs = []; p.on("pageerror", (e) => { if (!/^Transition was /.test(e.message)) p.errs.push(e.message); });
    await c.route(/classicrank\.com|api\.maplefm\.gg\/hit/, (r) => r.fulfill({ status: 204, body: "" }));
    await c.route(/^https:\/\/maplefm\.gg\/(\?[^#]*)?$|^https:\/\/maplefm\.gg\/assets\/[\w@.-]+\.(js|css|png)/, (r) => { const u = new URL(r.request().url()), f = path.join(ROOT, u.pathname === "/" ? "index.html" : u.pathname); return fs.existsSync(f) ? r.fulfill({ status: 200, contentType: TYPE[f.split(".").pop()] || "text/html", body: fs.readFileSync(f) }) : r.fallback(); });
    // names written in small letters while the scans are put in: once for each comparison
    await p.addInitScript(() => { const f = String.prototype.toLowerCase; window.__low = 0; String.prototype.toLowerCase = function () { window.__low++; return f.call(this); }; let v; Object.defineProperty(window, "FM_FRESH", { get: () => v, set: (x) => { v = x; window.__used = window.__low - (window.__from || 0); } }); const j = Response.prototype.json; Response.prototype.json = function () { const fast = /data\/fast/.test(this.url); return j.call(this).then((r) => { if (fast) window.__from = window.__low; return r; }); }; });
    await p.route(/data\/fast/, (r) => r.fulfill({ status: 200, contentType: "application/json", headers: { "access-control-allow-origin": "*" }, body: JSON.stringify({ at: 1, docs }) }));
    await p.goto("https://maplefm.gg/", { waitUntil: "domcontentloaded" }); await p.waitForFunction(() => window.fmD && fmD() && fmD().snap && window.FM_FRESH, null, { timeout: 60000 }); return p;
  };
  let p = await visit([]);
  // the item with the most shop listings that is neither equipment nor a set
  const it = await p.evaluate(() => { const i = Object.values(fmD().byName).filter((i) => !i.equip && i.cat !== "Stars" && i.typ > 5000 && (i.buy || []).length > 20).sort((a, b) => b.buy.length - a.buy.length)[0], up = i.buy.filter((x) => !x.chat && x.u >= i.typ), x = up[up.length - 1]; return { item: i.item, typ: i.typ, n: i.buy.length, now: Math.floor(Date.now() / 1000), old: { s: x.s, u: x.u, q: x.q, t: Math.floor(x.t / 1000) } }; });
  await p.context().close();
  const high = Math.ceil(it.typ * 1.5), t = it.now - 60, row = (s, u, q, dt) => ({ s, i: it.item, p: u * q, q, t: t + (dt || 0), r: "FM7", c: 3 });
  const rows = [row(it.old.s.toUpperCase(), it.old.u, it.old.q), row("Made Up One", high, 1, -50), row("Made Up One", high, 1), row("Made Up One", high + 1, 1), row("Made Up One", high, 2), row("Made Up Two", high, 1)];
  for (let k = 0; k < 200; k++) rows.push(row(it.old.s, it.old.u, it.old.q, -k));
  p = await visit([{ at: new Date(it.now * 1000).toISOString(), src: "watcher-shop", who: "Tester", rows }]);
  const r = await p.evaluate(([n, o]) => { const i = fmD().byName[n], k = (x) => x.s + "|" + x.u + "|" + x.q; return { n: i.buy.length, added: window.FM_FRESH.n, one: i.buy.filter((x) => /^Made Up/.test(x.s)).map(k).sort(), old: i.buy.filter((x) => !x.chat && x.s.toLowerCase() === o.s.toLowerCase() && x.u === o.u && x.q === o.q).map((x) => Math.floor(x.t / 1000)), low: window.__used, twice: Math.floor(((i.buy.filter((x) => x.s === "Made Up One" && x.q === 1).sort((a, b) => a.u - b.u)[0] || {}).t || 0) / 1000), sorted: i.buy.every((x, z) => !z || i.buy[z - 1].u <= x.u) }; }, [it.item, it.old]);
  ok("a listing seen again stays one listing, with the newer time", r.old.length >= 1 && Math.max(...r.old) >= t && r.n === it.n + r.added, [r, it, t]);
  ok("another price, bundle or shop is a listing of its own, one sent twice is not", r.added === 4 && r.one.join() === ["Made Up One|" + high + "|1", "Made Up One|" + high + "|2", "Made Up One|" + (high + 1) + "|1", "Made Up Two|" + high + "|1"].sort().join(), [r.added, r.one]);
  ok("one sent twice has the newer of its two times", r.twice === t, [r.twice, t]); ok("the cheapest still stands first", r.sorted, r); ok("each scan is compared with the listings at its own price only", r.low < rows.length * 15, [r.low, rows.length, it.n]);
  ok("no script errors", !p.errs.length, p.errs); await b.close(); console.log(bad ? "\n" + bad + " FAILED" : "\nall passed"); process.exit(bad ? 1 : 0);
})().catch((e) => { console.log("FAIL the test itself broke | " + e.message); process.exit(1); });

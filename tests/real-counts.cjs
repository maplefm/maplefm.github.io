// The main feed starts to send how many pieces a listing holds. Until then its rows say 1 and carry the whole stack's price, so
// for some hours old and new rows lie side by side. On made-up shops and the real board: no listing may look like a deal only
// because its price is now one piece's, one listing may not become two, and a real deal is still one once the prices have caught up.
// Run: node tests/real-counts.cjs
const pw = require("playwright"), fs = require("fs"), path = require("path"); const SITE = (process.argv[2] || path.join(__dirname, "..")) + "/"; process.env.ROOT = SITE; process.env.FIXTURE = process.env.FIXTURE || "market-a"; const fx = require(SITE + "tests/fixture.cjs");
const ix = fx.load(fx.pack), T = Math.floor(ix.at / 1000), H = 3600;
const row = (i, s, p, o) => Object.assign({ s, i, p, q: 1, t: T - 1200, _o: 0, r: "FM3", c: 7 }, o || {});
// real price of one piece, pieces in a usual stack; the last one is always sold one at a time
const IT = { "Mithril Ore": [1000000, 3], "Garnet": [3000000, 4], "Orange Potion": [150000, 10], "Topaz Ore": [2000000, 2], "Gold Ore": [800000, 1] };
function rows(stage) {
  const out = [];
  for (const [n, [e, q]] of Object.entries(IT)) {
    const P = (k) => Math.round(e * q * (0.95 + (k % 5) * 0.03));
    for (let k = 0; k < 14; k++) out.push(row(n, "O" + n[0] + k, P(k), { t: T - 30 * H - k * 1500, ...(k % 2 ? { so: 1 } : {}) }));                                  // read before: 1 and the whole price
    if (stage === "before") continue;
    if (stage === "first") { out.push(row(n, "First" + n[0], P(1), { q, t: T - 1900 })); continue; }   // one stack
    for (let k = 0; k < 14; k++) out.push(row(n, "O" + n[0] + k, P(k), { q, t: T - 5 * H + k * 60, ...(k % 2 ? { so: 1 } : {}) }));                                 // the same shops, read again with the count
    if (stage === "lap") continue;
    for (let k = 0; k < 16; k++) out.push(row(n, "N" + n[0] + k, P(k), { q, t: T - 2000 - k * 900, ...(k % 4 ? { so: 1 } : {}) }));
    out.push(row(n, "Bargain" + n[0], Math.round(e * q * 0.6), { q, t: T - 1700 }));
  }
  return out;
}
let bad = 0; const ok = (c, n, x) => { console.log((c ? "ok   " : "FAIL ") + n + (c ? "" : " | " + JSON.stringify(x))); if (!c) bad++; };
(async () => {
  const b = fx.attach(await pw.chromium.launch()), R = {};
  for (const st of ["before", "first", "lap", "new"]) {
    const doc = { at: new Date(ix.at).toISOString(), src: "watcher-shop", who: "Partner", inbox: "fixture", day: new Date(ix.at).toISOString().slice(0, 10), rows: rows(st) };
    fx.attach.override = { "https://api.maplefm.gg/data/snap": () => "null", "https://api.maplefm.gg/data/snap?w=zenith": () => "null", "https://api.maplefm.gg/data/sig": () => ({ v: 1 }), "https://api.maplefm.gg/data/fast": () => ({ at: ix.at, docs: [] }), "https://api.maplefm.gg/data/live": () => ({ "data/inbox.json": [doc] }) };
    const c = await b.newContext(); await c.route(/api\.maplefm\.gg\/hit|classicrank/, (r) => r.fulfill({ status: 200, contentType: "application/json", body: '{"data":[]}' }));
    await c.route(/^https:\/\/maplefm\.test\//, (r) => { const u = new URL(r.request().url()), f = u.pathname === "/" ? "index.html" : u.pathname.slice(1); if (!fs.existsSync(SITE + f)) return r.fulfill({ status: 404, body: "" }); r.fulfill({ status: 200, contentType: f.endsWith(".html") ? "text/html" : f.endsWith(".css") ? "text/css" : f.endsWith(".json") ? "application/json" : "application/javascript", body: fs.readFileSync(SITE + f) }); });
    const p = await c.newPage(); await p.goto("https://maplefm.test/index.html", { waitUntil: "domcontentloaded" });
    await p.waitForFunction(() => window.FM_T0 && window.FM_T0.live && window.fmD && fmD() && !fmD().preview && fmD().byName["Garnet"], null, { timeout: 90000 });
    R[st] = await p.evaluate((ns) => Object.fromEntries(ns.map((n) => { const i = fmD().byName[n], own = (x) => /^(O|N|First|Single|Bargain)[A-Z]/.test(x.s); return [n, { typ: i.typ, firm: !!window.fmFirm(n), nc: i.nc || 0, deal: i.deal, best: i.best, by: i.bestL && i.bestL.s, sales: i.sales.filter(own).length, asks: i.asks.filter(own).length, flags: i.flags }]; })), Object.keys(IT));
    await c.close();
  }
  await b.close();
  if (process.env.SHOW) for (const st in R) { console.log("== " + st); for (const n in R[st]) console.log("  " + n, JSON.stringify(R[st][n])); }
  const S = Object.keys(IT).filter((n) => IT[n][1] > 1), near = (a, e) => a > e * 0.8 && a < e * 1.25;
  ok(S.every((n) => near(R.before[n].typ, IT[n][0] * IT[n][1])), "before: the usual price is a whole stack's, as the rows say", R.before);
  ok(S.every((n) => R.first[n].deal < 0.15), "the first counted stack is no deal", S.map((n) => [n, R.first[n].deal]));
  ok(S.every((n) => R.lap[n].deal < 0.15), "after one lap nothing looks like a deal", S.map((n) => [n, R.lap[n].deal]));
  ok(Object.keys(IT).every((n) => R.lap[n].sales === R.before[n].sales && R.lap[n].asks === R.before[n].asks), "a shop read again with its count is the same listing and the same sale, not a second one", Object.keys(IT).map((n) => [n, R.before[n].sales, R.lap[n].sales, R.before[n].asks, R.lap[n].asks]));
  ok(Object.keys(IT).every((n) => near(R.new[n].typ, IT[n][0])), "once enough counted sales are in, the usual price is one piece's", Object.keys(IT).map((n) => [n, R.new[n].typ]));
  ok(Object.keys(IT).every((n) => R.new[n].deal > 0.25 && /^Bargain/.test(R.new[n].by)), "and a real bargain is a deal again", Object.keys(IT).map((n) => [n, R.new[n].deal, R.new[n].by]));
  ok(["before", "first", "lap"].every((st) => near(R[st]["Gold Ore"].typ, 800000)), "an item sold one at a time keeps its price throughout", Object.keys(R).map((s) => R[s]["Gold Ore"].typ));
  console.log(bad ? bad + " failed" : "all passed"); process.exit(bad ? 1 : 0);
})();

// First prices first (Dec 25 2026). The small public price file draws the list while the finished board is still on its
// way, in both worlds; one world's file is never shown as another's; on a slow line the board waits for that file (four
// seconds at most), on a fast one nothing waits; without the file the board still comes.
// Requests are held until the test lets them go, never for a set time, so a slow machine can't fail it by chance.
// Run: FIXTURE=market-a NODE_PATH=$(npm root -g) node tests/first-prices.cjs [chromium|webkit|firefox]
const pw = require("playwright"), fs = require("fs"), path = require("path");
const ROOT = process.env.PAGE_ROOT || path.join(__dirname, "..");
let bad = 0; const ok = (n, c, x) => { console.log((c ? "ok   " : "FAIL ") + n + (c ? "" : " | " + JSON.stringify(x))); if (!c) bad++; };
const row = (item, typ) => ({ item, baseName: item, cat: "Use", tier: "", n: 40, kind: "sale", check: false, flags: [], typ, lo: typ, hi: typ, mv: [null, null, null], daily: [], salesN: 40, vol: typ * 40, basis: "24h", typWho: ["shop"], conf: "watched" });
const NAMES = ["Red Potion", "Orange Potion", "White Potion", "Blue Potion", "Mana Elixir", "Elixir", "Power Elixir", "Apple"];
const file = (world, k) => ({ at: 0, world, rows: NAMES.map((n, i) => row(n, (i + 1) * k)), who: [], kpi: null, public: true });
const SUM = { Windia: () => file("Windia", 1e6), Zenith: () => file("Zenith", 3e6) };
(async () => {
  const b = require("./fixture.cjs").attach(await pw[process.argv[2] || "chromium"].launch());
  // o.sum(world): what the small file answers (null: 404); o.holdSum: it waits for p.sumIn(); the board always waits for p.boardIn()
  const visit = async (url, o = {}) => {
    const c = await b.newContext({ viewport: { width: 390, height: 844 } }), p = await c.newPage(); p.errs = []; p.asked = [];
    await c.route(/classicrank\.com|api\.maplefm\.gg\/hit/, (r) => r.fulfill({ status: 204, body: "" }));
    await c.route(/^https:\/\/maplefm\.gg\/(\?[^#]*)?$|^https:\/\/maplefm\.gg\/assets\/[\w@.-]+\.(js|css|png)/, (r) => { const u = new URL(r.request().url()), f = path.join(ROOT, u.pathname === "/" ? "index.html" : u.pathname); return fs.existsSync(f) ? r.fulfill({ status: 200, contentType: /js$/.test(f) ? "application/javascript" : /css$/.test(f) ? "text/css" : /html$/.test(f) ? "text/html" : "image/png", body: fs.readFileSync(f) }) : r.fallback(); });
    // how long the page's own script took to come in, as the browser would report it
    await c.addInitScript((ms) => { const f = performance.getEntriesByName.bind(performance); performance.getEntriesByName = (n, t) => (/board(\.min)?\.js/.test(n) ? [{ name: n, responseStart: 100, responseEnd: 100 + ms }] : f(n, t)); }, o.slow ? 900 : 40);
    if (o.world) await c.addInitScript((w) => { try { localStorage.setItem("fm-world", w); } catch (e) {} }, o.world);
    const g1 = new Promise((f) => { p.boardIn = f; }), g2 = new Promise((f) => { p.sumIn = f; }); if (!o.holdSum) p.sumIn();
    p.on("request", (r) => { const u = r.url(); if (/\/data\/snap(\?|$)/.test(u)) p.asked.push("board"); if (/summary-(zenith-)?public/.test(u)) p.asked.push(/zenith/.test(u) ? "Zenith" : "Windia"); });
    await p.route(/\/data\/snap(\?|$)/, async (r) => { await g1; await (o.down ? r.fulfill({ status: 503, body: "" }) : r.fallback()).catch(() => {}); });
    if (o.down) await p.route(/\/data\/(live|sig)(\?|$)|\/data\/live\.sig|\/data\/fast/, (r) => r.fulfill({ status: 503, body: "" }).catch(() => {}));   // nor the raw listings
    await p.route(/summary-(zenith-)?public\.json/, async (r) => {
      await g2; const w = /zenith/.test(r.request().url()) ? "Zenith" : "Windia", j = (o.sum || ((w) => SUM[w]()))(w);
      if (!j) return r.fulfill({ status: 404, body: "" }).catch(() => {});
      j.at = await p.evaluate(() => Date.now()).catch(() => Date.now()) - (o.age || 10) * 6e4; if ("at" in o) j.at = o.at; if (o.scan) j.kpi = { bigH: 24, sales: 9, active: 9, last: j.at, scan: await p.evaluate(() => Date.now()).catch(() => Date.now()) - o.scan * 6e4 }; await r.fulfill({ status: 200, contentType: "application/json", headers: { "access-control-allow-origin": "*" }, body: JSON.stringify(j) }).catch(() => {});
    });
    await p.route(/\/data\/card\?/, (r) => r.fulfill({ status: 404, body: "" }));   // one item's slice: not what is looked at here
    p.on("pageerror", (e) => { if (!/^Transition was /.test(e.message)) p.errs.push(e.message); });
    await p.goto("https://maplefm.gg" + url, { waitUntil: "domcontentloaded" }); return p;
  };
  const rows = (p) => p.evaluate(() => [...document.querySelectorAll("#rows tr[data-item]")].map((r) => r.innerText.replace(/\s+/g, " ").trim()));
  const some = (p, ms) => p.waitForFunction(() => document.querySelectorAll("#rows tr[data-item]").length > 5, null, { timeout: ms || 30000 }).then(() => 1, () => 0);
  const full = (p) => p.waitForFunction(() => window.fmD && fmD() && fmD().snap && document.querySelectorAll("#rows tr[data-item]").length > 5, null, { timeout: 60000 }).then(() => 1, () => 0);
  const price = (r, k) => r.some((x) => /Red Potion/.test(x) && x.includes(k));
  let p, r;
  for (const [w, url, saved, mark] of [["Windia", "/", "", "1M"], ["Zenith", "/?w=zenith", "", "3M"], ["Zenith", "/", "Zenith", "3M"], ["Windia", "/?w=windia", "Zenith", "1M"]]) {
    const n = w + (saved ? " (" + saved + " saved, " + url + ")" : "") + ": ";
    p = await visit(url, { world: saved }); const there = await some(p); r = await rows(p);
    ok(n + "prices are there before the board", there && price(r, mark), r.slice(0, 2)); ok(n + "only its own file was asked for, once", p.asked.filter((x) => x !== "board").join() === w, p.asked);
    const s = await p.evaluate(() => ({ sign: document.getElementById("livetxt").textContent, kept: (localStorage.getItem("fm-summary") || "").length > 0, keys: Object.keys(localStorage).filter((k) => /^fm-summary/.test(k)) }));
    ok(n + "the sign still says Loading", s.sign === "Loading", s); if (w === "Zenith") { ok(n + "nothing extra is kept in the browser", !s.keys.length, s); } else ok(n + "the quick start is kept as before", s.kept, s);
    p.boardIn(); ok(n + "the board takes over", await full(p), 0); // the finished board is there a moment before it is drawn: a second or more on a slow machine, which is no fault of the page
    for (let i = 0; i < 75 && price(r = await rows(p), mark); i++) await p.waitForTimeout(200);
    ok(n + "and the first prices are gone", r.length > 5 && !price(r, mark), r.slice(0, 2));
    ok(n + "no script errors", !p.errs.length, p.errs); await p.context().close();
  }
  for (const [w, url] of [["Windia", "/"], ["Zenith", "/?w=zenith"]]) {
    p = await visit(url, { sum: () => SUM[w === "Windia" ? "Zenith" : "Windia"]() }); await p.waitForFunction(() => window.FM_T0 && FM_T0.render0); await p.waitForTimeout(1500);
    r = await rows(p); ok(w + ": a file with the other world's prices is not shown", !r.length, r.slice(0, 2)); p.boardIn(); ok(w + ": then the board still comes", await full(p), 0); await p.context().close();
    p = await visit(url, { sum: () => null, slow: true }); p.boardIn(); ok(w + ": no small file at all, slow line: the board still comes", await full(p), 0); ok(w + ": no script errors then", !p.errs.length, p.errs); await p.context().close();
    p = await visit(url, { slow: true, holdSum: true }); await p.waitForFunction(() => window.FM_T0 && FM_T0.render0); await p.waitForTimeout(800);
    ok(w + ", slow line: the board waits for the first prices", !p.asked.includes("board"), p.asked); p.sumIn(); ok(w + ", slow line: they are drawn", await some(p), 0);
    ok(w + ", slow line: then the board is asked for", await p.waitForRequest(/\/data\/snap(\?|$)/, { timeout: 3000 }).then(() => 1, () => p.asked.includes("board")), p.asked); p.boardIn(); ok(w + ", slow line: and comes", await full(p), 0); await p.context().close();
    p = await visit(url, { slow: true, holdSum: true }); p.boardIn(); ok(w + ", slow line, small file never answers: the board comes all the same", await full(p), p.asked); await p.context().close();
    // held back, it would be asked for four seconds after the page's script began, never within a second and a half of it
    p = await visit(url, { holdSum: true }); await p.waitForFunction(() => window.FM_T0 && FM_T0.render0); await p.waitForTimeout(1500); ok(w + ", fast line: the board waits for nothing", p.asked.includes("board"), p.asked); await p.context().close();
  }
  // the sign goes by the newest shop scan the small file names ("scan"), never by when the file was made
  const sign = (p) => p.evaluate(() => ({ sign: document.getElementById("livetxt").textContent, tip: document.getElementById("livepill").title, green: !document.getElementById("livepill").classList.contains("stale"), old: ((e) => e && !e.hidden && e.getClientRects().length ? e.innerText.replace(/\s+/g, " ") : "")(document.getElementById("oldline")), rows: document.querySelectorAll("#rows tr[data-item]").length }));
  const says = (p, w) => p.waitForFunction((w) => document.getElementById("livetxt").textContent === w, w, { timeout: 20000 }).then(() => 1, () => 0);
  let s;
  for (const [w, url] of [["Windia", "/"], ["Zenith", "/?w=zenith"]]) {
    p = await visit(url); await some(p); await p.waitForTimeout(500); s = await sign(p); ok(w + ", a file that names no scan: Loading, however new it is", s.sign === "Loading" && !s.green && s.rows > 5, s);
    p.boardIn(); await full(p); ok(w + ", board in: the sign goes by the board", !(await p.evaluate(() => fmD().preview)), 0); await p.context().close();
    p = await visit(url, { scan: 95 }); await some(p); const there = await says(p, "Delayed"); s = await sign(p); ok(w + ", newest scan 95 minutes old: Delayed, with its age", there && /Newest shop scan in (Windia|Zenith): (at least )?1 hour ago/.test(s.tip) && s.tip.includes("in " + w) && !s.green, s); await p.context().close();
    p = await visit(url, { age: 3600, down: true }); await some(p); p.boardIn(); const said = await p.waitForFunction(() => { const e = document.getElementById("oldline"); return e && !e.hidden && e.getClientRects().length && /^The newest prices haven.t loaded/.test(e.textContent); }, null, { timeout: 25000 }).then(() => 1, () => 0); s = await sign(p);
    ok(w + ", board down, prices 2.5 days old: the page says they may be out of date, never Live", said && !s.green && s.sign !== "Live" && s.rows > 5, s); ok(w + ", board down: no script errors", !p.errs.length, p.errs); await p.context().close();
  }
  p = await visit("/?w=zenith", { age: 4400, down: true }); p.boardIn(); await p.waitForTimeout(3000); s = await sign(p); ok("Zenith, prices over three days old: not shown", !s.rows, s); await p.context().close();
  // nobody can say how old a file without a time is, so it is never drawn or kept: neither the public one nor the browser's own
  for (const [w, url] of [["Windia", "/"], ["Zenith", "/?w=zenith"]]) for (const at of [undefined, null, "", "soon"]) {
    p = await visit(url, { at }); await p.waitForFunction(() => window.FM_T0 && FM_T0.render0); await p.waitForTimeout(1500);
    r = await rows(p); const kept = await p.evaluate(() => localStorage.getItem("fm-summary")); ok(w + ", a small file with " + JSON.stringify(at === undefined ? "no time" : at) + " as its time is not shown or kept", p.asked.includes(w) && !r.length && !kept, [r.slice(0, 2), !!kept]);
    if (at === undefined) { p.boardIn(); ok(w + ", no time: the board still comes", await full(p), 0); ok(w + ", no time: no script errors", !p.errs.length, p.errs); } await p.context().close();
  }
  p = await visit("/privacy.html", { sum: () => null }); await p.evaluate((j) => localStorage.setItem("fm-summary", JSON.stringify(j)), Object.assign(SUM.Windia(), { at: undefined })); await p.goto("https://maplefm.gg/", { waitUntil: "domcontentloaded" }); await p.waitForFunction(() => window.FM_T0 && FM_T0.render0); await p.waitForTimeout(1000);
  r = await rows(p); ok("Windia, the browser's own copy without a time is not shown", !r.length, r.slice(0, 2)); await p.context().close();
  // one item's card needs the file only for its link to the item's page: asked for once, as before, in Windia only
  for (const [w, url, want] of [["Windia", "/?card=1#item=Work%20Gloves", "Windia"], ["Zenith", "/?card=1&w=zenith#item=Work%20Gloves", ""]]) { p = await visit(url); await p.waitForTimeout(1500); ok(w + ", one item's card: " + (want ? "asks for the price file once" : "asks for no price file"), p.asked.filter((x) => x !== "board").join() === want, p.asked); await p.context().close(); }
  // the right world and how old the prices are stand in the very frame that first shows a price
  const FRAMES = () => { window.__f = []; const look = () => { const r = [...document.querySelectorAll("#rows tr[data-item]")], t = document.getElementById("livetxt"), w = document.getElementById("livepill"); if (r.length && __f.length < 400) { const red = r.find((x) => /Red Potion/.test(x.textContent)); __f.push({ sign: t.textContent, green: !w.classList.contains("stale"), tip: w.title, red: red ? (/\b([13])M/.exec(red.innerText) || [0, "board"])[1] : "board" }); } requestAnimationFrame(look); }; requestAnimationFrame(look); };
  for (const [w, url, k, age, scan, sign1] of [["Windia", "/", "1", 10, 0, "Loading"], ["Windia", "/", "1", 3600, 0, "Loading"], ["Windia", "/", "1", 10, 45, "Delayed"], ["Zenith", "/?w=zenith", "3", 10, 0, "Loading"], ["Zenith", "/?w=zenith", "3", 10, 45, "Delayed"]]) {
    p = await visit("/privacy.html", { age, scan }); await p.addInitScript(FRAMES); await p.goto("https://maplefm.gg" + url, { waitUntil: "domcontentloaded" }); const there = await some(p); await p.waitForTimeout(700);
    const f = await p.evaluate(() => __f), wrong = f.filter((x) => x.red !== k || x.sign !== sign1 || x.green);
    ok(w + ", prices " + age + " minutes old" + (scan ? ", newest scan " + scan : "") + ": every frame with a price has its world and says " + sign1, there && f.length > 5 && !wrong.length, [f.length, wrong.slice(0, 2)]); await p.context().close();
  }
  await b.close(); console.log(bad ? bad + " FAILED" : "all passed"); process.exit(bad ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });

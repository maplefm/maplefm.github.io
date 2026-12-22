// One Help page (/help/) and "Where to scan now" on Earn (CF-039 F1c and F1d, Dec 22 2026, review branch).
// Checks what a visitor does there on a computer and a phone, light and dark, offline:
//   Help: three groups, search filters as you type (also ?q=), nothing found offers the Discord, Enter opens the first
//         row, Back comes back to the same search, every row leads to a page that exists, the footer links to Help.
//   Earn: the new section sits right after the setup steps; "Most needed this hour" and "Gaps by hour" from the 7-day
//         file; the map is open on computers and closed on phones, and the big board is only fetched once the map is
//         open; failures say so and offer Try again; every old address on Earn (#setup, #crew, #pay, ...) still lands.
//   The map's own reader gives the same last-read time for every spot as the price list's decoder (window.fmSnapDec).
//   axe-core: no serious or critical findings (AXE=path to axe.min.js; skipped and reported if missing).
// The board is the recorded pack tests/fixtures/market-a; the 7-day file is made up here (spots and counts only).
// Run: NODE_PATH=$(npm root -g) node tests/help-earn-ux.cjs   (exit 1 on any failure)
const pw = require("playwright"), http = require("http"), fs = require("fs"), path = require("path");
const fx = require("./fixture.cjs");
const ROOT = path.join(__dirname, ".."), PORT = 8913, U = (p) => `http://localhost:${PORT}${p}`;
const TYPES = { html: "text/html", js: "application/javascript", css: "text/css", json: "application/json", png: "image/png", gif: "image/gif", svg: "image/svg+xml", ico: "image/x-icon", webp: "image/webp" };
const srv = http.createServer((q, r) => {
  let f = decodeURIComponent(q.url.split("?")[0].split("#")[0]); if (f.endsWith("/")) f += "index.html";
  const p = path.join(ROOT, f);
  if (p.startsWith(ROOT) && fs.existsSync(p) && fs.statSync(p).isFile()) { r.writeHead(200, { "Content-Type": TYPES[p.split(".").pop()] || "application/octet-stream" }); return fs.createReadStream(p).pipe(r); }
  r.writeHead(404); r.end("nf");
});
const log = []; const ok = (n, c, note) => log.push((c ? "ok   " : "FAIL ") + n + (note ? " | " + note : ""));
const AXE = process.env.AXE || ["/tmp/axe/node_modules/axe-core/axe.min.js", path.join(ROOT, "node_modules/axe-core/axe.min.js")].find((p) => fs.existsSync(p));
const PACK = fx.load("market-a"), SNAP = PACK.entries["https://api.maplefm.gg/data/snap"], AT = PACK.at;
// a made-up 7-day file: 800 spots, FM3 ch 7 never read at any hour, FM12 ch 2 read on 2 of 7 days
function covhours() {
  const spots = {};
  for (let r = 1; r <= 20; r++) for (let c = 1; c <= 40; c++) spots[r + "|" + c] = { m: Array(24).fill(r === 3 && c === 7 ? 7 : r === 12 && c === 2 ? 5 : 1), e: Array(24).fill(r === 3 ? 9 : 4) };
  return JSON.stringify({ v: 1, updated: Math.floor(AT / 1000), days: ["d1", "d2", "d3", "d4", "d5", "d6", "d7"], hours: Array(24).fill(1), spots, gaps: [] });
}
async function routes(c, o = {}) {
  const snapAsked = []; c.snapAsked = snapAsked;
  await c.route(/raw\.githubusercontent\.com|api\.maplefm\.gg|classicrank\.com|ko-fi\.com|discord\.gg|fonts\.g/, (r) => {
    const u = r.request().url();
    if (/\/data\/covhours\.json/.test(u)) return o.noHours ? r.fulfill({ status: 404, body: "nf" }) : r.fulfill({ status: 200, contentType: "application/json", body: covhours(), headers: { "access-control-allow-origin": "*" } });
    if (/api\.maplefm\.gg\/data\/snap(\?|$)/.test(u)) { snapAsked.push(u); return o.noSnap ? r.fulfill({ status: 503, body: "down" }) : r.fulfill({ status: 200, contentType: "application/json", body: fx.body(PACK, SNAP), headers: { "access-control-allow-origin": "*" } }); }
    return r.fulfill({ status: 404, contentType: "application/json", body: "{}", headers: { "access-control-allow-origin": "*" } });
  });
}
async function axe(p, name) {
  if (!AXE) { ok(name + ": axe-core", true, "SKIPPED, axe-core not installed (set AXE=)"); return; }
  await p.addScriptTag({ path: AXE });
  const v = await p.evaluate(async () => (await window.axe.run(document, { resultTypes: ["violations"] })).violations.filter((x) => x.impact === "serious" || x.impact === "critical").map((x) => x.id + "(" + x.nodes.length + ")"));
  ok(name + ": axe-core, no serious or critical findings", !v.length, v.join(", "));
}
srv.listen(PORT, async () => {
  const b = await pw.chromium.launch();
  const sizes = [["computer", { viewport: { width: 1440, height: 900 } }], ["phone", { ...pw.devices["iPhone 13"] }]];
  for (const [dn, o] of sizes) for (const scheme of ["light", "dark"]) {
    const tag = `${dn} ${scheme}`;
    const c = await b.newContext({ ...o, colorScheme: scheme }); await routes(c);
    const p = await c.newPage(); const errs = []; p.on("pageerror", (e) => { if (!/Transition was aborted|ViewTransition/.test(e.message)) errs.push(e.message); });   // the page fade cut short is not an error (same rule as pages-ux)
    await p.clock.setFixedTime(AT + 60e3);
    // ---------------- Help
    await p.goto(U("/help/")); await p.waitForTimeout(300);
    const h = await p.evaluate(() => ({ groups: [...document.querySelectorAll(".hg")].filter((g) => !g.hidden).map((g) => g.querySelector("h2").textContent), rows: [...document.querySelectorAll(".hg li")].filter((l) => !l.hidden).length,
      over: document.documentElement.scrollWidth - innerWidth, minH: Math.min(...[...document.querySelectorAll(".hg li:not([hidden]) a")].map((a) => a.getBoundingClientRect().height)),
      foot: !!document.querySelector('footer a[href="/help/"]'), crumbs: (document.querySelector(".crumbs") || {}).textContent || "" }));
    ok(`${tag} help: three groups, 14 rows`, h.groups.join() === "Prices,Tools,About Club FM" && h.rows === 14, JSON.stringify(h.groups) + " " + h.rows);
    ok(`${tag} help: no sideways scroll`, h.over <= 0, h.over + "px");
    ok(`${tag} help: rows are at least 44 px tall`, h.minH >= 44, h.minH + "px");
    ok(`${tag} help: footer links to Help, page says where it sits`, h.foot && /Club FM.*Help/.test(h.crumbs), h.crumbs);
    const hl0 = await p.evaluate(() => history.length);
    await p.fill("#hq", "banned");
    const s1 = await p.evaluate(() => ({ rows: [...document.querySelectorAll(".hg li")].filter((l) => !l.hidden).map((l) => l.querySelector("b").textContent), url: location.search, hl: history.length }));
    ok(`${tag} help: search finds the scanner safety answers`, s1.rows.includes("Can I get banned for scanning?") && s1.rows.length <= 4, s1.rows.join(" | "));
    ok(`${tag} help: the address follows the search without new Back steps`, s1.url === "?q=banned" && s1.hl === hl0, s1.url + " " + s1.hl + "/" + hl0);
    await p.fill("#hq", "qwertyzz");
    const s2 = await p.evaluate(() => ({ none: !document.getElementById("none").hidden, discord: !!document.querySelector("#none a[href*='discord']"), groups: [...document.querySelectorAll(".hg")].filter((g) => !g.hidden).length }));
    ok(`${tag} help: nothing found says so and offers the Discord`, s2.none && s2.discord && s2.groups === 0, JSON.stringify(s2));
    await p.fill("#hq", "shortcuts"); await p.press("#hq", "Enter"); await p.waitForURL(/shortcuts\.html/);
    ok(`${tag} help: Enter opens the first match`, /shortcuts\.html$/.test(p.url()), p.url());
    await p.goBack(); await p.waitForTimeout(300);
    const s3 = await p.evaluate(() => ({ q: document.getElementById("hq").value, rows: [...document.querySelectorAll(".hg li")].filter((l) => !l.hidden).length, url: location.search }));
    ok(`${tag} help: Back returns to the same search`, s3.q === "shortcuts" && s3.rows >= 1 && s3.rows < 14 && s3.url === "?q=shortcuts", JSON.stringify(s3));
    await p.goto(U("/help/?q=discord")); await p.waitForTimeout(200);
    const s4 = await p.evaluate(() => [...document.querySelectorAll(".hg li")].filter((l) => !l.hidden).map((l) => l.querySelector("b").textContent));
    ok(`${tag} help: a link with ?q= opens already searched`, s4.includes("/price in Discord") && s4.includes("Ask a question"), s4.join(" | "));
    if (dn === "computer" && scheme === "light") {
      await p.goto(U("/help/")); await p.waitForTimeout(200);
      const links = await p.evaluate(() => [...document.querySelectorAll(".hg a")].map((a) => a.getAttribute("href")));
      const bad = [];
      for (const l of links) {
        if (/^https?:/.test(l)) continue;
        const [pth, hash] = l.split("#"); let f = path.join(ROOT, pth); if (pth.endsWith("/")) f = path.join(f, "index.html");
        if (!fs.existsSync(f)) { bad.push(l); continue; }
        if (hash && !new RegExp(`id="${hash}"`).test(fs.readFileSync(f, "utf8"))) bad.push(l);
      }
      ok("help: every row leads to a page and place that exist", !bad.length && links.length === 24, bad.join(", ") + " (" + links.length + " rows)");
    }
    await p.goto(U("/help/")); await axe(p, `${tag} help`);
    // ---------------- Earn
    await p.goto(U("/contribute.html")); await p.waitForTimeout(800);
    const e1 = await p.evaluate(() => { const w = document.getElementById("where"), s = document.getElementById("setup"); let n = s.nextElementSibling; while (n && n.tagName !== "SECTION") n = n.nextElementSibling;
      return { after: n === w, chips: document.querySelectorAll("#wh-hr span").length, hot: document.querySelectorAll("#wh-hr span.hot").length, first: (document.querySelector("#wh-hr span") || {}).textContent, bars: document.querySelectorAll("#wh-hrs i").length, now: document.querySelectorAll("#wh-hrs i.now").length,
        mapOpen: document.getElementById("wh-mapbox").open, over: document.documentElement.scrollWidth - innerWidth }; });
    ok(`${tag} earn: Where to scan now comes right after the setup steps`, e1.after);
    ok(`${tag} earn: most needed this hour lists the never-read spot first`, e1.chips >= 2 && e1.hot >= 1 && /^FM3 ch 7 · 9 shops/.test(e1.first), JSON.stringify(e1));
    ok(`${tag} earn: gaps by hour has 24 bars, one marked now`, e1.bars === 24 && e1.now === 1);
    ok(`${tag} earn: no sideways scroll`, e1.over <= 0, e1.over + "px");
    if (dn === "phone") {
      ok(`${tag} earn: the map is closed on a phone`, !e1.mapOpen);
      await p.locator("#wh-mapbox").scrollIntoViewIfNeeded(); await p.waitForTimeout(400);
      ok(`${tag} earn: nothing big is fetched until the map is opened`, c.snapAsked.length === 0, c.snapAsked.join());
      const sum = await p.locator("#wh-mapbox > summary").boundingBox();
      ok(`${tag} earn: the map's row is easy to tap`, sum && sum.height >= 44, sum && sum.height + "px");
      await p.locator("#wh-mapbox > summary").tap();
    } else ok(`${tag} earn: the map is open on a computer`, e1.mapOpen);
    await p.locator("#wh-grid").scrollIntoViewIfNeeded();
    await p.waitForFunction(() => document.querySelectorAll("#wh-grid .c").length === 800, null, { timeout: 30000 }).catch(() => {});
    const e2 = await p.evaluate(() => ({ cells: document.querySelectorAll("#wh-grid .c").length, warm: document.querySelectorAll("#wh-grid .c:not(.c0)").length, sub: document.getElementById("wh-mapsub").textContent, cold: document.querySelectorAll("#wh-cold span").length,
      over: document.documentElement.scrollWidth - innerWidth, grid: document.getElementById("wh-grid").getBoundingClientRect().width, card: document.getElementById("where").getBoundingClientRect().width }));
    ok(`${tag} earn: the map draws 800 spots and says how many were read`, e2.cells === 800 && e2.warm > 0 && new RegExp("Windia: " + e2.warm + " of 800").test(e2.sub), e2.sub);
    ok(`${tag} earn: cold rooms listed`, e2.cold > 0 && e2.cold <= 40, e2.cold);
    ok(`${tag} earn: the open map fits the screen`, e2.over <= 0 && e2.grid <= e2.card, JSON.stringify(e2));
    ok(`${tag} earn: the board was fetched once`, c.snapAsked.length === 1, c.snapAsked.length);
    await axe(p, `${tag} earn`);
    // old addresses on Earn still land where they did
    if (scheme === "light") for (const h of ["setup", "crew", "pay", "safety", "update", "wall", "where"]) {
      await p.goto(U("/contribute.html#" + h)); await p.waitForTimeout(300);
      const there = await p.evaluate((h) => { const t = document.getElementById(h === "crew" ? "mine" : h); if (!t) return false; if (h === "crew") return true; const b = t.getBoundingClientRect(); return b.top >= -2 && b.top < innerHeight - 40; }, h);
      ok(`${tag} earn: #${h} still lands on screen`, there);
      if (/^(pay|safety|update|wall)$/.test(h)) ok(`${tag} earn: #${h} opens its fold`, await p.evaluate((h) => document.getElementById(h).open, h));
    }
    ok(`${tag}: no script errors`, !errs.length, errs.join(" | "));
    await c.close();
  }
  // failures: the 7-day file missing, the board down
  {
    const c = await b.newContext({ viewport: { width: 1440, height: 900 } }); await routes(c, { noHours: true, noSnap: true });
    const p = await c.newPage(); const errs = []; p.on("pageerror", (e) => { if (!/Transition was aborted|ViewTransition/.test(e.message)) errs.push(e.message); });   // the page fade cut short is not an error (same rule as pages-ux)
    await p.goto(U("/contribute.html#where")); await p.waitForTimeout(1500);
    const f = await p.evaluate(() => ({ hr: document.getElementById("wh-hr").textContent, hrsHidden: document.getElementById("wh-hrsbox").hidden, sub: document.getElementById("wh-mapsub").textContent, retry: !!document.querySelector("#wh-mapsub button"), cells: document.querySelectorAll("#wh-grid .c").length }));
    ok("failure: the 7-day file missing says so and hides Gaps by hour", /Not available/.test(f.hr) && f.hrsHidden, JSON.stringify(f));
    ok("failure: the board down says so, offers Try again, draws no made-up map", /couldn't load/.test(f.sub) && f.retry && f.cells === 0, f.sub);
    await routes(c); await p.locator("#wh-mapsub button").click();
    await p.waitForFunction(() => document.querySelectorAll("#wh-grid .c").length === 800, null, { timeout: 30000 }).catch(() => {});
    ok("failure: Try again draws the map once the board is back", await p.evaluate(() => document.querySelectorAll("#wh-grid .c").length) === 800);
    ok("failure: no script errors", !errs.length, errs.join(" | "));
    await c.close();
  }
  // the map's reader against the price list's own decoder, on the recorded board
  {
    const c = await b.newContext({ viewport: { width: 1280, height: 800 } }); await fx.use(c, { index: PACK });
    await c.route(/maplestory\.io|^https:\/\/maplefm\.gg\/(?!data\/|i\/missing|download\/version)/, (r) => r.fulfill({ status: 404, body: "" }));
    await c.route(/\/__snap$/, (r) => r.fulfill({ status: 200, contentType: "application/json", body: fx.body(PACK, SNAP) }));
    const p = await c.newPage(); await p.clock.setFixedTime(AT + 60e3);
    await p.goto(U("/")); await p.waitForFunction(() => window.fmSnapDec, null, { timeout: 30000 });
    await p.addScriptTag({ url: "/assets/scanwhere.js" });
    const r = await p.evaluate(async () => {
      const j = await (await fetch("/__snap")).json(), mine = window.fmWhereLastRead(JSON.parse(JSON.stringify(j)));
      const L = window.fmSnapDec(j).L, ref = {};
      L.forEach((l) => { if (l.chat || !l.r || !l.c) return; const m = /^FM(\d+)$/.exec(l.r); if (!m) return; const k = +m[1] + "|" + l.c; if (!ref[k] || l.t > ref[k]) ref[k] = l.t; });
      const ks = new Set([...Object.keys(ref), ...Object.keys(mine)]); let diff = 0; ks.forEach((k) => { if (ref[k] !== mine[k]) diff++; });
      return { spots: Object.keys(ref).length, diff };
    });
    ok("the map reads the board exactly like the price list", r.spots > 50 && r.diff === 0, JSON.stringify(r));
    // a planted fault: reading time the wrong way round must be caught by the same comparison
    const planted = await p.evaluate(async () => {
      const j = await (await fetch("/__snap")).json(), j2 = JSON.parse(JSON.stringify(j)); j2.T += 3600e3;
      const mine = window.fmWhereLastRead(j2), L = window.fmSnapDec(j).L, ref = {};
      L.forEach((l) => { if (l.chat || !l.r || !l.c) return; const m = /^FM(\d+)$/.exec(l.r); if (!m) return; const k = +m[1] + "|" + l.c; if (!ref[k] || l.t > ref[k]) ref[k] = l.t; });
      return Object.keys(ref).filter((k) => ref[k] !== mine[k]).length;
    });
    ok("planted fault (times shifted an hour) is caught by that comparison", planted > 0, planted + " spots differ");
    await c.close();
  }
  await b.close(); srv.close();
  console.log(log.join("\n"));
  const bad = log.filter((l) => l.startsWith("FAIL")).length;
  console.log(bad ? `FAIL ${bad} of ${log.length}` : `ok all ${log.length}`);
  process.exitCode = bad ? 1 : 0;
});

// One Help page (/help/) and "Where to scan now" on Earn (CF-039 F1c and F1d, Dec 22 2026, review branch).
// Checks what a visitor does there on a computer and a phone, light and dark, offline:
//   Help: three groups, search filters as you type (also ?q=), nothing found offers the Discord, Enter opens the first
//         row, Back comes back to the same search, every row leads to a page that exists, the footer links to Help.
//   Earn: the new section sits right after the setup steps; cold rooms first (they pay the bounty), from the small
//         covnow.json; "Usually missed at this hour" and "Gaps by hour" from the 7-day file (Windia only, so a Zenith
//         player is told so); the big board is never fetched for Windia, and for Zenith only on a tap; the map opens on
//         computers, stays closed on phones, a tap on a square says when it was read; it fits at 320 px; links land
//         below the pinned bar; failures say so and offer Try again; every old address on Earn still lands.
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
function covnow(o = {}) {
  const last = {}, base = Math.floor((AT - 2 * 3600e3) / 1000);
  for (let r = 1; r <= 20; r++) for (let c = 1; c <= 40; c++) if (r !== 3) last[r + "|" + c] = base;
  last["12|2"] = Math.floor((AT - 30 * 3600e3) / 1000);
  return JSON.stringify({ v: 1, world: "Windia", asof: base, last });
}
function covhours() {
  const spots = {};
  for (let r = 1; r <= 20; r++) for (let c = 1; c <= 40; c++) spots[r + "|" + c] = { m: Array(24).fill(r === 3 && c === 7 ? 7 : r === 12 && c === 2 ? 5 : 1), e: Array(24).fill(r === 3 ? 9 : 4) };
  return JSON.stringify({ v: 1, updated: Math.floor(AT / 1000), days: ["d1", "d2", "d3", "d4", "d5", "d6", "d7"], hours: Array(24).fill(1), spots, gaps: [] });
}
async function routes(c, o = {}) {
  const snapAsked = []; c.snapAsked = snapAsked;
  await c.route(/raw\.githubusercontent\.com|api\.maplefm\.gg|classicrank\.com|ko-fi\.com|discord\.gg|fonts\.g/, (r) => {
    const u = r.request().url();
    if (/\/data\/covnow\.json/.test(u)) return o.noNow ? r.fulfill({ status: 404, body: "nf" }) : r.fulfill({ status: 200, contentType: "application/json", body: covnow(), headers: { "access-control-allow-origin": "*" } });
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
    ok(`${tag} help: three groups, 15 rows`, h.groups.join() === "Prices,Tools,About Club FM" && h.rows === 15, JSON.stringify(h.groups) + " " + h.rows);
    ok(`${tag} help: no sideways scroll`, h.over <= 0, h.over + "px");
    ok(`${tag} help: rows are at least 44 px tall`, h.minH >= 44, h.minH + "px");
    ok(`${tag} help: footer links to Help, page says where it sits`, h.foot && /Club FM.*Help/.test(h.crumbs), h.crumbs);
    const hl0 = await p.evaluate(() => history.length);
    await p.fill("#hq", "banned");
    const s1 = await p.evaluate(() => ({ rows: [...document.querySelectorAll(".hg li")].filter((l) => !l.hidden).map((l) => l.querySelector("b").textContent), url: location.search, hl: history.length }));
    ok(`${tag} help: search finds the scanner safety answers`, s1.rows.includes("Is scanning safe?") && s1.rows.length <= 4, s1.rows.join(" | "));
    ok(`${tag} help: the address follows the search without new Back steps`, s1.url === "?q=banned" && s1.hl === hl0, s1.url + " " + s1.hl + "/" + hl0);
    await p.fill("#hq", "qwertyzz");
    const s2 = await p.evaluate(() => ({ none: !document.getElementById("none").hidden, discord: !!document.querySelector("#none a[href*='discord']"), groups: [...document.querySelectorAll(".hg")].filter((g) => !g.hidden).length }));
    ok(`${tag} help: nothing found says so and offers the Discord`, s2.none && s2.discord && s2.groups === 0, JSON.stringify(s2));
    ok(`${tag} help: the menu has no second search box here`, await p.evaluate(() => !document.querySelector(".sitenav .sn-search")));
    const pl = await p.evaluate(() => { const a = document.getElementById("hpl"), r = a.getBoundingClientRect(); return { href: a.getAttribute("href"), text: a.textContent, h: r.height, shown: r.width > 0 }; });
    ok(`${tag} help: the same box offers the site search for what was typed`, pl.href === "/?q=qwertyzz" && pl.text === "Search the site for “qwertyzz”" && pl.shown && pl.h >= 24, JSON.stringify(pl));
    // an iPhone draws no clear mark: the word Clear does it, and the browser's own mark is hidden
    const cl = await p.evaluate(() => { const b = document.querySelector(".hs .fmclr"), r = b.getBoundingClientRect(); return { shown: getComputedStyle(b).display !== "none" && r.width >= 24 && r.height >= 24, text: b.textContent, mark: [...document.styleSheets].some((ss) => { try { return [...ss.cssRules].some((r) => /\.fmq input::-webkit-search-cancel-button/.test(r.selectorText || "") && r.style.display === "none"); } catch (e) { return false; } }) ? "none" : "shown" }; });
    ok(`${tag} help: a Clear word at the end of the box, the browser's mark hidden`, cl.shown && cl.text === "Clear" && cl.mark === "none", JSON.stringify(cl));
    await p.click(".hs .fmclr");
    const cl2 = await p.evaluate(() => ({ q: document.getElementById("hq").value, focus: document.activeElement.id, hid: getComputedStyle(document.querySelector(".hs .fmclr")).display === "none", rows: [...document.querySelectorAll(".hg li")].filter((l) => !l.hidden).length }));
    ok(`${tag} help: Clear empties the box, keeps the cursor there and shows every answer again`, cl2.q === "" && cl2.focus === "hq" && cl2.hid && cl2.rows >= 14, JSON.stringify(cl2));
    await p.fill("#hq", "x".repeat(300)); await p.waitForTimeout(100);
    ok(`${tag} help: a very long word doesn't make the page slide sideways`, await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
    if (scheme === "light") {
      // no help answer: Enter opens the site's own search (items with prices, quests, maps, monsters) with the words in it
      for (const [w, want] of [["roger's apple", /^\/quest\//], ["orange mushroom", /^\/monster\//], ["henesys", /^\/map\//]]) {
        await p.fill("#hq", w); await p.press("#hq", "Enter");
        await p.waitForFunction(() => { const d = document.querySelector("dialog.ss-dlg"); return d && d.open && document.querySelectorAll("#ss-list a").length > 0; }, null, { timeout: 8000 }).catch(() => {});
        const ss = await p.evaluate(() => { const d = document.querySelector("dialog.ss-dlg"); return { open: !!(d && d.open), box: (document.getElementById("ss-q") || {}).value, first: [...document.querySelectorAll("#ss-list a")].map((a) => a.getAttribute("href")), path: location.pathname }; });
        ok(`${tag} help: "${w}" + Enter opens the site search with it, which offers ${want.source.replace(/\\/g, "")}`, ss.open && ss.box === w && ss.path === "/help/" && ss.first.some((t) => want.test(t)), JSON.stringify(ss));
        // the site search box is a search field: the first Escape empties it, the second closes the window
        await p.keyboard.press("Escape"); await p.keyboard.press("Escape"); await p.waitForTimeout(150);
      }
      await p.goto(U("/help/")); await p.waitForTimeout(200);
    }
    await p.fill("#hq", "shortcuts"); await p.press("#hq", "Enter"); await p.waitForURL(/shortcuts\.html/);
    ok(`${tag} help: Enter opens the first match`, /shortcuts\.html$/.test(p.url()), p.url());
    await p.goBack(); await p.waitForTimeout(300);
    const s3 = await p.evaluate(() => ({ q: document.getElementById("hq").value, rows: [...document.querySelectorAll(".hg li")].filter((l) => !l.hidden).length, url: location.search }));
    ok(`${tag} help: Back returns to the same search`, s3.q === "shortcuts" && s3.rows >= 1 && s3.rows < 15 && s3.url === "?q=shortcuts", JSON.stringify(s3));
    if (dn === "computer" && scheme === "light") {
      const qs = { "is it safe": "Is scanning safe?", "payout": "How pay works", "when do i get paid": "How pay works", "install": "How to scan and earn", "sign in": "How to scan and earn", "wrong price": "Report a wrong price", "delete my account": "What we collect", "what does typical mean": "How to read the price list", "how does it work": "How prices work", "who made this": "Who runs it", "cancel": "Supporting on Ko-fi", "member": "Mega Deals", "mega deals": "Mega Deals", "alerts": "Deal alerts in Discord", "membership": "Supporting on Ko-fi", "digest": "Your watchlist by Discord message", "weekly dm": "Your watchlist by Discord message", "twich": "!price on Twitch" };
      const miss = [];
      for (const [w, want] of Object.entries(qs)) { await p.fill("#hq", w); const got = await p.evaluate(() => [...document.querySelectorAll(".hg li")].filter((l) => !l.hidden).map((l) => l.querySelector("b").textContent)); if (!got.includes(want)) miss.push(w + " -> " + got.slice(0, 3).join("/")); }
      ok("help: plain questions and a typo find their answer", !miss.length, miss.join("; "));
      await p.fill("#hq", "where to scan"); await p.press("#hq", "Enter"); await p.waitForTimeout(500);
      ok("help: Enter opens the row whose title matches", /contribute\.html#where$/.test(p.url()), p.url());
      for (const [qq, want] of [["how do i scan", /guides\/scan-and-earn\/$/], ["is scanning safe", /contribute\.html#safety$/], ["mega deals", /contribute\.html#ladder$/]]) {
        await p.goto(U("/help/?q=" + encodeURIComponent(qq))); await p.waitForTimeout(200);
        const m = await p.evaluate(() => { const vis = [...document.querySelectorAll(".hg:not([hidden]) li:not([hidden])")].sort((a, b) => a.getBoundingClientRect().top - b.getBoundingClientRect().top || a.getBoundingClientRect().left - b.getBoundingClientRect().left); const e = document.querySelector("li.enter"); return { first: vis[0] === e, marked: document.querySelectorAll("li.enter").length, mark: e ? getComputedStyle(e.querySelector("b"), "::after").content : "" }; });
        ok(`help: "${qq}": the row Enter opens is shown first and marked`, m.first && m.marked === 1 && /Enter/.test(m.mark), JSON.stringify(m));
        await p.press("#hq", "Enter"); await p.waitForTimeout(500);
        ok(`help: "${qq}" + Enter opens the right page`, want.test(p.url()), p.url());
      }
      await p.goto(U("/help/")); await p.waitForTimeout(200);
      await p.fill("#hq", "how do i scan"); await p.waitForTimeout(150); await p.keyboard.press("Tab");
      const tab1 = await p.evaluate(() => document.activeElement.className); await p.keyboard.press("Tab");
      const tabbed = await p.evaluate(() => (document.activeElement.querySelector("b") || {}).textContent || document.activeElement.textContent);
      ok("help: after a search, Tab goes to Clear, then to the first row shown", tab1 === "fmclr" && tabbed === "How to scan and earn", tab1 + " / " + tabbed);
      const said = await p.textContent("#hcount");
      ok("help: the page says how many were found and what Enter opens", /^\d+ answers? found\. Enter opens How to scan and earn$/.test(said), said);
      await p.fill("#hq", ""); await p.waitForTimeout(150);
      ok("help: clearing the search puts every row back in its first place", await p.evaluate(() => [...document.querySelectorAll("#groups > .hg > h2")].map((h) => h.textContent).join() === "Prices,Tools,About Club FM,Inside the help pages" && document.querySelector(".hg li b").textContent === "How prices work"));
      await p.goto(U("/help/")); await p.waitForTimeout(200);
      ok("help: no row is marked before typing", await p.evaluate(() => !document.querySelector("li.enter")));
      await p.goto(U("/help/")); await p.waitForTimeout(200);
      await p.fill("#hq", ""); const before = p.url(); await p.press("#hq", "Enter"); await p.waitForTimeout(300);
      ok("help: Enter in the empty box goes nowhere", p.url() === before, p.url());
    }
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
      ok("help: every row leads to a page and place that exist", !bad.length && links.length === 29, bad.join(", ") + " (" + links.length + " rows)");
    }
    await p.goto(U("/help/")); await axe(p, `${tag} help`);
    // ---------------- Earn
    await p.goto(U("/contribute.html")); await p.waitForTimeout(800);
    const e1 = await p.evaluate(() => { const w = document.getElementById("where"), s = document.getElementById("setup"); let n = s.nextElementSibling; while (n && n.tagName !== "SECTION") n = n.nextElementSibling;
      const hs = [...w.querySelectorAll("h3")].map((h) => h.firstChild.textContent.trim());
      return { after: n === w, hs, cold: [...document.querySelectorAll("#wh-cold span")].filter((x) => x.offsetParent).map((x) => x.textContent), hr: [...document.querySelectorAll("#wh-hr span")].filter((x) => x.offsetParent).map((x) => x.textContent),
        bars: document.querySelectorAll("#wh-hrs i").length, now: document.querySelectorAll("#wh-hrs i.now").length, mapOpen: document.getElementById("wh-mapbox").open, over: document.documentElement.scrollWidth - innerWidth }; });
    ok(`${tag} earn: Where to scan now comes right after the setup steps`, e1.after);
    if (scheme === "light") { const md = await p.evaluate(() => (document.getElementById("ladder") || {}).textContent || ""); ok(`${tag} earn: Mega Deals part lists the three ways (approved CF-018 wording)`, /Catch 50,000 sales with the free scanner/.test(md) && /Tiger tier or higher, while it runs/.test(md) && /\$100 of Ko-fi support in total, kept for good/.test(md) && /10 to 25 minutes later/.test(md)); }
    ok(`${tag} earn: cold rooms come first, then usually missed`, e1.hs.join() === "Cold rooms,Usually missed at this hour", e1.hs.join());
    ok(`${tag} earn: cold rooms list the room nobody walks and the day-old spot`, e1.cold[0] === "FM3 · every channel" && e1.cold.some((x) => /^FM12 ch 2 · 1d ago/.test(x)), e1.cold.slice(0, 3).join(" | "));
    ok(`${tag} earn: usually missed keeps the ~ average`, e1.hr.length >= 2 && /^FM3 ch 7 · ~9 shops/.test(e1.hr[0]) && e1.hr.length <= (dn === "phone" ? 6 : 12), e1.hr.slice(0, 2).join(" | "));
    ok(`${tag} earn: gaps by hour has 24 bars, one marked now`, e1.bars === 24 && e1.now === 1);
    // owner v15: show how old the information is, keep the 30-minute delay, promise the bounty only while it pays
    const ag = await p.evaluate(() => ({ age: document.getElementById("wh-age").textContent, hr: document.getElementById("wh-hrage").textContent, bounty: !document.getElementById("wh-bounty").hidden && getComputedStyle(document.getElementById("wh-bounty")).visibility === "visible" }));
    ok(`${tag} earn: says how old the information is, and that read times show 30 minutes late`, /^As of \d{1,2}:\d\d [AP]M Eastern\. Read times show at least 30 minutes late\.$/.test(ag.age) && /^Updated 1m ago\.$/.test(ag.hr), JSON.stringify(ag));
    ok(`${tag} earn: the cold-room bounty is named while the pay settings pay it`, ag.bounty, JSON.stringify(ag));
    ok(`${tag} earn: no sideways scroll`, e1.over <= 0, e1.over + "px");
    ok(`${tag} earn: the map stays closed until asked for`, e1.mapOpen === false);
    const sum = await p.locator("#wh-mapbox > summary").boundingBox(); ok(`${tag} earn: the map's row is easy to tap`, sum && sum.height >= 44, sum && sum.height + "px");
    if (dn === "phone") await p.locator("#wh-mapbox > summary").tap(); else await p.locator("#wh-mapbox > summary").click();
    await p.waitForTimeout(300);
    const e2 = await p.evaluate(() => ({ cells: document.querySelectorAll("#wh-grid .c").length, warm: document.querySelectorAll("#wh-grid .c:not(.c0)").length, sub: document.getElementById("wh-mapsub").textContent,
      over: document.documentElement.scrollWidth - innerWidth, grid: document.getElementById("wh-grid").getBoundingClientRect().width, wrap: document.querySelector("#where .covwrap").getBoundingClientRect().width }));
    ok(`${tag} earn: the map draws 800 spots and says how many were read`, e2.cells === 800 && e2.warm === 759 && /Windia: 759 of 800/.test(e2.sub), e2.sub);
    ok(`${tag} earn: the open map fits the screen`, e2.over <= 0 && e2.grid <= e2.wrap + 0.5, JSON.stringify(e2));
    await p.locator("#wh-grid .c").nth(2 * 20 + 2).click(); await p.waitForTimeout(100);
    ok(`${tag} earn: a tap on a square says when it was read`, /Free Market 3, channel 3: not read/.test(await p.textContent("#wh-tip")), await p.textContent("#wh-tip"));
    ok(`${tag} earn: the map lets screen readers pass the arrow keys`, await p.evaluate(() => document.getElementById("wh-grid").getAttribute("role") === "application"));
    if (dn === "computer") { await p.locator("#wh-grid").focus(); await p.keyboard.press("ArrowDown"); await p.keyboard.press("ArrowRight");
      ok(`${tag} earn: arrow keys pick a square and say when it was read`, /Free Market 4, channel 4/.test(await p.textContent("#wh-tip")), await p.textContent("#wh-tip")); }
    const tipAbove = await p.evaluate(() => document.getElementById("wh-tip").getBoundingClientRect().bottom <= document.getElementById("wh-grid").getBoundingClientRect().top + 1);
    ok(`${tag} earn: the answer shows above the map`, tipAbove);
    await p.goto(U("/contribute.html#where-map")); await p.waitForTimeout(1200);
    ok(`${tag} earn: a link to the map uses the small file, not the board`, c.snapAsked.length === 0 && await p.evaluate(() => document.querySelectorAll("#wh-grid .c").length) === 800, c.snapAsked.join());
    ok(`${tag} earn: the big board was never fetched (Windia)`, c.snapAsked.length === 0, c.snapAsked.join());
    await axe(p, `${tag} earn`);
    // old addresses on Earn still land where they did
    if (scheme === "light") for (const h of ["setup", "crew", "pay", "safety", "update", "wall", "where", "ladder", "earn", "download", "gatherer"]) {
      await p.goto(U("/contribute.html#" + h)); await p.waitForTimeout(300);
      const there = await p.evaluate((h) => { const t = document.getElementById({ crew: "mine", earn: "setup", download: "s2", gatherer: "setup" }[h] || h); if (!t) return false; if (h === "crew") return true; const b = t.getBoundingClientRect(), bar = document.querySelector(".sitenav.sn-pin"), bb = bar ? bar.getBoundingClientRect().bottom : 0; return b.top >= bb - 2 && b.top < innerHeight - 40; }, h);
      ok(`${tag} earn: #${h} still lands on screen, below the top bar`, there);
      if (/^(pay|safety|update|wall)$/.test(h)) ok(`${tag} earn: #${h} opens its fold`, await p.evaluate((h) => document.getElementById(h).open, h));
    }
    ok(`${tag}: no script errors`, !errs.length, errs.join(" | "));
    await c.close();
  }
  // failures and Zenith: the small file missing and the board down, then back; a Zenith player; 320 px wide
  {
    const c = await b.newContext({ viewport: { width: 1440, height: 900 } }); await routes(c, { noHours: true, noSnap: true, noNow: true });
    const p = await c.newPage(); const errs = []; p.on("pageerror", (e) => { if (!/Transition was aborted|ViewTransition/.test(e.message)) errs.push(e.message); });
    await p.goto(U("/contribute.html#where")); await p.waitForTimeout(1200);
    const f0 = await p.evaluate(() => ({ hr: document.getElementById("wh-hr").textContent, hrsHidden: document.getElementById("wh-hrsbox").hidden, btn: (document.querySelector("#wh-cold button") || {}).textContent }));
    ok("failure: the 7-day file missing says so and hides Gaps by hour", /Not available/.test(f0.hr) && f0.hrsHidden, JSON.stringify(f0));
    // H10: a message gets the list's whole width and wraps instead of running out of a pill
    for (const w of [1440, 360]) {
      await p.setViewportSize({ width: w, height: 900 }); await p.waitForTimeout(100);
      const mw = await p.evaluate(() => { const m = document.querySelector("#wh-hr .msg"), l = document.getElementById("wh-hr"); return { full: Math.abs(m.getBoundingClientRect().width - l.getBoundingClientRect().width) < 2, fits: m.scrollWidth <= m.clientWidth + 1 && m.getBoundingClientRect().right <= innerWidth, over: document.documentElement.scrollWidth - innerWidth, age: document.getElementById("wh-age").hidden }; });
      ok(`messages at ${w} px: full width, wrapped, nothing off screen; no empty age line before there is data`, mw.full && mw.fits && mw.over <= 0 && mw.age, JSON.stringify(mw));
    }
    await p.setViewportSize({ width: 1440, height: 900 });
    ok("failure: without the small file, cold rooms are one tap away and nothing big loads by itself", f0.btn === "Show Windia's cold rooms" && c.snapAsked.length === 0, f0.btn + " " + c.snapAsked.length);
    await p.locator("#wh-cold button").click(); await p.waitForTimeout(1500);
    const f1 = await p.evaluate(() => ({ txt: document.getElementById("wh-cold").textContent, btn: (document.querySelector("#wh-cold button") || {}).textContent, cells: document.querySelectorAll("#wh-grid .c").length }));
    ok("failure: the board down says so, offers Try again, draws no made-up map", /couldn't load/.test(f1.txt) && f1.btn === "Try again" && f1.cells === 0, JSON.stringify(f1));
    const k1 = await p.evaluate(() => ({ focus: document.activeElement.textContent, say: document.querySelector("#where [role=status]").textContent }));
    ok("keyboard: after a failed load the keyboard is on Try again, and the failure is read out", k1.focus === "Try again" && /couldn't load/.test(k1.say), JSON.stringify(k1));
    await routes(c, { noHours: true, noNow: true }); await p.locator("#wh-cold button").click();
    await p.waitForFunction(() => document.querySelectorAll("#wh-cold span").length > 3, null, { timeout: 30000 }).catch(() => {});
    ok("failure: Try again lists cold rooms once the board is back", await p.evaluate(() => document.querySelectorAll("#wh-cold span").length) > 3);
    await p.waitForTimeout(200);
    const k2 = await p.evaluate(() => ({ inList: document.getElementById("wh-cold").contains(document.activeElement), say: document.querySelector("#where [role=status]").textContent, age: document.getElementById("wh-age").textContent }));
    ok("keyboard: after Try again the keyboard stays in the list and the result is read out", k2.inList && /^\d+ of 800 spots in Windia not read for a day\. As of /.test(k2.say), JSON.stringify(k2));
    // the board's own time sets the age: the fixture board is days old, so it must say so (H5)
    ok("age: from the board, the age is the board's newest read, and old data says it may be out of date", /^As of .*: newer reads haven't arrived, so this may be out of date\. Read times show at least 30 minutes late\.$/.test(k2.age), k2.age);
    const sa = await p.evaluate(() => ({ btn: (document.querySelector("#wh-cold button") || {}).textContent || "", vis: [...document.querySelectorAll("#wh-cold span")].filter((x) => !x.hidden).length }));
    // H9: the read-out counts spots, the same count the map gives
    await p.locator("#wh-mapbox summary").click(); await p.waitForTimeout(300);
    const cnt = await p.evaluate(() => ({ say: document.querySelector("#where [role=status]").textContent, map: document.getElementById("wh-mapsub").textContent }));
    const nCold = +(/^(\d+) of 800/.exec(cnt.say) || [])[1], nRead = +(/(\d+) of 800 spots read/.exec(cnt.map) || [])[1];
    ok("cold rooms: the read-out's count and the map's count add up to every spot", nCold + nRead === 800, JSON.stringify(cnt));
    await p.locator("#wh-mapbox summary").click(); await p.waitForTimeout(100);
    ok("cold rooms: two rows on a computer, then Show N more", /^Show \d+ more$/.test(sa.btn) && sa.vis === 10, JSON.stringify(sa));
    if (sa.btn) { await p.locator("#wh-cold button").click(); ok("cold rooms: Show all shows every one", await p.evaluate(() => [...document.querySelectorAll("#wh-cold span")].every((x) => !x.hidden) && !document.querySelector("#wh-cold button")));
      await p.waitForTimeout(150); const k3 = await p.evaluate(() => ({ inList: document.getElementById("wh-cold").contains(document.activeElement), say: document.querySelector("#where [role=status]").textContent }));
      ok("keyboard: after Show all the keyboard stays in the list and it is read out", k3.inList && /^Showing \d+ more\./.test(k3.say), JSON.stringify(k3)); }
    ok("failure: cold rooms from the board say how old they are too", /^As of .* Read times show at least 30 minutes late\.$/.test(await p.evaluate(() => document.getElementById("wh-age").textContent)));
    ok("failure: no script errors", !errs.length, errs.join(" | "));
    await c.close();
  }
  // H8: landing on Where to scan now from Help on a phone, with the data arriving late, the page doesn't jump (limit 0.1)
  for (const dev of [{ ...pw.devices["iPhone 13"] }, { ...pw.devices["iPhone 13"], viewport: { width: 360, height: 780 } }]) {
    const c = await b.newContext(dev); await routes(c);
    // a realistic file: only 24 spots read, so the cold list fills several rows and its button (the case that jumped)
    const few = JSON.parse(covnow()); few.last = Object.fromEntries(Object.entries(few.last).slice(0, 24));
    await c.route(/covhours/, async (r) => { await new Promise((x) => setTimeout(x, 700)); r.fallback(); });
    await c.route(/covnow/, async (r) => { await new Promise((x) => setTimeout(x, 700)); r.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(few), headers: { "access-control-allow-origin": "*" } }); });
    await c.addInitScript(() => { window.__cls = 0; new PerformanceObserver((l) => l.getEntries().forEach((e) => { if (!e.hadRecentInput) window.__cls += e.value; })).observe({ type: "layout-shift", buffered: true }); });
    const p = await c.newPage(); await p.clock.setFixedTime(AT + 60e3);
    await p.goto(U("/contribute.html#where")); await p.waitForTimeout(3000);
    const cls = await p.evaluate(() => window.__cls);
    ok(`phone ${dev.viewport.width}: landing on Where to scan now, the page jumps less than 0.1 while its data arrives`, cls < 0.1, cls.toFixed(3));
    await c.close();
  }
  // H8 for Zenith: the saved world is known before the section is drawn, so nothing Windia-only appears and goes (5 tries)
  for (const dev of [{ ...pw.devices["iPhone 13"] }, { viewport: { width: 1440, height: 900 } }]) {
    const all = [];
    for (let i = 0; i < 5; i++) {
      const c = await b.newContext(dev); await routes(c);
      await c.addInitScript(() => { try { localStorage.setItem("fm-world", "zenith"); } catch (e) {} window.__cls = 0; new PerformanceObserver((l) => l.getEntries().forEach((e) => { if (!e.hadRecentInput) window.__cls += e.value; })).observe({ type: "layout-shift", buffered: true }); });
      const p = await c.newPage(); await p.goto(U("/contribute.html#where")); await p.waitForTimeout(2000);
      all.push(await p.evaluate(() => window.__cls)); await c.close();
    }
    ok(`Zenith ${dev.viewport.width}: landing on Where to scan now never jumps 0.1 or more (5 tries)`, all.every((x) => x < 0.1), all.map((x) => x.toFixed(3)).join(" "));
  }
  // H12: a Zenith player sees the age line once the rooms are shown, on a phone and a computer
  for (const dev of [{ ...pw.devices["iPhone 13"] }, { viewport: { width: 1440, height: 900 } }]) {
    const c = await b.newContext(dev); await routes(c);
    await c.addInitScript(() => { try { localStorage.setItem("fm-world", "zenith"); } catch (e) {} });
    const p = await c.newPage(); await p.clock.setFixedTime(AT + 60e3); await p.goto(U("/contribute.html#where")); await p.waitForTimeout(800);
    const before = await p.locator("#wh-age").isVisible();
    await p.locator("#wh-cold button").first().click(); await p.waitForTimeout(1500);
    const age = p.locator("#wh-age"); const seen = await age.isVisible(); const box = seen ? await age.boundingBox() : null; const txt = await age.textContent();
    ok(`Zenith ${dev.viewport.width}: no age line before the press, and after it the age line can be seen`, !before && seen && box && box.height > 8 && /^As of /.test(txt), JSON.stringify({ before, seen, box, txt }));
    await c.close();
  }
  // H11: on a phone, "Show N more" really shows every place and the last line
  {
    const c = await b.newContext({ ...pw.devices["iPhone 13"] }); await routes(c);
    const few = JSON.parse(covnow()); few.last = Object.fromEntries(Object.entries(few.last).slice(0, 24));
    await c.route(/covnow/, (r) => r.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(few), headers: { "access-control-allow-origin": "*" } }));
    const p = await c.newPage(); await p.clock.setFixedTime(AT + 60e3); await p.goto(U("/contribute.html#where")); await p.waitForTimeout(1200);
    const btn = await p.evaluate(() => (document.querySelector("#wh-cold button") || {}).textContent || ""); const want = +(/Show (\d+) more/.exec(btn) || [])[1];
    await p.locator("#wh-cold button").click(); await p.waitForTimeout(200);
    const after = await p.evaluate(() => ({ labels: [...document.querySelectorAll("#wh-cold span:not(.msg)")].filter((x) => x.offsetParent).length, last: [...document.querySelectorAll("#wh-cold span.msg")].filter((x) => x.offsetParent).map((x) => x.textContent) }));
    ok("phone 390: Show N more shows every place in the list and the line about the rest", want > 0 && after.labels === 6 + want && after.last.some((t) => /^And \d+ more spots not read for a day/.test(t)), btn + " " + JSON.stringify(after));
    await c.close();
  }
  // the bounty sentence goes when the pay settings stop paying it; a stale file says it may be out of date
  {
    const c = await b.newContext({ viewport: { width: 1440, height: 900 } }); await routes(c);
    await c.route("**/data/pay.json", (r) => r.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ cold_bonus: 0 }) }));
    const p = await c.newPage(); await p.clock.setFixedTime(AT + 5 * 3600e3);
    await p.goto(U("/contribute.html#where")); await p.waitForTimeout(1200);
    const z = await p.evaluate(() => ({ bounty: !document.getElementById("wh-bounty").hidden, note: document.getElementById("wh-bounty").parentNode.textContent, age: document.getElementById("wh-age").textContent }));
    ok("bounty: no cold-room bounty promised when the pay settings set it to 0", !z.bounty, JSON.stringify(z));
    await p.clock.setFixedTime(AT - 3 * 86400e3); await p.reload(); await p.waitForTimeout(1200);
    const fut = await p.evaluate(() => document.getElementById("wh-hrage").textContent);
    ok("age: a device clock behind the file says just now, never a minus", fut === "Updated just now.", fut);
    await p.clock.setFixedTime(AT + 5 * 3600e3); await p.reload(); await p.waitForTimeout(1200);
    z.age = await p.evaluate(() => document.getElementById("wh-age").textContent);
    ok("age: information hours old says it may be out of date", /ago: newer reads haven't arrived, so this may be out of date\./.test(z.age), z.age);
    await c.close();
  }
  {
    { const cn = await b.newContext({ javaScriptEnabled: false }); await routes(cn); const pn = await cn.newPage();
      await pn.goto(U("/help/")); const href = await pn.getAttribute("#hpl", "href");
      await pn.fill("#hq", "steely"); await Promise.all([pn.waitForURL((u) => u.pathname === "/"), pn.press("#hq", "Enter")]);
      ok("help without its script: a plain price list link stays, and the box searches prices", href === "/" && new URL(pn.url()).searchParams.get("q") === "steely", href + " " + pn.url()); await cn.close(); }
    const c = await b.newContext({ ...pw.devices["iPhone 13"] }); await routes(c);
    await c.addInitScript(() => localStorage.setItem("fm-world", "zenith"));
    const p = await c.newPage(); await p.clock.setFixedTime(AT + 60e3);
    await p.goto(U("/contribute.html#where")); await p.waitForTimeout(800);
    const z = await p.evaluate(() => ({ world: document.getElementById("wh-world").textContent, hrHidden: document.getElementById("wh-hr").hidden && document.getElementById("wh-hrh").hidden && document.getElementById("wh-hrnote").hidden, btn: (document.querySelector("#wh-cold button") || {}).textContent }));
    ok("zenith: no Windia spots and no empty heading for a Zenith player", z.world === "Zenith" && z.hrHidden, JSON.stringify(z));
    ok("zenith: cold rooms one tap away, nothing big loaded before", z.btn === "Show Zenith's cold rooms" && c.snapAsked.length === 0);
    await p.locator("#wh-cold button").tap(); await p.waitForFunction(() => document.querySelectorAll("#wh-cold span").length > 3, null, { timeout: 30000 }).catch(() => {});
    ok("zenith: the tap loads Zenith's board once and lists cold rooms", c.snapAsked.length === 1 && /w=zenith/.test(c.snapAsked[0]) && await p.evaluate(() => document.querySelectorAll("#wh-cold span").length) > 3, c.snapAsked.join());
    await c.close();
  }
  for (const w of [320, 344]) {
    const c = await b.newContext({ viewport: { width: w, height: 700 }, isMobile: true, hasTouch: true }); await routes(c);
    const p = await c.newPage(); await p.clock.setFixedTime(AT + 60e3);
    await p.goto(U("/contribute.html#where")); await p.waitForTimeout(600); await p.locator("#wh-mapbox > summary").tap(); await p.waitForTimeout(300);
    const m = await p.evaluate(() => { const cs = [...document.querySelectorAll("#wh-grid .c")], wr = document.querySelector("#where .covwrap").getBoundingClientRect(); return { over: document.documentElement.scrollWidth - innerWidth, right: Math.max(...cs.map((x) => x.getBoundingClientRect().right)), wrap: wr.right, grid: document.getElementById("wh-grid").scrollWidth, wrapW: wr.width }; });
    ok(`${w} px: Earn doesn't slide sideways and the map fits`, m.over <= 0 && m.right <= m.wrap + 0.5 && m.grid <= m.wrapW + 0.5, JSON.stringify(m));
    await p.goto(U("/help/")); await p.waitForTimeout(300);
    ok(`${w} px: Help doesn't slide sideways`, await p.evaluate(() => document.documentElement.scrollWidth - innerWidth) <= 0);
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

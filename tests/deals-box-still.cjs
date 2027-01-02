// The deals box above the board keeps one size (Dec 7 2026, the owner: a new listing filling a line in it shook the
// whole page). Loads the live board with this branch's files as a member (a test key swapped into the served script),
// then feeds the box 0, 1, 2, 3, 5 and 9 deals and checks its height and where the board under it sits never change,
// that nothing in it wraps or spills, and that the browser records no layout shift.
// Run: NODE_PATH=$(npm root -g) node tests/deals-box-still.cjs [desktop|phone|phone360] [shot.png]
// phone360 is a 360 px Android-size phone, the narrowest the price labels are checked at
const pw = require("playwright"), fs = require("fs"), crypto = require("crypto"), R = require("path").join(__dirname, "..") + "/";
const P360 = process.argv[2] === "phone360", PHONE = process.argv[2] === "phone" || P360, SHOT = process.argv[3];
const log = []; const ok = (n, c, note) => log.push((c ? "ok   " : "FAIL ") + n + (note ? " | " + note : ""));
(async () => {
  const b = require("./fixture.cjs").attach(await pw.chromium.launch()), ctx = await b.newContext(PHONE ? Object.assign({}, pw.devices[P360 ? "Galaxy S8" : "iPhone 13"]) : { viewport: { width: 1440, height: 900 }, deviceScaleFactor: SHOT ? 2 : 1 });
  const KEY = "test-key", HASH = crypto.createHash("sha256").update("maplefm-club:" + KEY).digest("hex");
  await ctx.route(/api\.maplefm\.gg\/hit/, (r) => r.fulfill({ status: 204, body: "" }));
  await ctx.route(/^https:\/\/maplefm\.gg\/(\?[^#]*)?$|^https:\/\/maplefm\.gg\/assets\/(board\.min\.js|board\.min\.css|nav\.css|navback\.js|front\.js|front\.css|deals\.js|equip-roll\.js|equip-b1\.js|equip-b1\.css|deals\.css)/, (r) => {
    const u = new URL(r.request().url()), f = u.pathname === "/" ? "index.html" : u.pathname.slice(1); let body = fs.readFileSync(R + f, "utf8");
    // the test's own key, and a hook to hand the box its deals
    if (/board\.min\.js$/.test(f)) { const real = /CLUB_HASH = "([0-9a-f]{64})"/.exec(fs.readFileSync(R + "assets/board.js", "utf8"))[1]; if (body.indexOf(real) < 0) throw new Error("club hash not found in the script"); body = body.split(real).join(HASH); }
    r.fulfill({ body, contentType: f.endsWith(".js") ? "application/javascript" : f.endsWith(".css") ? "text/css" : "text/html" });
  });
  await ctx.addInitScript((k) => { try { localStorage.setItem("fm-club", k); } catch (e) {}
    window.__ls = []; new PerformanceObserver((l) => { for (const e of l.getEntries()) if (!e.hadRecentInput) {
      // only what the box does: something in it moved, or it pushed what stands around it. Prices that change width in the
      // board's own rows at the same moment are the live market, not the box (Jan 1 2027: 0.0012 with the box standing still)
      const a = document.getElementById("alert"), mine = !e.sources || !e.sources.length || e.sources.some((q) => { const n = q.node; return !n || !a || a.contains(n) || n.contains(a) || n.nodeType === 1 && n.matches(".main, .main > *, #prices-view, #prices-view > *"); });
      (mine ? window.__ls : window.__other = window.__other || []).push(e.value); } }).observe({ type: "layout-shift", buffered: true }); }, KEY);
  const p = await ctx.newPage(); const errs = []; p.on("pageerror", (e) => errs.push(e.message));
  await p.goto("https://maplefm.gg/", { waitUntil: "load", timeout: 90000 });
  await p.waitForFunction(() => document.body.classList.contains("club") && document.querySelector("#rows tr, #prices-view tr"), null, { timeout: 120000 });
  await p.waitForTimeout(6000);
  // On phones the box is under the board there, and with no deal it is not drawn at all
  // What the market holds right now decides which of the two sizes it opens with: one line without a deal, the measured height below with some
  const first = await p.evaluate(() => { const a = document.getElementById("alert"); return { h: Math.round(a.getBoundingClientRect().height * 10) / 10, hidden: a.hidden, rows: a.querySelectorAll(".alert-row[data-k]").length }; });
  if (!PHONE) ok("a member sees the deals box even with no deal, then as one line", !first.hidden && first.h > 20 && (first.rows > 0 || first.h < 50), JSON.stringify(first));
  else ok("the board comes before the deals box", await p.evaluate(() => { const a = document.getElementById("alert"), o = (e) => +getComputedStyle(e).order; return o(a) > o(document.querySelector(".main")); }));
  // the box drawn the way renderAlert draws it, for n deals (the real rows' markup, long names and all)
  const draw = (n) => p.evaluate((n) => {
    const a = document.getElementById("alert"), ul = document.getElementById("alert-list"), mk = (t, c, x) => { const e = document.createElement(t); e.className = c; e.textContent = x; return e; };
    const N = matchMedia("(max-width: 640px)").matches ? 2 : 3; a.classList.toggle("none", !n); ul.textContent = "";
    document.getElementById("alert-count").textContent = n ? "💰 " + n + " flips ready and a long tail of words to fill the line on a phone" : "No flips right now";
    const fee = document.getElementById("alert-fee"); fee.textContent = ""; fee.hidden = !n; if (n) { fee.appendChild(mk("span", "sep", "· ")); fee.appendChild(mk("span", "", "best +1,234,567")); fee.appendChild(mk("span", "afs", " est. profit before fees")); fee.appendChild(mk("span", "afw", " profit")); }
    if (!n) ul.appendChild(mk("span", "alert-row more", "New ones show here the moment they're listed."));
    for (let k = 0; k < Math.min(n, N); k++) { const li = mk("span", "alert-row", ""); li.dataset.k = k;
      li.appendChild(mk("span", "n", "3m ago")); li.appendChild(mk("span", "it", "Ink-and-Wash Thought Bubble Ring Coupon of Great Length ×" + (k + 1)));
      li.appendChild(mk("span", "pr", "1,234,567 ea")); const pc = mk("span", "pc", ""); pc.appendChild(mk("b", "mz", "+456K")); pc.appendChild(mk("span", "", " 31% under typical")); pc.appendChild(mk("em", "chkt", "roll unknown · hover it before buying")); li.appendChild(pc);
      li.appendChild(mk("span", "wh", "SomeLongSellerName, CH 12, Free Market 14")); ul.appendChild(li); }
    if (n > N) ul.appendChild(mk("span", "alert-row more", "+" + (n - N) + " more on the Best deals tab"));
    document.getElementById("alert-new").hidden = !n;
    const r = a.getBoundingClientRect(), nx = document.querySelector(".main") || a.nextElementSibling, lr = ul.getBoundingClientRect();
    const spill = [...ul.querySelectorAll(".alert-row > span, .alert-row.more")].filter((e) => { const q = e.getBoundingClientRect(); return q.width && (q.bottom > lr.bottom + 1 || q.right > r.right + 1); }).length;
    return { h: Math.round(r.height * 10) / 10, next: Math.round(nx.getBoundingClientRect().top * 10) / 10, spill, sw: document.documentElement.scrollWidth, cw: document.documentElement.clientWidth, head: Math.round(a.querySelector(".alert-head").getBoundingClientRect().height),
      say: fee.hidden ? "" : [...fee.children].filter((e) => getComputedStyle(e).display !== "none").map((e) => e.textContent).join(""),
      fee: fee.hidden || !r.width ? null : (() => { const q = fee.getBoundingClientRect(), h = a.querySelector(".alert-head").getBoundingClientRect(); return q.width > 0 && fee.scrollWidth <= fee.clientWidth + 1 && q.right <= r.right + 1 && q.bottom <= h.bottom + 1 && q.top >= h.top - 1; })() };
  }, n);
  await draw(0); await p.waitForTimeout(300);   // counted from no deal, whatever the market held a moment ago
  await p.evaluate(() => { window.scrollTo(0, 0); window.__ls.length = 0; });
  const got = []; for (const n of [0, 1, 2, 3, 5, 9, 1, 0, 9]) { got.push(Object.assign({ n }, await draw(n))); await p.waitForTimeout(250); }
  if (SHOT) { await draw(9); await p.evaluate(() => document.getElementById("alert").scrollIntoView({ block: "center" })); await p.waitForTimeout(300); await p.screenshot({ path: SHOT.replace(".png", "-9.png") }); await draw(1); await p.screenshot({ path: SHOT.replace(".png", "-1.png") }); await draw(0); await p.screenshot({ path: SHOT.replace(".png", "-0.png") }); }
  const had = got.filter((g) => g.n),   // with no deal it is not drawn on a phone, and is one short line at the top of the best deals on a computer
     hs = [...new Set(had.map((g) => g.h))], ns = [...new Set(got.map((g) => g.next))];
  ok("the box is one height for 1 to 9 deals", hs.length === 1, JSON.stringify(got.map((g) => g.n + ":" + g.h)));
  if (!PHONE && first.rows) ok("the box opened at that height with the market's own deals", first.h === hs[0], JSON.stringify(first));
  ok("the board under it never moves", ns.length === 1, ns.join(","));
  ok("nothing spills out of the box", got.every((g) => !g.spill), JSON.stringify(got.map((g) => g.spill)));
  ok("the headline keeps one height", new Set(had.map((g) => g.head)).size === 1);
  // the best profit is never cut off; standing alone (a phone) it says "before fees", under the deals' heading (a computer), which says so itself, it doesn't repeat it
  ok("the best profit shows whole whenever there is one", had.every((g) => g.fee === true), JSON.stringify(got.map((g) => g.fee)));
  ok(PHONE ? "a phone says est. profit before fees" : "a computer says profit, its heading says before fees", had.every((g) => g.say === (PHONE ? "best +1,234,567 est. profit before fees" : "· best +1,234,567 profit")), had[0].say);
  if (!PHONE) ok("the heading above the box says before fees", await p.evaluate(() => { const d = document.getElementById("fdeals"); return d.contains(document.getElementById("alert")) && /before fees/.test(d.querySelector("p").textContent); }));
  ok("no sideways scroll", got.every((g) => g.sw <= g.cw + 1), JSON.stringify(got.map((g) => g.sw - g.cw)));
  const ls = await p.evaluate(() => window.__ls.reduce((a, v) => a + v, 0));
  ok("the browser saw no layout shift while deals came and went", ls < 0.001, "shift " + ls.toFixed(4) + ", elsewhere " + (await p.evaluate(() => (window.__other || []).reduce((a, v) => a + v, 0))).toFixed(4));
  // the real thing: a live refresh redraws the box through renderAlert and it is still that height
  await p.waitForTimeout(20000);
  const live = await p.evaluate(() => { const a = document.getElementById("alert"); return { h: Math.round(a.getBoundingClientRect().height * 10) / 10, hidden: a.hidden, text: document.getElementById("alert-count").textContent.slice(0, 60), rows: a.querySelectorAll(".alert-row[data-k]").length }; });
  // on a phone, no deal means no box: a refresh that finds none (the live market often has none) has to take it away
  if (PHONE && !live.rows) ok("after a live refresh with no deal the box is gone", live.h === 0 && /^No flips/.test(live.text), JSON.stringify(live));
  // on a computer, no deal is the one short line measured above, never a missing or a tall empty box
  else if (!live.rows) ok("after a live refresh with no deal the box is still up, as its one line", !live.hidden && live.h === got[0].h && /^No flips/.test(live.text), JSON.stringify(live));
  else ok("after a live refresh the box is still up and the same height", !live.hidden && live.h === hs[0], JSON.stringify(live));
  ok("at most " + (PHONE ? 2 : 3) + " deals shown", live.rows <= (PHONE ? 2 : 3));
  ok("no page errors", !errs.length, errs.join(" | "));
  console.log(log.join("\n")); await b.close(); process.exit(log.some((l) => /^FAIL/.test(l)) ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });

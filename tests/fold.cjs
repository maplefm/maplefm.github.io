// A phone that folds, or is turned: the page gets a new width while someone is reading (Dec 25 2026).
//   - what they were reading stays on the screen, and what they typed stays typed
//   - no page is wider than the screen, closed or open
//   - open and held sideways, logo, search and menu share one row
//   - the Top button never rests on a small button or box
// Pages are served from this checkout. Nothing else is reached.
//
// Run: NODE_PATH=$(npm root -g) node tests/fold.cjs     ENGINE=webkit   ROOT=<checkout>
const pw = require("playwright"), fs = require("fs"), path = require("path"), ROOT = path.resolve(process.env.ROOT || path.join(__dirname, "..")), ENG = process.env.ENGINE || "chromium";
const MIME = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".json": "application/json", ".png": "image/png", ".svg": "image/svg+xml", ".woff2": "font/woff2" };
const CLOSED = { width: 382, height: 580 }, TURNED = { width: 594, height: 368 }, OPEN = { width: 669, height: 867 }, WIDE = { width: 951, height: 585 };
let bad = 0, n = 0; const ok = (t, c, note) => { n++; if (!c) bad++; console.log((c ? "ok   " : "FAIL ") + ENG + ": " + t + (c || note === undefined ? "" : " | " + JSON.stringify(note).slice(0, 300))); };
const PAGES = ["/quests/route/", "/quests.html", "/monsters/", "/how-it-works.html", "/terms.html"];

(async () => {
  const b = await pw[ENG].launch();
  const open = async (u, size) => {
    const c = await b.newContext({ viewport: size, hasTouch: true, isMobile: true, serviceWorkers: "block" });
    await c.route(/.*/, (r) => {
      const l = new URL(r.request().url()); if (l.host !== "maplefm.gg") return r.abort();
      let f = path.join(ROOT, decodeURIComponent(l.pathname)); if (f.endsWith(path.sep)) f += "index.html";
      return fs.existsSync(f) && fs.statSync(f).isFile() ? r.fulfill({ status: 200, contentType: MIME[path.extname(f)] || "application/octet-stream", body: fs.readFileSync(f) }) : r.fulfill({ status: 404, body: "" });
    });
    const p = await c.newPage(); p.errs = []; p.on("pageerror", (e) => p.errs.push(String(e)));
    await p.goto("https://maplefm.gg" + u, { waitUntil: "load" }); await p.waitForTimeout(900); return p;
  };
  // against the size of the screen, not innerWidth: a phone's browser zooms a page out that is too wide, and then they agree
  const over = (p) => p.evaluate((w) => document.documentElement.scrollWidth - w, p.viewportSize().width);
  for (const u of PAGES) {
    const p = await open(u, CLOSED);
    ok(u + " fits the closed screen", (await over(p)) <= 1, await over(p));
    await p.evaluate(() => scrollTo({ top: Math.min(3000, (document.documentElement.scrollHeight - innerHeight) * .5), behavior: "instant" })); await p.waitForTimeout(600);
    // the first words in the middle of the screen, named by the element itself
    await p.evaluate(() => { for (let y = 130; y < innerHeight - 120; y += 8) { const e = document.elementFromPoint(innerWidth / 2, y); if (e && !e.closest(".sitenav,.sn-top") && (e.textContent || "").trim() && e.getBoundingClientRect().height < 160) { window.__e = e; return; } } });
    for (const [name, steps] of [["opened", [WIDE, OPEN]], ["turned while open", [WIDE]], ["closed again", [CLOSED]], ["turned while closed", [TURNED]]]) {
      for (const s of steps) { await p.setViewportSize(s); await p.waitForTimeout(s === OPEN || steps.length === 1 ? 1700 : 500); }
      const r = await p.evaluate(() => { const q = window.__e && window.__e.getBoundingClientRect(); return q && { top: Math.round(q.top), bottom: Math.round(q.bottom), h: innerHeight }; });
      ok(u + " " + name + ": the same words are still on the screen", r && r.bottom > 40 && r.top < r.h - 20, r);
      ok(u + " " + name + ": fits", (await over(p)) <= 1, await over(p));
    }
    ok(u + " no script error", !p.errs.length, p.errs); await p.context().close();
  }
  { // one row, open and sideways, and nothing in it cut off
    const p = await open("/quests.html", WIDE);
    const m = await p.evaluate(() => { const s = document.querySelector(".sitenav.sn-pin"), a = [...s.querySelectorAll(".sn-links a")].filter((x) => x.offsetHeight).map((x) => x.getBoundingClientRect()); return { h: s.offsetHeight, rows: Math.max(...a.map((r) => r.top)) - Math.min(...a.map((r) => r.top)) < 12 ? 1 : 2, right: Math.round(Math.max(...a.map((r) => r.right))), w: innerWidth, search: Math.round((s.querySelector(".sn-search") || s).getBoundingClientRect().width) }; });
    ok("open sideways: logo, search and menu in one row", m.h < 80 && m.rows === 1 && m.right <= m.w && m.search >= 100, m); await p.context().close();
  }
  { // typed words stay, and a box being typed in stays in sight
    const p = await open("/quests.html", CLOSED), q = p.locator("input:not(.sitenav input):not([type=checkbox]):not([type=radio])").locator("visible=true").last(); await q.tap(); await q.pressSequentially("30"); await q.evaluate((e) => { window.__q = e; }); await p.waitForTimeout(400);
    for (const [t, z] of [["opened", WIDE], ["open", OPEN], ["closed again", CLOSED]]) {
      await p.setViewportSize(z); await p.waitForTimeout(1500);
      const r = await p.evaluate(() => { const e = window.__q, q = e.getBoundingClientRect(); return { v: e.value, top: Math.round(q.top), h: innerHeight }; });
      ok("typing in a box, " + t + ": the text stays and the box is in sight", r.v === "30" && r.top > 0 && r.top < r.h - 40, r);
    }
    await p.context().close();
  }
  if (!fs.readFileSync(path.join(ROOT, "assets/navback.js"), "utf8").includes("small.matches ||")) { // not where phones have the bar along the bottom, which holds Top itself. The Top button against a small button placed under it, and against a whole row
    const p = await open("/terms.html", CLOSED); await p.evaluate(() => scrollTo({ top: 2500, behavior: "instant" })); await p.waitForTimeout(600);
    const seen = () => p.evaluate(() => { const t = document.querySelector(".sn-top"); return !!t && !t.hidden && getComputedStyle(t).visibility !== "hidden" && t.offsetHeight > 0; });
    ok("Top is there on a long page", await seen());
    const put = (w, h) => p.evaluate(([w, h]) => { const o = document.getElementById("__t"); if (o) o.remove(); const r = document.querySelector(".sn-top").getBoundingClientRect(), e = document.createElement("button"); e.id = "__t"; e.textContent = "x"; e.style.cssText = "position:absolute;z-index:1;left:4px;top:" + (scrollY + r.top) + "px;width:" + w + "px;height:" + h + "px"; document.body.append(e); scrollBy(0, 1); }, [w, h]);
    await put(120, 40); await p.waitForTimeout(500); ok("Top steps aside for a small button", !(await seen()));
    await put(370, 90); await p.waitForTimeout(500); ok("Top stays over a whole row", await seen());
    await p.evaluate(() => { document.getElementById("__t").remove(); scrollBy(0, 200); }); await p.waitForTimeout(500); ok("Top comes back", await seen());
    await p.context().close();
  }
  { // the heading over the prices says the same after a turn or a fold as on a page opened that way: one place where its first letter begins, no letter out of order
    const p = await open("/", CLOSED), head = () => p.evaluate(() => { const e = document.querySelector("#fnow > :last-child"), w = document.createTreeWalker(e, NodeFilter.SHOW_TEXT), r = document.createRange(), l = []; let n;
      while ((n = w.nextNode())) for (let i = 0; i < n.length; i++) { r.setStart(n, i); r.setEnd(n, i + 1); const q = r.getBoundingClientRect(); if (q.width) l.push([q.left, n.data[i]]); } return l.sort((a, c) => a[0] - c[0]).map((x) => x[1]).join("").trim() + " / " + (getComputedStyle(e, "::first-letter").textTransform); });
    const saw = []; for (const [w, h] of [[382, 580], [594, 368], [382, 580], [669, 867], [350, 640], [700, 640]]) { await p.setViewportSize({ width: w, height: h }); await p.waitForTimeout(400); saw.push(w + " " + (await head())); }
    ok("the heading over the prices keeps its letters in order after a turn or a fold", saw.every((x) => /^\d+ (Typical price|Price) \/ none$/.test(x)), saw); await p.context().close();
  }
  await b.close(); console.log(n - bad + " of " + n + " right"); process.exit(bad ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(2); });

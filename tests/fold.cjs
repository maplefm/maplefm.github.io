// A phone that folds, or is turned: the page gets a new width while someone is reading (Dec 25 2026).
//   - what they were reading stays on the screen, and what they typed stays typed
//   - no page is wider than the screen, closed or open
//   - open and held sideways, logo, search and menu share one row
//   - the Top button never rests on a small button or box
//   - a box being typed in stays clear of what lies at the bottom, and the bar about unsaved changes can be pressed at every width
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
    // the first words in the upper half of the screen, named by the element itself: further down they need not fit on a turned
    // phone, which is only 368 high. Under a long paragraph there may be none, then the page moves on a little
    for (let i = 0; i < 12 && !(await p.evaluate(() => { for (let y = 130; y < 300; y += 8) { const e = document.elementFromPoint(innerWidth / 2, y); if (e && !e.closest(".sitenav,.sn-top") && (e.textContent || "").trim() && e.getBoundingClientRect().height < 160) { window.__e = e; return true; } } })); i++) { await p.evaluate(() => scrollBy({ top: 40, behavior: "instant" })); await p.waitForTimeout(600); }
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
  for (const tall of [90, 140]) {   // the box being typed in stays clear of what lies at the bottom, however short the screen gets
    const p = await open("/quests.html", CLOSED), q = p.locator("input:not(.sitenav input):not([type=checkbox]):not([type=radio])").locator("visible=true").last();
    await p.evaluate((h) => { const e = document.createElement("div"); e.style.cssText = "position:fixed;left:0;right:0;bottom:0;z-index:99;background:#7a1c10;height:" + h + "px"; document.body.append(e); }, tall);
    await q.evaluate((e) => scrollBy({ top: e.getBoundingClientRect().top - 300, behavior: "instant" })); await q.tap(); await q.pressSequentially("30"); await q.evaluate((e) => { window.__q = e; }); await p.waitForTimeout(500);
    for (const z of [TURNED, { width: 568, height: 320 }, CLOSED, OPEN]) {
      await p.setViewportSize(z); await p.waitForTimeout(1500);
      const r = await p.evaluate(() => { const e = window.__q, q = e.getBoundingClientRect(); return { free: [.2, .8].every((f) => e.contains(document.elementFromPoint(q.left + 8, q.top + q.height * f))), top: Math.round(q.top), bottom: Math.round(q.bottom), h: innerHeight }; });
      ok("typing above a bar of " + tall + " at " + z.width + " x " + z.height + ": the box is free", r.free, r);
    }
    await p.context().close();
  }
  { // the bar about unsaved changes is measured again when its words take another number of lines
    const p = await open("/", CLOSED), wrong = [];
    await p.evaluate(() => { const b = document.getElementById("savebar"); b.hidden = false; b.innerHTML = '<p><b>Not saved to your account yet</b><span>Changes to your trades are kept in this browser. We keep trying. Waiting since 1:28 AM.</span></p><button class="sbtn">Try again</button><button class="sbx">x</button>'; });
    for (const w of [393, 594, 320, 669, 382]) { await p.setViewportSize({ width: w, height: 640 }); await p.waitForTimeout(300); const r = await p.evaluate(() => [document.getElementById("savebar").offsetHeight, parseFloat(document.documentElement.style.getPropertyValue("--savebar"))]); if (!(Math.abs(r[0] - r[1]) <= 1)) wrong.push([w, ...r]); }
    ok("the page knows the height of the bar about unsaved changes after every turn", !wrong.length, wrong); await p.context().close();
  }
  { // the bar about unsaved changes: its button and its x can both be pressed, on every phone width
    const p = await open("/", CLOSED), wrong = [];
    for (const w of [320, 360, 382, 393, 412, 430, 480, 540, 594, 669, 700]) {
      await p.setViewportSize({ width: w, height: w > 500 && w < 669 ? 368 : 640 });
      const r = await p.evaluate(() => { const b = document.getElementById("savebar"), says = [["Not saved", "Your change is kept on this device."], ["Not saved to your account yet", "Changes to your trades are kept in this browser. We keep trying. Waiting since 1:28 AM."]], hit = (s) => { const e = b.querySelector(s), q = e.getBoundingClientRect(); return e.contains(document.elementFromPoint(q.left + q.width / 2, q.top + q.height / 2)); };
        b.hidden = false; return says.every(([t, u]) => { b.innerHTML = "<p><b>" + t + "</b><span>" + u + '</span></p><button class="sbtn">Try again</button><button class="sbx">x</button>'; const q = b.querySelector("p"); return hit(".sbtn") && hit(".sbx") && q.scrollWidth <= q.clientWidth + 1; }); });
      if (!r) wrong.push(w);
    }
    ok("the bar about unsaved changes: button and x are free and the words whole at 11 widths", !wrong.length, wrong); await p.context().close();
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
    ok("the heading over the prices keeps its letters in order after a turn or a fold", saw.every((x) => /^\d+ (Typical price|Price)(, change)? \/ none$/.test(x)), saw); await p.context().close();
  }
  await b.close(); console.log(n - bad + " of " + n + " right"); process.exit(bad ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(2); });

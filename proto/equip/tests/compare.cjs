#!/usr/bin/env node
// Measures the three equipment layouts on the same player tasks, desktop and phone, on the recorded pack the prototype
// ships with (Cycle 5, thread 01, owner section 6: "compare their usability objectively"). It judges nothing by
// itself; it writes compare-report.json and prints a table. The scoring and the recommendation are in the review.
//   NODE_PATH=$(npm root -g):/tmp/work/node_modules node proto/equip/tests/compare.cjs [out dir]
// Measures, per task:   actions  taps or clicks (typing a search counts 1, Enter 1)
//                       scroll   pixels the person scrolls before the answer is on screen (0 = on the first screen)
//                       right    whether what is on screen is the true answer (checked against the data)
"use strict";
const fs = require("fs"), path = require("path"), pw = require("playwright");
const DIR = path.join(__dirname, ".."), FONTS = path.join(__dirname, "..", "..", "training", "fonts");
const OUT = process.argv[2] || "/tmp/equip-compare"; fs.mkdirSync(OUT, { recursive: true });
let axe = null; try { axe = fs.readFileSync(require.resolve("axe-core/axe.min.js"), "utf8"); } catch (e) { axe = null; }
const TYPES = { html: "text/html", js: "application/javascript", css: "text/css", json: "application/json", woff2: "font/woff2" };
const VIEWS = { desktop: { viewport: { width: 1440, height: 900 } }, phone: { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true } };

async function open(browser, view, hash) {
  const ctx = await browser.newContext(VIEWS[view]);
  await ctx.route("**/*", (r) => { const u = new URL(r.request().url()); if (u.host !== "equip.test") return r.abort(); let f = decodeURIComponent(u.pathname);
    f = f.startsWith("/training/fonts/") ? path.join(FONTS, path.basename(f)) : path.join(DIR, f.replace(/^\/equip\//, "/"));
    return fs.existsSync(f) ? r.fulfill({ status: 200, contentType: TYPES[path.extname(f).slice(1)] || "application/octet-stream", body: fs.readFileSync(f) }) : r.fulfill({ status: 404, body: "" }); });
  const p = await ctx.newPage(); const t0 = Date.now();
  await p.goto("http://equip.test/equip/index.html#" + hash); await p.waitForFunction(() => document.documentElement.dataset.ready === "1", null, { timeout: 30000 });
  p.loadMs = Date.now() - t0; await p.waitForTimeout(150); return p;
}
const tap = (p, view, sel) => view === "phone" ? p.tap(sel) : p.click(sel);
// how far the person scrolls before element e is fully on screen
const need = (p, sel, idx) => p.evaluate(([s, i]) => { const e = document.querySelectorAll(s)[i || 0]; if (!e) return null; const r = e.getBoundingClientRect(); return Math.max(0, Math.round(r.bottom + scrollY - innerHeight)); }, [sel, idx]);

const TASKS = {
  // 1. the cheapest 10 ATT Work Gloves listed now, and where to go for it, starting on the item
  "cheapest-10-att": async (p, view, d) => {
    let a = 0, price = null, where = null, sc = null;
    if (d === "b") {
      const i = await p.evaluate(() => [...document.querySelectorAll(".tB tr.rung")].findIndex((r) => parseInt(r.querySelector("th b").textContent, 10) === 10));
      sc = await need(p, ".tB tr.rung", i); price = await p.evaluate((i) => (/from ([\d.,]+[KMB]?)/.exec(document.querySelectorAll(".tB tr.rung")[i].children[1].textContent) || [])[1], i);
      // where to go needs the step opened
      await p.evaluate((i) => document.querySelectorAll(".tB tr.rung th button")[i].scrollIntoView({ block: "center" }), i); await tap(p, view, `.tB tr.rung:nth-of-type(${i + 1}) th button`); a++; await p.waitForTimeout(120);
      where = await p.evaluate(() => { const c = document.querySelector(".tB tr.rows .card.now .who"); return c && c.textContent; });
    } else {
      await p.evaluate(() => document.querySelector('[data-rung="ATT:10"]').scrollIntoView({ block: "center" })); await tap(p, view, '[data-rung="ATT:10"]'); a++; await p.waitForTimeout(150); await p.evaluate(() => scrollTo(0, 0));
      const sel = d === "a" ? ".tA tbody tr.now" : ".card.now";
      sc = await need(p, sel, 0);
      const r = await p.evaluate((s) => { const e = document.querySelector(s); if (!e) return null; return { price: (e.querySelector("td.price b, .pz") || {}).textContent, where: (e.querySelector("td.whr, .who") || {}).textContent }; }, sel);
      price = r && r.price; where = r && r.where;
    }
    return { actions: a, scroll: sc, right: price === "44M" && /Ch \d+ · FM \d+/.test(where || ""), sees: price + " · " + (where || "").replace(/\s+/g, " ").trim() };
  },
  // 2. glance: how many listings (A, C) or exact steps (B) show their attack as text on the first screen, how big that
  // number is, and whether it is the first thing in the row
  "glance": async (p, view, d) => {
    return p.evaluate((d) => {
      const vh = innerHeight, sel = d === "a" ? ".tA tbody tr.now td.st" : d === "b" ? ".tB tr.rung th b" : ".card.now .bdg.big b";
      const vis = [...document.querySelectorAll(sel)].filter((e) => { const r = e.getBoundingClientRect(); return r.top >= 0 && r.bottom <= vh && r.width > 0; });
      const fs = vis.length ? parseFloat(getComputedStyle(vis[0]).fontSize) : 0;
      // is the stat the leftmost text of its row?
      const first = vis.filter((e) => { const row = e.closest("tr, li"); const rr = row.getBoundingClientRect(), er = e.getBoundingClientRect(); return er.left - rr.left < 160; }).length;
      // repeated mentions of the same number per row ("9 ATT", "ATT 9", "+9")
      const rep = vis.map((e) => { const row = e.closest("tr, li"), n = parseInt(e.textContent, 10); return (row.textContent.match(new RegExp("(^|[^\\d.])\\+?" + n + "(?![\\d.%KMB])", "g")) || []).length; });
      return { shown: vis.length, font_px: fs, stat_first: vis.length ? first + "/" + vis.length : "0/0", max_mentions_per_row: rep.length ? Math.max.apply(null, rep) : 0 };
    }, d);
  },
  // 3. the rarest copy: is 11 ATT discoverable, and its price, without typing a search
  "rare-11-att": async (p, view, d) => {
    let a = 0, price = null, sc = null;
    if (d === "b") { const i = await p.evaluate(() => [...document.querySelectorAll(".tB tr.rung")].findIndex((r) => parseInt(r.querySelector("th b").textContent, 10) === 11)); sc = await need(p, ".tB tr.rung", i); price = await p.evaluate((i) => (/from ([\d.,]+[KMB]?)/.exec(document.querySelectorAll(".tB tr.rung")[i].children[1].textContent) || [])[1], i); }
    else { sc = await need(p, '[data-rung="ATT:11"]', 0); await p.evaluate(() => document.querySelector('[data-rung="ATT:11"]').scrollIntoView({ block: "center" })); await tap(p, view, '[data-rung="ATT:11"]'); a++; await p.waitForTimeout(150); await p.evaluate(() => scrollTo(0, 0)); price = await p.evaluate((d) => { const e = document.querySelector(d === "a" ? ".tA tbody tr.now td.price b" : ".card.now .pz"); return e && e.textContent; }, d); sc += (await need(p, d === "a" ? ".tA tbody tr.now" : ".card.now", 0)) || 0; }
    return { actions: a, scroll: sc, right: price === "65M", sees: price };
  },
  // 4. compare 9 ATT with 10 ATT: both prices on screen at once
  "compare-9-10": async (p, view, d) => {
    let a = 0, sc = 0, both = false, sees = "";
    if (d === "b") {
      const r = await p.evaluate(() => { const rows = [...document.querySelectorAll(".tB tr.rung")]; const g = (v) => rows.find((r) => parseInt(r.querySelector("th b").textContent, 10) === v); const a9 = g(9), a10 = g(10); return { b: Math.max(a9.getBoundingClientRect().bottom, a10.getBoundingClientRect().bottom) + scrollY - innerHeight, t9: a9.children[1].textContent + " | " + a9.children[2].textContent, t10: a10.children[1].textContent + " | " + a10.children[2].textContent }; });
      sc = Math.max(0, Math.round(r.b)); both = /21\.9M/.test(r.t9) && /44M/.test(r.t10); sees = r.t9 + " / " + r.t10;
    } else {
      // the quickest way in A and C: type "work gloves 9-10 att"
      await tap(p, view, "#q"); a++; await p.fill("#q", "work gloves 9-10 att"); a++; await p.press("#q", "Enter"); a++; await p.waitForTimeout(200);
      const sel = d === "a" ? ".tA tbody tr.now" : ".card.now";
      const r = await p.evaluate((s) => [...document.querySelectorAll(s)].map((e) => ({ t: e.textContent.replace(/\s+/g, " "), b: e.getBoundingClientRect().bottom + scrollY })), sel);
      const i9 = r.findIndex((x) => /^\s*9/.test(x.t) || /\b9 ATT/.test(x.t)), i10 = r.findIndex((x) => /\b10 ATT/.test(x.t) || /^\s*10/.test(x.t));
      sc = i9 >= 0 && i10 >= 0 ? Math.max(0, Math.round(Math.max(r[i9].b, r[i10].b) - (await p.evaluate(() => innerHeight)))) : null;
      both = i9 >= 0 && i10 >= 0; sees = r.slice(0, 3).map((x) => x.t.slice(0, 60)).join(" / ");
    }
    return { actions: a, scroll: sc, right: both, sees };
  },
  // 5. listings on the first phone or desktop screen, from where the results start
  "density": async (p, view, d) => p.evaluate((d) => {
    const sel = d === "a" ? ".tA tbody tr.now" : d === "b" ? ".tB tr.rung" : ".card.now", all = [...document.querySelectorAll(sel)];
    if (!all.length) return { per_screen: 0 };
    const top = all[0].getBoundingClientRect().top + scrollY, hs = all.slice(0, 10).map((e) => e.getBoundingClientRect().height);
    return { results_start_px: Math.round(top), row_px: Math.round(hs.reduce((a, b) => a + b, 0) / hs.length), per_screen: Math.floor(innerHeight / (hs.reduce((a, b) => a + b, 0) / hs.length)) };
  }, d),
};

(async () => {
  const browser = await pw.chromium.launch(), report = {};
  for (const view of Object.keys(VIEWS)) for (const d of ["a", "b", "c"]) {
    const key = d + "-" + view; report[key] = {};
    for (const t of Object.keys(TASKS)) {
      const p = await open(browser, view, "w=Windia&d=" + d + "&q=" + encodeURIComponent("work gloves"));
      try { report[key][t] = await TASKS[t](p, view, d); } catch (e) { report[key][t] = { error: String(e).slice(0, 200) }; }
      if (t === "glance") { report[key].load_ms = p.loadMs; await p.screenshot({ path: path.join(OUT, key + "-first-screen.png") }); }
      await p.context().close();
    }
    if (axe) {
      const p = await open(browser, view, "w=Windia&d=" + d + "&q=" + encodeURIComponent("work gloves 6+ att"));
      if (d === "b") { await p.click(".tB tr.rung th button"); await p.waitForTimeout(100); }
      await p.addScriptTag({ content: axe });
      const r = await p.evaluate(async () => { const x = await window.axe.run(document, { runOnly: ["wcag2a", "wcag2aa"] }); return x.violations.map((v) => ({ id: v.id, n: v.nodes.length })); });
      report[key].axe = r; await p.context().close();
    }
  }
  await browser.close();
  fs.writeFileSync(path.join(OUT, "compare-report.json"), JSON.stringify(report, null, 1));
  for (const k of Object.keys(report)) {
    const r = report[k];
    console.log(k.padEnd(10), "load " + r.load_ms + "ms",
      "| cheapest-10: " + JSON.stringify(r["cheapest-10-att"]),
      "| glance: " + JSON.stringify(r.glance), "| rare-11: " + JSON.stringify(r["rare-11-att"]),
      "| compare: " + JSON.stringify(Object.assign({}, r["compare-9-10"], { sees: undefined })), "| density: " + JSON.stringify(r.density), "| axe: " + JSON.stringify(r.axe));
  }
})().catch((e) => { console.error(e); process.exit(2); });

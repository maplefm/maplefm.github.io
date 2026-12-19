// Performance benchmarks (Cycle 4, owner section 9), offline on the recorded market pack so runs compare: same data,
// same clock, no network. Desktop 1440x900, and a phone (390x844) with the CPU slowed 4x, as tests/speed-budget.cjs.
// Each measure runs RUNS times in a fresh page; the report gives median, min and max, never one lucky run.
//   load      ms from navigation until 10 priced rows are painted; DOMContentLoaded; requests
//   search    ms from typing "glove" into the board search until the rows change
//   card      ms from asking for an item card until it is painted (Work Gloves)
//   world     ms from pressing Zenith until the rows are redrawn
//   scroll    three 6-second scroll passes down the board, as speed-budget does: % of frames over 17.5 ms per pass,
//             board rows in the page after each pass, JS heap after the passes
// It judges nothing; the limits stay those in tests/speed-budget.cjs. Run:
// PERF_FRESH=1 plays the live site's 20-second updates: each /data/fast answer after the first carries one made-up
// new listing per item for PERF_FRESH items (seller "SyntheticSellerN_x", a copy of a recorded row with a new time),
// as live data does every poll.
//   SITE_ROOT=<checkout> NODE_PATH=$(npm root -g) node tests/qa/perf.cjs [runs] [out dir]
"use strict";
process.env.QA_MOTION = "1";   // real animations: speed is what is measured
const fs = require("fs"), path = require("path"), S = require("./site.cjs");
const RUNS = +process.argv[2] || 5, OUT = process.argv[3] || "/tmp/qa-perf"; fs.mkdirSync(OUT, { recursive: true });
const ROWS = () => document.querySelectorAll("#rows tr[data-item]").length > 10 && [...document.querySelectorAll("#rows tr[data-item]")].slice(0, 10).every((r) => /\d/.test(r.textContent));
const med = (a) => { const s = a.filter((x) => x != null).sort((x, y) => x - y); return s.length ? s[Math.floor((s.length - 1) / 2)] : null; };
const sum = (a) => ({ median: med(a), min: Math.min(...a.filter((x) => x != null)), max: Math.max(...a.filter((x) => x != null)), n: a.filter((x) => x != null).length });

async function once(s, view) {
  const ctx = await s.context(view), p = await ctx.newPage(), r = {}; const errs = []; p.on("pageerror", (e) => errs.push(e.message));
  let reqs = 0; p.on("request", () => reqs++);
  if (process.env.PERF_FRESH) await p.addInitScript("window.__PERF_FRESH=" + (+process.env.PERF_FRESH || 1));
  if (process.env.PERF_FRESH) await p.addInitScript(() => {
    const of = window.fetch; let n = 0; window.__fresh = [];
    window.fetch = function (u) { const pr = of.apply(this, arguments); if (!/\/data\/fast/.test(String(u))) return pr;
      return pr.then((r) => r.clone().json().then((j) => { n++; if (n > 1 && j && Array.isArray(j.docs)) { const d = j.docs.find((d) => d && d.src === "watcher-shop" && Array.isArray(d.rows) && d.rows.some((r) => !r.w && !r.so && r.p > 0));
        if (d) { const k = +window.__PERF_FRESH || 1, src = d.rows.filter((r) => !r.w && !r.so && r.p > 0), seen = new Set(), pick = src.filter((r) => !seen.has(r.i) && seen.add(r.i)).slice(0, k);
          pick.forEach((r0, x) => d.rows.push(Object.assign({}, r0, { s: "SyntheticSeller" + n + "_" + x, t: Math.floor(Date.now() / 1000) }))); window.__fresh.push([Math.round(performance.now()), pick.length]); } }
        return new Response(JSON.stringify(j), { status: 200, headers: { "content-type": "application/json" } }); }).catch(() => r)); };
  });
  if (view === "phone") { const cdp = await ctx.newCDPSession(p); await cdp.send("Emulation.setCPUThrottlingRate", { rate: 4 }); }
  const t0 = Date.now(); await p.goto("https://maplefm.gg/", { waitUntil: "domcontentloaded", timeout: 90000 });
  await p.waitForFunction(ROWS, null, { timeout: 90000, polling: "raf" }); r.load_ms = Date.now() - t0;
  r.dcl_ms = await p.evaluate(() => Math.round(performance.getEntriesByType("navigation")[0].domContentLoadedEventEnd));
  await p.waitForLoadState("load"); await p.waitForTimeout(3000); r.requests = reqs;
  r.rows_start = await p.evaluate(() => document.querySelectorAll("#rows tr").length);
  // search: type and time the first change to the rows
  r.search_ms = await p.evaluate(() => new Promise((ok) => {
    const q = document.querySelector("#q"), rows = document.querySelector("#rows"), t0 = performance.now();
    const mo = new MutationObserver(() => { mo.disconnect(); requestAnimationFrame(() => requestAnimationFrame((t) => ok(Math.round(t - t0)))); }); mo.observe(rows, { childList: true, subtree: true });
    q.value = "glove"; q.dispatchEvent(new Event("input", { bubbles: true })); setTimeout(() => ok(null), 10000);
  }));
  await p.evaluate(() => { const q = document.querySelector("#q"); q.value = ""; q.dispatchEvent(new Event("input", { bubbles: true })); }); await p.waitForTimeout(1500);
  // card
  r.card_ms = await p.evaluate(() => new Promise((ok) => { const t0 = performance.now(); location.hash = "item=" + encodeURIComponent("Work Gloves");
    const chk = () => { const h = document.querySelector("#ip .ih"); if (h && h.getBoundingClientRect().height > 0 && h.textContent.indexOf("Work Gloves") >= 0) requestAnimationFrame(() => requestAnimationFrame((t) => ok(Math.round(t - t0)))); else if (performance.now() - t0 > 10000) ok(null); else requestAnimationFrame(chk); };
    requestAnimationFrame(chk); }));
  await p.keyboard.press("Escape"); await p.waitForTimeout(1500);
  // scroll, as speed-budget.cjs does
  r.scroll = [];
  for (let k = 0; k < 3; k++) r.scroll.push(await p.evaluate(() => new Promise((ok) => {
    const box = document.querySelector("#prices-view .tbox"), own = box && box.scrollHeight > box.clientHeight + 10 && getComputedStyle(box).overflowY !== "visible", el = own ? box : document.scrollingElement; el.scrollTop = 0;
    const f = []; let l = 0; const t0 = performance.now();
    const st = (t) => { if (l) f.push(t - l); l = t; el.scrollTop += 40; if (t - t0 < 6000) requestAnimationFrame(st); else ok({ t0: Math.round(t0), long: f.map((x, i) => [i, x]).filter((x) => x[1] > 50).length, slow_pct: +(f.filter((x) => x > 17.5).length / f.length * 100).toFixed(1), frames: f.length, worst_ms: Math.round(Math.max(...f)), rows: document.querySelectorAll("#rows tr").length, nodes: document.getElementsByTagName("*").length, reached_px: Math.round(el.scrollTop) }); };
    requestAnimationFrame(st);
  })));
  r.fresh_at = await p.evaluate(() => window.__fresh || null); r.fm_fresh = await p.evaluate(() => window.FM_FRESH || null);
  r.heap_mb = await p.evaluate(() => performance.memory ? Math.round(performance.memory.usedJSHeapSize / 1048576) : null);
  r.showing = await p.evaluate(() => { const m = document.body.innerText.match(/Showing [\d,]+ of [\d,]+ items/); return m ? m[0] : null; });
  // world switch
  r.world_ms = await p.evaluate(() => new Promise((ok) => {
    const b = [...document.querySelectorAll("#worldsw button, #worldsw [role=button], #worldsw a")].find((e) => /Zenith/.test(e.textContent)); if (!b) return ok(null);
    const rows = document.querySelector("#rows"), t0 = performance.now();
    const mo = new MutationObserver(() => { mo.disconnect(); requestAnimationFrame(() => requestAnimationFrame((t) => ok(Math.round(t - t0)))); }); mo.observe(rows, { childList: true, subtree: true });
    b.click(); setTimeout(() => ok(null), 10000);
  }));
  await p.waitForTimeout(2000);
  r.errors = errs.slice(0, 3); await ctx.close(); return r;
}

(async () => {
  const s = await S.start(), out = { at: new Date().toISOString(), site: S.R, pack: process.env.FIXTURE || "market-a", runs: RUNS, views: {} };
  for (const view of ["desktop", "phone"]) {
    const rs = []; for (let i = 0; i < RUNS; i++) { const r = await once(s, view); rs.push(r); console.log(view, i + 1, JSON.stringify({ load: r.load_ms, search: r.search_ms, card: r.card_ms, world: r.world_ms, scroll: r.scroll.map((x) => x.slow_pct + "%/" + x.rows + "rows"), heap: r.heap_mb })); }
    const pass = (k, f) => sum(rs.map((r) => r.scroll[k] && r.scroll[k][f]));
    out.views[view] = { load_ms: sum(rs.map((r) => r.load_ms)), dcl_ms: sum(rs.map((r) => r.dcl_ms)), requests: sum(rs.map((r) => r.requests)), search_ms: sum(rs.map((r) => r.search_ms)), card_ms: sum(rs.map((r) => r.card_ms)), world_ms: sum(rs.map((r) => r.world_ms)),
      scroll_slow_pct: [0, 1, 2].map((k) => pass(k, "slow_pct")), scroll_rows: [0, 1, 2].map((k) => pass(k, "rows")), scroll_nodes: [0, 1, 2].map((k) => pass(k, "nodes")), heap_mb: sum(rs.map((r) => r.heap_mb)), raw: rs };
  }
  fs.writeFileSync(path.join(OUT, "perf-report.json"), JSON.stringify(out, null, 1));
  console.log("outside hosts", JSON.stringify(s.outside), "pages missing", s.missing.length); await s.browser.close();
})().catch((e) => { console.error(e); process.exit(1); });

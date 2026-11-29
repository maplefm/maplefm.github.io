// Speed and smoothness on the live site, path by path. Nothing is posted: visits and the visit counter are answered here.
// node perf.cjs <chromium|webkit> <desktop|phone|phone4x>   (phone4x: iPhone 13 screen, CPU slowed 4x, Chromium only)
// Prints one JSON line per path: frames, slow frames, longest task, tap-to-screen, until usable, and (Chromium) where the
// main thread time went: script by function, style, layout, paint, garbage collection.
const pw = require("playwright"); const fs = require("fs");
const ENG = process.argv[2] || "chromium", PROF = process.argv[3] || "desktop", OUT = process.env.OUT || ".";
const SITE = process.env.SITE || "https://maplefm.gg";
(async () => {
  const b = await pw[ENG].launch();
  const opt = PROF === "desktop" ? { viewport: { width: 1440, height: 900 } } : Object.assign({}, pw.devices["iPhone 13"]);
  if (ENG === "chromium" && PROF !== "desktop") { delete opt.defaultBrowserType; }
  const ctx = await b.newContext(Object.assign({ serviceWorkers: "block" }, opt));
  await ctx.route(/classicrank\.com/, (r) => r.fulfill({ status: 200, contentType: "application/json", body: '{"data":[]}' }));
  await ctx.route(/api\.maplefm\.gg\/hit/, (r) => r.fulfill({ status: 204, body: "" }));
  const p = await ctx.newPage(); const errs = []; p.on("pageerror", (e) => errs.push(e.message));
  let cdp = null;
  if (ENG === "chromium") { cdp = await ctx.newCDPSession(p); if (PROF === "phone4x") await cdp.send("Emulation.setCPUThrottlingRate", { rate: 4 }); }
  // in-page meters: every frame gap, long tasks, and the time from a pointer or key press to the next painted frame
  await ctx.addInitScript(() => {
    const M = window.__m = { f: [], lt: [], tap: [], on: false, last: 0 };
    const loop = (t) => { if (M.on && M.last) M.f.push(t - M.last); M.last = t; requestAnimationFrame(loop); }; requestAnimationFrame(loop);
    try { new PerformanceObserver((l) => l.getEntries().forEach((e) => M.lt.push([e.startTime, e.duration]))).observe({ type: "longtask", buffered: true }); } catch (e) {}
    try { new PerformanceObserver((l) => l.getEntries().forEach((e) => { if (e.interactionId) M.tap.push(["ev", e.name, e.duration]); })).observe({ type: "event", durationThreshold: 16, buffered: true }); } catch (e) {}
    const press = (e) => { const t0 = performance.now(); requestAnimationFrame(() => requestAnimationFrame((t) => M.tap.push(["raf", e.type, t - t0]))); };
    addEventListener("pointerdown", press, true); addEventListener("keydown", press, true);
  });
  const start = () => p.evaluate(() => { const M = window.__m; M.f = []; M.lt = []; M.tap = []; M.last = 0; M.on = true; M.t0 = performance.now(); });
  const stop = () => p.evaluate(() => { const M = window.__m; M.on = false; const f = M.f.slice(), lt = M.lt.filter((x) => x[0] >= M.t0);
    const s = f.slice().sort((a, b) => a - b);
    return { frames: f.length, over16: f.length ? +(f.filter((x) => x > 17.5).length / f.length * 100).toFixed(1) : null, over33: f.length ? +(f.filter((x) => x > 34).length / f.length * 100).toFixed(1) : null,
      worstFrame: s.length ? Math.round(s[s.length - 1]) : null, longestTask: lt.length ? Math.round(Math.max.apply(null, lt.map((x) => x[1]))) : (f.length ? null : null), longTasks: lt.length,
      tapToPaint: M.tap.length ? Math.round(Math.max.apply(null, M.tap.map((x) => x[2]))) : null, heapMB: performance.memory ? Math.round(performance.memory.usedJSHeapSize / 1048576) : null }; });
  // Chromium only: a CPU profile and a timeline trace per path, boiled down to where the main thread spent its time
  let prof = false;
  const profStart = async () => { if (!cdp) return; await cdp.send("Profiler.enable"); await cdp.send("Profiler.setSamplingInterval", { interval: 500 }); await cdp.send("Profiler.start"); prof = true;
    await b.startTracing(p, { categories: ["devtools.timeline", "disabled-by-default-devtools.timeline"] }).catch(() => {}); };
  const profStop = async () => {
    if (!cdp || !prof) return null; prof = false;
    const { profile } = await cdp.send("Profiler.stop");
    const self = {}, byId = {}; profile.nodes.forEach((n) => byId[n.id] = n);
    const dt = profile.timeDeltas || []; const cnt = {}; (profile.samples || []).forEach((id, k) => { cnt[id] = (cnt[id] || 0) + (dt[k] || 0); });
    Object.keys(cnt).forEach((id) => { const n = byId[id]; const cf = n.callFrame; const nm = (cf.functionName || "(anon)") + " " + (cf.url || "").replace(/^.*\//, "").replace(/\?.*/, "") + ":" + (cf.lineNumber + 1) + ":" + (cf.columnNumber + 1);
      if (/^\((idle|program|root)\)/.test(cf.functionName)) return; self[nm] = (self[nm] || 0) + cnt[id] / 1000; });
    const topFn = Object.entries(self).sort((a, b) => b[1] - a[1]).slice(0, 8).map(([k, v]) => [k, Math.round(v)]);
    let buckets = null;
    try { const buf = await b.stopTracing(); const tr = JSON.parse(buf.toString()); const ev = tr.traceEvents || tr; const B = { script: 0, style: 0, layout: 0, paint: 0, gc: 0, parse: 0 };
      const map = { FunctionCall: "script", EvaluateScript: "script", TimerFire: "script", EventDispatch: "script", FireAnimationFrame: "script", UpdateLayoutTree: "style", RecalculateStyles: "style", Layout: "layout", Paint: "paint", PrePaint: "paint", Layerize: "paint", "MajorGC": "gc", "MinorGC": "gc", "V8.GCScavenger": "gc", ParseHTML: "parse", "v8.compile": "parse" };
      ev.forEach((e) => { const k = map[e.name]; if (k && e.ph === "X" && e.dur) B[k] += e.dur / 1000; });
      Object.keys(B).forEach((k) => B[k] = Math.round(B[k])); buckets = B; } catch (e) { buckets = { err: String(e).slice(0, 80) }; }
    return { topFn, ms: buckets };
  };
  const out = (path, o) => { const line = JSON.stringify(Object.assign({ eng: ENG, prof: PROF, path }, o)); console.log(line); fs.appendFileSync(OUT + "/perf-" + ENG + "-" + PROF + ".jsonl", line + "\n"); };
  const usable = () => p.waitForFunction(() => window.fmD && window.fmD() && document.querySelectorAll("#rows tr[data-item]").length > 10, null, { timeout: 120000, polling: 100 });
  const full = () => p.waitForFunction(() => { const D = window.fmD && window.fmD(); return D && !D.preview; }, null, { timeout: 180000, polling: 200 }).catch(() => null);
  // 1. load the board
  await profStart();
  const t0 = Date.now(); await p.goto(SITE + "/", { waitUntil: "commit" });
  await p.evaluate(() => { window.__m.on = true; window.__m.t0 = 0; }).catch(() => {});
  await usable(); const tRows = Date.now() - t0; await full(); const tFull = Date.now() - t0;
  const nav = await p.evaluate(() => { const n = performance.getEntriesByType("navigation")[0] || {}; const fcp = (performance.getEntriesByName("first-contentful-paint")[0] || {}).startTime; return { fcp: fcp ? Math.round(fcp) : null, dcl: Math.round(n.domContentLoadedEventEnd || 0), load: Math.round(n.loadEventEnd || 0), transferKB: Math.round(performance.getEntriesByType("resource").reduce((t, r) => t + (r.transferSize || 0), 0) / 1024) }; });
  await p.waitForTimeout(2000);
  out("1 load board", Object.assign({ firstRowsMs: tRows, fullBoardMs: tFull }, nav, await stop(), { where: await profStop() }));
  // 2. scroll the board top to bottom (the board's own list on desktop scrolls inside its box)
  await p.evaluate(() => window.scrollTo(0, 0)); await p.waitForTimeout(800);
  await start(); await profStart();
  const ts = Date.now();
  for (let k = 0; k < 40; k++) {
    if (ENG === "chromium" && PROF !== "desktop") await cdp.send("Input.synthesizeScrollGesture", { x: 190, y: 600, yDistance: -500, speed: 2400, gestureSourceType: "touch" }).catch(() => {});
    else if (PROF === "desktop") { await p.mouse.move(700, 600); await p.mouse.wheel(0, 500); await p.waitForTimeout(60); }
    else { await p.evaluate(() => window.scrollBy(0, 500)); await p.waitForTimeout(60); }
  }
  await p.waitForTimeout(800);
  out("2 scroll board", Object.assign({ ms: Date.now() - ts, scrolledTo: await p.evaluate(() => Math.round(scrollY + ((document.querySelector("#prices-view .tbox") || {}).scrollTop || 0))) }, await stop(), { where: await profStop() }));
  // 3. open an item card, scroll it, close it
  await p.evaluate(() => { window.scrollTo(0, 0); const t = document.querySelector("#prices-view .tbox"); if (t) t.scrollTop = 0; }); await p.waitForTimeout(800);
  const rowSel = "#rows tr[data-item]";
  await start(); await profStart();
  const tc = Date.now();
  const row = p.locator(rowSel).nth(2); const name = await row.getAttribute("data-item");
  if (PROF === "desktop") await row.click(); else await row.tap().catch(() => row.click());
  await p.waitForFunction(() => { const c = document.querySelector("#ip .ih, #ip h2, #ip .itn"); return c && c.getBoundingClientRect().height > 0; }, null, { timeout: 30000, polling: 16 }).catch(() => null);
  const tOpen = Date.now() - tc;
  await p.waitForTimeout(600);
  const scr = await p.evaluate(() => { const c = document.querySelector("#card .cbody, #card, #ip"); return c ? c.id || c.className : ""; });
  for (let k = 0; k < 12; k++) { if (ENG === "chromium" && PROF !== "desktop") await cdp.send("Input.synthesizeScrollGesture", { x: 190, y: 500, yDistance: -350, speed: 2000, gestureSourceType: "touch" }).catch(() => {}); else if (PROF === "desktop") { await p.mouse.move(720, 500); await p.mouse.wheel(0, 350); await p.waitForTimeout(60); } else { await p.evaluate(() => { const c = document.querySelector("#card") || document.scrollingElement; c.scrollBy(0, 350); }); await p.waitForTimeout(60); } }
  await p.waitForTimeout(500);
  await p.keyboard.press("Escape"); await p.waitForTimeout(800);
  out("3 item card", Object.assign({ item: name, openMs: tOpen, scrollIn: scr }, await stop(), { where: await profStop() }));
  // 4. search by stats with results
  await p.evaluate(() => window.scrollTo(0, 0)); await p.waitForTimeout(500);
  await start(); await profStart();
  const tq = Date.now(); await p.fill("#q", ""); await p.locator("#q").pressSequentially("work gloves 1 crit", { delay: 40 });
  await p.waitForFunction(() => { const s = document.getElementById("sres"); return s && !s.hidden && s.querySelectorAll("li").length > 0; }, null, { timeout: 30000, polling: 16 }).catch(() => null);
  const tRes = Date.now() - tq; await p.waitForTimeout(800);
  out("4 search by stats", Object.assign({ resultsMs: tRes, results: await p.evaluate(() => document.querySelectorAll("#sres li").length) }, await stop(), { where: await profStop() }));
  await p.fill("#q", ""); await p.waitForTimeout(500);
  // 5. Zenith and back, three times
  for (let k = 0; k < 3; k++) for (const w of ["Zenith", "Windia"]) {
    await p.evaluate(() => window.scrollTo(0, 0));
    await profStart();
    const tw = Date.now(); const btn = p.locator('#worldsw button[data-world="' + w + '"]');
    if (PROF === "desktop") await btn.click(); else await btn.tap().catch(() => btn.click());
    await p.waitForFunction((w) => { const s = document.querySelector('#worldsw button[data-world="' + w + '"]'); return s && s.getAttribute("aria-pressed") === "true" && window.fmD && window.fmD() && document.querySelectorAll("#rows tr[data-item]").length > 5; }, w, { timeout: 120000, polling: 50 }).catch(() => null);
    const tShown = Date.now() - tw; await full(); const tFullW = Date.now() - tw;
    const reloaded = await p.evaluate(() => !window.__m.f.length && !window.__m.on);
    out("5 switch to " + w + " #" + (k + 1), { pricesShownMs: tShown, fullBoardMs: tFullW, pageReloaded: reloaded, where: await profStop() });
  }
  // 6. an item page, a quest page and a map page, the way a player gets there
  for (const [nm, u] of [["item page", "/item/work-gloves/"], ["quest page", "/quest/arcons-blood/"], ["map page", "/map/dark-cave/"]]) {
    await profStart(); const tp = Date.now(); await p.goto(SITE + u, { waitUntil: "load" }); const tLoad = Date.now() - tp;
    await p.waitForTimeout(1500);
    const n = await p.evaluate(() => { const n = performance.getEntriesByType("navigation")[0] || {}; const fcp = (performance.getEntriesByName("first-contentful-paint")[0] || {}).startTime; const lt = window.__m.lt; return { fcp: fcp ? Math.round(fcp) : null, load: Math.round(n.loadEventEnd || 0), longestTask: lt.length ? Math.round(Math.max.apply(null, lt.map((x) => x[1]))) : 0, transferKB: Math.round(performance.getEntriesByType("resource").reduce((t, r) => t + (r.transferSize || 0), 0) / 1024) }; });
    out("6 " + nm, Object.assign({ loadMs: tLoad }, n, { where: await profStop() }));
  }
  out("errors", { errs: errs.slice(0, 5) });
  await b.close();
})().catch((e) => { console.error("FAILED", e.message); process.exit(1); });

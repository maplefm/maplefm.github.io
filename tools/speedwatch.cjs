// Daily speed watch on the live site: the pages most visitors open, on a slowed-down phone and a desktop, in Chromium,
// WebKit (Safari) and Firefox. Each number is compared with the baseline the first run recorded. A number counts as
// slower only when it is past its budget on two runs in a row, so one noisy run never raises an alarm.
// It also does what a visitor does (first prices, search, hover, open an item, both worlds) and watches how soon a scanned
// shop shows on the quick list. Those have fixed limits, which "rebase" never moves: a slow creep can't become
// the new normal.
//   node tools/speedwatch.cjs DATA_DIR [rebase]
// Writes DATA_DIR/speed.json (latest numbers, history, streaks) and DATA_DIR/speed-base.json (the baseline). DATA_DIR is
// in the private archive. The job's log is public, so it says in words what is slow and never prints a number.
// Exits 1 when something has stayed over budget, so the watchdog's "Jobs still failing" alert tells the admins.
const pw = require("playwright"), fs = require("fs"), path = require("path");
const DIR = process.argv[2] || "data", REBASE = process.argv[3] === "rebase";
const SITE = "https://maplefm.gg";
const PAGES = ["/", "/market.html", "/quests.html", "/quest/pios-collecting-recycled-goods/", "/map.html", "/training/level-30-40/", "/item/work-gloves/", "/contribute.html"];
const RUNS = [
  ["chromium", "phone", { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true }, 4],
  ["chromium", "desktop", { viewport: { width: 1440, height: 900 } }, 1],
  ["webkit", "phone", { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true }, 1],
  ["firefox", "desktop", { viewport: { width: 1440, height: 900 } }, 1],
];
// how far past the baseline counts as slower: a share of the baseline plus a fixed allowance for noise
const BUDGET = { load: [1.5, 800], ltMax: [1.5, 120], ltSum: [1.5, 300], cls: [1, 0.05], heapMB: [1.3, 25], kb: [1.3, 150] };
// what is timed for each device. The limits are private: DATA_DIR/speed-targets.json = { "desktop": { "price": [middle, slowest], ... },
// "phone": { ... }, "listed": [middle, slowest] }, waits in ms, listed in seconds
const WAITS = { desktop: ["price", "full", "search", "hover", "open"], phone: ["price", "full", "search", "open"] };
const pair = (x) => Array.isArray(x) && x.length === 2 && x.every((n) => n > 0) && x[0] <= x[1];
const goodTargets = (T) => !!T && pair(T.listed) && Object.keys(WAITS).every((p) => T[p] && WAITS[p].every((m) => pair(T[p][m])));
const WORDS = { price: "first prices", full: "the full list", search: "search", hover: "the preview beside the mouse", open: "opening an item", listed: "a scanned shop reaching the quick list",
  load: "loading", ltMax: "the longest freeze", ltSum: "freezes", cls: "jumping", heapMB: "memory", kb: "download size" };
const TIMES = +process.env.SW_TIMES || 5, WATCH_MS = process.env.SW_WATCH ? +process.env.SW_WATCH : 8 * 60e3;
const mid = (a) => a.slice().sort((x, y) => x - y)[a.length >> 1], share = (a, p) => a.slice().sort((x, y) => x - y)[Math.min(a.length - 1, Math.floor(a.length * p))];
const read = (f, d) => { try { return JSON.parse(fs.readFileSync(path.join(DIR, f), "utf8")); } catch (e) { return d; } };

async function measure(bn, prof, opts, cpu, pg) {
  const b = await pw[bn].launch(process.env.SW_PROXY ? { proxy: { server: process.env.SW_PROXY } } : {});   // SW_PROXY: only for runs behind a proxy
  try {
    const o = Object.assign({ ignoreHTTPSErrors: !!process.env.SW_PROXY }, opts); if (bn === "firefox") { delete o.isMobile; delete o.hasTouch; }
    const ctx = await b.newContext(o);
    await ctx.route(/classicrank\.com/, (r) => r.fulfill({ status: 200, contentType: "application/json", body: '{"data":[]}' }));   // automated checks stay off classicrank.com's keyless API (Nov 19 2026)
    await ctx.route("https://api.maplefm.gg/hit**", (r) => r.fulfill({ status: 204, body: "" }));   // never count ourselves as visitors
    await ctx.addInitScript(() => {
      window.__lt = []; window.__cls = 0;
      try { localStorage.setItem("fm-play", JSON.stringify({ lv: 35, fam: 1 })); } catch (e) {}
      try { new PerformanceObserver((l) => l.getEntries().forEach((e) => window.__lt.push(e.duration))).observe({ type: "longtask", buffered: true }); } catch (e) {}
      try { new PerformanceObserver((l) => l.getEntries().forEach((e) => { if (!e.hadRecentInput) window.__cls += e.value; })).observe({ type: "layout-shift", buffered: true }); } catch (e) {}
    });
    const p = await ctx.newPage();
    if (bn === "chromium" && cpu > 1) { const s = await ctx.newCDPSession(p); await s.send("Emulation.setCPUThrottlingRate", { rate: cpu }); }
    const t0 = Date.now();
    await p.goto(SITE + pg + (pg.includes("?") ? "&" : "?") + "sw=" + Date.now(), { waitUntil: "load", timeout: 60000 });
    const load = Date.now() - t0;
    await p.waitForTimeout(4000);
    for (let i = 0; i < 6; i++) { await p.evaluate(() => window.scrollBy(0, 600)); await p.waitForTimeout(150); }
    const m = await p.evaluate(() => {
      const res = performance.getEntriesByType("resource").concat(performance.getEntriesByType("navigation"));
      const kb = res.reduce((a, r) => a + (r.transferSize || 0), 0) / 1024;
      return { lt: window.__lt, cls: window.__cls, heap: performance.memory ? performance.memory.usedJSHeapSize / 1e6 : null, kb };
    });
    await ctx.close();
    const out = { load };
    if (bn === "chromium") { out.ltMax = Math.round(Math.max(0, ...m.lt)); out.ltSum = Math.round(m.lt.reduce((a, x) => a + Math.max(0, x - 50), 0)); out.cls = +m.cls.toFixed(3); out.heapMB = Math.round(m.heap); }
    if (bn !== "webkit" && m.kb > 0) out.kb = Math.round(m.kb);
    return out;
  } finally { await b.close(); }
}

// one visit to a world's front page, the way a visitor goes: wait for prices, search, rest the mouse on an item, open it
async function visit(prof, opts, cpu, world, ready) {   // ready: a test puts its own copy of the site under the visit (tests/speedwatch-visit.cjs)
  const b = await pw.chromium.launch(process.env.SW_PROXY ? { proxy: { server: process.env.SW_PROXY } } : {});
  try {
    const ctx = await b.newContext(Object.assign({ ignoreHTTPSErrors: !!process.env.SW_PROXY }, opts));
    await ctx.route(/classicrank\.com/, (r) => r.fulfill({ status: 200, contentType: "application/json", body: '{"data":[]}' }));
    await ctx.route("https://api.maplefm.gg/hit**", (r) => r.fulfill({ status: 204, body: "" }));
    if (ready) await ready(ctx);
    await ctx.addInitScript((w) => {
      try { localStorage.setItem("fm-world", w); } catch (e) {}
      const T = window.__t = {}, rows = () => document.querySelectorAll("#rows tr[data-item]");
      const look = () => { if (!T.price && rows().length > 5) T.price = performance.now(); if (!T.full && window.fmD && window.fmD() && window.fmD().snap) T.full = performance.now(); if (!T.price || !T.full) setTimeout(look, 25); };
      look();
      const seen = (e) => { if (!e || e.hidden) return false; const r = e.getBoundingClientRect(); return r.width > 40 && r.height > 20 && getComputedStyle(e).visibility !== "hidden"; };
      // from the moment the key, mouse or finger acted (not when a busy page got round to it) to the first frame that shows the answer
      window.__time = (type, done) => { T.last = null; addEventListener(type, (e) => { const a = e.timeStamp, f = () => { if (done(seen)) return requestAnimationFrame(() => { T.last = performance.now() - a; }); if (performance.now() - a > 15000) { T.last = -1; return; } requestAnimationFrame(f); }; f(); }, { capture: true, once: true }); };
    }, world);
    const p = await ctx.newPage(), out = {};
    if (cpu > 1) { const s = await ctx.newCDPSession(p); await s.send("Emulation.setCPUThrottlingRate", { rate: cpu }); }
    const last = async (n) => { await p.waitForFunction(() => window.__t.last !== null, null, { timeout: 20000 }).catch(() => {}); const v = await p.evaluate(() => window.__t.last); if (v > 0) out[n] = Math.round(v); };
    await p.goto(SITE + "/?sw=" + Date.now(), { waitUntil: "commit", timeout: 60000 });
    await p.waitForFunction(() => window.__t.price && window.__t.full, null, { timeout: 60000 });
    Object.assign(out, await p.evaluate(() => ({ price: Math.round(window.__t.price), full: Math.round(window.__t.full) })));
    await p.waitForTimeout(cpu > 1 ? 3500 : 1500);
    const name = await p.evaluate(() => document.querySelectorAll("#rows tr[data-item]")[5].getAttribute("data-item"));
    await p.evaluate((n) => window.__time("input", (seen) => { const all = [...document.querySelectorAll("#rows tr[data-item], [role=option], #sug > *")].filter(seen); return all.length && all[0].textContent.toLowerCase().includes(n.toLowerCase()); }), name);
    await p.fill("#q", name); await last("search");
    await p.fill("#q", ""); await p.evaluate(() => document.activeElement && document.activeElement.blur()); await p.waitForTimeout(1500);
    const row = p.locator("#rows tr[data-item]").nth(3); await row.scrollIntoViewIfNeeded(); await p.waitForTimeout(600); const at = await row.boundingBox();
    if (prof === "desktop") { await p.mouse.move(5, 5); await p.waitForTimeout(400); await p.evaluate(() => window.__time("mouseover", (seen) => seen(document.getElementById("fpeek")))); await p.mouse.move(at.x + 150, at.y + at.height / 2); await last("hover"); }
    await p.evaluate(() => window.__time("click", (seen) => { const s = document.getElementById("side"); return seen(s) && s.innerText.length > 120; }));
    if (prof === "desktop") await p.mouse.click(at.x + 150, at.y + at.height / 2); else await p.touchscreen.tap(at.x + 90, at.y + at.height / 2);
    await last("open"); return out;
  } finally { await b.close(); }
}
// how old a newly scanned shop is when it first shows on the quick list the front page asks for. Times only, nothing kept
async function listed(ms) {
  const out = {}, end = Date.now() + ms;
  for (const w of ["Windia", "Zenith"]) out[w] = { seen: null, late: [] };
  while (Date.now() < end) {
    for (const w of Object.keys(out)) try {
      const j = await (await fetch("https://api.maplefm.gg/data/fast" + (w === "Zenith" ? "?world=zenith" : ""))).json(), t = Date.now() / 1000, had = out[w].seen, now = had || new Set();
      for (const d of j.docs || []) if (d.src === "watcher-shop") for (const x of d.rows || []) { const k = [d.inbox, x.s, x.i, x.p, x.q, x._o || 0].join("|"); if (had && !had.has(k)) out[w].late.push(Math.max(0, Math.round(t - x.t))); now.add(k); }
      out[w].seen = now;
    } catch (e) {}
    await new Promise((r) => setTimeout(r, 20000));
  }
  return Object.fromEntries(Object.entries(out).map(([w, o]) => [w, o.late.length >= 20 ? { n: o.late.length, mid: mid(o.late), slow: share(o.late, 0.95) } : { n: o.late.length }]));
}
// past its fixed limit, or not to be measured at all (a search that never answers must not pass). Too few new shops is no verdict: whether scans arrive at all is another check's job
function pastTargets(visits, quick, T) {
  const out = [];
  for (const [key, v] of Object.entries(visits)) { const p = key.split(" ")[1]; for (const m of WAITS[p]) if (!v[m] || v[m].mid > T[p][m][0] || v[m].slow > T[p][m][1]) out.push(key + ": " + (v[m] ? "" : "no ") + m); }
  for (const [w, q] of Object.entries(quick)) if (q.mid != null && (q.mid > T.listed[0] || q.slow > T.listed[1])) out.push(w + ": listed");
  return out;
}
const say = (id) => { const i = id.lastIndexOf(": "), m = id.slice(i + 2), no = m.startsWith("no "); return id.slice(0, i) + ": " + (WORDS[no ? m.slice(3) : m] || m) + (no ? " never came" : ""); };
// one run's verdict from its numbers and the last run's file: what to keep, what to say, and whether the job fails.
// Too slow, or unable to look, fails only on the second run in a row. The fixed limits start to count after LEARN runs with
// visits, so that the first week can only be written down, never raise an alarm. The history keeps every page's loading time
// and every visit for more than a year of daily runs
const LEARN = 7;
function judge({ now, visits, quick, base, prev, T, rebase, at }) {
  if (Object.keys(now).length < 10) {
    const blind = (prev.blind || 0) + 1;
    return { state: Object.assign({}, prev, { blind }), base, words: "too few pages measured; nothing compared", fail: blind >= 2 };
  }
  const say1 = !base || rebase ? (rebase ? "baseline reset\n" : "first run: baseline recorded\n") : "";
  base = !base || rebase ? { at, pages: now } : { at: base.at, pages: Object.assign({}, now, base.pages) };   // a page that is new to the list starts with today's numbers
  const streak = {}, over = [], late = (id, x) => { streak[id] = ((prev.streak || {})[id] || 0) + 1; if (streak[id] >= 2) over.push(x); };
  for (const key of Object.keys(now)) for (const m of Object.keys(now[key])) {
    const b = base.pages[key][m]; if (b == null || !BUDGET[m]) continue;
    if (now[key][m] > b * BUDGET[m][0] + BUDGET[m][1]) late(key + " " + m, key + ": " + m);
  }
  const learning = (prev.history || []).filter((h) => h.visits).length < LEARN;
  if (!learning) for (const x of pastTargets(visits, quick, T)) late("target " + x, x);
  const load = Object.fromEntries(Object.keys(now).map((k) => [k, now[k].load]));
  const history = (prev.history || []).concat([{ at, over: over.length, visits, quick, load }]).slice(-400);
  return { state: { at, pages: now, visits, quick, streak, over, history }, base, fail: over.length > 0,
    words: say1 + (over.length ? "SLOWER THAN IT SHOULD BE ON TWO RUNS IN A ROW:\n" + over.map(say).join("\n") : "everything within its limits") + (learning ? "\nthe fixed limits don't count yet: this is the first week" : "") };
}
module.exports = { LEARN, pastTargets, goodTargets, judge, say, visit, listed, RUNS, WAITS, WORDS };

if (require.main === module) (async () => {
  const now = {}, visits = {}, T = read("speed-targets.json", null);
  if (!goodTargets(T)) { console.log("the limits file is missing or not complete"); process.exit(1); }
  const quickly = WATCH_MS > 0 ? listed(WATCH_MS) : Promise.resolve({});
  for (const w of ["Windia", "Zenith"]) for (const [, prof, opts, cpu] of RUNS.slice(0, 2)) {
    const all = [];
    for (let k = 0; k < TIMES; k++) try { all.push(await visit(prof, opts, cpu, w)); } catch (e) { console.log("could not finish a visit:", w, prof); }
    const v = visits[w + " " + prof] = { n: all.length };
    if (all.length * 2 >= TIMES) for (const m of WAITS[prof]) { const a = all.map((x) => x[m]).filter((x) => x > 0); if (a.length * 2 >= TIMES) v[m] = { mid: mid(a), slow: Math.max(...a) }; }
    console.log("visited", w, prof, all.length + " times");
  }
  for (const [bn, prof, opts, cpu] of RUNS) {
    for (const pg of PAGES) {
      const key = bn + " " + prof + " " + pg;
      // two loads, keep the better of each number: a slow network moment isn't the page getting slower
      let best = null;
      for (let k = 0; k < 2; k++) {
        try {
          const r = await measure(bn, prof, opts, cpu, pg);
          best = best ? Object.fromEntries(Object.keys(r).map((m) => [m, Math.min(r[m], best[m] != null ? best[m] : r[m])])) : r;
        } catch (e) { console.log("could not measure", key, String(e.message || e).slice(0, 120)); }
      }
      if (best) { now[key] = best; console.log("measured", key); }
    }
  }
  const v = judge({ now, visits, quick: await quickly, base: read("speed-base.json", null), prev: read("speed.json", {}), T, rebase: REBASE, at: Date.now() });
  fs.writeFileSync(path.join(DIR, "speed.json"), JSON.stringify(v.state, null, 1));
  if (v.base) fs.writeFileSync(path.join(DIR, "speed-base.json"), JSON.stringify(v.base, null, 1));
  console.log(v.words); process.exit(v.fail ? 1 : 0);
})();

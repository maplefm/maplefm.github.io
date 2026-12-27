// Crash watch on the board (Dec 20 2026 incident: "2 browser crashes in 7 visits, both desktop").
// The board leaves a start mark in localStorage and clears it once prices show; a later visit that finds a mark nobody
// keeps alive reports #crash:<phone|desktop>, and the watchdog alerts on two of them in 15 minutes. Before this fix
// every board tab shared one mark, so a second tab opened while the first was still loading reported a crash that
// never happened. These checks run the real board from this checkout on the recorded market (tests/qa/site.cjs),
// catch what the page would send to the visit counter (nothing leaves the test), and need no live data.
//   NODE_PATH=$(npm root -g) node tests/crash-watch.cjs        (SITE_OVERLAY=<dir> runs it against a planted board)
"use strict";
const S = require("./qa/site.cjs"), fixture = require("./fixture.cjs");
const results = []; function ok(name, pass, info) { results.push([name, !!pass]); console.log((pass ? "ok   " : "FAIL ") + name + (pass ? "" : "  " + String(info || "").slice(0, 300))); }
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
(async () => {
  const s = await S.start();
  async function visitor() {
    const ctx = await s.context("desktop"), sent = [];
    // the board skips the visit counter in automated browsers; here it must act as a person's browser would
    await ctx.addInitScript(() => { Object.defineProperty(Navigator.prototype, "webdriver", { get: () => false }); });
    await ctx.route(/^https:\/\/api\.maplefm\.gg\/hit/, (r) => { try { sent.push(JSON.parse(r.request().postData() || "{}").p); } catch (e) {} return r.fulfill({ status: 204, body: "" }); });
    return { ctx, sent, crashes: () => sent.filter((p) => /^#crash:/.test(p)), errs: () => sent.filter((p) => /^#jserr:/.test(p)),
      confirmed: () => sent.filter((p) => /^#crash:(phone|desktop)$/.test(p)), unconfirmed: () => sent.filter((p) => /^#crash:(phone|desktop)-unconfirmed$/.test(p)) };
  }
  async function page(v, opts) {
    opts = opts || {};
    const p = await v.ctx.newPage(); p.errs = []; p.on("pageerror", (e) => p.errs.push(e.message));
    // a visit kept loading: its market data answers late, so it shows the saved board and is not done yet
    // (the page's own scripts and styles are in that list too, and come at once: without them it never starts)
    if (opts.slow) await p.route(fixture.DATA, async (r) => { if (!new URL(r.request().url()).pathname.startsWith("/assets/")) await sleep(opts.slow); return r.fallback(); });
    // a page that dies without its pagehide (what a renderer crash looks like from storage): an earlier window
    // listener stops the board's own pagehide listener. Only this test's stand-in; the board's code is unchanged.
    // (a dying page gets no visibilitychange either)
    if (opts.noPagehide) await p.addInitScript(() => { addEventListener("pagehide", (e) => e.stopImmediatePropagation()); document.addEventListener("visibilitychange", (e) => e.stopImmediatePropagation(), true); });
    // a page that goes busy 1 s after it leaves its start mark, for opts.busy ms of script (a long stretch of startup
    // work on a slow computer); the test acts during that stretch
    if (opts.busy) await p.addInitScript((ms) => { const o = Storage.prototype.setItem; let once = false; Storage.prototype.setItem = function (k) { const r = o.apply(this, arguments); if (!once && /^fm-boot:/.test(k)) { once = true; setTimeout(() => { const t = performance.now(); while (performance.now() - t < ms); }, 1000); } return r; }; }, opts.busy);
    await p.goto("https://maplefm.gg/", { waitUntil: "commit", timeout: 60000 });
    return p;
  }
  const marks = (p) => p.evaluate(() => Object.keys(localStorage).filter((k) => /^fm-boot/.test(k)).map((k) => [k, localStorage.getItem(k)]));
  const done = (p) => p.waitForFunction(() => window.fmD && fmD() && !fmD().preview, null, { timeout: 60000 });
  // a returning visitor: the first visit saves the board, so the next one starts on it and loads the market behind it
  async function returning() {
    if (process.env.CW_DEBUG) console.log("  returning visitor…");
    const v = await visitor(), p = await page(v); await done(p); await p.waitForTimeout(2500);
    const saved = await p.evaluate(() => !!localStorage.getItem("fm-summary")); await p.close({ runBeforeUnload: true }); v.sent.length = 0;
    return Object.assign(v, { saved });
  }

  // 1. the incident: a second board tab opened while the first is still loading is not a crash
  {
    const v = await returning();
    const a = await page(v, { slow: 9000 }); await a.waitForTimeout(1500);
    const loading = await a.evaluate(() => !!(window.fmD && fmD() && fmD().preview)).catch(() => null);
    const b = await page(v); await done(b); await b.waitForTimeout(4500);
    ok("second-tab-while-first-loads-is-not-a-crash", v.saved && loading && v.crashes().length === 0, JSON.stringify({ saved: v.saved, loading, sent: v.sent.filter((x) => /^#(crash|boot)/.test(x)) }));
    await done(a); await a.waitForTimeout(500);
    const left = (await marks(a)).length;
    ok("both-tabs-clear-their-marks-when-done", left === 0, JSON.stringify(await marks(a)));
    // a third visit later finds nothing to report
    const c = await page(v); await done(c); await c.waitForTimeout(4000);
    ok("later-visit-reports-nothing", v.crashes().length === 0, JSON.stringify(v.sent));
    await v.ctx.close();
  }
  // 2. a real crash (the renderer killed while the board loads: no pagehide) is still reported, once. Seen from
  // ANOTHER tab it can't be told from a tab closed while busy (check 8), so it is reported as unconfirmed.
  {
    const v = await returning();
    const a = await page(v, { slow: 30000 }); await a.waitForTimeout(1500);
    const before = await marks(a);
    const cdp = await v.ctx.newCDPSession(a); await Promise.race([cdp.send("Page.crash").catch(() => {}), sleep(1500)]); await sleep(800);
    const b = await page(v); await done(b); await b.waitForTimeout(4500);
    ok("killed-tab-seen-from-another-tab-is-reported-unconfirmed", before.length === 1 && v.unconfirmed().length === 1 && v.confirmed().length === 0, JSON.stringify({ before, sent: v.sent }));
    const c = await page(v); await done(c); await c.waitForTimeout(4500);
    ok("a-crash-is-reported-once", v.crashes().length === 1, JSON.stringify(v.sent));
    await v.ctx.close();
  }
  // 3. leaving a loading page on purpose is never a confirmed crash; when the close got its pagehide (the page was not
  // busy), nothing at all is sent. Finding N (Cycle 8): on a slower computer the close can land in a busy stretch, and
  // then Chromium drops the pagehide; check 8 makes that case deterministic.
  {
    const v = await returning();
    const a = await page(v, { slow: 30000 }); await a.waitForTimeout(1500);
    await a.close({ runBeforeUnload: true }); await sleep(500);
    const b = await page(v); const left = await b.evaluate(() => Object.keys(localStorage).filter((k) => /^fm-boot:/.test(k)).length); await done(b); await b.waitForTimeout(4500);
    ok("closing-a-loading-tab-is-not-a-crash", v.confirmed().length === 0 && (left > 0 || v.crashes().length === 0) && v.unconfirmed().length <= 1, JSON.stringify({ closedTabMarkLeft: left, sent: v.sent }));
    await v.ctx.close();
  }
  // 4. a mark older than 10 minutes says nothing, and is cleaned away
  {
    const v = await visitor();
    await v.ctx.addInitScript(() => { if (!sessionStorage.getItem("planted")) { sessionStorage.setItem("planted", 1); const t = Date.now() - 11 * 6e4; localStorage.setItem("fm-boot:old", JSON.stringify({ t, hb: t })); } });
    const b = await page(v); await done(b); await b.waitForTimeout(4500);
    ok("old-mark-is-not-a-crash", v.crashes().length === 0 && (await marks(b)).length === 0, JSON.stringify({ sent: v.sent, marks: await marks(b) }));
    await v.ctx.close();
  }
  // 5. the browser's own page fade giving up is not a script error; a real unhandled rejection still is
  {
    const v = await visitor(); const p = await page(v); await done(p); await p.waitForTimeout(3500);
    await p.evaluate(() => { Promise.reject(new DOMException("Transition was skipped. Navigation aborted", "AbortError")); Promise.reject(new DOMException("Transition was aborted because of invalid state. Viewport size changed", "InvalidStateError")); });
    await p.waitForTimeout(800);
    const fade = v.errs().length;
    await p.evaluate(() => { Promise.reject("planted board failure"); }); await p.waitForTimeout(800);
    ok("page-fade-rejections-are-not-script-errors", fade === 0, JSON.stringify(v.errs()));
    ok("real-rejection-is-still-a-script-error", v.errs().some((e) => /planted board failure/.test(e)), JSON.stringify(v.errs()));
    await v.ctx.close();
  }
  // 6. the stats popup on a copy none of whose read stats add up (Blue Moon on the live board, Dec 20 2026:
  // "Cannot read properties of null (reading '0')" at board.min.js:1:219268) shows without a script error
  {
    const v = await visitor(); const p = await page(v); await done(p);
    await p.evaluate(() => { location.hash = "#item=" + encodeURIComponent("Blue Moon"); }); await p.waitForTimeout(1500);
    // the recorded pack (market-a) holds a Blue Moon copy like that: the board before this fix throws on its popup
    // the copies with stats arrive with the market's raw scans, which can land after the first full build on a slow runner
    await p.waitForFunction(() => { const i = fmD().byName["Blue Moon"]; return i && [].concat(i.buy || [], i.sales || []).some((x) => x.x && x.s) && document.querySelector(".gtipable"); }, null, { timeout: 30000 }).catch(() => {});
    await p.waitForTimeout(800);
    const r = await p.evaluate(() => {
      const D = fmD(), i = D.byName["Blue Moon"]; if (!i) return { none: 1 };
      const l = (i.buy || []).find((x) => x.x && x.s) || (i.sales || []).find((x) => x.x && x.s); if (!l) return { nolisting: 1 };
      return { ok: 1 };
    });
    let hovered = 0;
    if (r.ok) hovered = await p.evaluate(() => { const ns = [...document.querySelectorAll(".gtipable")]; ns.forEach((n) => { const b = n.getBoundingClientRect(); n.dispatchEvent(new PointerEvent("pointerover", { bubbles: true, pointerType: "mouse", clientX: b.x + 2, clientY: b.y + 2 })); }); return ns.length; });
    await p.waitForTimeout(500);
    ok("stats-popup-without-an-explained-stat-has-no-script-error", r.ok && hovered > 0 && p.errs.length === 0, JSON.stringify({ r, hovered, errs: p.errs }));
    await v.ctx.close();
  }
  // 7. a crash in front of the visitor, then the SAME tab comes back (reload after "Aw, Snap", or Safari reloading the
  // page): a confirmed crash. The tab keeps its sessionStorage across a renderer crash (shown with real Chromium 158
  // in dev-cycle-8/crash); here the dead visit is stood in by a page whose pagehide never reaches the board.
  {
    const v = await returning();
    const a = await page(v, { slow: 30000, noPagehide: true }); await a.waitForTimeout(1500);
    await a.goto("https://maplefm.gg/", { waitUntil: "commit" }); await a.unroute(fixture.DATA).catch(() => {});
    await done(a); await a.waitForTimeout(4500);
    ok("same-tab-back-after-a-crash-is-a-confirmed-crash", v.confirmed().length === 1 && v.unconfirmed().length === 0, JSON.stringify(v.sent));
    await v.ctx.close();
  }
  // 8. finding N made certain: a tab closed while the board is busy for 3 s (Chromium then skips pagehide, so its mark
  // stays) is not a confirmed crash; another tab reports it once as unconfirmed
  {
    const v = await returning();
    const a = await page(v, { slow: 30000, busy: 3000 });
    await a.waitForFunction(() => Object.keys(localStorage).some((k) => /^fm-boot:/.test(k)), null, { timeout: 30000, polling: 50 }).catch(() => {});
    await sleep(1400); await a.close({ runBeforeUnload: true }).catch(() => {}); await sleep(3500);
    const b = await page(v); const left = await b.evaluate(() => Object.keys(localStorage).filter((k) => /^fm-boot:/.test(k)).length); await done(b); await b.waitForTimeout(4500);
    ok("tab-closed-while-busy-leaves-its-mark (the browser behaviour behind finding N)", left >= 1, JSON.stringify({ left }));
    ok("tab-closed-while-busy-is-not-a-confirmed-crash", v.confirmed().length === 0 && v.unconfirmed().length === 1, JSON.stringify(v.sent));
    await v.ctx.close();
  }
  // 9. reloading a busy loading page is not a crash (a reload still gets pagehide, even when busy)
  {
    const v = await returning();
    const a = await page(v, { slow: 30000, busy: 3000 });
    await a.waitForFunction(() => Object.keys(localStorage).some((k) => /^fm-boot:/.test(k)), null, { timeout: 30000, polling: 50 }).catch(() => {});
    await sleep(1400); await a.unroute(fixture.DATA).catch(() => {}); await a.reload({ waitUntil: "commit" }).catch(() => {});
    await done(a); await a.waitForTimeout(4500);
    ok("reloading-a-busy-loading-page-is-not-a-crash", v.crashes().length === 0, JSON.stringify(v.sent));
    await v.ctx.close();
  }
  // 10. a dead visit that was a background tab when last heard (browsers unload those to save memory), or a tab the
  // browser says it discarded, is not a crash
  {
    const v = await visitor();
    await v.ctx.addInitScript(() => { if (!sessionStorage.getItem("planted")) { sessionStorage.setItem("planted", 1); const t = Date.now() - 6e4; localStorage.setItem("fm-boot:bg", JSON.stringify({ t, hb: t, hid: 1 })); } });
    const b = await page(v); await done(b); await b.waitForTimeout(4500);
    ok("background-tab-unloaded-is-not-a-crash", v.crashes().length === 0, JSON.stringify(v.sent));
    await v.ctx.close();
    const w = await visitor();
    await w.ctx.addInitScript(() => { Object.defineProperty(Document.prototype, "wasDiscarded", { get: () => true }); if (!sessionStorage.getItem("planted")) { sessionStorage.setItem("planted", 1); const t = Date.now() - 6e4; localStorage.setItem("fm-boot:own", JSON.stringify({ t, hb: t })); sessionStorage.setItem("fm-boot-tab", "fm-boot:own"); } });
    const c = await page(w); await done(c); await c.waitForTimeout(4500);
    ok("tab-the-browser-discarded-is-not-a-crash", w.crashes().length === 0, JSON.stringify(w.sent));
    await w.ctx.close();
  }
  // 11. a tab whose death another tab already reported as unconfirmed is still confirmed when it comes back itself
  {
    const v = await visitor();
    await v.ctx.addInitScript(() => { if (!sessionStorage.getItem("planted")) { sessionStorage.setItem("planted", 1); const t = Date.now() - 6e4; localStorage.setItem("fm-boot:own", JSON.stringify({ t, hb: t, rep: 1 })); sessionStorage.setItem("fm-boot-tab", "fm-boot:own"); } });
    const c = await page(v); await done(c); await c.waitForTimeout(4500);
    ok("reported-unconfirmed-then-own-tab-back-is-confirmed", v.confirmed().length === 1 && v.unconfirmed().length === 0, JSON.stringify(v.sent));
    // and no other tab reports a mark that is already reported
    const v2 = await visitor();
    await v2.ctx.addInitScript(() => { if (!sessionStorage.getItem("planted")) { sessionStorage.setItem("planted", 1); const t = Date.now() - 6e4; localStorage.setItem("fm-boot:x", JSON.stringify({ t, hb: t, rep: 1 })); } });
    const d = await page(v2); await done(d); await d.waitForTimeout(4500);
    ok("an-already-reported-mark-is-not-reported-again", v2.crashes().length === 0, JSON.stringify(v2.sent));
    await v.ctx.close(); await v2.ctx.close();
  }
  await s.browser.close();
  const bad = results.filter((x) => !x[1]).length;
  console.log(bad ? "FAIL " + bad + " of " + results.length : "all " + results.length + " crash-watch checks pass");
  process.exitCode = bad ? 1 : 0;
})().catch((e) => { console.log("FAIL could not run: " + (e && e.stack || e)); process.exitCode = 2; });

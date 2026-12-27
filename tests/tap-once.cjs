// One tap on an item makes the page work out its layout once (Dec 26 2026). It used to do it three times inside the tap:
// first with the item drawn under the board, where nobody sees it, then as the card, then for the equipment view; and it
// searched the whole item list a second time. Counted here in the browser's own record, never timed, so a slow machine
// can't fail it by chance. The rest looks after what the new order must not break: the card starts at its top and stands
// right under the search, the keyboard goes, closing puts the board back, the price dots are all there, a typed roll holds.
// Run: FIXTURE=market-a NODE_PATH=$(npm root -g) node tests/tap-once.cjs [phone|computer]
const pw = require("playwright"), fs = require("fs"), path = require("path");
const ROOT = process.env.PAGE_ROOT || path.join(__dirname, "..");
let bad = 0; const ok = (n, c, x) => { console.log((c ? "ok   " : "FAIL ") + n + (c ? "" : " | " + JSON.stringify(x))); if (!c) bad++; };
const TYPE = { js: "application/javascript", css: "text/css", png: "image/png", json: "application/json" };
(async () => {
  const b = require("./fixture.cjs").attach(await pw.chromium.launch());
  const visit = async (size, o = {}) => {
    const phone = size[0] < 1000, c = await b.newContext(Object.assign({ viewport: { width: size[0], height: size[1] } }, phone ? { isMobile: true, hasTouch: true } : {})), p = await c.newPage(); p.errs = []; p.phone = phone;
    await c.route(/classicrank\.com|api\.maplefm\.gg\/hit/, (r) => r.fulfill({ status: 204, body: "" }));
    await c.route(/^https:\/\/maplefm\.gg\/(\?[^#]*)?$|^https:\/\/maplefm\.gg\/assets\/[\w@.-]+\.(js|css|png)/, (r) => { const u = new URL(r.request().url()), f = path.join(ROOT, u.pathname === "/" ? "index.html" : u.pathname); return fs.existsSync(f) ? r.fulfill({ status: 200, contentType: TYPE[f.split(".").pop()] || "text/html", body: fs.readFileSync(f) }) : r.fallback(); });
    if (o.b1) await c.route(/assets\/equip-b1\.js/, async (r) => { await o.b1; await r.fallback(); });
    p.on("pageerror", (e) => { if (!/^Transition was /.test(e.message)) p.errs.push(e.message); });
    await p.goto("https://maplefm.gg/", { waitUntil: "domcontentloaded" });
    await p.waitForFunction(() => window.fmD && fmD() && fmD().snap && document.querySelectorAll("#rows tr[data-item]").length > 5, null, { timeout: 60000 });
    if (!o.b1) await p.waitForFunction(() => window.EQUIPB1 && EQUIPB1.ref && EQUIPB1.ref("Work Gloves"), null, { timeout: 30000 }).catch(() => {});
    await p.waitForTimeout(1500); return p;
  };
  const type = async (p, words) => { await p.click("#q"); await p.keyboard.press("Control+A"); await p.keyboard.type(words, { delay: 30 }); };
  const place = async (p, item) => { await p.waitForFunction((n) => [...document.querySelectorAll("#sugg .so")].some((e) => e.textContent.includes(n)), item, { timeout: 15000 }); await p.waitForTimeout(300);
    await p.evaluate((n) => { const e = [...document.querySelectorAll("#sugg .so")].find((e) => e.textContent.includes(n)), r = e.getBoundingClientRect(); if (r.top < 70 || r.bottom > innerHeight) e.scrollIntoView({ block: "center" }); }, item); await p.waitForTimeout(200);
    return p.evaluate((n) => { const r = [...document.querySelectorAll("#sugg .so")].find((e) => e.textContent.includes(n)).getBoundingClientRect(); return [r.left + 60, r.top + r.height / 2]; }, item); };
  const press = (p, at) => p.phone ? p.touchscreen.tap(...at) : p.mouse.click(...at);
  const open = async (p, words, item) => { await type(p, words); await press(p, await place(p, item)); await p.waitForFunction((n) => { const c = document.body.classList; return (c.contains("sheet") || c.contains("bigcard")) && document.getElementById("ip").dataset.item === n; }, item, { timeout: 15000 }); await p.waitForTimeout(900); };
  const stand = (p) => p.evaluate(() => { const s = document.getElementById("side"), h = document.getElementById("hsearch").getBoundingClientRect(), t = s.getBoundingClientRect(); return { top: s.scrollTop, gap: Math.round(t.top - (h.height ? h.bottom : document.querySelector(".top").getBoundingClientRect().bottom)), typing: document.activeElement === document.getElementById("q") }; });
  // everything the browser did from the tap to the first picture after it
  const record = async (p, item) => {
    const at = await place(p, item), cdp = await p.context().newCDPSession(p), ev = []; cdp.on("Tracing.dataCollected", (d) => ev.push(...d.value));
    await p.evaluate(() => { const f = String.prototype.indexOf; window.__looks = 0; String.prototype.indexOf = function () { window.__looks++; return f.apply(this, arguments); }; window.__put = () => { String.prototype.indexOf = f; }; document.addEventListener("click", () => { window.__n0 = window.__looks; }, { capture: true, once: true }); });
    await cdp.send("Tracing.start", { transferMode: "ReportEvents", traceConfig: { includedCategories: ["devtools.timeline", "disabled-by-default-devtools.timeline", "disabled-by-default-devtools.timeline.stack"] } });
    await press(p, at); await p.waitForTimeout(1200);
    const end = new Promise((f) => cdp.once("Tracing.tracingComplete", f)); await cdp.send("Tracing.end"); await end;
    const looks = await p.evaluate(() => { window.__put(); return window.__looks - window.__n0; });
    const c = ev.filter((e) => e.name === "EventDispatch" && e.args.data && e.args.data.type === "click").sort((x, y) => (y.dur || 0) - (x.dur || 0))[0];
    if (!c) return { none: 1 };
    const big = ev.filter((e) => e.name === "Layout" && e.pid === c.pid && e.tid === c.tid && e.ts >= c.ts && e.args.beginData && e.args.beginData.dirtyObjects > 100).sort((x, y) => x.ts - y.ts);
    const script = (e) => ((e.args.beginData || {}).stackTrace || []).length > 0;
    const pic = ev.filter((e) => e.name === "Paint" && e.pid === c.pid && e.tid === c.tid && e.ts > c.ts + c.dur).sort((x, y) => x.ts - y.ts)[0], until = pic ? pic.ts : c.ts + c.dur;
    const styles = ev.filter((e) => e.name === "UpdateLayoutTree" && e.pid === c.pid && e.tid === c.tid && e.ts > c.ts && e.ts < until && ((e.args.beginData || {}).stackTrace || []).length).map((e) => e.args.elementCount || 0);
    return { inTap: big.filter((e) => e.ts < c.ts + c.dur && script(e)).map((e) => e.args.beginData.dirtyObjects), before: big.filter((e) => e.ts < until).length, styles: Math.max(0, ...styles), looks };
  };
  const only = process.argv[2] || ""; let p, r;
  for (const size of [[390, 844], [1440, 900]]) {
    if (only && only !== (size[0] < 1000 ? "phone" : "computer")) continue;
    const n = (size[0] < 1000 ? "phone" : "computer") + ": "; p = await visit(size);
    await p.evaluate(() => window.scrollTo(0, 500)); await p.waitForTimeout(200); await type(p, "work gloves"); await place(p, "Work Gloves"); const y0 = await p.evaluate(() => window.scrollY);
    await p.evaluate(() => { window.__charts = new Set(); new MutationObserver(() => document.querySelectorAll("#ip svg.bchart").forEach((e) => __charts.add(e))).observe(document.getElementById("ip"), { childList: true, subtree: true }); });
    r = await record(p, "Work Gloves"); console.log("     " + n + JSON.stringify(r));
    // a computer asks once how wide the card is, before the equipment view is drawn in it: a small stop, allowed there
    ok(n + (p.phone ? "a tap on an item never stops to lay the page out" : "a click on an item stops at most once, for the empty card only"), !r.none && (p.phone ? !r.inTap.length : r.inTap.length <= 1 && Math.max(0, ...r.inTap) < 350), r);
    if (p.phone) ok(n + "the page is laid out once before the item is on the screen", r.before === 1, r);
    ok(n + "putting the card in its place doesn't work out every element again", r.styles < (p.phone ? 100 : 300), r); ok(n + "the item list isn't searched again inside the tap", r.looks < 4000, r);
    r = await stand(p); ok(n + "the card starts at its top" + (p.phone ? ", right under the header, and the keyboard is gone" : ", under the search"), r.top === 0 && (p.phone ? Math.abs(r.gap) <= 1 && !r.typing : r.gap > 0 && r.gap < 30), r);
    r = await p.evaluate(() => { const i = fmD().byName["Work Gloves"], s = document.querySelector("#ip svg.bchart"); const far = s ? (s.closest(".bchartw").textContent.match(/\d+(?= more (?:above|below))/g) || []).reduce((a, b) => a + +b, 0) : 0; return { dots: s ? s.querySelectorAll('circle[r="3.2"], circle[r="2.8"]').length : -1, far, want: i.sales.length + i.asks.length }; });   // those outside the chart's scale are counted in words under it
    ok(n + "every sale and listing has its dot in the chart", r.want > 2 && r.dots > 2 && r.dots + r.far === r.want, r);
    // the chart is drawn for the width it stands in at once: a wrong first guess had it drawn a second time on every phone.
    // (It is drawn again when the item's own stats arrive, once in a visit: that one is right too)
    r = await p.evaluate(() => { const s = document.querySelector("#ip svg.bchart"); return { drawn: [...window.__charts].map((e) => +e.getAttribute("viewBox").split(" ")[2]), stands: Math.round(s.getBoundingClientRect().width) }; });
    ok(n + "the chart is never drawn for another width than it has", r.drawn.length > 0 && r.drawn.every((w) => Math.abs(Math.min(560, r.stands) - w) < 9), r);
    // only a tap may show the chart before its dots: a card that is already open would blink
    r = await p.evaluate(async () => {
      const bare = [], seen = new Set([...document.querySelectorAll("#ip svg.bchart")]), eye = new MutationObserver(() => document.querySelectorAll("#ip svg.bchart").forEach((e) => { if (seen.has(e)) return; seen.add(e); bare.push(e.querySelectorAll('circle[r="3.2"], circle[r="2.8"]').length); }));
      eye.observe(document.getElementById("ip"), { childList: true, subtree: true });
      for (const n of ["Steel Slain", "Work Gloves"]) { history.replaceState(history.state, "", "#item=" + encodeURIComponent(n)); window.dispatchEvent(new HashChangeEvent("hashchange")); await new Promise((f) => setTimeout(f, 900)); }
      eye.disconnect(); return bare;
    });
    ok(n + "a chart drawn in a card that is already open has its dots at once", r.length > 1 && r.every((c) => c > 0), r);
    // from the card to another item: from its top again
    await p.evaluate(() => { document.getElementById("side").scrollTop = 400; document.querySelectorAll("#ip *").forEach((e) => { if (e.scrollTop) e.scrollTop = 0; }); }); const was = (await stand(p)).top;
    await open(p, "elixir", "Elixir"); r = await stand(p); ok(n + "another item opened from the card starts at its top", was > 100 && r.top === 0, [was, r]);
    await p.evaluate(() => history.back()); await p.waitForFunction(() => !/sheet|bigcard/.test(document.body.className), null, { timeout: 5000 }).catch(() => {}); await p.waitForTimeout(700);
    r = await p.evaluate(() => [window.scrollY, document.getElementById("q").value, document.body.className]); ok(n + "closing puts the board and its search back", Math.abs(r[0] - y0) <= 1 && r[1] === "work gloves", [y0, r]);
    // a roll typed with the item still reaches the card; without one there is none
    // a second opening: now the chart is drawn by the tap alone (the first is drawn again when the item's own stats arrive).
    // Three sales are marked as copies off the line, which the recorded market has none of: they are the faint dots
    await p.evaluate(() => { const l = fmD().byName["Work Gloves"].sales.slice().sort((a, b) => a.u - b.u), m = l.length >> 1; l.slice(m - 1, m + 2).forEach((x) => { x.ol = true; }); });
    await open(p, "work gloves", "Work Gloves"); r = await p.evaluate(() => { const s = document.querySelector("#ip svg.bchart"), c = (q) => s.querySelectorAll('circle[r="' + q + '"]').length; return s ? { dots: c("3.2"), faint: c("2.8") } : {}; });
    ok(n + "opened a second time the chart has its dots, the faint ones too", r.dots > 2 && r.faint === 3, r);
    await p.evaluate(() => { fmD().byName["Work Gloves"].sales.forEach((x) => { delete x.ol; }); history.back(); }); await p.waitForFunction(() => !/sheet|bigcard/.test(document.body.className), null, { timeout: 5000 }).catch(() => {}); await p.waitForTimeout(500);
    for (const [words, want] of [["work gloves", ""], ["3 att work gloves", "ATT3"], ["clean work gloves", "CLEAN0"]]) {
      await p.evaluate(() => { window.__ladroll = null; }); await type(p, words); const at = await place(p, "Work Gloves"); await p.evaluate(() => { let v = null; window.__seen = ""; Object.defineProperty(window, "__ladroll", { configurable: true, get: () => v, set: (x) => { v = x; if (x) window.__seen = x.k + x.v; } }); });
      await press(p, at); await p.waitForTimeout(700); r = await p.evaluate(() => { const s = window.__seen; delete window.__ladroll; return s; }); ok(n + '"' + words + '" opens ' + (want ? "with that roll" : "without a roll"), r === want, r);
      await p.evaluate(() => history.back()); await p.waitForFunction(() => !/sheet|bigcard/.test(document.body.className), null, { timeout: 5000 }).catch(() => {}); await p.waitForTimeout(500);
    }
    ok(n + "no script errors", !p.errs.length, p.errs); await p.context().close();
  }
  if (only !== "computer") {
  // turned while the equipment view was still loading: drawn for the width it is then
  let go; const held = new Promise((f) => { go = f; }); p = await visit([744, 1133], { b1: held }); await type(p, "work gloves"); await press(p, await place(p, "Work Gloves")); await p.waitForTimeout(500);
  const waits = await p.evaluate(() => /Loading the equipment view/.test(document.getElementById("ip").textContent)); await p.setViewportSize({ width: 1133, height: 744 }); await p.waitForTimeout(500); go();
  await p.waitForFunction(() => document.querySelector("#ip .eqb1 .b2-tr, #ip .eqb1 table, #ip .eqb1 [class^=b2-]"), null, { timeout: 15000 }).catch(() => {}); await p.waitForTimeout(500);
  r = await p.evaluate(() => { const e = document.querySelector("#ip .eqb1"); return e && e.innerHTML.slice(0, 160); }); ok("turned while the equipment view loads: it is drawn for the new width", waits && /desktop|b2-d/.test(r || ""), [waits, r]); await p.context().close();
  // a tab nobody looks at gets no pictures, so nothing may wait for one
  p = await visit([390, 844]); await type(p, "work gloves"); const at = await place(p, "Work Gloves");
  await p.evaluate(() => { Object.defineProperty(document, "hidden", { configurable: true, get: () => true }); window.requestAnimationFrame = () => 0; }); await press(p, at); await p.waitForTimeout(900);
  r = Object.assign(await stand(p), await p.evaluate(() => ({ dots: document.querySelectorAll('#ip svg.bchart circle[r="3.2"]').length }))); ok("in a tab in the background the card stands right and is complete, and the keyboard is gone", r.top === 0 && Math.abs(r.gap) <= 1 && !r.typing && r.dots > 2, r); await p.context().close();
  }
  await b.close(); console.log(bad ? "\n" + bad + " FAILED" : "\nall passed"); process.exit(bad ? 1 : 0);
})().catch((e) => { console.log("FAIL the test itself broke | " + e.message); process.exit(1); });

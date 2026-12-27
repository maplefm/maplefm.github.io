// When an item's picture is refused, the page doesn't ask for it again at every redraw (Dec 27 2026). It used to: with
// both picture sources refusing, one address was asked up to 32 times a minute, just when the source was busiest. Now one
// more try after 2.5 seconds, then five minutes of rest. (Copies already on their way when the first refusal arrives still
// ask, so an address may count a handful; what must not happen is that the number grows with every redraw.) Counted here by address, with every picture answered in this
// browser, so nothing reaches the real sources. The rest looks after what this must not break: a busy moment heals by
// itself, the second source steps in, the pictures come back later, and no crop from a shop window ever stands in for a
// known item.
// Run: FIXTURE=market-a NODE_PATH=$(npm root -g) node tests/refused-pictures.cjs [phone|computer]
const pw = require("playwright"), fs = require("fs"), path = require("path"), ENGINE = pw[process.env.ENGINE || "chromium"];
const ROOT = process.env.PAGE_ROOT || path.join(__dirname, "..");
let bad = 0; const ok = (n, c, x) => { console.log((c ? "ok   " : "FAIL ") + n + (c ? "" : " | " + JSON.stringify(x))); if (!c) bad++; };
const TYPE = { js: "application/javascript", css: "text/css", png: "image/png", json: "application/json" };
const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==", "base64");
// a shop window crop for every item of the game's list, filed the way the page looks them up
const KEY = new Function(fs.readFileSync(path.join(ROOT, "assets/board.js"), "utf8").match(/^  function ocrKey\(s\) \{.*$/m)[0] + " return ocrKey;")(), CROPS = {};
{ const db = JSON.parse(fs.readFileSync(path.join(ROOT, "data/itemdb.json"), "utf8")); (db.items || db).forEach((r) => { const k = KEY(r[0]); if (k.length > 2) (CROPS[k.slice(0, 3)] = CROPS[k.slice(0, 3)] || {})[k] = "data:image/png;base64," + PNG.toString("base64"); }); }
// the rule alone, with a pretend clock and pretend pictures: a browser that still holds a picture never asks for it again,
// so on the page it can't be seen whether one that came back starts afresh
{ const src = fs.readFileSync(path.join(ROOT, "assets/board.js"), "utf8"), from = src.indexOf("  var REFUSED = {}"), to = src.indexOf("  function loadIcon(im, name) {"); let now = 0, due = [], asked = [];
  if (from < 0) ok("the page remembers refused pictures", false);
  else {
    const go = (ms) => { const end = now + ms; for (;;) { due.sort((a, b) => a[0] - b[0]); if (!due.length || due[0][0] > end) break; const d = due.shift(); now = d[0]; d[1](); } now = end; };
    const iconTry = new Function("performance", "setTimeout", "navigator", "window", "fetch", src.slice(from, to) + " return iconTry;")({ now: () => now }, (f, ms) => due.push([now + ms, f]), { onLine: true }, { addEventListener() {} }, () => Promise.resolve());
    const picture = (says) => { const im = { on: {}, classList: { add() {} }, addEventListener(k, f) { im.on[k] = f; }, gone: false }; Object.defineProperty(im, "src", { set(u) { asked.push(Math.round(now)); due.push([now + 5, () => says() ? im.on.load && im.on.load() : im.onerror()]); } }); iconTry(im, ["/i/1.png"], () => { im.gone = true; }); go(3000); return im; };
    let k = 0; picture(() => k++ > 0); ok("one refusal, then an answer: asked twice", asked.length === 2, asked); go(6e5); asked = [];
    k = 0; const im = picture(() => k++ > 0); ok("one that came back starts afresh: the next busy moment heals too", asked.length === 2 && !im.gone, [asked, im.gone]); go(6e5); asked = [];
    picture(() => false); picture(() => false); picture(() => false); ok("refused twice: not asked again", asked.length === 2, asked); go(5 * 60e3); picture(() => true); ok("and again after five minutes", asked.length === 3, asked);
  } }
(async () => {
  const b = require("./fixture.cjs").attach(await ENGINE.launch());
  // say(source, address) answers 200 or a refusal; source is "own" (/i/) or "io" (maplestory.io)
  const visit = async (size, say) => {
    const phone = size[0] < 1000, c = await b.newContext(Object.assign({ viewport: { width: size[0], height: size[1] }, serviceWorkers: "block" }, phone && ENGINE !== pw.firefox ? { isMobile: true, hasTouch: true } : {})), p = await c.newPage();
    p.asked = {}; p.errs = [];
    await c.route(/classicrank\.com|api\.maplefm\.gg\/hit/, (r) => r.fulfill({ status: 204, body: "" }));
    await c.route(/^https:\/\/maplefm\.gg\/(\?[^#]*)?$|^https:\/\/maplefm\.gg\/assets\/[\w@.-]+\.(js|css|png)/, (r) => { const u = new URL(r.request().url()), f = path.join(ROOT, u.pathname === "/" ? "index.html" : u.pathname); return fs.existsSync(f) ? r.fulfill({ status: 200, contentType: TYPE[f.split(".").pop()] || "text/html", body: fs.readFileSync(f) }) : r.fallback(); });
    const pic = (kind) => (r) => { const u = r.request().url().replace(/\?.*/, ""); p.asked[u] = (p.asked[u] || 0) + 1; const s = say(kind, u); return s === "gone" ? r.abort("internetdisconnected") : r.fulfill({ status: s, contentType: "image/png", headers: { "access-control-allow-origin": "*", "cache-control": "no-store" }, body: s === 200 ? PNG : "" }); };
    await c.route(/^https:\/\/maplefm\.gg\/i\/\d+\.png/, pic("own")); await c.route(/maplestory\.io\//, pic("io"));
    p.line = 0; await c.route(/maplefm\.gg\/i\/missing\.json\?line/, (r) => { p.line++; return say("line") === "gone" ? r.abort("internetdisconnected") : r.fulfill({ status: 200, contentType: "application/json", body: "" }); });
    // every known item has a crop on offer: a page that wrongly turned to them would show one
    await c.route(/data\/icons\/[\w-]+\.json/, (r) => { const f = path.basename(new URL(r.request().url()).pathname, ".json"); return r.fulfill({ status: 200, contentType: "application/json", headers: { "access-control-allow-origin": "*" }, body: JSON.stringify(f === "index" ? Object.keys(CROPS) : CROPS[f] || {}) }); });
    // the page's own stopwatch can be moved on, so the five minutes needn't be waited for
    await c.addInitScript(() => { const real = performance.now.bind(performance); window.__on = 0; performance.now = () => real() + window.__on; });
    p.on("pageerror", (e) => { if (!/^Transition was /.test(e.message)) p.errs.push(e.message); });
    await p.goto("https://maplefm.gg/", { waitUntil: "domcontentloaded" });
    await p.waitForFunction(() => window.fmD && fmD() && fmD().snap && document.querySelectorAll("#rows tr[data-item]").length > 5 && document.querySelectorAll("#chips .cchip").length > 3, null, { timeout: 60000 });
    return p;
  };
  // the list drawn anew, as arriving prices do it: another kind and back
  const redraw = async (p, times) => { for (let i = 0; i < times; i++) { await p.evaluate((i) => { const c = [...document.querySelectorAll("#chips .cchip:not(.all)")]; c[(i >> 1) % 2].click(); }, i); await p.waitForTimeout(250); } };
  const rows = (p) => p.evaluate(() => { const l = [...document.querySelectorAll("#rows tr[data-item]")].slice(0, 10).map((r) => r.querySelector(".itc img")); return { rows: l.length, shown: l.filter((i) => i && i.complete && i.naturalWidth).length, io: l.filter((i) => i && /maplestory/.test(i.src) && i.naturalWidth).length, crops: document.querySelectorAll("img.cap").length }; });
  const most = (p) => Object.entries(p.asked).sort((a, b) => b[1] - a[1])[0] || ["", 0], total = (p) => Object.values(p.asked).reduce((a, b) => a + b, 0);
  for (const [name, size] of [["phone", [390, 844]], ["computer", [1440, 900]]]) {
    if (process.argv[2] && process.argv[2] !== name) continue;
    const n = name + ": "; let r, p;
    let open = false; p = await visit(size, () => open ? 200 : 429); await p.waitForTimeout(3500); await redraw(p, 12); await p.waitForTimeout(3500);
    let t = total(p); await redraw(p, 12); await p.waitForTimeout(500);
    ok(n + "both sources refuse: drawing the list again and again asks for nothing more", t > 20 && total(p) === t, [t, total(p)]);
    r = most(p); ok(n + "and no address was asked more than a handful of times", r[1] > 0 && r[1] < 10, r);
    ok(n + "and our own host is asked only a few times if it is there at all", p.line > 0 && p.line < 12, p.line);
    r = await rows(p); ok(n + "and no crop from a shop window stands in for a known item", r.rows > 4 && r.shown === 0 && r.crops === 0, r);
    r = await p.evaluate(() => document.querySelectorAll("#rows .itc img, #rows .itc canvas").length); ok(n + "and the empty boxes hold nothing", r === 0, r);
    t = total(p); open = true; await p.evaluate(() => { window.__on += 4 * 60e3; }); await redraw(p, 4); await p.waitForTimeout(700);
    ok(n + "four minutes later the refused ones are still left alone", total(p) === t, total(p) - t);
    await p.evaluate(() => { window.__on += 61e3; }); await redraw(p, 4); await p.waitForTimeout(1200);
    r = await rows(p); ok(n + "after five minutes they are asked again and shown", r.rows > 4 && r.shown === r.rows, r);
    t = total(p); await redraw(p, 4); await p.waitForTimeout(500); r = await rows(p); ok(n + "and stay", r.shown === r.rows, r);
    ok(n + "the page reports no error", !p.errs.length, p.errs); await p.context().close();

    p = await visit(size, () => 429); await p.waitForTimeout(3500); await redraw(p, 6); await p.waitForTimeout(3500); await redraw(p, 2); t = total(p);
    await p.evaluate(() => window.dispatchEvent(new Event("online"))); await redraw(p, 2); await p.waitForTimeout(500);
    ok(n + "when the connection comes back they are asked again at once", total(p) > t, [t, total(p)]); await p.context().close();

    p = await visit(size, (k) => k === "io" ? 200 : 429); await p.waitForTimeout(3500); await redraw(p, 12); await p.waitForTimeout(3500); await redraw(p, 12); await p.waitForTimeout(1000);
    r = await rows(p); ok(n + "ours refuses: every row has its picture from the second source", r.rows > 4 && r.io === r.rows, r);
    r = Object.entries(p.asked).filter((e) => /\/i\//.test(e[0])).sort((a, b) => b[1] - a[1])[0]; ok(n + "and ours is asked no more than a handful of times", r && r[1] < 10, r); await p.context().close();

    // a weak signal: nothing gets through, but the browser still calls itself online
    let gone = true; p = await visit(size, () => gone ? "gone" : 200); await p.waitForTimeout(3500); await redraw(p, 4); await p.waitForTimeout(3500); gone = false; await redraw(p, 2); await p.waitForTimeout(3500);
    r = await rows(p); ok(n + "a weak signal is no refusal: back again, the next drawing has every picture", p.line > 0 && r.rows > 4 && r.shown === r.rows, [p.line, r]); await p.context().close();

    // a busy moment: refused for the first second and a half, with the list drawn again in between
    let first = 0, no = 0; p = await visit(size, () => { first = first || Date.now(); if (Date.now() - first < 1500) { no++; return 503; } return 200; }); await redraw(p, 4); await p.waitForTimeout(4500);
    r = await rows(p); ok(n + "a busy moment heals by itself: every row has its picture", r.rows > 4 && r.shown === r.rows, r);
    r = await p.evaluate(() => { const l = [...document.querySelectorAll("#chips .cchip:not(.all) img")]; return { chips: l.length, shown: l.filter((i) => i.naturalWidth).length }; }); ok(n + "and so does every kind above the list", r.chips > 2 && r.shown === r.chips, r);
    first = 0; no = 0; await redraw(p, 4); await p.waitForTimeout(4500); r = await rows(p); ok(n + "and so does the next busy moment", no > 0 && r.shown === r.rows, [no, r]); await p.context().close();
  }
  console.log(bad ? "\n" + bad + " FAILED" : "\nall passed"); await b.close(); process.exit(bad ? 1 : 0);
})().catch((e) => { console.log("FAIL the test stopped | " + e.message); process.exit(1); });

// A redraw of the price list that nobody asked for never holds the page (Dec 27 2026). New scans, or grades worked out,
// built 80 rows at once and held a phone; a tap in that moment waited. The new rows are now
// built a few at a time beside the old ones and put in their place when all are ready.
// The page's clock is made to run 4 ms for every row built, so "a few at a time" is counted, not timed. The quiet redraw is
// held until the test lets it go. Chromium only: it counts on idle callbacks and turns the way Chromium has them. Run: FIXTURE=market-a NODE_PATH=$(npm root -g) node tests/redraw-beside.cjs
const pw = require("playwright"), fs = require("fs"), path = require("path");
const ROOT = process.env.PAGE_ROOT || path.join(__dirname, "..");
let bad = 0; const ok = (n, c, x) => { console.log((c ? "ok   " : "FAIL ") + n + (c ? "" : " | " + JSON.stringify(x).slice(0, 300))); if (!c) bad++; };
const TYPE = { js: "application/javascript", css: "text/css", png: "image/png" };
const slow = () => {
  const now = performance.now.bind(performance), make = document.createElement.bind(document); let extra = 0, turn = 0, open = false;
  performance.now = () => now() + extra; window.__q = []; window.__turns = {}; window.__on = false; window.__at = 0; window.__do = null; window.__made = 0;
  document.createElement = (t, o) => { if (t === "tr" && window.__on) { extra += 4; window.__made++; if (!open) { open = true; turn++; const c = new MessageChannel(); c.port1.onmessage = () => { open = false; }; c.port2.postMessage(0); } window.__turns[turn] = (window.__turns[turn] || 0) + 1; if (window.__do && window.__made === window.__at) { const f = window.__do; window.__do = null; setTimeout(f, 0); } } return make(t, o); };
  const idle = window.requestIdleCallback.bind(window); window.requestIdleCallback = (f, o) => { if (o && o.timeout === 1000) { window.__q.push(f); return 0; } return idle(f, o); };
  // what stood in the list at the end of every turn of the page
  window.__seen = []; document.addEventListener("DOMContentLoaded", () => new MutationObserver(() => { if (window.__on) window.__seen.push(document.querySelectorAll("#prices-view tbody tr[data-item]").length); }).observe(document.getElementById("rows").parentNode, { childList: true, subtree: true }));
  window.__go = (at, f) => { window.__turns = {}; window.__seen = []; window.__made = 0; window.__at = at || 0; window.__do = f || null; window.__on = true; const q = window.__q[window.__q.length - 1]; q(); };
};
(async () => {
  const b = require("./fixture.cjs").attach(await pw.chromium.launch());
  const c = await b.newContext({ viewport: { width: 390, height: 844 } }), p = await c.newPage(), errs = [];
  await c.route(/classicrank\.com|api\.maplefm\.gg\/hit/, (r) => r.fulfill({ status: 204, body: "" }));
  await c.route(/^https:\/\/maplefm\.gg\/(\?[^#]*)?$|^https:\/\/maplefm\.gg\/assets\/[\w@.-]+\.(js|css|png)/, (r) => { const u = new URL(r.request().url()), f = path.join(ROOT, u.pathname === "/" ? "index.html" : u.pathname); return fs.existsSync(f) ? r.fulfill({ status: 200, contentType: TYPE[f.split(".").pop()] || "text/html", body: fs.readFileSync(f) }) : r.fallback(); });
  await c.route(/^https:\/\/maplestory\.io\//, (r) => r.fulfill({ status: 200, contentType: "image/png", body: Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==", "base64") }));   // the site that has the item pictures, slow or away, never decides this
  await p.route(/\/data\/icons\//, (r) => r.fulfill({ status: 404, body: "" }));   // pictures of items without one: not what is looked at here
  p.on("pageerror", (e) => { if (!/^Transition was /.test(e.message)) errs.push(e.message); }); await p.addInitScript(slow);
  await p.goto("https://maplefm.gg/", { waitUntil: "domcontentloaded" });
  await p.waitForFunction(() => window.fmD && fmD() && fmD().snap && window.__q.length, null, { timeout: 60000 }); await p.waitForTimeout(800);
  const items = () => p.evaluate(() => [...document.querySelectorAll("#prices-view tbody tr[data-item]")].map((r) => r.dataset.item));
  const html = () => p.evaluate(() => [...document.querySelectorAll("#rows, .rowg")].map((g) => g.innerHTML).join("").replace(/ class="justin"/g, "").replace(/(<img alt="" decoding="async")[^>]*>/g, "$1>").replace(/\b\d+ ?(s|m|h|d|sec|min|hr)\w* ago|just now/g, "some time ago"));   // the page's clock runs on between two pictures, and an item's picture may come from another address the second time
  // the redraw has come to rest: nothing built for a while
  const rest = async () => { let was = -1; for (let i = 0; i < 100; i++) { await p.waitForTimeout(150); const n = await p.evaluate(() => window.__made); if (n === was) return; was = n; } };
  let r, before = await items();
  await p.evaluate(() => window.__go()); await rest(); r = await p.evaluate(() => ({ most: Math.max(0, ...Object.values(window.__turns)), built: window.__made, seen: window.__seen }));
  ok("the rows are built a few at a time", r.built >= 80 && r.most <= 6, r); ok("the list is never empty or half there meanwhile", r.seen.length > 0 && r.seen.every((n) => n === 80), r);
  ok("the tint of new scans is on the new rows", await p.evaluate(() => { const t = [...document.querySelectorAll("#prices-view tbody tr.justin")]; return t.length > 0; }), 0);
  const quiet = await html(); ok("the same items stand in the same order", (await items()).join() === before.join(), [before.length]);
  await p.evaluate(() => { window.__on = false; });
  // the same list drawn at once (typed and cleared again): not one letter different
  await p.click("#q"); await p.keyboard.type("zz"); await p.waitForTimeout(500); await p.keyboard.press("Control+A"); await p.keyboard.press("Backspace"); await p.waitForTimeout(700); await p.evaluate(() => document.activeElement.blur());
  const plain = await html(); let k = 0; while (k < plain.length && plain[k] === quiet[k]) k++; ok("the rows are the same as when drawn at once", plain === quiet, [plain.slice(Math.max(0, k - 60), k + 60), quiet.slice(Math.max(0, k - 60), k + 60)]);
  // a star pressed while the new rows are being built stays pressed
  const star = () => p.evaluate(() => [...document.querySelectorAll("#prices-view tbody tr[data-item]")].slice(0, 3).map((t) => t.querySelector(".star").getAttribute("aria-pressed")).join());
  await p.evaluate(() => window.__go(20, () => { window.__half = window.__made; document.querySelectorAll("#prices-view tbody .star")[1].click(); })); await rest();
  ok("a star pressed meanwhile stays pressed", (await p.evaluate(() => window.__half)) < 80 && (await star()) === "false,true,false", await star());
  // the redraw starts over after the press, once let go
  await p.evaluate(() => window.__go()); await rest(); ok("and still is after the next redraw", (await star()) === "false,true,false", await star());
  // an item opened meanwhile is the marked row, closed again it is not
  await p.evaluate(() => { const t = document.querySelectorAll("#prices-view tbody tr[data-item]")[2]; window.__name = t.dataset.item; window.__go(20, () => { location.hash = "#item=" + encodeURIComponent(window.__name); }); }); await rest(); await p.evaluate(() => window.__go()); await rest();
  r = await p.evaluate(() => [[...document.querySelectorAll("#prices-view tbody tr.sel")].map((t) => t.dataset.item), window.__name, document.body.className]); ok("an item opened meanwhile is the marked row", r[0].length === 1 && r[0][0] === r[1], r);
  await p.evaluate(() => history.back()); await p.waitForTimeout(600);
  // another order picked meanwhile wins
  await p.evaluate(() => window.__go(20, () => { document.querySelector('thead button[data-k="vol"]').click(); })); await rest(); r = await items(); const up = await p.evaluate(() => document.querySelector('thead button[data-k="vol"]').closest("th").getAttribute("aria-sort"));
  ok("another order picked meanwhile stands", up === "ascending" && r.length === 80 && r.every((n) => !before.includes(n)), [up, r.slice(0, 5)]);
  await p.evaluate(() => window.__go()); await rest(); ok("and still does after the next redraw", (await items()).join() === r.join(), (await items()).slice(0, 5));
  // a search typed meanwhile wins, also one with as many rows: the list on its way was made for the board without it
  await p.evaluate(() => window.__go(20, () => { document.documentElement.classList.add("fm-scrolling"); const q = document.getElementById("q"); q.value = "scroll"; q.dispatchEvent(new Event("input", { bubbles: true })); })); await p.waitForTimeout(900);
  await p.evaluate(() => document.documentElement.classList.remove("fm-scrolling")); await p.waitForTimeout(500); await rest(); r = await items();
  ok("a search typed meanwhile stands", r.length === 80 && r.every((n) => /scroll/i.test(n)), r.slice(0, 4)); await p.click("#q"); await p.keyboard.press("Control+A"); await p.keyboard.press("Backspace"); await p.waitForTimeout(700); await p.evaluate(() => document.activeElement.blur());
  // the list goes on below, in one piece
  await p.evaluate(() => { window.__on = false; }); for (let i = 0; i < 2; i++) { await p.evaluate(() => { const m = document.querySelector("#prices-view .rowmore"); if (m && !m.disabled) m.click(); }); await p.waitForTimeout(700); }
  r = await items(); ok("more rows still come at the end of the list, none twice", r.length > 80 && new Set(r).size === r.length, [r.length, new Set(r).size]);
  // while the page moves the new rows wait
  const long = r.length; await p.evaluate(() => { window.__go(20, () => { document.documentElement.classList.add("fm-scrolling"); }); }); await p.waitForTimeout(900); const mid = await p.evaluate(() => [window.__made, window.__seen.length]);
  await p.evaluate(() => document.documentElement.classList.remove("fm-scrolling")); await rest(); r = await p.evaluate(() => [window.__made, window.__seen]); ok("while the page is scrolled the redraw waits, then ends", mid[0] < 80 && mid[1] === 0 && r[1].length > 0 && r[1].every((n) => n >= long), [mid, r, long]);
  // a visitor who swipes on just as a redraw begins: the old list goes on growing, the new one then has as many rows
  // (found by the separate check: the list ended at row 80, "Loading more" stood there and nothing came)
  await p.evaluate(() => { window.__on = false; const q = document.getElementById("q"); q.value = "zz"; q.dispatchEvent(new Event("input", { bubbles: true })); }); await p.waitForTimeout(700);
  await p.evaluate(() => { const q = document.getElementById("q"); q.value = ""; q.dispatchEvent(new Event("input", { bubbles: true })); }); await p.waitForTimeout(700); await p.evaluate(() => scrollTo(0, 0)); await p.waitForTimeout(400);
  const from = (await items()).length, calls = await p.evaluate(() => window.__q.length);
  await p.evaluate(() => new Promise((f) => setTimeout(f, 6000) && window.__go(12, () => { window.__half = window.__made; document.documentElement.classList.add("fm-scrolling"); window.__keep = setInterval(() => document.documentElement.classList.add("fm-scrolling"), 20); document.querySelector("#prices-view .rowmore").click(); setTimeout(f, 1500); })));
  r = await p.evaluate(() => ({ half: window.__half, rows: document.querySelectorAll("#prices-view tbody tr[data-item]").length })); ok("a visitor who scrolls on during a redraw gets more rows", from === 80 && r.half < 80 && r.rows > 80, [from, r]);
  await p.evaluate(() => { clearInterval(window.__keep); document.documentElement.classList.remove("fm-scrolling"); }); const grown = (await items()).length; await p.waitForTimeout(900);
  const again = await p.evaluate(() => window.__q.length); ok("and the redraw starts over, for the longer list", again > calls, [calls, again]);
  await p.evaluate(() => window.__go()); await rest(); r = await items(); ok("then the new list is as long as the old one was, none twice", r.length >= grown && new Set(r).size === r.length, [r.length, grown]);
  const end = r.length; await p.evaluate(() => { window.__on = false; document.querySelector("#prices-view .rowmore").click(); }); await p.waitForTimeout(900); r = await items(); ok("and goes on at its end", r.length > end && new Set(r).size === r.length, [r.length, end]);
  // two redraws, the second before the first is done: only the second one's rows come
  await p.evaluate(() => { scrollTo(0, 0); }); await p.waitForTimeout(500);
  await p.evaluate(() => window.__go(20, () => { const i = fmD().byName[document.querySelector("#prices-view tbody tr[data-item]").dataset.item]; window.__i = i; window.__was = i.baseName; i.baseName = "Made Up Name"; const f = window.__q[window.__q.length - 1]; f(); })); await rest();
  r = await p.evaluate(() => { window.__i.baseName = window.__was; return [window.__seen.length, document.querySelector("#prices-view tbody tr[data-item] .nm b").textContent]; }); ok("of two redraws only the later one is put in place", r[0] === 1 && r[1] === "Made Up Name", r);
  // the keyboard, moved to a row meanwhile, stands on that row of the new list
  await p.evaluate(() => window.__go(20, () => { const t = document.querySelectorAll("#prices-view tbody tr[data-item]")[4]; window.__old = t; window.__name = t.dataset.item; t.focus({ preventScroll: true }); })); await rest();
  r = await p.evaluate(() => { const a = document.activeElement, t = a.closest("tr"); return [a === t, t && t.dataset.item, window.__name, !!t && t !== window.__old]; }); ok("the keyboard stays where it was moved meanwhile", r[0] && r[1] === r[2] && r[3], r); await p.evaluate(() => document.activeElement.blur());
  // a finger that comes down while the rows are built: nothing is swapped until it is up again
  await p.evaluate(() => window.__go(20, () => { window.__old = document.querySelector("#prices-view tbody tr[data-item]"); window.__old.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true })); })); await p.waitForTimeout(1500);
  r = await p.evaluate(() => window.__old.isConnected); await p.evaluate(() => window.__old.dispatchEvent(new PointerEvent("pointerup", { bubbles: true }))); await p.waitForTimeout(700); await p.evaluate(() => window.__go()); await rest();
  ok("nothing is swapped under a finger", r && await p.evaluate(() => !window.__old.isConnected), r);
  // the Space key held down on a button is a press too
  await p.evaluate(() => { window.__old = document.querySelector("#prices-view tbody tr[data-item]"); document.querySelector("#prices-view .rowmore").focus({ preventScroll: true }); }); await p.evaluate(() => window.__go(20, () => { document.activeElement.dispatchEvent(new KeyboardEvent("keydown", { key: " ", bubbles: true })); })); await rest(); await p.waitForTimeout(400);
  r = await p.evaluate(() => window.__old.isConnected); await p.evaluate(() => document.activeElement.dispatchEvent(new KeyboardEvent("keyup", { key: " ", bubbles: true }))); await p.waitForTimeout(600); await rest(); ok("nor under the Space key, and it comes right after", r && await p.evaluate(() => !window.__old.isConnected), r); await p.evaluate(() => document.activeElement.blur());
  // what a visitor asks for is there at once, in the same moment as the press
  r = await p.evaluate(() => { const of = () => [...document.querySelectorAll("#prices-view tbody tr[data-item]")].map((t) => t.dataset.item).join(), a = of(); document.querySelector('thead button[data-k="best"]').click(); return a !== of(); }); ok("another order asked for is drawn at once", r, r);
  // a tab in the background is drawn at once
  const now = (await items()).length; await p.evaluate(() => { Object.defineProperty(document, "hidden", { configurable: true, get: () => true }); window.__go(); }); r = await p.evaluate(() => window.__made); ok("a tab in the background is drawn at once", r >= now, [r, now]);
  await p.evaluate(() => { delete document.hidden; window.__on = false; });
  ok("no script errors", !errs.length, errs);
  // on a computer the list grows by itself in its own box, also while the new rows are built
  const c2 = await b.newContext({ viewport: { width: 1440, height: 900 } }), d = await c2.newPage(); d.on("pageerror", (e) => { if (!/^Transition was /.test(e.message)) errs.push(e.message); }); await d.addInitScript(slow);
  await c2.route(/classicrank\.com|api\.maplefm\.gg\/hit/, (r) => r.fulfill({ status: 204, body: "" })); await d.route(/\/data\/icons\//, (r) => r.fulfill({ status: 404, body: "" }));
  await c2.route(/^https:\/\/maplefm\.gg\/(\?[^#]*)?$|^https:\/\/maplefm\.gg\/assets\/[\w@.-]+\.(js|css|png)/, (r) => { const u = new URL(r.request().url()), f = path.join(ROOT, u.pathname === "/" ? "index.html" : u.pathname); return fs.existsSync(f) ? r.fulfill({ status: 200, contentType: TYPE[f.split(".").pop()] || "text/html", body: fs.readFileSync(f) }) : r.fallback(); });
  await d.goto("https://maplefm.gg/", { waitUntil: "domcontentloaded" }); await d.waitForFunction(() => window.fmD && fmD() && fmD().snap && window.__q.length, null, { timeout: 60000 }); await d.waitForTimeout(1500);
  // a redraw that a visitor's own takes the place of: the tint of the new scans comes all the same, with the visitor's
  await d.evaluate(() => window.__go(20, () => { document.documentElement.classList.add("fm-scrolling"); const q = document.getElementById("q"); q.dispatchEvent(new Event("input", { bubbles: true })); })); await d.waitForTimeout(900);
  r = await d.evaluate(() => { const n = document.querySelectorAll("#prices-view tbody tr.justin").length; document.documentElement.classList.remove("fm-scrolling"); return [n, window.__made]; }); ok("the tint also comes when a visitor's redraw goes first", r[0] > 0 && r[1] > 80, r); await d.waitForTimeout(500);
  const cnt = () => d.evaluate(() => document.querySelectorAll("#prices-view tbody tr[data-item]").length), c0 = await cnt();
  await d.evaluate(() => window.__go(12, () => { window.__half = window.__made; document.documentElement.classList.add("fm-scrolling"); window.__keep = setInterval(() => document.documentElement.classList.add("fm-scrolling"), 20); const x = document.querySelector("#rows").closest(".tbox"); x.scrollTop = x.scrollHeight; })); await d.waitForTimeout(2500);
  const top = () => d.evaluate(() => { const x = document.querySelector("#rows").closest(".tbox"), y = x.getBoundingClientRect().top + 60; const t = [...document.querySelectorAll("#prices-view tbody tr[data-item]")].find((e) => e.getBoundingClientRect().top >= y); return [x.scrollTop, t && t.dataset.item]; });
  const tA = await top(), c1 = await cnt(), half = await d.evaluate(() => { clearInterval(window.__keep); document.documentElement.classList.remove("fm-scrolling"); return window.__half; }); await d.waitForTimeout(900);
  ok("on a computer the old list grows meanwhile", c1 > c0 && half < c0, [c0, c1, half]); const t0 = await top(); ok("and no shorter one is put in its place", t0.join() === tA.join() && !(await d.evaluate(() => window.__seen)).some((n, k, l) => k && n < l[k - 1]), [tA, t0]);
  await d.evaluate(() => { window.__old = document.querySelector("#prices-view tbody tr[data-item]"); window.__go(); }); for (let i = 0, w = -1, n; i < 60 && (n = await d.evaluate(() => window.__made)) !== w; i++) { w = n; await d.waitForTimeout(200); }
  r = [await d.evaluate(() => window.__old.isConnected), await cnt(), await top()]; ok("then the new list is as long, and the reader's place stays", !r[0] && r[1] >= c1 && r[2].join() === t0.join() && t0[0] > 500, [r, c1, t0]);
  ok("no script errors on a computer", !errs.length, errs);
  await b.close(); console.log(bad ? "\n" + bad + " FAILED" : "\nall passed"); process.exit(bad ? 1 : 0);
})().catch((e) => { console.log("FAIL the test itself broke | " + e.message); process.exit(1); });

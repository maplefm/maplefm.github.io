// The phone layout (owner approved Dec 22 2026: one bar; names Prices, Deals, My Items, Trade and More agreed later that day). Checks what a
// player gets, not only what is drawn: every feature is reachable, nothing floats over the page, the last listing can be
// read above the bar, no page scrolls sideways, and going back from an item returns to the same place, sort and filters.
// Upright and turned phones, a folding phone at the owner's own two sizes, and a tablet. Recorded market, made-up members.
//
// Run: NODE_PATH=$(npm root -g) node tests/phone-layout.cjs [size,size]     ENGINE=webkit|firefox   ROOT=<checkout>
process.env.FIXTURE = process.env.FIXTURE || "market-a";
const pw = require("playwright"), fs = require("fs"), path = require("path"), ROOT = process.env.ROOT || path.join(__dirname, ".."), FX = require("./fixture.cjs"), ENG = process.env.ENGINE || "chromium";
const SIZES = { zoom: [195, 332], small: [320, 568], phone: [390, 664], phoneL: [844, 340], fold: [669, 835], foldL: [871, 547], tablet: [820, 1106], desk: [1366, 768] };
const MIME = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".json": "application/json", ".png": "image/png", ".svg": "image/svg+xml", ".woff2": "font/woff2" }, cors = { "access-control-allow-origin": "https://maplefm.gg", "access-control-allow-credentials": "true" };
const J = (r, j) => r.fulfill({ status: 200, headers: cors, contentType: "application/json", body: JSON.stringify(j) });
let bad = 0, n = 0; const ok = (s, t, c, note) => { n++; if (!c) bad++; console.log((c ? "ok   " : "FAIL ") + ENG + " " + s + ": " + t + (c || note === undefined ? "" : " | " + (typeof note === "string" ? note : JSON.stringify(note)))); };
async function open(b, s, o = {}) {
  const [w, h] = SIZES[s], touch = s !== "desk", c = await b.newContext(Object.assign({ viewport: { width: w, height: h }, hasTouch: touch, serviceWorkers: "block", colorScheme: "dark" }, ENG === "firefox" ? {} : { isMobile: touch }));
  await c.route(/^https:\/\/maplefm\.gg\//, (r) => { let f = path.join(ROOT, decodeURIComponent(new URL(r.request().url()).pathname)); if (f.endsWith(path.sep)) f += "index.html"; return fs.existsSync(f) && fs.statSync(f).isFile() ? r.fulfill({ status: 200, contentType: MIME[path.extname(f)] || "application/octet-stream", body: fs.readFileSync(f) }) : r.fulfill({ status: 404, body: "" }); });
  await FX.use(c, {});
  await c.route(/\/data\/(live\.)?(sig|live)(\?|$)/, (r) => r.fulfill({ status: 404, headers: { "access-control-allow-origin": "*" }, body: "" }));   // a slow run lasts past the page's next look for newer prices: there are none here
  await c.route(/\/live\/data\/icons\/index\.json/, (r) => J(r, []));   // the pack holds no shop-window crops
  // the other pages' own files come from the checkout, and what only a signed-in account has is empty
  await c.route(/(maplefm\.gg|\/live)\/data\/(itemdb|play|world|trainruns|fmrooms)\.json/, (r) => { const f = path.join(ROOT, "data", path.basename(new URL(r.request().url()).pathname)); return fs.existsSync(f) ? r.fulfill({ status: 200, headers: cors, contentType: "application/json", body: fs.readFileSync(f) }) : r.fulfill({ status: 404, headers: cors, body: "" }); });
  await c.route(/api\.maplefm\.gg\/(market\?mine=1|me\/quests|earn\/)/, (r) => J(r, {})); if (o.page) await c.route(/summary-public\.json\?m=/, (r) => r.fulfill({ status: 404, headers: cors, body: "" }));
  if (o.member) { await c.route(/^https:\/\/api\.maplefm\.gg\/me$/, (r) => J(r, { signedIn: true, account: { id: "900000000000000002", name: "sample", club: true, watchers: [] } })); await c.route(/^https:\/\/api\.maplefm\.gg\/me\/settings/, (r) => J(r, { settings: {}, updated: 0 })); await c.route(/^https:\/\/api\.maplefm\.gg\/deals\/mega/, (r) => J(r, { world: "Windia", deals: [] })); }
  if (o.init) await c.addInitScript(o.init, o.initArg);
  const p = await c.newPage(); p.errs = []; p.on("pageerror", (e) => p.errs.push(e.message)); await p.goto("https://maplefm.gg/" + (o.page || "") + (o.hash || ""), { waitUntil: "domcontentloaded" });
  if (!o.page) await p.waitForFunction((h) => window.fmD && fmD() && fmD().snap && (h || document.querySelector("#rows tr")), o.hash === "#mega", { timeout: 60000 }); await p.waitForTimeout(600); return p;
}
const hit = (p, sel, touch = true) => touch ? p.locator(sel).first().tap() : p.locator(sel).first().click();
// is the middle of this element what a finger would touch, inside the screen?
const reach = (p, sel) => p.evaluate((q) => { const e = [...document.querySelectorAll(q)].filter((x) => x.offsetHeight).pop(); if (!e) return "missing"; const r = e.getBoundingClientRect(), x = r.left + Math.min(r.width / 2, innerWidth / 2), y = r.top + r.height / 2; if (r.top < 0 || r.bottom > innerHeight + .5) return "off screen " + Math.round(r.top) + "-" + Math.round(r.bottom) + " of " + innerHeight; const t = document.elementFromPoint(x, y); return !!t && (e.contains(t) || t.contains(e)) || "covered by " + (t && (t.id || t.className)); }, sel);
// anything pinned over the page that isn't the bar, the top row or its search box
const floats = (p) => p.evaluate(() => [...document.querySelectorAll("body *")].filter((e) => { const c = getComputedStyle(e), r = e.getBoundingClientRect(); return c.position === "fixed" && c.visibility !== "hidden" && +c.opacity > .05 && c.pointerEvents !== "none" && r.width > 4 && r.height > 4 && r.bottom > 60 && r.top < innerHeight && !e.closest(".nb"); }).map((e) => e.id || e.className.toString() || e.tagName));

async function home(b, s, member) {
  const p = await open(b, s, { member }), who = s + (member ? " member" : " signed out"), side = s === "foldL" || s === "phoneL";
  const bar = await p.evaluate(() => [...document.querySelectorAll(".nb a")].map((a) => { const r = a.getBoundingClientRect(); return [a.innerText.trim(), Math.round(Math.min(r.width, r.height)), r.left >= 0 && r.right <= innerWidth && r.top >= 0 && r.bottom <= innerHeight, a.scrollWidth <= a.clientWidth + 1]; }));
  ok(who, "the bar has its five places, all on screen, big enough and unclipped", bar.map((a) => a[0]).join() === "Prices,Deals,My Items,Trade,More" && bar.every((a) => a[1] >= 44 && a[2] && a[3]), bar);
  ok(who, "no sideways scrolling", await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth)); ok(who, "nothing floats over the list", !(await floats(p)).length, await floats(p));
  const first = await p.evaluate(() => { const r = document.querySelector("#rows tr").getBoundingClientRect(); return [Math.round(r.top), innerHeight]; }); ok(who, "the first item shows without scrolling", first[0] < first[1] - (side ? 40 : 110), first);
  // Dec 22 2026, design C: a row is the item, its price, its change and its sales; the star is in the item's own card, and
  // the order of the list is in Sort & filter. The whole row opens the item, right up to its edges
  const edge = await p.evaluate(() => { const r = document.querySelector("#rows tr[data-item]"), b = r.getBoundingClientRect(), on = (x, y) => { const t = document.elementFromPoint(x, y); return !!t && r.contains(t); }; return [on(b.left + 6, b.top + 3), on(b.right - 6, b.bottom - 3), on(b.left + b.width / 2, b.top + b.height / 2), Math.round(b.height)]; });
  ok(who, "the whole of a price row can be tapped, and it is tall enough for a thumb", edge[0] && edge[1] && edge[2] && edge[3] >= 44, edge);
  const name = await p.evaluate(() => document.querySelector("#rows tr[data-item]").dataset.item); await p.locator("#rows tr[data-item]").first().tap(); await p.waitForTimeout(700);
  const star = "#side .cstar:visible"; const has = await p.locator(star).count(); ok(who, "the star is in the item's card", has > 0, has);
  if (has) { const st = () => p.locator(star).first().getAttribute("aria-pressed"), a = await st(); await p.locator(star).first().tap(); await p.waitForTimeout(300); const c = await st(); ok(who, "a tap on it stars the item and keeps the card open", a !== c && c === "true" && await p.evaluate(() => /item=/.test(location.hash)), [a, c]); await p.locator(star).first().tap(); await p.waitForTimeout(200); }
  await hit(p, "#sheetback"); await p.waitForTimeout(500); const order = () => p.evaluate(() => [...document.querySelectorAll("#rows tr[data-item]")].slice(0, 5).map((r) => r.dataset.item).join()); const o0 = await order();
  await hit(p, "#fbtn"); await p.waitForTimeout(300); const sheet = await p.evaluate(() => { const b = document.getElementById("fbox"), k = [...document.querySelectorAll("#fsort button")]; return { open: !b.hidden, sort: k.length, big: k.every((e) => e.getBoundingClientRect().height >= 40), done: (document.getElementById("fdone").innerText || "") }; });
  ok(who, "Sort & filter opens a sheet with the orders and a way back to the prices", sheet.open && sheet.sort >= 4 && sheet.big && /Show [\d,]+ prices/.test(sheet.done), sheet); await p.locator("#fsort button", { hasText: "price" }).first().tap(); await p.waitForTimeout(400);   // one tap picks the order and closes the sheet
 
  ok(who, "a new order is picked there and the list follows", (await order()) !== o0 && await p.evaluate(() => document.getElementById("fbox").hidden), [o0, await order()]); await p.reload({ waitUntil: "domcontentloaded" }); await p.waitForFunction(() => window.fmD && fmD() && fmD().snap && document.querySelector("#rows tr"), null, { timeout: 60000 }); await p.waitForTimeout(600);
  for (let i = 0, h = 0; i < 40; i++) { const now = await p.evaluate(() => { scrollTo(0, 1e7); return document.documentElement.scrollHeight; }); if (now === h && i > 2) break; h = now; await p.waitForTimeout(300); }   // the list adds rows as it is scrolled: go on until the page stops growing
  let end; ok(who, "the end of the page can be read above the bar", await p.evaluate(() => { const f = [...document.querySelectorAll("footer, #rows tr, .rowg tr")].filter((e) => e.offsetHeight).pop().getBoundingClientRect(), b = document.querySelector(".nb").getBoundingClientRect(), top = b.width > innerWidth / 2 ? b.top : innerHeight; return [f.bottom <= top + 1, Math.round(f.bottom), Math.round(top)]; }).then((r) => (end = r)[0]), end);
  if (s === "phone" || s === "small") { const z = p.viewportSize(), at = () => p.evaluate(() => { const r = document.querySelector(".nb").getBoundingClientRect(); return [Math.round(r.width) === innerWidth, Math.round(r.bottom) === innerHeight]; });   // some browsers shrink the page while the keyboard is up
    await p.setViewportSize({ width: z.width, height: 300 }); await p.waitForTimeout(250); const k = await at(); await p.setViewportSize(z); await p.waitForTimeout(250); ok(who, "the bar stays at the bottom while the keyboard is up", k[0] && k[1], k); }
  // More: each entry does its job
  await p.evaluate(() => scrollTo(0, 0)); await hit(p, '.nb [data-nb="more"]'); await p.waitForTimeout(300); const more = await p.evaluate(() => [...document.querySelectorAll(".nbm a, .nbm button")].map((e) => { const r = e.getBoundingClientRect(); return [e.innerText.trim().replace(/\s+/g, " "), r.top >= 0 && r.bottom <= innerHeight && r.right <= innerWidth && r.height >= 44]; }));
  ok(who, "More holds Quests, Training, Earn, Recent sales and Feedback, all on screen", ["Quests", "Training", "Earn", "Recent sales", "Feedback"].every((k) => more.some((m) => m[0].startsWith(k) && m[1])), more);
  await p.keyboard.press("Escape"); await p.waitForTimeout(200); ok(who, "Escape closes More", !(await p.evaluate(() => { const m = document.querySelector(".nbm"); return m && !!m.offsetHeight; })));
  for (const [label, sel] of [["Recent sales", ".drawer.open"], ["Feedback", "dialog[open], .fbwrap.open, .fbbox"]]) { await hit(p, '.nb [data-nb="more"]'); await p.waitForTimeout(250); await p.locator(".nbm a, .nbm button", { hasText: label }).first().tap(); await p.waitForTimeout(700); const see = await p.evaluate((q) => [...document.querySelectorAll(q)].some((e) => { const r = e.getBoundingClientRect(); return r.height > 40 && r.top < innerHeight && r.bottom > 0; }), sel); ok(who, label + " opens from More", see); await p.keyboard.press("Escape"); await p.waitForTimeout(300); await p.evaluate(() => document.querySelectorAll("dialog[open]").forEach((d) => d.close())); }
  ok(who, "no script errors", !p.errs.length, p.errs[0]); await p.context().close();
}
async function back(b, s) {
  const p = await open(b, s, { member: true }); await hit(p, '.nb [data-nb="deals"]'); await p.waitForTimeout(400); await hit(p, "#tab-deals"); await p.waitForSelector("#deal-rows tr[data-item]", { timeout: 20000 }); await p.waitForTimeout(500);
  await p.locator('#deal-list .dl-seg button[data-k="off"]').tap(); await p.waitForTimeout(300); await p.evaluate(() => scrollTo(0, 900)); await p.waitForTimeout(400);
  const at = await p.evaluate(() => [Math.round(scrollY), document.querySelector("#deal-rows tr[data-item]").dataset.id]);
  await p.evaluate(() => [...document.querySelectorAll("#deal-rows tr[data-item]")].find((e) => e.getBoundingClientRect().top > 120).querySelector(".dl-nm").click()); await p.waitForFunction(() => document.body.classList.contains("sheet")); await p.waitForTimeout(700);
  ok(s, "an item's Back button is there", (await reach(p, "#sheetback")) === true, await reach(p, "#sheetback")); await hit(p, "#sheetback"); await p.waitForTimeout(700);
  const z = await p.evaluate(() => [Math.round(scrollY), document.querySelector("#deal-rows tr[data-item]").dataset.id, document.querySelector('#deal-list .dl-seg button[data-k="off"]').getAttribute("aria-pressed"), document.querySelector('.nb [data-nb="deals"]').hasAttribute("aria-current")]);
  ok(s, "Back returns to the same place, order and tab", Math.abs(z[0] - at[0]) < 4 && z[1] === at[1] && z[2] === "true" && z[3], [at, z]);
  await hit(p, '.nb [data-nb="prices"], .nb [data-nb="board"]'); await p.waitForTimeout(400); await hit(p, '.nb [data-nb="deals"]'); await p.waitForTimeout(600);
  ok(s, "going to Prices and back to Deals keeps the place", Math.abs(await p.evaluate(() => scrollY) - at[0]) < 4, await p.evaluate(() => scrollY));
  // the item card: the last thing in it can be read
  await p.evaluate(() => { location.hash = "item=" + encodeURIComponent("Steely Throwing-Knives"); }); await p.waitForSelector(".side .soldbtn", { timeout: 20000 }); await p.waitForTimeout(500); await p.evaluate(() => { const e = document.getElementById("side"); e.scrollTop = 1e6; }); await p.waitForTimeout(400); const l = await reach(p, "#side #icred, #side .icred"); ok(s, "the end of an item card can be read", l === true, l);
  ok(s, "the item card never scrolls sideways", await p.evaluate(() => { const e = document.getElementById("side"); return e.scrollWidth <= e.clientWidth + 1 || [e.scrollWidth, e.clientWidth]; }) === true); await p.context().close();
}
async function page(b, s, u) {
  const p = await open(b, s, { page: u }); const r = await p.evaluate(() => ({ over: document.documentElement.scrollWidth - Math.max(innerWidth, document.documentElement.clientWidth), bar: [...document.querySelectorAll(".nb a")].filter((a) => a.offsetHeight).length, on: document.querySelectorAll(".nb a[aria-current]").length, wide: [...document.querySelectorAll("body *")].filter((e) => e.getBoundingClientRect().right > innerWidth + .01).slice(0, 3).map((e) => e.tagName + "." + e.className + " " + e.getBoundingClientRect().right) })); const f = await floats(p);
  ok(s, u + ": bar, one place lit, nothing sideways, nothing floating", r.over <= 0 && r.bar === 5 && r.on === 1 && !f.length, [r, f]);
  await hit(p, '.nb [data-nb="more"]'); await p.waitForTimeout(300); ok(s, u + ": More opens", await p.evaluate(() => { const m = document.querySelector(".nbm"); return !!m && m.offsetHeight > 100; })); ok(s, u + ": no script errors", !p.errs.length, p.errs[0]); await p.context().close();
}
// a shop row on an item: every word and button in it has room of its own
async function shops(b, s) {
  const p = await open(b, s, { member: true, hash: "#item=" + encodeURIComponent("Steely Throwing Knives") }); await p.waitForSelector(".lbuy .li .soldbtn", { timeout: 20000 }); await p.waitForTimeout(500);
  const tight = await p.evaluate(() => [...document.querySelectorAll(".lbuy .li")].filter((e) => e.offsetHeight).slice(0, 12).map((e) => { const B = e.querySelector(".soldbtn").getBoundingClientRect(), w = document.createTreeWalker(e, NodeFilter.SHOW_TEXT); let t; while ((t = w.nextNode())) { if (!t.data.trim() || t.parentElement.closest(".soldbtn")) continue; const g = document.createRange(); g.selectNodeContents(t); const z = g.getBoundingClientRect(), P = t.parentElement.getBoundingClientRect(), r = { width: z.width, left: z.left, right: Math.min(z.right, Math.max(P.right, P.left + 1)), top: z.top, bottom: z.bottom }; if (r.width && r.left < B.right + 4 && r.right > B.left - 4 && r.top < B.bottom && r.bottom > B.top) return t.data + " against the button"; } return ""; }).filter(Boolean));
  ok(s, "shop rows: nothing touches the Report sold button", !tight.length, tight.slice(0, 3));
  if (s !== "desk") {   // the invisible tap boxes: one without its own control behind it covers its neighbours, as it did on these tabs
    const on = () => p.evaluate(() => [...document.querySelectorAll(".wtb .ltab")].findIndex((e) => e.classList.contains("on"))), hit = [];
    for (const i of [1, 0]) for (const f of [.1, .5, .9]) { await p.locator(".wtb .ltab").nth(1 - i).evaluate((e) => e.click()); const r = await p.locator(".wtb .ltab").nth(i).boundingBox(); await p.touchscreen.tap(r.x + r.width * f, r.y + r.height / 2); await p.waitForTimeout(80); hit.push([i, await on()]); }
    ok(s, "tapping Where to buy or Recent sales anywhere opens that one", hit.every((h) => h[0] === h[1]), hit);
    const loose = () => p.evaluate(() => [...document.querySelectorAll("body *")].filter((e) => { if (!e.offsetHeight || getComputedStyle(e).position !== "static") return false; const a = getComputedStyle(e, "::after"); return a.content === '""' && a.position === "absolute"; }).map((e) => e.tagName + "." + e.className).filter((x, i, L) => L.indexOf(x) === i));
    const L = await loose(); await p.evaluate(() => { location.hash = ""; }); await p.waitForTimeout(500); L.push(...await loose()); await p.evaluate(() => document.getElementById("tab-mega").click()); await p.waitForTimeout(700); L.push(...await loose());
    ok(s, "every invisible tap box belongs to its own control", !L.length, L);
  }
  if (s !== "desk" && ENG !== "firefox") {   // a pointer left lying on a shop's place (after a reload, say) opens no map over the list; a tap does
    const q = await open(b, s, { member: true, hash: "#item=" + encodeURIComponent("Steely Throwing Knives") }); await q.waitForSelector(".lbuy .li .pin", { timeout: 20000 }); await q.waitForTimeout(500);
    const pin = q.locator(".lbuy .li .pin").first(), map = () => q.locator(".pinpop").count(); await pin.scrollIntoViewIfNeeded(); await pin.hover(); await q.waitForTimeout(250); const lying = await map(); await pin.tap(); await q.waitForTimeout(250); const tapped = await map(); await q.context().close();
    ok(s, "the shop map opens on a tap, never by itself", !lying && tapped === 1, [lying, tapped]);
  }
  await p.context().close();
}
// rows arrive in batches: a new order while one is on its way must leave no row out, twice or in the wrong place, and being
// at the page's foot must not pull in the whole list
async function batches(b, s) {
  const p = await open(b, s, { member: true });
  const r = await p.evaluate(async () => {
    const F = (n) => new Promise((ok) => { const f = () => (n-- > 0 ? requestAnimationFrame(f) : ok()); f(); }), rows = () => [...document.querySelectorAll("#rows tr[data-item], .rowg tr[data-item]")], out = [];
    const calm = async () => { for (let k = 0, n = -1; k < 25; k++) { await F(3); const m = rows().length; if (m !== n) k = 0; n = m; } };
    const by = [...document.querySelectorAll("#prices-view thead button")].find((x) => /typical/i.test(x.textContent));
    for (const wait of [2, 6, 12]) {
      const more = document.querySelector("#prices-view .more-row"); if (!more) { out.push({ wait, all: rows().length }); break; }
      more.scrollIntoView({ block: "end" }); if (innerWidth < 1000) more.querySelector("button").click(); await F(wait); by.click(); await calm(); scrollTo(0, document.documentElement.scrollHeight); await calm();
      const L = rows().map((e) => e.dataset.item), T = L.map((n) => (fmD().list.find((i) => i.item === n) || {}).typ || 0);
      out.push({ wait, n: L.length, twice: L.length - new Set(L).size, order: T.every((x, k) => !k || x >= T[k - 1]) || T.every((x, k) => !k || x <= T[k - 1]) });
    }
    return out;
  });
  ok(s, "a new order while rows are arriving: none missing, none twice, in order, and never the whole list at once", r.length === 3 && r.every((x) => x.n >= 80 && x.n <= 400 && !x.twice && x.order), r);
  if (s === "phone") { const q = await open(b, s, { member: true });   // what is under the list can be read and tapped: it stays put, and the list goes on when asked
    const at = () => q.evaluate(() => ({ y: Math.round(document.querySelector("#btog").getBoundingClientRect().top), n: document.querySelectorAll("#rows tr[data-item], .rowg tr[data-item]").length }));
    await q.locator("#btog").scrollIntoViewIfNeeded(); await q.waitForTimeout(300); const a = await at(); await q.waitForTimeout(1500); const c = await at(); ok(s, "Scanner Ranks under the list can be reached and stays where it is", a.y > 0 && a.y < q.viewportSize().height && a.y === c.y && a.n === c.n, [a, c]);
    const end = await q.evaluate(async () => { for (let k = 0; k < 90; k++) { scrollBy(0, 300); await new Promise((ok) => setTimeout(ok, 30)); } const f = document.querySelector("#clubfoot").getBoundingClientRect(); return { n: document.querySelectorAll("#rows tr[data-item], .rowg tr[data-item]").length, foot: f.top < innerHeight && f.bottom > 0, screens: +(document.documentElement.scrollHeight / innerHeight).toFixed(1) }; }); ok(s, "scrolling on reaches the foot of the page: no price comes by itself", end.foot && end.n === a.n, end);
    await q.evaluate(() => document.querySelector(".rowmore").scrollIntoView({ block: "center" })); await q.waitForTimeout(300); const top = await q.evaluate(() => Math.round(document.querySelector(".more-row").getBoundingClientRect().top)); await q.locator(".rowmore").tap(); await q.waitForTimeout(1500);
    const m = await q.evaluate(() => { const L = [...document.querySelectorAll("#rows tr[data-item], .rowg tr[data-item]")]; return { n: L.length, next: Math.round(L[80].getBoundingClientRect().top), more: document.querySelectorAll(".rowmore").length }; }); ok(s, "Show more prices adds the next 80, starting where the button was", m.n === a.n + 80 && Math.abs(m.next - top) < 3 && m.more === 1, [a.n, top, m]);
    // a made-up listing lands (the page asks every 20 seconds) and the list is drawn again: the keyboard stays on the star it was on (on the row, where a design shows no star in it)
    let docs = []; const CORS = { "access-control-allow-origin": "https://maplefm.gg", "access-control-allow-credentials": "true" }, now = await q.evaluate(() => Date.now());
    await q.context().route(/\/data\/fast/, (r) => { const d = docs; docs = []; return r.fulfill({ status: 200, headers: CORS, contentType: "application/json", body: JSON.stringify({ at: now, docs: d }) }); });
    docs = [{ src: "watcher-shop", who: "Guest", at: now, rows: [{ i: "Steely Throwing Knives", p: 13500000, q: 1, s: "MadeUp", r: 3, c: 2, t: Math.floor(now / 1000) }] }];
    const kept = await q.evaluate(() => new Promise((done) => { const L = () => [...document.querySelectorAll("#rows tr[data-item], .rowg tr[data-item]")], old = L()[5], it = old.dataset.item, on = (x) => { const e = x.querySelector(".star"); return e && e.offsetHeight ? e : x; }; on(old).focus({ preventScroll: true }); if (document.activeElement !== on(old)) return done(["not focusable"]);
      const t0 = Date.now(), w = setInterval(() => { if (!old.isConnected || Date.now() - t0 > 40000) { clearInterval(w); setTimeout(() => { const n = L().find((x) => x.dataset.item === it); done([!old.isConnected, !!n && document.activeElement === on(n)]); }, 200); } }, 50); }));
    ok(s, "a price update keeps the keyboard on the star it was on", kept.length === 2 && kept.every(Boolean), kept);
    await q.context().close();
  }
  await p.context().close();
}
// prices are the first thing on a phone, so nothing may push them down while the page fills in (chromium measures it)
async function still(b, s) {
  for (const member of [false, true]) {   // a link to Mega Deals, with and without them
    const p = await open(b, s, { hash: "#mega", member }); await p.waitForTimeout(700); const v = await p.evaluate(() => { const v = (i) => !!document.getElementById(i).offsetHeight, a = document.getElementById("mega-ask"); return { mega: v("mega-view"), deals: v("deals-view"), ask: a && a.offsetHeight ? a.innerText.replace(/\s+/g, " ") : "", links: a ? [...a.querySelectorAll("a")].map((e) => e.getAttribute("href")) : [], over: document.documentElement.scrollWidth - innerWidth }; });
    ok(s, member ? "a link to Mega Deals opens them for a member" : "without Mega Deals the link opens Best deals and says who they are for, and nothing about how many", member ? v.mega && !v.ask : v.deals && !v.mega && /^Mega Deals are for members/.test(v.ask) && !/\d/.test(v.ask) && v.links.length === 2 && v.over <= 0, v); await p.context().close();
  }
  if (ENG !== "chromium") return;
  for (const [u, closed] of [["", false], ["", true], ["quests/", false], ["contribute.html", false]]) {
    const p = await open(b, s, { page: u, init: (cl) => { if (cl) localStorage.setItem("fm-eqnote", "1"); window.__mv = []; new PerformanceObserver((l) => { for (const e of l.getEntries()) __mv.push([+e.value.toFixed(3), Math.round(e.startTime), e.sources.slice(0, 2).map((x) => (x.node && x.node.nodeType === 1 ? x.node.tagName + "#" + x.node.id : "blank") + " " + Math.round(x.previousRect.y) + " to " + Math.round(x.currentRect.y)).join(", ")]); }).observe({ type: "layout-shift", buffered: true }); }, initArg: closed });
    await p.waitForTimeout(1200); const m = await p.evaluate(() => __mv), sum = m.reduce((a, x) => a + x[0], 0); ok(s, (u || (closed ? "the front page with its note closed" : "the front page")) + " doesn't jump while it loads", sum < 0.03, [sum.toFixed(3), m.filter((x) => x[0] > 0.01)]); await p.context().close();
  }
  // a link that searches for one plain item: the note about equipment never shows, not even for a moment
  const p = await open(b, s, { page: "?q=elixir", init: () => { window.__eq = 0; const go = () => { const e = document.getElementById("eqnote"); if (e && e.offsetHeight) __eq++; requestAnimationFrame(go); }; go(); } });
  ok(s, "a link to an item that isn't equipment never flashes the equipment note", await p.evaluate(() => __eq) === 0, await p.evaluate(() => __eq)); await p.context().close();
}
async function zoomed(b) {   // a phone's page zoomed to 200%: half as many pixels to lay out in
  const o = await open(b, "phone", { member: true }), wide = await o.evaluate(() => { const r = [...document.querySelectorAll("#rows tr[data-item]")].find((e) => e.querySelector("td:nth-child(2) .lgt")); return r ? Math.round(r.cells[1].getBoundingClientRect().width) : -1; });
  ok("phone", "a price and the word unscrolled share one line and leave the name its room", wide > 0 && wide <= 145, wide); await o.context().close();
  const p = await open(b, "zoom", { member: true }); await p.waitForTimeout(500);
  const r = await p.evaluate(() => { const B = (e) => e.getBoundingClientRect(), q = B(document.querySelector(".hsearch .search")), w = B(document.querySelector("#worldsw")), k = [...document.querySelectorAll("#chips > button")].filter((e) => e.offsetHeight).map(B); return { gap: Math.round(q.top - w.bottom), field: Math.round(q.width), kinds: k.length, small: k.filter((x) => x.width < 36 || x.left < 0 || x.right > innerWidth + 1).length, bar: 195 - document.documentElement.clientWidth, over: document.documentElement.scrollWidth - 195, table: ((t) => t.scrollWidth - t.clientWidth)(document.querySelector("#rows").closest(".tbox")) }; });   /* against 195, not innerWidth: Chromium widens its own idea of the screen when something sticks out */
  ok("200% zoom", "search, worlds, the kinds of item and the prices keep apart and stay whole", r.gap >= 0 && r.field >= 90 - r.bar && r.kinds >= 4 && !r.small && r.over <= 0 && r.table <= 0, r); await p.context().close();
}
// What made phones stutter (Dec 22 2026, the on-and-off failures of tests/speed-budget.cjs): a price update tinted its rows
// all down the list while it scrolled, drawing the whole list again on every frame for 2.4 seconds
async function calm(b, s) {
  const p = await open(b, s, { member: false });
  ok(s, "every star stays inside its own cell", ...await p.evaluate(() => { const out = [...document.querySelectorAll("#rows .star, .rowg .star")].filter((e) => { const a = e.getBoundingClientRect(), c = e.closest("td").getBoundingClientRect(); return a.left < c.left - .5 || a.top < c.top - .5 || a.bottom > c.bottom + .5; }); return [!out.length, out.length]; }));
  if (s === "phone") { await hit(p, '.nb [data-nb="items"]'); await p.waitForTimeout(300); { const g = await p.evaluate(() => { const t = document.getElementById("tab-sell").closest(".tabs").getBoundingClientRect().bottom, v = [...document.querySelectorAll("#sell-view .selladd input, #sell-view .selladd select, #sell-view .selladd button, #sell-view .selltools input, #sell-view .selltools button")].filter((e) => e.offsetHeight).map((e) => { const r = e.getBoundingClientRect(); return [e.id, Math.round(r.top - t), Math.round(r.height)]; }); return v; }); ok(s, "My Items: the form starts clear of the tabs, and each box and button is 44 px high", g.length > 5 && g.every((x) => x[1] >= 8 && x[2] >= 44), g); } await hit(p, "#tab-pos"); await p.waitForTimeout(300); ok(s, "My positions keeps its period, fee and export", await p.evaluate(() => ["pf-period", "pf-fee", "pf-csv"].every((i) => document.getElementById(i).offsetHeight > 0))); await hit(p, '.nb [data-nb="prices"]'); await p.waitForTimeout(300); }
  // new listings for items at the top of the list and far down it, landing while the list scrolls
  const names = await p.evaluate(() => { const by = fmD().byName, r = [...document.querySelectorAll("#rows tr[data-item], .rowg tr[data-item]")].map((e) => e.dataset.item).filter((n) => by[n] && by[n].typ > 5000 && !by[n].equip && by[n].cat !== "Stars"); return r.slice(0, 12).concat(r.slice(-6)).map((n) => [n, Math.round(by[n].typ), Date.now()]); });
  let sent = 0; await p.context().route(/\/data\/fast/, (r) => { sent++; J(r, { at: names[0][2], docs: sent > 1 ? [] : [{ src: "watcher-shop", who: "Guest", at: names[0][2], rows: names.map((n, i) => ({ i: n[0], p: n[1], q: 1, s: "MadeUp" + i, r: 3, c: 2, t: Math.floor(n[2] / 1000) })) }] }); });
  const r = await p.evaluate(() => new Promise((done) => { window.FM_FRESH = null; document.querySelectorAll("#rows tr.justin, .rowg tr.justin").forEach((e) => e.classList.remove("justin")); const t0 = performance.now(), o = { during: 0, landed: 0, after: 0, off: 0, gap: 0 }; let dir = 1, was = 0; const step = (t) => { if (was && !o.during) o.gap = Math.max(o.gap, Math.round(t - was)); was = t; scrollBy(0, dir * 12); if (scrollY > 900) dir = -1; if (scrollY < 200) dir = 1; o.during = Math.max(o.during, document.querySelectorAll("#rows tr.justin, .rowg tr.justin").length); if (window.FM_FRESH && FM_FRESH.n && !o.landed) o.landed = t - t0; if (o.landed ? t - t0 > o.landed + 1500 : t - t0 > 40000) { scrollTo(0, 0); let n = 0; const w = setInterval(() => { const j = [...document.querySelectorAll("#rows tr.justin, .rowg tr.justin")]; o.after = Math.max(o.after, j.length); o.off = Math.max(o.off, j.filter((e) => { const b = e.getBoundingClientRect(); return b.bottom <= 0 || b.top >= innerHeight; }).length); if (++n > 40) { clearInterval(w); done(o); } }, 50); return; } requestAnimationFrame(step); }; requestAnimationFrame(step); }));
  // a run so slow that nothing moved for 140 ms counts as a stopped scroll, as it does for the page
  ok(s, "a price update tints nothing while the list scrolls, then only rows on the screen", r.landed > 0 && (r.during === 0 || r.gap > 140 && r.during <= 8) && r.after > 0 && (r.off === 0 || r.gap > 140 && r.off <= 8), r); ok(s, "no script errors after it", !p.errs.length, p.errs[0]); await p.context().close();
}
async function desk(b) {
  const p = await open(b, "desk", { member: true }); ok("desk", "computers keep their own menu, no phone bar", await p.evaluate(() => { const e = document.querySelector(".nb"); return !e || !e.offsetHeight; }));
  await p.waitForSelector("#fdl .fd");   // the deals come a moment after the first prices
  ok("desk", "at least ten prices show on a computer's first screen, under the search box and beside the best deals", ...await p.evaluate(() => { const n = [...document.querySelectorAll("#rows tr[data-item]")].filter((r) => { const b = r.getBoundingClientRect(); return b.height && b.bottom <= innerHeight; }).length, k = document.querySelector("#fdl .fd").getBoundingClientRect(), q = document.getElementById("q").getBoundingClientRect(); return [n >= 10 && k.height > 30 && k.left > q.right && k.bottom <= innerHeight && scrollY === 0, { rows: n }]; }));
  ok("desk", "every item's whole name shows on the board", ...await p.evaluate(() => { const cut = [...document.querySelectorAll("#rows .nm b, .rowg .nm b")].filter((e) => e.offsetHeight && e.scrollWidth > e.clientWidth + 1).map((e) => e.textContent); return [!cut.length, cut.slice(0, 4)]; }));
  // the owner's other half of the rule: on a computer nothing may lie over the listings either, far down the list as at its top
  for (const y of [0, 500, 900]) { await p.evaluate((y) => scrollTo(0, y), y); await p.waitForTimeout(500);
    // every pinned thing on screen, felt through at nine points: is there a listing row under it?
    const over = await p.evaluate(() => { const out = new Set(); for (const e of document.querySelectorAll("body *")) { if (getComputedStyle(e).position !== "fixed" || e.closest(".sitenav")) continue; const r = e.getBoundingClientRect(); if (r.width < 5 || r.height < 5) continue;
      for (const a of [.1, .5, .9]) for (const b of [.1, .5, .9]) { const l = document.elementsFromPoint(r.left + r.width * a, r.top + r.height * b), at = l.findIndex((x) => e.contains(x)); if (at >= 0 && l.slice(at).some((x) => x.closest("#rows, .rowg"))) out.add(e.id || e.className || e.tagName); } } return [...out]; }); ok("desk", "nothing covers a listing, " + y + " px down", !over.length, over); }
  await p.evaluate(() => scrollTo(0, 0)); await p.waitForTimeout(300);
  for (const [sel, see] of [["#m-sales", ".drawer.open #dlist button"], ["#m-feedback", "dialog[open], .fbwrap.open, .fbbox"]]) { await p.locator("#menubtn").click(); await p.locator(sel).click(); await p.waitForTimeout(500); ok("desk", sel + " opens what it names", await p.evaluate((q) => [...document.querySelectorAll(q)].some((e) => e.offsetHeight), see)); await p.keyboard.press("Escape"); await p.waitForTimeout(300); ok("desk", sel + ": Escape closes it", !(await p.evaluate((q) => [...document.querySelectorAll(q)].some((e) => e.offsetHeight), see))); }
  ok("desk", "no script errors", !p.errs.length, p.errs[0]); await p.context().close();
}
// computers (owner, Dec 22 2026: no second row that repeats the first): one row, with the phone bar's names, order and pictures
async function menu(b) {
  const p = await open(b, "desk", { member: true }), row = () => p.evaluate(() => { const L = document.querySelector(".sn-links"), seen = (e) => e.offsetHeight > 0; return { names: [...L.querySelectorAll("a")].map((a) => a.textContent.trim()), same: [...document.querySelectorAll(".nb a:not([data-nb=more])")].every((n, i) => { const a = L.querySelectorAll("a")[i]; return a.textContent.trim() === n.textContent.trim() && a.getAttribute("href") === n.getAttribute("href") && a.querySelector("path").getAttribute("d") === n.querySelector("path").getAttribute("d"); }), lit: [...L.querySelectorAll("[aria-current]")].map((a) => a.textContent.trim()).join(), views: [...document.querySelectorAll(".tabs button")].filter(seen).map((t) => t.textContent.trim()).join(), title: document.getElementById("ptitle").textContent, hash: location.hash }; });
  let r = await row(); ok("desk", "one row: Prices, Deals, My Items, Trade, then Quests, Training and Earn, the first four as on the phone bar", r.names.join() === "Prices,Deals,My Items,Trade,Quests,Training,Earn by scanning" && r.same, r); ok("desk", "Prices is lit and has no second row", r.lit === "Prices" && !r.views, r);
  await p.evaluate(() => { window.__same = 1; }); const go = async (k) => { await p.locator('.sn-links [data-nb="' + k + '"]').click(); await p.waitForTimeout(400); r = await row(); r.stay = await p.evaluate(() => window.__same === 1); return r; };
  await go("deals"); ok("desk", "Deals opens in place, lit, with only its own two views", r.stay && r.lit === "Deals" && r.title === "Deals" && r.views === "Best deals,Mega Deals", r);
  await go("items"); ok("desk", "My Items opens in place, lit, and My positions is one click away", r.stay && r.lit === "My Items" && r.title === "My Items" && r.views === "Sell my items,My positions", r);
  await p.locator("#tab-pos").click(); await p.waitForTimeout(300); ok("desk", "My positions keeps its period, fee and export", await p.evaluate(() => ["pf-period", "pf-fee", "pf-csv"].every((i) => document.getElementById(i).offsetHeight > 0)));
  await go("deals"); await go("items"); ok("desk", "and comes back to the view last open", r.hash === "#positions" && r.lit === "My Items", r); await go("prices"); ok("desk", "Prices brings the list back", r.stay && r.lit === "Prices" && await p.evaluate(() => document.querySelector("#rows tr[data-item], .rowg tr[data-item]").offsetHeight > 0), r);
  await p.locator('.sn-links [data-nb="deals"]').focus(); await p.keyboard.press("Enter"); await p.waitForTimeout(400); ok("desk", "the keyboard opens a place too", (await row()).lit === "Deals"); ok("desk", "no script errors in the menu", !p.errs.length, p.errs[0]); await p.context().close();
  for (const u of ["", "market.html", "quests.html"]) { const q = await open(b, "desk", { page: u, member: true }); for (const w of [1000, 1100, 1200, 1280]) { await q.setViewportSize({ width: w, height: 768 }); await q.waitForTimeout(250);
    ok("desk", (u || "the board") + " at " + w + " px: every place shows whole on one line, beside nothing it covers", ...await q.evaluate(() => { const L = document.querySelector(".sn-links"), B = (e) => e.getBoundingClientRect(), a = [...L.querySelectorAll("a")].map(B), s = document.querySelector(".sn-search"), t = [...document.querySelectorAll(".tools > *, .bdtools button")].filter((e) => e.offsetHeight && !e.closest("[hidden]")).map((e) => [e.id || e.className, B(e)]), hit = []; t.forEach((x, i) => t.slice(i + 1).forEach((y) => { if (Math.min(x[1].right, y[1].right) - Math.max(x[1].left, y[1].left) > 1 && Math.min(x[1].bottom, y[1].bottom) - Math.max(x[1].top, y[1].top) > 1) hit.push(x[0] + "/" + y[0]); })); const o = { hidden: L.scrollWidth - L.clientWidth, lines: new Set(a.map((r) => Math.round(r.top))).size, side: document.documentElement.scrollWidth - innerWidth, gap: s ? Math.round(B(L).left - B(s).right) : 9, hit }; return [o.hidden <= 0 && o.lines === 1 && o.side <= 0 && o.gap >= 4 && !hit.length, o]; })); }
    if (u) { await q.locator('.sn-links a', { hasText: "Deals" }).click(); await q.waitForURL(/#deals/, { timeout: 20000 }).catch(() => {}); ok("desk", u + ": Deals leads to the deals", /\/#deals$/.test(q.url()), q.url()); await q.goBack(); await q.waitForTimeout(400); ok("desk", u + ": Back returns to it", q.url().endsWith(u), q.url()); } await q.context().close(); }
}
// Back and Forward between Prices, Deals and My Items: each change of place is one step, and comes back where it was left
async function steps(b, s) {
  const p = await open(b, s, { member: true }), at = () => p.evaluate(() => ({ tab: document.body.dataset.tab, y: Math.round(scrollY), hash: location.hash, card: document.body.matches(".bigcard, .sheet"), same: window.__same === 1, n: history.length }));
  const go = async (k) => { await p.evaluate((k) => [...document.querySelectorAll('[data-nb="' + k + '"]')].find((a) => a.offsetHeight).click(), k); await p.waitForTimeout(400); }, hist = async (d) => { await p.evaluate((d) => history.go(d), d); await p.waitForTimeout(700); return at(); };
  const near = (r, t, y) => r.same && r.tab === t && !r.card && Math.abs(r.y - y) < 40;
  await p.evaluate(() => { window.__same = 1; scrollTo(0, 500); }); await p.waitForTimeout(300); const n0 = (await at()).n;
  await go("deals"); await p.evaluate(() => scrollTo(0, 300)); await p.waitForTimeout(300); const d = await at(); await go("items"); await p.evaluate(() => document.querySelector("#tab-pos").click()); await p.waitForTimeout(300); let r = await at();
  ok(s, "Deals then My Items adds two steps, one for each", r.n === n0 + 2 && r.tab === "pos", r);
  r = await hist(-1); ok(s, "Back from My Items returns to the same deals, at the same place", near(r, d.tab, d.y) && r.hash === d.hash, [d, r]);
  r = await hist(-1); ok(s, "Back again returns to Prices, at the same place", near(r, "prices", 500), r);
  r = await hist(1); ok(s, "Forward goes to the deals again", near(r, d.tab, d.y), r); r = await hist(1); ok(s, "and to My positions, the view last open there", near(r, "pos", 0), r);
  await go("prices"); r = await at(); ok(s, "Prices opens where it was left", near(r, "prices", 500), r);
  await p.evaluate(() => [...document.querySelectorAll("#rows tr[data-item], .rowg tr[data-item]")].find((t) => t.getBoundingClientRect().top > 200).click()); await p.waitForTimeout(500); ok(s, "an item's card opens over Prices", (await at()).card);
  r = await hist(-1); ok(s, "Back closes the card and stays on Prices, at the same place", near(r, "prices", 500), r);
  r = await hist(1); ok(s, "Forward opens the card again", r.card && r.tab === "prices", r);
  if (s !== "phone") { await go("deals"); r = await at(); ok(s, "a place picked over an open card opens where it was left", near(r, d.tab, d.y), r); r = await hist(-1); ok(s, "Back from a place opened over a card returns to the prices under it", near(r, "prices", 500), r); }   // upright, a card covers the phone bar
  ok(s, "no script errors going back and forward", !p.errs.filter((e) => !/access control/.test(e)).length, p.errs); await p.context().close();
}
(async () => {
  const b = await pw[ENG].launch(), want = (process.argv[2] || "small,phone,phoneL,fold,foldL,tablet,desk").split(","), T = [];
  for (const s of want) { if (s === "desk") { T.push(() => desk(b)); T.push(() => menu(b)); T.push(() => steps(b, s)); T.push(() => shops(b, s)); T.push(() => batches(b, s)); continue; } T.push(() => home(b, s, false)); if (s !== "small") T.push(() => home(b, s, true)); T.push(() => back(b, s)); T.push(() => shops(b, s)); if (s === "phone") T.push(() => batches(b, s)); if (s === "phone") T.push(() => zoomed(b)); if (s === "phone" || s === "foldL") T.push(() => still(b, s)); if (s === "phone" || s === "foldL") T.push(() => steps(b, s)); if (s === "phone" || s === "foldL") T.push(() => calm(b, s)); if (s === "phone" || s === "foldL") for (const u of ["market.html", "quests.html", "map.html", "shop.html", "contribute.html", "how-it-works.html"]) T.push(() => page(b, s, u)); }
  // a crash prints the browser's own reasons, so a click that never landed can be explained from the log
  const run = async () => { let t; while ((t = T.shift())) await t().catch((e) => ok("run", "crashed", false, e.message.replace(/\x1b\[\d+m/g, "").split("\n").filter((l, i, L) => L.indexOf(l) === i).slice(0, 14).join(" ").slice(0, 1200) + (e.stack.split("\n").find((l) => /phone-layout/.test(l)) || ""))); }; await Promise.all([run(), run(), run(), run()]);
  await b.close(); console.log(bad ? bad + " of " + n + " failed" : "all " + n + " passed"); process.exit(bad ? 1 : 0);
})().catch((e) => { console.log("FAIL crashed: " + e.message); process.exit(1); });

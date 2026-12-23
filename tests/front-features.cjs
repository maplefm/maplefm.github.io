// Nothing the front page could do may go missing when its look changes (owner's rule, Dec 22 2026, after a redesign of
// the equipment card dropped four buttons without anyone noticing). Each line is one thing a player or a member could do
// on the front page before the redesign, done here the way a player does it, and judged by what comes of it.
// The list in words, with what moved and why: "Feature inventory" in the front page review.
//
// Run: NODE_PATH=$(npm root -g) node tests/front-features.cjs [phone,desk]     ENGINE=webkit|firefox   ROOT=<checkout>
process.env.FIXTURE = process.env.FIXTURE || "market-a";
const pw = require("playwright"), fs = require("fs"), path = require("path"), ROOT = process.env.ROOT || path.join(__dirname, ".."), FX = require("./fixture.cjs"), ENG = process.env.ENGINE || "chromium";
const SIZES = { phone: [390, 664], desk: [1366, 768] };
const MIME = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".json": "application/json", ".png": "image/png", ".svg": "image/svg+xml", ".woff2": "font/woff2" }, cors = { "access-control-allow-origin": "https://maplefm.gg", "access-control-allow-credentials": "true" };
const J = (r, j) => r.fulfill({ status: 200, headers: cors, contentType: "application/json", body: JSON.stringify(j) });
let bad = 0, n = 0; const ok = (s, t, c, note) => { n++; if (!c) bad++; console.log((c ? "ok   " : "FAIL ") + ENG + " " + s + ": " + t + (c || note === undefined ? "" : " | " + JSON.stringify(note))); };

async function open(b, s, o = {}) {
  const [w, h] = SIZES[s], c = await b.newContext({ viewport: { width: w, height: h }, hasTouch: s === "phone", serviceWorkers: "block", colorScheme: "light" });
  if (o.ls) await c.addInitScript((l) => { for (const k in l) if (localStorage.getItem(k) === null) localStorage.setItem(k, l[k]); }, o.ls);
  await c.route(/^https:\/\/maplefm\.gg\//, (r) => { let f = path.join(ROOT, decodeURIComponent(new URL(r.request().url()).pathname)); if (f.endsWith(path.sep)) f += "index.html"; return fs.existsSync(f) && fs.statSync(f).isFile() ? r.fulfill({ status: 200, contentType: MIME[path.extname(f)] || "application/octet-stream", body: fs.readFileSync(f) }) : r.fulfill({ status: 404, body: "" }); });
  await FX.use(c, {});
  await c.route(/^https:\/\/classicrank\.com\//, (r) => J(r, { data: [] }));   // characters' pictures, not part of this
  if (o.member) { await c.route(/^https:\/\/api\.maplefm\.gg\/me$/, (r) => J(r, { signedIn: true, account: { id: "900000000000000002", name: "sample", club: true, watchers: [] } })); await c.route(/^https:\/\/api\.maplefm\.gg\/me\/settings/, (r) => J(r, { settings: {}, updated: 0 })); await c.route(/^https:\/\/api\.maplefm\.gg\/deals\/mega/, (r) => J(r, { world: "Windia", deals: [] })); }
  const p = await c.newPage(); p.errs = []; p.on("pageerror", (e) => p.errs.push(e.message)); await go(p, o.at || ""); return p;
}
const go = async (p, at) => { await p.goto("https://maplefm.gg/" + at, { waitUntil: "domcontentloaded" }); await p.waitForFunction(() => window.fmD && fmD() && fmD().snap, null, { timeout: 90000 }); if (!/deals|sell|positions/.test(at)) await p.waitForSelector("#rows tr[data-item]", { state: "attached" }); await p.waitForTimeout(600); };
const press = async (p, sel) => { const e = p.locator(sel).first(); await e.scrollIntoViewIfNeeded(); if (p.viewportSize().width < 1000) await e.tap(); else await e.click(); await p.waitForTimeout(350); };
// a control counts only when a player can really press it: on the screen and nothing over its middle
const seen = (p, sel) => p.evaluate((sel) => { const e = [...document.querySelectorAll(sel)].find((x) => x.getClientRects().length); if (!e) return null; const r = e.getBoundingClientRect(), x = r.x + r.width / 2, y = r.y + r.height / 2, t = document.elementFromPoint(x, y); return { y: Math.round(r.y), h: Math.round(r.height), on: !!t && (e === t || e.contains(t) || t.contains(e)) }; }, sel);
const menu = async (p, s) => { if (s === "desk") return press(p, "#menubtn"); await press(p, '.nb [data-nb="more"]'); await press(p, '.nbm button:has-text("Settings")'); };
const first = (p) => p.evaluate(() => (document.querySelector("#rows tr[data-item]") || { dataset: {} }).dataset.item);
const typeIn = async (p, v) => { await p.locator("#q").fill(v); await p.waitForTimeout(400); };
const card = (p, name) => p.waitForFunction((n) => { const e = document.querySelector("#ip, .side"); return e && e.getClientRects().length && e.innerText.includes(n); }, name, { timeout: 8000 }).then(() => true, () => false);

async function finding(b, s) {
  const p = await open(b, s);
  await typeIn(p, "gfa 60"); ok(s, "search understands the short names players use", /Gloves Attack Scroll/.test(await p.locator("#sugg").innerText()));
  await p.locator("#q").press("Enter"); ok(s, "Enter opens the item", await card(p, "Gloves Attack Scroll")); ok(s, "the address becomes a link to it", /item=Gloves/.test(p.url()), p.url());
  await p.keyboard.press("Escape"); await p.waitForTimeout(500); ok(s, "Esc closes it", !/item=/.test(p.url()), p.url());
  await go(p, ""); await typeIn(p, "9 att work gloves"); await p.locator("#q").press("Enter"); await p.waitForTimeout(900); ok(s, "a search by stats finds copies", /copies? listed/.test(await p.locator("#sres").textContent()) && await p.evaluate(() => !document.getElementById("sres").hidden));
  await go(p, ""); await typeIn(p, "snail"); await p.waitForTimeout(800); ok(s, "monsters, quests and maps are found from the same box", await p.locator('#sugg .fmore a[href^="/monster/"], #sugg .fmore a[href^="/quest/"], #sugg .fmore a[href^="/map/"]').count() > 0);
  if (s === "desk") { await go(p, ""); await p.keyboard.press("/"); ok(s, "/ goes to the search box", await p.evaluate(() => document.activeElement.id === "q")); }
  await go(p, ""); await p.locator("#rows tr[data-item]").nth(2).focus(); const third = await p.evaluate(() => document.querySelectorAll("#rows tr[data-item]")[2].dataset.item); await p.keyboard.press("Enter"); ok(s, "Enter on a row opens it", await card(p, third));
  await p.context().close();
}
async function choosing(b, s) {
  const p = await open(b, s), all = await p.evaluate(() => fmD().list.length); await press(p, "#fbtn");
  // on a phone the kinds past the first three are in Filter; on a computer the finer kinds open under the button pressed
  const kinds = []; if (s === "phone") kinds.push(...await p.locator("#fkinds .fchip:visible").allInnerTexts()); else { await press(p, "#fbtn"); kinds.push(...await p.locator("#chips .cchip:visible").allInnerTexts()); for (const c of ["Use", "Etc", "Weapons", "Equips"]) { await p.locator("#chips .cchip:visible", { hasText: c }).first().click(); await p.waitForTimeout(250); kinds.push(...await p.locator(".subchips:visible button").allInnerTexts()); } await go(p, ""); await press(p, "#fbtn"); }
  ok(s, "every kind of item can be picked", ["Scrolls", "Weapons", "Equips", "Use", "Throwing stars", "Etc", "Cash"].concat(s === "desk" ? ["Chairs", "Claw", "Glove"] : []).every((k) => kinds.join("|").includes(k)), kinds);
  for (const [sel, t] of [["#cls", "class"], ["#wonly", "only what I watch"], ["#lv-min", "level"], ["#fstats", "search by stats"], ["#f-low", "few sales"], ["#f-cash", "Cash Shop"], ["#f-sold", "sold"], ["#f-bids", "buyers"], ["#freset", "reset"]]) { const w = await p.evaluate((q) => { const e = document.querySelector(q); return e && (e.closest("label") || e).getClientRects().length > 0; }, sel); ok(s, "Filter has: " + t, w); }
  // another period and the spot holders need the raw listings in the page. On the server's finished board they changed nothing, so they show only where they work
  { const both = () => p.evaluate(() => ["#win", "#f-spot"].map((q) => document.querySelector(q).getClientRects().length > 0).join()), again = () => p.evaluate(() => document.getElementById("f-low").dispatchEvent(new Event("change", { bubbles: true })));
    ok(s, "Filter offers no period and no spot holders on the finished board, where they can change nothing", await both() === "false,false", await both());
    const was = await p.evaluate(() => { const v = fmD().snap; fmD().snap = 0; return v; }); await again(); await p.waitForTimeout(400); ok(s, "and offers both on a board the page builds itself", await both() === "true,true", await both()); await p.evaluate((v) => { fmD().snap = v; }, was); await again(); await p.waitForTimeout(300); }
  // the scroll history and unsure readings are left out on purpose: the owner wants neither shown anywhere (Dec 22 2026)
  await press(p, "#fstats"); await p.waitForTimeout(500); await p.locator("#advbox select").first().selectOption({ label: "Glove" }); await p.waitForTimeout(500); const box = await p.evaluate(() => { const b = document.getElementById("advbox"); return b.getClientRects().length ? b.innerText + " " + [...b.querySelectorAll("[aria-label]")].map((e) => e.getAttribute("aria-label")).join(" ") : ""; });
  for (const k of ["ATT min", "STR min", "Slots left", "Equip type", "Level from", "Price max", "No scrolls used", "Sort by", "Older listings", "Listings", "Sales"]) ok(s, "search by stats still has " + k, box.toLowerCase().includes(k.toLowerCase()), box.slice(0, 200)); await go(p, ""); await press(p, "#fbtn");
  await press(p, "#wonly"); for (const [q, t] of [["#walerts", "stat alerts"], ["#wdm", "the daily message"]]) ok(s, "with only what I watch, Filter offers " + t, await p.locator(q).isVisible()); await press(p, "#wonly");
  await p.selectOption("#cls", { index: 1 }); await p.waitForTimeout(400); ok(s, "the class filter narrows the list", await p.evaluate(() => +/Showing ([\d,]+)/.exec(document.getElementById("count").textContent)[1].replace(",", "")) < all);
  // sorted the way each button says: checked on the first 20 rows, by the numbers behind them
  const top = () => p.evaluate(() => [...document.querySelectorAll("#rows tr[data-item]")].slice(0, 20).map((t) => { const i = fmD().byName[t.dataset.item]; return { typ: i.typ, mv: i.mv[0], sold: i.salesN }; })), falls = (L, f) => L.every((r, i) => !i || f(L[i - 1]) >= f(r) - 1e-9);
  const SORT = [["Highest price", (r) => r.typ], ["Lowest price", (r) => -r.typ], ["Rising most", (r) => r.mv], ["Falling most", (r) => -r.mv], ["Most sold", (r) => r.sold]]; await go(p, "");
  if (s === "phone") for (const [name, f] of SORT) { if (await p.evaluate(() => document.getElementById("fbox").hidden)) await press(p, "#fbtn"); await press(p, '#fsort .fchip:has-text("' + name + '")'); const L = await top(); ok(s, "sort: " + name, L.length === 20 && falls(L, f), L.slice(0, 6)); }
  else for (const [col, f] of [["Typical price", SORT[0][1]], ["24 h change", SORT[2][1]], ["Sold, 7 days", SORT[4][1]]]) for (const d of [1, -1]) { await press(p, '#prices-view thead button:has-text("' + col + '")'); const L = await top(), up = L[0] && f(L[0]) >= f(L[19]) ? 1 : -1; ok(s, "the column " + col + " sorts, press " + (d > 0 ? 1 : 2), L.length === 20 && falls(L, (r) => up * f(r)), L.slice(0, 6)); }
  await go(p, ""); const n0 = await p.locator("#prices-view tr[data-item]").count(); if (s === "phone") await press(p, ".rowmore"); else await p.evaluate(() => { document.querySelector("#prices-view .tbox").scrollTop = 1e6; }); await p.waitForTimeout(900); ok(s, "the list goes on past the first prices", await p.locator("#prices-view tr[data-item]").count() > n0, n0);
  await p.context().close();
}
async function places(b, s) {
  const p = await open(b, s), bar = s === "desk" ? ".sn-links" : ".nb";
  for (const [k, view] of [["deals", "#deals-view"], ["items", "#sell-view"]]) { await press(p, bar + ' [data-nb="' + k + '"]'); ok(s, "the top places open: " + k, await p.locator(view).isVisible()); }
  await press(p, bar + ' [data-nb="prices"]'); if (s === "phone") await press(p, '.nb [data-nb="more"]');
  const hrefs = await p.evaluate(() => [...document.querySelectorAll("a[href]")].filter((e) => e.getClientRects().length).map((e) => e.getAttribute("href")));
  for (const h of ["/market.html", "/quests.html", "/map.html", "/contribute.html"]) ok(s, "a way to " + h, hrefs.includes(h));
  if (s === "phone") { const t = await p.locator(".nbm").innerText(); for (const k of ["Recent sales", "Price marks", "Feedback", "Sign in", "mode", "Settings"]) ok(s, "More has " + k, t.includes(k)); await p.keyboard.press("Escape"); }
  await menu(p, s); const m = await p.locator("#menu").innerText(); for (const k of ["Ko-fi", "Discord", "Send feedback", "About this site", "Daily market close report", "Where prices come from", "Earn by scanning", "Chat shortcuts", "Recent sales", "Price marks", "All item prices", "Add /price to Discord", "keep your settings", "sales and activity", "Night mode"]) ok(s, "the menu has " + k, m.includes(k));
  await press(p, "#m-sales"); ok(s, "Recent sales opens with sales in it", await p.locator("#dlist > *").first().isVisible()); await go(p, "");
  await menu(p, s); await press(p, "#m-marks"); ok(s, "Price marks opens", await p.locator("#legendbox").isVisible() && /rough price/i.test(await p.locator("#legendbox").innerText())); await go(p, "");
  await menu(p, s); await press(p, "#m-feedback"); ok(s, "Feedback opens", await p.locator("#fb-text").isVisible()); await go(p, "");
  await menu(p, s); await press(p, "#m-about"); ok(s, "About opens", await p.locator("#help").isVisible()); await go(p, "");
  await menu(p, s); await press(p, "label:has(#m-night)"); ok(s, "Night mode turns the page dark and stays", await p.evaluate(() => document.documentElement.dataset.theme === "dark" && localStorage.getItem("fm-night") === "true"));
  await go(p, ""); await menu(p, s); await press(p, "label:has(#m-activity)"); await p.waitForTimeout(900); const a = await seen(p, "#activity"); ok(s, "the sales and activity panel opens where the player sees it", a && a.y < p.viewportSize().height && /units sold/i.test(await p.locator("#activity").innerText()), a);
  // 7 and 30 days may only stand there together when they differ: with a week of sales in the page they were the same numbers twice
  { const k = () => p.evaluate(() => document.querySelector("#act .kpis").innerText), two = await p.locator("#aseg button").count(), wk = await k(); if (two) { await p.locator("#aseg button").nth(1).click(); await p.waitForTimeout(400); } ok(s, "its period is true: 30 days is never the same week again", two ? (await k()) !== wk : /Last 7 days/.test(await p.locator("#aseg").innerText()), [two, wk]); }
  ok(s, "no errors on the way", !p.errs.length, p.errs); await p.context().close();
}
// every word and number in an item's window can be read, the chart's too, upright and after the phone is turned
async function small(b, s) {
  for (const it of ["Steely Throwing Knives", "Work Gloves"]) { const p = await open(b, s, { at: "#item=" + encodeURIComponent(it) }); await card(p, it);
    for (const t of ["Price history", "More stats"]) { const e = p.locator("#ip button:visible", { hasText: t }).first(); if (await e.count()) { await e.click(); await p.waitForTimeout(500); } }
    const tiny = () => p.evaluate(() => { const o = [], w = document.createTreeWalker(document.getElementById("ip"), 4); let n; while ((n = w.nextNode())) { const e = n.parentElement; if (!/[a-z0-9]/i.test(n.data) || !e.getClientRects().length || e.closest(".sr, .dl-sr")) continue; let z = parseFloat(getComputedStyle(e).fontSize); const v = e.closest("svg"); if (v && v.viewBox.baseVal.width) z *= v.getBoundingClientRect().width / v.viewBox.baseVal.width; if (z < 11) o.push([Math.round(z * 10) / 10, n.data.trim().slice(0, 20)]); } const t = document.querySelector("#ip .bchart text"), c = document.querySelector("#ip .bchart"); return { tiny: o.slice(0, 6), chart: t && c ? c.getBoundingClientRect().width : 0, cut: c ? [...c.querySelectorAll("text")].filter((e) => { const a = e.getBoundingClientRect(), r = c.getBoundingClientRect(); return a.left < r.left - 1 || a.right > r.right + 1; }).length : 0 }; });
    // a turned phone lays the card out again: the picture settles within a few frames, on a busy machine a little later
    const calm = async () => { let x; for (let k = 0; k < 8; k++) { await p.waitForTimeout(400); x = await tiny(); if (!x.tiny.length && !x.cut) break; } return x; };
    let r = await calm(); ok(s, it + ": nothing in the window is under 11 px, the chart's numbers too", r.chart > 100 && !r.tiny.length && !r.cut, r);
    await p.evaluate(() => { document.getElementById("side").scrollTop = 0; }); await p.waitForTimeout(400);   // Watch is at the top of the window
    const four = await p.evaluate(() => [...document.querySelectorAll("#side .cstar, #ip .panelbtns .pbtn")].filter((e) => e.offsetHeight).map((e) => [e.textContent, e.classList.contains("cstar") ? parseFloat(getComputedStyle(e).height) + 2 * -parseFloat(getComputedStyle(e, "::after").top || 0) : e.offsetHeight])), want = ["Watch", "Sell list", "Log a trade"].concat(it === "Work Gloves" ? ["Stat alert"] : []);
    ok(s, it + ": Watch, Sell list, Log a trade" + (want[3] ? " and Stat alert are" : " are") + " there once" + (s === "phone" ? ", a finger high" : ""), want.every((w) => four.filter((x) => x[0].includes(w)).length === 1) && (s !== "phone" || four.every((x) => x[1] >= 44)), four);
    if (s === "phone") { await p.setViewportSize({ width: 664, height: 390 }); r = await calm(); ok(s, it + ": nor after the phone is turned", r.chart > 100 && !r.tiny.length && !r.cut, r); await p.setViewportSize({ width: 320, height: 568 }); r = await calm(); ok(s, it + ": nor on a small phone", r.chart > 100 && !r.tiny.length && !r.cut, r); }
    ok(s, "no errors on the way", !p.errs.length, p.errs); await p.context().close(); }
}
async function links(b, s) {
  for (const [at, t, f] of [["#item=Steely%20Throwing%20Knives", "an item", (p) => card(p, "Steely Throwing Knives")], ["?q=work%20gloves", "a search", async (p) => (await p.locator("#q").inputValue()) === "work gloves" || /item=Work/.test(p.url())], ["#deals", "Best deals", (p) => p.locator("#deals-view").isVisible()], ["#sell", "Sell my items", (p) => p.locator("#sell-view").isVisible()], ["#positions", "My positions", (p) => p.locator("#pos-view").isVisible()], ["?w=zenith", "Zenith's prices", (p) => p.evaluate(() => document.querySelector('[data-world="Zenith"]').getAttribute("aria-pressed") === "true")], ["#scan-tab", "the scanner", async (p) => { await p.waitForTimeout(700); return p.locator("#scandlg").isVisible(); }]]) {
    const p = await open(b, s, { at }); ok(s, "a shared link still opens " + t, await f(p), p.url()); await p.context().close(); }
  // a link to a name nobody knows never passes another item off as the one asked for
  { const p = await open(b, s), at = async (n) => { await go(p, ""); await p.evaluate((n) => { location.hash = "item=" + encodeURIComponent(n); }, n); await p.waitForTimeout(2500); return p.evaluate(() => [document.getElementById("ip").dataset.item || "", document.getElementById("asked").hidden ? "" : document.getElementById("asked").textContent, document.getElementById("q").value, document.getElementById("empty").hidden ? "" : document.getElementById("empty").textContent]); };
    const near = await at("Zzqq Blade"), real = await at("work gloves"), none = await at("Xqzvv Wwkj"); ok(s, "a link to an unknown name says that the item shown is only the closest one", near[0] && /No item is called .Zzqq Blade/.test(near[1]), near);
    ok(s, "a link to a known item says no such thing", real[0] === "Work Gloves" && !real[1], real); ok(s, "with nothing close, the name stands in the search and nothing matches", none[2] === "Xqzvv Wwkj" && /No items match/.test(none[3]), none); ok(s, "and nothing breaks", !p.errs.length, p.errs); await p.context().close(); }
}
async function watching(b, s) {
  let p = await open(b, s, { member: true, at: "#item=Steely%20Throwing%20Knives" }); await card(p, "Steely Throwing Knives"); await press(p, ".cstar");
  ok(s, "the star in an item's window puts it on the watchlist", await p.evaluate(() => !!JSON.parse(localStorage.getItem("fm-watch") || "{}")["Steely Throwing Knives"]));
  const names = await p.evaluate(() => fmD().list.filter((i) => i.mv && i.mv[0] != null && Math.abs(i.mv[0]) > .2 && i.salesN > 5).slice(0, 3).map((i) => i.item)); await p.context().close();
  p = await open(b, s, { member: true, ls: { "fm-watch": JSON.stringify(Object.fromEntries(names.map((x) => [x, {}]))) } }); await p.waitForTimeout(600);
  let a = await seen(p, "#walert"); ok(s, "watched items that moved are told on the first screen, in at most 90 px", a && a.on && a.y >= 0 && a.y + a.h < p.viewportSize().height / 2 && a.h <= 90, a);
  await p.locator("#walert .alert-row .wx").first().dispatchEvent("click"); await p.waitForTimeout(200); ok(s, "one of them can be cleared", /^\s*2 items/.test(await p.locator("#walert").innerText()), await p.locator("#walert").innerText());
  await press(p, "#walert-count"); ok(s, "pressing the line opens the watchlist", await p.locator("#pos-view").isVisible()); await p.context().close();
  p = await open(b, s, { member: true }); await menu(p, s); for (const [q, t] of [["label:has(#sound)", "sound on new deals"], ["#m-minprof", "smallest profit for an alert"]]) ok(s, "a member's menu has " + t, await p.locator(q).isVisible());
  await go(p, "#deals"); ok(s, "a member has Mega Deals", await p.locator("#tab-mega").isVisible()); await go(p, ""); if (s === "desk") ok(s, "a member sees the cheapest copy for sale beside each price", await p.locator("#prices-view th.clubonly").isVisible());
  // scanning from this tab: the line that says so opens the window with Stop, and lies over nothing
  await p.evaluate(() => { document.getElementById("scanpill").hidden = false; document.getElementById("scanpill-t").textContent = "Scanning · CH 3 · 12 shops"; }); a = await seen(p, "#scanpill"); ok(s, "while a tab scans, the page says so on the first screen", a && a.on && a.y < p.viewportSize().height / 2, a);
  ok(s, "and that line covers nothing", await p.evaluate(() => { const r = document.getElementById("scanpill").getBoundingClientRect(); return [...document.querySelectorAll("#q, #chips .cchip, #fbtn, #rows tr[data-item], .fd")].filter((e) => e.getClientRects().length).every((e) => { const q = e.getBoundingClientRect(); return q.bottom <= r.top + 1 || q.top >= r.bottom - 1 || q.right <= r.left || q.left >= r.right; }); })); await press(p, "#scanpill"); ok(s, "pressing it opens the scanner's window", await p.locator("#scandlg").isVisible());
  await p.context().close();
  // the one tip per visit: there for a returning visitor, over no price, deal or button, and gone for good once closed
  p = await open(b, s, { ls: { "fm-nudge": JSON.stringify({ v: 2, s: 3, o: 0, off: 0, done: {} }) } }); await p.waitForSelector("#nudge", { state: "attached", timeout: 20000 }); await p.locator("#nudge").scrollIntoViewIfNeeded();
  if (s === "phone") { const m = await p.evaluate(() => { const b = document.querySelector(".rowmore").getBoundingClientRect(), e = document.querySelector("#prices-view .tbox"), t = e.getBoundingClientRect(); return [Math.round(t.bottom - b.bottom), Math.round(b.left + b.right - 2 * t.left - e.clientWidth), e.scrollHeight - e.clientHeight, e.offsetWidth - e.clientWidth]; }); ok(s, "Show more prices is whole and in the middle", m[0] >= 0 && Math.abs(m[1]) < 4 && m[2] < 2, m); }
  ok(s, "the tip of the visit lies over nothing", await p.evaluate(() => { const r = document.getElementById("nudge").getBoundingClientRect(); return r.height > 40 && ![...document.querySelectorAll("#q, #chips .cchip, #fbtn, #rows tr[data-item], .rowg tr[data-item], .rowmore, .fd")].some((e) => { const x = e.getBoundingClientRect(); return x.height && x.top < r.bottom - 1 && x.bottom > r.top + 1 && x.left < r.right - 1 && x.right > r.left + 1; }); }));
  await press(p, "#nudge .nx"); ok(s, "and closing it is remembered", !(await p.locator("#nudge").count()) && await p.evaluate(() => !!JSON.parse(localStorage.getItem("fm-nudge")).done.earn)); await p.context().close();
}
async function worlds(b, s) {
  const p = await open(b, s), price = () => p.evaluate(() => (fmD().byName["Steely Throwing Knives"] || {}).typ), w = await price(); await press(p, '[data-world="Zenith"]'); await p.waitForFunction((x) => window.fmD && fmD() && fmD().snap && (fmD().byName["Steely Throwing Knives"] || {}).typ !== x && document.querySelector("#rows tr[data-item]"), w, { timeout: 30000 }).catch(() => {});
  ok(s, "the other world has its own prices", await price() !== w); ok(s, "and the choice is kept", await p.evaluate(() => localStorage.getItem("fm-world")) === "Zenith" || /w=zenith/.test(p.url())); await p.context().close();
}
// Back from an item opened out of a search returns to that search, not to the whole list
async function back(b, s) {
  const p = await open(b, s), st = () => p.evaluate(() => [document.getElementById("q").value, document.querySelectorAll("#rows tr[data-item]").length, location.hash]); await p.locator("#q").click(); await p.keyboard.type("glove", { delay: 40 }); await p.waitForTimeout(500); const a = await st();
  await p.locator("#sugg .so").nth(1).click(); await p.waitForFunction(() => /item=/.test(location.hash)); await p.goBack(); await p.waitForTimeout(700); const c = await st(); ok(s, "Back from an item opened out of a search returns to that search", a[0] === "glove" && a[1] > 5 && JSON.stringify(a) === JSON.stringify(c), [a, c]); await p.context().close();
}
// the deals beside the prices are ones the Deals page gives a profit for, and each opens the item with that very shop marked
async function dealing(b, s) {   // no tip of the visit here: it takes the place of the last deals
  const p = await open(b, s, { ls: { "fm-nudge": JSON.stringify({ v: 1, s: 0, o: 0, off: 1, done: { stream: 1, watch: 1, dm: 1, earn: 1, discord: 1 } }) } }), q = s === "phone" ? "#fstrip .fd" : "#fdl .fd"; await p.waitForSelector(q);
  const L = await p.evaluate((q) => { const by = {}; FMFRONT.rows().forEach((r) => { (by[r.item] = by[r.item] || []).push(FMDEALS._.est(r).net); }); return [...document.querySelectorAll(q)].map((e) => [e.dataset.item, by[e.dataset.item] || []]); }, q);
  ok(s, "every deal beside the prices has a profit estimate on the Deals page", L.length > 0 && L.every((x) => x[1].some((n) => n > 0)), L.filter((x) => !x[1].some((n) => n > 0)));
  // the front page and the Deals page name the same best deal: one with a place to walk to is never left out because its seller's name wasn't read
  const best = await p.evaluate((q) => { const top = FMFRONT.rows().filter((r) => (r.st === "up" || r.st === "recent") && r.c && r.r && !r.eq).map((r) => [r.item, FMDEALS._.est(r).net || 0, r.s]).sort((a, b) => b[1] - a[1])[0], e = document.querySelector(q), mine = Math.max(...FMFRONT.rows().filter((r) => r.item === e.dataset.item).map((r) => FMDEALS._.est(r).net || 0)); return { top, first: [e.dataset.item, mine], says: /name.not.read/i.test(e.innerText) }; }, q);
  ok(s, "the first deal is worth as much as any the Deals page has, and a name that wasn't read is said", best.first[1] >= best.top[1] && (best.first[0] !== best.top[0] || !/name not read/.test(best.top[2]) || best.says), best);
  const bad = []; for (let k = 0; k < L.length; k++) { await p.locator(q + ":nth-child(" + (k + 1) + ")").click(); const on = await p.waitForFunction(() => { const x = document.querySelector(".came, .b2-came"), r = x && x.getBoundingClientRect(); return !!r && r.height > 0 && r.top >= 0 && r.bottom <= innerHeight; }, null, { timeout: 6000 }).then(() => true, () => false); if (!on) bad.push(L[k][0]); await p.goBack(); await p.waitForTimeout(250); }
  ok(s, "each deal opens with its own shop on the screen and marked", !bad.length, bad);
  // a short phone: the window moves just far enough, and stays put once a finger has moved it
  if (s === "phone") for (const [w, h] of [[390, 664], [320, 568]]) { await p.setViewportSize({ width: w, height: h }); await p.locator(q).first().click(); await p.waitForSelector(".came, .b2-came"); await p.waitForTimeout(1200);
    const at = () => p.evaluate(() => { const r = document.querySelector(".came, .b2-came").getBoundingClientRect(); return [Math.round(r.top), Math.round(r.bottom), innerHeight, Math.round(document.getElementById("side").scrollTop)]; }); const a = await at(); ok(s, "at " + w + " x " + h + " the whole of that shop is on the screen", a[0] > 100 && a[1] <= a[2], a);
    await p.evaluate(() => { document.getElementById("side").scrollTop = 0; }); await p.waitForTimeout(900); const z = await at(); ok(s, "at " + w + " x " + h + " it does not jump back after the player scrolled", z[3] === 0, z); await p.goBack(); await p.waitForTimeout(400); }
  await p.locator("#rows tr[data-item]").first().click(); await p.waitForTimeout(800); ok(s, "an item opened from the list marks no shop", !(await p.locator(".came, .b2-came").count())); await p.context().close();
}
// what a screen reader gets to say, and a ring around the control the keyboard is on that nothing cuts off. Found with
// Orca on Dec 23 2026: the arrow keys went through the search's results without a word, though every automatic rule passed
async function reader(b, s) {
  const p = await open(b, s), q = p.locator("#q"), say = () => p.evaluate(() => (document.getElementById("ssay") || {}).textContent || ""), on = () => p.evaluate(() => { const a = document.getElementById("q").getAttribute("aria-activedescendant"), e = a && document.getElementById(a); return e ? [e.getAttribute("role"), e.getAttribute("aria-selected"), e.innerText.replace(/\s+/g, " "), document.querySelectorAll('#sugg [aria-selected="true"]').length] : null; });
  await q.click(); await q.pressSequentially("snail", { delay: 40 }); await p.waitForSelector("#sugg .fmore a"); await p.waitForTimeout(1000);
  ok(s, "the search says how many results there are and names the first", /^\d+ results\. First: \S/.test(await say()), await say()); ok(s, "and points at none before an arrow is pressed", await on() === null);
  const N = await p.locator("#sugg .so, #sugg .fmore a").count(), D = []; for (let i = 0; i < N; i++) { await p.keyboard.press("ArrowDown"); D.push(await on()); } const U = []; for (let i = 1; i < N; i++) { await p.keyboard.press("ArrowUp"); U.push(await on()); }
  ok(s, "each arrow press names the result it is on, down through quests and maps and back up", N > 5 && D.concat(U).every((x) => x && x[0] === "option" && x[1] === "true" && x[3] === 1) && new Set(D.map((x) => x[2])).size === N && U[U.length - 1][2] === D[0][2], [N, D, U]);
  ok(s, "words in the search box are not repeated as a filter tag on Prices", await p.evaluate(() => !/Search:/.test((document.getElementById("ftags") || {}).textContent || "")));
  await q.fill("zzqqx"); await p.waitForTimeout(1200); ok(s, "a search that finds nothing says so", await say() === "Nothing found", await say()); await q.fill(""); await p.waitForTimeout(300);
  const names = await p.evaluate(() => [...document.querySelectorAll("#fdl .fd, #fstrip .fd")].filter((e) => e.offsetHeight).map((e) => (e.getAttribute("aria-label") || "").replace(/\s/g, " "))); ok(s, "a deal is read with its price, how far under typical, and the place", names.length > 0 && names.every((x) => /, [\d.,]+[KMB]?, \d+% under typical, .*Ch \d+ · FM \d+, seen /.test(x)), names.slice(0, 3));
  await p.locator('#worldsw button[aria-pressed="false"]').click(); ok(s, "changing the world says whose prices these are now", await p.waitForFunction(() => /^Now showing Zenith prices$/.test(document.getElementById("ssay").textContent), null, { timeout: 15000 }).then(() => true, () => false), await say());
  const cut = []; await p.evaluate(() => { document.activeElement.blur(); scrollTo(0, 0); }); for (let i = 0; i < 30; i++) { await p.keyboard.press("Tab"); const r = await p.evaluate(() => { const e = document.activeElement; if (!e || e === document.body) return null; const c = getComputedStyle(e), o = parseFloat(c.outlineOffset) + parseFloat(c.outlineWidth), R = e.getBoundingClientRect(), who = (e.id || e.className || e.tagName) + " " + (e.innerText || "").slice(0, 20); if (c.outlineStyle === "none") return who + ": no ring"; for (let a = e.parentElement; a && a !== document.documentElement; a = a.parentElement) { const k = getComputedStyle(a); if (k.overflowX === "visible" && k.overflowY === "visible") continue; const A = a.getBoundingClientRect(); if (A.left - R.left + o > .5 || A.top - R.top + o > .5 || R.right + o - A.right > .5) return who + ": cut off by " + (a.id || a.className); } return null; }); if (r) cut.push(r); }
  if (s === "phone") {
    // Safari keeps room for its clear button in an empty box: the hint must look the same with that button taken away
    { const box = async () => { await p.evaluate(() => { document.activeElement.blur(); scrollTo(0, 0); }); await p.waitForTimeout(250); return (await q.screenshot({ animations: "disabled" })).toString("base64"); }, one = await box(), st = await p.addStyleTag({ content: "#q::-webkit-search-cancel-button { display: none !important; }" }), two = await box();
      await st.evaluate(n => n.remove()); ok(s, "the hint in the empty search is not cut by the box's own clear button", one === two, await q.getAttribute("placeholder")); }
    await p.setViewportSize({ width: 320, height: 640 }); await p.evaluate(() => { location.hash = "#deals"; }); await p.waitForTimeout(900); const fit = () => p.evaluate(() => { const q = document.getElementById("q"), c = getComputedStyle(q), x = document.createElement("canvas").getContext("2d"), w = q.clientWidth - parseFloat(c.paddingLeft) - parseFloat(c.paddingRight); x.font = c.fontWeight + " " + c.fontSize + " " + c.fontFamily; return [q.placeholder, Math.round(w), x.measureText(q.placeholder).width <= Math.max(0, w)]; });
    const a = await fit(); await q.click(); await p.waitForTimeout(300); const c = await fit(); ok(s, "on the smallest phone the search on Deals has room to type in, and its hint is never cut", a[2] && c[2] && c[1] >= 150, [a, c]);
  }
  ok(s, "the ring around the control the keyboard is on is whole", !cut.length, [...new Set(cut)]); await p.context().close();
}
// "This page keeps trying": when the prices can be had again, they come without a press
async function outage(b, s) {
  // an empty list is not an outage: with the prices in, a search or a filter that matches nothing keeps saying so after the page's ten second check
  await Promise.all([["a word nobody knows", (p) => typeIn(p, "Xqzvv Wwkj")], ["a filter with nothing in it", (p) => p.evaluate(() => { const c = document.getElementById("wonly"); if (c.type === "checkbox") { c.checked = true; c.dispatchEvent(new Event("change", { bubbles: true })); } else c.click(); })]].map(async ([t, f]) => {
    const p = await open(b, s); await p.goto("https://maplefm.gg/", { waitUntil: "domcontentloaded" }); await f(p); const at = await p.evaluate(() => Math.round(performance.now())); await p.waitForFunction(() => performance.now() > 13000 && fmD() && fmD().snap, null, { timeout: 60000 }); await p.waitForTimeout(500);
    const r = await p.evaluate(() => [document.querySelectorAll(":is(#rows, .rowg) tr[data-item]").length, document.getElementById("empty").innerText.split("\n")[0], document.body.classList.contains("noprices")]);
    ok(s, t + ": the page never says that prices aren't loading", at < 9500 && r[0] === 0 && !/loading/i.test(r[1]) && r[1] && !r[2], [at, r]); await p.context().close(); }));
  const p = await open(b, s); let dead = true; await p.context().route(/api\.maplefm\.gg|raw\.githubusercontent|\/data\/itemdb/, (r) => dead ? r.abort() : r.fallback()); await p.evaluate(() => localStorage.clear()); await p.goto("https://maplefm.gg/", { waitUntil: "domcontentloaded" });
  // still waiting is not a failure: the first ten seconds say Loading, in the list and nowhere in the header
  await p.waitForFunction(() => performance.now() > 4000 && window.fmD && fmD()); ok(s, "while no answer has come yet it says Loading prices, not that they aren't loading", ...await p.evaluate(() => { const e = document.getElementById("empty"), t = e.innerText.split("\n")[0]; return [e.offsetHeight > 0 && t === "Loading prices" && !document.getElementById("livepill").offsetWidth, [t, Math.round(performance.now())]]; }));
  await p.locator("#empty button").waitFor({ timeout: 20000 }); ok(s, "no prices at all: the page says so, with a Try again", /keeps trying/.test(await p.locator("#empty").innerText())); dead = false;
  ok(s, "and brings them back by itself within a minute", await p.waitForFunction(() => document.querySelectorAll("#rows tr[data-item]").length > 5, null, { timeout: 60000 }).then(() => true, () => false)); await p.context().close();
}
// the best deals come a moment after the first prices: until then their place says so in words, and filling it moves no price
async function loading(b, s) {
  const p = await open(b, s); await p.context().addInitScript(() => { const L = window.__L = []; const t = () => { const h = document.querySelector(innerWidth < 1000 ? "#fstrip" : "#fdl"), r = document.querySelector("#rows tr[data-item]"); if (h && r && r.offsetHeight > 20) L.push([(h.querySelector(".fr-load") || {}).innerText || "", !!h.querySelector(".fd"), Math.round(r.getBoundingClientRect().top)]); requestAnimationFrame(t); }; requestAnimationFrame(t); });
  await go(p, ""); await p.waitForSelector(".fd"); await p.waitForTimeout(500); const L = await p.evaluate(() => window.__L), w = L.filter((x) => !x[1]), d = L.filter((x) => x[1]);
  ok(s, "until the deals are in, their place says it is loading", w.length > 0 && w.every((x) => /^Loading/.test(x[0])), w.find((x) => !/^Loading/.test(x[0])) || w.length);
  ok(s, "and no price moves when they arrive", d.length > 0 && w.length > 0 && Math.abs(d[0][2] - w[w.length - 1][2]) <= 1, [w[w.length - 1], d[0]]);
  const no = (r) => r.abort(); await p.context().route(/\/assets\/deals\.js/, no); await go(p, ""); const h = s === "phone" ? "#fstrip" : "#fdl"; await p.waitForFunction((q) => /didn't load/.test(document.querySelector(q).innerText), h, { timeout: 15000 });
  ok(s, "deals that can't load say so", true); await p.context().unroute(/\/assets\/deals\.js/, no); await press(p, h + " button"); await p.waitForSelector(h + " .fd", { timeout: 15000 }); ok(s, "and Try again brings them", true); await p.context().close();
  // old prices: one line under the header says so on Prices, Deals and My Items, and its coming moves nothing in the top row
  { const q = await open(b, s); await q.waitForFunction(() => window.fmD && fmD() && fmD().snap, null, { timeout: 60000 }); const top = () => q.evaluate(() => [...document.querySelectorAll("header.top a, header.top button, header.top p")].filter((e) => e.offsetWidth).map((e) => Math.round(e.getBoundingClientRect().left)).join());
    const was = await top(), seen = []; await q.evaluate(() => { const l = document.getElementById("livepill"), t = String(Date.now() - 72e5), old = () => { if (l.dataset.last !== t) l.dataset.last = t; if (!l.classList.contains("stale")) l.classList.add("stale"); }; old(); new MutationObserver(old).observe(l, { attributes: true }); });
    for (const h of ["", "#deals", "#sell"]) { await q.evaluate((h) => { location.hash = h; }, h); await q.waitForTimeout(700); seen.push(await q.evaluate(() => { const e = document.getElementById("oldline"), r = e.getBoundingClientRect(); return e.offsetHeight > 0 && r.top >= 0 && r.bottom < innerHeight && /^Prices may be out of date\. Last scan 2\s?h\s?ago\.$/.test(e.textContent) || e.textContent + " " + Math.round(r.top) + " " + e.offsetHeight; })); if (!h) seen.push(await top() === was); }
    ok(s, "old prices are said in words under the header on every price page, and the top row stays still", seen.every((x) => x === true), seen); await q.context().close(); }
}
(async () => {
  const b = await pw[ENG].launch(), PARTS = { small, finding, choosing, places, links, watching, worlds, back, loading, dealing, outage, reader }, only = (process.env.PART || Object.keys(PARTS).join()).split(",");
  for (const s of (process.argv[2] || "phone,desk").split(",")) for (const k of only) { try { await PARTS[k](b, s); } catch (e) { ok(s, k + " ran to its end", false, String(e.message).slice(0, 300)); } }
  await b.close(); console.log(bad ? bad + " of " + n + " FAILED" : "all " + n + " passed"); process.exit(bad ? 1 : 0);
})();

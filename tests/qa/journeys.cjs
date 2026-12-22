// Whole-site end-to-end journeys (UX directive section 11, Dec 22 2026, thread 02). Each check presses or opens
// something and then checks what that did: the list, the price, the saved state, what is on screen and reachable.
// How a button looks afterwards is never the evidence.
//
//   QA_ENGINE=chromium|webkit|firefox  QA_VIEWS=desktop,phone,...  QA_ONLY=sold,mega,layout,images,text
//   NODE_PATH=$(npm root -g) node tests/qa/journeys.cjs [--json out.json]
//
// Groups:
//   sold    Where to buy, Sold? on Steely Throwing Knives (synthetic member, fake server answers /gone ok, 500, dropped)
//   mega    Mega Deals: every meaningful column sorts, by the number behind "1.2M", both ways, and the sort holds
//   layout  every main screen at every size: no sideways page scroll, no primary column or button hidden in an inner
//           sideways scroller or off the right edge, nothing covering a control, touch targets at least 24 px
//   images  real item pictures (not the blank stand-ins older checks use): drawn inside their box, no overlap with
//           the next row, no picture with an opaque square background, none broken. Heavenpiercer is a fixed case
//   text    no "undefined", "NaN" or "[object" shown to a player, no script errors
// Every size here is emulated in a desktop browser engine (Playwright device settings), never a real device.
// Exit: 1 when any check fails or errors. KNOWN (tests/qa/journeys-known.json) lists failures that are open defects with
// an issue id; they are printed as KNOWN and still counted, so a fixed one shows up as "fixed, remove from known".
"use strict";
const fs = require("fs"), path = require("path"), E = require("./e2e.cjs");
const ONLY = (process.env.QA_ONLY || "sold,mega,layout,images,text").split(",");
const VIEWS_ALL = (process.env.QA_VIEWS || "desktop,tablet,phone,phone-land,narrow,zoom125").split(",");
const OUT = process.argv.includes("--json") ? process.argv[process.argv.indexOf("--json") + 1] : null;
const KNOWN = (() => { try { return JSON.parse(fs.readFileSync(path.join(__dirname, "journeys-known.json"), "utf8")); } catch (e) { return {}; } })();
const results = [];
function rec(id, pass, note, view) {
  const key = id + (view ? "@" + view : ""), k0 = KNOWN[key] || KNOWN[id], k = k0 && (!k0.views || k0.views.includes(view)) ? k0 : null;
  results.push({ id, view: view || "", engine: E.ENGINE, pass: pass === true, error: pass === "error", note: String(note === undefined ? "" : note).slice(0, 400), known: k ? k.issue : "" });
  const tag = pass === "error" ? "ERROR" : pass ? (k ? "FIXED" : "ok   ") : k ? "KNOWN" : "FAIL ";
  console.log(tag + " " + key + (k && !pass ? " [" + k.issue + "]" : "") + (note !== undefined && note !== "" ? " | " + String(note).slice(0, 300) : ""));
}
async function guard(id, view, fn) { try { await fn(); } catch (e) { rec(id, "error", "the check could not run: " + String(e && e.message || e).split("\n")[0], view); } }
const N = "Steely Throwing Knives";
const ready = (n) => "window.fmD && window.fmD() && window.fmD().byName && (window.fmD().byName[" + JSON.stringify(n) + "] || {}).buy";
async function openCard(p, n) {
  await p.evaluate((n) => { location.hash = "#item=" + encodeURIComponent(n); }, n);
  await p.waitForFunction((n) => { const ip = document.querySelector("#ip"); return ip && ip.dataset.item === n && ip.querySelector(".ih"); }, n, { timeout: 30000 });
  await p.waitForTimeout(600);
}
// what the card says right now, read from the page (never from the test's own data)
const cardState = (p) => p.evaluate((n) => {
  const it = window.fmD().byName[n], rows = [...document.querySelectorAll("#ip .lbuy .li")].filter((e) => !e.classList.contains("ncnote") && !e.classList.contains("lmore"));
  const hs = [...document.querySelectorAll("#ip .hsv")].find((d) => /Cheapest now/.test(d.innerText));
  return { rows: rows.map((e) => ({ t: e.innerText.replace(/\s+/g, " ").trim(), btn: (e.querySelector(".soldbtn") || {}).textContent || "" })),
    cheapest: hs ? hs.innerText.replace(/\s+/g, " ") : "", cheapRow: ((document.querySelector("#ip .lbuy .li.cheap") || {}).innerText || "").replace(/\s+/g, " "), typ: it.typ, sales: (it.sales || []).length, alerts: [...document.querySelectorAll("[role=alert], .toast, .err")].map((e) => e.innerText).filter(Boolean) };
}, N);
const T = E.T();
const steely = (extra) => [
  // Brightmoss is the cheapest and was seen twice (a watcher re-sends an unchanged listing), so the board calls it up;
  // Duskwillow asks the same price, seen earlier, so when Brightmoss goes Cheapest now must move to Duskwillow
  { s: "Brightmoss", i: N, p: 8800, q: 1, t: T - 1500, r: "FM3", c: 7 }, { s: "Brightmoss", i: N, p: 8800, q: 1, t: T - 300, r: "FM3", c: 7 },
  { s: "Kettleworth", i: N, p: 9500, q: 1, t: T - 240, r: "FM5", c: 2 },
  { s: "Duskwillow", i: N, p: 8800, q: 1, t: T - 1200, r: "FM7", c: 4 },
].concat(extra || []);
async function soldPress(S, view, mode, live) {
  const p = await S.open("/", view, { member: true, gone: mode, live: E.bundle(live || steely()) }, ready(N));
  await openCard(p, N); const before = await cardState(p);
  await p.locator("#ip .lbuy .li", { hasText: "Brightmoss" }).locator(".soldbtn").first().click();
  await p.waitForTimeout(2500); const after = await cardState(p);
  return { p, before, after };
}
const rowOf = (st, s) => st.rows.find((r) => r.t.includes(s));
async function groupSold(S, view) {
  // 1-3, 7, 9: a report the server accepts
  await guard("sold.ok", view, async () => {
    const { p, before, after } = await soldPress(S, view, "ok");
    rec("sold.ok.request-sent", p.fake.writes.some((w) => w.path === "/gone"), p.fake.writes.map((w) => w.path).join(","), view);
    rec("sold.ok.leaves-available-list", !!rowOf(before, "Brightmoss") && !rowOf(after, "Brightmoss"), "after: " + after.rows.map((r) => r.t.slice(0, 50)).join(" || "), view);
    // Cheapest now names no shop; the row Where to buy marks as the cheapest says which listing it is
    rec("sold.ok.cheapest-moves", /Brightmoss/.test(before.cheapRow) && !!after.cheapRow && !/Brightmoss/.test(after.cheapRow), "before: " + before.cheapest + " [" + before.cheapRow.slice(0, 40) + "] / after: " + after.cheapest + " [" + after.cheapRow.slice(0, 40) + "]", view);
    const both = after.rows.filter((r) => /sold/i.test(r.t + " " + r.btn) && /still up/i.test(r.t));
    rec("sold.ok.no-contradictory-labels", both.length === 0, both.map((r) => r.t.slice(0, 80)).join(" || "), view);
    rec("sold.ok.same-price-other-shop-untouched", !!rowOf(after, "Duskwillow") && !/✓|sold/i.test(rowOf(after, "Duskwillow").btn.replace("Sold?", "")), (rowOf(after, "Duskwillow") || {}).t, view);
    rec("sold.ok.undo-offered", await p.locator("#ip .lbuy, #ip").getByRole("button", { name: /undo|restore|not sold|put back/i }).count() > 0, "", view);
    rec("sold.ok.report-is-not-a-sale", after.sales === before.sales && after.typ === before.typ, "sales " + before.sales + "->" + after.sales + ", typical " + before.typ + "->" + after.typ, view);
    // 5: a reload keeps the state
    await p.reload({ waitUntil: "load" }); await p.waitForFunction(ready(N), null, { timeout: 60000 }); await openCard(p, N);
    const re = await cardState(p);
    rec("sold.ok.reload-keeps-state", !rowOf(re, "Brightmoss"), re.rows.map((r) => r.t.slice(0, 60)).join(" || "), view);
    const bad = re.rows.concat(after.rows).filter((r) => /undefined|NaN/.test(r.t));
    rec("sold.ok.no-undefined-in-labels", bad.length === 0, bad.map((r) => r.t.slice(0, 80)).join(" || "), view);
    await p.context().close();
  });
  // 4: a report the server refuses, and one that never arrives
  for (const mode of ["fail", "offline"]) await guard("sold." + mode, view, async () => {
    const { p, after } = await soldPress(S, view, mode); const a = rowOf(after, "Brightmoss");
    rec("sold." + mode + ".no-false-confirmation", !!a && !/✓/.test(a.btn), a ? a.btn + " | " + a.t.slice(0, 60) : "row gone", view);
    const why = await p.evaluate(() => { const b = [...document.querySelectorAll("#ip .lbuy .li")].find((e) => /Brightmoss/.test(e.innerText)); const s = b && b.querySelector(".soldbtn"); return s ? (s.title || "") + " " + (s.getAttribute("aria-label") || "") : ""; });
    const said = after.alerts.length > 0 || (a && /try again|couldn|didn.t go|failed|error/i.test(a.t + a.btn)), told = /try again|couldn|didn.t go|failed|error/i.test(why);
    rec("sold." + mode + ".error-shown", said || told, said ? after.alerts.join(" | ").slice(0, 120) : told ? "only in the button's hover title, which a touch screen never shows: " + why.trim().slice(0, 80) : "", view);
    await p.context().close();
  });
  // 8: a genuine relisting comes back: after the report a scan visits the shop without it (another item only), then a
  // later scan sees it listed again at the same price
  await guard("sold.relist", view, async () => {
    const { p } = await soldPress(S, view, "ok");
    const later = Math.floor(E.fixture.now() / 1000) + 120;
    await p.context().route(/^https:\/\/api\.maplefm\.gg\/data\/live/, (r) => r.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(E.bundle(steely([{ s: "Brightmoss", i: "Mithril Ore", p: 5000, q: 1, t: later - 90, r: "FM3", c: 7 }, { s: "Brightmoss", i: N, p: 8800, q: 1, t: later, r: "FM3", c: 7 }]))), headers: { "access-control-allow-origin": "https://maplefm.gg", "access-control-allow-credentials": "true" } }));
    await p.reload({ waitUntil: "load" }); await p.waitForFunction(ready(N), null, { timeout: 60000 }); await openCard(p, N);
    const re = await cardState(p), a = rowOf(re, "Brightmoss");
    rec("sold.relist.comes-back", !!a && !/✓/.test(a.btn) && !/marked sold/i.test(a.t), a ? a.t.slice(0, 80) + " | " + a.btn : "missing", view);
    await p.context().close();
  });
}
// Mega Deals: synthetic deals whose profits and prices cross K, M and B so text order and number order differ
const MEGA = (() => { const t = T; const d = (item, p, flip, off, typ, s, ago, q) => ({ item, p, flip, off, typ, s, where: "FM3 ch7", t: t - ago, q: q || 1, roll: "" });
  return [d("Work Gloves", 9000000, 1200000, 0.40, 15000000, "SynMegaA", 60), d("Steely Throwing Knives", 9000, 900000, 0.30, 1300000, "SynMegaB", 600),
    d("Heavenpiercer", 1200000000, 300000000, 0.20, 1500000000, "SynMegaC", 1200), d("Steel Slain", 450000, 2500000, 0.85, 2950000, "SynMegaD", 30),
    d("Mithril Ore", 999, 95000, 0.50, 2000, "SynMegaE", 3000, 50), d("Esther Shield", 85000000, 15000000, 0.15, 100000000, "SynMegaF", 90)]; })();
async function groupMega(S, view) {
  await guard("mega", view, async () => {
    const p = await S.open("/", view, { member: true, mega: MEGA, live: E.bundle(steely()) }, ready(N));
    await p.waitForFunction(() => !document.getElementById("tab-mega").hidden, null, { timeout: 30000 });
    await p.click("#tab-mega"); await p.waitForFunction(() => document.querySelectorAll("#mega-rows tr").length >= 6, null, { timeout: 30000 });
    const order = () => p.evaluate(() => [...document.querySelectorAll("#mega-rows tr")].map((tr) => tr.dataset.item));
    const byProfit = MEGA.slice().sort((a, b) => b.flip - a.flip).map((d) => d.item), byPrice = MEGA.slice().sort((a, b) => a.p - b.p).map((d) => d.item);
    const heads = await p.evaluate(() => [...document.querySelectorAll("#mega-view thead th")].map((th) => ({ t: th.innerText.trim(), sortable: !!(th.querySelector("button") || th.getAttribute("aria-sort") !== null || th.getAttribute("role") === "button" || th.tabIndex >= 0) })));
    const want = ["Item", "Price", "Profit", "Under typical", "Posted"];
    const missing = want.filter((w) => !heads.some((h) => h.t.toLowerCase().startsWith(w.toLowerCase()) && h.sortable));
    rec("mega.columns-sortable", missing.length === 0, "not sortable: " + missing.join(", "), view);
    const clickHead = async (name) => { const th = p.locator("#mega-view thead th", { hasText: name }).first(); const b = th.locator("button"); await ((await b.count()) ? b.first() : th).click(); await p.waitForTimeout(400); };
    let o = []; try { await clickHead("Profit"); o = await order(); } catch (e) {}
    const top = o[0] === byProfit[0]; let desc = JSON.stringify(o) === JSON.stringify(byProfit);
    if (!desc) { try { await clickHead("Profit"); o = await order(); desc = JSON.stringify(o) === JSON.stringify(byProfit); } catch (e) {} }
    rec("mega.profit-highest-first", desc, "got " + o.join(", "), view);
    let asc = false; try { await clickHead("Profit"); const o2 = await order(); asc = JSON.stringify(o2) === JSON.stringify(byProfit.slice().reverse()); } catch (e) {}
    rec("mega.profit-both-ways", asc, "", view);
    let pr = []; try { await clickHead("Price"); pr = await order(); if (JSON.stringify(pr) !== JSON.stringify(byPrice) && JSON.stringify(pr) !== JSON.stringify(byPrice.slice().reverse())) { await clickHead("Price"); pr = await order(); } } catch (e) {}
    rec("mega.price-sorts-by-number", JSON.stringify(pr) === JSON.stringify(byPrice) || JSON.stringify(pr) === JSON.stringify(byPrice.slice().reverse()), "got " + pr.join(", "), view);
    // the sort holds across a refresh of the feed and a trip to another tab
    let held = false; try { await clickHead("Profit"); let o3 = await order(); if (o3[0] !== byProfit[0]) { await clickHead("Profit"); o3 = await order(); }
      await p.click("#tab-prices"); await p.waitForTimeout(400); await p.click("#tab-mega"); await p.waitForTimeout(800); const o4 = await order(); held = o3[0] === byProfit[0] && JSON.stringify(o4) === JSON.stringify(o3); } catch (e) {}
    rec("mega.sort-survives-tab-switch", held, "", view);
    await p.context().close();
  });
}
// Layout: the screens a player uses most, at every size
const SCREENS = [
  ["board", "/", null], ["card", "/", N], ["deals", "/#deals", null], ["mega", "/", "@mega"], ["sell", "/#sell", null], ["positions", "/#positions", null],
  ["item-page", "/item/steely-throwing-knives/", null], ["equip-page", "/item/work-gloves/", null], ["market", "/market.html", null],
];
const LAYOUT_PROBE = (touchView) => {
  const W = innerWidth, H = innerHeight, vis = (e) => { const r = e.getBoundingClientRect(), s = getComputedStyle(e); return r.width > 0 && r.height > 0 && s.visibility !== "hidden" && s.display !== "none" && +s.opacity !== 0; };
  const name = (e) => (e.id ? "#" + e.id : e.tagName.toLowerCase() + (e.className && typeof e.className === "string" ? "." + e.className.trim().split(/\s+/).slice(0, 2).join(".") : "")) + (e.innerText ? " '" + e.innerText.trim().replace(/\s+/g, " ").slice(0, 24) + "'" : "");
  const pageOver = document.documentElement.scrollWidth - W;
  // inner sideways scrollers holding columns or controls a player can't see without finding the scroll
  const hidden = [];
  for (const e of document.querySelectorAll("body *")) {
    if (!vis(e)) continue; const s = getComputedStyle(e); if (!/(auto|scroll)/.test(s.overflowX) || e.scrollWidth <= e.clientWidth + 2) continue;
    const r = e.getBoundingClientRect(), right = Math.min(r.right, W);
    const off = [...e.querySelectorAll("th, button, a[href], input, select")].filter((c) => vis(c) && c.getBoundingClientRect().left >= right - 4);
    if (off.length) hidden.push(name(e) + " hides " + off.length + ": " + off.slice(0, 4).map((c) => (c.innerText || c.getAttribute("aria-label") || c.tagName).trim().replace(/\s+/g, " ").slice(0, 18)).join(", "));
  }
  // controls past the screen's right edge with no scroller at all (cut off)
  const cut = [...document.querySelectorAll("main button, main a[href], main input, main select, #side button, .window button, header button, nav button")].filter((c) => vis(c) && c.getBoundingClientRect().right > W + 1 && c.getBoundingClientRect().left < W).slice(0, 6).map(name);
  // something sitting on top of a control. Content scrolling under a sticky header is normal, so a control found
  // covered is scrolled to the middle of the screen and tried again; only one still covered there counts. While a
  // dialog or the item card's backdrop is open, only the controls inside it are judged (the rest is meant to be under it).
  const modal = [...document.querySelectorAll("[aria-modal=true], dialog[open], #ip")].filter((m) => vis(m) && (m.tagName === "DIALOG" || m.getAttribute("aria-modal") === "true" || (document.getElementById("scrim") && vis(document.getElementById("scrim")))));
  const top = modal.length ? modal[modal.length - 1] : null;
  const coveredAt = (c) => { const r = c.getBoundingClientRect(); if (r.top < 0 || r.bottom > H || r.left < 0 || r.right > W || r.width < 4 || r.height < 4) return null;
    const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2); if (!hit || c.contains(hit) || hit.contains(c)) return null; const lab = c.closest("label"); if (lab && lab.contains(hit)) return null; return hit; };
  const covered = [], sx = scrollX, sy = scrollY;
  for (const c of document.querySelectorAll("button, a[href], input, select, [role=tab]")) {
    if (!vis(c) || c.closest("[hidden]") || (top && !top.contains(c))) continue;
    let hit = coveredAt(c); if (!hit) continue;
    c.scrollIntoView({ block: "center", inline: "nearest" }); hit = coveredAt(c); window.scrollTo(sx, sy);
    if (hit) covered.push(name(c) + " under " + name(hit));
  }
  // judged on every phone or tablet size, also where the engine cannot emulate touch (Firefox)
  const touch = touchView || matchMedia("(pointer: coarse)").matches;
  // WCAG 2.2 target size (minimum) is 24 x 24 CSS px; a checkbox inside a bigger label counts as the label, a link in a
  // line of text is exempt (the standard's inline exception)
  const small = touch ? [...document.querySelectorAll("button, a[href], input:not([type=hidden]), select, [role=tab]")].filter((c) => { if (!vis(c)) return false; const t = c.closest("label") || c, r = t.getBoundingClientRect(); return r.top >= 0 && r.bottom <= H && (r.width < 24 || r.height < 24) && !(c.tagName === "A" && getComputedStyle(c).display === "inline"); }).slice(0, 8).map((c) => name(c) + (c.tagName === "INPUT" ? "[" + (c.type || "text") + (c.id ? " #" + c.id : "") + "]" : "") + " " + Math.round(c.getBoundingClientRect().width) + "x" + Math.round(c.getBoundingClientRect().height)) : [];
  return { pageOver, hidden, cut, covered: covered.slice(0, 8), small };
};
async function openScreen(S, view, sc) {
  const [id, url, extra] = sc, member = ["card", "deals", "mega", "sell", "positions"].includes(id) || id === "board";
  const p = await S.open(url, view, { member, mega: MEGA, live: E.bundle(steely()) }, url === "/" || url.startsWith("/#") ? ready(N) : null);
  if (extra === "@mega") { await p.waitForFunction(() => !document.getElementById("tab-mega").hidden, null, { timeout: 30000 }).catch(() => {}); await p.click("#tab-mega").catch(() => {}); await p.waitForTimeout(1200); }
  else if (extra) await openCard(p, extra);
  return p;
}
async function groupLayout(S, view) {
  for (const sc of SCREENS) await guard("layout." + sc[0], view, async () => {
    const p = await openScreen(S, view, sc), m = await p.evaluate(LAYOUT_PROBE, /phone|tablet|narrow|zoom/.test(view));
    rec("layout." + sc[0] + ".no-sideways-page-scroll", m.pageOver <= 1, m.pageOver + " px wider than the screen", view);
    rec("layout." + sc[0] + ".nothing-hidden-in-inner-scroller", m.hidden.length === 0, m.hidden.join(" || "), view);
    rec("layout." + sc[0] + ".no-control-cut-off", m.cut.length === 0, m.cut.join(" || "), view);
    rec("layout." + sc[0] + ".no-control-covered", m.covered.length === 0, m.covered.join(" || "), view);
    if (m.small.length || /phone|tablet|narrow|zoom/.test(view)) rec("layout." + sc[0] + ".touch-targets-24px", m.small.length === 0, m.small.join(" || "), view);
    if (sc[0] === "card" || sc[0] === "board" || sc[0] === "mega") rec("text." + sc[0] + ".no-script-errors", p.errs.length === 0, p.errs.join(" | "), view);
    await p.context().close();
  });
}
// Pictures: every item picture on a screen, drawn with the real files
const IMG_PROBE = () => {
  const out = [];
  for (const im of document.querySelectorAll("img")) {
    const r = im.getBoundingClientRect(); if (r.width === 0 || r.height === 0) continue; const s = getComputedStyle(im); if (s.display === "none" || s.visibility === "hidden") continue;
    const src = im.currentSrc || im.src || ""; if (/^data:image\/svg|\.svg(\?|$)|avatar|emblem|logo|favicon/i.test(src) || im.closest("header .brand")) continue;
    const box = im.parentElement.getBoundingClientRect(), row = im.closest("tr, li, .li, .lrow, .card");
    const rr = row ? row.getBoundingClientRect() : null;
    let corner = null;
    try { if (im.complete && im.naturalWidth > 0) { const c = document.createElement("canvas"); c.width = im.naturalWidth; c.height = im.naturalHeight; const g = c.getContext("2d"); g.drawImage(im, 0, 0); const px = [[0, 0], [c.width - 1, 0], [0, c.height - 1], [c.width - 1, c.height - 1]].map(([x, y]) => g.getImageData(x, y, 1, 1).data[3]); corner = Math.min(...px); } } catch (e) { corner = "tainted"; }
    out.push({ src: src.replace(/^https:\/\/maplefm\.gg/, "").slice(0, 80), cls: (im.className + " " + (im.parentElement.className || "")).trim(), item: (im.closest("[data-item]") || {}).dataset ? (im.closest("[data-item]").dataset.item || "") : "", w: Math.round(r.width), h: Math.round(r.height), nat: im.naturalWidth + "x" + im.naturalHeight, broken: im.complete && im.naturalWidth === 0,
      spill: Math.round(Math.max(r.right - box.right, r.bottom - box.bottom, box.left - r.left, box.top - r.top)), rowSpill: rr ? Math.round(Math.max(r.bottom - rr.bottom, rr.top - r.top)) : 0, inRow: !!(im.closest("tr, li, .li, [data-item]")) && !im.closest(".ih, .hero, header"), corner });
  }
  return out;
};
async function groupImages(S, view) {
  const shots = [["board", "/", null], ["card", "/", N], ["mega", "/", "@mega"], ["card-heavenpiercer", "/", "Heavenpiercer"], ["item-page", "/item/heavenpiercer/", null]];
  for (const sc of shots) await guard("images." + sc[0], view, async () => {
    const p = await openScreen(S, view, sc); await p.waitForTimeout(3500);   // the page's own icon retry waits 2.5 s
    const ims = await p.evaluate(IMG_PROBE);
    if (process.env.QA_IMG_DUMP) console.log("pictures " + sc[0] + "@" + view + ": " + JSON.stringify(ims.slice(0, +process.env.QA_IMG_DUMP)));
    const big = ims.filter((i) => i.inRow && (i.w > 48 || i.h > 48)), spill = ims.filter((i) => i.spill > 2), row = ims.filter((i) => i.rowSpill > 2), opaque = ims.filter((i) => i.corner !== null && i.corner !== "tainted" && i.corner > 0 && (i.inRow || /itc|ic\b|mg-ic|cap/.test(i.cls))), broken = ims.filter((i) => i.broken);
    const fmt = (l) => l.slice(0, 5).map((i) => (i.item || i.src) + " " + i.w + "x" + i.h + " (" + i.cls + ")").join(" || ");
    rec("images." + sc[0] + ".row-icons-at-most-48px", big.length === 0, fmt(big), view);
    rec("images." + sc[0] + ".inside-their-box", spill.length === 0, fmt(spill), view);
    rec("images." + sc[0] + ".no-overlap-with-next-row", row.length === 0, fmt(row), view);
    rec("images." + sc[0] + ".no-opaque-background", opaque.length === 0, fmt(opaque), view);
    rec("images." + sc[0] + ".none-broken", broken.length === 0, fmt(broken), view);
    rec("images." + sc[0] + ".pictures-checked", ims.length > 0, ims.length + " pictures", view);
    await p.context().close();
  });
}
async function groupText(S, view) {
  for (const sc of [["board", "/", null], ["card", "/", N], ["mega", "/", "@mega"], ["item-page", "/item/steely-throwing-knives/", null]]) await guard("text." + sc[0], view, async () => {
    const p = await openScreen(S, view, sc);
    const bad = await p.evaluate(() => { const w = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT); const o = []; let n; while ((n = w.nextNode())) { const t = n.nodeValue; if (/\bundefined\b|\bNaN\b|\[object /.test(t) && n.parentElement && n.parentElement.offsetParent !== null && !n.parentElement.closest("script,style,noscript")) o.push(t.trim().slice(0, 60)); } return o; });
    rec("text." + sc[0] + ".no-broken-values-shown", bad.length === 0, bad.slice(0, 5).join(" | "), view);
    await p.context().close();
  });
}
(async () => {
  const S = await E.start(); const t0 = Date.now();
  console.log("journeys: engine " + E.ENGINE + ", sizes " + VIEWS_ALL.join(",") + " (all emulated), pictures " + S.ICONS + ", fixture " + E.fixture.pack);
  for (const view of VIEWS_ALL) {
    if (ONLY.includes("sold") && ["desktop", "phone"].includes(view)) await groupSold(S, view);
    if (ONLY.includes("mega") && ["desktop", "phone"].includes(view)) await groupMega(S, view);
    if (ONLY.includes("layout")) await groupLayout(S, view);
    if (ONLY.includes("images") && ["desktop", "phone"].includes(view)) await groupImages(S, view);
    if (ONLY.includes("text") && ["desktop", "phone"].includes(view)) await groupText(S, view);
  }
  await S.browser.close();
  const fail = results.filter((r) => !r.pass), err = results.filter((r) => r.error), known = fail.filter((r) => r.known && !r.error), fixed = results.filter((r) => r.pass && r.known);
  console.log("journeys: " + results.length + " checks, " + (results.length - fail.length) + " passed, " + (fail.length - err.length) + " failed (" + known.length + " are known open defects), " + err.length + " could not run, " + fixed.length + " known defects now pass; " + Math.round((Date.now() - t0) / 1000) + " s");
  if (S.notInPack.size) console.log("journeys: live data files answered 404 (not in the pack or this checkout): " + [...S.notInPack].join(", "));
  if (Object.keys(S.outside).length) console.log("journeys: blocked outside hosts " + JSON.stringify(S.outside));
  if (OUT) fs.writeFileSync(OUT, JSON.stringify({ engine: E.ENGINE, views: VIEWS_ALL, emulated: true, at: new Date().toISOString(), results }, null, 1));
  process.exitCode = fail.length ? 1 : 0;
})();

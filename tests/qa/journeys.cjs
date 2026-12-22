// Whole-site end-to-end journeys (UX directive section 11, Dec 22 2026, thread 02). Each check presses or opens
// something and then checks what that did: the list, the price, the saved state, what is on screen and reachable.
// How a button looks afterwards is never the evidence.
//
//   QA_ENGINE=chromium|webkit|firefox  QA_VIEWS=desktop,phone,...  QA_ONLY=sold,mega,layout,nav,images,text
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
const ONLY = (process.env.QA_ONLY || "sold,mega,layout,nav,images,text").split(",");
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
const BOARD_READY = "window.fmD && window.fmD() && window.fmD().list && window.fmD().list.length > 100 && document.querySelectorAll('#rows tr').length > 5";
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
    // untouched: still listed, its button reads as it did before the report (whatever the design calls it)
    const dB = rowOf(before, "Duskwillow"), dA = rowOf(after, "Duskwillow");
    rec("sold.ok.same-price-other-shop-untouched", !!dA && !!dB && dA.btn.trim() === dB.btn.trim() && !/✓|marked sold|reported/i.test(dA.t.replace(dA.btn, "")), (dA || {}).t, view);
    const undo = p.getByRole("button", { name: /undo|restore|not sold|put back/i }).filter({ visible: true });
    rec("sold.ok.undo-offered", await undo.count() > 0, "", view);
    // Undo really undoes: the row is back, Cheapest now returns, and the server is told
    if (await undo.count()) { const n0 = p.fake.writes.length; await undo.first().click(); await p.waitForTimeout(1500); const u = await cardState(p);
      rec("sold.ok.undo-restores", !!rowOf(u, "Brightmoss") && /Brightmoss/.test(u.cheapRow), "after undo: " + u.rows.map((r) => r.t.slice(0, 40)).join(" || "), view);
      // honest undo: either the server is asked to take the report back, or the player is told it can't be (a server without undo)
      const sent = p.fake.writes.slice(n0).some((w) => w.path === "/gone" && /"undo":true/.test(w.body || "")), said = await p.evaluate(() => (document.querySelector("#sbar") || document.body).innerText);
      rec("sold.ok.undo-tells-the-server-or-says-so", sent || /expires|wasn't taken back|not taken back/i.test(said), (sent ? "undo sent" : "no undo sent; bar: " + said.replace(/\s+/g, " ").slice(0, 120)), view);
      await openCard(p, N).catch(() => {}); await p.locator("#ip .lbuy .li", { hasText: "Brightmoss" }).locator(".soldbtn").first().click().catch(() => {}); await p.waitForTimeout(2000); }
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
  // a slow line: nothing may claim success before the server has answered, and the answer must then show
  await guard("sold.slow", view, async () => {
    const p = await S.open("/", view, { member: true, gone: "slow", live: E.bundle(steely()) }, ready(N));
    await openCard(p, N); await p.locator("#ip .lbuy .li", { hasText: "Brightmoss" }).locator(".soldbtn").first().click(); await p.waitForTimeout(1500);
    const mid = await cardState(p), a = rowOf(mid, "Brightmoss");
    rec("sold.slow.no-confirmation-before-answer", !!a && !/✓/.test(a.btn) && !/marked sold|reported/i.test(a.t), a ? a.btn + " | " + a.t.slice(0, 60) : "row already gone before the server answered", view);
    await p.waitForTimeout(6500); const end = await cardState(p), b = rowOf(end, "Brightmoss");
    rec("sold.slow.confirms-after-answer", !b || /✓|marked sold|you marked/i.test(b.btn + " " + b.t), b ? b.btn + " | " + b.t.slice(0, 60) : "row left the list", view);
    await p.context().close();
  });
  // a double tap sends one report, not two
  await guard("sold.double-tap", view, async () => {
    const p = await S.open("/", view, { member: true, live: E.bundle(steely()) }, ready(N));
    await openCard(p, N); const b = p.locator("#ip .lbuy .li", { hasText: "Brightmoss" }).locator(".soldbtn").first();
    await b.click(); await b.click({ timeout: 1500 }).catch(() => {}); await p.waitForTimeout(2000);
    const n = p.fake.writes.filter((w) => w.path === "/gone").length;
    rec("sold.double-tap.one-report", n === 1, n + " reports sent", view);
    await p.context().close();
  });
  // two copies of the same item at the same price from one shop: reporting one leaves the other
  await guard("sold.twin", view, async () => {
    // two identical copies in ONE shop: the same seller, shop and price, read in the same scan. (A second shop of the same
    // seller is not a twin: a character keeps one shop, so an older sighting elsewhere is the same item before a move.)
    const twin = steely([{ s: "Brightmoss", i: N, p: 8800, q: 1, t: T - 300, r: "FM3", c: 7 }]);
    const { p, before, after } = await soldPress(S, view, "ok", twin);
    const copies = (st) => st.rows.filter((r) => r.t.includes("Brightmoss") && !/marked sold|✓/i.test(r.t + r.btn)).reduce((n, r) => n + (+((r.t.match(/[×x]\s?(\d+)\b/) || [])[1]) || 1), 0);
    const bar = await p.evaluate(() => (document.querySelector("#sbar") || document.body).innerText.replace(/\s+/g, " "));
    const nb = copies(before), na = copies(after);
    rec("sold.twin.shows-both-copies", nb >= 2, nb + " Brightmoss copies shown before the report", view);
    rec("sold.twin.reports-one-copy", (nb >= 2 && na === nb - 1) || (na >= 1 && /1 more at this price/.test(bar)), nb + " before, " + na + " still shown after; bar: " + bar.slice(0, 90), view);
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
// Mega Deals sits behind the bottom bar's Deals button on phones in the new layout; today's site shows the tab directly
async function openMega(p) {
  if (!(await p.locator("#tab-mega").isVisible().catch(() => false))) { const nb = p.locator(".nb [data-nb=deals]"); if (await nb.isVisible().catch(() => false)) { await nb.click(); await p.waitForTimeout(600); } }
  await p.click("#tab-mega", { timeout: 15000 });
}
async function groupMega(S, view) {
  await guard("mega", view, async () => {
    const p = await S.open("/", view, { member: true, mega: MEGA, live: E.bundle(steely()) }, ready(N));
    await p.waitForFunction(() => !document.getElementById("tab-mega").hidden, null, { timeout: 30000 });
    await openMega(p); await p.waitForFunction(() => document.querySelectorAll("#mega-rows tr").length >= 6, null, { timeout: 30000 });
    const order = () => p.evaluate(() => [...document.querySelectorAll("#mega-rows tr")].map((tr) => tr.dataset.item));
    const byProfit = MEGA.slice().sort((a, b) => b.flip - a.flip).map((d) => d.item), byPrice = MEGA.slice().sort((a, b) => a.p - b.p).map((d) => d.item);
    const heads = await p.evaluate(() => { const th = [...document.querySelectorAll("#mega-view thead th")].filter((e) => e.offsetParent).map((th) => ({ t: th.innerText.trim(), sortable: !!(th.querySelector("button") || th.getAttribute("aria-sort") !== null || th.getAttribute("role") === "button" || th.tabIndex >= 0) }));
      const seg = [...document.querySelectorAll("#mega-view .dl-seg button, #mega-view [role=radiogroup] button")].filter((e) => e.offsetParent).map((b) => ({ t: b.innerText.trim(), sortable: true })); return th.concat(seg); });
    const want = ["Item", "Price", "Profit", "Under typical", "Posted"];
    const missing = want.filter((w) => !heads.some((h) => h.t.toLowerCase().includes(w.toLowerCase()) && h.sortable));
    // the owner asked for every DESKTOP column to sort; a phone layout with no column headings sorts from buttons and a list (owner-sort-options)
    const theadShown = await p.evaluate(() => [...document.querySelectorAll("#mega-view thead th")].some((e) => e.offsetParent));
    if (theadShown) rec("mega.columns-sortable", missing.length === 0, "not sortable: " + missing.join(", "), view);
    // a column heading (desktop) or, where the page sorts from a row of buttons instead (phones), the button with that name
    const clickHead = async (name) => { const th = p.locator("#mega-view thead th", { hasText: name }).first();
      if (await th.count() && await th.isVisible()) { const b = th.locator("button"); await ((await b.count()) ? b.first() : th).click(); }
      else { const sb = p.locator("#mega-view .dl-seg button, #mega-view [role=radiogroup] button", { hasText: name }).filter({ visible: true }).first();
        if (await sb.count()) await sb.click({ timeout: 3000 });
        else { // a sort list: pick the next option naming it (so a second call flips the direction, as a heading would)
          const sel = p.locator("#mega-view select").filter({ visible: true }).first(); const syn = { price: ["price", "cheapest", "dearest"], profit: ["profit"], posted: ["posted", "newest", "oldest"] }[name.toLowerCase()] || [name.toLowerCase()];
          const opts = await sel.locator("option").evaluateAll((os, w) => os.filter((o) => w.some((x) => o.textContent.toLowerCase().includes(x))).map((o) => o.value), syn);
          if (!opts.length) throw new Error("no sort for " + name); const cur = await sel.inputValue(); await sel.selectOption(opts[(opts.indexOf(cur) + 1) % opts.length]); } }
      await p.waitForTimeout(400); };
    // the profit numbers the page shows, in row order (column under the Profit heading, or the profit cell of a card)
    const shownProfit = () => p.evaluate(() => { const ths = [...document.querySelectorAll("#mega-view thead th")]; const ix = ths.findIndex((t) => t.offsetParent && /profit/i.test(t.innerText));
      const num = (t) => { const m = (t || "").replace(/,/g, "").match(/([+\-\u2212]?)(\d+(?:\.\d+)?)\s*([KMB]?)/i); if (!m) return null; return (m[1] && m[1] !== "+" ? -1 : 1) * +m[2] * ({ k: 1e3, m: 1e6, b: 1e9 }[m[3].toLowerCase()] || 1); };
      return [...document.querySelectorAll("#mega-rows tr[data-item]")].map((tr) => { const c = tr.querySelector(".c-net") || (ix >= 0 ? tr.children[ix] : null); return c ? num(c.innerText) : null; }); });
    const ordered = (v, dir) => { const n = v.filter((x) => x != null); return n.length >= 3 && new Set(n).size >= 3 && n.every((x, i) => i === 0 || (dir < 0 ? x <= n[i - 1] : x >= n[i - 1])) && v.slice(0, n.length).every((x) => x != null); };
    let o = []; try { await clickHead("Profit"); o = await order(); } catch (e) {}
    // judged on the profit the page SHOWS when it shows one (the new build estimates a resale; today's board shows the server's flip)
    const isDesc = async () => { const v = await shownProfit(); return v.some((x) => x != null) ? ordered(v, -1) : JSON.stringify(await order()) === JSON.stringify(byProfit); };
    const isAsc = async () => { const v = await shownProfit(); return v.some((x) => x != null) ? ordered(v, 1) : JSON.stringify(await order()) === JSON.stringify(byProfit.slice().reverse()); };
    let desc = false; try { desc = await isDesc(); } catch (e) {}
    if (!desc) { try { await clickHead("Profit"); o = await order(); desc = await isDesc(); } catch (e) {} }
    rec("mega.profit-highest-first", desc, "got " + o.join(", ") + " | shown " + JSON.stringify(await shownProfit().catch(() => [])), view);
    let asc = false; try { await clickHead("Profit"); asc = await isAsc(); } catch (e) {}
    rec("mega.profit-both-ways", asc, "", view);
    let pr = []; try { await clickHead("Price"); pr = await order(); if (JSON.stringify(pr) !== JSON.stringify(byPrice) && JSON.stringify(pr) !== JSON.stringify(byPrice.slice().reverse())) { await clickHead("Price"); pr = await order(); } } catch (e) {}
    rec("mega.price-sorts-by-number", JSON.stringify(pr) === JSON.stringify(byPrice) || JSON.stringify(pr) === JSON.stringify(byPrice.slice().reverse()), "got " + pr.join(", "), view);
    // the sort holds across a refresh of the feed and a trip to another tab
    let held = false; try { await clickHead("Profit"); if (!(await isDesc())) await clickHead("Profit"); const sorted = await isDesc(); let o3 = await order();
      await p.click("#tab-prices").catch(() => p.click(".nb [data-nb=prices]")); await p.waitForTimeout(400); await openMega(p); await p.waitForTimeout(800); const o4 = await order(); held = sorted && o3.length >= 6 && JSON.stringify(o4) === JSON.stringify(o3); } catch (e) {}
    rec("mega.sort-survives-tab-switch", held, "", view);
    // a sort that is NOT the default (lowest price) must come back after a reload
    let kept = false; try { await clickHead("Price"); let o5 = await order(); if (JSON.stringify(o5) !== JSON.stringify(byPrice)) { await clickHead("Price"); o5 = await order(); } await p.reload({ waitUntil: "load" }); await p.waitForFunction(() => !document.getElementById("tab-mega").hidden, null, { timeout: 30000 }); await openMega(p);
      await p.waitForFunction(() => document.querySelectorAll("#mega-rows tr").length >= 6, null, { timeout: 30000 }); const o6 = await order(); kept = JSON.stringify(o5) === JSON.stringify(byPrice) && JSON.stringify(o6) === JSON.stringify(o5); } catch (e) {}
    rec("mega.sort-remembered-after-reload", kept, "", view);
    // the owner's sort list (Dec 22): net profit, % return, discount, lowest price, newest
    const words = await p.evaluate(() => { const v = document.getElementById("mega-view"), root = (v && v.closest("section, .tabpane, main")) || document.body; return [...root.querySelectorAll("th, option, button, [role=option], [role=menuitemradio], label")].map((e) => (e.innerText || e.textContent || "").trim().toLowerCase()).join(" | "); });
    const need = { "net profit": /net profit|profit/, "% return": /return|roi/, discount: /under typical|discount|below/, "lowest price": /price/, newest: /newest|posted|seen/ };
    const lack = Object.keys(need).filter((k) => !need[k].test(words));
    rec("mega.owner-sort-options", lack.length === 0, "missing: " + lack.join(", "), view);
    // a purchase budget typed as 500K / 15M / 1.5B keeps exactly the deals at or under it
    let budget = p.locator("#mega-view [data-f=budget], input[name*=budget i], input[aria-label*=budget i], input[placeholder*=budget i], input[id*=budget i]").first();
    if ((await budget.count()) && !(await budget.isVisible())) { await p.locator("#mega-view .dl-fb, #mega-view button", { hasText: /filter/i }).first().click({ timeout: 3000 }).catch(() => {}); await p.waitForTimeout(400); }
    if (!(await budget.count())) rec("mega.budget-accepts-500k-15m-1.5b", false, "no budget box on Mega Deals", view);
    else { const res = []; for (const [txt, lim] of [["500K", 5e5], ["15M", 15e6], ["1.5B", 1.5e9]]) { await budget.fill(""); await budget.type(txt); await budget.press("Enter").catch(() => {}); await p.waitForTimeout(500);
        const got = (await order()).filter(Boolean).sort(), want = MEGA.filter((d) => d.p <= lim).map((d) => d.item).sort(); res.push(txt + (JSON.stringify(got) === JSON.stringify(want) ? " ok" : " shows " + got.join("/"))); }
      rec("mega.budget-accepts-500k-15m-1.5b", res.every((r) => / ok$/.test(r)), res.join(" | "), view); }
    await p.context().close();
  });
  // the owner's other Mega Deals asks (Dec 22): min and max filters, Clear all, filters remembered, older and sold deals
  // never read as buyable, and gross margin, net profit and % return told apart
  await guard("mega.more", view, async () => {
    const OLD = Object.assign({}, MEGA[0], { item: "Brown Work Gloves", s: "SynMegaG", t: T - 3 * 3600, p: 3000000, typ: 6000000, flip: 1500000, off: 0.5 });
    const p = await S.open("/", view, { member: true, mega: MEGA.concat([OLD]), live: E.bundle(steely()) }, ready(N));
    await p.waitForFunction(() => !document.getElementById("tab-mega").hidden, null, { timeout: 30000 }); await openMega(p);
    await p.waitForFunction(() => document.querySelectorAll("#mega-rows tr[data-item]").length >= 6, null, { timeout: 30000 }); await p.waitForTimeout(500);
    const rows = () => p.evaluate(() => [...document.querySelectorAll("#mega-rows tr[data-item]")].filter((tr) => tr.offsetParent).map((tr) => ({ item: tr.dataset.item, t: tr.innerText.replace(/\s+/g, " "), cls: tr.className, aria: tr.getAttribute("aria-label") || "" })));
    // an old deal (3 h unseen) is either kept out of the default list or plainly marked as maybe gone
    let r0 = await rows(); const oldRow = r0.find((r) => r.item === OLD.item), fresh = (r) => /\b(seen|posted)\s+\d+\s*(s|m|min)\b/i.test(r.t) && !/may be gone|last seen|gone|sold/i.test(r.t + r.aria);
    rec("mega.old-deal-not-shown-as-available", !oldRow || /may be gone|last seen|no longer|gone|sold/i.test(oldRow.t + " " + oldRow.aria), oldRow ? oldRow.t.slice(0, 120) : "kept out of the default list", view);
    if (!oldRow) { const sh = p.locator("#mega-view .dl-all").first(); let shown = false, labelled = false;
      if (await sh.count()) { await sh.click(); await p.waitForTimeout(500); const r1 = await rows(), o = r1.find((r) => r.item === OLD.item); shown = !!o; labelled = !!o && !fresh(o) && /may be gone|last seen|gone|sold/i.test(o.t + " " + o.aria); await sh.click().catch(() => {}); await p.waitForTimeout(300); }
      rec("mega.history-can-be-shown", shown, "", view); rec("mega.history-rows-labelled-not-buyable", labelled, "", view); }
    // gross margin, estimated net profit and % return are three different, named numbers
    const words = await p.evaluate(() => { const v = document.getElementById("mega-view"); return v ? v.innerText : ""; });
    let detail = "";   // open the first deal's details
    const row1 = p.locator("#mega-rows tr[data-item]").filter({ visible: true }).first(), xb = row1.locator(".dl-x").first();   // the details button (not the shop pin, which also has aria-expanded)
    const opened = (await row1.count()) > 0 && (await xb.count()) > 0;
    if (opened) { await row1.hover().catch(() => {}); await xb.click({ force: true, timeout: 4000 }).catch(() => {}); await p.waitForTimeout(800);
      detail = await p.evaluate(() => [...document.querySelectorAll(".dl-xr")].filter((e) => e.offsetParent).map((e) => e.innerText).join(" ")); }
    const all = (words + " " + detail).toLowerCase();
    rec("mega.gross-net-return-told-apart", /gross/.test(all) && /(net|est\.?|estimated) profit/.test(all) && /return/.test(all), ["gross", "profit", "return"].filter((w) => !all.includes(w)).map((w) => "no '" + w + "'").join(", ") + (opened ? (detail ? "" : " (details button pressed, nothing opened)") : " (no details button)"), view);
    rec("mega.profit-not-promised", !/guaranteed|sure profit|risk.free/i.test(all) && /before fees|after your|estimate|not a promise/i.test(all), "", view);
    // min and max price filters, then Clear all, then a filter kept across a reload
    const f = (k) => p.locator("#mega-view [data-f=" + k + "]").first();
    const openF = async () => { if ((await f("p0").count()) && !(await f("p0").isVisible())) { await p.locator("#mega-view .dl-fb").first().click({ timeout: 3000 }).catch(() => {}); await p.waitForTimeout(300); } };
    await openF();
    if (!(await f("p0").count()) || !(await f("p1").count())) { rec("mega.min-max-filters", false, "no minimum and maximum price boxes", view); }
    else {
      await f("p0").fill("1M"); await f("p0").press("Tab"); await f("p1").fill("100M"); await f("p1").press("Tab"); await p.waitForTimeout(500);
      const got = (await rows()).map((r) => r.item).filter((i) => i !== OLD.item).sort(), want = MEGA.filter((d) => d.p >= 1e6 && d.p <= 1e8).map((d) => d.item).sort();
      rec("mega.min-max-filters", JSON.stringify(got) === JSON.stringify(want), "1M to 100M shows " + got.join("/"), view);
      await p.reload({ waitUntil: "load" }); await p.waitForFunction(() => !document.getElementById("tab-mega").hidden, null, { timeout: 30000 }); await openMega(p); await p.waitForTimeout(1200);
      const kept = (await rows()).map((r) => r.item).filter((i) => i !== OLD.item).sort();
      rec("mega.filters-remembered-after-reload", JSON.stringify(kept) === JSON.stringify(want), "after reload " + kept.join("/"), view);
      const clr = p.locator("#mega-view .dl-clr, #mega-view button", { hasText: /clear all/i }).first();
      if (await clr.count()) { await clr.click(); await p.waitForTimeout(500); }
      const back = (await rows()).map((r) => r.item).filter((i) => i !== OLD.item).length;
      rec("mega.clear-all-brings-everything-back", back === MEGA.length, back + " of " + MEGA.length + " after Clear all", view);
    }
    await p.context().close();
  });
}
// Layout: the screens a player uses most, at every size
const SCREENS = [
  ["board", "/", null], ["card", "/", N], ["deals", "/#deals", null], ["mega", "/", "@mega"], ["sell", "/#sell", null], ["positions", "/#positions", null],
  ["item-page", "/item/steely-throwing-knives/", null], ["equip-page", "/item/work-gloves/", null], ["market", "/market.html", null],
];
const LAYOUT_PROBE = async (touchView) => {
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
    if (hit) { const hr = hit.getBoundingClientRect(), hs = getComputedStyle(hit); covered.push(name(c) + " under " + name(hit) + " [" + Math.round(hr.left) + "," + Math.round(hr.top) + " " + Math.round(hr.width) + "x" + Math.round(hr.height) + " " + hs.position + " " + hs.display + (hit.parentElement ? " in " + name(hit.parentElement).slice(0, 40) : "") + "]"); }
  }
  // judged on every phone or tablet size, also where the engine cannot emulate touch (Firefox)
  const touch = touchView || matchMedia("(pointer: coarse)").matches;
  // WCAG 2.2 target size (minimum) is 24 x 24 CSS px; a checkbox inside a bigger label counts as the label, a link in a
  // line of text is exempt (the standard's inline exception)
  const small = touch ? [...document.querySelectorAll("button, a[href], input:not([type=hidden]), select, [role=tab]")].filter((c) => { if (!vis(c)) return false; const t = c.closest("label") || c, r = t.getBoundingClientRect(); return r.top >= 0 && r.bottom <= H && (r.width < 24 || r.height < 24) && !(c.tagName === "A" && getComputedStyle(c).display === "inline"); }).slice(0, 8).map((c) => name(c) + (c.tagName === "INPUT" ? "[" + (c.type || "text") + (c.id ? " #" + c.id : "") + "]" : "") + " " + Math.round(c.getBoundingClientRect().width) + "x" + Math.round(c.getBoundingClientRect().height)) : [];
  // Floating things (feedback bubble, back-to-top, legend, sales ticker, sell button) drawn over list rows, judged at the
  // top, middle and bottom of the page. A header pinned to the top (the content scrolls under it, normal) and a bottom
  // navigation bar (full width, three or more links) are not floating; a full-width ticker at the bottom is.
  const rowSel = "tbody tr, .li, li.row, .lrow";
  const fx = [...document.querySelectorAll("body *")].filter((e) => { const st = getComputedStyle(e); return (st.position === "fixed" || st.position === "sticky") && !(top && top.contains(e)) && !e.closest("[aria-modal=true], dialog[open]"); });
  const isBar = (e) => { const r = e.getBoundingClientRect(); if (r.width < W * 0.9) return false; if (r.top <= H * 0.25 && r.height < H * 0.4) return true;
    return r.bottom >= H - 1 && e.querySelectorAll("a[href], button").length >= 3; };
  const over = new Set(), wait = () => new Promise((ok) => setTimeout(ok, 450));
  const lay = () => { const v = fx.filter(vis), bars = v.filter(isBar); return { bars, floats: v.filter((e) => !bars.includes(e) && !bars.some((b) => b.contains(e)) && !v.some((o) => o !== e && o.contains(e)) && e.getBoundingClientRect().width * e.getBoundingClientRect().height < W * H * 0.5) }; };
  for (const frac of [0, 0.5, 1]) {
    if (top) break; window.scrollTo(sx, Math.max(0, (document.documentElement.scrollHeight - H) * frac)); await wait();   // buttons that fade in on scroll (back to top)
    for (const f of lay().floats) { const fr = f.getBoundingClientRect(); if (fr.bottom <= 0 || fr.top >= H) continue;
      const rw = [...document.querySelectorAll(rowSel)].find((rw) => { if (!vis(rw) || f.contains(rw) || rw.contains(f)) return false; const r = rw.getBoundingClientRect(); const ix = Math.min(r.right, fr.right) - Math.max(r.left, fr.left), iy = Math.min(r.bottom, fr.bottom) - Math.max(r.top, fr.top); if (ix <= 4 || iy <= 4) return false;
        const hit = document.elementFromPoint((Math.max(r.left, fr.left) + Math.min(r.right, fr.right)) / 2, (Math.max(r.top, fr.top) + Math.min(r.bottom, fr.bottom)) / 2); return hit && f.contains(hit); });
      if (rw) over.add(name(f) + " over " + name(rw)); }
  }
  // the last row of the page ends above anything fixed to the bottom of the screen (a list that loads more as you
  // scroll is followed to its end, up to 6 times)
  let lastHidden = "";
  if (!top) { let last = null;
    for (let k = 0; k < 6; k++) { window.scrollTo(sx, document.documentElement.scrollHeight); await wait(); const rows = [...document.querySelectorAll(rowSel)].filter(vis); last = rows[rows.length - 1]; if (!last || last.getBoundingClientRect().bottom <= H + 1) break; }
    const bot = fx.filter((e) => vis(e) && e.getBoundingClientRect().bottom >= H - 1 && e.getBoundingClientRect().top > H / 2);
    if (last && last.getBoundingClientRect().bottom <= H + 1 && bot.length) { const lb = last.getBoundingClientRect().bottom, bt = Math.min(...bot.map((b) => b.getBoundingClientRect().top)); if (lb > bt + 1) lastHidden = name(last) + " ends " + Math.round(lb - bt) + " px under " + name(bot.find((b) => b.getBoundingClientRect().top === bt)); } }
  window.scrollTo(sx, sy);
  // the site's primary navigation: every destination fully on screen without a sideways scroll
  const navs = [...document.querySelectorAll("nav a, nav button, .tabs button, .tabs a, [role=tablist] [role=tab]")].filter((c) => vis(c) && !c.closest("#ip, footer, .ptabs"));
  const navOff = navs.filter((c) => { const r = c.getBoundingClientRect(); return r.right > W + 1 || r.left < -1; }).map(name);
  return { pageOver, hidden, cut, covered: covered.slice(0, 8), small, over: [...over].slice(0, 6), lastHidden, navOff: navOff.slice(0, 6) };
};
async function openScreen(S, view, sc) {
  // Item cards use the synthetic shops (made-up sellers, known prices). Every other screen uses the recorded market as
  // a member sees it (about 1,900 items), so tables, rows and pictures are judged at real length.
  const [id, url, extra] = sc, member = ["card", "deals", "mega", "sell", "positions"].includes(id) || id === "board", synth = /^card/.test(id);
  const p = await S.open(url, view, synth ? { member, mega: MEGA, live: E.bundle(steely()) } : { member, mega: MEGA }, url === "/" || url.startsWith("/#") ? (synth ? ready(N) : BOARD_READY) : null);
  if (extra === "@mega") { await p.waitForFunction(() => !document.getElementById("tab-mega").hidden, null, { timeout: 30000 }).catch(() => {}); await openMega(p).catch(() => {}); await p.waitForTimeout(1200); }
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
    rec("layout." + sc[0] + ".no-floating-button-over-rows", m.over.length === 0, m.over.join(" || "), view);
    rec("layout." + sc[0] + ".last-row-above-bottom-bar", !m.lastHidden, m.lastHidden, view);
    rec("layout." + sc[0] + ".primary-nav-all-on-screen", m.navOff.length === 0, m.navOff.join(" || "), view);
    if (m.small.length || /phone|tablet|narrow|zoom/.test(view)) rec("layout." + sc[0] + ".touch-targets-24px", m.small.length === 0, m.small.join(" || "), view);
    if (sc[0] === "card" || sc[0] === "board" || sc[0] === "mega") rec("text." + sc[0] + ".no-script-errors", p.errs.length === 0, p.errs.join(" | "), view);
    await p.context().close();
  });
}
// Coming back from an item keeps the player's place in the list (owner, Dec 22): open the 15th board row, close the
// card with the phone's Back, and the list is where it was
// Phone navigation (owner's pick, Dec 22): a bar at the bottom with the main places, and every other page one tap away
// under More. Judged on phones only; each place must be reachable without a sideways swipe.
async function groupPhoneNav(S, view) {
  await guard("nav.phone", view, async () => {
    const p = await S.open("/", view, { member: true, mega: MEGA }, BOARD_READY); await p.waitForTimeout(800);
    const W = await p.evaluate(() => innerWidth), H = await p.evaluate(() => innerHeight);
    const bar = await p.evaluate(([W, H]) => { const cands = [...document.querySelectorAll("nav, .nb, [role=navigation], [role=tablist]")].filter((e) => { const r = e.getBoundingClientRect(), cs = getComputedStyle(e); const fixed = cs.position === "fixed" || cs.position === "sticky", bottom = r.height > 0 && r.bottom >= H - 4 && r.top > H * 0.6, rail = r.height >= H * 0.8 && r.width < W * 0.2 && (r.left <= 1 || r.right >= W - 1);   // landscape: a rail down one side
        return fixed && (bottom || rail); });
      const b = cands[0]; if (!b) return null; return [...b.querySelectorAll("a, button")].filter((x) => { const r = x.getBoundingClientRect(); return r.width > 0 && r.right <= W + 1 && r.left >= -1; }).map((x) => x.innerText.trim().replace(/\s+/g, " ")); }, [W, H]);
    rec("nav.phone.bottom-bar", !!bar && bar.length >= 4, bar ? bar.join(" | ") : "no bar along the bottom (or, in landscape, down the side)", view);
    const main = ["Deals", "My Items", "More"], lack = bar ? main.filter((w) => !bar.some((b) => b.toLowerCase().includes(w.toLowerCase()))) : main;
    rec("nav.phone.bar-has-deals-my-items-more", !lack.length, lack.length ? "missing: " + lack.join(", ") : "", view);
    // under More: Training, Quests, Earn, Recent sales, Feedback, each a visible link or button
    let under = [];
    const more = p.locator(".nb [data-nb=more], nav button, nav a", { hasText: /^\s*More\s*$/ }).filter({ visible: true }).first();
    if (await more.count()) { await more.click().catch(() => {}); await p.waitForTimeout(500);
      under = await p.evaluate(() => [...document.querySelectorAll("a, button")].filter((x) => { const r = x.getBoundingClientRect(); return r.width > 0 && r.height > 0 && r.top >= 0 && r.bottom <= innerHeight && r.left >= 0 && r.right <= innerWidth; }).map((x) => x.innerText.trim().toLowerCase())); }
    const want = { training: /train/, quests: /quest/, earn: /earn/, "recent sales": /recent sales|sales/, feedback: /feedback/ };
    const miss = Object.keys(want).filter((k) => !under.some((u) => want[k].test(u)));
    rec("nav.phone.more-reaches-every-page", (await more.count()) > 0 && !miss.length, (await more.count()) ? (miss.length ? "not under More: " + miss.join(", ") : "") : "no More button", view);
    await p.context().close();
  });
}
async function groupReturn(S, view) {
  await guard("nav.return", view, async () => {
    const p = await S.open("/", view, { member: true }, BOARD_READY);
    await p.waitForFunction(() => document.querySelectorAll("#rows tr").length >= 20, null, { timeout: 30000 });
    const row = p.locator("#rows tr").nth(14); await row.evaluate((e) => e.scrollIntoView({ block: "center" })); await p.waitForTimeout(400);
    const y0 = await p.evaluate(() => scrollY), item = await row.evaluate((e) => e.dataset.item || e.innerText.split("\n")[0]);
    await row.click(); await p.waitForFunction(() => { const ip = document.querySelector("#ip"); return ip && ip.querySelector(".ih, .eqb1 .b2"); }, null, { timeout: 20000 });
    await p.goBack(); await p.waitForTimeout(900);
    const st = await p.evaluate(() => ({ y: scrollY, open: (() => { const ip = document.querySelector("#ip"); if (!ip || !ip.querySelector(".ih, .eqb1 .b2")) return false; const r = ip.getBoundingClientRect(); if (r.width < 2 || r.height < 2 || r.right <= 0 || r.left >= innerWidth || r.bottom <= 0 || r.top >= innerHeight) return false;
      const x = Math.min(Math.max(r.left + r.width / 2, 1), innerWidth - 1), y = Math.min(Math.max(r.top + 40, 1), innerHeight - 1), hit = document.elementFromPoint(x, y); return !!hit && ip.contains(hit); })(), url: location.href }));
    rec("nav.board.back-closes-item", !st.open && /maplefm\.gg/.test(st.url), st.open ? "the card is still open after Back" : st.url, view);
    rec("nav.board.return-keeps-place", Math.abs(st.y - y0) <= 40, "scroll " + y0 + " -> " + st.y + " (row " + String(item).slice(0, 30) + ")", view);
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
    if (ONLY.includes("nav") && ["desktop", "phone", "phone-land"].includes(view)) await groupReturn(S, view);
    if (ONLY.includes("nav") && ["phone", "phone-land", "narrow"].includes(view)) await groupPhoneNav(S, view);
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

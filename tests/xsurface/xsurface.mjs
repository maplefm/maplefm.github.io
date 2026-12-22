// Cross-surface consistency (Cycle 6, section 9). The same synthetic market goes through the real stack: the real
// Worker (tests/signedin/rig.mjs, made-up accounts) serves it, the real board (index.html + assets/board.js) prices and
// draws it in Chromium, and every surface a player can read is compared with (a) the board's own numbers and (b) values
// worked out here, independently, from the synthetic rows. Run as a visitor and as a Club member, in Windia and Zenith.
//   FIXTURE=market-a NODE_PATH=$(npm root -g) node --experimental-sqlite tests/xsurface/xsurface.mjs [out.json]
//   ASSETS=<dir> checks another build of the site (a release candidate) with the same expectations.
// Surfaces: engine (fmD), board row (search results), item card headline (Cheapest now, Typical, Last sold), listing
// details (price, seller, exact stats), Price by stat, the card's price chart, the member/visitor split, world switching.
// Static data (item names, icons) is replayed from the recorded pack; every market answer comes from the rig.
// Each check has a fixed name; tests/xsurface/xsurface-faults.py plants a defect per check and demands that check fail.
import { createRequire } from "module"; import fs from "fs"; import path from "path"; import { fileURLToPath } from "url";
const require = createRequire(import.meta.url), HERE = path.dirname(fileURLToPath(import.meta.url));
const pw = require("playwright"), fx = require(path.join(HERE, "..", "fixture.cjs"));
const R = path.join(HERE, "..", "..") + "/", A = (process.env.ASSETS || R).replace(/\/?$/, "/");
const res = []; const ok = (name, c, note) => { res.push({ name, ok: !!c, note: c ? "" : note }); console.log((c ? "ok   " : "FAIL ") + name + (c ? "" : " | " + String(typeof note === "string" ? note : JSON.stringify(note)).slice(0, 500))); };
if (fx.mode !== "replay") { console.log("FAIL xsurface needs FIXTURE=<pack>"); process.exit(1); }
const ix = fx.load(fx.pack), NOW = ix.at, T = Math.floor(NOW / 1000);

// ---------------------------------------------------------------- the synthetic market (real item names, made-up sellers)
const row = (i, s, p, ago, o) => Object.assign({ s, i, p, q: 1, t: T - ago, r: "FM 1", c: 1 }, o || {});
const MAG = [["Snail Shell", 12], ["Blue Snail Shell", 99], ["Mushroom Spore", 999], ["Red Snail Shell", 9999], ["Tree Branch", 10000], ["Squishy Liquid", 99949],
  ["Slime Bubble", 99950], ["Pig's Head", 999499], ["Orange Mushroom Cap", 999500], ["Pig's Ribbon", 1000000], ["Leaf", 9949999], ["Octopus Leg", 9950000],
  ["Green Mushroom Cap", 10000000], ["Bubbling's Huge Bubble", 100000000], ["Blue Mushroom Cap", 110000000], ["Stirge Wing", 120000000], ["Jr. Necki Skin", 150000000],
  ["Horny Mushroom Cap", 200000000], ["Charm of the Undead", 500000000], ["Wild Boar Tooth", 999499999], ["Evil Eye Tail", 999900000], ["Iron Hog's Metal Hoof", 1000000000],
  ["Fairy's Tentacle", 2500000000]];
const rowsW = [], rowsZ = [];
MAG.forEach(([n, P], k) => {
  // even items sell at their ask (boundary values on every figure); odd items sell 12% above it, so Cheapest now and
  // Typical differ and a card that shows one in place of the other is caught
  const S = k % 2 ? Math.round(P * 1.12) : P;
  for (let j = 0; j < 3; j++) rowsW.push(row(n, "SynSold" + k + "x" + j, S, 3 * 3600 + j * 5400, { so: true }));
  rowsW.push(row(n, "SynAsk" + k + "a", P, 1800), row(n, "SynAsk" + k + "b", Math.round(P * 1.3), 1500));
});
// equipment: Work Gloves at exact attack values, each sold twice and listed once, plus a copy whose attack was not read
// Work Gloves shaped like the real market (Dec 2026): most sales clean; 2 to 8 ATT sold several times each; 9 to 12 and
// 15 ATT only listed, far above the rest. 15 ATT is the most 5 slots can give, so a 16 ATT read can only be a misread.
const WG = [[0, 2000, 12], [2, 500000, 4], [3, 900000, 4], [4, 1500000, 4], [5, 3000000, 4], [6, 6000000, 4], [7, 10000000, 4], [8, 15000000, 4],
  [9, 22000000, 0], [10, 47000000, 0], [11, 75000000, 0], [12, 98000000, 0], [15, 150000000, 0]];
WG.forEach(([a, P, nSold]) => {
  const x = a ? { ATT: a, WDEF: 6, CRIT: 1, SLOTS: 0, UP: 5 } : { WDEF: 6, CRIT: 1, SLOTS: 5, UP: 0 };
  for (let j = 0; j < nSold; j++) rowsW.push(row("Work Gloves", "SynWG" + a + "s" + j, P + j * 100, 5 * 3600 + j * 1800, { so: true, x }));
  rowsW.push(row("Work Gloves", "SynWG" + a + "up", P + 500, 1200, { x }));
});
rowsW.push(row("Work Gloves", "SynWGunread", 2100, 900, { x: { WDEF: 6 } }));
// 5 slots on gloves add at most 20 attack (Chaos scroll +4 each, verified scroll table, thread 04): 30 ATT is a misread;
// 17 ATT is a real, rare Chaos-scrolled glove and must keep its stats
rowsW.push(row("Work Gloves", "SynWGimpossible", 16000000, 900, { x: { ATT: 30, WDEF: 6, CRIT: 1, SLOTS: 0, UP: 5 } }));
rowsW.push(row("Work Gloves", "SynWGchaos", 120000000, 900, { x: { ATT: 17, WDEF: 6, CRIT: 1, SLOTS: 0, UP: 5 } }));
// the B1 card (Dec 22 2026): 13 ATT has sales but nothing listed now (its row must show no Lowest ask, never 0); a
// fresh 7 ATT copy far under the typical price is a members' head-start deal (held from visitors for 10 minutes)
for (let j = 0; j < 2; j++) rowsW.push(row("Work Gloves", "SynWG13s" + j, 110000000 + j * 100, 6 * 3600 + j * 1800, { so: true, x: { ATT: 13, WDEF: 6, CRIT: 1, SLOTS: 0, UP: 5 } }));
rowsW.push(row("Work Gloves", "SynWGheld", 1000000, 90, { x: { ATT: 7, WDEF: 6, CRIT: 1, SLOTS: 0, UP: 5 } }));
// the members' head start: Tablecloth sells for 100,000; a fresh ask at 40,000 is held from visitors for 10 minutes
for (let j = 0; j < 4; j++) rowsW.push(row("Tablecloth", "SynTcSold" + j, 100000, 3 * 3600 + j * 3600, { so: true }));
rowsW.push(row("Tablecloth", "SynTcFair", 98000, 1200), row("Tablecloth", "SynTcHeldDeal", 40000, 90));
// an item whose only listing is old (8 days): nothing current to show
rowsW.push(row("Lupin Doll", "SynOld", 55000, 8 * 86400, { so: true }));
// worlds: the same item in both, priced apart
// Zenith's own Work Gloves, priced apart from Windia's (3, 5 and 8 ATT are cheaper in Windia): the B1 card must never
// show one world's price in the other
[[3, 1234567], [5, 4444444], [8, 16666666]].forEach(([a, P]) => { const x = { ATT: a, WDEF: 6, CRIT: 1, SLOTS: 0, UP: 5 };
  rowsZ.push(row("Work Gloves", "SynZWG" + a + "s", P, 4 * 3600, { so: true, x, w: "Zenith" }), row("Work Gloves", "SynZWG" + a + "up", P, 1200, { x, w: "Zenith" })); });
for (let j = 0; j < 3; j++) { rowsW.push(row("Firewood", "SynFwW" + j, 3100, 3600 * (j + 2), { so: j > 0 })); rowsZ.push(row("Firewood", "SynFwZ" + j, 7300, 3600 * (j + 2), { so: j > 0, w: "Zenith" })); }
const doc = (rows, w) => Object.assign({ at: new Date(NOW - 60e3).toISOString(), src: "watcher-shop", who: "Synthetic Watcher", inbox: "syn1", day: new Date(NOW).toISOString().slice(0, 10), rows }, w ? { world: w } : {});
const sumW = { at: NOW - 120e3, world: "Windia", rows: [{ item: "Tablecloth", typ: 100000, kind: "sale", salesN: 4, basis: "all" }, { item: "Work Gloves", typ: 1500000, kind: "sale", salesN: 40, basis: "all" }, { item: "Firewood", typ: 3100, kind: "sale", salesN: 2 }] };
const sumZ = { at: NOW - 120e3, world: "Zenith", rows: [{ item: "Firewood", typ: 7300, kind: "sale", salesN: 2 }] };

// ---------------------------------------------------------------- independent expectations
function readBack(s) {
  const m = /(-?[\d,]*\.?\d+)\s*([KMB]?)\b/.exec(String(s || "")); if (!m) return null;
  const v = Number(m[1].replace(/,/g, "")), u = { "": 1, K: 1e3, M: 1e6, B: 1e9 }[m[2]], dec = (m[1].split(".")[1] || "").length;
  return { v: v * u, half: 0.5 * Math.pow(10, -dec) * u };
}
const near = (s, exact) => { const r = readBack(s); return !!r && exact > 0 && Math.abs(r.v - exact) <= r.half + 1e-6 && r.v / exact < 1.0051 && r.v / exact > 0.9949; };
const expect = (rows, item) => { const live = rows.filter((r) => r.i === item && !r.so && T - r.t < 7 * 86400), sold = rows.filter((r) => r.i === item && r.so).sort((a, b) => b.t - a.t);
  const ch = live.length ? live.reduce((a, b) => (b.p / b.q < a.p / a.q ? b : a)) : null; return { cheapest: ch ? ch.p / ch.q : null, cheapestS: ch ? ch.s : null, last: sold.length ? sold[0].p : null }; };

// B1: per exact attack value, the cheapest ask a visitor (or a member) may see. Gloves here differ only in attack; the
// unread copy has no value and the impossible 30 ATT read is kept back by the shared model, so neither has a row
const HOLD = { s: 600, cut: 0.75 }, typOf = (sum, n) => ((sum.rows.find((r) => r.item === n) || {}).typ || 0);
const b1Expect = (rows, sum, member) => { const e = {};
  rows.filter((r) => r.i === "Work Gloves" && !r.so && T - r.t < 7 * 86400 && r.x && r.x.ATT != null && r.x.ATT !== 30).forEach((r) => {
    const ty = typOf(sum, "Work Gloves"); if (!member && ty && r.p < ty * HOLD.cut && T - r.t < HOLD.s) return;
    if (e[r.x.ATT] == null || r.p < e[r.x.ATT]) e[r.x.ATT] = r.p; });
  rows.filter((r) => r.i === "Work Gloves" && r.so && r.x && r.x.ATT != null && r.x.ATT !== 30).forEach((r) => { if (!(r.x.ATT in e)) e[r.x.ATT] = null; });
  return e; };

// ---------------------------------------------------------------- the browser side
// the page and every script, stylesheet and registry file the build asks for come from the checkout under test (ASSETS);
// anything it doesn't have falls through to the recorded pack
const local = (ctx) => ctx.route(/^https:\/\/maplefm\.gg\/((\?[^#]*)?$|assets\/[^?#]+\.(js|css)(\?.*)?$|data\/equip-(registry|rolls\.public)\.json)/, (r) => {
  const u = new URL(r.request().url()); let f = u.pathname === "/" ? "index.html" : u.pathname.slice(1);
  if (f === "assets/board.min.js" && process.env.FULLJS !== "0") f = "assets/board.js";
  if (!fs.existsSync(A + f)) return r.fallback();
  r.fulfill({ status: 200, contentType: f.endsWith(".html") ? "text/html" : f.endsWith(".css") ? "text/css" : f.endsWith(".json") ? "application/json" : "application/javascript", body: fs.readFileSync(A + f) });
});
async function open(ctx, world, b1) {
  const p = await ctx.newPage(); const errs = []; p.on("pageerror", (e) => errs.push(e.message));
  // equipment opens the B1 card by default since PR 1037 (Dec 22 2026); these surfaces are read from the card before it
  // (?equip=cur), and B1's own prices are checked by tests/equip-b1.cjs
  // (b1: the B1 card itself, read by b1Rows below)
  await p.goto("https://maplefm.gg/" + (world === "Zenith" ? "?w=zenith" + (b1 ? "" : "&equip=cur") : b1 ? "" : "?equip=cur"), { waitUntil: "load" });
  const need = world === "Zenith" ? "Firewood" : "Work Gloves";
  await p.waitForFunction((n) => window.fmD && window.fmD() && window.fmD().byName && window.fmD().byName[n] && !window.fmD().preview, need, { timeout: 90000 });
  return { p, errs };
}
async function card(p, n) {
  await p.evaluate(() => { location.hash = ""; }); await p.waitForTimeout(150);
  await p.evaluate((n) => { location.hash = "#item=" + encodeURIComponent(n); }, n);
  await p.waitForFunction((n) => { const ip = document.querySelector("#ip"); return ip && ip.dataset.item === n && ip.querySelector(".ih h3"); }, n, { timeout: 20000 });
  // then wait until the card stops changing (an equipment view or a late price can still be drawing): the same text on
  // three looks 250 ms apart, and for equipment, listing rows or the value table present
  await p.waitForFunction((n) => { const ip = document.querySelector("#ip"), t = ip ? ip.innerText : "", it = window.fmD().byName[n] || {};
    const eqReady = !it.equip || ip.querySelector(".lbuy .li, #ip .eqv .eq-vt tbody tr") || /none up|no copies/i.test(t);
    const w = window.__xs || (window.__xs = { t: "", k: 0 }); if (t === w.t && eqReady) w.k++; else { w.t = t; w.k = 0; } return w.k >= 2; }, n, { timeout: 30000, polling: 250 });
  await p.evaluate(() => { window.__xs = null; });
  return p.evaluate((n) => {
    // every piece of text with a space between, so "ATT 0" next to "5/5 used" never reads as "ATT 05/5"
    const words = (e) => { const w = document.createTreeWalker(e, NodeFilter.SHOW_TEXT), out = []; let t; while ((t = w.nextNode())) { const v = t.textContent.trim(); if (v) out.push(v); } return out.join(" "); };
    const ip = document.querySelector("#ip"), it = window.fmD().byName[n] || {};
    const hs = {}; ip.querySelectorAll(".hsv").forEach((d) => { const k = ((d.querySelector("dt") || {}).textContent || "").split("·")[0].trim(); const v = d.querySelector("dd .num"); if (k) hs[k] = v ? v.textContent.trim() : (d.querySelector("dd") || {}).textContent || ""; });
    const lis = [...ip.querySelectorAll(".lbuy .li")].filter((e) => !e.classList.contains("ncnote") && !e.classList.contains("lmore")).map((e) => ({ p: ((e.querySelector(".p") || {}).textContent || "").trim(), shop: ((e.querySelector(".lshop") || {}).textContent || "").trim(), tag: ((e.querySelector(".pbtag") || {}).textContent || "").trim(), xs: ((e.querySelector(".xs") || {}).textContent || "").trim(), all: words(e) }));
    const poly = ip.querySelector("svg polyline");
    return { hs, lis, typ: it.typ || null, bestU: it.bestL ? it.bestL.u : null, bestS: it.bestL ? it.bestL.s : null, last: it.lastSale ? it.lastSale.u || it.lastSale.p : null,
      daily: (it.daily || []).length, chartPts: poly ? poly.getAttribute("points").trim().split(/\s+/).length : 0, body: document.body.innerText };
  }, n);
}
// the B1 card's value table, every row: its exact value (the first stat cell), Lowest ask, listed count and spoken label.
// All conditions (the "All" switch) and every value ("Show all N values") so no row is hidden from the comparison.
async function b1Rows(p, n) {
  await p.evaluate(() => { location.hash = ""; }); await p.waitForTimeout(150);
  await p.evaluate((n) => { location.hash = "#item=" + encodeURIComponent(n); }, n);
  await p.waitForFunction(() => document.querySelector("#ip > .eqb1 .b2 [data-row], #ip > .eqb1 .b2-empty"), null, { timeout: 20000 });
  for (const sel of ['#ip .eqb1 [data-cond="any"]:not(.on)', '#ip .eqb1 .b2-more']) { const h = await p.$(sel); if (h) { await h.click(); await p.waitForTimeout(300); } }
  await p.waitForFunction(() => { const t = (document.querySelector("#ip > .eqb1") || {}).innerText || "", w = window.__xb || (window.__xb = { t: "", k: 0 }); if (t === w.t) w.k++; else { w.t = t; w.k = 0; } return w.k >= 2; }, null, { timeout: 20000, polling: 250 });
  await p.evaluate(() => { window.__xb = null; });
  return p.evaluate(() => [...document.querySelectorAll("#ip > .eqb1 [data-row]")].map((r) => { const v = r.querySelector(".b2-stat > .b2-v"), m = /^\s*(\d+)/.exec(v ? v.innerText : "");
    return { a: m ? +m[1] : null, stat: v ? v.innerText.replace(/\s+/g, " ").trim() : "", ask: ((r.querySelector(".b2-ask") || {}).innerText || "").trim(), n: ((r.querySelector(".b2-n") || {}).innerText || "").replace(/\D/g, ""), say: r.getAttribute("aria-label") || "" }; }));
}
// each expected value has exactly one row whose Lowest ask is that price at its own size (or a dash when nothing is listed)
function b1Diff(rows, e) {
  const bad = [];
  Object.keys(e).forEach((a) => { const rs = rows.filter((r) => r.a === +a); const want = e[a];
    if (!rs.length) return bad.push([+a, want, "no row"]);
    if (want == null) { if (rs.some((r) => /\d/.test(r.ask))) bad.push([+a, "none", rs.map((r) => r.ask)]); return; }
    if (!rs.some((r) => near(r.ask, want)) || rs.some((r) => { const b = readBack(r.ask); return b && b.v < want * 0.995; })) bad.push([+a, want, rs.map((r) => r.ask)]); });
  rows.filter((r) => r.a != null && !(r.a in e)).forEach((r) => bad.push([r.a, "no such copy", r.ask]));
  return bad;
}
async function pbs(p) {      // Price by stat's box labels, in Sold mode and in Listed now mode
  // the release candidate's value table (one row per exact value): Listed now count > 0 is a listed box; a Sold cell
  // with a price (not "No sales seen") is a sold box
  const eqv = await p.evaluate(() => { const rows = [...document.querySelectorAll("#ip .eqv .eq-vt tbody tr")]; if (!rows.length) return null;
    const k = ((document.querySelector("#ip .eqv .eq-vt thead th") || {}).textContent || "ATT").trim(), sold = [], listed = [];
    rows.forEach((tr) => { const td = [...tr.children].map((x) => x.textContent.trim()); if (!/^\d+$/.test(td[0])) return;
      if (/^[1-9]\d*$/.test(td[1])) listed.push(td[0] + " " + k); if (td[3] && !/^no sales/i.test(td[3]) && /\d/.test(td[3])) sold.push(td[0] + " " + k); });
    return { sold, listed, via: "value table" }; });
  if (eqv) return eqv;
  const has = await p.evaluate(() => { const j = document.querySelector(".pbjump"); if (!j) return false; if (!document.querySelector("#ip .pbstat")) j.click(); return true; });
  if (!has) return null;
  await p.waitForFunction(() => document.querySelector("#ip .pbstat .pbx"), null, { timeout: 8000 }).catch(() => {});
  const tab = async (t) => p.evaluate((t) => { const x = [...document.querySelectorAll("#ip .ltab")].find((e) => e.textContent.includes(t)); if (x) x.click(); }, t);
  const labels = () => p.evaluate(() => [...document.querySelectorAll("#ip .pbx")].map((x) => ((x.querySelector(".pbn") || {}).textContent || "").trim()));
  await tab("Recent sales"); await p.waitForTimeout(300); const sold = await labels();
  await tab("Where to buy"); await p.waitForTimeout(300); const listed = await labels();
  return { sold, listed };
}
async function boardRow(p, n) {
  await p.evaluate(() => { location.hash = ""; }); await p.fill("#q", n); await p.press("#q", "Enter").catch(() => {}); await p.waitForTimeout(600);
  return p.evaluate((n) => { const tr = [...document.querySelectorAll("#rows tr")].find((t) => { const a = t.querySelector(".nm, .name, td"); return (t.innerText || "").split("\n")[0].trim() === n || (t.dataset && t.dataset.item === n); }) || [...document.querySelectorAll("#rows tr")].find((t) => (t.innerText || "").includes(n));
    return tr ? tr.innerText.replace(/\s+/g, " ") : null; }, n);
}

(async () => {
  const { makeRig } = await import(path.join(HERE, "..", "signedin", "rig.mjs"));
  const b = fx.attach(await pw.chromium.launch());
  // contexts first: the pack's page clock is set when a context is made, before the rig takes over Date.now
  const mk = async () => { const c = await b.newContext({ viewport: { width: 1440, height: 900 } }); await c.addInitScript(() => { try { localStorage.setItem("fm-open", JSON.stringify({ hist: 1 })); } catch (e) {} }); await c.route(/classicrank\.com|maplestory\.io|google|discord/, (r) => r.fulfill({ status: 404, body: "" })); await local(c); return c; };
  const cV = await mk(), cC = await mk(), cZ = await mk(), cB = await mk(), cBC = await mk(), cBZ = await mk();
  const cP = await b.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true }); await cP.route(/classicrank\.com|maplestory\.io|google|discord/, (r) => r.fulfill({ status: 404, body: "" })); await local(cP);
  const rig = await makeRig({ now: NOW, archive: { "data/inbox.json": [doc(rowsW)], "data/inbox-zenith.json": [doc(rowsZ, "Zenith")], "data/summary.json": sumW }, live: { "data/summary-public.json": sumW, "data/summary-zenith-public.json": sumZ } });
  const cBP = await b.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true }); await cBP.route(/classicrank\.com|maplestory\.io|google|discord/, (r) => r.fulfill({ status: 404, body: "" })); await local(cBP);
  await rig.routeBrowser(cB, "visitor"); await rig.routeBrowser(cBC, "club"); await rig.routeBrowser(cBZ, "visitor"); await rig.routeBrowser(cBP, "visitor");
  await rig.routeBrowser(cV, "visitor"); await rig.routeBrowser(cC, "club"); await rig.routeBrowser(cZ, "visitor"); await rig.routeBrowser(cP, "visitor");
  const V = await open(cV, "Windia"), C = await open(cC, "Windia");
  const out = { at: new Date().toISOString(), assets: A, items: {} };

  // 1. price sizes, item by item: engine vs the rows, card vs engine, board row vs engine
  const magBad = { engine: [], card: [], typ: [], last: [], row: [], list: [] };
  for (const [n, P] of MAG) {
    const e = expect(rowsW, n), c = await card(V.p, n);
    out.items[n] = { P, e, hs: c.hs, bestU: c.bestU, typ: c.typ };
    if (c.bestU !== e.cheapest) magBad.engine.push([n, e.cheapest, c.bestU]);
    if (!near(c.hs["Cheapest now"], c.bestU)) magBad.card.push([n, c.bestU, c.hs["Cheapest now"]]);
    const ty = c.hs["Typical"] != null ? c.hs["Typical"] : c.hs["Sells for"];
    if (c.typ && !near(ty, c.typ)) magBad.typ.push([n, c.typ, ty]);
    if (c.last && c.hs["Last sold"] != null && !near(c.hs["Last sold"], c.last)) magBad.last.push([n, c.last, c.hs["Last sold"]]);
    const li = c.lis.find((l) => l.all.includes(e.cheapestS));
    if (!li || !near(li.p, e.cheapest)) magBad.list.push([n, e.cheapest, li ? li.p : "no listing row"]);
  }
  for (const [n] of MAG.filter((m, k) => k % 3 === 0)) { const rt = await boardRow(V.p, n), c = await card(V.p, n); if (!rt || !rt.split(" ").some((tok) => near(tok, c.bestU) || near(tok, c.typ))) magBad.row.push([n, c.bestU, rt]); }
  ok("x1 engine: Cheapest now is the cheapest current ask in the rows, at every price size (" + MAG.length + " items, 12 to 2.5B)", magBad.engine.length === 0, magBad.engine);
  ok("x2 card: Cheapest now shows the engine's number at its own size", magBad.card.length === 0, magBad.card);
  ok("x3 card: Typical / Sells for shows the engine's number at its own size", magBad.typ.length === 0, magBad.typ);
  ok("x4 card: Last sold shows the engine's number at its own size", magBad.last.length === 0, magBad.last);
  ok("x5 listing details: the cheapest copy's row shows its own price", magBad.list.length === 0, magBad.list);
  ok("x6 search results: the board row shows the same price as the card", magBad.row.length === 0, magBad.row);

  // 2. equipment: exact stats on every copy, unread never 0, Price by stat lists every sold value
  const wg = await card(V.p, "Work Gloves"); out.items["Work Gloves"] = { lis: wg.lis.map((l) => l.all.slice(0, 120)) };
  const statBad = [];
  for (const [a] of WG.filter(([a]) => a > 0)) { const l = wg.lis.find((x) => x.shop.includes("SynWG" + a + "up") || x.all.includes("SynWG" + a + "up")); if (!l || !new RegExp("(^|\\D)" + a + " ATT\\b").test(l.tag + " " + l.xs) || !new RegExp("ATT " + a + "\\b").test(l.xs)) statBad.push([a, l ? [l.tag, l.xs] : "no row"]); }
  ok("x7 listing details: each copy shows its own exact attack, 2 to 15 ATT", statBad.length === 0, statBad);
  const imp = wg.lis.find((x) => x.all.includes("SynWGimpossible"));
  ok("x7b listing details: an impossible 30 ATT read (5 glove slots add at most 20) is never shown or priced as 30 ATT", !!imp && !/\b30 ATT\b|\bATT 30\b/.test(imp.all) && !/30 ATT/.test(imp.tag), imp ? imp.all.slice(0, 120) : "impossible copy not listed");
  const ch = wg.lis.find((x) => x.all.includes("SynWGchaos"));
  ok("x7c listing details: a real 17 ATT Chaos-scrolled glove (5 slots, +4 a scroll) keeps its stats", !!ch && /\b17 ATT\b|\bATT 17\b/.test(ch.all), ch ? ch.all.slice(0, 120) : "17 ATT copy not listed");
  const ur = wg.lis.find((x) => x.all.includes("SynWGunread"));
  ok("x8 listing details: a copy whose attack wasn't read never shows 0 ATT", !!ur && !/\b0 ATT\b|\bATT 0\b/.test(ur.all), ur ? ur.all.slice(0, 120) : "unread copy not listed");
  await card(C.p, "Work Gloves"); const pb = await pbs(C.p); out.items["Work Gloves"].pbs = pb;
  const has = (list, v) => !!list && list.some((s) => s === v + " ATT" || s.startsWith(v + " ATT"));
  const missS = WG.filter(([a, , n]) => a > 0 && n > 0 && !has(pb && pb.sold, a)).map(([a]) => a), missL = WG.filter(([a]) => a > 0 && !has(pb && pb.listed, a)).map(([a]) => a);
  ok("x9 Price by stat, sold prices (member card): every sold attack value has its own box (2 to 8 ATT)", !!pb && missS.length === 0, { missing: missS, shown: pb && pb.sold });
  ok("x9b Price by stat, listed now (member card): every listed attack value has its own box (2 to 12 and 15 ATT)", !!pb && missL.length === 0, { missing: missL, shown: pb && pb.listed });
  ok("x10 price chart: one point per day of the engine's history", wg.daily < 2 || wg.chartPts === wg.daily, { daily: wg.daily, points: wg.chartPts });

  // 3. the head start: visitors never see the held deal anywhere; members see it; nothing else differs
  const tv = await card(V.p, "Tablecloth"), tc = await card(C.p, "Tablecloth");
  const vAll = await V.p.evaluate(() => JSON.stringify(Object.values(window.fmD().byName).flatMap((i) => (i.buy || []).concat(i.asks || [], i.sales || []).map((l) => l.s))));
  ok("x11 visitor: the held deal is nowhere on the page or in its data", !/SynTcHeldDeal/.test(tv.body) && !/SynTcHeldDeal/.test(vAll), { cheapest: tv.bestS });
  ok("x12 visitor: Cheapest now is the next listing (98,000), on the card and in the engine", tv.bestU === 98000 && near(tv.hs["Cheapest now"], 98000), [tv.bestU, tv.hs["Cheapest now"]]);
  ok("x13 member: the held deal is Cheapest now (40,000)", tc.bestS === "SynTcHeldDeal" && near(tc.hs["Cheapest now"], 40000), [tc.bestS, tc.hs["Cheapest now"]]);
  const diff = [];
  for (const [n] of MAG.slice(0, 8)) { const a = await card(V.p, n), m = await card(C.p, n); if (a.bestU !== m.bestU || a.hs["Cheapest now"] !== m.hs["Cheapest now"] || a.hs["Typical"] !== m.hs["Typical"]) diff.push([n, a.hs, m.hs]); }
  ok("x14 member and visitor agree on every item without a held deal", diff.length === 0, diff);

  // 4. empty markets and worlds
  const old = await card(V.p, "Lupin Doll").catch(() => null);
  ok("x15 an item with no current listing shows no Cheapest now number (never 0)", !old || !old.hs["Cheapest now"] || !/^0$/.test(old.hs["Cheapest now"]) && old.bestU == null, old && old.hs);
  const Z = await open(cZ, "Zenith"), fz = await card(Z.p, "Firewood"), fw = await card(V.p, "Firewood");
  ok("x16 worlds: Zenith's card shows Zenith's listing, Windia's shows Windia's", fz.bestS === "SynFwZ0" && near(fz.hs["Cheapest now"], 7300) && fw.bestS === "SynFwW0" && near(fw.hs["Cheapest now"], 3100), [fz.bestS, fz.hs, fw.bestS, fw.hs]);
  ok("x17 worlds: no Windia seller on the Zenith page, no Zenith seller on Windia's", !/SynFwW/.test(fz.body) && !/SynFwZ/.test(fw.body));
  // 5. phone and search
  const P = await open(cP, "Windia"), pt = await card(P.p, "Tablecloth"), pw2 = await P.p.evaluate(() => Math.max(document.documentElement.scrollWidth, document.body.scrollWidth));
  ok("x20 phone (390 px): the card shows the same Cheapest now as desktop (98,000) and the page is not wider than the screen", near(pt.hs["Cheapest now"], 98000) && pw2 <= 392, { hs: pt.hs, width: pw2 });
  await V.p.fill("#q", ""); await V.p.waitForTimeout(200); await V.p.fill("#q", "firewoo"); await V.p.waitForTimeout(900);
  const sg = await V.p.evaluate(() => ((document.getElementById("sugg") || {}).innerText || "").split("\n").map((t) => t.trim()).filter(Boolean));
  ok("x21 search: typing part of a name suggests only that item, with the card's price (3,100)", sg.includes("Firewood") && sg.some((t) => near(t, fw.bestU)) && !sg.some((t) => /Work Gloves|Tablecloth|Lupin/.test(t)), sg.slice(0, 8));
  // 6. the B1 card (what visitors see for equipment since Dec 22 2026): every row against the rows, by exact value
  const BV = await open(cB, "Windia", true), BC = await open(cBC, "Windia", true), BZ = await open(cBZ, "Zenith", true), BP = await open(cBP, "Windia", true);
  const eV = b1Expect(rowsW, sumW, false), eC = b1Expect(rowsW, sumW, true), eZ = b1Expect(rowsZ, sumZ, false);
  const rV = await b1Rows(BV.p, "Work Gloves"), rC = await b1Rows(BC.p, "Work Gloves"), rZ = await b1Rows(BZ.p, "Work Gloves"), rP = await b1Rows(BP.p, "Work Gloves");
  out.items["Work Gloves"].b1 = { visitor: rV, member: rC, zenith: rZ, phone: rP };
  const dV = b1Diff(rV, eV);
  ok("xb1 B1 card (visitor, Windia): each exact value's Lowest ask is the cheapest public ask of that value, at its own size", rV.length > 0 && dV.length === 0, dV);
  const dZ = b1Diff(rZ, eZ), wOnly = rZ.filter((r) => r.a != null && eV[r.a] != null && eZ[r.a] != null && eV[r.a] < eZ[r.a] && near(r.ask, eV[r.a]));
  ok("xb2 B1 card (Zenith): Zenith's own prices, never Windia's (3, 5 and 8 ATT are cheaper in Windia)", rZ.length > 0 && dZ.length === 0 && !wOnly.length, { diff: dZ, windiaPrice: wOnly });
  const r7 = rV.filter((r) => r.a === 7), m7 = rC.filter((r) => r.a === 7);
  const leak = rV.some((r) => near(r.ask, 1000000) || /\b1(\.0+)? ?million\b|\b1M\b/i.test(r.say)) || /SynWGheld/.test(await BV.p.evaluate(() => document.body.innerText + JSON.stringify((window.fmD().byName["Work Gloves"] || {}).buy || [])));
  ok("xb3 B1 card (visitor): the held member deal (7 ATT at 1M, 90 s old) is in no row; the member's card shows it", !leak && r7.length > 0 && r7.every((r) => near(r.ask, eV[7])) && m7.some((r) => near(r.ask, 1000000)), { visitor7: r7.map((r) => r.ask), member7: m7.map((r) => r.ask), leak });
  const r13 = rV.filter((r) => r.a === 13);
  ok("xb4 B1 card: a value with sales but nothing listed now (13 ATT) shows no Lowest ask, never 0", r13.length > 0 && r13.every((r) => !/\d/.test(r.ask) && r.n === "0" && /Lowest ask none/.test(r.say)), r13);
  const dP = rP.filter((r, i) => !rV[i] || rV[i].stat !== r.stat || rV[i].ask !== r.ask);   // row by row, in the card's own order
  ok("xb5 B1 card on a phone (390 px): the same Lowest ask on every row as on desktop", rP.length === rV.length && !dP.length, dP);
  // a copy whose attack nobody read (SynWGunread, 2,100, far under every real copy) is not a 0 ATT glove and not the
  // cheapest of any value: it may only sit in the card's own "not read" row (thread 02's review, Dec 22 2026)
  const unr = [["visitor", rV], ["member", rC], ["phone", rP]].flatMap(([who, rs]) => rs.filter((r) => r.a != null && (r.a === 0 || near(r.ask, 2100))).map((r) => [who, r.a, r.ask]));
  ok("xb6 B1 card: the copy whose attack was not read is never a numbered value row or a value's Lowest ask (visitor, member, phone)", rV.length > 0 && !unr.length, unr);
  ok("x18 no page errors", [V, C, Z, P, BV, BC, BZ, BP].every((x) => !x.errs.length), [V, C, Z, P, BV, BC, BZ, BP].flatMap((x) => x.errs).slice(0, 3));
  ok("x19 nothing left for the real site: every market answer came from the rig", rig.outside.length === 0, rig.outside.slice(0, 5));
  await b.close(); rig.restore();
  if (process.argv[2]) fs.writeFileSync(process.argv[2], JSON.stringify(Object.assign(out, { results: res }), null, 1));
  // Known defects on main (tests/xsurface/known.json): reported, not counted, until fixed. XS_STRICT=1 counts them (release candidates).
  let known = {}; try { known = JSON.parse(fs.readFileSync(path.join(HERE, "known.json"), "utf8")); } catch (e) {}
  const id = (r) => r.name.split(" ")[0], strict = process.env.XS_STRICT === "1";
  const kf = res.filter((r) => !r.ok && known[id(r)] && !strict), nowOk = res.filter((r) => r.ok && known[id(r)]);
  kf.forEach((r) => console.log("KNOWN " + id(r) + " fails as recorded: " + known[id(r)]));
  nowOk.forEach((r) => console.log("FIXED " + id(r) + " now passes: take it out of known.json (" + known[id(r)] + ")"));
  const f = res.filter((r) => !r.ok).length - kf.length; console.log(f ? f + " failed" : "all passed" + (kf.length ? " (" + kf.length + " known defects)" : "")); process.exit(f ? 1 : 0);
})().catch((e) => { console.log("CRASH " + String(e && e.stack || e).slice(0, 600)); process.exit(2); });

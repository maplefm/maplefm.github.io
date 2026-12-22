// My Items (assets/my-items.js): what a player sees is what is saved, and every number agrees with every other (Dec 22 2026).
// The real page on the recorded market, with made-up items. After each action the check reads the saved list
// (localStorage fm-trades) and works the numbers out again by itself, from that list and the board's prices; it never
// takes the page's own word. Phone and desktop are emulated in Chromium: this is not a test on a real phone.
//   FIXTURE=market-a NODE_PATH=$(npm root -g) node tests/my-items.cjs
//   FAULT=<n> ... runs the same checks with one planted fault (tests/my-items-faults.cjs runs them all)
const pw = require("playwright"), fx = require("./fixture.cjs"), fs = require("fs"), path = require("path"), R = path.join(__dirname, "..");
if (fx.mode !== "replay") { console.log("FAIL my-items needs FIXTURE=<pack>"); process.exit(1); }
const FAULT = process.env.FAULT ? require("./my-items-faults.cjs").FAULTS[+process.env.FAULT] : null;
const TYPE = { ".json": "application/json", ".html": "text/html", ".css": "text/css", ".js": "application/javascript", ".png": "image/png" };
let fails = 0, n = 0; const ok = (name, c, x) => { n++; console.log((c ? "ok   " : "FAIL ") + name + (c ? "" : " | " + JSON.stringify(x))); if (!c) { fails++; if (FAULT) process.exit(1); } };   // with a fault planted the first named check that notices ends the run
const KN = "Steely Throwing Knives", WG = "Work Gloves", PE = "Power Elixir", GS = "Gloves Attack Scroll: Intermediate", T = Date.parse("2026-12-15T04:00:00Z"), DAY = 864e5, near = (a, b) => Math.abs(a - b) <= Math.max(1, Math.abs(b) * 0.006);
// "13.9M" as a number
const val = (s) => { const m = /([\u2212-]?)\s*([\d.,]+)\s*([KMB]?)/.exec(s || ""); return m ? (m[1] ? -1 : 1) * parseFloat(m[2].replace(/,/g, "")) * ({ K: 1e3, M: 1e6, B: 1e9 }[m[3]] || 1) : NaN; };

(async () => {
  const b = fx.attach(await pw.chromium.launch()), sent = [];
  async function open(o = {}) {
    const phone = o.phone, c = await b.newContext({ viewport: phone ? o.land ? { width: 844, height: 390 } : { width: 390, height: 844 } : { width: 1280, height: 900 }, hasTouch: !!phone, isMobile: !!phone, reducedMotion: "reduce" });
    await c.route(/^https:\/\/maplefm\.gg\/(\?[^#]*)?$|^https:\/\/maplefm\.gg\/(assets\/|data\/)/, (r) => {
      const u = new URL(r.request().url()), f = path.join(R, u.pathname === "/" ? "index.html" : u.pathname); if (!fs.existsSync(f) || (o.no && u.pathname.endsWith(o.no))) return r.fulfill({ status: 404, body: "" });
      let body = fs.readFileSync(f); if (FAULT && u.pathname.endsWith(FAULT.file || "/my-items.js")) { const t = body.toString("utf8"); if (t.split(FAULT.from).length !== 2) { console.log("FAULT-NOT-PLANTED"); process.exit(3); } body = t.replace(FAULT.from, () => FAULT.to); }
      r.fulfill({ status: 200, contentType: TYPE[path.extname(f)] || "text/plain", body });
    });
    await c.addInitScript((s) => { if (localStorage.getItem("seeded")) return; localStorage.setItem("seeded", "1"); for (const k in s) localStorage.setItem(k, typeof s[k] === "string" ? s[k] : JSON.stringify(s[k])); }, o.seed || {});
    if (o.reader) await c.addInitScript(o.reader);
    const p = await c.newPage(); p.errs = []; p.on("pageerror", (e) => p.errs.push(e.message)); p.on("request", (r) => { if (r.method() !== "GET") sent.push(r.method() + " " + r.url() + " " + (r.postData() || "").length); });
    await go(p, o.at === undefined ? "#items" : o.at, o.old); return p;
  }
  async function go(p, at, old) { await p.goto("https://maplefm.gg/" + at, { waitUntil: "load" }); await p.waitForFunction(() => window.fmD && window.fmD() && !window.fmD().preview && window.fmD().list.length > 50, null, { timeout: 60000 }); if (!old) await p.waitForSelector('#items-view[data-ready="1"]', { timeout: 15000 }); await p.waitForTimeout(250); }
  const saved = (p) => p.evaluate(() => JSON.parse(localStorage.getItem("fm-trades") || "[]")), txt = (p, s) => p.locator(s).first().innerText().then((t) => t.replace(/\s+/g, " ").trim());
  const price = (p, i, x) => p.evaluate(([i, x]) => { const r = FMItems.test.price(i, x); return r && r.typ ? r.typ : null; }, [i, x || null]);
  // the test's own sums, from the saved list alone: what is left of each purchase, and the profit of each sale whose cost is known
  function sums(L, w = "Windia") {
    const mine = L.filter((t) => !t.w || t.w === w), left = {}, cost = {}, real = []; mine.filter((t) => t.side === "buy").forEach((t) => { left[t.id] = t.q; cost[t.id] = t.p; });
    mine.filter((t) => t.side === "sell").sort((a, z) => a.t - z.t).forEach((s) => {
      let need = s.q, pl = 0, k = 0; const eat = (id, q) => { const u = Math.min(q, left[id] || 0, need); if (!(u > 0)) return; left[id] -= u; need -= u; if (cost[id] != null) { pl += (s.p - cost[id]) * u; k += u; } };
      (s.of || []).forEach(([id, q]) => eat(id, q)); mine.filter((t) => t.side === "buy" && t.i === s.i && t.t <= s.t).sort((a, z) => a.t - z.t).forEach((t) => eat(t.id, need)); if (k) real.push(pl);
    });
    return { left, real: real.reduce((a, z) => a + z, 0), known: real.length, held: mine.filter((t) => t.side === "buy" && left[t.id] > 0) };
  }
  // the whole page against the saved list
  async function agrees(p, name) {
    const L = await saved(p), S = sums(L), bad = []; let v = 0, un = {};
    for (const t of S.held) { const u = await price(p, t.i, t.x); if (u) v += u * S.left[t.id]; else un[t.i + JSON.stringify(t.x || t.id) + (t.ask || "")] = 1; }
    const worth = await txt(p, "#mi-worth"); if (!near(val(worth), v) && !(v === 0 && worth === "0")) bad.push(["total", worth, v]);
    const note = await p.locator("#mi-un").count() ? parseInt(await txt(p, "#mi-un")) : 0; if (note !== Object.keys(un).length) bad.push(["not in the total", note, un]);
    const pr = await txt(p, "#mi-profit"); if (S.known ? !near(val(pr), S.real) : !/^–$/.test(pr)) bad.push(["profit", pr, S.real, S.known]);
    const last = await p.evaluate(() => { const s = FMItems.test.series(0); return { n: s.length, last: s[s.length - 1], sum: s.slice(1).reduce((a, e) => a + e[2] + e[3] + (e[4] || 0), 0), first: s[0] }; });
    if (S.held.length && (!last.last || !near(last.last[1], v) && Math.abs(last.last[1] - v) > 2)) bad.push(["graph end", last.last, v]);
    if (last.n > 1 && Math.abs(last.first[1] + last.sum - last.last[1]) > last.n * 3) bad.push(["graph moves don't add up", last]);
    // every row: how many, and what they are worth together
    const tab = await p.evaluate(() => document.querySelector('.mi [data-tab][aria-selected="true"]')?.dataset.tab); for (const t of ["hold", "list"]) {
      await p.evaluate((t) => document.querySelector(`.mi [data-tab="${t}"]`).click(), t);
      const rows = await p.evaluate(() => [...document.querySelectorAll(".mi .m-card > .row")].map((r) => [r.dataset.k, r.querySelector(".v b")?.innerText || ""])), G = await p.evaluate((t) => FMItems.test.groups()[t].map((g) => [g.k, g.n, g.q, g.x, g.ask]), t);
      const want = S.held.filter((z) => !!z.ask === (t === "list")).reduce((a, z) => a + S.left[z.id], 0), have = G.reduce((a, g) => a + g[2], 0); if (want !== have || rows.length !== G.length) bad.push([t + " count", have, want, rows.length]);
      for (const g of G) { const u = g[4] || (await price(p, g[1], g[3])), r = rows.find((z) => z[0] === g[0]); if (u && !(r && near(val(r[1]), u * g[2]))) bad.push([t + " row", g, r, u]); if (!u && r && r[1]) bad.push([t + " row has a price from nowhere", g, r]); }
    }
    await p.evaluate((t) => document.querySelector(`.mi [data-tab="${t}"]`).click(), tab); ok(name + ": total, rows, counts, graph and profit all match the saved list", !bad.length, bad);
  }
  const type = async (p, s) => { await p.fill("#mi-q", s); await p.keyboard.press("Enter"); await p.waitForTimeout(120); }, undo = async (p) => { await p.click("#mi-undo"); await p.waitForTimeout(80); };
  const sheet = (p) => p.locator(".mi.veil .m-sheet"), esc = async (p) => { while (await sheet(p).count()) { await p.keyboard.press("Escape"); await p.waitForTimeout(60); } };
  const pick = (p, name) => p.evaluate((n) => { const r = [...document.querySelectorAll(".mi .m-card > .row")].find((r) => r.querySelector(".n b").textContent.indexOf(n) >= 0); r.click(); }, name);
  const has = async (p, s, re) => re.test(await p.locator(s).first().innerText());

  // 1. adding by typing: the owner's Steely test, and every quantity as typed
  {
    const p = await open(); ok("an empty page asks for the first item", /What's in your bag/.test(await txt(p, "#items-view")));
    for (const q of [1, 2, 10, 11, 100000]) {
      await type(p, q + (q === 100000 ? " sets of steely" : " steely")); const L = await saved(p);
      ok(`"${q} steely" saves exactly ${q}, with no cost`, L.length === 1 && L[0].i === KN && L[0].q === q && L[0].p === null && L[0].w === "Windia", L);
      ok(`  and the row says ${q}`, val(await txt(p, ".mi .m-card > .row .n .sm")) === q, await txt(p, ".mi .m-card > .row .n")); if (q !== 100000) { await undo(p); ok("  Undo takes it out", (await saved(p)).length === 0); }
    }
    await undo(p); await type(p, "11 steely"); await agrees(p, "11 sets of Steely"); ok("an unknown cost is said, never 0", /cost not set/.test(await txt(p, "#mi-side")) && !/paid 0/.test(await txt(p, "#mi-side")), await txt(p, "#mi-side"));
    const P = await p.evaluate(() => Object.fromEntries(["steely", "3 sets of steely", "steely x11", "100 power elixirs", "10 att work gloves", "work gloves 10 att 0 slots", "Vaulter 2000", "2 vaulter 2000", "11 steely @ 9.8m", "gfa 60", "scroll", "slain"].map((s) => { const q = FMItems.test.parse(s); return [s, [q.q, q.x, q.p, FMItems.test.sure(s)]]; })));
    const same = (k, v) => ok(`"${k}" is understood`, JSON.stringify(P[k]) === JSON.stringify(v), P[k]);
    same("steely", [null, null, null, KN]); same("3 sets of steely", [3, null, null, KN]); same("steely x11", [11, null, null, KN]); same("100 power elixirs", [100, null, null, PE]); same("10 att work gloves", [null, { ATT: 10 }, null, WG]);
    same("work gloves 10 att 0 slots", [null, { SLOTS: 0, ATT: 10 }, null, WG]); same("Vaulter 2000", [null, null, null, "Vaulter 2000"]); same("2 vaulter 2000", [2, null, null, "Vaulter 2000"]); same("11 steely @ 9.8m", [11, null, 9.8e6, KN]);
    ok("a name that fits several items is never picked for the player", ["gfa 60", "scroll", "slain"].every((k) => P[k][3] === null), P);
    // doubtful entries ask, and save nothing on their own
    for (const [s, re] of [["200 steely", /number of sets/i], ["5 sets of power elixir", /doesn't come in sets/], ["200 power elixir for 5k", /Paid for each/], ["10 att work gloves", /Slots left/]]) { const was = JSON.stringify(await saved(p)); await type(p, s); await p.waitForTimeout(250); ok(`"${s}" asks before it saves`, (await sheet(p).count()) === 1 && re.test(await sheet(p).innerText()) && JSON.stringify(await saved(p)) === was, await sheet(p).innerText().catch(() => "")); await esc(p); }
    await type(p, "scroll"); ok("  and one with many matches saves nothing", (await saved(p)).length === 1);
    // equipment: the stats typed are kept, the slots must be given
    await type(p, "10 att work gloves"); await p.waitForTimeout(250); await p.click("#mi-xs"); ok("slots left are never guessed", /How many slots/.test(await sheet(p).innerText()) && (await saved(p)).length === 1); await p.fill("#mi-xSLOTS", "0"); await p.click("#mi-xs"); await p.click("#mi-save"); await p.waitForTimeout(120);
    const wg = (await saved(p)).find((t) => t.i === WG); ok("10 ATT Work Gloves are saved with those stats", wg && wg.x.ATT === 10 && wg.x.SLOTS === 0 && wg.q === 1 && wg.p === null, wg); await agrees(p, "with equipment");
    await go(p, "#items"); ok("a refresh keeps it all", (await saved(p)).length === 2); await agrees(p, "after a refresh"); ok("no script errors", !p.errs.length, p.errs); await p.context().close();
  }

  // 2. purchases, part sales, listing, editing, undo
  const SEED = () => ({ "fm-trades": [{ id: "a1", i: KN, side: "buy", q: 9, p: null, t: T - 6 * DAY, w: "Windia" }, { id: "a2", i: KN, side: "buy", q: 2, p: 9.8e6, t: T - 2 * DAY, w: "Windia" }, { id: "b1", i: WG, side: "buy", q: 1, p: 9e6, t: T - 5 * DAY, w: "Windia", x: { ATT: 8, CRIT: 2, SLOTS: 0 } }, { id: "b2", i: WG, side: "buy", q: 1, p: null, t: T - DAY, w: "Windia" },
    { id: "c1", i: PE, side: "buy", q: 300, p: 2000, t: T - 4 * DAY, w: "Windia" }, { id: "c2", i: PE, side: "sell", q: 100, p: 2500, t: T - DAY, w: "Windia" }, { id: "z1", i: KN, side: "buy", q: 50, p: 1e6, t: T - DAY, w: "Zenith" }] });
  {
    const p = await open({ seed: SEED() }), all = async () => JSON.stringify((await saved(p)).sort((a, z) => (a.id < z.id ? -1 : 1))); await agrees(p, "a full list");
    ok("Zenith's sets are not in Windia's", !(await p.evaluate(() => FMItems.test.groups().hold.some((g) => g.n === "Steely Throwing Knives" && g.q !== 11))));
    ok("every profit says before fees", await p.evaluate(() => { const t = document.getElementById("items-view").innerText; return /Profit from sales[\s\S]{0,20}before fees/.test(t) && /Profit before fees/.test(t); }));
    const was = await all(); await pick(p, "Steely"); await p.click('#mi-side [data-do="sold"]'); await p.fill("#mi-sq", "10"); await p.fill("#mi-sp", "12m"); await p.click("#mi-ss"); await p.waitForTimeout(100);
    let S = sums(await saved(p)); ok("selling 10 of 11 leaves 1, and its cost", S.left.a1 === 0 && S.left.a2 === 1, S.left); await agrees(p, "after a part sale");
    ok("  the profit counts only the one with a known cost", near(S.real, 2.2e6 + 5e4), S.real); await undo(p); ok("  Undo puts everything back as it was", (await all()) === was);
    await pick(p, "Steely"); await p.click('#mi-side [data-do="sold"]'); await p.fill("#mi-sq", "12"); await p.click("#mi-ss"); ok("more than are held can't be sold", (await all()) === was && /You have 11/.test(await sheet(p).innerText())); await esc(p);
    await pick(p, "Steely"); await p.fill("#mi-ask", "15m"); await p.click('#mi-side [data-do="list"]'); await p.fill("#mi-lq", "10"); await p.click("#mi-ls"); await p.waitForTimeout(100); S = sums(await saved(p)); let L = await saved(p);
    ok("listing 10 of 11 splits them, none lost", S.held.filter((t) => t.i === KN && t.ask === 15e6).reduce((a, t) => a + S.left[t.id], 0) === 10 && S.held.filter((t) => t.i === KN && !t.ask).reduce((a, t) => a + S.left[t.id], 0) === 1, S.held);
    ok("  each part keeps its own cost", L.filter((t) => t.i === KN && t.w === "Windia" && t.p === 9.8e6).reduce((a, t) => a + t.q, 0) === 2 && L.filter((t) => t.i === KN && t.w === "Windia" && t.p === null).reduce((a, t) => a + t.q, 0) === 9, L); await agrees(p, "after listing"); await undo(p); ok("  Undo puts them back together", (await all()) === was);
    // a part sold purchase: editing changes what is left, removing keeps the sale
    const lot = async (i, id) => { await pick(p, i); await p.click(`#mi-side [data-edit="${id}"]`); }; await lot("Power Elixir", "c1"); ok("Edit shows how many are left (200)", (await p.inputValue("#mi-n")) === "200"); await p.fill("#mi-n", "150"); await p.click("#mi-save"); await p.waitForTimeout(100);
    S = sums(await saved(p)); ok("  150 left, the 100 sold still sold", S.left.c1 === 150 && near(S.real, 5e4), S); await agrees(p, "after an edit"); await undo(p);
    await lot("Power Elixir", "c1"); await p.click("#mi-del"); await p.waitForTimeout(100); S = sums(await saved(p)); ok("removing the rest keeps the sale and its profit", !S.left.c1 && near(S.real, 5e4), S); await agrees(p, "after removing"); await undo(p); ok("  and Undo brings them back", (await all()) === was);
    // a cost taken away again is unknown, not zero
    await lot("Steely", "a2"); await p.fill("#mi-c", ""); await p.click("#mi-save"); await p.waitForTimeout(100); ok("an emptied cost is unknown, not 0", (await saved(p)).find((t) => t.id === "a2").p === null); await undo(p);
    await lot("Steely", "a2"); await p.fill("#mi-c", "abc"); await p.click("#mi-save"); ok("a cost that isn't a number is refused", /Write the price/.test(await sheet(p).innerText()) && (await all()) === was); await esc(p);
    await lot("Steely", "a2"); await p.click("#mi-save"); await p.waitForTimeout(100); ok("saving without a change changes nothing", (await all()) === was, [was, await all()]);
    // Undo never takes away what another device or tab did meanwhile
    await type(p, "3 gloves attack scroll: intermediate"); await p.evaluate(() => { const L = JSON.parse(localStorage.getItem("fm-trades")); L.push({ id: "other", i: "Pan Lid", side: "buy", q: 1, p: 5, t: Date.now(), w: "Windia" }); localStorage.setItem("fm-trades", JSON.stringify(L)); window.dispatchEvent(new StorageEvent("storage", { key: "fm-trades", newValue: JSON.stringify(L) })); }); await p.waitForTimeout(200);
    await undo(p); L = await saved(p); ok("Undo leaves another tab's new entry alone", L.some((t) => t.id === "other") && !L.some((t) => t.i === GS), L.map((t) => t.id)); ok("no script errors", !p.errs.length, p.errs); await p.context().close();
  }

  // 3. selling prices: for every item on the board, and none made up
  {
    const p = await open({ seed: SEED() }), r = await p.evaluate(() => { const b = window.fmD().byName, bad = [], c = { n: 0, q: 0, pat: 0 }; Object.keys(b).forEach((n) => { const r = FMItems.test.price(n, null); if (!r || !r.typ) return; c.n++; if (r.quick != null) c.q++; if (r.pat) c.pat++; if ((r.quick != null && !(r.quick > 0 && r.quick <= r.typ)) || (r.pat && !(r.pat > r.typ)) || (r.pat && r.n < 8) || (r.quick != null && r.quick < r.typ && r.n < 3)) bad.push([n, r.quick, r.typ, r.pat, r.n]); }); return { bad, c }; });
    ok(`Quick is never above Typical, Patient never below, and neither without the sales for it (${r.c.n} items, ${r.c.q} with Quick, ${r.c.pat} with Patient)`, !r.bad.length && r.c.n > 200 && r.c.pat > 20, r);
    await pick(p, "Steely"); const s = await txt(p, "#mi-side"); ok("three ways to sell, and the cheapest shop as a fact beside them", (await p.locator("#mi-side [data-px]").count()) === 3 && /Cheapest shop now/.test(s) && !/first in line/i.test(s), s);
    ok("no odds, no times, no promise", !/chance|likely|within \d|days to sell|guarante/i.test(s) && /not a promise/.test(await p.locator("#mi-side .m-why").textContent()), s);
    await p.fill("#mi-ask", "10m"); ok("the price typed sets what all 11 bring, and the profit on the 2 with a cost", near(val(await txt(p, "#mi-get")), 110e6) && near(val(await txt(p, "#mi-gain")), 4e5), [await txt(p, "#mi-get"), await txt(p, "#mi-gain")]);
    await pick(p, WG); await p.waitForTimeout(80); const e = await p.evaluate(() => [...document.querySelectorAll(".mi .m-card > .row")].filter((r) => /Work Gloves/.test(r.textContent)).map((r) => r.querySelector(".v").innerText)); ok("gloves without stats have no price", e.includes("Add stats"), e); await p.context().close();
  }

  // 4. what was there before: the sell list, older entries, links, a full browser
  {
    const p = await open({ at: "#sell", seed: { "fm-sell": [{ i: KN, q: 11, t: T - DAY }, { i: WG, q: 2, t: T - DAY }], "fm-trades": [{ id: "o1", i: WG, side: "buy", q: 1, p: 5e6, t: T - 3 * DAY }] } }); await p.waitForTimeout(250); let L = await saved(p);
    ok("the old sell list comes in with an unknown cost, once", L.filter((t) => t.i === KN).length === 1 && L.find((t) => t.i === KN).q === 11 && L.find((t) => t.i === KN).p === null, L); ok("  an item already held is asked about, not added", L.filter((t) => t.i === WG).length === 1 && /already here/.test(await txt(p, "#items-view")), L);
    ok("  the old list itself is still there", (await p.evaluate(() => JSON.parse(localStorage.getItem("fm-sell")).length)) === 2); await go(p, "#items"); ok("  and a second visit adds nothing", (await saved(p)).filter((t) => t.i === KN).length === 1);
    await p.click('[data-act="dup"]'); await p.click("[data-dy]"); await p.waitForTimeout(150); L = await saved(p); ok("  Add adds exactly those", L.filter((t) => t.i === WG).reduce((a, t) => a + t.q, 0) === 3, L); await p.context().close();
    const o = await open({ at: "#positions", seed: { "fm-trades": [{ id: "o1", i: KN, side: "buy", q: 2, p: 5e6, t: T - 3 * DAY }, { id: "o2", i: PE, side: "buy", q: 9, p: 1, t: T - 3 * DAY, w: "Zenith" }] } }); ok("#positions opens My Items, and older entries ask which world", /Which world is your older entry from/.test(await txt(o, "#items-view")));
    await o.click('[data-w="Zenith"]'); await o.waitForTimeout(80); L = await saved(o); ok("  the answer marks only that one, and it leaves Windia's list", L.find((t) => t.id === "o1").w === "Zenith" && L.find((t) => t.id === "o1").p === 5e6 && (await o.evaluate(() => FMItems.test.groups().hold.length)) === 0, L); await o.context().close();
    const m = await open({ at: "#plog=" + encodeURIComponent(["buy", KN, 3, 9000000].join("~")), old: 1 }).catch(() => null); if (m) { await m.waitForTimeout(600); ok("a link from the Player Market saves nothing by itself", (await saved(m)).length === 0); await m.context().close(); }
    const f = await open({ no: "/my-items.js", at: "#items", old: 1, seed: SEED() }); await f.waitForTimeout(500); ok("if the page can't load, the old list shows instead", await f.evaluate(() => !document.getElementById("pos-view").hidden && document.querySelectorAll("#trade-rows tr").length > 0)); await f.context().close();
    const u = await open({ seed: { "fm-trades": [{ id: "o1", i: KN, side: "buy", q: 2, p: 5e6, t: T, w: "Windia" }] } }); await u.evaluate(() => { const s = Storage.prototype.setItem; Storage.prototype.setItem = function (k, v) { if (k === "fm-trades") throw new DOMException("full", "QuotaExceededError"); return s.call(this, k, v); }; }); await type(u, "5 power elixir");
    ok("a browser that is full never says added", !/added/.test(await txt(u, ".mi.toast")) && (await u.locator('.mi [role="alert"]').count()) > 0, await txt(u, ".mi.toast")); await u.context().close();
  }

  // 5. what a sync set aside: seen, put back or left out, never deleted
  {
    const left = [{ k: "fm-trades", mine: { id: "d1", i: KN, side: "buy", q: 14, p: 8e6, t: T - 2 * DAY, w: "Windia" }, theirs: { id: "d1", i: KN, side: "buy", q: 9, p: 8e6, t: T - 2 * DAY, w: "Windia" }, at: 1 }, { k: "fm-trades", mine: { id: "d2", i: PE, side: "buy", q: 40, p: 1000, t: T - 2 * DAY, w: "Windia" }, theirs: null, at: 1 }];
    const p = await open({ seed: { "fm-trades": [left[0].theirs], "fm-sync-left": left } }); ok("entries set aside are announced", /2 entries from this device/.test(await txt(p, "#items-view"))); await p.click('[data-act="aside"]'); const s = await sheet(p).innerText(); ok("  both versions are shown", /14 sets/.test(s) && /9 sets/.test(s) && /Your list has nothing/.test(s), s);
    await p.locator("[data-back]").nth(1).click(); await p.waitForTimeout(120); let L = await saved(p); ok("  Put it back brings back exactly that one", L.length === 2 && L.find((t) => t.id === "d2").q === 40 && L.find((t) => t.id === "d1").q === 9, L); ok("  and answering one keeps every set-aside copy", JSON.stringify(await p.evaluate(() => JSON.parse(localStorage.getItem("fm-sync-left")))) === JSON.stringify(left)); await p.locator("[data-skip]").first().click(); await p.waitForTimeout(120); L = await saved(p);
    ok("  Leave it out changes nothing", L.find((t) => t.id === "d1").q === 9); ok("  and the set-aside copies are still kept", JSON.stringify(await p.evaluate(() => JSON.parse(localStorage.getItem("fm-sync-left")))) === JSON.stringify(left)); await go(p, "#items"); ok("  answered ones don't ask again", !/set aside/.test(await txt(p, "#items-view"))); await agrees(p, "after putting one back"); await p.context().close();
    // removed here but changed elsewhere, and the same drop made on two devices: asked, and only the answer changes anything
    const lot = (id, i, q) => ({ id, i, side: "buy", q, p: null, t: T - 2 * DAY, w: "Windia" }), sold2 = { i: PE, q: 6, was: 10, t: 1 };
    const odd = [{ k: "fm-trades", mine: null, theirs: lot("r1", KN, 9), at: 2 }, { k: "fm-trades", mine: null, theirs: lot("r2", KN, 3), at: 2 }, { k: "fm-sell", mine: sold2, theirs: { i: PE, q: 6, t: 1 }, at: 2 }, { k: "fm-trades", mine: null, theirs: lot("gone", KN, 1), at: 2 }];
    const z = await open({ seed: { "fm-trades": [lot("r1", KN, 9), lot("r2", KN, 3)], "fm-sell": [{ i: PE, q: 6, t: 1 }], "fm-sync-left": odd } }); ok("a removal another device overruled, and one drop made twice, are asked about; one no longer in the list is not", /3 entries from this device/.test(await txt(z, "#items-view")), (await txt(z, "#items-view")).slice(0, 200));
    await z.click('[data-act="aside"]'); const zs = await sheet(z).innerText(); ok("  each says what happened", /removed this here/.test(zs) && /each changed 10 to 6/.test(zs) && /you have 2/.test(zs), zs);
    await z.locator("[data-back]").nth(0).click(); await z.waitForTimeout(120); let Z = await saved(z); ok("  Remove it removes that entry only", !Z.some((t) => t.id === "r1") && Z.some((t) => t.id === "r2" && t.q === 3), Z);
    await z.locator("[data-skip]").nth(0).click(); await z.waitForTimeout(120); Z = await saved(z); ok("  Keep it keeps it", Z.some((t) => t.id === "r2" && t.q === 3));
    await z.locator("[data-back]").nth(0).click(); await z.waitForTimeout(120); Z = await saved(z); ok("  Make it 2 sets that count", Z.filter((t) => t.i === PE).length === 1 && Z.find((t) => t.i === PE).q === 2, Z); await agrees(z, "after answering all three"); await z.context().close();
  }

  // 6. pictures: a stand-in reader, so this checks what the page does with an answer (the reader has its own tests)
  {
    const reader = () => { let k = 0; const row = (o) => Object.assign({ slot: 1, state: "sure", name: null, id: 0, choices: [], q: 1, qSure: true, left: null, price: null, stats: null, slots: null, statsSure: false, unread: 0, crop: { x: 0, y: 0, w: 32, h: 32 } }, o);
      window.ItemRead = { load: async () => {}, read: async () => ({ kind: "bag", rows: [k++] }), merge: async () => [row({ name: "Steely Throwing Knives" }), row({ name: "Steely Throwing Knives" }), row({ name: "Steely Throwing Knives", dup: true }), row({ name: "Power Elixir", q: 120 }), row({ name: "Work Gloves" }), row({ name: "Work Gloves" }), row({ state: "pick", choices: [{ name: "Gloves Attack Scroll: Greater" }, { name: "Gloves Attack Scroll: Intermediate" }], q: 3 }), row({ state: "unread" })] }; };
    const p = await open({ reader, seed: { "fm-trades": [{ id: "o1", i: KN, side: "buy", q: 2, p: 5e6, t: T, w: "Windia" }] } }), before = sent.length; await p.click('.bar [data-act="scan"]');
    await p.setInputFiles(".mi.veil input[type=file]", [{ name: "a.png", mimeType: "image/png", buffer: fs.readFileSync(path.join(R, "assets/world-windia.png")) }]); await p.waitForSelector(".mi.veil .rv", { timeout: 8000 }); const s = await sheet(p).innerText();
    ok("a slot seen in two pictures is counted once, and said", /1 slot was in two pictures/.test(s), s); ok("two slots of the same stars are two sets of one item", (await p.evaluate(() => [...document.querySelectorAll(".rv [data-q]")].map((i) => i.value).join())) === "2,120" || (await p.evaluate(() => [...document.querySelectorAll(".rv [data-q]")].map((i) => i.value).sort().join())) === "120,2", s); ok("two gloves stay two gloves", (await p.locator(".rv [data-rs]").count()) === 2);
    ok("what is not counted says why", /Not counted: 2 to check, 2 need stats/.test(s.replace(/\s+/g, " ")), s); const tot = 2 * (await price(p, KN)) + 120 * (await price(p, PE)); ok("the total is the priced rows, no more", near(val(await txt(p, "#mi-rt")), tot), [await txt(p, "#mi-rt"), tot]);
    await p.locator("[data-pk]", { hasText: "60%" }).first().click(); await p.waitForTimeout(80); ok("one tap corrects it, and the total follows", near(val(await txt(p, "#mi-rt")), tot + 3 * (await price(p, GS))), [await txt(p, "#mi-rt"), tot, await price(p, KN), await price(p, PE), await price(p, GS), (await sheet(p).innerText()).slice(0, 900)]); const say = parseInt((await txt(p, "#mi-rs")).replace(/\D+/, "")), was = await saved(p), g0 = await p.evaluate(() => FMItems.test.groups().hold.length);
    await p.click("#mi-rs"); await p.waitForTimeout(150); const L = await saved(p), g1 = await p.evaluate(() => FMItems.test.groups().hold.length); ok(`"Save ${say} items" and "${say} items added" and the list agree`, say === 5 && parseInt(await txt(p, ".mi.toast span")) === say && g1 - g0 === say - 1 && L.filter((t) => t.i === KN).reduce((a, t) => a + t.q, 0) === 4, [say, g0, g1, L]); ok("  what wasn't answered is left out, and said", /1 left out/.test(await txt(p, ".mi.toast")));
    await agrees(p, "after a scan"); await undo(p); ok("  Undo takes out the whole scan and nothing else", JSON.stringify(await saved(p)) === JSON.stringify(was)); ok("nothing was sent anywhere while reading", !sent.slice(before).some((x) => !/\/hit/.test(x)), sent.slice(before)); ok("no script errors", !p.errs.length, p.errs); await p.context().close();
  }

  // 7. on a phone: everything on the screen, big enough to tap, nothing sideways
  for (const land of [false, true]) {
    const p = await open({ phone: 1, land, seed: Object.assign(SEED(), { "fm-watch": { "Tobi Throwing Stars": { t: 1 } } }) }), who = land ? "phone sideways" : "phone", fit = async (name) => { const r = await p.evaluate((w) => { const v = document.querySelector(".mi.veil .m-sheet") || document.getElementById("items-view"), bad = [];   /* w is the phone's own width: a page that is too wide makes innerWidth grow with it */ [...v.querySelectorAll("button,input,summary,select")].filter((e) => e.offsetParent).forEach((e) => { const b = e.getBoundingClientRect(); if (b.right > w + 1 || b.left < -1 || b.height < 43.5 || b.width < 43.5) bad.push([(e.textContent || e.id).trim().slice(0, 24), Math.round(b.left), Math.round(b.width), Math.round(b.height)]); if (e.scrollWidth > e.clientWidth + 2 && e.tagName === "BUTTON") bad.push(["clipped", e.textContent.slice(0, 30)]); }); return { bad, side: Math.max(document.documentElement.scrollWidth, innerWidth) - w }; }, p.viewportSize().width); ok(`${who}: ${name} fits, and every control is at least 44 px`, !r.bad.length && r.side <= 0, r); };
    await fit("the page"); await pick(p, "Steely"); await fit("one item"); await p.click('.mi.veil [data-do="sold"]'); await fit("Sold"); await esc(p); await p.click('.bar [data-act="scan"]'); await fit("Scan inventory"); await esc(p); await p.fill("#mi-q", "11 steely"); await fit("the suggestions"); await p.keyboard.press("Enter"); await p.waitForTimeout(100); ok(`${who}: "11 steely" and Enter adds 11 more`, (await saved(p)).filter((t) => t.i === KN && t.w === "Windia").reduce((a, t) => a + t.q, 0) === 22);
    await type(p, "10 att work gloves"); await p.waitForTimeout(250); await fit("the stats"); await esc(p); await p.evaluate(() => { document.getElementById("mi-watch").open = true; }); await p.waitForTimeout(150); await fit("the watch list"); ok(`${who}: the watch list has the starred item and its alert price, not what is held again`, (await p.locator("#watch-rows tr").count()) === 1 && (await p.locator("#watch-rows .under-in").isVisible())); ok(`${who}: no script errors`, !p.errs.length, p.errs); await p.context().close();
  }
  await b.close(); console.log(fails ? `${fails} of ${n} checks failed` : `all ${n} checks passed`); process.exit(fails ? 1 : 0);
})().catch((e) => { console.log("CRASH " + (e.stack || e)); process.exit(2); });

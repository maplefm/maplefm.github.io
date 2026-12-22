// My Items (assets/my-items.js): what a player sees is what is saved, and every number agrees with every other (Dec 22 2026).
// The real page on the recorded market, with made-up items. After each action the check reads the saved list
// (localStorage fm-trades) and works the numbers out again by itself, from that list and the board's prices; it never
// takes the page's own word. Phone sizes are emulated: this is not a test on a real phone.
//   FIXTURE=market-a NODE_PATH=$(npm root -g) node tests/my-items.cjs
//   BROWSER=firefox (or webkit) runs the same checks there; BROWSER_EXE=<path> when it is not installed in the usual place
//   FAULT=<n> ... runs the same checks with one planted fault (tests/my-items-faults.cjs runs them all)
const pw = require("playwright"), fx = require("./fixture.cjs"), fs = require("fs"), path = require("path"), R = path.join(__dirname, "..");
if (fx.mode !== "replay") { console.log("FAIL my-items needs FIXTURE=<pack>"); process.exit(1); }
const FAULT = process.env.FAULT ? require("./my-items-faults.cjs").FAULTS[+process.env.FAULT] : null;
const on = (k) => !process.env.PART || process.env.PART.includes(String(k));   // PART=34 runs parts 3 and 4 only
const WHERE = process.env.BROWSER || "chromium";   // Firefox has no phone mode in Playwright: there it is the size and touch only
const TYPE = { ".json": "application/json", ".html": "text/html", ".css": "text/css", ".js": "application/javascript", ".png": "image/png" };
let fails = 0, n = 0; const ok = (name, c, x) => { n++; console.log((c ? "ok   " : "FAIL ") + name + (c ? "" : " | " + JSON.stringify(x))); if (!c) { fails++; if (FAULT) process.exit(1); } };   // with a fault planted the first named check that notices ends the run
const KN = "Steely Throwing Knives", WG = "Work Gloves", PE = "Power Elixir", GS = "Gloves Attack Scroll: Intermediate", T = Date.parse("2026-12-15T04:00:00Z"), DAY = 864e5, near = (a, b) => Math.abs(a - b) <= Math.max(1, Math.abs(b) * 0.006);
// "13.9M" as a number
const val = (s) => { const m = /([\u2212-]?)\s*([\d.,]+)\s*([KMB]?)/.exec(s || ""); return m ? (m[1] ? -1 : 1) * parseFloat(m[2].replace(/,/g, "")) * ({ K: 1e3, M: 1e6, B: 1e9 }[m[3]] || 1) : NaN; };

(async () => {
  const b = fx.attach(await pw[WHERE].launch(process.env.BROWSER_EXE ? { executablePath: process.env.BROWSER_EXE } : {})), sent = [];
  async function open(o = {}) {
    const phone = o.phone, c = await b.newContext({ viewport: phone ? o.land ? { width: 844, height: 390 } : { width: 390, height: 844 } : { width: 1280, height: 900 }, hasTouch: !!phone, ...(WHERE === "firefox" ? {} : { isMobile: !!phone }), reducedMotion: "reduce" });
    await c.route(/^https:\/\/maplefm\.gg\/(\?[^#]*)?$|^https:\/\/maplefm\.gg\/(assets\/|data\/)/, (r) => {
      const u = new URL(r.request().url()), f = path.join(R, u.pathname === "/" ? "index.html" : u.pathname); if (!fs.existsSync(f) || (o.no && u.pathname.endsWith(o.no))) return r.fulfill({ status: 404, body: "" });
      let body = fs.readFileSync(f); if (FAULT && u.pathname.endsWith(FAULT.file || "/my-items.js")) { const t = body.toString("utf8"); if (t.split(FAULT.from).length !== 2) { console.log("FAULT-NOT-PLANTED"); process.exit(3); } body = t.replace(FAULT.from, () => FAULT.to); }
      if (o.stall && u.pathname.endsWith("/my-items.js")) return o.stall.push(() => r.fulfill({ status: 200, contentType: TYPE[".js"], body }).catch(() => 0));
      r.fulfill({ status: 200, contentType: TYPE[path.extname(f)] || "text/plain", body });
    });
    await c.addInitScript((s) => { if (location.protocol !== "https:") return; if (localStorage.getItem("seeded")) return; localStorage.setItem("seeded", "1"); for (const k in s) localStorage.setItem(k, typeof s[k] === "string" ? s[k] : JSON.stringify(s[k])); }, o.seed || {});
    if (o.hurry) await c.addInitScript(() => { const s = window.setTimeout; window.setTimeout = (f, ms, ...a) => s(f, ms === 20000 ? 1200 : ms, ...a); });   // the page's 20 second limit, shortened
    const p = await c.newPage(); p.errs = []; p.on("pageerror", (e) => p.errs.push(e.message)); p.on("request", (r) => { if (r.method() !== "GET") sent.push(r.method() + " " + r.url() + " " + (r.postData() || "").length); });
    await go(p, o.at === undefined ? "#items" : o.at, o.old); return p;
  }
  async function go(p, at, old) { await p.goto("about:blank"); await p.goto("https://maplefm.gg/" + at, { waitUntil: "load" }); await p.waitForFunction(() => window.fmD && window.fmD() && !window.fmD().preview && window.fmD().list.length > 50, null, { timeout: 60000 }); if (!old) await p.waitForSelector('#items-view[data-ready="1"]', { timeout: 15000 }); await p.waitForTimeout(250); }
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
    const note = await p.locator("#mi-un").count() ? (await txt(p, "#mi-un")).match(/\d+/g).reduce((a, z) => a + +z, 0) : 0; if (note !== Object.keys(un).length) bad.push(["not in the total", note, un]);
    const pr = await txt(p, "#mi-profit"); if (S.known ? !near(val(pr), S.real) : !/^–$/.test(pr)) bad.push(["profit", pr, S.real, S.known]);
    const last = await p.evaluate(() => { const s = FMItems.test.series(0); return { n: s.length, last: s[s.length - 1], sum: s.slice(1).reduce((a, e) => a + e[2] + e[3] + (e[4] || 0), 0), first: s[0] }; });
    if (S.held.length && (!last.last || !near(last.last[1], v) && Math.abs(last.last[1] - v) > 2)) bad.push(["graph end", last.last, v]);
    if (last.n > 1 && Math.abs(last.first[1] + last.sum - last.last[1]) > last.n * 3) bad.push(["graph moves don't add up", last]);
    // the reasons shown for the line add up to the change shown, and profit nobody made yet is worked out from known costs only
    const mv = await p.evaluate(() => { const s = FMItems.test.series(30), g = (i) => { const e = document.getElementById(i); return e ? e.innerText : null; }; return { shown: ["mi-mp", "mi-ma", "mi-mo"].map(g), want: s.slice(1).reduce((a, e) => [a[0] + e[2], a[1] + e[3] - (e[5] || 0), a[2] + (e[5] || 0)], [0, 0, 0]), n: s.length }; });
    if (mv.n > 1 && mv.shown[0] !== null && mv.shown.some((t, i) => !near(val(t), mv.want[i]) && Math.abs(val(t) - mv.want[i]) > 1000)) bad.push(["why the line moved", mv]);
    let un0 = 0, unk = 0; for (const t of S.held) { const u = await price(p, t.i, t.x); if (u && t.p != null) { un0 += (u - t.p) * S.left[t.id]; unk++; } } const ur = await txt(p, "#mi-unreal"); if (unk ? !near(val(ur), un0) && Math.abs(val(ur) - un0) > 1000 : ur !== "–") bad.push(["unsold profit", ur, un0, unk]);
    const tabs = await p.evaluate(() => { const g = FMItems.test.groups(); return ["hold", "list", "sold"].map((t) => [+document.querySelector(`.mi [data-tab="${t}"] small`).textContent.replace(/,/g, ""), g[t].length]); }); if (tabs.some((t) => t[0] !== t[1])) bad.push(["the count on a tab", tabs]);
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
  const sheet = (p) => p.locator(".mi.veil .m-sheet"), said = async (p) => ((await sheet(p).count()) ? sheet(p).innerText() : ""), esc = async (p) => { while (await sheet(p).count()) { await p.keyboard.press("Escape"); await p.waitForTimeout(60); } };
  const pick = (p, name) => p.evaluate((n) => { const r = [...document.querySelectorAll(".mi .m-card > .row")].find((r) => r.querySelector(".n b").textContent.indexOf(n) >= 0); r.click(); }, name);
  const has = async (p, s, re) => re.test(await p.locator(s).first().innerText());

  // 1. adding by typing: the owner's Steely test, and every quantity as typed
  if (on(1)) {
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
    await type(p, "10 att work gloves"); await p.waitForTimeout(250); ok("stats not given are left empty, never filled in", (await p.inputValue("#mi-xATT")) === "10" && (await p.inputValue("#mi-xCRIT")) === "" && (await p.inputValue("#mi-xSLOTS")) === "");
    await p.click("#mi-save"); ok("  a base stat left empty is asked for", /Fill in Crit/.test(await said(p)) && (await saved(p)).length === 1); await p.click("#mi-xb"); ok("  the player can say it is the same as base", (await p.inputValue("#mi-xCRIT")) === "1" && (await p.inputValue("#mi-xSLOTS")) === ""); await p.click("#mi-save");
    ok("slots left are never guessed", /How many slots/.test(await said(p)) && (await saved(p)).length === 1); await p.fill("#mi-xSLOTS", "9"); await p.click("#mi-save"); ok("  nor more than the item has", /5 slots at most/.test(await said(p))); await p.fill("#mi-xSLOTS", "0"); await p.click("#mi-save"); await p.waitForTimeout(120);
    const wg = (await saved(p)).find((t) => t.i === WG); ok("10 ATT Work Gloves are saved with those stats", wg && wg.x.ATT === 10 && wg.x.SLOTS === 0 && wg.x.CRIT === 1 && wg.q === 1 && wg.p === null, wg); await agrees(p, "with equipment");
    await type(p, "work gloves"); await p.waitForTimeout(200); await p.click("#mi-save"); await p.waitForTimeout(120); ok("gloves can be added without stats, and then have no price", (await saved(p)).filter((t) => t.i === WG && !t.x).length === 1 && /1 item needs stats/.test(await txt(p, "#mi-un"))); await agrees(p, "with gloves nobody described"); await undo(p);
    await type(p, "clean steel slain"); await p.waitForTimeout(200); ok('"clean" fills the slots, not the ATT', (await p.inputValue("#mi-xSLOTS")) === "7" && (await p.inputValue("#mi-xATT")) === ""); await esc(p);
    await go(p, "#items"); ok("a refresh keeps it all", (await saved(p)).length === 2); await agrees(p, "after a refresh"); ok("no script errors", !p.errs.length, p.errs); await p.context().close();
  }

  // 2. purchases, part sales, listing, editing, undo
  const SEED = () => ({ "fm-trades": [{ id: "a1", i: KN, side: "buy", q: 9, p: null, t: T - 6 * DAY, w: "Windia" }, { id: "a2", i: KN, side: "buy", q: 2, p: 9.8e6, t: T - 2 * DAY, w: "Windia" }, { id: "b1", i: WG, side: "buy", q: 1, p: 9e6, t: T - 5 * DAY, w: "Windia", x: { ATT: 8, CRIT: 2, SLOTS: 0 } }, { id: "b2", i: WG, side: "buy", q: 1, p: null, t: T - DAY, w: "Windia" },
    { id: "c1", i: PE, side: "buy", q: 300, p: 2000, t: T - 4 * DAY, w: "Windia" }, { id: "c2", i: PE, side: "sell", q: 100, p: 2500, t: T - DAY, w: "Windia" }, { id: "z1", i: KN, side: "buy", q: 50, p: 1e6, t: T - DAY, w: "Zenith" }] });
  if (on(2)) {
    const p = await open({ seed: SEED() }), all = async () => JSON.stringify((await saved(p)).sort((a, z) => (a.id < z.id ? -1 : 1))); await agrees(p, "a full list");
    ok("Zenith's sets are not in Windia's", !(await p.evaluate(() => FMItems.test.groups().hold.some((g) => g.n === "Steely Throwing Knives" && g.q !== 11))));
    ok("every profit says before fees", await p.evaluate(() => { const t = document.getElementById("items-view").innerText; return /Before fees\. Only items with a cost count/.test(t) && /Profit before fees/.test(t); }));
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
  if (on(3)) {
    const p = await open({ seed: { "fm-trades": SEED()["fm-trades"].concat({ id: "gs", i: GS, side: "buy", q: 5, p: null, t: T - DAY, w: "Windia" }) } }), r = await p.evaluate(() => { const b = window.fmD().byName, bad = [], c = { n: 0, q: 0, pat: 0 }; Object.keys(b).forEach((n) => { const r = FMItems.test.price(n, null); if (!r || !r.typ) return; c.n++; if (r.quick != null) c.q++; if (r.pat) c.pat++; if ((r.quick != null && !(r.quick > 0 && r.quick <= r.typ)) || (r.pat && !(r.pat > r.typ)) || (r.pat && r.n < 8) || (r.quick != null && r.quick < r.typ && r.n < 3)) bad.push([n, r.quick, r.typ, r.pat, r.n]); }); return { bad, c }; });
    ok(`Quick is never above Typical, Patient never below, and neither without the sales for it (${r.c.n} items, ${r.c.q} with Quick, ${r.c.pat} with Patient)`, !r.bad.length && r.c.n > 200 && r.c.pat > 20, r);
    await pick(p, "Steely"); const s = await txt(p, "#mi-side"); ok("three ways to sell, and the cheapest shop as a fact beside them", (await p.locator("#mi-side [data-px]").count()) === 3 && /\d shops? asks? less than this|You would be the cheapest|Cheapest shop now/.test(s) && !/first in line/i.test(s), s);
    // a price above a shop that is open now says so, for each of the three, and with the number of shops
    { const bad = []; for (const n of [KN, PE, GS]) { await pick(p, n === KN ? "Steely" : n === PE ? PE : "Gloves Attack"); const low = await p.evaluate((n) => FMItems.test.price(n).low.map((l) => l.u), n); for (const k of ["quick", "typ", "pat"]) { const b = p.locator(`#mi-side [data-px="${k}"]`); if (!(await b.count()) || (await b.isDisabled())) continue; const v = +(await b.getAttribute("data-v")); await b.click(); const t = await txt(p, "#mi-shops"), less = low.filter((u) => u < v).length; if (less ? !new RegExp("^" + less + " shops? asks? less than this").test(t) : low.length && !/You would be the cheapest/.test(t)) bad.push([n, k, v, less, t]); } } ok("a price some shop undercuts says so, whichever of the three it is", !bad.length, bad); await pick(p, "Steely"); }
    ok("no odds, no times, no promise", !/chance|likely|within \d|days to sell|guarante/i.test(s) && /not a promise/.test(await p.locator("#mi-side .m-why").textContent()), s);
    { const r = await p.evaluate(() => [...document.querySelectorAll(".mi .m-card > .row")].map((r) => { const n = r.dataset.k.split("|")[1], i = fmD().byName[n], t = (r.querySelector(".v").innerText.match(/([▲▼]) (\d+)% (\w+)/) || []).slice(1).join(" "); if (!i || i.equip || i.kind !== "sale") return [n, t, ""]; const k = i.mv[2] != null ? 2 : i.mv[1] != null ? 1 : i.mv[0] != null ? 0 : -1, v = k < 0 ? 0 : i.mv[k]; return [n, t, Math.abs(v) < 0.01 ? "" : (v > 0 ? "▲ " : "▼ ") + Math.round(Math.abs(v) * 100) + " " + ["24h", "3d", "7d"][k]]; })); ok("each row says how the price moved and over how long, as the board has it; no figure where the board has none", r.some((z) => z[2]) && r.every((z) => z[1] === z[2]), r); }
    await p.fill("#mi-ask", "10m"); ok("the price typed sets what all 11 bring, and the profit on the 2 with a cost", near(val(await txt(p, "#mi-get")), 110e6) && near(val(await txt(p, "#mi-gain")), 4e5), [await txt(p, "#mi-get"), await txt(p, "#mi-gain")]);
    await pick(p, WG); await p.waitForTimeout(80); const e = await p.evaluate(() => [...document.querySelectorAll(".mi .m-card > .row")].filter((r) => /Work Gloves/.test(r.textContent)).map((r) => r.querySelector(".v").innerText)); ok("gloves without stats have no price", e.includes("Add stats"), e); await p.context().close();
  }

  // 4. what was there before: the sell list, older entries, links, a full browser
  if (on(4)) {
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
  if (on(5)) {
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

  // 6. the owner's sums (Dec 22 2026): more of what is already held, for every kind of item, and Undo. Items put in are never
  // a gain, items sold or taken out are never a loss, and copies with different stats never become one
  if (on(6)) {
    const TB = "Tobi Throwing Stars", D6 = T - 6 * DAY, x8 = { ATT: 8, CRIT: 1, SLOTS: 0 }, e = (id, i, q, pr, x) => Object.assign({ id, i, side: "buy", q, p: pr, t: D6, w: "Windia" }, x ? { x } : {});
    const p = await open({ seed: { "fm-trades": [e("k", KN, 11, 9e6)] } }), snap = () => p.evaluate(() => { const g = FMItems.test.groups(), s = FMItems.test.series(0); return { q: g.hold.map((h) => [h.n, h.q]), rows: document.querySelectorAll(".mi .m-card > .row").length, tab: +document.querySelector('.mi [data-tab="hold"] small').textContent, worth: document.getElementById("mi-worth").textContent, profit: document.getElementById("mi-profit").textContent, days: s.length, last: s[s.length - 1], prices: (document.getElementById("mi-mp") || {}).textContent, list: localStorage.getItem("fm-trades") }; });
    const u = await price(p, KN), a = await snap(); await type(p, "11 steely"); const z = await snap();
    ok("11 Steely added to 11: 22 sets in one row, still 1 item held", JSON.stringify(z.q) === JSON.stringify([[KN, 22]]) && z.rows === 1 && z.tab === 1 && a.tab === 1 && /22 sets/.test(await txt(p, ".mi .m-card > .row")), z); ok("  the message says how many there are now", /11 sets of Steely Throwing Knives added\. You have 22 now/.test(await txt(p, ".mi.toast")), await txt(p, ".mi.toast"));
    ok("  the total doubles", near(val(z.worth), 22 * u) && near(val(a.worth), 11 * u), [a.worth, z.worth, u]); ok("  the graph calls it items added, not a price change", a.days > 1 && z.last[3] - a.last[3] === Math.round(22 * u) - Math.round(11 * u) && z.last[2] === a.last[2] && z.prices === a.prices, [a.last, z.last]); ok("  and it is no profit", z.profit === a.profit && z.profit === "–", [a.profit, z.profit]);
    const cost = await txt(p, "#mi-side"); ok("  the first 11 keep their cost, the new ones have none", /11 · paid 9M each/.test(cost) && /11 · cost not set/.test(cost) && /on the 11 with a cost/.test(cost), cost); await agrees(p, "11 + 11"); await undo(p); const b2 = await snap(); ok("  Undo puts back the list, the total, the count and the graph", ["list", "worth", "tab", "rows", "profit", "prices"].every((k) => b2[k] === a[k]) && JSON.stringify(b2.last) === JSON.stringify(a.last), [a, b2]);
    await p.context().close();
    for (const [name, i, words, add] of [["consumables", PE, "200 power elixir", 200], ["scrolls", GS, "3 gloves attack scroll: intermediate", 3], ["throwing stars", TB, "4 tobi", 4]]) {
      const c = await open({ seed: { "fm-trades": [e("c", i, 300, 1000)] } }), v = await price(c, i), was = await saved(c), last = () => c.evaluate(() => FMItems.test.series(0).slice(-1)[0]), l0 = await last(); await type(c, words); let L = await saved(c), G = await c.evaluate(() => FMItems.test.groups().hold.map((g) => g.q)), l1 = await last();
      ok(`${name}: ${add} more joins the 300`, G.length === 1 && G[0] === 300 + add && near(val(await txt(c, "#mi-worth")), v * (300 + add)) && l1[2] === l0[2] && near(l1[3] - l0[3], v * add), [G, l0, l1]); await agrees(c, name); await undo(c); ok("  Undo", JSON.stringify(await saved(c)) === JSON.stringify(was));
      // some of a stack: what is left, what it made, and the line says sold or removed
      await pick(c, await c.evaluate(() => document.querySelector(".mi .m-card > .row .n b").textContent)); await c.click('#mi-side [data-do="sold"]'); await c.fill("#mi-sq", "120"); await c.fill("#mi-sp", "2500"); await c.click("#mi-ss"); await c.waitForTimeout(100); L = await saved(c); l1 = await last(); const S = sums(L);
      ok(`  120 of 300 sold: 180 left, 180,000 made, and it went out of the line without counting as a price fall`, S.left.c === 180 && S.real === 180000 && l1[5] < 0 && l1[5] === l1[3] && Math.abs(l1[2] - l0[2] * 0.6) <= 2 && Math.abs(l1[1] - l0[1] - (l1[2] - l0[2]) - l1[5]) <= 3, [S, l0, l1]); await agrees(c, `${name}, part sold`); await undo(c); ok("  Undo", JSON.stringify(await saved(c)) === JSON.stringify(was)); await c.context().close();
    }
    // equipment: one row only for copies that are the same in every stat and in slots left
    const g = await open({ seed: { "fm-trades": [e("w1", WG, 1, 4e6, x8), e("w2", WG, 1, null, Object.assign({}, x8, { SLOTS: 1 })), e("w3", WG, 1, null, Object.assign({}, x8, { CRIT: 2 })), e("w4", WG, 1, null), e("w5", WG, 1, null), e("w6", WG, 1, null, { ATT: 8, SLOTS: 0 })] } }), rows = () => g.evaluate(() => FMItems.test.groups().hold.map((h) => [h.x ? JSON.stringify(h.x) : "none", h.q, h.v])), before = await rows();
    ok("gloves that differ in one stat, in slots, or in what is known stay apart", before.length === 6 && before.every((r) => r[1] === 1), before); ok("  and one with a stat missing has no price, not the price of one at base", before.filter((r) => r[0] === "none" || !/CRIT/.test(r[0])).every((r) => r[2] === null) && /3 items need stats/.test(await txt(g, "#mi-un")), before);
    { const full = { ATT: 52, SPEED: 15, SLOTS: 7 }, a = await price(g, "Red Whip", full), z = await g.evaluate(() => [FMItems.test.price("Red Whip", { ATT: 52, SLOTS: 7 }), FMItems.test.price("Red Whip", { ATT: 52, SPEED: 15 })]); ok("  a Red Whip whose speed or slots were not given has no price; with both it has one", a > 0 && z[0] === null && z[1] === null, [a, z]); }
    await type(g, "8 att 1 crit 0 slots work gloves"); await g.waitForTimeout(250); await g.click("#mi-save"); await g.waitForTimeout(120); const after = await rows(); ok("  the same gloves again join the row they match", after.length === 6 && after.filter((r) => r[1] === 2).length === 1 && JSON.parse(after.find((r) => r[1] === 2)[0]).CRIT === 1 && /You have 2 now/.test(await txt(g, ".mi.toast")), after); await agrees(g, "gloves"); await undo(g); ok("  Undo", JSON.stringify(await rows()) === JSON.stringify(before)); await g.context().close();
    // the graph hides and stays hidden; the value stays
    const h = await open({ seed: SEED() }); await h.click('[data-act="graph"]'); ok("the graph can be hidden, the value stays", (await h.locator("#mi-ch").count()) === 0 && val(await txt(h, "#mi-worth")) > 0); await go(h, "#items"); ok("  also after a refresh", (await h.locator("#mi-ch").count()) === 0); await agrees(h, "with the graph hidden"); await h.click('[data-act="graph"]'); ok("  and comes back", (await h.locator("#mi-ch svg").count()) === 1); await h.click("#mi-un"); await h.waitForTimeout(100); ok("the note on items without a price opens the first of them", /Work Gloves/.test(await txt(h, "#mi-side"))); await h.context().close();
  }

  // 7. nothing about reading screenshots is in this release: no words, no way in, no files
  if (on(7)) {
    const p = await open({ seed: SEED() }), seen = []; const look = async () => seen.push(await p.evaluate(() => document.getElementById("items-view").innerText + " " + [...document.querySelectorAll(".mi.veil")].map((v) => v.innerText).join(" ") + " " + [...document.querySelectorAll("#items-view input, .mi.veil input")].map((i) => i.type + " " + i.placeholder).join(" "))); await look(); await type(p, "10 att work gloves"); await p.waitForTimeout(250); await look(); await esc(p); await p.click('[data-act="game"]'); await look(); await esc(p);
    ok("no word and no button about scanning a picture", !seen.some((t) => /screenshot|picture|scan inventory|\bfile\b/i.test(t)), seen.map((t) => (t.match(/.{20}(screenshot|picture|scan inventory|\bfile\b).{20}/i) || [""])[0]));
    ok("  and no reader among the site's files", !fs.readdirSync(path.join(R, "assets")).some((f) => /^inv-|items-scan/.test(f)) && !/createImageBitmap|ItemRead|type="file"/.test(fs.readFileSync(path.join(R, "assets/my-items.js"), "utf8"))); await p.context().close();
  }

  // 8. on a phone: everything on the screen, big enough to tap, nothing sideways
  if (on(8)) for (const land of [false, true]) {
    const p = await open({ phone: 1, land, seed: Object.assign(SEED(), { "fm-watch": { "Tobi Throwing Stars": { t: 1 } } }) }), who = land ? "phone sideways" : "phone", fit = async (name) => { const r = await p.evaluate((w) => { const v = document.querySelector(".mi.veil .m-sheet") || document.getElementById("items-view"), bad = [];   /* w is the phone's own width: a page that is too wide makes innerWidth grow with it */ [...v.querySelectorAll("button,input,summary,select")].filter((e) => e.offsetParent).forEach((e) => { const b = e.getBoundingClientRect(); if (b.right > w + 1 || b.left < -1 || b.height < 43.5 || b.width < 43.5) bad.push([(e.textContent || e.id).trim().slice(0, 24), Math.round(b.left), Math.round(b.width), Math.round(b.height)]); if (e.scrollWidth > e.clientWidth + 2 && e.tagName === "BUTTON") bad.push(["clipped", e.textContent.slice(0, 30)]); }); return { bad, side: Math.max(document.documentElement.scrollWidth, innerWidth) - w }; }, p.viewportSize().width); ok(`${who}: ${name} fits, and every control is at least 44 px`, !r.bad.length && r.side <= 0, r); };
    await fit("the page"); await pick(p, "Steely"); await fit("one item"); await p.click('.mi.veil [data-do="sold"]'); await fit("Sold"); await esc(p); await p.click('[data-act="game"]'); await fit("Items hovered in the game"); await esc(p); await p.fill("#mi-q", "11 steely"); await fit("the suggestions"); await p.keyboard.press("Enter"); await p.waitForTimeout(100); ok(`${who}: "11 steely" and Enter adds 11 more`, (await saved(p)).filter((t) => t.i === KN && t.w === "Windia").reduce((a, t) => a + t.q, 0) === 22);
    await type(p, "10 att work gloves"); await p.waitForTimeout(250); await fit("the stats"); await esc(p); await p.evaluate(() => { document.getElementById("mi-watch").open = true; }); await p.waitForTimeout(150); await fit("the watch list"); ok(`${who}: the watch list has the starred item and its alert price, not what is held again`, (await p.locator("#watch-rows tr").count()) === 1 && (await p.locator("#watch-rows .under-in").isVisible())); ok(`${who}: no script errors`, !p.errs.length, p.errs); await p.context().close();
  }
  // 9. the Back button closes what is open and stays on the page; a slow download says so, and one that stops gives the old pages
  if (on(9)) {
    const p = await open({ phone: 1, seed: SEED() }), at = () => p.evaluate(() => [location.hash, !document.getElementById("items-view").hidden, document.querySelectorAll(".mi.veil").length]).catch(() => "left the page"), back = async () => { await p.evaluate(() => history.back()).catch(() => 0); await p.waitForTimeout(250); };
    await pick(p, "Steely"); await p.waitForTimeout(100); const h1 = await p.evaluate(() => history.length); await back(); ok("Back closes an open item and stays on My Items", JSON.stringify(await at()) === '["#items",true,0]', await at());
    for (let k = 0; k < 3; k++) { await pick(p, "Steely"); await p.waitForTimeout(80); await esc(p); await p.waitForTimeout(150); } ok("  opening and closing leaves nothing behind in the history", (await p.evaluate(() => history.length)) === h1 && !(await p.evaluate(() => history.state && history.state.fmitems)), await p.evaluate(() => [history.length, history.state]));
    await pick(p, "Steely"); await p.click('.mi.veil [data-do="sold"]'); await p.waitForTimeout(100); await back(); ok("  also from the second window, with nothing saved", JSON.stringify(await at()) === '["#items",true,0]' && JSON.stringify(await saved(p)) === JSON.stringify(SEED()["fm-trades"]), await at()); ok("no script errors", !p.errs.length, p.errs); await p.context().close();
    const st = [], q = await open({ stall: st, at: "", old: 1, seed: SEED(), hurry: 1 }); await q.evaluate(() => document.getElementById("tab-items").click()); ok("while the page is on its way it says so", /Opening My Items/.test(await txt(q, "#items-view"))); await q.waitForTimeout(1500);
    ok("  a download that stops gives the old list", await q.evaluate(() => document.getElementById("items-view").hidden && document.getElementById("pos-view").offsetParent !== null)); st.forEach((f) => f()); await q.waitForTimeout(500);
    ok("  and one that arrives after that starts nothing and changes nothing", await q.evaluate(() => document.getElementById("items-view").hidden) && JSON.stringify(await saved(q)) === JSON.stringify(SEED()["fm-trades"]), await saved(q)); await q.context().close();
  }
  await b.close(); console.log(fails ? `${fails} of ${n} checks failed` : `all ${n} checks passed`); process.exit(fails ? 1 : 0);
})().catch((e) => { console.log("CRASH " + (e.stack || e)); process.exit(2); });

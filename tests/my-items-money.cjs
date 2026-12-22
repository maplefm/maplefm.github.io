// My Items: which purchase a sale takes its cost from, what an unknown cost does, and what Undo puts back (Dec 22 2026).
// Two kinds of check, both through the page's own code on made-up items:
//   A. a few written-out cases with the sums done by hand;
//   B. thousands of made-up changes in a row (buy at a known or unknown cost, sell part, list part, correct a cost or a stat,
//      remove, undo, refresh, stay away for days, prices moving), each compared with a second, separate bookkeeping written
//      only here. The two must agree on every quantity, cost, profit and value, and the line must add up over every period.
//   FIXTURE=market-a NODE_PATH=$(npm root -g) node tests/my-items-money.cjs        RUNS=600 for more histories, SEED=7 for others
const pw = require("playwright"), fx = require("./fixture.cjs"), fs = require("fs"), path = require("path"), R = path.join(__dirname, "..");
if (fx.mode !== "replay") { console.log("FAIL my-items-money needs FIXTURE=<pack>"); process.exit(1); }
const FAULT = process.env.FAULT ? require("./my-items-faults.cjs").FAULTS[+process.env.FAULT] : null;
const TYPE = { ".json": "application/json", ".html": "text/html", ".css": "text/css", ".js": "application/javascript", ".png": "image/png" };
let fails = 0, n = 0; const ok = (name, c, x) => { n++; console.log((c ? "ok   " : "FAIL ") + name + (c ? "" : " | " + JSON.stringify(x))); if (!c) { fails++; if (FAULT) process.exit(1); } };
const KN = "Steely Throwing Knives", T = Date.parse("2026-12-15T04:00:00Z"), DAY = 864e5;

(async () => {
  const b = fx.attach(await pw[process.env.BROWSER || "chromium"].launch(process.env.BROWSER_EXE ? { executablePath: process.env.BROWSER_EXE } : {}));
  async function open(trades) {
    const c = await b.newContext({ viewport: { width: 1280, height: 900 }, reducedMotion: "reduce" });
    await c.route(/^https:\/\/maplefm\.gg\/(\?[^#]*)?$|^https:\/\/maplefm\.gg\/(assets\/|data\/)/, (r) => {
      const u = new URL(r.request().url()), f = path.join(R, u.pathname === "/" ? "index.html" : u.pathname); if (!fs.existsSync(f)) return r.fulfill({ status: 404, body: "" });
      let body = fs.readFileSync(f); if (FAULT && u.pathname.endsWith(FAULT.file || "/my-items.js")) { const t = body.toString("utf8"); if (t.split(FAULT.from).length !== 2) { console.log("FAULT-NOT-PLANTED"); process.exit(3); } body = t.replace(FAULT.from, () => FAULT.to); }
      r.fulfill({ status: 200, contentType: TYPE[path.extname(f)] || "text/plain", body });
    });
    await c.addInitScript((s) => { if (location.protocol !== "https:" || localStorage.getItem("seeded")) return; localStorage.setItem("seeded", "1"); localStorage.setItem("fm-trades", JSON.stringify(s)); }, trades || []);
    const p = await c.newPage(); p.errs = []; p.on("pageerror", (e) => p.errs.push(e.message)); await go(p); return p;
  }
  async function go(p) { await p.goto("about:blank"); await p.goto("https://maplefm.gg/#items", { waitUntil: "load", timeout: 60000 }); await p.waitForSelector('#items-view[data-ready="1"]', { timeout: 60000 }); await p.waitForTimeout(250); }
  const saved = (p) => p.evaluate(() => JSON.parse(localStorage.getItem("fm-trades") || "[]")), txt = (p, s) => p.locator(s).first().innerText().then((t) => t.replace(/\s+/g, " ").trim());
  const state = (p) => p.evaluate(() => { const t = FMItems.test, G = t.groups(), z = t.totals(G); return { list: JSON.parse(localStorage.getItem("fm-trades")).map((x) => JSON.stringify(x)), worth: z.v, cost: z.cost, real: z.real, gain: z.gain, known: z.known, line: JSON.parse(localStorage.getItem("fm-worth")).Windia.d, seen: document.getElementById("items-view").innerText.replace(/Undo last change/, "").replace(/\s+/g, " ") }; });
  const pick = (p, name) => p.evaluate((n) => [...document.querySelectorAll(".mi .m-card > .row")].find((r) => r.querySelector(".n b").textContent.indexOf(n) >= 0).click(), name);
  const buys = () => [{ id: "a", i: KN, side: "buy", q: 5, p: 10e6, t: T - 9 * DAY, w: "Windia" }, { id: "b", i: KN, side: "buy", q: 4, p: null, t: T - 6 * DAY, w: "Windia" }, { id: "c", i: KN, side: "buy", q: 3, p: 14e6, t: T - 3 * DAY, w: "Windia" }];
  const of = (L) => { const s = L.filter((t) => t.side === "sell"); return s.length ? s[s.length - 1].of : null; };

  // A. three purchases: 5 at 10M, 4 with no cost, 3 at 14M. Sold in parts at 20M each
  {
    const p = await open(buys()); await pick(p, "Steely");
    const sell = async (q) => { await p.click('[data-act="sale"]'); ok(`sell ${q}: with one kind of item the sale opens straight on it`, /Record your sale/.test(await txt(p, ".mi.veil h2")) && (await p.locator("#mi-sq").count()) === 1); await p.fill("#mi-sq", String(q)); await p.fill("#mi-sp", "20m"); const said = await txt(p, "#mi-sg"); await p.click("#mi-ss"); await p.waitForTimeout(80); return said; };
    const s1 = await sell(3); let S = await state(p);
    ok("3 sold: all from the oldest, 3 x (20M - 10M) = 30M", JSON.stringify(of(await saved(p))) === '[["a",3]]' && S.real === 30e6 && /paid 10M each/.test(s1) && /\+30M/.test(s1), [of(await saved(p)), S.real, s1]);
    const mid = S, s2 = await sell(5); S = await state(p);
    ok("5 more: the last 2 at 10M, then 3 with no cost. Profit counts the 2 only: +20M, 50M in all", JSON.stringify(of(await saved(p))) === '[["a",2],["b",3]]' && S.real === 50e6 && /Oldest first: 2 at 10M, 3 with no cost/.test(s2) && /\+20M/.test(s2), [of(await saved(p)), S.real, s2]);
    await p.click('[data-tab="sold"]'); const row = await txt(p, ".mi .m-card > .row"); ok("  the sale in the list says its profit covers 2 of the 5", /100M/.test(row) && /\+20M on 2 of 5/.test(row), row); await p.click('[data-tab="hold"]');
    await go(p); ok("after a refresh the last change can still be undone", (await p.locator('[data-act="undo"]').count()) === 1); await p.click('[data-act="undo"]'); await p.waitForTimeout(120); const back = await state(p);
    ok("Undo after a refresh: the list, the costs, the profit, the value and the line are what they were", JSON.stringify(back.list) === JSON.stringify(mid.list) && ["worth", "cost", "real", "gain", "known"].every((k) => back[k] === mid[k]) && JSON.stringify(back.line) === JSON.stringify(mid.line) && back.seen === mid.seen, [back, mid]);
    ok("  and there is nothing left to undo", (await p.locator('[data-act="undo"]').count()) === 0);
    await go(p); ok("  still so after another refresh", JSON.stringify((await state(p)).list) === JSON.stringify(mid.list));
    // somebody else's change to the same entry stands: Undo does not write over it, and says so
    await sell(1); await p.evaluate(() => { const H = FMItems.test.host(), L = JSON.parse(JSON.stringify(H.trades())); L.forEach((t) => { if (t.side === "sell" && t.q === 1) t.p = 21e6; }); H.save(L); FMItems.render(); }); const L21 = await saved(p); await p.click('[data-act="undo"]'); await p.waitForTimeout(80);
    ok("a sale corrected elsewhere since is not undone, and the page says so", JSON.stringify(await saved(p)) === JSON.stringify(L21) && /Not undone\. It has changed since/.test(await txt(p, ".mi.toast")), [L21, await saved(p)]); await p.evaluate(() => { const H = FMItems.test.host(); H.save(H.trades().filter((t) => !(t.side === "sell" && t.q === 1))); FMItems.render(); });
    // only copies with no cost: no profit at all, not 0 and not the whole price
    const u = await open([{ id: "n", i: KN, side: "buy", q: 4, p: null, t: T - DAY, w: "Windia" }]); await u.click('[data-act="sale"]'); await u.fill("#mi-sq", "2"); await u.fill("#mi-sp", "20m"); const su = await txt(u, "#mi-sg"); await u.click("#mi-ss"); await u.waitForTimeout(80); await u.click('[data-tab="sold"]'); await u.locator(".mi .m-card > .row").first().click(); await u.waitForTimeout(80);
    const side = await txt(u, "#mi-side"), all = await txt(u, "#items-view"); ok("no cost at all: every place says the cost is not set, no profit appears anywhere", /cost not set/.test(su) && /cost not set/.test(side) && !/Profit made \+|\+40M|\+20M/.test(all) && (await u.locator("#mi-profit").count()) === 0, [su, side]);
    // the cost given afterwards, on the sale itself
    await u.click("#mi-side [data-cost]"); await u.fill("#mi-c", "15m"); await u.click("#mi-save"); await u.waitForTimeout(80); const ST = await state(u); ok("the cost added on the sale: 2 x (20M - 15M) = 10M, and the 2 still held have it too", ST.real === 10e6 && ST.known === 2 && ST.cost === 30e6, ST); ok("  no script errors", !u.errs.length, u.errs); await u.context().close();
    // a sale of something never entered can be given a cost as well, and nothing is held afterwards
    const v = await open([{ id: "s", i: KN, side: "sell", q: 3, p: 20e6, t: T - DAY, w: "Windia" }]); await v.click('[data-tab="sold"]'); await v.locator(".mi .m-card > .row").first().click(); await v.click("#mi-side [data-cost]"); await v.fill("#mi-c", "12m"); await v.click("#mi-save"); await v.waitForTimeout(80); const V = await state(v), LV = await saved(v);
    ok("a sale with no purchase behind it: the cost makes the profit, 3 x 8M, and holds nothing", V.real === 24e6 && V.known === 0 && V.worth === 0 && LV.length === 2, [V, LV]); await v.click('[data-act="undo"]'); await v.waitForTimeout(80); ok("  and Undo takes both back", JSON.stringify(await saved(v)) === JSON.stringify([{ id: "s", i: KN, side: "sell", q: 3, p: 20e6, t: T - DAY, w: "Windia" }]), await saved(v)); await v.context().close();
    // a purchase added later with an older date does not change what a sale already cost
    await p.evaluate(() => FMItems.test.change("x", (L) => FMItems.test.ops.add(L, { n: "Steely Throwing Knives", q: 9, p: 1e6, t: Date.parse("2026-11-20T12:00:00Z") }))); ok("a purchase entered later with an older date leaves earlier profits alone", (await state(p)).real === 30e6, await state(p)); ok("  no script errors", !p.errs.length, p.errs); await p.context().close();
  }

  // B. made-up histories against a second bookkeeping
  {
    const p = await open([]), runs = +process.env.RUNS || 250;
    const r = await p.evaluate(({ runs, seed0, DAY, T }) => {
      const H = FMItems.test.host(), t = FMItems.test, real = Date.now, bad = [], did = {}, J = JSON.stringify; let NOW = T, seed = seed0, steps = 0, undos = 0, days = 0, visits = 0, periods = 0, PAST = 0;
      const rnd = () => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed / 0x7fffffff; }, int = (a, z) => a + Math.floor(rnd() * (z - a + 1)), one = (a) => a[int(0, a.length - 1)];
      const S = "Steely Throwing Knives", P = "Power Elixir", G = "Work Gloves", key = (i, x) => i + "|" + (x ? t.xkey(x) : ""), PR = {};
      const h = Object.assign({}, H, { on: () => false, ready: () => true, price: (i, x) => { const v = PR[key(i, x)]; return v ? { typ: v, quick: v, pat: v, n: 5, low: [], basis: "sold", chg: null } : { typ: null, low: [], n: 0 }; }, past: (i, x) => { const o = {}; if (PAST === 2) return o; for (let z = 0; z < 14; z++) { const a = NOW - z * DAY, d = Math.floor(a / DAY); if (PAST === 1 && (d + i.length) % 5 === 0) continue; o[H.day(a)] = Math.round(1000 + ((d * 7919 + i.length * 104729) % 1000) / 1000 * 2e7); } return o; } });
      Date.now = () => NOW; FMItems.init(h);
      // the second bookkeeping: purchases in order, each sale eats the oldest of what it is sold from
      let lots, sales, fee; const M = () => { const q = {}, o = { real: 0, rk: 0, cost: 0, known: 0, v: 0 }; lots.forEach((l) => { if (!l.left) return; const k = key(l.i, l.x) + (l.i === G && !l.x ? l.id : "") + "|" + (l.ask || 0); q[k] = (q[k] || 0) + l.left; if (l.p != null) { o.cost += l.left * l.p; o.known += l.left; } o.v += (PR[key(l.i, l.x)] || 0) * l.left; }); sales.forEach((s) => { let k = 0, pl = 0; s.from.forEach(([l, n]) => { if (l.p != null) { k += n; pl += (s.p * (1 - fee) - l.p) * n; } }); if (k) { o.rk++; o.real += pl; } }); o.q = q; return o; };
      const close = (a, z) => Math.abs(a - z) <= Math.max(1e-6 * Math.abs(z), 0.01);
      const check = (what, hist) => {
        const E = M(), g = t.groups(), z = t.totals(g), q = {}; g.hold.concat(g.list).forEach((x) => { q[key(x.n, x.x) + (x.n === G && !x.x ? x.lots[0].tr.id : "") + "|" + (x.ask || 0)] = x.q; });
        const ks = Object.keys(E.q).sort(), same = J(ks.map((k) => [k, E.q[k]])) === J(Object.keys(q).sort().map((k) => [k, q[k]]));
        if (!same || !close(z.real, E.real) || z.rk !== E.rk || !close(z.cost, E.cost) || z.known !== E.known || !close(z.v, E.v)) bad.push([what, hist.slice(-6), { want: E, have: { q, real: z.real, rk: z.rk, cost: z.cost, known: z.known, v: z.v } }]);
      };
      const line = (what, hist) => { [7, 30, 90, 0].forEach((d) => { const s = t.series(d); if (s.length < 2) return; periods++; const sum = s.slice(1).reduce((a, e) => a + e[2] + e[3] + e[4], 0), gone = s.slice(1).every((e) => e[5] <= 0 && e[3] - e[5] >= 0); if (s[0][1] + sum !== s[s.length - 1][1] || !gone) bad.push(["the line over " + (d || "all") + " days, " + what, hist.slice(-6), s]); }); };
      // today's added, sold and filled in, worked out here from what was held when the last visit ended
      let base = null; const snap = () => { const o = {}; lots.forEach((l) => { if (!l.left) return; const c = key(l.i, l.x); (o[c] = o[c] || [PR[c] || 0, 0])[1] += l.left; }); return o; };
      const why = (what, hist) => { const W = JSON.parse(localStorage.getItem("fm-worth") || "{}").Windia; if (!base || !W || W.on === H.day(NOW)) return; const now = snap(), e = W.d[W.d.length - 1], w = [0, 0, 0]; Object.keys(Object.assign({}, base, now)).forEach((c) => { const a = base[c] || [0, 0], z = now[c] || [0, 0]; if (a[1] && z[1] && (!a[0] || !z[0])) { w[2] += z[0] * z[1] - a[0] * a[1]; return; } if (z[1] > a[1]) w[0] += (z[1] - a[1]) * z[0]; else w[1] -= (a[1] - z[1]) * a[0]; }); days++; if (Math.abs(e[3] - e[5] - w[0]) > 2 || Math.abs(e[5] - w[1]) > 2 || Math.abs(e[4] - w[2]) > 2) bad.push(["what was added, sold or filled in today, " + what, hist.slice(-6), e, w]); };
      const book = () => J({ Windia: JSON.parse(localStorage.getItem("fm-worth") || "{}").Windia }), whole = () => J([H.trades(), t.totals(t.groups()), book()]);
      for (let run = 0; run < runs && bad.length < 3; run++) {
        lots = []; sales = []; base = null; NOW = T + run * 1e9; const hist = []; PAST = run % 3; localStorage.removeItem("fm-worth"); sessionStorage.removeItem("fm-items-undo"); H.save([]); FMItems.init(h); fee = run % 5 === 0 ? 0.03 : 0; H.fee(fee * 100);
        const xs = [{ ATT: 9, SLOTS: 0 }, { ATT: 12, SLOTS: 1 }]; [[S], [P], [G, xs[0]], [G, xs[1]]].forEach(([i, x]) => { PR[key(i, x)] = rnd() < 0.15 ? 0 : int(1000, 3e7) + (rnd() < 0.3 ? 0.37 : 0); }); PR[key(G)] = 0;
        for (let k = 0; k < 30 && bad.length < 3; k++) {
          steps++; NOW += int(1, 5000); const lotsWas = J(lots), salesWas = sales.map((s) => ({ p: s.p, q: s.q, from: s.from.map(([l, m]) => [l.id, m]) })), was = (FMItems.note(), whole()), held = lots.filter((l) => l.left), act = one(["buy", "buy", "buy", "sell", "sell", "sell", "list", "unlist", "cost", "edit", "remove", "stats", "days", "price", "reload"]); let changed = 0;
          const grp = () => { const g = t.groups(), a = g.hold.concat(g.list); return a.length ? one(a) : null; }, inG = (g) => lots.filter((l) => l.left && l.i === g.n && (l.ask || 0) === (g.ask || 0) && key(l.i, l.x) === key(g.n, g.x) && (l.i !== G || l.x || l.id === g.lots[0].tr.id)).sort((a, z) => a.t - z.t || lots.indexOf(a) - lots.indexOf(z));
          if (act === "buy") { const i = one([S, S, S, P, G]), x = i === G ? one([xs[0], xs[1], null]) : null, l = { id: "L" + run + "_" + k, i, x, q: i === G ? 1 : int(1, 12), p: rnd() < 0.35 ? null : int(1, 2e7), t: rnd() < 0.3 ? NOW - int(1, 20) * DAY : rnd() < 0.2 ? T - DAY : NOW, ask: 0 }; l.left = l.q; lots.push(l); changed = t.change("buy", (L) => t.ops.add(L, { id: l.id, n: i, q: l.q, p: l.p, t: l.t, x: x || undefined })); hist.push(["buy", i, l.q, l.p, l.t]); }
          else if (act === "sell") { const g = grp(); if (!g) continue; const q = int(1, g.q), sp = int(1, 3e7), from = []; let left = q; inG(g).forEach((l) => { const m = Math.min(left, l.left); if (m > 0) { from.push([l, m]); l.left -= m; left -= m; } }); sales.push({ p: sp, q, from }); changed = t.change("sell", (L) => t.ops.sell(L, g, q, sp, rnd() < 0.3 ? NOW - int(1, 5) * DAY : NOW)); hist.push(["sell", g.n, q, sp, from.map(([l, m]) => [l.p, m])]); }
          else if (act === "list") { const g = grp(); if (!g || g.st === "list") continue; const q = int(1, g.q), a = int(1, 9) * 1e6; let left = q, ids = H.trades().map((z) => z.id); const src = inG(g); changed = t.change("list", (L) => t.ops.list(L, g.lots, q, a)); const fresh = H.trades().filter((z) => ids.indexOf(z.id) < 0).map((z) => z.id); src.forEach((l) => { const m = Math.min(left, l.left); if (!m) return; left -= m; if (m === l.left) { l.ask = a; return; } l.left -= m; l.q -= m; lots.push({ id: fresh.shift(), i: l.i, x: l.x, q: m, left: m, p: l.p, t: l.t, ask: a }); }); hist.push(["list", g.n, q, a]); }
          else if (act === "unlist") { const g = grp(); if (!g || g.st !== "list") continue; inG(g).forEach((l) => { l.ask = 0; }); changed = t.change("unlist", (L) => t.ops.unlist(L, g.lots.map((l) => l.tr.id))); hist.push(["unlist", g.n]); }
          else if (act === "cost") { const l = lots.length && one(lots); if (!l) continue; l.p = int(1, 2e7); changed = t.change("cost", (L) => t.ops.cost(L, l.id, l.p)); hist.push(["cost", l.id, l.p]); }
          else if (act === "edit") { const l = held.length && one(held); if (!l) continue; const sold = l.q - l.left; l.left = l.i === G ? l.left : int(1, 15); l.q = l.left + sold; l.p = rnd() < 0.3 ? null : int(1, 2e7); changed = t.change("edit", (L) => t.ops.edit(L, l.id, sold, { q: l.left, p: l.p, t: l.t, x: l.x || undefined })); hist.push(["edit", l.id, l.left, l.p]); }
          else if (act === "remove") { const l = held.length && one(held); if (!l) continue; const sold = l.q - l.left; l.left = 0; l.q = sold; changed = t.change("remove", (L) => t.ops.remove(L, l.id, sold)); if (!sold) lots.splice(lots.indexOf(l), 1); else l.ask = 0; hist.push(["remove", l.id, sold]); }
          else if (act === "stats") { const l = held.filter((z) => z.i === G)[0]; if (!l) continue; l.x = l.x === xs[0] ? xs[1] : xs[0]; changed = t.change("stats", (L) => { L.forEach((z) => { if (z.id === l.id) z.x = l.x; }); }); FMItems.note(); const b4 = JSON.parse(was)[2], dW = JSON.parse(b4).Windia, dN = JSON.parse(book()).Windia; if (dW && dN) { const a = dW.d[dW.d.length - 1], z = dN.d[dN.d.length - 1], old = dW.prev || {}, was1 = Object.keys(old).some((c) => old[c][2] && old[c][2][l.id]); if (was1 && dW.d.length === dN.d.length && z[5] < a[5] - 1) bad.push(["stats put right counted as a sale", a, z]); } base = null; hist.push(["stats", l.id]); }
          else if (act === "days") { base = snap(); NOW += int(1, 12) * DAY; visits++; hist.push(["days"]); }
          else if (act === "price") { const c = one(Object.keys(PR).filter((c) => c !== key(G))); PR[c] = rnd() < 0.1 ? 0 : int(1000, 3e7) + (rnd() < 0.3 ? 0.37 : 0); hist.push(["price", c, PR[c]]); }
          else { const a = whole(); FMItems.init(h); FMItems.note(); if (whole() !== a) bad.push(["a refresh changed something", hist.slice(-4)]); hist.push(["reload"]); }
          FMItems.note(); did[act] = (did[act] || 0) + 1; check("after " + act, hist); line("after " + act, hist); why("after " + act, hist);
          // undo about one change in three, half of them after a refresh: everything is as before, to the meso
          if (changed && rnd() < 0.35) {
            if (rnd() < 0.5) FMItems.init(h); t.undo(); FMItems.note(); undos++; const now = whole(); if (now !== was) bad.push(["undo of " + act, hist.slice(-4), was, now]);
            const L0 = JSON.parse(lotsWas), by = {}; L0.forEach((l) => { by[l.id] = l; if (l.x) l.x = xs.filter((x) => J(x) === J(l.x))[0]; }); lots = L0; sales = salesWas.map((s) => ({ p: s.p, q: s.q, from: s.from.map(([id, m]) => [by[id], m]) })); hist.push(["undo"]); check("after undoing " + act, hist);
          }
        }
      }
      // the days before the first visit: 5 bought six days ago, all sold four days ago, 3 more two days ago
      localStorage.removeItem("fm-worth"); NOW += 40 * DAY; PAST = 0; PR[key(S)] = 1e7; H.save([{ id: "o1", i: S, side: "buy", q: 5, p: 1e6, t: NOW - 6 * DAY, w: "Windia" }, { id: "o2", i: S, side: "sell", q: 5, p: 2e6, t: NOW - 4 * DAY, w: "Windia", of: [["o1", 5]] }, { id: "o3", i: S, side: "buy", q: 3, p: 1e6, t: NOW - 2 * DAY, w: "Windia" }]); FMItems.init(h); FMItems.note(); line("empty days in between", ["6 days ago", "4", "2"]); const mid = t.series(0).find((e) => e[0] === H.day(NOW - 3 * DAY)); if (!mid || mid[1] !== 0) bad.push(["a day with nothing held is worth 0", t.series(0)]);
      Date.now = real; H.save([]); return { bad: bad.slice(0, 2), days, steps, undos, visits, periods, did };
    }, { runs, seed0: +process.env.SEED || 20261222, DAY, T });
    console.log("     " + JSON.stringify({ histories: runs, changes: r.steps, undone: r.undos, "times away": r.visits, "periods added up": r.periods, "days worked out twice": r.days, ...r.did }));
    ok("made-up histories: every quantity, cost, profit and value agrees with the second bookkeeping, Undo is exact, and every period of the line adds up to the meso", !r.bad.length && r.steps > runs * 20 && r.undos > runs && r.days > runs, r.bad);
    ok("  no script errors", !p.errs.length, p.errs);
  }
  await b.close(); console.log(fails ? `${fails} of ${n} checks failed` : `all ${n} checks passed`); process.exit(fails ? 1 : 0);
})().catch((e) => { console.log("CRASH " + (e.stack || e)); process.exit(2); });

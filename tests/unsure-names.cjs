// A seller's name that wasn't read for certain is said nowhere: not in the newest sale on the front page, not on Best deals,
// and not in the words a screen reader says for the Sold? button. The item's card already says "name not read".
// Then every place is swept for the recorded names that were never read for certain: rows, cards, tabs, hover words, the words
// for a screen reader, links that carry such a name, and the saved board. Recorded market. Run: FIXTURE=market-a node tests/unsure-names.cjs
process.env.FIXTURE = process.env.FIXTURE || "market-a";
const pw = require("playwright"), fs = require("fs"), path = require("path"), ROOT = process.env.ROOT || path.join(__dirname, ".."), FX = require("./fixture.cjs"), ENG = process.env.ENGINE || "chromium";
const MIME = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".json": "application/json", ".png": "image/png", ".svg": "image/svg+xml", ".woff2": "font/woff2" }, cors = { "access-control-allow-origin": "https://maplefm.gg", "access-control-allow-credentials": "true" };
let bad = 0; const ok = (t, c, more) => { if (!c) bad++; console.log((c ? "ok   " : "FAIL ") + t + (c ? "" : " | " + JSON.stringify(more))); };
(async () => {
  const b = await pw[ENG].launch();
  for (const [s, w, h] of process.env.ONLY === "board" ? [] : [["phone", 390, 664], ["computer", 1366, 768]]) {
    const c = await b.newContext({ viewport: { width: w, height: h }, serviceWorkers: "block" });
    await c.route(/^https:\/\/maplefm\.gg\//, (r) => { let f = path.join(ROOT, decodeURIComponent(new URL(r.request().url()).pathname)); if (f.endsWith(path.sep)) f += "index.html"; return fs.existsSync(f) && fs.statSync(f).isFile() ? r.fulfill({ status: 200, contentType: MIME[path.extname(f)] || "application/octet-stream", body: fs.readFileSync(f) }) : r.fallback(); });
    await FX.use(c, {}); const J = (r, j) => r.fulfill({ status: 200, headers: cors, contentType: "application/json", body: JSON.stringify(j) });
    await c.route(/^https:\/\/api\.maplefm\.gg\/me$/, (r) => J(r, { signedIn: true, account: { id: "900000000000000002", name: "sample", club: true, watchers: [] } })); await c.route(/^https:\/\/api\.maplefm\.gg\/me\/settings/, (r) => J(r, { signedIn: true, id: "900000000000000002", settings: {}, updated: 0 }));
    await c.route(/\/live\/data\/icons\/[^/]+\.json/, (r) => J(r, {}));   // the recording has no list of pictures
    const p = await c.newPage(); await p.goto("https://maplefm.gg/", { waitUntil: "domcontentloaded" }); await p.waitForFunction(() => window.fmD && fmD() && fmD().snap && !document.getElementById("tab-deals").hidden && document.querySelectorAll("#rows tr[data-item]").length > 20, null, { timeout: 60000 }); await p.waitForTimeout(1200);
    const again = () => p.evaluate(() => { document.getElementById("tab-deals").click(); return new Promise((z) => setTimeout(z, 500)); });
    await again(); const last = () => p.evaluate(() => document.getElementById("dlast").textContent), deal = () => p.evaluate(() => [...document.querySelectorAll("#deal-rows tr[data-item]")].slice(0, 12).map((e) => [e.dataset.item, (e.querySelectorAll("td")[5] || e.lastElementChild).textContent]));
    const was = await last(), rows = await deal(); ok(s + ": a name read for certain is shown", / sold /.test(was) && !/^Someone/.test(was) && rows.length > 0, [was, rows.length]);
    const known = await p.evaluate(() => { const D = fmD(), n = D.sales.reduce((a, l) => (!a || l.t > a.t ? l : a), null).s, un = (l) => { if (l) { l.stream = true; l.ns = true; l.who = "made-up-stream"; } }, out = [n]; D.sales.forEach((l) => { if (l.s === n) un(l); });
      [...document.querySelectorAll("#deal-rows tr[data-item]")].slice(0, 12).forEach((e) => { const i = D.byName[e.dataset.item]; [i.bestL].concat(i.buy || [], (i.rd || []).map((x) => x.l)).forEach((l) => { if (l && l.s) { out.push(l.s); un(l); } }); }); return out; });
    await p.evaluate(() => document.getElementById("tab-prices").click()); await p.waitForTimeout(400); await again();
    const now = await last(), rows2 = await deal(), said = rows2.filter((r) => known.some((n) => r[1].startsWith(n)));
    ok(s + ": the newest sale says Someone when the name is unsure", now.startsWith("Someone sold ") && !now.includes(known[0]), now); ok(s + ": Best deals doesn't show an unsure name", rows2.length > 0 && !said.length && rows2.some((r) => /name not read/.test(r[1])), said.length ? said : rows2.slice(0, 3));
    const it = await p.evaluate(() => { const D = fmD(), i = D.list.find((i) => !i.equip && i.buy && i.buy.filter((x) => x.r && !x.chat && x.s).length > 3); i.buy.forEach((l) => { l.stream = true; l.ns = true; l.who = "made-up-stream"; }); return { n: i.item, s: i.buy.map((l) => l.s) }; });
    await p.evaluate((n) => { location.hash = "#item=" + encodeURIComponent(n); }, it.n); await p.waitForSelector(".lbuy .li button[aria-label*='listing']", { timeout: 20000 }); const L = await p.evaluate(() => [...document.querySelectorAll(".lbuy .li button[aria-label*='listing']")].map((e) => e.getAttribute("aria-label")));
    ok(s + ": the Sold? button's words don't say an unsure name", L.length > 0 && !L.some((t) => it.s.some((n) => t.includes(n))), L.slice(0, 3)); await c.close();
  }
  // an unsure name need not come from a stream: a chat post and a shop, on an item card and on an equipment card; then the saved board that others read from
  if (!process.env.ONLY || process.env.ONLY === "board") {
    const c = await b.newContext({ viewport: { width: 1366, height: 768 }, serviceWorkers: "block" });
    await c.route(/^https:\/\/maplefm\.(gg|test)\//, (r) => { let f = path.join(ROOT, decodeURIComponent(new URL(r.request().url()).pathname)); if (f.endsWith(path.sep)) f += "index.html"; return fs.existsSync(f) && fs.statSync(f).isFile() ? r.fulfill({ status: 200, contentType: MIME[path.extname(f)] || "application/octet-stream", body: fs.readFileSync(f) }) : r.fallback(); });
    await FX.use(c, {}); await c.route(/\/live\/data\/icons\/[^/]+\.json/, (r) => r.fulfill({ status: 200, headers: cors, contentType: "application/json", body: "{}" }));
    for (const [kind, equip, chat] of [["item card, shops", false, false], ["item card, chat posts", false, true], ["equipment card, shops", true, false]]) {
      const p = await c.newPage(); await p.goto("https://maplefm.gg/", { waitUntil: "domcontentloaded" }); await p.waitForFunction(() => window.fmD && fmD() && fmD().snap && document.querySelectorAll("#rows tr[data-item]").length > 20, null, { timeout: 60000 }); await p.waitForTimeout(1200);
      const it = await p.evaluate(([equip, chat]) => { const D = fmD(), fine = (l) => l.s && !l.chat && !l.stream && !l.ns && !l.nu && String(l.s).length > 4, i = D.list.find((i) => !!i.equip === equip && (i.buy || []).filter(fine).length > 3 && i.buy.every((l) => !l.stream));
        const L = i.buy.filter(fine), keep = L[L.length - 1].s, un = L.filter((l) => l.s !== keep), low = i.item.toLowerCase(); (i.all || []).concat(i.buy).forEach((l) => { if (un.some((x) => x.s === l.s)) { l.ns = true; if (chat) { l.chat = true; l.mg = "sm"; } } }); return { n: i.item, un: [...new Set(un.map((l) => l.s))].filter((n) => !low.includes(n.toLowerCase())), keep }; }, [equip, chat]);
      await p.evaluate((n) => { location.hash = "#item=" + encodeURIComponent(n); }, it.n); await p.waitForTimeout(1500);
      const z = await p.evaluate(() => { const e = document.getElementById("side"); e.querySelectorAll("button").forEach((x) => { if (/^(Show|See) (all|more)|^More stats|^\+\d+ more/.test(x.textContent.trim())) x.click(); }); return new Promise((ok) => setTimeout(() => ok([e.textContent].concat([...e.querySelectorAll("[title],[aria-label]")].map((x) => (x.title || "") + " " + (x.getAttribute("aria-label") || ""))).join("\n")), 300)); });
      const said = it.un.filter((n) => z.includes(n)), unread = (z.match(/not read/g) || []).length; ok(kind + ": an unsure name that didn't come from a stream isn't said", it.un.length > 1 && !said.length && unread > 0, [it, said, unread]); if (chat) ok(kind + ": it says where to find the name", /the name is in the chat/.test(z), z.slice(0, 300)); await p.close();
    }
    const p = await c.newPage(); await p.goto("https://maplefm.test/", { waitUntil: "domcontentloaded" }); await p.waitForFunction(() => window.fmD && fmD() && !fmD().preview && fmD().list.length > 50 && window.fmSummaryNow && fmSummaryNow(), null, { timeout: 60000 }).catch(() => {});
    const v = await p.evaluate(() => { const D = fmD(), some = D.list.filter((i) => i.bestL && i.bestL.s && !i.bestL.ns && !i.bestL.nu && i.bestL.s !== "?"), k = some[0], l = some[1]; k.bestL.ns = true; const S = fmSummaryNow(), rows = S.rows || S, at = (n) => rows.find((r) => r.item === n); let odd = 0, sure = 0; const wrong = [];
      D.list.forEach((i) => { const r = at(i.item); if (!i.bestL || !r) return; const un = i.bestL.ns || i.bestL.nu || i.bestL.s === "?"; un ? odd++ : sure++; if (r.bestS !== (un ? "?" : i.bestL.s)) wrong.push([i.item, r.bestS]); }); return { odd, sure, wrong: wrong.slice(0, 5), k: at(k.item).bestS, l: at(l.item).bestS === l.bestL.s }; }).catch((e) => String(e).slice(0, 300));
    ok("the saved board: ? for an unsure name, the name itself when it was read for certain", v.odd > 0 && v.sure > 100 && !v.wrong.length && v.k === "?" && v.l === true, v); await c.close();
  }
  // the sweep: nothing is marked here, the recording has names of both kinds
  for (const [s, w, h] of [["phone", 390, 664], ["computer", 1366, 768]].filter((x) => !process.env.ONLY || process.env.ONLY === x[0])) {
    const c = await b.newContext({ viewport: { width: w, height: h }, serviceWorkers: "block" }); let mega = [];
    await c.route(/^https:\/\/maplefm\.gg\//, (r) => { let f = path.join(ROOT, decodeURIComponent(new URL(r.request().url()).pathname)); if (f.endsWith(path.sep)) f += "index.html"; return fs.existsSync(f) && fs.statSync(f).isFile() ? r.fulfill({ status: 200, contentType: MIME[path.extname(f)] || "application/octet-stream", body: fs.readFileSync(f) }) : r.fallback(); });
    await FX.use(c, {}); const J = (r, j) => r.fulfill({ status: 200, headers: cors, contentType: "application/json", body: JSON.stringify(j) });
    await c.route(/^https:\/\/api\.maplefm\.gg\/me$/, (r) => J(r, { signedIn: true, account: { id: "900000000000000002", name: "sample", club: true, watchers: [] } })); await c.route(/^https:\/\/api\.maplefm\.gg\/me\/settings/, (r) => J(r, { signedIn: true, id: "900000000000000002", settings: {}, updated: 0 })); await c.route(/^https:\/\/api\.maplefm\.gg\/deals\/mega/, (r) => J(r, { deals: mega }));
    await c.route(/\/live\/data\/icons\/[^/]+\.json/, (r) => J(r, {}));   // the recording has no list of pictures
    const open = async (q) => { const p = await c.newPage(); await p.goto("https://maplefm.gg/" + (q || ""), { waitUntil: "domcontentloaded" }); await p.waitForFunction((n) => window.fmD && fmD() && fmD().snap && !document.getElementById("tab-deals").hidden && (n || document.querySelectorAll("#rows tr[data-item]").length > 20), !!q, { timeout: 60000 }); await p.waitForTimeout(1200); return p; };
    const p = await open(), F = await p.evaluate(() => {
      const D = fmD(), sure = new Set(), odd = new Set(), all = new Set(D.L.concat(D.sales)); D.list.forEach((i) => (i.buy || []).forEach((l) => all.add(l)));
      all.forEach((l) => { const k = String(l.s || ""); (l.ns || l.nu ? odd : sure).add(k); if (l.who) sure.add(String(l.who)); }); const low = new Set([...sure].map((x) => x.toLowerCase()));
      const names = [...odd].filter((k) => k.length > 4 && !low.has(k.toLowerCase()) && !D.list.some((i) => i.item.toLowerCase().includes(k.toLowerCase()))), U = new Set(names);
      const has = (l) => l && U.has(l.s), n = (i) => (i.buy || []).filter(has).length;
      const pick = D.list.filter((i) => n(i) || has(i.bestL)).sort((a, b) => (has(b.bestL) - has(a.bestL)) || n(b) - n(a)), eq = pick.filter((i) => i.equip), one = pick.find((i) => !i.equip && i.buy.some((l) => has(l) && !l.chat)), l = one && one.buy.find((l) => has(l) && !l.chat);
      const ok1 = D.list.find((i) => !i.equip && (i.buy || []).some((l) => !l.ns && !l.nu && !l.chat && l.st === "up")), l1 = ok1.buy.find((l) => !l.ns && !l.nu && !l.chat && l.st === "up");
      const M = (i, l) => ({ item: i.item, s: l.s, p: l.u, q: 1, where: "FM7 ch2", flip: 1e5, off: 0.4, typ: Math.round(l.u / 0.6), roll: "", t: Math.floor(l.t / 1000) });
      return { names, best: pick.filter((i) => has(i.bestL)).length, items: pick.filter((i) => !i.equip).slice(0, 9).concat(eq.slice(0, 9)).map((i) => i.item), odd: M(one, l), sure: M(ok1, l1) };
    });
    ok(s + ": the recording has names that weren't read for certain, one of them on a Cheapest now", F.names.length > 100 && F.best > 0 && F.items.length > 8, [F.names.length, F.best, F.items.length]);
    // every text and attribute on the page, looked through for such a name as a whole word
    const found = (g) => g.evaluate((names) => { const U = new Set(names), hit = new Set(), look = (v, at) => { (String(v).match(/[A-Za-z0-9]+/g) || []).forEach((x) => { if (U.has(x)) hit.add(x + " in " + at); }); };
      const t = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT); while (t.nextNode()) { const e = t.currentNode.parentElement; if (e && !/^(SCRIPT|STYLE)$/.test(e.tagName)) look(t.currentNode.data, (e.className || e.id || e.tagName) + ""); }
      document.querySelectorAll("*").forEach((e) => [...e.attributes].forEach((a) => { if (/^(title|alt|placeholder|value|href)$|^aria-|^data-/.test(a.name)) look(a.value, a.name); })); return [...hit].slice(0, 6); }, F.names);
    const see = async (g, name) => { const x = await found(g); ok(s + ": " + name, !x.length, x); };
    await see(p, "the front page"); await p.evaluate(() => { for (let k = 0; k < 40; k++) { const m = [...document.querySelectorAll("button")].find((e) => /^Show (all|more)/.test(e.textContent) && e.offsetParent); if (!m) break; m.click(); } }); await p.waitForTimeout(600); await see(p, "the price list and what a mouse finds on it");
    await p.evaluate(() => { document.getElementById("drawer").classList.add("open"); document.getElementById("tab-deals").click(); }); await p.waitForTimeout(700); await see(p, "Best deals and Recent sales");
    mega = [F.odd, F.sure, Object.assign({}, F.odd, { p: F.odd.p + 777 })]; await p.evaluate(() => { const e = document.getElementById("tab-mega"); if (e) e.click(); }); await p.waitForTimeout(1200);
    const mg = await p.evaluate(() => [...document.querySelectorAll("#mega-rows tr .mg-where b:first-child")].map((e) => e.textContent)); ok(s + ": Mega Deals: an unsure name isn't said, also when the listing is gone, and a sure one is", mg.join() === ["name not read", F.sure.s, "name not read"].join(), mg.concat(F.sure.s)); await see(p, "Mega Deals");
    await p.evaluate(() => document.getElementById("tab-prices").click()); const bad1 = []; let rows = 0;
    for (const n of F.items) { await p.evaluate((n) => { location.hash = "#item=" + encodeURIComponent(n); }, n); await p.waitForTimeout(450); rows += await p.evaluate(() => { document.querySelectorAll("#side button").forEach((e) => { if (/^(Show|See) (all|more)|^More stats|^\+\d+ more/.test(e.textContent.trim())) e.click(); }); return (document.getElementById("side").textContent.match(/name not read/g) || []).length; }); await p.waitForTimeout(150); (await found(p)).forEach((x) => bad1.push(n + ": " + x)); }
    ok(s + ": " + F.items.length + " item cards with such names say \"not read\" and never the name", !bad1.length && rows > 5, bad1.length ? bad1.slice(0, 6) : rows); await p.close();
    // links: to a listing with an unsure name that is up, one that is gone, and one read for certain that is gone
    for (const [t, x, dp, says] of [["is up", F.odd, 0, null], ["is gone", F.odd, F.odd.p * 2.7, "That seller's listing"], ["is gone, name read for certain", F.sure, F.sure.p * 2.7, F.sure.s + "'s listing"]]) {
      const q = await open("?w=windia&q=" + encodeURIComponent(x.item) + "&s=" + encodeURIComponent(x.s) + "&p=" + Math.round(x.p + dp)); await q.waitForFunction(() => document.querySelector("#side .linkhit, #side .dealgone"), null, { timeout: 30000 }).catch(() => {});
      const z = await q.evaluate(() => [...document.querySelectorAll("#side .linkhit, #side .dealgone")].map((e) => e.textContent)[0] || ""); ok(s + ": a link whose listing " + t, says ? z.startsWith(says) : /not read/.test(z), z.slice(0, 160)); if (x === F.odd) await see(q, "the page such a link opens (" + t + ")"); await q.close(); }
    await c.close();
  }
  await b.close(); process.exit(bad ? 1 : 0);
})().catch((e) => { console.log("CRASH " + e.stack); process.exit(2); });

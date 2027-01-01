// One name of gear sells for very different amounts by its stats, so a price by name alone is no help (Jan 1 2027). My
// positions, the watchlist and its alert, and the form that lists an item name no price for gear; the totals say what they
// leave out; everything else keeps its price. On the player market gear gets no "Seen in game", which goes by the name alone.
// Best deals, on its own page and on the front page, lists no gear either, and no gear is called "under" in the price list.
// "Sell my items" is in tests/sell-suggest.cjs, the built item pages in tests/static-price.py.
// Run: NODE_PATH=$(npm root -g) node tests/gear-prices.cjs [phone|desktop|market|cases]
"use strict";
const S = require("./qa/site.cjs"), J = JSON.stringify;
let fails = 0; const ok = (n, c, x) => { console.log((c ? "ok   " : "FAIL ") + n + (c ? "" : " | " + String(J(x)).slice(0, 500))); if (!c) fails++; };
const SAY = "Price depends on its stats", AMOUNT = /\d[\d.,]*[KMB]\b|\d{1,3}(,\d{3})+/;
(async () => {
  const site = await S.start(), want = (x) => !process.argv[2] || process.argv[2] === x;
  for (const v of ["phone", "desktop"]) if (want(v)) for (const world of ["Windia", "Zenith"]) {
    const say = (n, c, x) => ok(v + ", " + world + ": " + n, c, x), c = await site.context(v), p = await c.newPage(), errs = []; p.on("pageerror", (e) => errs.push(e.message)); p.setDefaultTimeout(20000);
    const ready = async () => { await p.waitForFunction((w) => window.fmD && fmD() && !fmD().preview && fmD().list.length > 100 && document.querySelector('#worldsw [aria-pressed="true"]').dataset.world === w, world, { timeout: 40000 }); await p.waitForTimeout(700); };
    await p.goto("https://maplefm.gg/?w=" + world.toLowerCase() + "#positions"); await ready();
    // one piece of gear and one plain item that both have a price and moved by more than the alert asks for
    const [gear, other] = await p.evaluate(() => { return [true, false].map((e) => (fmD().list.filter((i) => !!i.equip === e && i.typ > 1e4 && i.bestL && i.mv[0] != null && Math.abs(i.mv[0]) >= 0.05)[0] || {}).item); });
    say("there is gear and another item whose price moved, or this shows nothing", !!gear && !!other, [gear, other]); if (!gear || !other) continue;
    const seed = async (names) => { await p.evaluate(([names, w]) => {
      localStorage.setItem("fm-trades", JSON.stringify(names.map((i, k) => ({ id: "t" + k, i, side: "buy", q: 2, p: 12345, t: Date.now() - 1e6, w })))); localStorage.setItem("fm-watch", JSON.stringify(Object.fromEntries(names.map((i) => [i, { t: 1 }])))); localStorage.setItem("fm-watch-th", "5"); localStorage.removeItem("fm-pos");
    }, [names, world]); await p.reload(); await ready(); };
    const row = (box, n) => p.evaluate(([b, n]) => { const r = [...document.querySelectorAll(b + " tr")].find((e) => e.dataset.item === n); return r ? [...r.children].map((e) => e.innerText.replace(/\s+/g, " ").trim()) : null; }, [box, n]), sum = () => p.evaluate(() => document.querySelector("#psum").innerText.replace(/\s+/g, " "));
    await seed([gear, other]); let g = await row("#pos-rows", gear), o = await row("#pos-rows", other), s = await sum();
    say("held gear keeps what was paid and names no price", g && /12[.,]3/.test(g[2]) && g[3] === SAY && !g[4] && !g[5], g);
    say("another item keeps its price and its profit", o && AMOUNT.test(o[3]) && /[+−]/.test(o[5]), o);
    say("the totals say the gear isn't counted, and no worth stands beside what was paid for both", /gear not counted/i.test(s) && !/worth/i.test(s), s);
    g = await row("#watch-rows", gear); o = await row("#watch-rows", other);
    say("watched gear names no price and no change", g && g[1] === SAY && !g.slice(1, 6).some((t) => AMOUNT.test(t) || /%/.test(t)), g); say("another watched item does", o && AMOUNT.test(o[1]), o);
    await p.evaluate(() => { const t = document.querySelector("#watch-th"); t.value = 5; t.dispatchEvent(new Event("change", { bubbles: true })); }); await p.waitForTimeout(300);
    const al = await p.evaluate(() => document.querySelector("#walert").hidden ? "" : document.querySelector("#walert-list").textContent); say("a move in price is told for the other item, not for gear", al.includes(other) && !al.includes(gear), al);
    const hint = async (n) => { await p.fill("#pos-item", n); await p.waitForTimeout(80); return p.evaluate(() => document.querySelector("#pf-hint").innerText); };
    const hg = await hint(gear), ho = await hint(other); say("the trade form names a typical price for the other item only", hg.startsWith(SAY) && !/Typical/.test(hg) && /^Typical /.test(ho), [hg, ho]);
    await p.evaluate((n) => [...document.querySelectorAll("#pos-rows tr")].find((e) => e.dataset.item === n).querySelector(".pbtn").click(), gear); say("its Sell button fills in no price", (await p.inputValue("#pos-paid")) === "" && (await p.inputValue("#pos-item")) === gear, await p.inputValue("#pos-paid"));
    // gear whose price is a rough one: the words for that go with the price
    const rough = await p.evaluate(() => (fmD().list.filter((i) => i.equip && i.conf === "lead" && i.typ > 1e3)[0] || {}).item); await seed([gear, rough]); s = await sum(); g = await row("#pos-rows", rough);
    const tags = await p.evaluate(() => ["#pos-rows", "#watch-rows", "#trade-rows"].map((b) => [document.querySelectorAll(b + " .nm").length, [...document.querySelectorAll(b + " .nm .tg")].map((t) => t.textContent)])); say("nothing beside its name speaks of a price", !!rough && g[3] === SAY && tags.every((t) => t[0] === 2 && !t[1].length), [rough, tags]); say("with only gear held there is no worth and no profit to show", !/worth/i.test(s) && /If you sold today\s*–/i.test(s), s);
    await seed([other]); s = await sum(); say("without gear the worth is there", /1 item · worth [\d.,]+[KMB]?/i.test(s) && !/gear/i.test(s), s);
    const count = async (L) => { await p.evaluate((L) => localStorage.setItem("fm-sell", JSON.stringify(L.map((i, k) => ({ i, q: 1, t: k + 1 })))), L); await p.reload(); await ready(); await p.evaluate(() => document.getElementById("tab-sell").click()); await p.waitForTimeout(300); return p.evaluate(() => document.querySelector("#count").innerText); };
    const c1 = await count([gear]), c2 = await count([gear, other]); say("a sell list of gear alone names no sum, one with another item does", /^1 item\. 1 item has no price and is left out$/.test(c1.trim()) && /^2 items, about [\d.,]+[KMB]?/.test(c2), [c1, c2]);
    // the recorded market holds gear that the old rule called a deal: none of it is listed, and the other deals are all there
    const had = await p.evaluate(() => fmD().list.filter((i) => i.equip && i.rd && i.rd.length && i.deal >= 0.15).map((i) => i.item)); await p.evaluate(() => document.getElementById("tab-deals").click()); await p.waitForSelector("#deal-list [data-item]"); await p.waitForTimeout(300);
    const dl = await p.evaluate(() => [[...new Set([...document.querySelectorAll("#deal-list [data-item]")].map((e) => e.dataset.item))], FMFRONT.rows().map((r) => r.item)].map((L) => [L.length, L.filter((n) => fmD().byName[n].equip)])); say("Best deals and the front page's deals hold no gear, and other deals", had.length > 5 && dl.every((x) => x[0] > 5 && !x[1].length), [had.length, dl]);
    await p.evaluate(() => { document.querySelector("#q").value = ""; const c = document.querySelector('#chips [data-cat="Weapons"]') || [...document.querySelectorAll("#chips button, .chips button")].find((b) => /^Weapons/.test(b.textContent.trim())); if (c) c.click(); else FMFRONT.cat("Weapons"); }); await p.waitForTimeout(400);
    const none = await p.evaluate(() => document.querySelector("#deal-list").innerText.replace(/\s+/g, " ")); say("with only gear picked it says why the list is empty", /Gear isn't listed in Best Deals/.test(none) && none.includes(SAY), none.slice(0, 300));
    await p.evaluate(() => { FMFRONT.cat("All"); const q = document.querySelector("#q"); q.value = "Work Gloves"; q.dispatchEvent(new Event("input", { bubbles: true })); }); await p.waitForTimeout(900);
    const fnd = await p.evaluate(() => document.querySelector("#deals-view").innerText.replace(/\s+/g, " ")); say("a search for gear says it too, and names no typical price", /Gear isn't listed in Best Deals/.test(fnd) && !/typical \d/.test(fnd), fnd.slice(0, 300));
    await p.evaluate(() => { const q = document.querySelector("#q"); q.value = ""; q.dispatchEvent(new Event("input", { bubbles: true })); FMFRONT.cat("All"); document.getElementById("tab-prices").click(); }); await p.waitForTimeout(500);
    const U = await p.evaluate(() => fmD().list.filter((i) => i.equip && i.deal >= 0.25 && i.bestL && i.basis !== "clean").slice(0, 3).map((i) => i.item)), und = [];
    for (const n of U) { await p.evaluate((n) => { const q = document.querySelector("#q"); q.value = n; q.dispatchEvent(new Event("input", { bubbles: true })); }, n); await p.waitForTimeout(700); und.push(await p.evaluate((n) => { const e = [...document.querySelectorAll("tr[data-item]")].find((e) => e.dataset.item === n && e.offsetHeight); return e ? /% under/.test(e.textContent) : "no row"; }, n)); }
    say("no gear in the price list is called under its price (" + U.length + ")", und.every((x) => x === false), [U, und]);
    say("no sideways scrolling", await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), 0);
    say("no page error", !errs.length, errs); await c.close();
  }
  // the same for every kind of gear a scan can leave behind, each on its own: read, not read, read in part, one sale,
  // none, only old shops, and a piece the other world sells and this one doesn't. And where the name leads: the item's own
  // card in the same world, where every price is one a shop asks or a sale was made at, never one worked out for the name
  if (want("cases")) for (const world of ["Windia", "Zenith"]) {
    const say = (n, c, x) => ok(world + ": " + n, c, x), c = await site.context("phone"), p = await c.newPage(), errs = []; p.on("pageerror", (e) => errs.push(e.message)); p.setDefaultTimeout(40000);
    const go = async (w, h) => { await p.goto("about:blank"); await p.goto("https://maplefm.gg/?w=" + w.toLowerCase() + h); await p.waitForFunction((w) => window.fmD && fmD() && !fmD().preview && fmD().list.length > 100 && document.querySelector('#worldsw [aria-pressed="true"]').dataset.world === w, w); await p.waitForTimeout(600); };
    const all = () => p.evaluate(() => fmD().list.filter((i) => i.equip).map((i) => i.item)); await go(world === "Windia" ? "Zenith" : "Windia", "#positions"); const there = await all(); await go(world, "#positions"); const here = await all();
    const GL = JSON.parse(require("fs").readFileSync(require("path").join(S.R, "data/equip-rolls.public.json"))).items.filter((i) => i.category === "Glove").map((i) => i.name);
    const K = await p.evaluate((GL) => {
      const L = fmD().list.filter((i) => i.equip && !/\u2026/.test(i.item)), A = (i) => fmD().byName[i.item].buy || [], R = (l) => l.x && Object.keys(l.x).some((k) => /^[A-Z]+$/.test(k) && !/^(SLOTS|UP|REQLV)$/.test(k)), f = (t) => (L.filter((i) => t(i, A(i)))[0] || {}).item;
      return { "every copy read": f((i, a) => a.length > 3 && a.every(R) && i.salesN > 3), "no copy read": f((i, a) => a.length && !a.some(R)), "some copies not read": f((i, a) => a.length > 5 && a.some(R) && a.some((l) => !R(l))), "gloves sold once": f((i) => i.salesN === 1 && GL.includes(i.item)), "never sold": f((i, a) => !i.salesN && a.length > 1), "only old shops": f((i, a) => a.length && a.every((l) => l.st !== "up") && i.salesN > 2), "sold, none listed": f((i, a) => !a.length && i.salesN > 1) }; }, GL);
    K["only in the other world"] = there.filter((n) => !here.includes(n))[0];
    const had = Object.entries(K).filter(([, n]) => n); say("the recorded market holds these kinds of gear (" + had.length + ")", had.length >= (world === "Windia" ? 8 : 7), K);
    await p.evaluate(([L, w]) => { localStorage.setItem("fm-trades", JSON.stringify(L.map((i, k) => ({ id: "t" + k, i, side: "buy", q: 2, p: 12345, t: Date.now() - 1e6, w })))); localStorage.setItem("fm-watch", JSON.stringify(Object.fromEntries(L.map((i) => [i, { t: 1 }])))); localStorage.setItem("fm-sell", JSON.stringify(L.map((i, k) => ({ i, q: 3, t: k + 1 })))); }, [had.map((x) => x[1]), world]); await go(world, "#positions");
    const cells = (b, n) => p.evaluate(([b, n]) => { const r = [...document.querySelectorAll(b + " tr")].find((e) => e.dataset.item === n); return r ? [...r.children].map((e) => e.innerText.replace(/\s+/g, " ").trim()) : null; }, [b, n]);
    for (const [k, n] of had) { const a = await cells("#pos-rows", n), b = await cells("#watch-rows", n); say(k + " (" + n + "): held and watched, it names no price of its own", a && (a[3] === SAY || k === "only in the other world" && a[3] === "no price yet") && !a[4] && !a[5] && b && (b[1] === SAY || k === "only in the other world" && /^(n\/a)?$/.test(b[1])) && !b.slice(1, 6).some((t) => AMOUNT.test(t) || /%/.test(t)), [a, b]); }
    await p.evaluate(() => document.getElementById("tab-sell").click()); await p.waitForTimeout(700);
    for (const [k, n] of had) { const a = await cells("#sell-rows", n); say(k + ": in the sell list there is no price and no advice", a && !a.slice(1).some((t) => AMOUNT.test(t.replace(/An NPC pays [\d.,]+[KMB]?\.?$/, "")) || /list (it )?(at|for)|under/i.test(t)), a); }
    for (const [k, n] of had) {
      await p.evaluate((n) => { location.hash = "item=" + encodeURIComponent(n); }, n); const on = await p.waitForFunction((n) => window.FMEQB && FMEQB.current() && FMEQB.current().name === n && document.querySelector("#ip .b2"), n, { timeout: 15000 }).then(() => true, () => false); await p.waitForTimeout(250);
      const r = await p.evaluate((n) => { const q = document.querySelector("#ip"), t = q ? q.innerText.replace(/\s+/g, " ") : "", i = fmD().byName[n] || {}, short = (e) => e.textContent.replace(/\s|mesos?/gi, ""); return { t: t.slice(0, 260), typ: /typical|worth|fair price/i.test(t), w: document.querySelector('#worldsw [aria-pressed="true"]').dataset.world, real: (i.buy || []).concat(i.sales || []).map((l) => FMEQB.fmt(l.u).replace(/<[^>]*>|\s/g, "")), cells: [...document.querySelectorAll("#ip .b2-pr .mz, #ip .b2-ask .mz, #ip .b2-sold .mz")].map(short) }; }, n);
      say(k + ": its name opens its own card, in this world", (on || k === "only in the other world") && r.w === world && r.t.includes(n), r.t); say(k + ": that card names no price for the name (" + r.cells.length + " prices, each asked or paid)", !r.typ && r.cells.every((x) => r.real.includes(x)), [r.typ, r.cells.filter((x) => !r.real.includes(x)), r.real.slice(0, 5)]);
    }
    say("no page error", !errs.length, errs); await c.close();
  }
  if (want("market")) {
    const t = Math.floor(Date.now() / 1000), L = (k, item, x) => Object.assign({ id: "00000000a" + k, item, qty: 1, price: 2400000, stats: "", note: "", detail: "", shot: "", ign: "MoMaple", seller: { id: "1", name: "maplemo", avatar: "", trades: 0 }, seen: { price: 85000, at: t - 600 }, created: t - 600, updated: t, expires: t + 5e5, status: "active", source: "site", thread: "", world: "Windia" }, x);
    const LIST = [L(1, "Sai", { stats: "+4 ATT" }), L(2, "Work Gloves"), L(3, "Power Elixir"), L(4, "Zz Unknown Thing"), L(5, "Bronze Full Helm")];   // the helm isn't on the board: the item list knows it is gear
    const ROWS = [["Sai", "Weapons", true], ["Work Gloves", "Equips", true], ["Power Elixir", "Use", false]].map(([item, cat, e]) => Object.assign({ item, cat, kind: "sale", basis: e ? "clean" : "24h", conf: "watched", typ: 1e6, lo: 9e5, hi: 11e5, salesN: 40, n: 40 }, e ? { equip: true, lad: [["ATT", [["Clean", "sold", 9e5, 11e5, 1e6, 12, 0, 1]]]] } : {}));
    const c = await site.context("phone"), p = await c.newPage(), errs = []; p.on("pageerror", (e) => errs.push(e.message)); p.setDefaultTimeout(15000);
    const json = (r, x) => r.fulfill({ status: 200, contentType: "application/json", headers: { "access-control-allow-origin": "https://maplefm.gg", "access-control-allow-credentials": "true" }, body: J(x) });
    await c.route(/api\.maplefm\.gg\/market/, (r) => { const u = new URL(r.request().url()), m = /^\/market\/(\w+)$/.exec(u.pathname); return json(r, m ? LIST.find((l) => l.id === m[1]) : u.searchParams.get("mine") ? { signedIn: true, me: { id: "2", name: "tester", ign: "TestBuyer", ok: true }, listings: [], offers: [] } : { listings: LIST }); });
    await c.route(/summary-(zenith-)?public\.json/, (r) => json(r, { world: /zenith/.test(r.request().url()) ? "Zenith" : "Windia", rows: ROWS }));
    await p.goto("https://maplefm.gg/market.html"); await p.waitForFunction(() => /Power Elixir/.test(document.querySelector("#view").innerText)); await p.waitForTimeout(900);
    const ticked = async () => p.evaluate(() => [...document.querySelectorAll(".tag.seen")].map((e) => { let q = e; while (q && !/Sai|Work Gloves|Power Elixir|Zz Unknown|Bronze Full Helm/.test(q.innerText)) q = q.parentElement; return q ? q.innerText.match(/Sai|Work Gloves|Power Elixir|Zz Unknown|Bronze Full Helm/)[0] : "?"; }));
    const a = await ticked(); ok("market: only the potion is marked Seen in game, no gear and nothing unknown", J(a) === J(["Power Elixir"]), a);
    for (const [k, n, y] of [[1, "the page of gear", 0], [3, "the page of a potion", 1]]) { await p.goto("about:blank"); await p.goto("https://maplefm.gg/market.html#l=" + LIST[k - 1].id); await p.waitForFunction((t) => document.querySelector("#view").innerText.includes(t), LIST[k - 1].item).catch(() => {}); await p.waitForTimeout(700); const x = await p.evaluate(() => [document.querySelectorAll(".tag.seen").length, document.querySelector("#view").innerText.slice(0, 200)]); ok("market: " + n + (y ? " has the mark" : " has no mark"), x[0] === y && x[1].includes(LIST[k - 1].item), x); }
    await p.goto("about:blank"); await p.goto("https://maplefm.gg/market.html#new"); await p.waitForSelector("[name=item]"); await p.waitForTimeout(600);
    for (const w of ["Windia", "Zenith"]) { await p.locator(".wsw label", { hasText: w }).first().click(); for (const [n, re] of [["Work Gloves", /^Price depends on its stats\.$/], ["Sai", /^Price depends on its stats\.$/], ["Power Elixir", /^Typical on the board: 1M/]]) { await p.fill("[name=item]", n); await p.waitForTimeout(w === "Zenith" ? 500 : 150); const h = (await p.innerText("#view .form label .hint")).trim(); ok("market: the form for " + w + ", " + n, re.test(h), h); } }
    ok("market: no page error", !errs.length, errs); await c.close();
  }
  await site.browser.close(); console.log(fails ? fails + " failed" : "all passed"); process.exit(fails ? 1 : 0);
})().catch((e) => { console.log("CRASH " + e.message); process.exit(2); });

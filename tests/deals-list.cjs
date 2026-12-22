// Mega Deals and Best deals (owner approved Dec 22 2026: Option A rows, sorting and filters from B and C). Does what a
// player does and then checks the list itself, worked out again here from the same deals: every column sorts the whole
// list by its real number both ways, budgets typed as 500K / 15M / 1.5B filter by it, what was picked is still there after
// a reload, deals that are gone can't be taken for ones you can buy, no profit is shown where there is no reliable price,
// and no sale fee is ever assumed. Recorded market, made-up members and deals.
//
// Run: NODE_PATH=$(npm root -g) node tests/deals-list.cjs [size,size]     ENGINE=webkit|firefox   ROOT=<checkout>
process.env.FIXTURE = process.env.FIXTURE || "market-a";
const pw = require("playwright"), fs = require("fs"), path = require("path"), ROOT = process.env.ROOT || path.join(__dirname, ".."), FX = require("./fixture.cjs"), ENG = process.env.ENGINE || "chromium";
const SIZES = { small: [320, 568], phone: [390, 664], foldL: [871, 547], tablet: [820, 1106], desk: [1366, 768] };
const MIME = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".json": "application/json", ".png": "image/png", ".svg": "image/svg+xml", ".woff2": "font/woff2" }, cors = { "access-control-allow-origin": "https://maplefm.gg", "access-control-allow-credentials": "true" };
const J = (r, j) => r.fulfill({ status: 200, headers: cors, contentType: "application/json", body: JSON.stringify(j) });
let bad = 0, n = 0; const ok = (s, t, c, note) => { n++; if (!c) bad++; console.log((c ? "ok   " : "FAIL ") + ENG + " " + s + ": " + t + (c || note === undefined ? "" : " | " + (typeof note === "string" ? note : JSON.stringify(note)).slice(0, 500))); };
async function open(b, s, o = {}) {
  const [w, h] = SIZES[s], touch = s !== "desk", c = await b.newContext(Object.assign({ viewport: { width: w, height: h }, hasTouch: touch, serviceWorkers: "block", colorScheme: o.light ? "light" : "dark" }, ENG === "firefox" ? {} : { isMobile: touch })); c.deals = [];
  await c.route(/^https:\/\/maplefm\.gg\//, (r) => { let f = path.join(ROOT, decodeURIComponent(new URL(r.request().url()).pathname)); if (f.endsWith(path.sep)) f += "index.html"; return fs.existsSync(f) && fs.statSync(f).isFile() ? r.fulfill({ status: 200, contentType: MIME[path.extname(f)] || "application/octet-stream", body: fs.readFileSync(f) }) : r.fulfill({ status: 404, body: "" }); });
  await FX.use(c, {}); c.megaAsked = 0;
  await c.route(/\/data\/(live\.)?(sig|live)(\?|$)/, (r) => r.fulfill({ status: 404, headers: { "access-control-allow-origin": "*" }, body: "" }));   // a slow run lasts past the page's next look for newer prices: there are none here
  await c.route(/\/live\/data\/icons\/index\.json/, (r) => J(r, []));   // the pack holds no shop-window crops
  await c.route(/^https:\/\/api\.maplefm\.gg\/deals\/mega/, (r) => { c.megaAsked++; return o.member === false ? r.fulfill({ status: 403, headers: cors, contentType: "application/json", body: '{"error":"members"}' }) : J(r, { world: "Windia", deals: c.deals }); });
  if (o.member !== false) { await c.route(/^https:\/\/api\.maplefm\.gg\/me$/, (r) => J(r, { signedIn: true, account: { id: "900000000000000002", name: "sample", club: true, watchers: [] } })); await c.route(/^https:\/\/api\.maplefm\.gg\/me\/settings/, (r) => J(r, { settings: {}, updated: 0 })); }
  const p = await c.newPage(); p.errs = []; p.on("pageerror", (e) => p.errs.push(e.message)); await load(p); if (o.member !== false) c.deals = await p.evaluate(make); return p;
}
const load = async (p) => { await p.goto("https://maplefm.gg/", { waitUntil: "domcontentloaded" }); await p.waitForFunction(() => window.fmD && fmD() && fmD().snap && document.querySelector("#rows tr"), null, { timeout: 60000 }); await p.waitForTimeout(500); };
// 48 made-up deals on real items of the recorded market, from 1K to 2.4B, posted over the last day
function make() {
  const at = Math.floor(Date.now() / 1000), out = []; let k = 0; const rnd = (n) => { const x = Math.sin(n * 91.7) * 43758.5; return x - Math.floor(x); };
  for (const i of fmD().list) { if (!i.typ || !i.buy || (i.equip && !(i.rd && i.rd.length))) continue; const x = i.equip ? i.rd[0].l : i.buy.find((x) => x.c && /^FM\d/.test(x.r || "")); if (!x || !x.c || !/^FM\d/.test(x.r || "")) continue; k++; if (!i.equip && k % 5) continue;
    const m = out.length, big = m % 12 === 0 ? 1.2e9 * (1 + rnd(m)) : 0, own = i.equip && m % 5 === 1 && x.u > 2000 && !big, typ = Math.round(own ? x.u * 1.5 : big || (i.equip ? i.rd[0].typ : i.typ * Math.pow(10, Math.floor(rnd(m) * 3)))), p = own ? x.u : Math.round(typ * (.45 + .4 * rnd(m + 7))), q = i.equip ? 1 : m % 7 === 3 ? 5 : 1; if (typ - p < 400) continue;
    out.push({ t: at - Math.round(60 + 82000 * Math.pow(rnd(m * 3), 2)), item: i.item, s: x.s, p, q, where: x.r + " ch" + x.c, flip: Math.round((typ * .95 - p) * q), off: 1 - p / typ, typ, roll: i.equip ? "clean" : "" }); if (out.length > 47) break; }
  return out.sort((a, b) => b.t - a.t);
}
// what the list shows, and the numbers behind each row
const list = (p, k = "mega") => p.evaluate((k) => { const V = FMDEALS._.views[k], by = {}, nx = V.host.querySelector(".dl-next"); for (let i = 0; i < 99 && !nx.hidden; i++) nx.click();   /* the whole list, as someone who scrolls to its end gets it */ V.shown.on.concat(V.shown.off).forEach((w) => { by[w.r.id] = w; }); const tb = document.getElementById(k === "mega" ? "mega-rows" : "deal-rows"); let past = false; const rows = [];
  [...tb.children].forEach((e) => { if (e.classList.contains("dl-div")) { past = true; return; } if (!e.dataset.id) return; const w = by[e.dataset.id], t = e.innerText.replace(/\s+/g, " "); rows.push({ id: e.dataset.id, past, t, st: w.r.st, p: w.r.p, typ: w.r.typ, q: w.r.q, t0: w.r.t, seen: w.r.seen, name: w.r.name.toLowerCase(), c: w.r.c, units: w.units, net: w.net, ret: w.ret, off: w.off, ask: !!w.r.ask, buy: getComputedStyle(e.querySelector(".c-p")).textDecorationLine }); });
  return { rows, info: tb.closest(".dls").querySelector(".dl-info").innerText.replace(/\s+/g, " "), n: V.rows.length, now: Date.now() }; }, k);
const go = async (p, s, k = "mega") => { await (s === "desk" ? p.locator('.sn-links [data-nb="deals"]').click() : p.locator('.nb [data-nb="deals"]').tap()); await p.waitForTimeout(300); await p.locator("#tab-" + (k === "mega" ? "mega" : "deals")).click(); await p.waitForSelector((k === "mega" ? "#mega-rows" : "#deal-rows") + " tr[data-item]", { timeout: 20000 }); await p.waitForTimeout(400); };
const mono = (L, f, dir) => L.every((r, i) => !i || (f(L[i - 1]) == null ? f(r) == null : f(r) == null || dir * (f(L[i - 1]) - f(r)) >= -1e-9 || (typeof f(r) === "string" && dir * f(L[i - 1]).localeCompare(f(r)) >= 0)));
const type = async (p, f, v, box = "#mega-list") => { const i = p.locator(box + ' [data-f="' + f + '"]'); await i.fill(v); await i.press("Enter"); await p.waitForTimeout(250); };

async function sorting(b, s) {
  const p = await open(b, s); await go(p, s); let L = await list(p); const D = p.context().deals;
  ok(s, "every deal is counted: available ones listed, the rest offered", L.n === D.length && /older or sold/.test(L.info) && L.rows.every((r) => !r.past), [L.n, D.length, L.info]);
  ok(s, "opens on the highest estimated profit", mono(L.rows, (r) => r.net, 1) && L.rows[0].net === Math.max(...L.rows.map((r) => r.net)), L.rows.slice(0, 3));
  ok(s, "the profit is the deal's own: resale 5% under typical, times the pieces, before fees", L.rows.every((r) => Math.abs(r.net - (r.typ * .95 - r.p) * r.q) < 1) && (/before fees/.test(L.info) || await p.evaluate(() => /before fees/.test(document.querySelector("#mega-list thead .c-net").innerText))));
  const F = { net: (r) => r.net, ret: (r) => r.ret, off: (r) => r.off, p: (r) => r.p, typ: (r) => r.typ, q: (r) => r.q, t: (r) => r.t0, seen: (r) => r.seen, item: (r) => r.name };
  if (s === "desk") ok(s, "the sorted column shows one arrow", ...await p.evaluate(() => { const e = document.querySelector("#mega-list th[aria-sort] > button"), a = getComputedStyle(e, "::after").content; return [(e.innerText.match(/[\u2191\u2193]/g) || []).length === 1 && !/[\u25b2\u25bc]/.test(a), [e.innerText, a]]; }));
  if (s === "desk") for (const k of Object.keys(F).concat("where")) { const h = p.locator('#mega-list thead button[data-k="' + k + '"]'); for (let i = 0; i < 2; i++) { await h.click(); await p.waitForTimeout(80); const z = await list(p), a = await p.evaluate((k) => document.querySelector("#mega-list thead .c-" + k).getAttribute("aria-sort"), k); ok(s, "column " + k + " " + a, (a === "ascending" || a === "descending") && z.rows.length === L.rows.length && (k === "where" ? mono(z.rows, (r) => r.c, a === "descending" ? 1 : -1) : mono(z.rows, F[k], a === "descending" ? 1 : -1)), z.rows.slice(0, 3).map((r) => r.t)); } }
  else { for (const k of ["ret", "off", "net"]) for (const d of [1, -1]) { await p.locator('#mega-list .dl-seg button[data-k="' + k + '"]').tap(); await p.waitForTimeout(150); ok(s, "button " + k + (d > 0 ? " highest" : " lowest") + " first", mono((await list(p)).rows, F[k], d)); }
    for (const o of await p.evaluate(() => [...document.querySelectorAll("#mega-list select option")].map((e) => e.value).filter(Boolean))) { await p.selectOption("#mega-list select", o); await p.waitForTimeout(80); const [k, d] = o.split(":"); ok(s, "More: " + o, mono((await list(p)).rows, k === "where" ? (r) => r.c : F[k], +d < 0 ? 1 : -1)); } }
  await p.context().close();
}
async function filters(b, s) {
  const p = await open(b, s); await go(p, s); const all = (await list(p)).rows, tapF = () => p.locator("#mega-list .dl-fb").click(); await tapF();
  for (const [v, max] of [["500K", 5e5], ["15M", 15e6], ["1.5B", 1.5e9], ["1,200,000", 1.2e6]]) { await type(p, "budget", v); const L = (await list(p)).rows; ok(s, "budget " + v + " keeps exactly the deals it can buy", L.length === all.filter((r) => r.p <= max).length && L.every((r) => r.p <= max && r.units >= 1 && r.units * r.p <= max), [L.length, all.filter((r) => r.p <= max).length]); }
  await type(p, "budget", "lots"); ok(s, "a budget that isn't a number is marked and changes nothing", await p.evaluate(() => FMDEALS._.views.mega.S.budget) === 1.2e6); await type(p, "budget", "");
  const mid = [...all].map((r) => r.net).sort((a, b) => a - b)[Math.floor(all.length / 2)], M = Math.round(mid);
  await type(p, "net0", String(M)); await type(p, "ret1", "80"); let L = (await list(p)).rows; ok(s, "a lowest profit and a highest return work together", L.length === all.filter((r) => r.net >= M && r.ret * 100 <= 80.05).length && L.length < all.length, [L.length]);
  await type(p, "off0", "30%"); await type(p, "p0", "10K"); L = (await list(p)).rows; ok(s, "and with a discount and a lowest price", L.every((r) => r.off >= .2995 && r.p >= 1e4)); const z = await list(p), want = L.map((r) => r.id).join();
  ok(s, "each filter shows as a chip, with Clear all", (z.info.match(/✕/g) || []).length === 4 && /Clear all/.test(z.info), z.info);
  await p.locator('#mega-list .dl-seg button[data-k="off"]:visible, #mega-list thead button[data-k="off"]:visible').first().click(); await p.waitForTimeout(150); const order = (await list(p)).rows.map((r) => r.id).join();
  await load(p); await go(p, s); ok(s, "after a reload the filters and the order are still set", (await list(p)).rows.map((r) => r.id).join() === order && order.split(",").sort().join() === want.split(",").sort().join());
  await p.locator("#mega-list .dl-clr").click(); await p.waitForTimeout(200); const c = await list(p); ok(s, "Clear all brings every deal back", c.rows.length === all.length && !/✕|Clear all/.test(c.info), c.info);
  await tapF(); await type(p, "net0", "900B"); ok(s, "nothing matching says so and how to fix it", await p.evaluate(() => { const e = document.querySelector("#mega-list .dl-none"); return !e.hidden && /No deals match your filters/.test(e.innerText); })); await p.locator("#mega-list .dl-clr").click();
  await type(p, "budget", "15M"); const sl = await p.evaluate(() => document.querySelector("#mega-list input[type=range]").getAttribute("aria-valuetext")); ok(s, "the slider follows the typed budget", sl === "15M mesos", sl); await p.locator("#mega-list .dl-clr").click();
  // fees: none assumed; the player's own is taken off and said
  const fee = p.locator('#mega-list input[aria-label="Sale fee percent"]'); ok(s, "the fee box starts empty, not 0%", await fee.inputValue() === "" && !/0%/.test(await fee.getAttribute("placeholder")));
  await fee.fill("3"); await p.waitForTimeout(250); const f = (await list(p)).rows; ok(s, "your own fee is taken off and named", f.every((r) => Math.abs(r.net - (r.typ * .95 * .97 - r.p) * r.q) < 1) && await p.evaluate(() => /after your 3% fee/.test(document.querySelector("#mega-list").innerText)));
  await p.context().close();
}
async function history(b, s) {
  const p = await open(b, s); await go(p, s); const O = await list(p), on = O.rows; ok(s, "only deals seen in the last two hours are listed as available", on.every((r) => (r.st === "up" || r.st === "recent") && O.now - r.seen <= 72e5 + 5e3), on.map((r) => Math.round((O.now - r.seen) / 6e4)));
  await p.locator("#mega-list .dl-all").click(); await p.waitForTimeout(250); const L = await list(p), old = L.rows.filter((r) => r.past); ok(s, "one tap shows the whole history, after the ones for sale", L.rows.length === L.n && old.length > 0 && L.rows.slice(0, on.length).every((r) => !r.past));
  ok(s, "an old or sold deal says what it is, never that it's available", old.every((r) => /Last seen|Reported sold|You reported it sold|Gone|Sold /.test(r.t) && !/^Seen/.test(r.t.split("est.").pop().trim())), old.find((r) => !/Last seen|Reported sold|You reported|Gone|Sold /.test(r.t)));
  const lap = await p.evaluate(() => [...document.querySelectorAll("#mega-rows tr[data-item]")].map((e) => { const t = (q) => { const x = e.querySelector(q), g = document.createRange(); g.selectNodeContents(x); const r = x.getBoundingClientRect(), z = g.getBoundingClientRect(); return { l: r.left, r: Math.min(r.right, z.right), t: r.top, b: r.bottom }; }, a = t(".dl-s"), b = t(".dl-st"), c = t(".dl-nm b"), d = e.querySelector(".c-net").getBoundingClientRect(); const hit = (x, y) => x.l < y.r - 1 && y.l < x.r - 1 && x.t < y.b - 1 && y.t < x.b - 1; return hit(a, b) ? "seller over last seen: " + e.innerText.replace(/\s+/g, " ").slice(-60) : hit(c, { l: d.left, r: d.right, t: d.top, b: d.bottom }) && d.width < innerWidth / 2 ? "name over profit: " + c.r : ""; }).filter(Boolean)); ok(s, "no words lie over each other in any row", !lap.length, lap.slice(0, 3));
  ok(s, "a sold deal's profit reads as past", old.filter((r) => /gone|sold|reported|mine/.test(r.st)).every((r) => /was /.test(r.t)), old.filter((r) => /gone|sold/.test(r.st)).slice(0, 2).map((r) => r.t));
  await load(p); await go(p, s); ok(s, "showing the history is remembered", (await list(p)).rows.length === L.n);
  await p.locator("#mega-rows .dl-x").first().click(); await p.waitForTimeout(250); const d = await p.evaluate(() => document.querySelector("#mega-rows .dl-xr").innerText.replace(/\s+/g, " ")); ok(s, "the details name gross margin, resale estimate, profit before fees and return, and promise nothing", /Gross margin/.test(d) && /Resale estimate/.test(d) && /Estimated profit before fees/.test(d) && /Return/.test(d) && /not a promise/.test(d) && !/guarantee/i.test(d), d);
  const id = await p.evaluate(() => FMDEALS._.views.mega.shown.on.find((w) => w.r.l && w.r.l.s && w.r.eq).r.id); const row = p.locator("#mega-rows tr[data-item]").and(p.locator(`[data-id="${id.replace(/["\\]/g, "\\$&")}"]`)), it = await row.evaluate((e) => e.dataset.item); const mouse = s === "desk" && !await p.evaluate(() => matchMedia("(hover: none)").matches); if (s === "desk" && !mouse) console.log("skipped (no mouse) " + ENG + " desk: the game popup shows over the item, not over prices or open details");
  if (mouse) {   // (Firefox without a screen says it has no mouse, and then there is no popup) the game popup belongs to the item: never over the prices or an open deal's details
    const pop = () => p.evaluate(() => { const t = document.getElementById("gtip"); return !!t && !t.hidden; }), tip = p.locator("#mega-rows tr[data-item]:is(.gtipable, :has(.gtipable))").first();
    await tip.locator(".c-p").hover(); await p.waitForTimeout(120); const a = await pop(); await tip.locator(".dl-nm").hover(); await p.waitForTimeout(120); const b = await pop();
    await p.locator("#mega-rows tr[data-item]:has(+ .dl-xr) .dl-nm").first().hover(); await p.waitForTimeout(120); const c = await pop();
    ok(s, "the game popup shows over the item, not over prices or open details", !a && b && !c, { price: a, item: b, open: c });
  }
  await (s === "desk" ? row.locator(".c-p").click() : row.locator(".c-p").tap()); await p.waitForTimeout(1300); ok(s, "tapping a deal opens its item", decodeURIComponent(p.url()).includes(it) && await p.evaluate(() => /sheet|bigcard/.test(document.body.className)), p.url());
  ok(s, "and nothing pops up over it", s === "desk" || await p.evaluate(() => !document.getElementById("gtip")));   // the popup is only ever built when it is first shown, so a flash counts too
  ok(s, "no script errors", !p.errs.length, p.errs[0]); await p.context().close();
}
async function best(b, s) {
  const p = await open(b, s); await go(p, s, "best"); const L = (await list(p, "best")).rows; ok(s, "Best deals: highest estimated profit first", L.length > 5 && mono(L, (r) => r.net, 1)); ok(s, "Best deals: a price that rests on asking prices shows no profit and sorts last", L.filter((r) => r.ask).every((r) => r.net == null && /No estimate/.test(r.t)));
  await p.locator("#deal-list .dl-fb").click(); await p.waitForTimeout(200); await type(p, "budget", "500K", "#deal-list"); const z = (await list(p, "best")).rows; ok(s, "Best deals: budget works the same", z.length === L.filter((r) => r.p <= 5e5).length && z.every((r) => r.p <= 5e5), [z.length]);
  ok(s, "Best deals: the kind, class and watchlist controls sit in Filter", await p.evaluate(() => !!document.querySelector("#deal-list .dl-fp .tools"))); await p.locator(s === "desk" ? '.sn-links [data-nb="prices"]' : '.nb [data-nb="prices"]').click(); await p.waitForTimeout(400); ok(s, "and are back on the Board after", await p.evaluate(() => { const t = document.querySelector(".tools"); return t && !t.closest(".dls") && t.offsetHeight > 0; }));
  ok(s, "no script errors", !p.errs.length, p.errs[0]); await p.context().close();
}
// Prices and Best deals share the kind, class and level controls, and here those sit inside the closed Filter: whatever
// they leave out must be said beside the count, and come back with one press. (A deal can turn two hours old meanwhile
// and move to the older ones, so the full count may drop by one or two)
async function kinds(b, s) {
  const p = await open(b, s), press = async (l) => { await (s === "desk" ? l.click() : l.tap()); await p.waitForTimeout(400); }, on = s === "desk" ? ".sn-links" : ".nb";
  await go(p, s, "best"); const all = (await list(p, "best")).rows.length; await press(p.locator(on + ' [data-nb="prices"]')); await press(p.locator('#chips .cchip[aria-label^="Scrolls"]')); await press(p.locator(on + ' [data-nb="deals"]'));
  let z = await list(p, "best"); const f = () => p.locator("#deal-list .dl-fb").textContent(); ok(s, "Scrolls picked on Prices: Best deals says only scrolls are shown", z.rows.length < all && /Scrolls ✕/.test(z.info) && /1/.test(await f()), [all, z.rows.length, z.info]);
  await press(p.locator("#deal-list .dl-chip", { hasText: "Scrolls" })); z = await list(p, "best"); ok(s, "its tag brings every kind back", z.rows.length <= all && z.rows.length >= all - 2 && !/✕/.test(z.info), [all, z.rows.length, z.info]);
  await p.evaluate(() => { document.querySelector('#chips .cchip[aria-label^="Weapons"]').click(); const c = document.getElementById("cls"); c.value = "8"; c.dispatchEvent(new Event("change", { bubbles: true })); const l = document.getElementById("lv-min"); l.value = "199"; l.dispatchEvent(new Event("input", { bubbles: true })); l.dispatchEvent(new Event("change", { bubbles: true })); }); await p.waitForTimeout(500);
  const none = await p.evaluate(() => { const h = document.getElementById("deal-list"); return { tags: [...h.querySelectorAll(".dl-chip")].filter((e) => e.offsetHeight).map((e) => e.textContent), text: h.innerText, over: document.documentElement.scrollWidth - innerWidth }; });
  ok(s, "a kind, class and level with no deals: all three are named, and the page says the filters did it", none.tags.length === 3 && /No deals match your filters/.test(none.text) && none.over <= 0, none);
  await press(p.locator("#deal-list .dl-clr")); z = await list(p, "best"); ok(s, "Clear all clears those too", z.rows.length <= all && z.rows.length >= all - 2 && !/✕|Clear all/.test(z.info), [all, z.rows.length, z.info]); ok(s, "no script errors", !p.errs.length, p.errs[0]); await p.context().close();
}
// two things a list like this could quietly get wrong: a deal that has sold since, and a resale nobody can estimate
async function honest(b, s) {
  const p = await open(b, s), c = p.context();
  const sold = await p.evaluate(() => { const out = []; for (const i of fmD().list) { if (i.equip || !i.typ) continue; const x = (i.sales || []).find((x) => x.s && x.c && x.t && x.u > 0 && x.u < i.typ * .8 && i.typ - x.u > 500 && Date.now() - x.t < 72e6); if (x) out.push({ t: Math.floor(x.t / 1000) - 60, item: i.item, s: x.s, p: x.u, q: 1, where: x.r + " ch" + x.c, flip: 1, off: 1 - x.u / i.typ, typ: i.typ, roll: "" }); if (out.length > 5) break; } return out; });
  c.deals = c.deals.concat(sold); await p.addInitScript(() => { let F; Object.defineProperty(window, "FMDEALS", { configurable: true, get: () => F, set: (v) => { const go = v.init; v.init = (h) => { const was = h.value; h.value = (r) => (Math.round(r.p) % 3 === 0 ? null : was(r)); go(h); }; F = v; } }); });
  await load(p); await go(p, s); let L = (await list(p)).rows; const none = L.filter((r) => r.net == null); ok(s, "a deal with no reliable resale is still listed, with no profit figure at all", none.length > 1 && none.every((r) => /No estimate/.test(r.t) && !/est\.|% return/.test(r.t) && r.ret == null), [none.length, none[0]]);
  for (const [k, sel] of [["net", 1], ["net", -1], ["ret", 1], ["ret", -1]]) { await p.locator(s === "desk" ? '#mega-list thead button[data-k="' + k + '"]' : '#mega-list .dl-seg button[data-k="' + k + '"]').first().click(); await p.waitForTimeout(120); L = (await list(p)).rows; ok(s, "it sorts last whichever way " + k + " runs", L.slice(-none.length).every((r) => r.net == null) && L.slice(0, -none.length).every((r) => r.net != null)); }
  await p.locator("#mega-list .dl-fb").click(); await type(p, "net0", "1"); ok(s, "asking for a least profit leaves it out", (await list(p)).rows.every((r) => r.net != null)); await p.locator("#mega-list .dl-clr").click();
  await p.locator("#mega-list .dl-all").click(); await p.waitForTimeout(250); L = (await list(p)).rows; const gone = L.filter((r) => sold.some((d) => r.id === "m" + d.t + "|" + d.s + "|" + d.item + "|" + d.p));
  ok(s, "a deal the scanners saw sell is under history and says Sold", sold.length > 1 && gone.length === sold.length && gone.every((r) => r.past && r.st === "sold" && /Sold \d+\w? ?\w* ago/.test(r.t)), [sold.length, gone.slice(0, 2)]);
  ok(s, "no script errors", !p.errs.length, p.errs[0]); await c.close();
}
// a visitor gets nothing of the members' deals: no tab, no rows, and nothing asked of the server for them
async function visitor(b, s) { const p = await open(b, s, { member: false }); if (s !== "desk") { await p.locator('.nb [data-nb="deals"]').tap(); await p.waitForTimeout(900); } ok(s, "signed out: no Mega Deals rows, and the Mega tab stays shut", await p.evaluate(() => document.getElementById("tab-mega").hidden && !document.querySelector("#mega-rows tr[data-item]"))); await p.context().close(); }
// text and marks readable in both themes, and nothing cut off when text is set larger
async function read(b, s, light) {
  const p = await open(b, s, { light }), who = s + (light ? " light" : " dark"); await go(p, s); await p.locator("#mega-list .dl-all").click(); await p.locator("#mega-list .dl-fb").click(); await p.waitForTimeout(300);
  const low = await p.evaluate(() => { const rgb = (c) => { const m = c.match(/[\d.]+/g).map(Number); if (/^color\(srgb/.test(c)) for (let i = 0; i < 3; i++) m[i] *= 255; return m.length < 4 ? [...m, 1] : m; }, lum = (c) => { const f = (v) => { v /= 255; return v <= .03928 ? v / 12.92 : Math.pow((v + .055) / 1.055, 2.4); }; return .2126 * f(c[0]) + .7152 * f(c[1]) + .0722 * f(c[2]); }, over = (a, b) => [0, 1, 2].map((i) => a[i] * a[3] + b[i] * (1 - a[3])).concat(1);
    const bg = (e) => { const st = []; for (; e; e = e.parentElement) { const c = rgb(getComputedStyle(e).backgroundColor); if (c[3] > 0) { st.push(c); if (c[3] === 1) break; } } let z = [255, 255, 255, 1]; while (st.length) z = over(st.pop(), z); return z; }; const out = {};
    document.querySelectorAll("#mega-list *").forEach((e) => { if (!e.offsetHeight || ![...e.childNodes].some((c) => c.nodeType === 3 && c.data.trim())) return; const cs = getComputedStyle(e); let op = 1; for (let q = e; q; q = q.parentElement) op *= +getComputedStyle(q).opacity; const B = bg(e), f = rgb(cs.color); f[3] *= op; const F = over(f, B), a = lum(F), b2 = lum(B), r = (Math.max(a, b2) + .05) / (Math.min(a, b2) + .05); if (r < 4.5) out[(e.className || e.tagName) + " in " + (e.closest("td,th,button") || e).className] = +r.toFixed(2); }); return out; });
  ok(who, "every word reaches 4.5 to 1 contrast", !Object.keys(low).length, low);
  for (const z of [130, 200]) { await p.evaluate((z) => { document.documentElement.style.fontSize = z + "%"; }, z); await p.addStyleTag({ content: `.dls, .dls * { -webkit-text-size-adjust: none } .dls{zoom:1}` }); await p.waitForTimeout(400); const c = await p.evaluate(() => { const w = document.querySelector("#mega-list"), out = []; w.querySelectorAll("button,.mz,.dl-st,.dl-s,.dl-nm b,.pin").forEach((e) => { const r = e.getBoundingClientRect(); if (r.width && (r.right > innerWidth + 1 || r.left < -1)) out.push(e.className || e.tagName); }); return [document.documentElement.scrollWidth - innerWidth, out.slice(0, 4)]; }); ok(who, "text at " + z + "%: nothing cut off or pushed sideways", c[0] <= 0 && !c[1].length, c); }
  await p.context().close();
}
// the script here before its styles (Firefox does it on its own): nothing may be drawn with a list that isn't set up yet
async function early(b, s) {
  const p = await open(b, s), c = p.context(); await c.route(/\/assets\/deals\.css/, async (r) => { await new Promise((k) => setTimeout(k, 1500)); return r.fallback(); }); await load(p);
  const tab = (k) => p.evaluate((k) => document.getElementById("tab-" + k).click(), k); await tab("mega"); await p.waitForFunction(() => window.FMDEALS, null, { timeout: 10000 }); await tab("deals"); await p.waitForTimeout(150); await tab("mega");
  await p.waitForSelector("#mega-rows tr[data-item]", { timeout: 15000 }).catch(() => {}); ok(s, "switching deals tabs while the list still loads: no error, and the list comes", !p.errs.length && await p.locator("#mega-rows tr[data-item]").count() > 5, p.errs[0]); await c.close();
}
// a busy day: over a thousand deals, sorted as a whole, drawn a part at a time
async function many(b, s) {
  const p = await open(b, s), c = p.context(), base = c.deals; let asked = ""; c.deals = []; for (let i = 0; i < 1200; i++) { const d = base[i % base.length], q = Math.max(1, Math.round(d.p * (1 - (i % 40) / 100))); c.deals.push(Object.assign({}, d, { t: d.t - i, p: q })); } c.deals.push(...c.deals.slice(0, 30).map((d) => Object.assign({}, d)));   // and 30 recorded twice
  p.on("request", (r) => { if (/\/deals\/mega/.test(r.url())) asked = r.url(); }); await load(p); await go(p, s); ok(s, "it asks for the whole day", /[?&]all=1/.test(asked), asked);
  const S = () => p.evaluate(() => { const V = FMDEALS._.views.mega, ids = [...document.querySelectorAll("#mega-rows tr[data-item]")].map((e) => e.dataset.id), want = V.shown.on.map((w) => w.r.id); return { n: ids.length, all: want.length, right: ids.every((x, i) => x === want[i]) && new Set(want).size === want.length, top: V.shown.on[0].net, max: Math.max(...V.rows.filter((r) => /up|recent/.test(r.st)).map((r) => FMDEALS._.work(r, V.S, 0).net)), y: Math.round(scrollY) }; });
  let v = await S(); ok(s, "only the first part is drawn, the count is of all of them, and the best of the whole day is first", v.n < 200 && v.all > 250 && v.right && Math.abs(v.top - v.max) < 1, v);
  const d0 = v.n; for (let i = 0; i < 6; i++) { await p.evaluate(() => scrollTo(0, document.querySelector("#mega-list .dl-t").getBoundingClientRect().bottom + scrollY - innerHeight)); await p.waitForTimeout(250); } v = await S(); ok(s, "more come on the way down, in order", v.n > d0 + 100 && v.right, [d0, v]);
  const y = v.y, keepN = v.n; await p.evaluate(() => { const V = FMDEALS._.views.mega, t = document.querySelectorAll("#mega-rows tr[data-item]"); t[100].mark = 1; FMDEALS.render("mega", V.host, V.rows.slice(), { msg: V.msg }); }); await p.waitForTimeout(200); v = await S(); ok(s, "a refresh keeps the rows and the place", v.n === keepN && v.right && Math.abs(v.y - y) < 3 && await p.evaluate(() => document.querySelectorAll("#mega-rows tr[data-item]")[100].mark === 1), [y, keepN, v]);
  // one deal goes and one gets cheaper: only those rows change, and the order stays right
  await p.evaluate(() => { const V = FMDEALS._.views.mega, L = V.rows.slice(), g = V.shown.on[3].r.id, h = V.shown.on[5].r.id; FMDEALS.render("mega", V.host, L.filter((r) => r.id !== g).map((r) => (r.id === h ? Object.assign({}, r, { p: r.p * .5 }) : r)), { msg: V.msg }); }); await p.waitForTimeout(150); v = await S(); const now = await p.evaluate(() => { const V = FMDEALS._.views.mega, w = V.shown.on; return [...document.querySelectorAll("#mega-rows tr[data-item]")].every((e, i) => e.querySelector(".c-net").innerText.replace(/[^\d.KMB]/g, "").startsWith(FMDEALS._.M(w[i].net).replace(/[^\d.KMB]/g, "").slice(0, 2))); }); ok(s, "after a change every row shows its own deal", v.right && now, [v, now]);
  await p.evaluate(() => scrollTo(0, 0)); await p.locator(s === "desk" ? '#mega-list thead button[data-k="off"]' : '#mega-list .dl-seg button[data-k="off"]').click(); await p.waitForTimeout(200); v = await S(); ok(s, "a new order starts from the top part again", v.n < 200 && v.right, v); ok(s, "no script errors with a full day", !p.errs.length, p.errs[0]); await c.close();
}
// without a mouse: Tab reaches the list with a ring on every stop, Enter opens the item and moves there, Escape comes back to
// the same row; a control in a row does only its own job; high contrast colours keep every "this one is on" sign
async function keys(b, s) {
  const p = await open(b, s); await p.locator('.sn-links [data-nb="deals"], .nb [data-nb="deals"]').locator("visible=true").focus(); await p.keyboard.press("Enter"); await p.waitForTimeout(300); await p.evaluate(() => document.getElementById("tab-mega").focus()); await p.keyboard.press("Enter"); await p.waitForSelector("#mega-rows tr[data-item]", { timeout: 10000 });
  const at = () => p.evaluate(() => { const e = document.activeElement, r = e.getBoundingClientRect(), c = getComputedStyle(e); return { id: e.dataset.id || "", item: e.dataset.item || "", side: !!e.closest("#side"), name: (e.getAttribute("aria-label") || e.innerText || "").trim().slice(0, 40), ring: (c.outlineStyle !== "none" && parseFloat(c.outlineWidth) >= 2) || c.boxShadow !== "none", seen: r.bottom > 0 && r.top < innerHeight, hash: decodeURIComponent(location.hash) }; });
  const bare = [], out = []; let v, row = null; for (let i = 0; i < 40 && !row; i++) { await p.keyboard.press("Tab"); v = await at(); if (!v.ring) bare.push(v.name); if (!v.seen) out.push(v.name); if (v.id) row = v; }
  ok(s, "Tab reaches the first deal, and every stop on the way is on the screen with a ring", !!row && !bare.length && !out.length, { row, bare, out });
  if (!row) { await p.context().close(); return; }
  await p.keyboard.press("Enter"); await p.waitForTimeout(700); v = await at(); ok(s, "Enter opens that item and moves to it", v.side && v.hash === "#item=" + row.item && v.name.indexOf(row.item) === 0, v);
  await p.keyboard.press("Escape"); await p.waitForTimeout(700); v = await at(); ok(s, "Escape comes back to the same deal", v.id === row.id && v.seen && !/item=/.test(v.hash), v);
  await p.evaluate((id) => document.querySelector('#mega-rows tr[data-id="' + CSS.escape(id) + '"] .dl-x').focus(), row.id); await p.keyboard.press("Enter"); await p.waitForTimeout(400); v = await p.evaluate(() => [document.activeElement.className, document.activeElement.getAttribute("aria-expanded"), location.hash]); ok(s, "Enter on the profit button opens the working only, not the item", v[0] === "dl-x" && v[1] === "true" && !/item=/.test(v[2]), v);
  if (ENG === "chromium") {   // the only engine that can pretend high contrast
    await p.emulateMedia({ forcedColors: "active" }); await p.waitForTimeout(300);
    v = await p.evaluate(() => { const o = (q) => [].filter.call(document.querySelectorAll(q), (e) => e.offsetHeight).map((e) => [(e.getAttribute("aria-label") || e.innerText).trim().slice(0, 20), getComputedStyle(e).outlineStyle]), on = o('[role="tab"][aria-selected="true"], .worldsw [aria-pressed="true"]'), d = document.querySelector(".dl-up .dl-st"), k = document.querySelector("#mega-rows .pinic"); return { on, dot: d && getComputedStyle(d, "::before").backgroundColor, page: getComputedStyle(document.body).backgroundColor, pin: k && getComputedStyle(k).backgroundColor }; });
    ok(s, "in high contrast the open tab, the world, the seen dot and the map pin still show", v.on.length >= 2 && v.on.every((x) => x[1] !== "none") && v.dot !== v.page && v.pin !== v.page && v.dot, v);
  }
  ok(s, "no script error with the keyboard", !p.errs.length, p.errs); await p.context().close();
}
// Enter in the search box opens the first match and moves to it, the way Enter on a row does. Closing goes back to the
// box without its list opening again, except on a touch screen, where that would bring the keyboard up
async function searchKeys(b, s) {
  const p = await open(b, s), at = () => p.evaluate(() => ({ id: document.activeElement.id, name: document.activeElement.getAttribute("aria-label") || "", list: !document.getElementById("sugg").hidden, card: /bigcard|sheet/.test(document.body.className), q: document.getElementById("q").value }));
  await p.locator("#q").focus(); await p.keyboard.type("work gloves"); await p.waitForSelector("#sugg .so:not(.kind)"); await p.keyboard.press("Enter"); await p.waitForTimeout(700); let v = await at(); ok(s, "Enter in the search box opens the item and moves to it", v.card && v.id === "side" && /^Work Gloves/.test(v.name), v);
  if (s === "desk") {
    await p.keyboard.press("Tab"); ok(s, "one Tab later you are inside the card", await p.evaluate(() => !!document.activeElement.closest("#side")));
    await p.keyboard.press("/"); await p.keyboard.type("steel slain"); await p.waitForTimeout(300); await p.keyboard.press("Enter"); await p.waitForTimeout(700); v = await at(); ok(s, "a second search from the open card moves to the new item", v.id === "side" && /^Steel Slain/.test(v.name), v);
  }
  await (s === "desk" ? p.keyboard.press("Escape") : p.locator("#sheetback").tap()); await p.waitForTimeout(700); v = await at(); ok(s, s === "desk" ? "Escape goes back to the search box, with its list closed" : "closing leaves the phone's keyboard down", !v.card && !v.list && (v.id === "q") === (s === "desk"), v);
  if (s === "desk") { await p.locator("#q").fill(""); await p.keyboard.type("steel slain"); await p.waitForSelector("#sugg .so:not(.kind)"); ok(s, "and typing there searches again", (await at()).list); await p.locator("#sugg .so:not(.kind)").first().click(); await p.waitForTimeout(600); v = await at(); ok(s, "a mouse click on a match opens it the same as before", v.card && v.id !== "side", v); }
  ok(s, "no script error searching by keyboard", !p.errs.length, p.errs); await p.context().close();
}
// what the list says while it loads, when it fails, when it is empty and when a refresh fails
async function states(b, s) {
  const p = await open(b, s), c = p.context(); let mode = "wait", real = null, asked = 0; const cors = { "access-control-allow-origin": "https://maplefm.gg", "access-control-allow-credentials": "true" };
  await c.route(/\/deals\/mega/, (r) => { asked++; if (mode === "wait") return new Promise(() => {}); if (mode === "fail") return r.fulfill({ status: 500, headers: cors, contentType: "application/json", body: "{}" }); if (mode === "none") return r.fulfill({ status: 200, headers: cors, contentType: "application/json", body: '{"world":"Windia","deals":[]}' }); return r.fallback(); });
  const see = () => p.evaluate(() => { const h = document.getElementById("mega-list"), v = (q) => { const e = h.querySelector(q); return !!(e && e.offsetHeight); }; return { t: h.innerText.replace(/\s+/g, " "), n: document.getElementById("count").textContent, sort: v(".dl-seg") || v("thead"), filter: v(".dl-fb"), again: v(".dl-again"), rows: h.querySelectorAll("tr[data-item]").length }; });
  const fresh = async (m) => { mode = m; await load(p); await p.evaluate(() => document.getElementById("tab-mega").click()); await p.waitForSelector("#mega-list .dl-none", { state: "attached", timeout: 15000 }); await p.waitForTimeout(500); return see(); };
  let v = await fresh("wait"); ok(s, "while it loads it says so, and never \"0 deals\"", /Loading/.test(v.t) && !v.n && !v.sort && !v.filter, v);
  v = await fresh("none"); ok(s, "no deals: it says so, with nothing to sort or filter", /No Mega Deals in the last 24 hours/.test(v.t) && !v.sort && !v.filter && !v.again && !v.n, v);
  v = await fresh("fail"); ok(s, "a failed load says so, offers Try again and gives no count", /couldn't load/.test(v.t) && v.again && !v.n && !v.sort, v);
  mode = "ok"; await p.locator("#mega-list .dl-again").click(); await p.waitForSelector("#mega-rows tr[data-item]", { timeout: 10000 }).catch(() => {}); v = await see(); ok(s, "Try again brings the deals back", v.rows > 5 && v.sort && v.filter && /deals available/.test(v.n), [v.rows, v.n]);
  mode = "fail"; const was = v.rows, n0 = asked; await p.evaluate(() => { const real = Date.now; Date.now = () => real() + 6e4; document.getElementById("tab-prices").click(); document.getElementById("tab-mega").click(); }); await p.waitForTimeout(900); v = await see(); ok(s, "a refresh that fails keeps the deals already shown", asked > n0 && v.rows === was, [asked - n0, was, v.rows]);
  await c.close();
}
(async () => {
  const b = await pw[ENG].launch(), T = []; for (const s of (process.argv[2] || "phone,foldL,desk").split(",")) T.push(...[sorting, filters, history, best, kinds, searchKeys, honest, visitor, early, states, many].concat(s === "desk" ? [keys] : []).map((f) => () => f(b, s)), () => read(b, s, true), () => read(b, s, false));
  // a crash prints the browser's own reasons, so a click that never landed can be explained from the log
  const run = async () => { let t; while ((t = T.shift())) await t().catch((e) => ok("run", "crashed", false, e.message.replace(/\x1b\[\d+m/g, "").split("\n").filter((l, i, L) => L.indexOf(l) === i).slice(0, 14).join(" ").slice(0, 1200) + (e.stack.split("\n").find((l) => /deals-list/.test(l)) || ""))); }; await Promise.all([run(), run(), run(), run()]);
  await b.close(); console.log(bad ? bad + " of " + n + " failed" : "all " + n + " passed"); process.exit(bad ? 1 : 0);
})().catch((e) => { console.log("FAIL crashed: " + e.message); process.exit(1); });

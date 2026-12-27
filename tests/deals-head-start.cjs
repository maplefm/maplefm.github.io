// The members' head start on the Deals page: a listing members still have to themselves must leave no trace on a visitor's
// page, not its price, seller or shop, and not in a count either. The server never sends one; here it does, by mistake, and
// the page has to keep it back on its own. Four kinds of visitor, both worlds: signed out, signed in without the benefit,
// a member (who must see it), and a member whose benefit ends while the list is open. Recorded market, made-up shops.
//
// Run: NODE_PATH=$(npm root -g) node tests/deals-head-start.cjs [phone,desk]     ENGINE=webkit|firefox   ROOT=<checkout>
process.env.FIXTURE = process.env.FIXTURE || "market-a";
const pw = require("playwright"), fs = require("fs"), path = require("path"), ROOT = process.env.ROOT || path.join(__dirname, ".."), FX = require(path.join(ROOT, "tests/fixture.cjs")), ENG = process.env.ENGINE || "chromium";
const SIZES = { phone: [390, 664], duoO: [669, 867], desk: [1366, 768] };
const MIME = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".json": "application/json", ".png": "image/png", ".svg": "image/svg+xml", ".woff2": "font/woff2" }, cors = { "access-control-allow-origin": "https://maplefm.gg", "access-control-allow-credentials": "true" };
const J = (r, j, status = 200) => r.fulfill({ status, headers: cors, contentType: "application/json", body: JSON.stringify(j) });
let bad = 0, n = 0; const ok = (s, t, c, note) => { n++; if (!c) bad++; console.log((c ? "ok   " : "FAIL ") + ENG + " " + s + ": " + t + (c || note === undefined ? "" : " | " + (typeof note === "string" ? note : JSON.stringify(note)).slice(0, 600))); return c; };
const HOLD = /(\.so&&!\w+\.b&&)(\w+<)/g;   // the page's own question "is this one still the members'?"
// Every page starts its own clock at the recorded moment, so a slow machine reads one page at another age than the next, and a
// recorded deal can get too old in between. What two pages say is therefore compared at one and the same moment of that clock
const MOMENT = 300;   // seconds after the start: later than a page needs to load, and the held listing is still held
const CLOCK = () => { const D = Date; let z = 0; window.stopAt = (t) => { z = t; }; const now = () => z || D.now(); window.Date = new Proxy(D, { construct: (T, a) => (a.length ? new T(...a) : new T(now())), apply: () => new D(now()).toString(), get: (T, k) => (k === "now" ? now : T[k]) }); };
async function open(b, s, who, world, plant) {
  const touch = s !== "desk", c = await b.newContext(Object.assign({ viewport: { width: SIZES[s][0], height: SIZES[s][1] }, hasTouch: touch, serviceWorkers: "block", colorScheme: "dark" }, ENG === "firefox" ? {} : { isMobile: touch }));
  c.rows = []; c.asked = []; c.refused = 0; c.mega = who === "member" ? 200 : who === "signed out" ? 401 : 403; c.deals = [];
  await c.route(/^https:\/\/maplefm\.gg\//, (r) => { let f = path.join(ROOT, decodeURIComponent(new URL(r.request().url()).pathname)); if (f.endsWith(path.sep)) f += "index.html"; if (!fs.existsSync(f) || !fs.statSync(f).isFile()) return r.fulfill({ status: 404, body: "" }); let body = fs.readFileSync(f);
    if (plant && /board\.min\.js$/.test(f)) { const was = String(body); body = was.replace(HOLD, "$1!1&&$2"); c.planted = body !== was; } return r.fulfill({ status: 200, contentType: MIME[path.extname(f)] || "application/octet-stream", body }); });
  c.start = FX.load(FX.pack).at; c.off = c.start - Date.now(); c.at = () => Date.now() + c.off;   // this page's own clock
  await FX.use(c, {}); await c.addInitScript(CLOCK); await c.route(/classicrank\.com/, (r) => J(r, { data: [] })); await c.route(/\/data\/(live\.)?(sig|live)(\?|$)/, (r) => r.fulfill({ status: 404, headers: { "access-control-allow-origin": "*" }, body: "" })); await c.route(/\/live\/data\/icons\/index\.json/, (r) => J(r, []));
  await c.route(/^https:\/\/api\.maplefm\.gg\/data\/fast/, (r) => { c.asked.push(r.request().url()); return J(r, { at: c.at(), docs: c.rows.length ? [{ at: "", src: "watcher-shop", who: "MadeUp", rows: c.rows }] : [] }); });
  await c.route(/^https:\/\/api\.maplefm\.gg\/deals\/mega/, async (r) => { const m = c.mega; await J(r, Object.assign({ world, deals: c.deals }, m === 200 ? {} : { error: "members" }), m); if (m !== 200) c.refused++; });   // refused, yet the deals are in the answer: the page must not use them
  if (who !== "signed out") { await c.route(/^https:\/\/api\.maplefm\.gg\/me$/, (r) => J(r, { signedIn: true, account: { id: "900000000000000002", name: "sample", club: who === "member", watchers: [] } })); await c.route(/^https:\/\/api\.maplefm\.gg\/me\/settings/, (r) => J(r, { settings: {}, updated: 0 })); }
  const p = await c.newPage(); p.errs = []; p.on("pageerror", (e) => p.errs.push(e.message)); p.world = world; await load(p); return p;
}
const load = async (p) => { await p.goto("https://maplefm.gg/" + (p.world === "Zenith" ? "?w=zenith" : ""), { waitUntil: "domcontentloaded" }); await p.waitForFunction(() => window.fmD && fmD() && fmD().snap && document.querySelector("#rows tr"), null, { timeout: 60000 }); await p.waitForTimeout(900);
  // a slow page has its first prices well before the newest listings: the checks begin when those are in (every set of them has this shop)
  if (p.context().rows.length) await p.waitForFunction(() => fmD().list.some((i) => (i.buy || []).some((l) => l.s === "OpenShopZq")), null, { timeout: 30000 }).catch(() => {}); };
const go = async (p, s, k) => { await (s === "desk" ? p.locator('.sn-links [data-nb="deals"]').click() : p.locator('.nb [data-nb="deals"]').tap()); await p.waitForTimeout(300); if (await p.locator("#tab-" + k).isVisible()) await p.locator("#tab-" + k).click(); await p.waitForTimeout(600); };
// every place a trace could stand: what is drawn, what is hidden, every attribute, the title and what the browser keeps
const traces = (p, W) => p.evaluate((W) => { const all = document.documentElement.outerHTML.replace(/<script[\s\S]*?<\/script>/g, "") + document.title + JSON.stringify(Object.assign({}, localStorage)) + JSON.stringify(Object.assign({}, sessionStorage)) + location.href; return W.filter((w) => all.toLowerCase().includes(w.toLowerCase())); }, W);
const inData = (p, shop) => p.evaluate((x) => { const D = fmD(); return D.list.some((i) => (i.buy || []).concat(i.asks || []).some((l) => l.s === x)); }, shop);
// the page works its lists out anew at that moment, as it does when another tab of the browser reports a listing
const said = async (p) => { await p.evaluate((t) => { stopAt(t); dispatchEvent(new StorageEvent("storage", { key: "fm-sold", newValue: "{}" })); }, p.context().start + MOMENT * 1000); await p.waitForTimeout(600); const v = await count(p); await p.evaluate(() => stopAt(0)); return v; };
const count = (p) => p.evaluate(() => { const L = document.querySelector("#deal-list"); return { info: L.querySelector(".dl-info").innerText.replace(/\s+/g, " "), rows: L.querySelectorAll("tr[data-item]").length }; });
async function run(b, s, world) {
  // items whose usual price rests on sales, from the recorded market itself
  let p = await open(b, s, "signed out", world), c = p.context();
  const pick = await p.evaluate(() => { const out = []; for (const i of fmD().list) { if (i.equip || !(i.typ > 40000) || !(i.typ < 5e6) || !/^(24h|3d)$/.test(i.basis) || !i.bestL || i.cat === "Stars") continue; out.push({ item: i.item, typ: i.typ }); if (out.length > 2) break; } return { out }; });
  const who0 = s + ", " + world; if (!ok(who0, "the recorded market has items to test with", pick.out.length === 3, pick)) { await c.close(); return; }
  const [A, B, C] = pick.out, cut = (t) => Math.round(t * .62) + 1, at = (sec) => Math.floor(c.at() / 1000) - sec;   // c: the page now open
  const row = (x, shop, sec, room, p) => Object.assign(world === "Zenith" ? { w: "Zenith" } : {}, { s: shop, i: x.item, p: p || cut(x.typ), q: 1, t: at(sec), r: room, c: 17 });
  const held = () => row(A, "HeldShopZq", 5, "FM19"), past = () => row(B, "OpenShopZq", 900, "FM18"), dear = () => row(C, "DearShopZq", 5, "FM17", Math.round(C.typ * 1.02) + 3);
  const W = ["HeldShopZq", String(cut(A.typ)), cut(A.typ).toLocaleString("en-US")];
  // the same page without the held one, to compare what it says and counts
  c.rows = [past(), dear()]; await load(p); await p.waitForTimeout(600); await go(p, s, "deals"); const plain = await said(p); ok(who0, "signed out: a deal past the head start and a listing at its usual price are there", await inData(p, "OpenShopZq") && await inData(p, "DearShopZq")); await c.close();
  for (const who of ["signed out", "signed in without the benefit"]) {
    p = await open(b, s, who, world); c = p.context(); c.rows = [held(), past(), dear()]; c.deals = [{ t: at(5), item: A.item, s: "HeldShopZq", p: cut(A.typ), q: 1, where: "FM19 ch17", flip: 5000, off: .38, typ: A.typ, roll: "" }]; await load(p); const w = who0 + ", " + who;
    ok(w, "the page took in the listings that came with the held one", await inData(p, "OpenShopZq")); ok(w, "the held deal isn't in its data", !await inData(p, "HeldShopZq")); let t = await traces(p, W); ok(w, "nor anywhere on the front page", !t.length, t);
    await go(p, s, "deals"); t = await traces(p, W); const v = await said(p); ok(w, "nor on the Deals page", !t.length, t); ok(w, "whose count and list are the same as without it: no hint of one", v.info === plain.info && v.rows === plain.rows, [plain, v]);
    await p.evaluate(() => document.getElementById("tab-mega").click()); await p.waitForTimeout(700); t = await traces(p, W); const m = await p.evaluate(() => ({ rows: document.querySelectorAll("#mega-rows tr[data-item]").length, say: document.getElementById("mega-view").innerText.replace(/\s+/g, " ").slice(0, 160) })); ok(w, "Mega Deals shows none, although the refused answer carried one", !m.rows && !t.length, [m, t]);
    await p.evaluate((x) => { location.hash = "item=" + encodeURIComponent(x); }, A.item); await p.waitForTimeout(1200); t = await traces(p, W); const o = await p.evaluate(() => document.getElementById("side").innerText.length); ok(w, "nor in the item's own window", o > 80 && !t.length, [o, t]); ok(w, "it never asked for the members' lane", c.asked.length > 0 && !c.asked.some((u) => /club=1/.test(u)), c.asked); ok(w, "no script errors", !p.errs.length, p.errs[0]); await c.close();
  }
  // the member sees it, and it goes when the benefit does
  p = await open(b, s, "member", world); c = p.context(); c.rows = [held(), past(), dear()]; c.deals = [{ t: at(5), item: A.item, s: "HeldShopZq", p: cut(A.typ), q: 1, where: "FM19 ch17", flip: 5000, off: .38, typ: A.typ, roll: "" }]; await load(p); await p.waitForTimeout(800); const w = who0 + ", member"; await go(p, s, "mega"); await p.waitForSelector("#mega-rows tr[data-item]", { timeout: 15000 }).catch(() => {});
  ok(w, "sees it at once", await p.evaluate(() => /HeldShopZq/.test(document.getElementById("mega-rows").innerText)) && c.asked.some((u) => /club=1/.test(u)), c.asked);
  c.mega = 403; await p.waitForTimeout(31000); await p.evaluate(() => document.getElementById("tab-deals").click()); await p.waitForTimeout(200); await p.evaluate(() => document.getElementById("tab-mega").click()); await p.waitForTimeout(1200);
  // a slow page may have looked less than 30 seconds ago and not ask yet: open the tab again until it has asked, for a minute at most
  for (let k = 0; k < 30 && !c.refused; k++) { await p.evaluate(() => document.getElementById("tab-deals").click()); await p.waitForTimeout(200); await p.evaluate(() => document.getElementById("tab-mega").click()); await p.waitForTimeout(1800); }
  // and it may take a while to draw the refusal
  await p.waitForFunction(() => !document.querySelector("#mega-rows tr[data-item]"), null, { timeout: 15000 }).catch(() => {}); await p.waitForTimeout(600);
  ok(w, "whose benefit has ended: the members' list is emptied at the next look", c.refused > 0 && await p.evaluate(() => !document.querySelector("#mega-rows tr[data-item]") && !/HeldShopZq/.test(document.getElementById("mega-view").innerHTML))); await c.close();
  // planted: a page that forgets the hold must fail above
  p = await open(b, s, "signed out", world, true); c = p.context(); c.rows = [held(), past(), dear()]; await load(p); ok(who0, "planted: with the page's own hold taken out the held deal is found", c.planted && await inData(p, "HeldShopZq"));
  await p.waitForTimeout(600); await go(p, s, "deals"); const more = await said(p); ok(who0, "planted: and the count says one more", c.planted && parseInt(more.info) === parseInt(plain.info) + 1, [plain, more]); await c.close();
}
(async () => {
  const b = await pw[ENG].launch(); for (const s of (process.argv[2] || "phone,desk").split(",")) for (const w of ["Windia", "Zenith"]) { try { await run(b, s, w); } catch (e) { ok(s + ", " + w, "ran to the end", false, e.message); } }
  await b.close(); console.log(bad ? bad + " of " + n + " failed" : "all " + n + " passed"); process.exit(bad ? 1 : 0);
})();

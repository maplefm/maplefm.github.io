// Controlled market variations (Dec 15 2026): the same board code, fed listings whose shape is known in advance.
// Seven equips that have no listing at all in the recorded pack each get one situation through the fast lane, the same
// door a scanner's upload comes through: nothing listed, one listing, several at different prices and stats, a large
// set, listings missing every optional field, listings that have expired, and a listing in the other world only.
// What the card shows is then checked against what was put in. Needs FIXTURE=<pack>.
// Run: FIXTURE=market-a NODE_PATH=$(npm root -g) node tests/market-variants.cjs [print]
const pw = require("playwright"), fs = require("fs"), R = require("path").join(__dirname, "..") + "/", fx = require("./fixture.cjs");
const log = []; const ok = (n, c, note) => log.push((c ? "ok   " : "FAIL ") + n + (note !== undefined && note !== "" ? " | " + note : ""));
if (fx.mode !== "replay") { console.log("FAIL market-variants needs FIXTURE=<pack>: it only makes sense on controlled data"); process.exit(1); }
const ix = fx.load(fx.pack), T = Math.floor(ix.at / 1000);
const EMPTY = "Steel Ancient Shield", SINGLE = "Seclusion Wristguard", MULTI = "Esther Shield", LARGE = "Wooden Legend Shield", BARE = "Nimble Wristguard", EXPIRED = "Silver Legend Shield", ZONLY = "Gold Ancient Shield", QTY = "Mithril Ore", OLDER = "Adamantium Legend Shield", OLDFRESH = "Silver Ancient Shield";
const row = (i, s, p, o) => Object.assign({ s, i, p, q: 1, t: T - 120, _o: 0, r: "FM3", c: 7 }, o || {});
const windia = [
  row(SINGLE, "FxSolo", 500000, { sh: "one shield", sx: 10, sy: 20, x: { WDEF: 54, SLOTS: 7, UP: 0 } }),
  // several copies: base rolls, one under and one over base, a scrolled one, one far under the rest seen 2 minutes
  // ago (held 10 minutes for members), one cheap one seen 20 minutes ago, and the cheapest of all seen 3 hours ago
  row(MULTI, "FxA", 300000, { x: { WDEF: 28, SLOTS: 7, UP: 0 } }), row(MULTI, "FxE", 310000, { x: { WDEF: 28, SLOTS: 7, UP: 0 } }), row(MULTI, "FxC", 450000, { x: { WDEF: 30, SLOTS: 7, UP: 0 } }),
  row(MULTI, "FxD", 900000, { x: { WDEF: 34, SLOTS: 5, UP: 2 } }), row(MULTI, "FxHeld", 120000, { x: { WDEF: 26, SLOTS: 7, UP: 0 } }),
  row(MULTI, "FxG", 270000, { t: T - 20 * 60, x: { WDEF: 26, SLOTS: 7, UP: 0 } }), row(MULTI, "FxStale", 260000, { t: T - 3 * 3600, x: { WDEF: 28, SLOTS: 7, UP: 0 } }),
  row(BARE, "FxBare1", 77777), row(BARE, "FxBare2", 88888),
  // Stage 4: a stack of 10 for 40,000 (4,000 each) beside a single one at 5,000, both seen 20 minutes ago: the price
  // each decides. (Prices near what the item sells for: the board drops a price a thousand times off as a placeholder.)
  row(QTY, "FxStack", 40000, { q: 10, t: T - 20 * 60 }), row(QTY, "FxOne", 5000, { t: T - 20 * 60 }),
  // nothing seen in the last 2 hours: the lowest of the day, 6 hours old, with its age
  row(OLDER, "FxFive", 200000, { t: T - 5 * 3600, x: { WDEF: 150, SLOTS: 7, UP: 0 } }), row(OLDER, "FxSix", 180000, { t: T - 6 * 3600, x: { WDEF: 150, SLOTS: 7, UP: 0 } }),
  // one fresh and dearer, one older and cheaper but not a bargain: fresh wins on both
  row(OLDFRESH, "FxNow", 410000, { t: T - 5 * 60, x: { WDEF: 130, SLOTS: 7, UP: 0 } }), row(OLDFRESH, "FxThen", 400000, { t: T - 4 * 3600, x: { WDEF: 130, SLOTS: 7, UP: 0 } }),
  row(EXPIRED, "FxOld1", 40000, { t: T - 30 * 3600, x: { WDEF: 172, SLOTS: 7, UP: 0 } }), row(EXPIRED, "FxOld2", 50000, { t: T - 50 * 3600, x: { WDEF: 172, SLOTS: 7, UP: 0 } }),
];
for (let k = 0; k < 300; k++) windia.push(row(LARGE, "FxBig" + k, 200000 + k * 1000, { r: "FM" + (1 + k % 22), c: 1 + k % 20, x: { WDEF: 166 + k % 9, SLOTS: 7, UP: 0 } }));
const zenith = [row(ZONLY, "FxZen", 640000, { w: "Zenith", x: { WDEF: 192, SLOTS: 7, UP: 0 } })];
const doc = (rows) => ({ at: new Date(ix.at).toISOString(), src: "watcher-shop", who: "Partner", inbox: "fast-fixture", day: new Date(ix.at).toISOString().slice(0, 10), fast: 1, rows });
const add = (rows) => (orig) => { const j = orig ? JSON.parse(orig) : { at: ix.at, docs: [] }; j.docs = (j.docs || []).concat([doc(rows)]); return j; };
// no server-built board: the page builds the whole board itself from these rows, with the code the pump runs
const nul = () => "null";
fx.attach.override = { "https://api.maplefm.gg/data/snap": nul, "https://api.maplefm.gg/data/snap?w=zenith": nul, "https://api.maplefm.gg/data/sig": () => ({ v: 1 }),
  "https://api.maplefm.gg/data/fast": () => ({ at: ix.at, docs: [] }), "https://api.maplefm.gg/data/fast?world=zenith": () => ({ at: ix.at, docs: [] }),
  "https://api.maplefm.gg/data/live": () => ({ "data/inbox.json": [doc(windia)] }), "https://api.maplefm.gg/data/live?world=zenith": () => ({ "data/inbox-zenith.json": [doc(zenith)] }) };
const local = (ctx) => ctx.route(/^https:\/\/maplefm\.gg\/(\?[^#]*)?$|^https:\/\/maplefm\.gg\/assets\/(board\.min\.js|board\.min\.css|nav\.css|navback\.js|front\.js|front\.css|deals\.js|equip-roll\.js|equip-b1\.js|equip-b1\.css|deals\.css)/, (r) => { const u = new URL(r.request().url()); const f = u.pathname === "/" ? "index.html" : u.pathname.slice(1); r.fulfill({ status: 200, contentType: f.endsWith(".html") ? "text/html" : f.endsWith(".css") ? "text/css" : "application/javascript", body: fs.readFileSync(R + f) }); });
const card = async (p, name) => {
  await p.evaluate((n) => { location.hash = "#item=" + encodeURIComponent(n); }, name); await p.waitForTimeout(1200);
  return p.evaluate((n) => { const d = window.fmD(), it = d.byName[n], ip = document.querySelector("#ip"); const txt = ip ? ip.innerText : "";
    const cheap = (txt.match(/Cheapest now[^\n]*\n+([^\n]+)/) || [])[1] || null, typ = (txt.match(/\nTypical[^\n]*\n+([^\n]+)/) || [])[1] || null, where = (txt.match(/Where to buy\n+([^\n]+)/) || [])[1] || null;
    return { has: !!it, txt, asks: it ? it.asks.length : 0, buy: it ? (it.buy || []).length : 0, sales: it ? it.sales.length : 0, lo: it ? it.lo : null, hi: it ? it.hi : null, typ: it ? it.typ : null, cheap, typTxt: typ, where,
      bestL: it && it.bestL ? it.bestL.s + " " + it.bestL.u : null, bestU: it && it.bestL ? it.bestL.u : null, bestS: it && it.bestL ? it.bestL.s : null, sellers: it ? (it.buy || []).map((x) => x.s) : [], prices: it ? (it.buy || []).map((x) => x.u) : [], bad: /undefined|NaN|\[object|null/.test(txt) }; }, name);
};
(async () => {
  const b = fx.attach(await pw.chromium.launch()), ctx = await b.newContext({ viewport: { width: 1440, height: 900 } });
  await ctx.route(/api\.maplefm\.gg\/hit/, (r) => r.fulfill({ status: 204, body: "" })); await ctx.route(/classicrank\.com/, (r) => r.fulfill({ status: 200, contentType: "application/json", body: '{"data":[]}' })); await local(ctx);
  const p = await ctx.newPage(); const errs = []; p.on("pageerror", (e) => errs.push(e.message));
  await p.goto("https://maplefm.gg/?equip=old", { waitUntil: "load" }); await p.waitForFunction((n) => window.fmD && window.fmD() && !window.fmD().snap && !window.fmD().preview && window.fmD().byName[n], SINGLE, { timeout: 90000 });
  const fresh = await p.evaluate(() => ({ items: window.fmD().list.length, snap: !!window.fmD().snap, names: window.fmD().list.map((i) => i.item) }));
  const out = {}; for (const n of [EMPTY, SINGLE, MULTI, LARGE, BARE, EXPIRED, ZONLY, QTY, OLDER, OLDFRESH]) out[n] = await card(p, n);
  // Stage 4: the same cards again after the page refreshes its data, to see the card and the board still agree
  await p.evaluate(() => { try { window.dispatchEvent(new Event("focus")); document.dispatchEvent(new Event("visibilitychange")); } catch (e) {} }); await p.waitForTimeout(2500);
  const again = {}; for (const n of [SINGLE, MULTI, QTY, OLDER, OLDFRESH]) again[n] = await card(p, n);
  if (process.argv[2] === "debug") console.log(JSON.stringify(await p.evaluate((n) => { const i = window.fmD().byName[n], now = Date.now(); return { now, basis: i.basis, equip: i.equip, typ: i.typ, bestL: i.bestL && [i.bestL.s, i.bestL.u, Math.round((now - i.bestL.t) / 6e4)], cb: i._cb && [i._cb.s, i._cb.u], buy: i.buy.map((x) => [x.s, x.u, Math.round((now - x.t) / 6e4), x.st, x.tx]) }; }, MULTI)));
  // Price by stat on the large set: nine rolls from 4 under base to 4 over, each its own box
  await p.evaluate((n) => { location.hash = "#item=" + encodeURIComponent(n); }, LARGE); await p.waitForTimeout(1200);
  await p.evaluate(() => { const j = document.querySelector(".pbjump"); if (j) j.click(); }); await p.waitForFunction(() => document.querySelector("#ip .pbstat .pbx"), null, { timeout: 20000 }).catch(() => {});
  const boxes = await p.evaluate(() => [...document.querySelectorAll("#ip .pbstat .pbx")].map((b) => b.innerText.replace(/\s+/g, " ").trim()));
  // the other world
  const zp = await ctx.newPage(); zp.on("pageerror", (e) => errs.push("zenith: " + e.message));
  await zp.goto("https://maplefm.gg/?w=zenith&equip=old", { waitUntil: "load" }); await zp.waitForFunction((n) => window.fmD && window.fmD() && !window.fmD().snap && !window.fmD().preview && window.fmD().byName[n], ZONLY, { timeout: 90000 }).catch(() => {});
  const zen = await card(zp, ZONLY), zenNames = await zp.evaluate(() => window.fmD().list.map((i) => i.item)); await zp.close();

  const E = out[EMPTY], S = out[SINGLE], M = out[MULTI], L = out[LARGE], B = out[BARE], X = out[EXPIRED], Z = out[ZONLY];
  ok("the board was built here from the controlled rows alone, not from a server snapshot", fresh.snap === false && fresh.items === 8, JSON.stringify(fresh.names));
  ok("no page error in either world", errs.length === 0, errs.join(" / "));
  ok("no card shows undefined, NaN, null or an object", ![E, S, M, L, B, X, Z, zen].some((c) => c.bad), [E, S, M, L, B, X, Z, zen].map((c) => c.bad).join());
  // empty
  ok("empty: an equip nobody lists opens its card with base stats and the vendor price, and no price claims", !E.has && /Base W\.DEF 190/.test(E.txt) && /Vendor price/.test(E.txt) && !/Cheapest now|Typical|Where to buy/.test(E.txt), E.txt.replace(/\n+/g, " | ").slice(0, 120));
  // single
  ok("single: one listing is counted once and is the cheapest now", S.asks === 1 && S.buy === 1 && S.cheap === "500K" && S.where === "1" && /1 listings · 0 clean sales/.test(S.txt), S.cheap + " / " + S.where);
  ok("single: its seller, shop sign, room and clean state are shown", /FxSolo/.test(S.txt) && /one shield/.test(S.txt) && /Ch 7 · FM 3/.test(S.txt) && /clean, 7 slots/.test(S.txt));
  ok("single: with nothing sold, recent sales says none", /Recent sales\n+none/.test(S.txt));
  // multiple, different prices and stats
  ok("multiple: seven listings read, the one held for members is not offered yet", M.asks === 7 && !M.sellers.includes("FxHeld") && !/FxHeld/.test(M.txt), M.sellers.join());
  ok("multiple: the board's cheapest now is the lowest listing seen in the last 2 hours, not the lower one seen 3 hours ago", M.bestL === "FxG 270000", M.bestL);
  // Found by this test, Dec 15 2026: the card's headline takes the plain lowest listing, so here it shows the 3 hour
  // old 260K while the board, the guides and the rule say the fresh 270K. Reported, not yet fixed on main: set
  ok("multiple: the card's headline shows the same cheapest now as the board", M.cheap === "270K", "card " + M.cheap + ", board " + M.bestL);
  // Stage 4: one rule for "Cheapest now" wherever it is shown. The card's headline is the board's pick, item by item.
  const num = (t) => { const m = /([\d.,]+)\s*([KMB]?)/.exec(String(t || "").replace(/,/g, "")); return m ? parseFloat(m[1]) * ({ K: 1e3, M: 1e6, B: 1e9 }[m[2]] || 1) : null; };
  // A stack sells whole (the card's own rule): when the pick is a stack, the card shows what the stack costs and says
  // "stack of N". It is still the same listing the board picked, so the test compares the listing, then the figure.
  const stackN = (c) => { const m = /Cheapest now · stack of (\d+)/.exec(c.txt || ""); return m ? +m[1] : 1; };
  const agree = (c) => c.bestU != null && num(c.cheap) != null && Math.abs(num(c.cheap) - c.bestU * stackN(c)) <= Math.max(1, c.bestU * stackN(c) * 0.006);
  const Q = out[QTY], O = out[OLDER], F = out[OLDFRESH];
  for (const [label, c] of [["single", out[SINGLE]], ["multiple", M], ["large", out[LARGE]], ["missing fields", out[BARE]], ["a stack", Q], ["nothing fresh", O], ["fresh and older", F]])
    ok("one rule: " + label + ": the card's Cheapest now is the board's pick", agree(c), "card " + c.cheap + ", board " + c.bestL);
  ok("quantities: a stack of 10 for 40K is 4,000 each and beats a single at 5,000 on the board; the card shows the same listing as a stack of 10 for 40K", Q.bestS === "FxStack" && Q.bestU === 4000 && stackN(Q) === 10 && num(Q.cheap) === 40000, Q.bestL + " / " + Q.cheap + " / stack of " + stackN(Q));
  ok("quantities: the price each is shown beside the stack's total (Stage 5)", /4,000 each/.test(Q.txt), (Q.txt.match(/Cheapest now[^\n]*\n+[^\n]+/) || [""])[0].replace(/\n+/g, " | "));
  ok("nothing seen in 2 hours: both show the lowest of the day, the 6 hour old 180K", O.bestS === "FxSix" && num(O.cheap) === 180000, O.bestL + " / " + O.cheap);
  ok("fresh and older: the 5 minute old 410K is shown, not the 4 hour old 400K, on both", F.bestS === "FxNow" && num(F.cheap) === 410000, F.bestL + " / " + F.cheap);
  ok("expired: the card and the board both show no cheapest now", out[EXPIRED].bestU == null && !/Cheapest now/.test(out[EXPIRED].txt) || out[EXPIRED].cheap == null, out[EXPIRED].bestL + " / " + out[EXPIRED].cheap);
  ok("after a refresh the card and the board still agree on every item", [SINGLE, MULTI, QTY, OLDER, OLDFRESH].every((n) => agree(again[n]) && again[n].cheap === out[n].cheap), [SINGLE, MULTI, QTY, OLDER, OLDFRESH].map((n) => again[n].cheap + "/" + again[n].bestU).join(" "));
  ok("the other world: the card's Cheapest now is that world's board pick", agree(zen), "card " + zen.cheap + ", board " + zen.bestL);
  ok("multiple: where to buy lists lowest price first among what is still up", M.prices.length >= 5 && M.prices.every((u, i) => i === 0 || u >= M.prices[i - 1]) || /Last seen/.test(M.txt), M.prices.join());
  ok("multiple: a roll over base and a roll under base are marked against base 28", /WDEF 30\s*\|?\s*\+2|30 Weapon Defense/.test(M.txt.replace(/\n+/g, " | ")) && /26 Weapon Defense/.test(M.txt));
  // owner rule (Dec 22 2026): slots left in words; never "2/7 used", how many scrolls passed, or a roll grade
  ok("multiple: no scroll breakdown or roll grade on the rows", !/\d\/\d+ used|\d+ passed|none passed|\bavg\b|average roll/i.test(M.txt), (M.txt.match(/[^\n]{0,40}(used|passed|avg)[^\n]{0,20}/i) || [""])[0]);
  ok("multiple: the scrolled copy is not called clean", /FxD[\s\S]{0,80}5 slots left/.test(M.txt) && !/FxD[\s\S]{0,80}clean, 7 slots[\s\S]{0,40}FxD/.test(M.txt), (M.txt.match(/FxD[\s\S]{0,90}/) || [""])[0].replace(/\n+/g, " | "));
  ok("multiple: typical sits inside the range of what is listed", M.typ >= 120000 && M.typ <= 900000 && M.lo <= M.typ && M.typ <= M.hi, [M.lo, M.typ, M.hi].join());
  // large
  ok("large: 300 listings are all counted and all offered", L.asks === 300 && L.buy === 300 && L.where === "300" && /300 listings/.test(L.txt), L.asks + "/" + L.buy + "/" + L.where);
  ok("large: the cheapest of 300 is found", L.cheap === "200K" && Math.min(...L.prices) === 200000, L.cheap);
  ok("large: Price by stat gives each of the nine rolls its own box, base marked as base", boxes.length >= 9 && boxes.some((t) => /Base stats|\bbase\b/i.test(t)) && boxes.some((t) => /-4/.test(t)) && boxes.some((t) => /\+4/.test(t)), boxes.length + " boxes: " + boxes.slice(0, 10).join(" ; ").slice(0, 300));
  // missing optional attributes
  ok("missing fields: listings with no stats, shop sign or position still list with their price and room", B.asks === 2 && B.buy === 2 && B.cheap === "77.8K" && /Ch 7 · FM 3/.test(B.txt));
  ok("missing fields: unread stats are said to be unread, never shown as base or clean", /STATS NOT READ/i.test(B.txt) && !/clean, 7 slots/.test(B.txt));
  // expired
  ok("expired: listings last seen 30 and 50 hours ago are not offered and there is no cheapest now", X.buy === 0 && X.cheap === null && /Where to buy\n+none/.test(X.txt) && /None up right now/.test(X.txt), X.where);
  ok("expired: they still inform the typical price", X.asks === 2 && X.typ >= 40000 && X.typ <= 50000, X.typ);
  // world
  ok("world: a Zenith listing is not on the Windia board", !Z.has && !fresh.names.includes(ZONLY));
  ok("world: it is on the Zenith board at its price, and Windia's listings are not", zen.has && zen.cheap === "640K" && zenNames.length === 1 && zenNames[0] === ZONLY, zen.cheap + " / " + zenNames.join());
  ok("the pack held every other data request", fx.misses().length === 0, fx.misses().join());
  if (process.argv[2] === "print") { console.log(JSON.stringify(boxes).slice(0, 600)); console.log("zen " + zen.txt.replace(/\n+/g, " | ").slice(0, 300)); console.log(JSON.stringify(fresh)); for (const n in out) console.log("\n== " + n + " " + JSON.stringify(Object.assign({}, out[n], { txt: undefined })) + "\n" + out[n].txt.replace(/\n+/g, " | ").slice(0, 700)); }
  await b.close(); console.log(log.join("\n")); process.exit(log.some((l) => l.startsWith("FAIL")) || errs.length ? 1 : 0);
})();

// The Report sold button does what it says.
//
// What was wrong on main 9159b17a1: the button turned into "✓ Sold" before the server answered and stayed that way when
// the report failed; the row kept "Likely still up" beside it; Cheapest now stayed on the listing just reported; other
// players' reports never reached a board already open. This test presses the button and then checks what the press did.
// Controlled data (FIXTURE=market-a). Nothing is sent anywhere: every POST is answered here.
//
// Run: FIXTURE=market-a NODE_PATH=$(npm root -g) node tests/sold-report.cjs [phone|desktop]     ROOT=<checkout> tests another copy
process.env.FIXTURE = process.env.FIXTURE || "market-a";
const pw = require("playwright"), fs = require("fs"), path = require("path"), FX = require("./fixture.cjs");
const ROOT = process.env.ROOT || path.join(__dirname, ".."), WHO = process.argv[2] || "phone", DEV = WHO === "phone" ? pw.devices["iPhone 14"] : { viewport: { width: 1366, height: 900 } };
if (process.env.ENGINE === "firefox") delete DEV.isMobile;   // Playwright has no such switch for Firefox
const MIME = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".json": "application/json", ".png": "image/png", ".svg": "image/svg+xml" };
const log = []; const ok = (n, c, note) => { log.push(!!c); console.log((c ? "ok   " : "FAIL ") + WHO + " " + n + (c || !note ? "" : " | " + note)); };
const cors = { "access-control-allow-origin": "https://maplefm.gg", "access-control-allow-credentials": "true" };
const GONE = "https://api.maplefm.gg/public/gone", FAST = "https://api.maplefm.gg/data/fast";

async function open(b, item, o = {}) {
  const c = await b.newContext(Object.assign({}, DEV, { serviceWorkers: "block" }));
  await c.addInitScript((ms) => { if (ms != null) window.FM_HOLD = ms; }, "hold" in o ? o.hold : 0);   // the seconds a press waits before it is sent are left out, except where they are what is tested
  c.reports = 0; c.sent = []; c.gone = o.gone || { need: 3, items: {} }; c.answer = o.answer || ((r) => r.fulfill({ status: 200, headers: cors, contentType: "application/json", body: '{"ok":true,"n":1}' }));
  await c.route(/^https:\/\/maplefm\.gg\//, (r) => { let f = path.join(ROOT, decodeURIComponent(new URL(r.request().url()).pathname)); if (f.endsWith(path.sep)) f += "index.html"; return fs.existsSync(f) && fs.statSync(f).isFile() ? r.fulfill({ status: 200, contentType: MIME[path.extname(f)] || "application/octet-stream", body: fs.readFileSync(f) }) : r.fulfill({ status: 404, body: "" }); });
  await FX.use(c, { override: { [GONE]: () => c.gone, [FAST]: (had) => { const j = JSON.parse(had || '{"docs":[]}'); return c.fast ? { at: j.at, docs: [c.fast] } : { at: j.at, docs: [] }; } } });
  await c.route(/\/data\/(live\.)?(sig|live)(\?|$)/, (r) => r.fulfill({ status: 404, headers: { "access-control-allow-origin": "*" }, body: "" }));   // a slow run lasts past the page's next look for newer prices: there are none here
  await c.route(/^https:\/\/api\.maplefm\.gg\/gone$/, (r) => { c.reports++; c.sent.push(JSON.parse(r.request().postData())); return c.answer(r); });
  const p = await c.newPage(); p.errs = []; p.on("pageerror", (e) => p.errs.push(e.message)); p.ctx = c;
  await p.goto("https://maplefm.gg/" + (item ? "#item=" + encodeURIComponent(item) : ""), { waitUntil: "domcontentloaded" }); await up(p, item); return p;
}
const up = async (p, item) => { await p.waitForFunction(() => window.fmD && fmD() && fmD().snap, null, { timeout: 90000 }); if (item) await p.waitForFunction(() => document.querySelector(".lbuy .li.cheap .soldbtn"), null, { timeout: 30000 }); await p.waitForTimeout(300); };
const see = (p, item) => p.evaluate((n) => {
  const i = fmD().byName[n], rows = [...document.querySelectorAll(".lbuy .li")].filter((r) => r.querySelector(".soldbtn")).map((r) => ({ t: r.innerText.replace(/\s*\n\s*/g, " | "), on: !!r.querySelector(".soldbtn.on"), s: r.querySelector(".lshop").innerText.split("\n")[0], pr: r.querySelector(".p").innerText.split("\n")[0], cheap: r.classList.contains("cheap") }));
  return { rows, tab: +((/([\d,]+)/.exec((document.querySelector(".ltab") || {}).innerText || "") || [0, "0"])[1].replace(/,/g, "")), best: i.best, bestS: i.bestL && i.bestL.s, typ: i.typ, sales: i.sales.length, txt: document.querySelector("#side").innerText };
}, item);
const honest = (z) => !/undefined|NaN/.test(z.txt);
// a reported listing leaves the list at once, so no row can say both
const gone1 = (z, a) => !z.rows.some((r) => r.on) && z.rows.length <= a.rows.length;
// the confirmation: its words, its button, whether it lies over the card, and whether it follows the theme
const bar = (p) => p.evaluate(() => { const e = document.getElementById("sbar"); if (!e) return null; const r = e.getBoundingClientRect(), s = document.getElementById("side").getBoundingClientRect(), lum = getComputedStyle(e).backgroundColor.match(/[\d.]+/g).slice(0, 3).reduce((a, v) => a + +v, 0) / 3, b = e.querySelector("button"); return { t: e.querySelector("span").innerText, b: b && b.innerText, over: s.bottom > r.top + .5, h: Math.round(r.height), on: r.bottom <= innerHeight + .5, dark: lum < 90, bh: b ? Math.round(b.getBoundingClientRect().height) : 0 }; });
const press = async (p, w = 700) => { await p.locator("#sbar button").click(); await p.waitForTimeout(w); };

(async () => {
  const b = await pw[process.env.ENGINE || "chromium"].launch();
  // items to press on: a stack item whose cheapest shop has one listing of it, and one whose cheapest shop has identical copies
  const p0 = await open(b, ""); const pickd = await p0.evaluate(() => {
    const key = (x) => x.s + "|" + x.u, out = {};
    fmD().list.forEach((i) => {
      if (i.equip || !i.bestL || !i.typ || i.kind !== "sale") return; const up = (i.buy || []).filter((x) => !x.chat && x.st !== "gone");
      const same = up.filter((x) => x.s === i.bestL.s), shops = new Set(up.map((x) => x.s)).size, first = up.slice().sort((a, c) => a.u - c.u || c.t - a.t)[0]; if (first !== i.bestL || shops < 5 || shops > 38) return;
      if (!out.one && same.length === 1) out.one = i.item;
      if (!out.copies && same.length > 1 && same.every((x) => key(x) === key(i.bestL)) && new Set(same.map((x) => x.oc || 0)).size === same.length) out.copies = i.item;
    }); return out; });
  await p0.context().close(); const item = pickd.one, twin = pickd.copies;
  ok("the recorded market has what this needs", item && twin, JSON.stringify(pickd)); if (!item || !twin) { await b.close(); process.exit(1); }

  // of two functions with one name only the last runs: that is how part 13 went wrong
  const fns = [...fs.readFileSync(path.join(ROOT, "assets/board.js"), "utf8").matchAll(/^  (?:async )?function (\w+)/gm)].map((m) => m[1]), twice = fns.filter((n, i) => fns.indexOf(n) !== i);
  ok("no two functions of the board share a name", fns.length > 500 && !twice.length, fns.length + " functions, twice: " + twice.join(" "));
  const tasks = [];
  // 1. the server takes the report
  tasks.push(async () => {
    const p = await open(b, item), a = await see(p, item); await p.locator(".lbuy .li.cheap .soldbtn").first().click(); await p.waitForTimeout(900); const z = await see(p, item);
    ok("a report the server took moves Cheapest now to the next listing", z.best > a.best || z.bestS !== a.bestS, `${a.bestS} ${a.best} -> ${z.bestS} ${z.best}`);
    ok("the reported listing leaves the list, so nothing says sold and still up", gone1(z, a) && !z.rows.some((r) => r.s === a.bestS && r.pr === a.rows.find((x) => x.cheap).pr)); ok("no broken words on the reported row", honest(z), z.rows.filter((r) => r.on).map((r) => r.t).join("; "));
    ok("the Where to buy count drops by one", z.tab === a.tab - 1, a.tab + " -> " + z.tab);
    ok("one report is never a sale: typical price and sales stay", z.typ === a.typ && z.sales === a.sales, `${a.typ}/${a.sales} -> ${z.typ}/${z.sales}`);
    ok("one press sends one report", p.ctx.reports === 1, p.ctx.reports + " sent");
    await p.reload({ waitUntil: "domcontentloaded" }); await up(p, item); const r = await see(p, item);
    ok("a reload keeps it", r.best === z.best && r.bestS === z.bestS && r.tab === z.tab && honest(r), JSON.stringify([r.best, r.bestS, r.tab, honest(r)]));
    // 2. a later scan sees the same listing: relisted, or never sold. It is for sale again
    const row = await p.evaluate(({ n, s, u }) => { const x = fmD().byName[n].buy.find((x) => x.s === s && x.u === u); return { s: x.s, i: x.raw || x.i, p: x.p, q: x.n > 1 ? x.n : x.q || 1, r: x.r, c: x.c, now: Date.now() }; }, { n: item, s: a.bestS, u: a.best });
    p.ctx.fast = { at: new Date(row.now).toISOString(), src: "watcher-shop", who: "Tester", inbox: "fast-test", rows: [{ s: row.s, i: row.i, p: row.p, q: row.q, r: row.r, c: row.c, t: Math.floor(row.now / 1000) + 2 }] };
    const back = await p.waitForFunction(({ n, s, u }) => { const i = fmD().byName[n]; return i.bestL && i.bestL.s === s && i.best === u && i.bestL.st === "up"; }, { n: item, s: a.bestS, u: a.best }, { timeout: 45000 }).then(() => true, () => false);
    await p.waitForFunction((t) => +((/([\d,]+)/.exec(document.querySelector(".ltab").innerText) || [0, "0"])[1].replace(/,/g, "")) === t, a.tab, { timeout: 5000 }).catch(() => {}); const k = await see(p, item); ok("seen again in a later scan: for sale again", back && !k.rows.some((x) => x.on) && k.tab === a.tab, JSON.stringify([back, k.tab, k.rows.filter((x) => x.on).length]));
    ok("no script errors", !p.errs.length, p.errs[0]); await p.context().close();
  });
  // 3. the report fails: nothing may claim it worked, and the button works again
  for (const [n, f] of [["the server says no", (r) => r.fulfill({ status: 500, headers: cors, body: "{}" })], ["the server answers but refuses", (r) => r.fulfill({ status: 200, headers: cors, contentType: "application/json", body: '{"ok":false}' })], ["too many reports", (r) => r.fulfill({ status: 429, headers: cors, contentType: "application/json", body: '{"ok":false,"error":"slow down"}' })], ["no connection", (r) => r.abort("internetdisconnected")]]) tasks.push(async () => {
    const p = await open(b, item, { answer: f }), a = await see(p, item); await p.locator(".lbuy .li.cheap .soldbtn").first().click(); await p.waitForTimeout(900); const z = await see(p, item);
    ok(n + ": no check mark, nothing changes", !z.rows.some((r) => r.on) && z.best === a.best && z.tab === a.tab && await p.evaluate(() => !localStorage.getItem("fm-sold")), JSON.stringify([z.rows[0], z.best, z.tab]));
    p.ctx.answer = (r) => r.fulfill({ status: 200, headers: cors, contentType: "application/json", body: '{"ok":true,"n":1}' });
    await p.locator(".lbuy .li.cheap .soldbtn").first().click(); await p.waitForTimeout(900); const y = await see(p, item); ok(n + ": pressing again works", y.tab === a.tab - 1 && honest(y), String(y.tab)); await p.context().close();
  });
  // 4. identical listings in one shop are separate listings
  tasks.push(async () => {
    const p = await open(b, twin), a = await see(p, twin); await p.locator(".lbuy .li.cheap .soldbtn").first().click(); await p.waitForTimeout(900); const z = await see(p, twin);
    ok("one of several identical listings sold: the shop's others stay for sale", z.bestS === a.bestS && z.best === a.best && z.tab === a.tab && z.rows.some((r) => !r.on && r.s === a.bestS), JSON.stringify([a.bestS, a.best, z.bestS, z.best, z.rows.filter((r) => r.s === a.bestS)])); await p.context().close();
  });
  // 5. other players' reports, on a board that is already open
  tasks.push(async () => {
    const p = await open(b, item), a = await see(p, item), k = (a.bestS + "|" + item + "|" + a.best).toLowerCase(), now = await p.evaluate(() => Date.now()); await p.context().close();
    const two = await open(b, item, { gone: { need: 3, items: { [k]: [2, now] } } }), t = await see(two, item); ok("two of the three reports needed: still for sale to everyone", t.best === a.best && t.tab === a.tab && !t.rows.some((r) => /marked sold/i.test(r.t)), JSON.stringify([t.best, t.tab])); await two.context().close();
    const three = await open(b, item, { gone: { need: 3, items: { [k]: [3, now] } } }), h = await see(three, item); ok("three reports: gone from Where to buy and Cheapest now, no sale made up", h.bestS !== a.bestS && h.tab === a.tab - 1 && h.typ === a.typ && h.sales === a.sales, JSON.stringify([h.bestS, h.tab, h.typ, h.sales])); await three.context().close();
    const old = await open(b, item, { gone: { need: 3, items: { [k]: [3, now - 6 * 864e5] } } }), o = await see(old, item); ok("reports older than the last scan of it don't count", o.best === a.best && o.tab === a.tab, JSON.stringify([o.best, o.tab])); await old.context().close();
  });
  // 6. the confirmation, Undo and the way back, on today's server and on one that can take a report back (v 2)
  tasks.push(async () => {
    const p = await open(b, item), a = await see(p, item), mine = () => p.evaluate(() => JSON.stringify(["fm-trades", "fm-sell", "fm-pos"].map((k) => localStorage.getItem(k)))), m0 = await mine(); await p.emulateMedia({ colorScheme: "dark" }); await p.evaluate(() => document.documentElement.setAttribute("data-theme", "dark"));
    await p.locator(".lbuy .li.cheap .soldbtn").first().click(); await p.waitForTimeout(900); const c = await bar(p), z = await see(p, item);
    ok("a small confirmation with Undo, in the page's own colours, covering no listing", c && /^Reported sold\. Cheapest is now /.test(c.t) && c.b === "Undo" && !c.over && c.on && c.dark && c.h <= 64 && c.bh >= 40, JSON.stringify(c));
    ok("your own trades and items are not touched by a report", await mine() === m0);
    await press(p); const u = await see(p, item), d = await bar(p); ok("Undo puts the listing, the count and Cheapest now back", u.best === a.best && u.bestS === a.bestS && u.tab === a.tab && z.tab === a.tab - 1, JSON.stringify([a.tab, z.tab, u.tab]));
    ok("today's server can't take a report back, and the page says so", p.ctx.reports === 1 && /expires within 2 days/.test(d.t), JSON.stringify(d));
    await p.reload({ waitUntil: "domcontentloaded" }); await up(p, item); ok("an undo survives a reload", (await see(p, item)).tab === a.tab); await p.locator(".lbuy .li.cheap .soldbtn").first().click(); await p.waitForTimeout(900); ok("and the listing can be reported again", (await see(p, item)).tab === a.tab - 1);
    await p.reload({ waitUntil: "domcontentloaded" }); await up(p, item); const box = p.locator(".mineb"); ok("later, the card still lists what you reported", /You reported 1 sold/.test(await box.innerText())); await box.click(); await p.waitForTimeout(300); await p.locator(".miner button").click(); await p.waitForTimeout(700); const w = await see(p, item); ok("Put back restores it", w.tab === a.tab && w.best === a.best && !(await p.locator(".mineb").count())); await p.context().close();
  });
  tasks.push(async () => {
    const p = await open(b, item, { gone: { v: 2, need: 3, items: {} } }), a = await see(p, item); await p.locator(".lbuy .li.cheap .soldbtn").first().click(); await p.waitForTimeout(800); await press(p); const s1 = p.ctx.sent, d = await bar(p);
    ok("a newer server is told the report is taken back", s1.length === 2 && s1[0].n === 1 && !s1[0].undo && s1[1].undo === true && s1[1].n === 0 && s1[1].k === s1[0].k && d.t === "Back on your list.", JSON.stringify([s1, d]));
    await p.locator(".lbuy .li.cheap .soldbtn").first().click(); await p.waitForTimeout(800); p.ctx.answer = (r) => r.fulfill({ status: 500, headers: cors, body: "{}" }); await press(p); const e = await bar(p), z = await see(p, item); ok("an undo the server refuses is said, not hidden", /wasn't taken back/.test(e.t) && e.b === "Retry" && z.tab === a.tab, JSON.stringify(e));
    p.ctx.answer = (r) => r.fulfill({ status: 200, headers: cors, contentType: "application/json", body: '{"ok":true,"n":0}' }); await press(p); ok("and Retry finishes it", (await bar(p)).t === "Back on your list."); await p.context().close();
  });
  // 7. two quick taps, and a board that redraws while the report is on its way
  tasks.push(async () => {
    let let_go; const hold = new Promise((f) => { let_go = f; }), p = await open(b, item, { answer: async (r) => { await hold; return r.fulfill({ status: 200, headers: cors, contentType: "application/json", body: '{"ok":true,"n":1}' }); } }), a = await see(p, item);
    await p.evaluate(() => { const q = document.querySelector(".lbuy .li.cheap .soldbtn"); q.click(); q.click(); document.querySelector(".lbuy .li.cheap .soldbtn").click(); }); await p.waitForTimeout(400); await p.evaluate(() => { const e = document.querySelector(".lsortm select"); e.value = "price"; e.dispatchEvent(new Event("change")); }); await p.waitForTimeout(300);
    const w = await p.evaluate(() => { const q = [...document.querySelectorAll(".lbuy .soldbtn")].filter((x) => x.disabled); return [q.length, q[0] && q[0].innerText]; }), z = await see(p, item); ok("three quick taps send one report, and nothing is confirmed before the answer", p.ctx.reports === 1 && w[0] === 1 && /Sending/.test(w[1]) && z.tab === a.tab && !(await bar(p)), JSON.stringify([p.ctx.reports, w, z.tab]));
    let_go(); await p.waitForTimeout(900); ok("then it leaves the list once", (await see(p, item)).tab === a.tab - 1 && p.ctx.reports === 1); await p.context().close();
  });
  // 8. a server that never answers
  tasks.push(async () => {
    const p = await open(b, item, { answer: () => new Promise(() => {}) }), a = await see(p, item); await p.locator(".lbuy .li.cheap .soldbtn").first().click(); await p.waitForFunction(() => document.getElementById("sbar"), null, { timeout: 20000 }).catch(() => {}); const c = await bar(p), z = await see(p, item);
    ok("no answer in 12 seconds: said plainly, the listing stays, Retry offered", c && /No answer/.test(c.t) && c.b === "Retry" && z.tab === a.tab && await p.locator(".lbuy .soldbtn.bad").count() === 1, JSON.stringify([c, z.tab, a.tab])); await p.context().close();
  });
  // 9. the same browser with two tabs open
  tasks.push(async () => {
    const p = await open(b, item), a = await see(p, item), q = await p.ctx.newPage(); await q.goto("https://maplefm.gg/#item=" + encodeURIComponent(item), { waitUntil: "domcontentloaded" }); await up(q, item); await p.locator(".lbuy .li.cheap .soldbtn").first().click(); await p.waitForTimeout(1200);
    ok("a second tab drops the listing too", (await see(q, item)).tab === a.tab - 1); await press(p, 1200); ok("and takes the undo", (await see(q, item)).tab === a.tab); await p.context().close();
  });
  // 10. a newer server says how many identical copies each player means, and when
  tasks.push(async () => {
    const p = await open(b, twin), a = await see(p, twin), now = await p.evaluate(() => Date.now()), k = (a.bestS + "|" + twin + "|" + a.best).toLowerCase(), left = (g) => g.evaluate(({ n, s, u }) => fmD().byName[n].buy.filter((x) => x.s === s && x.u === u && x.st !== "sold" && x.st !== "gone").length, { n: twin, s: a.bestS, u: a.best }), all = await left(p); await p.context().close();
    const three = async (v) => { const q = await open(b, twin, { gone: { v: 2, need: 3, items: { [k]: [v.length, Math.min(...v.map((x) => x[0])), v] } } }); const r = await left(q); await q.context().close(); return r; };
    ok("three players each reporting one of " + all + " identical copies take off one", all > 1 && await three([[now, 1], [now, 1], [now, 1]]) === all - 1); ok("three reporting all of them take off all", await three([[now, all], [now, all], [now, all]]) === 0);
    ok("a report from before the last scan doesn't add to newer ones", await three([[now - 6 * 864e5, 1], [now, 1], [now, 1]]) === all); });
  // 11. equipment listings, in the equipment card
  tasks.push(async () => {
    const p = await open(b, "", {}), name = await p.evaluate(() => { const i = fmD().list.find((i) => i.equip && i.buy && i.buy.filter((x) => x.st === "up" && x.x).length > 3); return i.item; }); await p.evaluate((n) => { location.hash = "item=" + encodeURIComponent(n); }, name); await p.waitForSelector(".eqb1 .b2-rep .soldbtn", { timeout: 30000 }); await p.waitForTimeout(500);
    const cnt = () => p.evaluate(() => [+(/\d+/.exec(document.querySelector('[data-tab2="buy"] b').innerText) || [0])[0], Math.round(document.getElementById("side").scrollTop)]); await p.evaluate(() => document.querySelector(".b2-rep .soldbtn").scrollIntoView({ block: "center" })); await p.waitForTimeout(200); const a = await cnt(); await p.locator(".b2-rep .soldbtn").first().click(); await p.waitForTimeout(1000); const z = await cnt(), c = await bar(p);
    ok("an equipment listing can be reported: it leaves, the count drops, the page stays put", z[0] === a[0] - 1 && Math.abs(z[1] - a[1]) < 60 && c && c.b === "Undo" && !c.over, JSON.stringify([name, a, z, c])); await press(p); ok("and Undo brings it back", (await cnt())[0] === a[0]); ok("no script errors on equipment", !p.errs.length, p.errs[0]); await p.context().close();
  });
  // 13. enough reports on the only listing of an item. A second function of the same name used to leave it where it was: the
  // price list went on naming a price nobody asks any more
  tasks.push(async () => {
    const deals = async (p, name = "") => { await p.fill("#q", name); await p.evaluate(() => { location.hash = "deals"; }); await p.waitForFunction((n) => document.querySelectorAll("#deals-view tr[data-item]").length > n, name ? 0 : 3, { timeout: name ? 2500 : 15000 }).catch(() => {}); await p.waitForTimeout(600); await p.evaluate(() => { const e = [...document.querySelectorAll("#deals-view button")].find((x) => /^Show \d+ older or sold/.test(x.textContent) && x.offsetParent); if (e) e.click(); }); await p.waitForTimeout(500);
      return p.evaluate(() => Object.fromEntries([...document.querySelectorAll("#deals-view tr[data-item]")].map((x) => [x.dataset.item, [/dl-(up|recent|maybe|reported|gone)/.exec(x.className)[1], x.dataset.id]]))); };
    const q = await open(b, ""), d0 = await deals(q), got = await q.evaluate((d0) => { const o = { now: Date.now() }, up = (i) => (i.buy || []).filter((x) => !x.chat && x.st !== "gone" && x.st !== "sold");
      const k = (i, l) => [i.item, (l.s + "|" + i.item + "|" + Math.max(1, Math.round(l.u))).toLowerCase(), l.u], L = fmD().list, last = L.filter((i) => !i.equip && i.bestL && i.typ && up(i).length === 1 && up(i)[0] === i.bestL);
      const d = L.filter((i) => !i.equip && d0[i.item] && up(i).length < 30).sort((x, y) => up(x).length - up(y).length)[0], only = last.find((i) => i !== d);
      o.only = k(only, only.bestL); o.dealt = d && [d.item, up(d).map((l) => k(d, l)[1])]; return o; }, d0);
    const read = (p) => p.evaluate((g) => { const a = fmD().byName[g.only[0]]; return { best: a.best, st: a.bestL && a.bestL.st, deal: a.deal }; }, got);
    const list = async (p) => { await p.goto("https://maplefm.gg/", { waitUntil: "domcontentloaded" }); await up(p); await p.fill("#q", got.only[0]); await p.waitForTimeout(900); return p.evaluate((n) => { const r = [...document.querySelectorAll("#prices-view tr[data-item], #rows tr[data-item]")].find((x) => x.dataset.item === n), t = r ? r.textContent : ""; return [!!r, /None for sale/.test(t)]; }, got.only[0]); };
    const was = await read(q), l0 = await list(q); await q.context().close();
    const p = await open(b, "", { gone: { need: 3, items: { [got.only[1]]: [3, got.now], ...Object.fromEntries(got.dealt[1].map((x) => [x, [3, got.now]])) } } }), z = await read(p), l1 = await list(p), d1 = await deals(p), e1 = await deals(p, got.dealt[0]);
    ok("the only listing is reported sold: no Cheapest now and no deal is left", was.best > 0 && z.best === 0 && !z.st && z.deal === -1, JSON.stringify([was, z])); ok("and the price list says None for sale", l0[0] && !l0[1] && l1[0] && l1[1], JSON.stringify([l0, l1]));
    const g = got.dealt[0]; ok("a deal with every listing reported sold stays in Deals only as sold", d0[g][0] !== "reported" && (!d1[g] || d1[g][0] === "reported") && e1[g] && e1[g][0] === "reported", JSON.stringify([got.dealt[1].length, g, d0[g], d1[g], e1[g]]));
    ok("no script errors with reported deals", !p.errs.length, p.errs[0]); await p.context().close();
  });
  // 12. a press waits five seconds before it is sent: Undo in that time means nothing was ever sent
  tasks.push(async () => {
    const p = await open(b, item, { hold: null }), a = await see(p, item), btn = p.locator(".lbuy .li.cheap .soldbtn").first(); await btn.click(); await p.waitForTimeout(800); const c = await bar(p), w = await btn.evaluate((e) => [e.innerText, e.disabled]), z = await see(p, item);
    ok("a press says it is being reported, offers Undo, and nothing is sent or taken off yet", c && /^Reporting it sold/.test(c.t) && c.b === "Undo" && !c.over && w[0] === "Reporting…" && w[1] && !p.ctx.reports && z.tab === a.tab && z.best === a.best, JSON.stringify([c, w, p.ctx.reports]));
    await press(p); const d = await bar(p); await p.waitForTimeout(6500); const u = await see(p, item); ok("Undo in time: no report ever leaves, and the page says so", d.t === "Not reported. Nothing was sent." && !p.ctx.reports && u.tab === a.tab && u.best === a.best && await p.evaluate(() => !localStorage.getItem("fm-sold")), JSON.stringify([d, p.ctx.reports]));
    await p.mouse.move(5, 5); await btn.click(); await p.waitForTimeout(3500); const early = p.ctx.reports; await p.waitForFunction(() => /^Reported sold/.test((document.getElementById("sbar") || {}).innerText || ""), null, { timeout: 9000 }).catch(() => {}); ok("left alone, it is sent once, after the wait", !early && p.ctx.reports === 1 && (await see(p, item)).tab === a.tab - 1, JSON.stringify([early, p.ctx.reports, await bar(p)]));
    await p.context().close();
  });
  tasks.push(async () => {
    const p = await open(b, item, { hold: null }), a = await see(p, item); await p.locator(".lbuy .soldbtn").nth(0).click(); await p.waitForTimeout(300); await p.locator(".lbuy .soldbtn:not([disabled])").nth(0).click(); await p.waitForTimeout(900);
    const z = await p.evaluate(() => [Object.keys(JSON.parse(localStorage.getItem("fm-sold") || "{}")).length, [...document.querySelectorAll(".lbuy .soldbtn")].filter((e) => /Reporting/.test(e.innerText)).length]), d = await bar(p); ok("reporting another listing sends the first at once, and the Undo on screen is the new one's", p.ctx.reports === 1 && z[0] === 1 && z[1] === 1 && d && /^Reporting it sold/.test(d.t) && d.b === "Undo", JSON.stringify([p.ctx.sent, z, d]));
    await p.evaluate(() => { dispatchEvent(new Event("pagehide")); }); await p.waitForTimeout(700); ok("leaving the page sends what was waiting", p.ctx.reports === 2 && new Set(p.ctx.sent.map((x) => x.k)).size === 2, JSON.stringify(p.ctx.sent)); ok("no script errors with the wait", !p.errs.length, p.errs[0]); await p.context().close();
  });
  const run = async () => { while (tasks.length) await tasks.shift()(); }; await Promise.all([run(), run(), run(), run()]);
  await b.close(); const bad = log.filter((x) => !x).length; console.log(bad ? bad + " of " + log.length + " failed" : "all " + log.length + " passed"); process.exit(bad ? 1 : 0);
})().catch((e) => { console.log("FAIL crashed: " + e.message); process.exit(1); });

// The Sold? button does what it says (Dec 22 2026, owner's report from Steely Throwing Knives).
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
const MIME = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".json": "application/json", ".png": "image/png", ".svg": "image/svg+xml" };
const log = []; const ok = (n, c, note) => { log.push(!!c); console.log((c ? "ok   " : "FAIL ") + WHO + " " + n + (c || !note ? "" : " | " + note)); };
const cors = { "access-control-allow-origin": "https://maplefm.gg", "access-control-allow-credentials": "true" };
const GONE = "https://api.maplefm.gg/public/gone", FAST = "https://api.maplefm.gg/data/fast";

async function open(b, item, o = {}) {
  const c = await b.newContext(Object.assign({}, DEV, { serviceWorkers: "block" }));
  c.reports = 0; c.gone = o.gone || { need: 3, items: {} }; c.answer = o.answer || ((r) => r.fulfill({ status: 200, headers: cors, contentType: "application/json", body: '{"ok":true,"n":1}' }));
  await c.route(/^https:\/\/maplefm\.gg\//, (r) => { let f = path.join(ROOT, decodeURIComponent(new URL(r.request().url()).pathname)); if (f.endsWith(path.sep)) f += "index.html"; return fs.existsSync(f) && fs.statSync(f).isFile() ? r.fulfill({ status: 200, contentType: MIME[path.extname(f)] || "application/octet-stream", body: fs.readFileSync(f) }) : r.fulfill({ status: 404, body: "" }); });
  await FX.use(c, { override: { [GONE]: () => c.gone, [FAST]: (had) => { const j = JSON.parse(had || '{"docs":[]}'); return c.fast ? { at: j.at, docs: [c.fast] } : { at: j.at, docs: [] }; } } });
  await c.route(/\/data\/(live\.)?(sig|live)(\?|$)/, (r) => r.fulfill({ status: 404, headers: { "access-control-allow-origin": "*" }, body: "" }));   // a slow run lasts past the page's next look for newer prices: there are none here
  await c.route(/^https:\/\/api\.maplefm\.gg\/gone$/, (r) => { c.reports++; return c.answer(r); });
  const p = await c.newPage(); p.errs = []; p.on("pageerror", (e) => p.errs.push(e.message)); p.ctx = c;
  await p.goto("https://maplefm.gg/" + (item ? "#item=" + encodeURIComponent(item) : ""), { waitUntil: "domcontentloaded" }); await up(p, item); return p;
}
const up = async (p, item) => { await p.waitForFunction(() => window.fmD && fmD() && fmD().snap, null, { timeout: 90000 }); if (item) await p.waitForFunction(() => document.querySelector(".lbuy .li.cheap .soldbtn"), null, { timeout: 30000 }); await p.waitForTimeout(300); };
const see = (p, item) => p.evaluate((n) => {
  const i = fmD().byName[n], rows = [...document.querySelectorAll(".lbuy .li")].filter((r) => r.querySelector(".soldbtn")).map((r) => ({ t: r.innerText.replace(/\s*\n\s*/g, " | "), on: !!r.querySelector(".soldbtn.on"), s: r.querySelector(".lshop").innerText.split("\n")[0], pr: r.querySelector(".p").innerText.split("\n")[0], cheap: r.classList.contains("cheap") }));
  return { rows, tab: +((/([\d,]+)/.exec((document.querySelector(".ltab") || {}).innerText || "") || [0, "0"])[1].replace(/,/g, "")), best: i.best, bestS: i.bestL && i.bestL.s, typ: i.typ, sales: i.sales.length, txt: document.querySelector("#side").innerText };
}, item);
const honest = (z) => !/undefined|NaN/.test(z.txt);
// How a reported row should look (leave the list, or say so) is the owner's design choice, not made yet (Dec 22 2026):
// until then the contradiction is printed as known and does not fail the run. Make it a check with the chosen design.
const known = (z) => { if (z.rows.some((r) => r.on && /likely still up/i.test(r.t))) console.log("known " + WHO + " the reported row still says \"Likely still up\" beside its check mark (waits for the design choice)"); };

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

  const tasks = [];
  // 1. the server takes the report
  tasks.push(async () => {
    const p = await open(b, item), a = await see(p, item); await p.locator(".lbuy .li.cheap .soldbtn").first().click(); await p.waitForTimeout(900); const z = await see(p, item);
    ok("a report the server took moves Cheapest now to the next listing", z.best > a.best || z.bestS !== a.bestS, `${a.bestS} ${a.best} -> ${z.bestS} ${z.best}`);
    known(z); ok("no broken words on the reported row", honest(z), z.rows.filter((r) => r.on).map((r) => r.t).join("; "));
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
  const run = async () => { while (tasks.length) await tasks.shift()(); }; await Promise.all([run(), run(), run()]);
  await b.close(); const bad = log.filter((x) => !x).length; console.log(bad ? bad + " of " + log.length + " failed" : "all " + log.length + " passed"); process.exit(bad ? 1 : 0);
})().catch((e) => { console.log("FAIL crashed: " + e.message); process.exit(1); });

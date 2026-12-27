// A pressed deal opens the item on its own shop: first in the list, marked "This deal" once and on the screen, with a finger, a
// mouse or the Enter key. Found Dec 25 2026 on the recorded market: a deal at 110 opened on a shop asking 250, and only 43
// of 143 deals had their own shop first; 40 of them weren't in the opened list at all. An item opened from anywhere else
// keeps its usual order, and an order the visitor picks is kept as picked. A deal that sold out or left since says so, and one
// still held for members never shows. Best deals and Mega Deals (made-up member).
//
// Run: NODE_PATH=$(npm root -g) node tests/deal-first.cjs [phone,desk,short]     ALL=1 every deal   ENGINE=webkit|firefox   ROOT=<checkout>
process.env.FIXTURE = process.env.FIXTURE || "market-a";
const pw = require("playwright"), fs = require("fs"), path = require("path"), ROOT = process.env.ROOT || path.join(__dirname, ".."), FX = require("./fixture.cjs"), ENG = process.env.ENGINE || "chromium";
const SIZES = { phone: [390, 664], desk: [1366, 768], short: [382, 580], side: [951, 585], open: [669, 867] };
const MIME = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".json": "application/json", ".png": "image/png", ".svg": "image/svg+xml", ".woff2": "font/woff2" }, cors = { "access-control-allow-origin": "https://maplefm.gg", "access-control-allow-credentials": "true" };
const J = (r, j) => r.fulfill({ status: 200, headers: cors, contentType: "application/json", body: JSON.stringify(j) });
let bad = 0, n = 0; const ok = (s, t, c, note) => { n++; if (!c) bad++; console.log((c ? "ok   " : "FAIL ") + ENG + " " + s + ": " + t + (c || note === undefined ? "" : " | " + JSON.stringify(note).slice(0, 700))); };
async function open(b, s, o = {}) {
  const [w, h] = SIZES[s], touch = s !== "desk", c = await b.newContext(Object.assign({ viewport: { width: w, height: h }, hasTouch: touch, serviceWorkers: "block" }, ENG === "firefox" ? {} : { isMobile: touch })); c.deals = [];
  await c.route(/^https:\/\/maplefm\.gg\//, (r) => { let f = path.join(ROOT, decodeURIComponent(new URL(r.request().url()).pathname)); if (f.endsWith(path.sep)) f += "index.html"; return fs.existsSync(f) && fs.statSync(f).isFile() ? r.fulfill({ status: 200, contentType: MIME[path.extname(f)] || "application/octet-stream", body: fs.readFileSync(f) }) : r.fulfill({ status: 404, body: "" }); });
  await FX.use(c, {});
  await c.route(/classicrank\.com/, (r) => J(r, { data: [] })); await c.route(/\/live\/data\/icons\/(index|kai)\.json/, (r) => J(r, []));
  await c.route(/^https:\/\/api\.maplefm\.gg\/deals\/mega/, (r) => J(r, { world: "Windia", deals: c.deals }));
  await c.route(/^https:\/\/api\.maplefm\.gg\/data\/fast/, (r) => J(r, { at: Date.now(), docs: c.fast || [] }));
  if (o.member !== false) {
  await c.route(/^https:\/\/api\.maplefm\.gg\/me$/, (r) => J(r, { signedIn: true, account: { id: "900000000000000002", name: "sample", club: true, watchers: [] } })); await c.route(/^https:\/\/api\.maplefm\.gg\/me\/settings/, (r) => J(r, { settings: {}, updated: 0 })); }
  const p = await c.newPage(); p.errs = []; p.on("pageerror", (e) => /^ResizeObserver loop/.test(e.message) || p.errs.push(e.message));   /* a browser's own notice, no fault: the scrolling tables (hscroll.js) give it now and then in Safari's engine */ await p.goto("https://maplefm.gg/", { waitUntil: "domcontentloaded" }); await p.waitForFunction(() => window.fmD && fmD() && fmD().snap && document.querySelector("#rows tr"), null, { timeout: 60000 }); await p.waitForTimeout(500);
  // Mega Deals made up from the recorded market's own shops, plain items and equipment
  c.deals = await p.evaluate(() => { const at = Math.floor(Date.now() / 1000), out = []; for (const i of fmD().list) { const e = i.equip && i.rd && i.rd[0], x = e ? e.l : !i.equip && i.typ && (i.buy || []).find((x) => x.c && /^FM\d/.test(x.r || "") && x.u < i.typ * .8 && x.u > 500 && x.st === "up"), typ = e ? e.typ : i.typ; if (x && x.c && /^FM\d/.test(x.r || "") && typ * .95 > x.u && out.length < 40) out.push({ t: at - 600, item: i.item, s: x.s, p: x.u, q: 1, where: x.r + " ch" + x.c, flip: Math.round(typ * .95 - x.u), off: 1 - x.u / typ, typ, roll: e ? "clean" : "" }); } return out; });
  return p;
}
async function pressing(b, s) {
  const p = await open(b, s);
  for (const [k, q] of [["deals", "#deal-list"], ["mega", "#mega-list"]]) {
    const go = () => p.evaluate((k) => { const v = document.getElementById(k === "mega" ? "mega-list" : "deal-list"); if (!v.offsetHeight) document.getElementById("tab-" + k).click(); }, k);
    await p.waitForFunction((k) => !document.getElementById("tab-" + k).hidden, k); await go(); await p.waitForSelector(q + " [data-item]"); await p.waitForTimeout(400);
    const all = await p.evaluate((q) => [...document.querySelectorAll(q + " [data-item]")].map((e) => [e.dataset.item, !!fmD().byName[e.dataset.item].equip]), q);
    const some = (g) => { const x = all.filter((r) => r[1] === g), n = process.env.ALL ? x.length : 5; return x.filter((r, i) => i % Math.max(1, Math.floor(x.length / n)) === 0).slice(0, n); }, T = some(false).concat(some(true)), bad = []; let left = 0;
    for (let i = 0; i < T.length; i++) {
      const row = p.locator(q + ' [data-item="' + T[i][0].replace(/["\\]/g, "\\$&") + '"]').first(); if (!await row.count()) { left++; continue; }   // a listing turned a day old meanwhile
      const key = i % 3 === 1; await row.evaluate((e) => e.scrollIntoView({ block: "center" })); await p.waitForFunction(() => !document.documentElement.classList.contains("fm-scrolling")); if (key) { await row.focus(); await p.keyboard.press("Enter"); } else await row.click({ position: { x: 14, y: 8 } });
      const on = await p.waitForFunction(() => { const x = document.querySelector("#ip .came, #ip .b2-came"), r = x && x.getBoundingClientRect(); return !!r && r.height > 0 && r.top >= 0 && r.bottom <= innerHeight + 1 && [.1, .5, .9].every((a) => [.06, .3, .5].every((w) => x.contains(document.elementFromPoint(r.x + r.width * w, r.y + r.height * a)))) && ![...document.querySelectorAll(".sn-top")].some((e) => e.getClientRects().length) && x.innerText.split(/This deal/i).length === 2 && x === x.parentNode.querySelector(".li:not(.ncnote), .b2-shop"); }, null, { timeout: 7000 }).then(() => true, () => false);
      if (!on) bad.push([T[i][0], key ? "Enter" : "press", await p.evaluate(() => { const x = document.querySelector("#ip .came, #ip .b2-came"); return x ? [x.innerText.split(/This deal/i).length - 1 + " times", [...x.parentNode.children].indexOf(x), Math.round(x.getBoundingClientRect().top), innerHeight] : "no mark"; })]);
      await p.goBack(); await p.waitForFunction(() => !/item=/.test(location.hash)); await p.waitForTimeout(450); await go();   // the page goes back to the place it had
    }
    ok(s, (k === "mega" ? "Mega Deals" : "Best deals") + ": each pressed deal opens on its own shop, first, marked once and on the screen (" + (T.length - left) + ", " + T.filter((r) => r[1]).length + " of them equipment)", T.length - left > 3 && left < 3 && !bad.length, [bad.length, left, bad.slice(0, 6)]);
    if (k !== "deals") continue;
    const x = some(false)[0][0]; const y = p.locator(q + ' [data-item="' + x + '"]').first(); await y.evaluate((e) => e.scrollIntoView({ block: "center" })); await p.waitForFunction(() => !document.documentElement.classList.contains("fm-scrolling")); await y.click({ position: { x: 14, y: 8 } }); await p.waitForSelector("#ip .came"); const v = () => p.evaluate(() => [...document.querySelectorAll("#ip .lbuy .li")].filter((e) => e.offsetHeight && !e.matches(".ncnote, .lmore")).map((e) => e.matches(".came")));
    await p.evaluate(() => { const e = document.querySelector("#ip .lsortm select"); e.value = "-price"; e.dispatchEvent(new Event("change")); }); await p.waitForTimeout(300); let L = await v(); ok(s, "an order the visitor picks is kept as picked", L.length < 3 || !L[0], L.length);
    await p.goBack(); await p.waitForTimeout(300); await p.evaluate((x) => { location.hash = "#item=" + encodeURIComponent(x); }, x); await p.waitForSelector("#ip .lbuy .li"); await p.waitForTimeout(400); L = await v(); ok(s, "the same item opened another way marks no shop", L.length > 0 && !L.includes(true), L.length); await p.goBack(); await p.waitForTimeout(300);
  }
  ok(s, "no script errors", !p.errs.length, p.errs); await p.context().close();
}
// a shop whose channel or room wasn't read is still that shop: marked once, and never said to be gone
async function noplace(b, s) {
  const p = await open(b, s), q = "#deal-list"; const cut = await p.evaluate(() => { let n = 0; fmD().list.forEach((i) => { const L = new Set((i.buy || []).concat(i.bestL || [], (i.rd || []).map((r) => r.l).filter(Boolean))); L.forEach((x) => { n++; if (n % 2) x.c = 0; else { x.c = 0; x.r = ""; } }); }); return n; });
  await p.evaluate(() => document.getElementById("tab-deals").click()); await p.waitForSelector(q + " [data-item]"); await p.waitForTimeout(400);
  const all = await p.evaluate((q) => [...new Set([...document.querySelectorAll(q + " tr[data-item]")].map((e) => e.dataset.item))].map((n) => [n, !!fmD().byName[n].equip]), q), T = all.filter((x) => !x[1]).slice(0, 5).concat(all.filter((x) => x[1]).slice(0, 5)), bad = [];
  for (const [n, eq] of T) { const e = p.locator(q + ' tr[data-item="' + n.replace(/["\\]/g, "\\$&") + '"]').first(); await e.evaluate((e) => e.scrollIntoView({ block: "center" })); await p.waitForFunction(() => !document.documentElement.classList.contains("fm-scrolling")); await e.click({ position: { x: 14, y: 8 } });
    const on = await p.waitForFunction(() => { const x = document.querySelector("#ip .came, #ip .b2-came"); return x && x.offsetHeight && x.innerText.split(/This deal/i).length === 2 && !document.querySelector("#ip .camegone, #ip .b2-gone"); }, null, { timeout: 7000 }).then(() => true, () => false);
    if (!on) bad.push([n, eq ? "equipment" : "plain", await p.evaluate(() => { const g = document.querySelector("#ip .camegone, #ip .b2-gone"); return g ? g.textContent : "no mark"; })]); await p.goBack(); await p.waitForFunction(() => !/item=/.test(location.hash)); await p.waitForTimeout(450); }
  ok(s, "a deal whose channel or room wasn't read is marked too, never called gone (" + T.length + ")", cut > 1000 && T.length > 6 && !bad.length, [cut, T.length, bad]); ok(s, "no script errors", !p.errs.length, p.errs); await p.context().close();
}
// Sold out or gone since: the item says so in words, on the screen, and no other shop carries the mark. And the members'
// head start: a visitor's page that is handed a deal still held shows it nowhere, not as a deal, not as the marked shop, not
// in the count and not in the address
async function gone(b, s) {
  const p = await open(b, s, { member: false }), q = "#deal-list"; await p.evaluate(() => document.getElementById("tab-deals").click()); await p.waitForSelector(q + " [data-item]"); await p.waitForTimeout(400);
  const T = await p.evaluate((q) => { const r = [...document.querySelectorAll(q + " [data-item]")].map((e) => e.dataset.item); return [r.find((n) => !fmD().byName[n].equip && fmD().byName[n].buy.length > 3), r.find((n) => fmD().byName[n].equip && fmD().byName[n].rd[0].l && fmD().byName[n].buy.length > 3)]; }, q);
  const press = async (n) => { const e = p.locator(q + ' [data-item="' + n + '"]').first(); await e.evaluate((e) => e.scrollIntoView({ block: "center" })); await p.waitForFunction(() => !document.documentElement.classList.contains("fm-scrolling")); await e.click({ position: { x: 14, y: 8 } }); await p.waitForSelector("#ip .lbuy .li, #ip .b2-shop, #ip .b2-gone"); await p.waitForTimeout(1300); };
  const see = () => p.evaluate(() => { const n = document.querySelector("#ip .camegone, #ip .b2-gone"), r = n && n.getBoundingClientRect(), m = document.querySelector("#ip .came, #ip .b2-came"); return { ink: n ? getComputedStyle(n.querySelector("small") || n).color === getComputedStyle(document.querySelector("#ip")).color : false, note: n && n.offsetHeight ? n.textContent : "", on: !!r && r.top >= 0 && r.bottom <= innerHeight && r.height < 70,   /* across the list, not squeezed into its price column */ mark: m ? m.innerText.replace(/\s+/g, " ") : "", shops: document.querySelectorAll("#ip .lbuy .li:not(.dealgone), #ip .b2-shop").length }; });
  const back = async () => { await p.goBack(); await p.waitForFunction(() => !/item=/.test(location.hash)); await p.waitForTimeout(450); };
  for (const [k, n] of T.entries()) for (const how of ["left the list", "seen gone", "was the only one"]) {
    const was = await p.evaluate(([n, how]) => { const i = fmD().byName[n], x = i.equip ? i.rd[0].l : i.bestL, w = [i.buy, x.st]; if (how === "seen gone") x.st = "gone"; else if (how === "was the only one") i.buy = []; else i.buy = i.buy.filter((y) => y !== x); window.__put = () => { i.buy = w[0]; x.st = w[1]; }; return x.u; }, [n, how]);
    await press(n); const v = await see();
    ok(s, (k ? "equipment" : "a plain item") + " whose shop " + how + ": says so on the screen, and marks no other shop", /isn't up any more, or wasn't seen again/.test(v.note) && v.on && v.ink && !v.mark && (how === "was the only one" ? !/others/.test(v.note) : v.shops > 0 && /Here are the others/.test(v.note)) && !/\d/.test(v.note), [n, was, v]);
    await p.evaluate(() => window.__put()); await back();
  }
  // a deal for the members' first 10 minutes arrives on a visitor's page
  const n = await p.evaluate((q) => [...document.querySelectorAll(q + " [data-item]")].map((e) => fmD().byName[e.dataset.item]).filter((i) => !i.equip).sort((a, b) => b.typ - a.typ)[0].item, q), h = await p.evaluate((n) => { const i = fmD().byName[n]; return { u: Math.floor(i.bestL.u * .7), dear: Math.round(i.typ * 1.7), was: i.buy.length }; }, n); const at = Math.floor(await p.evaluate(() => Date.now()) / 1000);
  p.context().fast = [{ at: new Date(at * 1000).toISOString(), src: "watcher-shop", who: "Guest", rows: [{ s: "HeldSample", i: n, p: h.u, q: 1, t: at - 5, r: "FM7", c: 3 }, { s: "OpenSample", i: n, p: h.dear, q: 1, t: at - 5, r: "FM7", c: 3 }] }];
  await p.evaluate(() => { const real = Date.now; Date.now = () => real() + 4e4; document.dispatchEvent(new Event("visibilitychange")); });
  const came = await p.waitForFunction((n) => fmD().byName[n].buy.some((x) => x.s === "OpenSample"), n, { timeout: 60000 }).then(() => true, () => false); ok(s, "the page took the newer listings in (so the next lines test something)", came);
  await press(n); const v = await p.evaluate(([n, h]) => ({ list: fmD().byName[n].buy.some((x) => x.s === "HeldSample"), len: fmD().byName[n].buy.length - h.was, page: document.documentElement.outerHTML.includes("HeldSample"), url: location.href, first: (document.querySelector("#ip .came") || {}).innerText || "" }), [n, h]);
  ok(s, "a deal still held for members is nowhere on a visitor's page: list, count, marked shop, source", !v.list && v.len === 1 && !v.page && !!v.first && !/HeldSample|OpenSample/.test(v.first), [h, v]);
  ok(s, "the address names the item only, never a shop, place or price", /#item=[^&]*(&deals)?$/.test(v.url) && !/[?&](s|p|L|c|r)=/.test(v.url), v.url);
  ok(s, "no script errors", !p.errs.length, p.errs); await p.context().close();
}
(async () => {
  const b = await pw[ENG].launch();
  for (const s of (process.argv[2] || "phone,desk").split(",")) for (const f of [pressing, noplace, gone]) if (!process.env.PART || process.env.PART === f.name) await f(b, s).catch((e) => ok(s, "crashed", false, e.message.slice(0, 600)));
  await b.close(); console.log(bad ? bad + " of " + n + " failed" : "all " + n + " passed"); process.exit(bad ? 1 : 0);
})().catch((e) => { console.log("FAIL crashed: " + e.message); process.exit(1); });

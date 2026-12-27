// The window that opens for one item: its buttons do what they say where a player can see it, once each, and the shops
// under a stat can be read on any phone. Recorded market pack.
//
// Run: NODE_PATH=$(npm root -g) node tests/item-window.cjs [phone,narrow,tablet,desk]     ENGINE=webkit|firefox
process.env.FIXTURE = process.env.FIXTURE || "market-a";
const pw = require("playwright"), fs = require("fs"), path = require("path"), ROOT = process.env.ROOT || path.join(__dirname, ".."), FX = require("./fixture.cjs"), ENG = process.env.ENGINE || "chromium";
const SIZES = { phone: [390, 664], duo: [382, 580], duoOpen: [669, 867], narrow: [320, 568], tablet: [820, 1106], desk: [1366, 768] };
const MIME = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".json": "application/json", ".png": "image/png", ".svg": "image/svg+xml", ".woff2": "font/woff2" };
let bad = 0, n = 0; const ok = (s, t, c, note) => { n++; if (!c) bad++; console.log((c ? "ok   " : "FAIL ") + ENG + " " + s + ": " + t + (c || note === undefined ? "" : " | " + JSON.stringify(note).slice(0, 500))); };
async function open(b, s, at) {
  const [w, h] = SIZES[s], c = await b.newContext({ viewport: { width: w, height: h }, hasTouch: s !== "desk", serviceWorkers: "block" });
  await c.route(/^https:\/\/maplefm\.gg\//, (r) => { let f = path.join(ROOT, decodeURIComponent(new URL(r.request().url()).pathname)); if (f.endsWith(path.sep)) f += "index.html"; return fs.existsSync(f) && fs.statSync(f).isFile() ? r.fulfill({ status: 200, contentType: MIME[path.extname(f)] || "application/octet-stream", body: fs.readFileSync(f) }) : r.fulfill({ status: 404, body: "" }); });
  const ix = await FX.use(c, {}); await c.route(/^https:\/\/api\.maplefm\.gg\/data\/card\?/, (r) => { const e = ix.entries["https://api.maplefm.gg/data/snap"]; r.fulfill({ status: 200, contentType: e.type, body: FX.body(ix, e), headers: { "access-control-allow-origin": "https://maplefm.gg", "access-control-allow-credentials": "true" } }); }); await c.route(/^https:\/\/classicrank\.com\//, (r) => r.fulfill({ status: 200, contentType: "application/json", body: '{"data":[]}' }));
  const p = await c.newPage(); p.errs = []; p.on("pageerror", (e) => { if (!/^ResizeObserver loop/.test(e.message)) p.errs.push(e.message); });   // Safari's notice that a size changed twice in one frame: nothing is lost by it
  await p.goto("https://maplefm.gg/" + at, { waitUntil: "domcontentloaded" });
  await p.waitForFunction(() => window.fmD && fmD() && fmD().snap && !fmD().preview, null, { timeout: 90000 }); await p.waitForTimeout(600); return p;
}
const btn = (p, t) => p.locator("#ip .panelbtns .pbtn", { hasText: t }).first();
const mid = (l) => l.evaluate((e) => e.scrollIntoView({ block: "center" }));   // the window is drawn again now and then: Playwright's own scrolling gives up on that
const press = async (p, s, l) => { await mid(l); if (s === "desk") await l.click(); else await l.tap(); await p.waitForTimeout(500); };
const at = (p) => p.evaluate(() => ({ open: /bigcard|sheet/.test(document.body.className), item: (document.querySelector("#ip") || { dataset: {} }).dataset.item, tab: document.body.dataset.tab, top: Math.round(document.getElementById("side").scrollTop) }));
const first = async (p, s) => { const r = p.locator("#rows tr[data-item]").nth(12), it = await r.getAttribute("data-item"); await mid(r); await p.waitForTimeout(200); if (s === "desk") await r.locator("td").first().click(); else await r.tap(); await p.waitForTimeout(900); return it; };

async function buttons(b, s) {
  for (const it of ["Work Gloves", "Steely Throwing Knives"]) {
    const p = await open(b, s, "#item=" + encodeURIComponent(it)); await p.waitForSelector("#ip .panelbtns"); await p.waitForTimeout(700);
    const r = await p.evaluate(() => [...document.querySelectorAll("#side button")].filter((e) => e.getClientRects().length && /watch|sell list|stat alert|log a trade/i.test(e.innerText)).map((e) => e.innerText.trim()));
    const want = ["☆ Watch", "+ Sell list"].concat(it === "Work Gloves" ? ["🔔 Stat alert"] : [], ["+ Log a trade"]);
    ok(s, it + ": each button is there once, with nothing to unfold first", r.join("|") === want.join("|"), r);
    const w = await p.evaluate(() => { const e = document.querySelector("#side .cstar"), q = e.getBoundingClientRect(); const t = document.elementFromPoint(q.x + q.width / 2, q.y + q.height / 2), G = document.createRange(); G.selectNodeContents(e); const g = G.getBoundingClientRect(); return { seen: e.contains(t), in: q.right <= innerWidth && g.width <= q.width && g.height < 30 }; }); ok(s, it + ": Watch is in view without scrolling, whole", w.seen && w.in, w);
    // the keyboard stays where it was, though the window is drawn again
    await p.locator("#side .cstar").focus(); await p.keyboard.press("Enter"); await p.waitForTimeout(400);
    let f = await p.evaluate(() => [document.activeElement.className, document.activeElement.getAttribute("aria-pressed"), document.activeElement.textContent]); ok(s, it + ": Watch by keyboard keeps the keyboard's place and says Watching", /cstar/.test(f[0]) && f[1] === "true" && /Watching/.test(f[2]), f);
    await btn(p, "Sell list").focus(); await p.keyboard.press("Enter"); await p.waitForTimeout(500);
    f = await p.evaluate(() => [document.activeElement.textContent, (document.getElementById("sayit") || {}).textContent, JSON.parse(localStorage.getItem("fm-sell") || "[]").map((x) => [x.i, x.q])]); ok(s, it + ": Sell list by keyboard keeps its place, and it is said", /^In sell list/.test(f[0]) && f[1] === it + " is on your sell list" && JSON.stringify(f[2]) === JSON.stringify([[it, 1]]), f);
    // pressed again: the list opens, nothing is added
    await press(p, s, btn(p, "In sell list")); let a = await at(p); const q = await p.evaluate(() => { const e = [...document.querySelectorAll("#sell-view tr")].find((x) => x.offsetHeight && x.innerText.trim() && x.closest("tbody")); return { row: e && e.innerText.slice(0, 60), sell: JSON.parse(localStorage.getItem("fm-sell") || "[]").map((x) => x.q) }; });
    ok(s, it + ": pressed again it opens the sell list and adds nothing", !a.open && a.tab === "sell" && q.sell.join() === "1", [a, q]);
    await p.goBack(); await p.waitForTimeout(1300); a = await at(p); const v = await btn(p, "In sell list").evaluate((e) => { const r = e.getBoundingClientRect(); return [Math.round(r.top), Math.round(r.bottom), innerHeight]; }); ok(s, it + ": Back opens the item again, with that button still on the screen", a.open && a.item === it && a.tab === "prices" && v[0] > 0 && v[1] < v[2], [a, v]);
    ok(s, it + ": no script errors", !p.errs.length, p.errs); await p.context().close();
  }
}
async function trade(b, s) {
  for (const from of ["prices", "deals"]) {
    const p = await open(b, s, from === "deals" ? "#deals" : ""); let it;
    const kb = s === "desk"; if (from === "prices" && kb) { const r = p.locator("#rows tr[data-item]").nth(12); it = await r.getAttribute("data-item"); await mid(r); await r.focus(); await p.keyboard.press("Enter"); await p.waitForTimeout(900); }
    else if (from === "prices") it = await first(p, s); else { const r = p.locator("#deals-view tr[data-item]:visible").nth(3); it = await r.getAttribute("data-item"); await mid(r); if (kb) { await r.focus(); await p.keyboard.press("Enter"); } else await r.locator(".dl-nm").first().tap(); await p.waitForTimeout(900); }
    const a0 = await at(p); ok(s, "from " + from + ": the item opens", a0.open && a0.item === it, [a0, it]); if (!a0.open) { await p.context().close(); continue; }
    await press(p, s, btn(p, "Log a trade")); await p.waitForTimeout(400);
    const f = await p.evaluate(() => { const e = document.getElementById("pos-paid"), r = e.getBoundingClientRect(), t = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2); return { top: t === e, foc: document.activeElement === e, item: document.getElementById("pos-item").value }; }), a = await at(p);
    ok(s, "from " + from + ": Log a trade shows the form, with the item in it and nothing over it", f.top && f.foc && f.item === it && !a.open, [f, a]);
    await p.goBack(); await p.waitForTimeout(1300); const c = await at(p); ok(s, "from " + from + ": Back opens the item again", c.open && c.item === it, c);
    await p.goBack(); await p.waitForTimeout(900); const d = await at(p), z = await p.evaluate((it) => { const e = [...document.querySelectorAll("tr[data-item]")].find((x) => x.dataset.item === it && x.offsetHeight), r = e && e.getBoundingClientRect(); return r ? [Math.round(r.top), Math.round(r.bottom), innerHeight] : null; }, it); ok(s, "from " + from + ": and Back again is the list, with that item in view", !d.open && (d.tab === from || from === "deals" && d.tab === "mega") && !!z && z[0] > 0 && z[1] < z[2], [d, z]);
    if (kb) { const k = await p.evaluate(() => [document.activeElement.dataset.item || document.activeElement.tagName]); ok(s, "from " + from + " by keyboard: and the keyboard is on that item's row again", k[0] === it, k); }
    await p.goForward(); await p.waitForTimeout(1200); const e = await at(p); ok(s, "from " + from + ": Forward is the item once more", e.open && e.item === it, e);
    ok(s, "from " + from + ": no script errors", !p.errs.length, p.errs); await p.context().close();
  }
}
// a buyer walks to the place: on one line, with the seller's whole name, at every phone width
async function shops(b, s) {
  const p = await open(b, s, "#item=" + encodeURIComponent("Blade of Harmony")); await p.waitForSelector("#ip .b2-tr"); await p.waitForTimeout(500);
  for (const row of [false, true]) { const what = row ? "shops under a stat" : "all listings"; if (row) await press(p, s, p.locator("#ip button.b2-tr, #ip [data-row], #ip .b2-tr[role=button]").first());
  for (const w of s === "desk" ? [1366, 1100] : s === "phone" ? [320, 344, 360, 375, 390, 430] : [SIZES[s][0]]) {
    await p.setViewportSize({ width: w, height: SIZES[s][1] }); await p.waitForTimeout(700);
    const r = await p.evaluate(() => { const L = [...document.querySelectorAll("#ip .b2-shop")].filter((e) => e.offsetHeight), bad = []; const lines = (e) => { const g = document.createRange(); g.selectNodeContents(e); return new Set([...g.getClientRects()].map((x) => Math.round(x.top))).size; };
      L.forEach((e) => { const pn = e.querySelector(".b2-wh > .pin"), b = pn ? pn.lastChild : e.querySelector(".b2-wh b"),   // the place is the map button
         n = e.querySelector(".b2-ign, .b2-wh .b2-mut"), k = [...e.children].map((x) => x.getBoundingClientRect()), hit = k.some((x, i) => k.some((y, j) => j > i && x.left < y.right - 1 && y.left < x.right - 1 && x.top < y.bottom - 1 && y.top < x.bottom - 1)); const o = e.getBoundingClientRect(); if (lines(b) > 1 || (pn || b).getBoundingClientRect().right > e.querySelector(".b2-wh").getBoundingClientRect().right + 1 || n.scrollWidth > n.clientWidth + 1 || lines(n) > 2 || hit || k.some((x) => x.right > o.right + 1)) bad.push([b.textContent, lines(b), n.innerText, n.scrollWidth - n.clientWidth, hit]); });
      return { n: L.length, bad: bad.slice(0, 4), wide: document.documentElement.scrollWidth - innerWidth }; });
    ok(s, what + " at " + w + " px: the place on one line, the seller's whole name, nothing over anything", r.n > (row ? 0 : 5) && !r.bad.length && r.wide <= 0, r);
  } }
  if (s === "phone") { await p.goto("about:blank"); await p.goto("https://maplefm.gg/#item=" + encodeURIComponent("Steely Throwing Knives"), { waitUntil: "domcontentloaded" }); await p.waitForSelector("#ip .li .lshop b", { timeout: 60000 }); await p.waitForTimeout(700);
    // the recorded names are all 11 letters; the site takes 12, and wide ones
    for (const tab of ["Where to buy", "Recent sales"]) { await press(p, s, p.locator("#ip .ltab", { hasText: tab }).first());
      // both lists are sorted from one box on phones (the five headings didn't fit at 360 px), and nothing in it is cut
      for (const w of [320, 344, 360, 390]) { await p.setViewportSize({ width: w, height: 664 }); await p.waitForTimeout(300); const g = await p.evaluate(() => { const v = (q) => [...document.querySelectorAll("#ip " + q)].filter((e) => e.offsetHeight), m = v(".lsortm"), r = m[0] && m[0].querySelector("select").getBoundingClientRect(), t = m[0] && m[0].querySelector("span").getBoundingClientRect(); return { heads: v(".lsort").length, boxes: m.length, box: r && [Math.round(r.left), Math.round(r.right), Math.round(r.height)], gap: r && Math.round(r.left - t.right), w: innerWidth }; });
        ok(s, tab + " at " + w + " px: one Sort by box, whole, no headings", g.heads === 0 && g.boxes === 1 && g.box[1] <= g.w - 8 && g.box[1] > g.w - 30 && g.box[2] >= 44 && g.gap >= 6, g); }
      // each sort draws the window again: it must not slip under the finger (the bar on top was 69 px with the buttons, 59 with the name)
      for (const [w, h] of [[360, 740], [390, 844]]) { await p.setViewportSize({ width: w, height: h }); const go = []; for (const y of [200, 600]) { await p.evaluate((y) => { document.getElementById("side").scrollTop = y; }, y); await p.waitForTimeout(350); const at = () => p.evaluate(() => document.getElementById("side").scrollTop), a = await at();
          for (let k = 0; k < 8; k++) { await p.locator("#ip .lsortm select").first().selectOption(k % 2 ? "price" : "-price"); await p.waitForTimeout(150); } go.push([a, await at()]); } ok(s, tab + " at " + w + " px: eight sorts leave the window where it was", go.every((g) => g[0] > 150 && Math.abs(g[0] - g[1]) <= 1), go); }
      const sel = p.locator("#ip .lsortm select").first(), px = () => p.evaluate(() => [...document.querySelectorAll("#ip .li .p")].filter((e) => e.offsetHeight).slice(0, 12).map((e) => { const m = /([\d.,]+)\s*([KMB]?)/.exec(e.innerText); return +m[1].replace(/,/g, "") * ({ K: 1e3, M: 1e6, B: 1e9 }[m[2]] || 1); }));
      await sel.focus(); await sel.selectOption("-price"); await p.waitForTimeout(400); const dn = await px(); ok(s, tab + ": Highest price sorts it, and the box keeps its place", dn.length > 5 && dn.every((x, i) => !i || x <= dn[i - 1]) && await p.evaluate(() => document.activeElement.tagName === "SELECT"), dn);
      await sel.selectOption(tab === "Recent sales" ? "seen" : "price"); await p.waitForTimeout(300);
      for (const w of [320, 344, 360, 375, 390, 430]) { await p.setViewportSize({ width: w, height: 664 }); await p.waitForTimeout(600); const c = await p.evaluate(() => { const L = [...document.querySelectorAll("#ip .li")].filter((e) => e.offsetHeight), k = document.createTreeWalker(document.getElementById("ip"), 4), T = ["MoonWarriorX", "WWMMWWMMWWMM", "OnyxMageMoon"]; let t, m = 0; while ((t = k.nextNode())) if (t.parentElement.closest(".li") && /^seller\d+$/i.test(t.data.trim())) t.data = T[m++ % 3]; const bad = []; L.forEach((e) => e.querySelectorAll("b, small, .lshop *").forEach((x) => { if (x.offsetHeight && x.scrollWidth > x.clientWidth + 1 && getComputedStyle(x).display !== "inline") bad.push(x.textContent.slice(0, 30)); })); return { rows: L.length, names: m, bad: bad.slice(0, 4), wide: document.documentElement.scrollWidth - innerWidth }; });
        ok(s, tab + " of an ordinary item at " + w + " px: names of 12 letters are whole", c.rows > 10 && !c.bad.length && c.wide <= 0, c); } } }
  ok(s, "shops: no script errors", !p.errs.length, p.errs); await p.context().close();
}
// new prices arrive while the window is open, and it is drawn again: the open map, its shop's button and the keyboard stay,
// and a map somebody closed stays closed
async function arrives(b, s) {
  const p = await open(b, s, "#item=" + encodeURIComponent("Steely Throwing Knives")); await p.waitForSelector(".lbuy .li .pin"); await p.waitForTimeout(3000);
  const anew = () => p.evaluate(() => { const e = document.querySelector(".lbuy .li .pin"); dispatchEvent(new StorageEvent("storage", { key: "fm-sold", newValue: "{}" })); return e !== document.querySelector(".lbuy .li .pin"); });
  const see = () => p.evaluate(() => ({ map: document.querySelectorAll(".pinpop").length, open: [...document.querySelectorAll('.pin[aria-expanded="true"]')].map((e) => [...document.querySelectorAll(".lbuy .li .pin")].indexOf(e)), card: /bigcard|sheet/.test(document.body.className), on: [...document.querySelectorAll(".lbuy .li .pin")].indexOf(document.activeElement), tab: document.activeElement.classList.contains("ltab") && document.activeElement.textContent }));
  const pin = p.locator(".lbuy .li .pin").nth(1); await mid(pin); await pin.focus(); if ((await see()).map === 0) await p.keyboard.press("Enter"); await p.waitForTimeout(300); const was = await see(), did = await anew(); await p.waitForTimeout(300); let v = await see();
  ok(s, "new prices arrive: the open map stays, with its shop's button and the keyboard on it", did && was.map === 1 && v.map === 1 && v.open.join() === "1" && v.on === 1, [did, was, v]);
  const where = () => p.evaluate(() => [Math.round(document.querySelectorAll(".lbuy .li .pin")[1].getBoundingClientRect().top), document.querySelector("#side .wtitle").classList.contains("named")]), y0 = await where(), ys = []; for (let k = 0; k < 3; k++) { ys.push(await p.evaluate(() => { dispatchEvent(new StorageEvent("storage", { key: "fm-sold", newValue: "{}" })); return document.querySelector("#side .wtitle").classList.contains("named"); })); await p.waitForTimeout(300); ys.push(await where()); }
  ok(s, "the list and the bar over it stay exactly where they are each time prices arrive", ys.every((v) => typeof v === "boolean" ? v === y0[1] : v.join() === y0.join()), [y0, ys]);
  await p.keyboard.press("Escape"); await p.waitForTimeout(450); const shut = await see(); await anew(); await p.waitForTimeout(300); v = await see(); ok(s, "Escape closes the map and leaves the window open; the map stays closed when prices arrive, and the keyboard keeps its place", shut.map === 0 && shut.card && v.card && v.map === 0 && !v.open.length && v.on === 1, [shut, v]);
  await p.locator(".wtb .ltab").nth(1).focus(); await p.keyboard.press("Enter"); await p.waitForTimeout(400); const t = (await see()).tab; await anew(); await p.waitForTimeout(200); v = await see(); ok(s, "and so does the keyboard on Recent sales", !!t && v.tab === t, [t, v]);
  ok(s, "arriving prices: no script errors", !p.errs.length, p.errs); await p.context().close();
}
// the same window over another page (an item page, a guide): everything in its bar is on the screen, apart, and can be pressed
async function popup(b, s) {
  const p = await open(b, s, "?card=1&page=work-gloves#item=Work%20Gloves"); await p.waitForSelector("#side .cstar"); await p.waitForTimeout(700);
  const v = await p.evaluate(() => { const E = [...document.querySelectorAll("#side .wtitle :is(a, button, img)")].filter((e) => e.getClientRects().length), R = E.map((e) => e.getBoundingClientRect()), n = (i) => (E[i].getAttribute("aria-label") || E[i].textContent || E[i].tagName).trim();
    return { n: E.filter((e) => !e.matches("img")).length, out: E.map((e, i) => i).filter((i) => R[i].left < 0 || R[i].right > innerWidth).map(n), over: E.flatMap((e, i) => E.map((f, j) => i < j && R[i].left < R[j].right - 1 && R[j].left < R[i].right - 1 && R[i].top < R[j].bottom - 1 && R[j].top < R[i].bottom - 1 ? n(i) + " / " + n(j) : "").filter(Boolean)), hit: E.map((e, i) => i).filter((i) => !E[i].matches("img") && !E[i].contains(document.elementFromPoint(R[i].x + R[i].width / 2, R[i].y + R[i].height / 2))).map(n) }; });
  ok(s, "over another page: both links, Watch, the link, the picture and the close button are on the screen, apart and in reach", v.n === 6 && !v.out.length && !v.over.length && !v.hit.length, v);
  const x = await p.evaluate(() => { const r = document.querySelector("#side .wtitle .x.sheetx").getBoundingClientRect(); return [r.width, r.height]; }); if (s !== "desk") ok(s, "over another page: the close button is a finger wide and high", x[0] >= 44 && x[1] >= 44, x);
  ok(s, "over another page: no script errors", !p.errs.length, p.errs); await p.context().close();
}
(async () => {
  const b = await pw[ENG].launch(process.env.PW_EXE ? { executablePath: process.env.PW_EXE } : {}), T = [];
  for (const s of (process.argv[2] || "phone,duo,duoOpen,narrow,tablet,desk").split(",")) [buttons, trade, shops, arrives, popup].forEach((f) => T.push(() => f(b, s).catch((e) => ok(s, "ran to the end", false, e.message.slice(0, 400)))));
  const run = async () => { let t; while ((t = T.shift())) await t(); }; await Promise.all([run(), run(), run()]);
  await b.close(); console.log(bad ? bad + " of " + n + " failed" : "all " + n + " passed"); process.exit(bad ? 1 : 0);
})().catch((e) => { console.log("FAIL crashed: " + e.message); process.exit(1); });

// The player market page, two faults found on the live site Dec 22 2026:
//   1. on phones the bottom bar covered "+ Sell an item", so a tap opened Training or Earn instead of the form;
//   2. an opened listing put the clean price beside scrolled gear (a +16 MATT Dark Manute asking 3.3M beside "50K (clean)").
// Every result is what a player gets: where the tap lands, and which prices the page says. Made-up sellers, nothing is sent.
// Run: NODE_PATH=$(npm root -g) node tests/market-listing-ux.cjs [chromium|firefox|webkit]      SHOTS=<dir> also saves pictures
const pw = require("playwright"), fs = require("fs"), path = require("path"), R = path.join(__dirname, "..");
const eng = process.argv[2] || "chromium", PAGE = process.env.PAGE || path.join(R, "market.html"), SHOTS = process.env.SHOTS || "";
const log = []; const ok = (n, c, x) => log.push((c ? "ok   " : "FAIL ") + n + (c ? "" : " | " + JSON.stringify(x)));
const t = Math.floor(Date.now() / 1000);
const L = (n, item, price, o) => Object.assign({ id: "00000000a" + n, item, qty: 1, price, stats: "", note: "", detail: "", shot: "", ign: "MoMaple", seller: { id: "1", name: "maplemo", avatar: "", trades: 0 }, seen: null, created: t - 7200, updated: t - 7200, expires: t + 5e5, status: "active", source: "site", thread: "", world: "Windia" }, o);
const LIST = [
  L(1, "Dark Manute", 3300000, { stats: "+16 MATT", note: "Avg option with 16 matt" }),
  L(2, "Dark Manute", 3300000, { detail: "M.ATT 16 · 0 slots" }),                      // stats only from the seller's screenshot
  L(3, "Claw Attack Scroll: Intermediate", 690000),
  L(4, "Steel Slain", 2450000, { stats: "35 ATT, clean" }),
  L("a", "Steel Slain", 2450000),                                                       // gear with no stats given: nobody knows it's clean
  L("b", "White Label Ring", 2200000),                                                  // a cash ring: no slots, no rolls, one price
].concat([5, 6, 7, 8, 9].map((n) => L(n, "Claw Attack Scroll: Intermediate", 700000 + n)));
const ROWS = [{ item: "Dark Manute", equip: true, cat: "Equips", typ: 49999 }, { item: "Steel Slain", equip: true, cat: "Weapons", typ: 1894443 }, { item: "Claw Attack Scroll: Intermediate", cat: "Scrolls", typ: 710000 }, { item: "White Label Ring", cat: "Cash", typ: 2600000 }];
const json = (r, b) => r.fulfill({ status: 200, contentType: "application/json", headers: { "access-control-allow-origin": "https://maplefm.gg", "access-control-allow-credentials": "true" }, body: JSON.stringify(b) });
(async () => {
  const b = await pw[eng].launch();
  async function open(view, hash) {
    const ctx = await b.newContext(Object.assign({ colorScheme: "light", deviceScaleFactor: SHOTS ? 2 : 1 }, view));
    await ctx.route(/^https?:\/\//, (r) => {
      const u = new URL(r.request().url()), f = path.join(R, decodeURIComponent(u.pathname));
      if (u.host === "api.maplefm.gg") {
        const one = /^\/market\/(\w+)$/.exec(u.pathname);
        if (one) return json(r, Object.assign({ _: 1 }, LIST.find((l) => l.id === one[1])));
        if (u.pathname === "/market") return json(r, u.searchParams.get("mine") ? { signedIn: false } : { listings: LIST });
        return r.fulfill({ status: 204, body: "" });
      }
      if (/summary-public\.json/.test(u.pathname)) return json(r, { world: "Windia", rows: ROWS });
      if (u.host === "maplefm.gg" && u.pathname === "/market.html") return r.fulfill({ status: 200, contentType: "text/html", body: fs.readFileSync(PAGE) });
      if (u.host === "maplefm.gg" && fs.existsSync(f) && fs.statSync(f).isFile()) return r.fulfill({ path: f });
      if (/fonts\.g/.test(u.host)) return SHOTS ? r.continue() : r.abort();
      return r.fulfill({ status: 404, body: "" });
    });
    const p = await ctx.newPage(); p.errs = []; p.on("pageerror", (e) => p.errs.push(e.message));
    await p.goto("https://maplefm.gg/market.html" + (hash || "")); await p.waitForSelector(hash ? ".dt .price" : ".tile", { timeout: 15000 }); await p.waitForTimeout(400);
    return p;
  }
  const mob = eng === "firefox" ? {} : { isMobile: true };
  for (const [n, w, h] of [["phone", 390, 844], ["small phone", 360, 640], ["foldable", 669, 835], ["computer", 1440, 900]]) {
    const p = await open(Object.assign({ viewport: { width: w, height: h } }, w < 700 ? Object.assign({ hasTouch: true }, mob) : {}));
    await p.locator("#fab").scrollIntoViewIfNeeded();   // floating today, part of the page on phones in PR 1060: either way it must be reachable
    const g = await p.evaluate(() => { const f = document.getElementById("fab"), r = f.getBoundingClientRect(), pts = [[0.5, 0.5], [0.1, 0.5], [0.9, 0.5], [0.5, 0.12], [0.5, 0.88]].map((k) => document.elementFromPoint(r.left + r.width * k[0], r.top + r.height * k[1])); return { mine: pts.filter((e) => e && f.contains(e)).length, inView: r.top >= 0 && r.bottom <= innerHeight, top: pts.map((e) => e && (e.id || e.className || e.tagName)) }; });
    ok(n + ": nothing covers + Sell an item", g.mine === 5 && g.inView, g);
    if (SHOTS && w !== 360) await p.screenshot({ path: path.join(SHOTS, "sell-button-" + n + ".png") });
    const c = await p.evaluate(() => { const r = document.getElementById("fab").getBoundingClientRect(); return [r.left + r.width / 2, r.top + r.height / 2]; });
    if (w < 700) await p.touchscreen.tap(c[0], c[1]); else await p.mouse.click(c[0], c[1]);   // a real tap on that spot, whatever is on top
    await p.waitForTimeout(500);
    ok(n + ": tapping it opens the selling form", /market\.html#new$/.test(p.url()) && /List an item/.test(await p.innerText("#view").catch(() => "")), p.url());
    ok(n + ": no script errors", !p.errs.length, p.errs); await p.context().close();
  }
  for (const [n, id, item] of [["scrolled gear", 1, "Dark Manute"], ["gear with only a stats screenshot", 2, "Dark Manute"], ["clean gear with stats typed in", 4, "Steel Slain"], ["gear with no stats given", "a", "Steel Slain"]]) {
    const p = await open({ viewport: { width: 1440, height: 900 } }, "#l=00000000a" + id), x = await p.innerText(".dt");
    ok(n + ": its own price and stats show", x.includes(item) && /3\.3M|2\.45M/.test(x), x.slice(0, 200));
    ok(n + ": no typical or clean price beside it", !/typical|\(clean\)|50K|1\.89M|% (under|over)|fair price/i.test(x), (x.match(/.*(typical|clean\)|under|over).*/gi) || []).join(" / "));
    ok(n + ": the way to its prices stays", (await p.$$(".dt a[href^='/#item=']")).length === 1);
    if (SHOTS && id === 1) await p.screenshot({ path: path.join(SHOTS, "opened-scrolled-computer.png") });
    await p.context().close();
    if (SHOTS && id === 1) { const q = await open(Object.assign({ viewport: { width: 390, height: 844 }, hasTouch: true }, mob), "#l=00000000a1"); await q.screenshot({ path: path.join(SHOTS, "opened-scrolled-phone.png") }); await q.context().close(); }
  }
  let p = await open({ viewport: { width: 1440, height: 900 } });
  const tiles = await p.$$eval("a.tile", (a) => a.map((e) => ({ id: e.hash.slice(-1), t: e.innerText.replace(/\s+/g, " "), hot: e.classList.contains("hot") })));
  const cmp = /% (under|over)|fair price/, tile = (id) => tiles.find((x) => x.id === id) || { t: "" };
  ok("list: no gear tile says under, over or fair, or is lit up as a deal", ["1", "2", "4", "a"].every((id) => tile(id).t && !cmp.test(tile(id).t) && !tile(id).hot), tiles.filter((x) => cmp.test(x.t)));
  ok("list: scrolls and cash items still do", cmp.test(tile("3").t) && /15% under/.test(tile("b").t), [tile("3"), tile("b")]);
  if (SHOTS) await p.screenshot({ path: path.join(SHOTS, "list-computer.png") });
  await p.context().close();
  p = await open({ viewport: { width: 1440, height: 900 } }, "#l=00000000ab"); let x = await p.innerText(".dt");
  ok("a cash ring keeps its comparison", /Typical on the board\s*2\.6M/.test(x) && /15% under/.test(x), x.slice(0, 300)); await p.context().close();
  p = await open({ viewport: { width: 1440, height: 900 } }, "#l=00000000a3"); x = await p.innerText(".dt");
  ok("a scroll keeps its comparison: typical price and the share under or over", /Typical on the board\s*710K/.test(x) && /fair price|% (under|over)/.test(x), x.slice(0, 300));
  await b.close(); console.log(log.join("\n")); process.exit(log.some((l) => l.startsWith("FAIL")) ? 1 : 0);
})().catch((e) => { console.log(log.join("\n")); console.error("CRASH (not a pass, not a catch)", e); process.exit(2); });

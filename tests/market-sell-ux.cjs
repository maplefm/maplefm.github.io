// The player market: where "+ Sell an item" sits. It floated over the page: on phones the bottom bar covered it, so a tap opened
// Training or Earn (found Dec 22 2026), and lifted above the bar it covered listings. It belongs in the page, above the listings.
// Run: NODE_PATH=$(npm root -g) node tests/market-sell-ux.cjs [chromium|firefox|webkit]      PAGE=<file>  SHOTS=<dir> saves pictures
const pw = require("playwright"), fs = require("fs"), path = require("path"), R = path.join(__dirname, "..");
const eng = process.argv[2] || "chromium", PAGE = process.env.PAGE || path.join(R, "market.html"), SHOTS = process.env.SHOTS || "";
const log = []; const ok = (n, c, x) => log.push((c ? "ok   " : "FAIL ") + n + (c ? "" : " | " + JSON.stringify(x)));
const t = Math.floor(Date.now() / 1000);
const L = (i, item, price, o) => Object.assign({ id: ("000000c0" + i).padEnd(10, "0"), item, qty: 1, price, stats: "", note: "", detail: "", shot: "", ign: ["MoMaple", "TestSeller", "ClawTester"][i % 3], seller: { id: String(i), name: "maplemo", avatar: "", trades: 0 }, seen: null, created: t - 3600 * (i + 1), updated: t - 7200, expires: t + 5e5, status: "active", source: "site", thread: "", world: "Windia" }, o);
const LIST = [["Steel Slain", 1500000, { stats: "34 ATT, clean" }], ["Claw Attack Scroll: Intermediate", 690000, { qty: 3 }], ["Dark Manute", 3300000, { stats: "+16 MATT" }], ["Power Elixir", 4900, { qty: 100 }], ["Work Gloves", 6500000, { stats: "10 ATT" }], ["Maple Leaf", 5200000], ["White Label Ring", 2200000], ["Maple Racing Glove", 900000], ["Gloves Attack Scroll: Intermediate", 8800000], ["Orange Mushroom Cap", 120, { qty: 200 }], ["Overall Armor DEX Scroll: Intermediate", 740000], ["Steel Slain", 2450000, { stats: "35 ATT, clean" }]].map((a, i) => L(i + 1, a[0], a[1], a[2]));
const ROWS = [{ item: "Claw Attack Scroll: Intermediate", cat: "Scrolls", typ: 710000 }, { item: "White Label Ring", cat: "Cash", typ: 2600000 }];
const VIEWS = [["phone", 390, 844, 1], ["small-phone", 360, 640, 1], ["phone-sideways", 844, 390, 1], ["foldable", 669, 835, 1], ["foldable-sideways", 871, 547, 1], ["phone-with-browser-bars", 390, 620, 1], ["phone-sideways-with-browser-bars", 844, 330, 1], ["foldable-sideways-with-browser-bars", 871, 440, 1], ["narrowest-phone", 320, 568, 1], ["laptop", 1024, 768, 0], ["computer", 1440, 900, 0]];
(async () => {
  const b = await pw[eng].launch(), json = (r, x) => r.fulfill({ status: 200, contentType: "application/json", headers: { "access-control-allow-origin": "https://maplefm.gg", "access-control-allow-credentials": "true" }, body: JSON.stringify(x) });
  async function one([name, width, height, touch], me, dark, shot) {
    const n = name + (me ? ", signed in" : "") + (dark ? ", dark" : "");
    const ctx = await b.newContext(Object.assign({ viewport: { width, height }, colorScheme: dark ? "dark" : "light", deviceScaleFactor: SHOTS ? 2 : 1, hasTouch: !!touch }, touch && eng !== "firefox" ? { isMobile: true } : {}));
    await ctx.route(/^https?:\/\//, (r) => {
      const u = new URL(r.request().url()), f = path.join(R, decodeURIComponent(u.pathname));
      if (u.host === "api.maplefm.gg") {
        const m = /^\/market\/(\w+)$/.exec(u.pathname); if (m) return json(r, LIST.find((l) => l.id === m[1]));
        if (u.pathname === "/market") return json(r, u.searchParams.get("mine") ? (me ? { signedIn: true, me: { id: "2", name: "maplemo", ign: "TestBuyer", ok: true }, listings: [], offers: [] } : { signedIn: false }) : { listings: LIST });
        return r.fulfill({ status: 204, body: "" });
      }
      if (/summary-public\.json/.test(u.pathname)) return json(r, { world: "Windia", rows: ROWS });
      if (u.host === "maplefm.gg" && u.pathname === "/market.html") return r.fulfill({ status: 200, contentType: "text/html", body: fs.readFileSync(PAGE) });
      if (u.host === "maplefm.gg" && fs.existsSync(f) && fs.statSync(f).isFile()) return r.fulfill({ path: f });
      if (/fonts\.g/.test(u.host)) return SHOTS ? r.continue() : r.abort();
      return r.fulfill({ status: 404, body: "" });
    });
    const p = await ctx.newPage(), errs = []; p.on("pageerror", (e) => errs.push(e.message));
    await p.goto("https://maplefm.gg/market.html"); await p.waitForSelector(".tile", { timeout: 15000 }); await p.waitForTimeout(400);
    const pic = (k) => shot && SHOTS ? p.screenshot({ path: path.join(SHOTS, [name, dark ? "dark" : "light", me ? "signed-in" : "", k].filter(Boolean).join("-") + ".png") }) : null;
    await pic("top");
    // the Sell buttons a player can see: one, in the first screen, whole, and every part of it takes the tap
    const at = await p.evaluate(() => [].filter.call(document.querySelectorAll("a[href='#new']"), (e) => e.offsetWidth).map((e) => { const r = e.getBoundingClientRect(), k = [[.5, .5], [.06, .5], [.94, .5], [.5, .12], [.5, .88]].filter((q) => { const x = document.elementFromPoint(r.left + r.width * q[0], r.top + r.height * q[1]); return x && e.contains(x); }).length; return { say: e.textContent, hit: k, in: r.top >= 0 && r.bottom <= innerHeight && r.left >= 0 && r.right <= innerWidth, h: Math.round(r.height) }; }));
    ok(n + ": one Sell button, whole, on the first screen, nothing over it", at.length === 1 && at[0].hit === 5 && at[0].in, at);
    ok(n + ": big enough for a thumb", at.length && at[0].h >= 40, at);
    // all the way down the page it never lies over a listing, a control or text
    const over = await p.evaluate(async () => {
      const bad = [], step = innerHeight * .4;
      for (let y = 0; y <= document.documentElement.scrollHeight - innerHeight + step; y += step) {
        scrollTo(0, y); await new Promise((k) => requestAnimationFrame(k));
        document.querySelectorAll("a[href='#new']").forEach((e) => { const a = e.getBoundingClientRect(); if (!a.width) return;
          document.querySelectorAll(".tile,.chips button,.ctl input,.ctl select,.worldbar button,.hero h1,.hero p,.hero .btn,.foot").forEach((o) => { const r = o.getBoundingClientRect(); if (o !== e && r.width && a.left < r.right && a.right > r.left && a.top < r.bottom && a.bottom > r.top) bad.push([Math.round(y), (o.innerText || o.placeholder || o.className).slice(0, 30)]); }); });
      }
      return bad;
    });
    ok(n + ": never over a listing, a control or words, at any scroll", !over.length, over.slice(0, 4));
    if (shot && SHOTS) { await p.evaluate(() => scrollTo(0, 420)); await p.waitForTimeout(150); await pic("scrolled"); }
    await p.evaluate(() => scrollTo(0, 0)); const w = await p.evaluate(() => document.documentElement.scrollWidth - innerWidth); ok(n + ": nothing sticks out sideways", w <= 0, w);
    const c = await p.evaluate(() => { const e = [].find.call(document.querySelectorAll("a[href='#new']"), (x) => x.offsetWidth), r = e.getBoundingClientRect(); return [r.left + r.width / 2, r.top + r.height / 2]; });
    await (touch ? p.touchscreen.tap(c[0], c[1]) : p.mouse.click(c[0], c[1])); await p.waitForTimeout(250); ok(n + ": a tap opens the selling page", p.url().endsWith("/market.html#new"), p.url());
    // what opens is the form itself for a seller, and the way in for anyone else
    const form = await p.evaluate(() => ({ item: !!(document.querySelector(".form input[name=item]") || {}).offsetWidth, signin: [].some.call(document.querySelectorAll(".panel a, .panel button"), (e) => e.offsetWidth && /sign in/i.test(e.textContent)) }));
    ok(n + (me ? ": the form is there" : ": it says to sign in, with the button"), me ? form.item : form.signin, form);
    await p.goBack().catch(() => 0); await p.goto("https://maplefm.gg/market.html#l=" + LIST[1].id); await p.waitForSelector(".dt .price"); const on = await p.$$eval("a[href='#new']", (a) => a.filter((e) => e.offsetWidth).length); ok(n + ": not on an opened listing", on === 0, on);
    ok(n + ": no script errors", !errs.length, errs); await ctx.close();
  }
  const jobs = []; VIEWS.forEach((v) => { jobs.push([v, false, false, true]); jobs.push([v, true, false, v[0] === "phone" || v[0] === "computer"]); });
  if (SHOTS) VIEWS.forEach((v) => jobs.push([v, false, true, true]));
  await Promise.all([0, 1, 2, 3].map(async () => { for (let j; (j = jobs.shift());) await one(...j); }));
  await b.close(); console.log(log.join("\n")); process.exit(log.some((l) => l.startsWith("FAIL")) ? 1 : 0);
})().catch((e) => { console.log(log.join("\n")); console.error("CRASH (not a pass, not a catch)", e); process.exit(2); });

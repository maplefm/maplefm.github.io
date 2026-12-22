// The player market's list: Back keeps the place, the counts follow the search, and a list that didn't load says so instead of
// "Nothing listed yet. Be the first." (whole-site test, Dec 22 2026). The server here is made up; nothing leaves the machine.
// Run: NODE_PATH=$(npm root -g) node tests/market-list-ux.cjs [chromium|firefox|webkit]      PAGE=<file>  SHOTS=<dir> saves pictures
const pw = require("playwright"), fs = require("fs"), path = require("path"), R = path.join(__dirname, "..");
const eng = process.argv[2] || "chromium", PAGE = process.env.PAGE || path.join(R, "market.html"), SHOTS = process.env.SHOTS || "";
const log = []; const ok = (n, c, x) => log.push((c ? "ok   " : "FAIL ") + n + (c ? "" : " | " + JSON.stringify(x)));
const t = Math.floor(Date.now() / 1000), IT = ["Steel Slain", "Power Elixir", "Work Gloves", "Dark Manute", "White Label Ring"];
const LIST = Array.from({ length: 45 }, (_, i) => ({ id: "00000000" + (16 + i).toString(16), item: IT[i % 5], qty: 1, price: 1000000 + i, stats: "", note: "", detail: "", shot: "", ign: "MoMaple", seller: { id: "1", name: "maplemo", avatar: "", trades: 0 }, seen: null, created: t - 60 * i, updated: t, expires: t + 5e5, status: "active", source: "site", thread: "", world: "Windia" }));
const ROWS = [{ item: "Steel Slain", equip: true, cat: "Weapons" }, { item: "Power Elixir", cat: "Use", typ: 1e6 }, { item: "Work Gloves", equip: true, cat: "Equips" }, { item: "Dark Manute", equip: true, cat: "Equips" }, { item: "White Label Ring", cat: "Cash" }];
const phone = Object.assign({ viewport: { width: 390, height: 844 }, hasTouch: true }, eng === "firefox" ? {} : { isMobile: true }), desk = { viewport: { width: 1440, height: 900 } };
(async () => {
  const b = await pw[eng].launch();
  async function open(view, o) {
    const s = Object.assign({ list: LIST, me: false }, o), ctx = await b.newContext(Object.assign({ colorScheme: "light", deviceScaleFactor: SHOTS ? 2 : 1 }, view));
    const json = (r, x, st) => r.fulfill({ status: st || 200, contentType: "application/json", headers: { "access-control-allow-origin": "https://maplefm.gg", "access-control-allow-credentials": "true", "access-control-allow-headers": "content-type" }, body: JSON.stringify(x) });
    await ctx.route(/^https?:\/\//, (r) => {
      const q = r.request(), u = new URL(q.url()), f = path.join(R, decodeURIComponent(u.pathname));
      if (u.host === "api.maplefm.gg") {
        const m = /^\/market\/(\w+)(\/buy)?$/.exec(u.pathname);
        if (m && m[2]) return json(r, { error: "Sign in with Discord first." }, 401);
        if (m) return json(r, LIST.find((l) => l.id === m[1]));
        if (u.pathname === "/market") { if (u.searchParams.get("mine")) return json(r, s.me ? { signedIn: true, me: { id: "2", name: "tester", ign: "TestBuyer", ok: true }, listings: [], offers: [] } : { signedIn: false }); return s.down === "error" ? json(r, { error: "x" }, 500) : s.down ? r.abort() : json(r, { listings: s.list }); }
        return r.fulfill({ status: 204, body: "" });
      }
      if (/summary-public\.json/.test(u.pathname)) return json(r, { world: "Windia", rows: ROWS });
      if (u.host === "maplefm.gg" && u.pathname === "/market.html") return r.fulfill({ status: 200, contentType: "text/html", body: fs.readFileSync(PAGE) });
      if (u.host === "maplefm.gg" && fs.existsSync(f) && fs.statSync(f).isFile()) return r.fulfill({ path: f });
      if (/fonts\.g/.test(u.host)) return SHOTS ? r.continue() : r.abort();
      return r.fulfill({ status: 404, body: "" });
    });
    const p = await ctx.newPage(); p.s = s; p.errs = []; p.on("pageerror", (e) => p.errs.push(e.message));
    await p.goto("https://maplefm.gg/market.html"); await p.waitForSelector(".tile, .empty", { timeout: 15000 }); await p.waitForTimeout(300); return p;
  }
  const chips = (p) => p.$$eval(".chips button", (a) => a.map((e) => e.firstChild.data.replace(/[^\w ]/g, "").trim() + " " + e.querySelector("em").textContent + (e.getAttribute("aria-pressed") === "true" ? "*" : "")).join(", "));
  const pic = (p, n) => SHOTS ? p.screenshot({ path: path.join(SHOTS, n + ".png") }) : null;
  const jobs = [];
  for (const [n, v] of [["phone", phone], ["computer", desk]]) {
    for (const how of ["Back", "the All listings link"]) jobs.push(async () => {
      const p = await open(v), a = p.locator("a.tile").nth(33); await a.scrollIntoViewIfNeeded(); await p.waitForTimeout(150); const y = (await a.boundingBox()).y; await a.click(); await p.waitForSelector(".dt .price"); const top = await p.evaluate(() => scrollY);
      if (how === "Back") await p.goBack(); else await p.locator("a.back").click(); await p.waitForSelector("a.tile"); await p.waitForTimeout(400); const y2 = (await p.locator("a.tile").nth(33).boundingBox()).y;
      ok(n + ": a listing opens at its top, and " + how + " returns to the same place", top === 0 && Math.abs(y - y2) < 50, [top, y, y2]); ok(n + ", " + how + ": no script errors", !p.errs.length, p.errs); await p.context().close();
    });
    jobs.push(async () => {
      const p = await open(v), q = p.locator(".ctl input"); await q.fill("work"); let c = await chips(p); ok(n + ": the counts say what the search left", c === "All 9*, Equips 9", c);
      await q.fill(""); await p.locator(".chips button", { hasText: "Equips" }).click(); await q.fill("elixir"); c = await chips(p); const e = await p.innerText(".empty"); await q.fill(""); const c2 = await chips(p);
      ok(n + ": a chosen category stays chosen while a search has none of it", /Equips 0\*/.test(c) && /Nothing listed matches/.test(e) && /Equips 27\*/.test(c2), [c, e, c2]); await p.context().close();
    });
    for (const [k, d] of [["no answer", true], ["an error", "error"]]) jobs.push(async () => {
      const p = await open(v, { down: d }), x = await p.innerText("#view"); ok(n + ", " + k + ": it says the listings didn't load, never that nobody is selling", /didn't load/.test(x) && !/Nothing listed/.test(x), x.slice(0, 200)); if (d === true) await pic(p, "didnt-load-" + n);
      p.s.down = false; const re = p.getByRole("button", { name: "Try again" }); if (await re.count()) await re.click(); await p.waitForTimeout(500); ok(n + ", " + k + ": Try again brings them", (await p.locator("a.tile").count()) === 45, 0); await p.context().close();
    });
    jobs.push(async () => {
      const p = await open(v, { list: [] }), r = await p.evaluate(() => { const e = document.querySelector(".empty").getBoundingClientRect(), g = document.querySelector(".grid").getBoundingClientRect(), k = document.querySelector(".empty .btn").getBoundingClientRect(); return { full: Math.abs(e.width - g.width) < 2, inside: k.left >= e.left && k.right <= e.right }; });
      ok(n + ": nothing listed: the box uses the full width and holds its button", r.full && r.inside, r); await pic(p, "nothing-listed-" + n); await p.context().close();
    });
    jobs.push(async () => {
      const p = await open(v, { me: true }); await p.locator("a.tile").nth(1).click(); const go = p.locator(".dt .btn.go").first(); await go.click(); await p.waitForTimeout(700); await go.click(); await p.waitForTimeout(400);
      const a = await p.$$eval(".dt .msg a", (e) => e.map((x) => x.textContent + " " + /\/login/.test(x.href))); ok(n + ": signed out meanwhile: the message carries the sign in button", a.join() === "Sign in with Discord true", a); await p.locator(".dt .msg").scrollIntoViewIfNeeded().catch(() => 0); await pic(p, "signed-out-" + n); await p.context().close();
    });
  }
  jobs.push(async () => { const p = await open(desk), x = await p.locator(".ctl select").getAttribute("aria-label"); ok("the sort box has a name", x === "Sort", x); await p.context().close(); });
  await Promise.all([0, 1, 2, 3].map(async () => { for (let j; (j = jobs.shift());) await j(); }));
  await b.close(); console.log(log.join("\n")); process.exit(log.some((l) => l.startsWith("FAIL")) ? 1 : 0);
})().catch((e) => { console.log(log.join("\n")); console.error("CRASH (not a pass, not a catch)", e); process.exit(2); });

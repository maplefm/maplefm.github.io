// The player market: buying a stack. Buy it now holds the WHOLE listing at the price each, but the button said only the price
// of one (found Dec 22 2026): 3 scrolls at 690K each showed "Buy it now · 690K", then "Tap again to buy for 690K".
// Every step before the buyer commits has to say the total. The server here is made up; nothing leaves the machine.
// Run: NODE_PATH=$(npm root -g) node tests/market-stack-ux.cjs [chromium|firefox|webkit]      PAGE=<file>  SHOTS=<dir> saves pictures
const pw = require("playwright"), fs = require("fs"), path = require("path"), R = path.join(__dirname, "..");
const eng = process.argv[2] || "chromium", PAGE = process.env.PAGE || path.join(R, "market.html"), SHOTS = process.env.SHOTS || "";
const log = []; const ok = (n, c, x) => log.push((c ? "ok   " : "FAIL ") + n + (c ? "" : " | " + JSON.stringify(x)));
const t = Math.floor(Date.now() / 1000), SCROLL = "Claw Attack Scroll: Intermediate";
const L = (n, qty, price, o) => Object.assign({ id: "00000000b" + n, item: SCROLL, qty, price, stats: "", note: "", detail: "", shot: "", ign: "MoMaple", seller: { id: "1", name: "maplemo", avatar: "", trades: 0 }, seen: null, created: t - 7200, updated: t - 7200, expires: t + 5e5, status: "active", source: "site", thread: "", world: "Windia" }, o);
const offer = (qty) => ({ id: "f" + qty, listing: "x", price: 600000, qty, created: t - 60, status: "open", buyer: { id: "2", name: "buyer", ign: "TestBuyer" } });
const LIST = [
  L(1, 3, 690000), L(2, 1, 690000), L(3, 40, 1499),
  L(4, 3, 690000, { status: "pending" }),
  L(5, 3, 690000, { status: "sold", iAmBuyer: true, confirmed: 0, dealPrice: 690000 }),
  L(6, 3, 690000, { mine: true, status: "pending", dealPrice: 690000, buyer: { id: "2", name: "buyer", ign: "TestBuyer" }, offers: [offer(3), offer(1)] }),
  L(7, 3, 690000, { myOffers: [offer(2)] }), L(8, 1, 690000, { myOffers: [offer(1)] }),
];
const ME = { signedIn: true, me: { id: "2", ign: "TestBuyer", ok: true }, listings: [], offers: [] };
(async () => {
  const b = await pw[eng].launch();
  async function open(n, view, o) {
    o = o || {};
    const ctx = await b.newContext(Object.assign({ colorScheme: o.dark ? "dark" : "light", deviceScaleFactor: SHOTS ? 2 : 1 }, view)), sent = []; let asked = 0;
    const json = (r, body, status) => r.fulfill({ status: status || 200, contentType: "application/json", headers: { "access-control-allow-origin": "https://maplefm.gg", "access-control-allow-credentials": "true", "access-control-allow-headers": "content-type" }, body: JSON.stringify(body) });
    await ctx.route(/^https?:\/\//, async (r) => {
      const q = r.request(), u = new URL(q.url()), f = path.join(R, decodeURIComponent(u.pathname));
      if (u.host === "api.maplefm.gg") {
        const act = /^\/market\/(\w+)\/(\w+)$/.exec(u.pathname), one = /^\/market\/(\w+)$/.exec(u.pathname);
        if (act && q.method() === "POST") { sent.push([act[2], JSON.parse(q.postData() || "{}")]); if (o.slow) await new Promise((k) => setTimeout(k, o.slow));
          if (act[2] === "buy" && o.refuse) { o.now = { status: "pending" }; return json(r, { error: "Someone else got to it first." }, 409); }
          if (act[2] === "buy" && o.down) return json(r, { error: "That didn't go through." }, 500);
          return json(r, act[2] === "buy" ? { ok: true, dm: true } : { ok: true, dm: true, offer: { price: 600000, qty: JSON.parse(q.postData()).qty || 1 } }); }
        if (one) { asked++; if (o.slowAsk && asked > 1) await new Promise((k) => setTimeout(k, o.slowAsk)); if (o.offline && asked > 1) return r.abort(); return o.now && o.now.gone && asked > 1 ? json(r, { error: "Listing not found." }, 404) : json(r, Object.assign({}, LIST.find((l) => l.id === one[1]), asked > 1 ? o.now : {})); }
        if (u.pathname === "/market") return json(r, u.searchParams.get("mine") ? ME : { listings: LIST });
        return q.method() === "OPTIONS" ? json(r, {}) : r.fulfill({ status: 204, body: "" });
      }
      if (/summary-public\.json/.test(u.pathname)) return json(r, { world: "Windia", rows: [{ item: SCROLL, cat: "Scrolls", typ: 710000 }] });
      if (u.host === "maplefm.gg" && u.pathname === "/market.html") return r.fulfill({ status: 200, contentType: "text/html", body: fs.readFileSync(PAGE) });
      if (u.host === "maplefm.gg" && fs.existsSync(f) && fs.statSync(f).isFile()) return r.fulfill({ path: f });
      if (/fonts\.g/.test(u.host)) return SHOTS ? r.continue() : r.abort();
      return r.fulfill({ status: 404, body: "" });
    });
    if (o.fast) await ctx.addInitScript(() => { const t = setTimeout; window.setTimeout = (f, n, ...a) => t(f, n === 15000 ? 900 : n, ...a); });
    const p = await ctx.newPage(); p.errs = []; p.sent = sent; p.on("pageerror", (e) => p.errs.push(e.message));
    await p.goto("https://maplefm.gg/market.html#l=00000000b" + n); await p.waitForSelector(".dt .price", { timeout: 15000 }); await p.waitForTimeout(300);
    return p;
  }
  const txt = async (p, s) => ((await p.locator(s).first().innerText().catch(() => "")) || "").replace(/\s+/g, " ").trim(), GO = ".dt .btn.go";
  const phone = Object.assign({ viewport: { width: 390, height: 844 }, hasTouch: true }, eng === "firefox" ? {} : { isMobile: true }), desk = { viewport: { width: 1440, height: 900 } };
  const T = "2,070,000", armed = (p) => p.waitForFunction(() => { const e = document.querySelector(".dt .btn.go"); return e && !e.disabled && e.getAttribute("aria-disabled") !== "true" && /again/.test(e.textContent); }, null, { timeout: 4000 });
  for (const [name, view, o] of [["phone", phone], ["computer", desk], ["phone, dark", phone, { dark: true }], ["phone sideways", Object.assign({}, phone, { viewport: { width: 871, height: 547 } })]]) {
    const p = await open(1, view, o); let x;
    x = await txt(p, ".dt .price"); ok(name + ": the price line says each, how many and the total", x === "690K each · 3 for sale · " + T + " for all 3", x);
    x = await txt(p, GO); ok(name + ": the button says all 3 and the same total", x === "Buy all 3 for " + T, x);
    const shot = async (k) => { if (!SHOTS) return; await p.locator(GO).evaluate((e) => e.scrollIntoView({ block: "center" })); await p.screenshot({ path: path.join(SHOTS, k + "-" + name.replace(/\W+/g, "-") + ".png") }); };
    await shot("stack"); await p.locator(GO).click(); await armed(p); x = await txt(p, GO);
    ok(name + ": the tap that commits says it again, and nothing is sent before it", x === "Tap again to buy all 3 for " + T && !p.sent.length, [x, p.sent]); await shot("stack-again");
    const w = await p.evaluate(() => document.documentElement.scrollWidth - innerWidth); ok(name + ": nothing sticks out sideways", w <= 0, w);
    await p.locator(GO).click(); await p.waitForTimeout(700); ok(name + ": then it buys once, and tells the server what the buyer saw", p.sent.length === 1 && p.sent[0][0] === "buy" && p.sent[0][1].saw.price === 690000 && p.sent[0][1].saw.qty === 3 && p.sent[0][1].saw.world === "Windia", p.sent);
    ok(name + ": no script errors", !p.errs.length, p.errs); await p.context().close();
  }
  const all = [];
  const it = (fn) => all.push(fn);
  it(async () => { const p = await open(2, desk); let x = await txt(p, GO); ok("one item: the button is as before", x === "Buy it now · 690K", x); await p.locator(GO).click(); await armed(p); x = await txt(p, GO); ok("one item: the second tap is as before", x === "Tap again to buy for 690K", x); x = await txt(p, ".dt"); ok("one item: no total, no each", !/for all|\beach\b(?!\))/.test(x), x.slice(0, 400));
    await p.locator(".dt .form input").nth(1).fill("600k"); x = await txt(p, ".dt .acts .btn:not(.go)"); ok("one item: the offer button is as before", x === "Send offer", x); await p.context().close(); });
  it(async () => { const p = await open(3, desk); const x = [await txt(p, ".dt .price"), await txt(p, GO)]; await p.locator(GO).click(); await armed(p); x.push(await txt(p, GO)); ok("40 at 1,499 each is 59,960 on the line, the button and the committing tap", x.every((t) => /59,960/.test(t)), x); await p.context().close(); });
  // changed or gone while the page was open
  it(async () => { const p = await open(1, phone, { now: { price: 900000 } }); await p.locator(GO).click(); await p.waitForTimeout(500); const x = await txt(p, ".dt"); ok("the seller raised the price meanwhile: the buyer is told and sees the new total, nothing is bought", /just changed this listing/.test(x) && /Buy all 3 for 2,700,000/.test(x) && !p.sent.length, [x.slice(0, 300), p.sent]); const y = await p.locator(".dt .msg").first().evaluate((e) => { const r = e.getBoundingClientRect(); return r.top >= 0 && r.bottom <= innerHeight; }, null, { timeout: 2000 }).catch(() => "no notice"); ok("and the notice is in view", y === true, y); await p.context().close(); });
  it(async () => { const p = await open(1, desk, { now: { qty: 2 } }); await p.locator(GO).click(); await p.waitForTimeout(500); const x = await txt(p, ".dt"); ok("fewer are left: the total follows, nothing is bought", /Buy all 2 for 1,380,000/.test(x) && /just changed/.test(x) && !p.sent.length, [x.slice(0, 300), p.sent]); await p.context().close(); });
  it(async () => { const p = await open(1, desk, { now: { status: "pending" } }); await p.locator(GO).click(); await p.waitForTimeout(500); const x = await txt(p, ".dt"); ok("someone else is buying it: said before the second tap", /Nothing was bought/.test(x) && /Someone's buying this/.test(x) && !p.sent.length, [x.slice(0, 300), p.sent]); await p.context().close(); });
  it(async () => { const p = await open(1, desk, { now: { gone: 1 } }); await p.locator(GO).click(); await p.waitForTimeout(500); const x = await txt(p, ".dt"); ok("taken down meanwhile: said, nothing is bought", /Listing not found/.test(x) && !p.sent.length, [x.slice(0, 300), p.sent]); await p.context().close(); });
  // changed or gone between the two taps
  for (const [what, now, re] of [["the price", { price: 900000 }, /just changed this listing.*Buy all 3 for 2,700,000/], ["the number", { qty: 2 }, /just changed this listing.*Buy all 2 for 1,380,000/], ["the stats", { stats: "10 slots" }, /just changed this listing/], ["the world", { world: "Zenith" }, /just changed this listing/], ["someone else's hold", { status: "pending" }, /Someone's buying this/], ["taken down", { gone: 1 }, /Listing not found/]])
    it(async () => { const o = {}, p = await open(1, phone, o); await p.locator(GO).click(); await armed(p); o.now = now; await p.locator(GO).click(); await p.waitForTimeout(600); const x = await txt(p, ".dt"), y = await txt(p, "#view"); ok("changed between the two taps, " + what + ": nothing is bought, and it shows", !p.sent.length && (/Listing not found/.test(y) || /just changed|Someone's buying/.test(x)) && re.test(x + " " + y + " " + x), [y.slice(0, 400), p.sent]); await p.context().close(); });
  it(async () => { const o = {}, p = await open(1, desk, o); await p.locator(GO).click(); await armed(p); o.offline = true; await p.locator(GO).click(); await p.waitForTimeout(500); const x = [await txt(p, GO), await txt(p, ".dt .msg")]; ok("the connection drops between the two taps: nothing is bought, and it says so", !p.sent.length && x[0] === "Buy all 3 for " + T && /Couldn't check/.test(x[1]), [x, p.sent]); await p.context().close(); });
  it(async () => { const p = await open(1, desk, { refuse: true }); await p.locator(GO).click(); await armed(p); await p.locator(GO).click(); await p.waitForTimeout(500); const x = await txt(p, ".dt"); ok("someone wins between the two taps: the server's words show and the listing loads again", /Someone else got to it first/.test(x) && /Someone's buying this/.test(x), x.slice(0, 300)); await p.context().close(); });
  it(async () => { const p = await open(1, desk, { down: true }); await p.locator(GO).click(); await armed(p); await p.locator(GO).click(); await p.waitForFunction(() => /Buy all/.test(document.querySelector(".dt .btn.go").textContent), null, { timeout: 5000 }).catch(() => 0); const x = [await txt(p, GO), await txt(p, ".dt .msg")]; ok("a buy that fails goes back to the first button and says so", x[0] === "Buy all 3 for " + T && /Reload to see if it went through/.test(x[1]), x); await p.context().close(); });
  it(async () => { const p = await open(1, desk, { offline: true }); await p.locator(GO).click(); await p.waitForTimeout(400); const x = [await txt(p, GO), await txt(p, ".dt .msg")]; ok("no connection: nothing is armed or sent", x[0] === "Buy all 3 for " + T && /Couldn't check/.test(x[1]) && !p.sent.length, x); await p.context().close(); });
  it(async () => { const p = await open(1, desk, { now: { price: 900000 }, slowAsk: 600 }); await p.locator(GO).click(); await p.evaluate(() => { location.hash = ""; }); await p.waitForTimeout(1100); const n = await p.locator(".dt").count(); ok("the buyer leaves while the listing is checked: it does not open again by itself", n === 0 && !p.sent.length, [n, p.sent]); await p.context().close(); });
  // by accident
  it(async () => { const p = await open(1, desk); await p.evaluate((g) => { const e = document.querySelector(g); e.addEventListener("click", () => setTimeout(() => e.click(), 200), { once: true }); }, GO); await p.locator(GO).click(); await p.waitForTimeout(300);   /* the second tap by the page's own clock: the test may be held up */ const n0 = p.sent.length; await p.waitForTimeout(500); ok("a double tap is one tap: nothing is bought", n0 === 0 && p.sent.length === 0 && /again/.test(await txt(p, GO)), p.sent); await p.context().close(); });
  it(async () => { const p = await open(1, desk, { slow: 500 }); await p.locator(GO).click(); await armed(p); const q = await p.locator(GO).boundingBox(); for (let i = 0; i < 5; i++) await p.mouse.click(q.x + 40, q.y + 12); await p.waitForTimeout(900); for (let i = 0; i < 3; i++) await p.mouse.click(q.x + 40, q.y + 12); await p.waitForTimeout(300); ok("five fast taps on the committing button, and three after it: one buy", p.sent.filter((s) => s[0] === "buy").length === 1, p.sent); await p.context().close(); });
  // by keyboard: the button keeps the focus while it checks, so Enter twice buys; Enter held down is one press
  it(async () => { const p = await open(1, desk), on = () => p.evaluate(() => document.activeElement.matches(".dt .btn.go")); await p.locator(GO).focus(); await p.keyboard.press("Enter"); const a = await on(); await armed(p); const b2 = await on(); await p.keyboard.press("Enter"); await p.waitForTimeout(300); ok("keyboard: the focus stays on the button, and Enter twice buys once", a && b2 && p.sent.length === 1 && p.sent[0][0] === "buy" && p.sent[0][1].saw.qty === 3, [a, b2, p.sent]); await p.context().close(); });
  it(async () => { const p = await open(1, desk); await p.locator(GO).focus(); for (let i = 0; i < 30; i++) { await p.keyboard.down("Enter"); await p.waitForTimeout(35); } await p.keyboard.up("Enter"); await p.waitForTimeout(200); ok("keyboard: Enter held down for a second buys nothing", !p.sent.length && /again/.test(await txt(p, GO)), p.sent); await p.context().close(); });
  it(async () => { const p = await open(1, desk, { slow: 500 }); await p.locator(".dt .form input").nth(1).fill("600k"); const o = p.locator(".dt .acts .btn:not(.go)").first(), q = await o.boundingBox(); for (let i = 0; i < 5; i++) await p.mouse.click(q.x + 30, q.y + 12); await p.waitForTimeout(900); ok("five fast taps on Send offer: one offer", p.sent.filter((s) => s[0] === "offer").length === 1, p.sent); await p.context().close(); });
  it(async () => { const p = await open(1, desk); await p.locator(".dt .form input").nth(1).fill("600k"); await p.locator(".dt .form input").nth(2).fill("2"); await p.reload(); await p.waitForSelector(GO); await p.waitForTimeout(400); const x = await txt(p, ".dt .acts .btn:not(.go)"); ok("an offer typed before a reload says its total again", x === "Send offer: 2 for 1,200,000", x); await p.context().close(); });
  it(async () => { const p = await open(1, desk, { fast: true }); await p.locator(GO).click(); await armed(p); await p.waitForTimeout(1200); const x = await txt(p, GO); ok("the committing button doesn't wait forever: it goes back to the first one", x === "Buy all 3 for " + T && !p.sent.length, x); await p.context().close(); });
  // offers, some or all of them
  it(async () => { const p = await open(1, phone), o = p.locator(".dt .acts .btn:not(.go)").first(), f = p.locator(".dt .form input"); const x = []; for (const [a, n] of [["600k", "3"], ["600k", "2"], ["600k", "1"], ["0.6m", "2"], ["600,000", "2"], ["abc", "2"], ["600k", "9"]]) { await f.nth(1).fill(a); await f.nth(2).fill(n); x.push((await o.innerText()).replace(/\s+/g, " ").trim()); }
    ok("the offer button follows the price and the quantity", JSON.stringify(x) === JSON.stringify(["Send offer: 3 for 1,800,000", "Send offer: 2 for 1,200,000", "Send offer", "Send offer: 2 for 1,200,000", "Send offer: 2 for 1,200,000", "Send offer", "Send offer"]), x);
    await f.nth(1).fill("600k"); await f.nth(2).fill("2"); await o.click(); await p.waitForTimeout(300); const m = await txt(p, ".dt .msg"); ok("a sent offer for 2 of 3 says each and the total", /600K each for 2, 1,200,000 in all/.test(m) && p.sent[0][1].qty === 2, [m, p.sent]); ok("changing how many for an offer never changes what Buy says", (await txt(p, GO)) === "Buy all 3 for " + T, await txt(p, GO)); await p.context().close(); });
  it(async () => { const p = await open(4, desk), x = await txt(p, ".dt"); ok("already on hold: the button is off and promises nothing", /Someone's buying this/.test(x) && !/Buying takes all/.test(x), x.slice(0, 400)); await p.context().close(); });
  it(async () => { const p = await open(5, desk), x = await txt(p, ".dt .box"); ok("the buyer's confirmation says each", /sold to you for 690K each/.test(x), x); await p.context().close(); });
  it(async () => { const p = await open(6, desk), x = await txt(p, ".dt"); ok("the seller sees each on the hold, and totals on offers for several", /at 690K each/.test(x) && /each for 3, 1,800,000 in all/.test(x) && !/each for 1\b/.test(x), x.slice(0, 600)); await p.context().close(); });
  it(async () => { const p = await open(7, desk), x = await txt(p, ".dt .offers"); ok("the buyer's own open offer says each and the total", /600K each for 2, 1,200,000 in all/.test(x), x); await p.context().close(); });
  await Promise.all([0, 1, 2].map(async () => { for (let f; (f = all.shift());) await f(); }));
  await b.close(); console.log(log.join("\n")); process.exit(log.some((l) => l.startsWith("FAIL")) ? 1 : 0);
})().catch((e) => { console.log(log.join("\n")); console.error("CRASH (not a pass, not a catch)", e); process.exit(2); });

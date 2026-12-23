// The page for streamers: the example answers first, says whose prices and how old, and never pretends. Nothing here talks
// to a real chat or the real price command; the answers are made up.
//   NODE_PATH=$(npm root -g) node tests/streamers.cjs [chromium|webkit|firefox]
const pw = require("playwright"), fs = require("fs"), path = require("path"), ROOT = path.join(__dirname, ".."), SITE = "https://maplefm.gg", H = { "access-control-allow-origin": SITE };
const TYPES = { ".html": "text/html", ".js": "application/javascript", ".css": "text/css", ".json": "application/json", ".png": "image/png" };
let bad = 0; const ok = (n, c, x) => { if (!c) bad++; console.log((c ? "ok   " : "FAIL ") + n + (c || x === undefined ? "" : " | " + JSON.stringify(x).slice(0, 300))); };
(async () => {
  const b = await pw[process.argv[2] || "chromium"].launch();
  for (const phone of [false, true]) {
    const v = phone ? "phone" : "computer", S = { mode: "ok", at: Date.now() - 12e4, calls: [], others: [] };
    const c = await b.newContext({ viewport: phone ? { width: 390, height: 844 } : { width: 1440, height: 900 }, hasTouch: phone, reducedMotion: "reduce" });
    await c.addInitScript(() => { window.COPIED = ""; Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText: (t) => (window.REFUSE ? Promise.reject() : (window.COPIED = t, Promise.resolve())) } }); });
    await c.route("**/*", async (r) => {
      const u = new URL(r.request().url());
      if (u.host === "api.maplefm.gg" && u.pathname === "/chat/price") {
        const q = u.searchParams.get("q"); S.calls.push(u.search);
        if (S.mode === "down") return r.fulfill({ status: 500, headers: H, body: "" });
        if (S.mode === "hang" && q !== "fast") return;
        if (q === "late") await new Promise((y) => setTimeout(y, 1200));
        const t = q === "zzz" ? "No recent listings for zzz. Check maplefm.gg" : q === "zakum helm" ? "Zakum Helmet: no sales caught in the last few days, so no price yet." : q === "tag" ? "<img src=x onerror=window.HIT=1>" : "ANSWER " + q;
        return r.fulfill({ contentType: "text/plain", headers: H, body: t }).catch(() => {});
      }
      if (u.host === "api.maplefm.gg" && u.pathname === "/data/snap-status") return S.at === null ? r.fulfill({ status: 500, headers: H, body: "" }) : r.fulfill({ contentType: "application/json", headers: H, body: JSON.stringify({ at: S.at }) });
      if (u.origin !== SITE) { if (/chat|twitch/i.test(u.href)) S.others.push(u.href); return r.fulfill({ status: 204, body: "" }); }
      const f = path.join(ROOT, u.pathname); return fs.existsSync(f) && fs.statSync(f).isFile() ? r.fulfill({ contentType: TYPES[path.extname(f)] || "application/octet-stream", body: fs.readFileSync(f) }) : r.fulfill({ status: 404, body: "" });
    });
    const p = await c.newPage(), errs = []; p.on("pageerror", (e) => errs.push(e.message)); const open = async () => { await p.goto(SITE + "/streamers.html"); await p.waitForTimeout(400); }, ans = () => p.innerText("#ca"), tw = () => p.innerText("#tw");
    await open();
    const box = (s) => p.locator(s).first().boundingBox(), ex = await box("#ca"), add = await box(".t-add");
    ok(`${v}: the answered example comes before the invitation, on screen and for a screen reader`, await ans() === "ANSWER claw 60" && (phone ? ex.y < add.y : ex.x < add.x) && await p.evaluate(() => !!(document.getElementById("ca").compareDocumentPosition(document.querySelector(".t-add")) & 4)), { ex, add });
    ok(`${v}: the example is on the first screen`, ex.y + ex.height < 844, ex);
    ok(`${v}: says Windia, and when the prices were worked out`, /^Windia prices, worked out at \d+:\d\d [AP]M$/.test((await tw()).replace(/\u202f/g, " ")), await tw());
    await p.fill("#tq", "work gloves"); await p.press("#tq", "Enter"); await p.waitForTimeout(200); ok(`${v}: Enter asks, question and answer belong together`, await ans() === "ANSWER work gloves" && await p.innerText("#cq") === "work gloves");
    for (const [q, w] of [["zakum helm", /no price yet/], ["zzz", /^No recent listings/]]) { await p.fill("#tq", q); await p.locator(".t-ty .btn").click(); await p.waitForTimeout(200); ok(`${v}: "${q}", nothing to show: says so, no number`, w.test(await ans()) && !/\d/.test((await ans()).replace(q, "")), await ans()); }
    await p.fill("#tq", "tag"); await p.press("#tq", "Enter"); await p.waitForTimeout(300); ok(`${v}: an answer is only ever text`, await p.evaluate(() => !window.HIT && !document.querySelector("#ca img")));
    const was = S.calls.length; await p.fill("#tq", "   "); await p.locator(".t-ty .btn").click(); ok(`${v}: an empty question asks nothing and goes to the box`, S.calls.length === was && await p.evaluate(() => document.activeElement.id) === "tq");
    await p.fill("#tq", "late"); await p.press("#tq", "Enter"); await p.fill("#tq", "fast"); await p.press("#tq", "Enter"); await p.waitForTimeout(1700); ok(`${v}: a slow older answer never replaces a newer one`, await ans() === "ANSWER fast", await ans());
    S.mode = "hang"; await p.fill("#tq", "claw 60"); await p.press("#tq", "Enter"); ok(`${v}: while waiting there is no old price under the new question`, await ans() === "…"); const t0 = Date.now(); await p.waitForFunction(() => /No answer/.test(document.getElementById("ca").textContent), null, { timeout: 12000 }).catch(() => {}); ok(`${v}: no answer at all: said after 8 seconds`, /^No answer just now/.test(await ans()) && Date.now() - t0 > 7000 && Date.now() - t0 < 9800, Date.now() - t0);
    S.mode = "down"; await p.press("#tq", "Enter"); await p.waitForTimeout(300); ok(`${v}: server down: said, and no number stays`, /^No answer just now/.test(await ans())); S.mode = "ok"; await p.press("#tq", "Enter"); await p.waitForTimeout(300); ok(`${v}: asking again works`, await ans() === "ANSWER claw 60");
    ok(`${v}: every try says it comes from the page, so it can be counted apart`, S.calls.length > 6 && S.calls.every((x) => /[?&]from=page(&|$)/.test(x)), S.calls);
    for (const [k, w] of [["nb", /^!commands add !price \$\(urlfetch https:\/\/api\.maplefm\.gg\/chat\/price\?q=/], ["se", /^!command add !price \$\{customapi\.https:\/\/api/], ["fb", /^\$\(customapi https:\/\/api/]]) {
      await p.locator(`[data-b=${k}]`).focus(); await p.keyboard.press("Enter"); const cmd = await p.innerText("#cmd"); await p.locator("#copy").click(); await p.waitForTimeout(80);
      ok(`${v}: ${k}: its command, copied whole, without the page's mark; the keyboard keeps its place`, w.test(cmd) && !/from=/.test(cmd) && await p.evaluate(() => window.COPIED) === cmd && await p.innerText("#cps") === "Copied." && !(await p.locator(".t-add").isVisible()), cmd);
    }
    await p.evaluate(() => { window.REFUSE = 1; }); await p.locator("#copy").click(); await p.waitForTimeout(80); ok(`${v}: copying refused: said, and the command is selected`, /didn.t let us copy/.test(await p.innerText("#cps")) && /customapi/.test(await p.evaluate(() => String(getSelection()))));
    await p.locator("[data-b=cf]").click(); ok(`${v}: back to our bot`, await p.locator(".t-add").isVisible() && await p.innerText("#cn") === "clubfmbot");
    ok(`${v}: nothing wider than the screen, every button big enough`, await p.evaluate((ph) => document.documentElement.scrollWidth <= innerWidth && (!ph || [...document.querySelectorAll("#st button,#st .btn,#st input,#st summary")].every((e) => { const r = e.getBoundingClientRect(); return !r.width || r.height >= 44; })), phone));
    S.at = Date.now() - 30 * 36e5; await open(); ok(`${v}: old prices say so, with their day`, /^Windia prices, worked out [A-Z][a-z]+ \d+, \d+:\d\d.*They may be out of date\.$/.test((await tw()).replace(/\u202f/g, " ")), await tw());
    S.at = null; await open(); ok(`${v}: age not known: only the world is claimed`, await tw() === "Windia prices", await tw());
    ok(`${v}: no script errors, no call to any chat`, !errs.length && !S.others.length, [errs, S.others]); await c.close();
  }
  { const c = await b.newContext({ javaScriptEnabled: false }), p = await c.newPage(); await p.setContent(fs.readFileSync(path.join(ROOT, "streamers.html"), "utf8")); ok("without scripts: the bot can still be added and the questions read", await p.locator(".t-add").isVisible() && await p.locator(".t-fq details").count() === 6); await c.close(); }
  await b.close(); console.log(bad ? bad + " FAILED" : "all passed"); process.exit(bad ? 1 : 0);
})().catch((e) => { console.log("CRASHED", e.message); process.exit(3); });

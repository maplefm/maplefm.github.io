// The link button on an item card (Dec 22 2026): whoever opens the copied link sees the price the sender saw, whatever
// world they picked themselves. Without a world in the link, a friend saw their own world's price.
// Run: FIXTURE=market-a NODE_PATH=$(npm root -g) node tests/item-link-world.cjs [phone|desktop]      PAGE_ROOT=<dir> tests another build
const pw = require("playwright"), fs = require("fs"), path = require("path"), PHONE = process.argv[2] === "phone";
const ROOT = process.env.PAGE_ROOT || path.join(__dirname, "..");
let bad = 0; const ok = (n, c, x) => { console.log((c ? "ok   " : "FAIL ") + n + (c ? "" : " | " + JSON.stringify(x))); if (!c) bad++; };
const TYPE = { ".js": "application/javascript", ".css": "text/css", ".png": "image/png", ".html": "text/html" };
(async () => {
  const b = require("./fixture.cjs").attach(await pw.chromium.launch()), errs = [];
  const visit = async (world) => {
    const c = await b.newContext(PHONE ? pw.devices["iPhone 13"] : { viewport: { width: 1280, height: 900 } });
    await c.route(/classicrank\.com|api\.maplefm\.gg\/hit/, (r) => r.fulfill({ status: 204, body: "" }));
    await c.route(/^https:\/\/maplefm\.gg\/(\?[^#]*)?$|^https:\/\/maplefm\.gg\/c\/|^https:\/\/maplefm\.gg\/assets\/[\w@.-]+\.(js|css|png)/, (r) => { const u = new URL(r.request().url()), f = path.join(ROOT, u.pathname, path.extname(u.pathname) ? "" : "index.html").replace(/\/$/, ""); return fs.existsSync(f) ? r.fulfill({ status: 200, contentType: TYPE[path.extname(f)], body: fs.readFileSync(f) }) : r.fallback(); });
    await c.addInitScript((w) => { try { if (w && !localStorage.getItem("fm-world")) localStorage.setItem("fm-world", w); } catch (e) {} try { Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText: (t) => { window.__copied = t; return Promise.resolve(); } } }); } catch (e) {} }, world);
    const p = await c.newPage(); p.on("pageerror", (e) => { if (!/^Transition was /.test(e.message)) errs.push(e.message); }); return p;
  };
  // the card, its world and its typical price, once it stands still
  const card = async (p, item) => {
    await p.waitForFunction((n) => { const ip = document.querySelector("#ip"); return ip && ip.dataset.item === n && document.querySelector("#wiki .share button.sh"); }, item, { timeout: 60000 }).catch(async (e) => { console.log("page: " + JSON.stringify(await p.evaluate(() => ({ url: location.href, item: document.querySelector("#ip").dataset.item, rows: document.querySelectorAll("#rows tr[data-item]").length })))); throw e; }); await p.waitForTimeout(700);
    return p.evaluate((n) => ({ world: document.querySelector('#worldsw [aria-pressed="true"]').dataset.world, typ: (window.fmD().byName[n] || {}).typ, saved: localStorage.getItem("fm-world") || "" }), item);
  };
  // a live update may move a typical price by a little; the two worlds are far further apart (checked at the end)
  const near = (a, b) => a > 0 && Math.abs(a / b - 1) < 0.02, seen = {};
  for (const item of ["Steely Throwing Knives", "Work Gloves"]) for (const world of ["Windia", "Zenith"]) {
    const n = world + ", " + item, p = await visit(world); await p.goto("https://maplefm.gg/#item=" + encodeURIComponent(item)); const mine = await card(p, item); seen[n] = mine.typ;
    ok(n + ": the sender sees their own world", mine.world === world && mine.typ > 0, mine);
    await p.evaluate(() => [...document.querySelectorAll("#wiki .share button.sh")].find((x) => x.textContent === "\u{1F517}").click()); await p.waitForFunction(() => window.__copied, null, { timeout: 5000 });
    const url = await p.evaluate(() => window.__copied); await p.context().close();
    for (const theirs of ["Windia", "Zenith", ""]) {
      const q = await visit(theirs); await q.goto(url); const got = await card(q, item);
      ok(n + ": a friend with " + (theirs || "no world") + " picked sees the same price", got.world === world && near(got.typ, mine.typ), { url, mine, got });
      ok(n + ": and keeps their own world", got.saved === theirs, got); await q.context().close();
    }
  }
  ok("the two worlds' prices are far apart here, so a mix-up would show", ["Steely Throwing Knives", "Work Gloves"].every((i) => Math.abs(seen["Windia, " + i] / seen["Zenith, " + i] - 1) > 0.2), seen);
  ok("no script errors", !errs.length, errs);
  await b.close(); console.log(bad ? bad + " FAILED" : "all passed"); process.exit(bad ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });

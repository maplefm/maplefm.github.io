// /items/ (the item prices index): search, categories and "Show all" really hide the items they leave out (AC-23, Dec 22
// 2026). Since about Oct 25 `.it{display:grid}` beat the browser's own rule for [hidden], so every one of the ~1,700 items
// stayed on screen whatever was typed. Serves this checkout's files; nothing goes to the network.
// Run: NODE_PATH=$(npm root -g) node tests/items-index-filter.cjs
const pw = require("playwright"), fs = require("fs"), path = require("path");
const R = path.join(__dirname, ".."), TYPE = { ".html": "text/html", ".css": "text/css", ".js": "application/javascript", ".json": "application/json", ".png": "image/png", ".svg": "image/svg+xml" };
let fails = 0; const ok = (n, c, x) => { console.log((c ? "ok   " : "FAIL ") + n + (c ? "" : " | " + JSON.stringify(x))); if (!c) fails++; };
(async () => {
  const b = await pw.chromium.launch();
  for (const [name, vp] of [["computer", { width: 1280, height: 900 }], ["phone", { width: 390, height: 844 }]]) {
    const c = await b.newContext({ viewport: vp });
    await c.route(/^https?:\/\//, (r) => {
      const u = new URL(r.request().url());
      if (u.hostname !== "maplefm.gg") return r.fulfill({ status: 404, body: "" });
      let f = path.join(R, decodeURIComponent(u.pathname)); if (f.endsWith("/")) f += "index.html";
      if (!f.startsWith(R) || !fs.existsSync(f) || fs.statSync(f).isDirectory()) return r.fulfill({ status: 404, body: "" });
      r.fulfill({ status: 200, contentType: TYPE[path.extname(f)] || "text/plain", body: fs.readFileSync(f) });
    });
    const p = await c.newPage(), errs = []; p.on("pageerror", (e) => errs.push(String(e)));
    await p.goto("https://maplefm.gg/items/", { waitUntil: "load" }); await p.waitForTimeout(500);
    const seen = () => p.evaluate(() => [].slice.call(document.querySelectorAll(".it")).filter((a) => a.getClientRects().length > 0).map((a) => a.dataset.n));
    const all = await p.evaluate(() => document.querySelectorAll(".it").length), first = await seen(), hid = await p.evaluate(() => document.querySelectorAll(".it[hidden]").length);
    ok(name + ": the page opens with a short list, not all " + all + " items", hid > 0 && first.length === all - hid && first.length < all / 4, { shown: first.length, all, hid });
    await p.fill("#q", "bandana"); await p.waitForTimeout(400);
    const s = await seen();
    ok(name + ": a search for bandana shows only bandanas", s.length > 0 && s.length < 40 && s.every((n) => n.includes("bandana")), { shown: s.length, odd: s.filter((n) => !n.includes("bandana")).slice(0, 3) });
    await p.fill("#q", ""); await p.waitForTimeout(400);
    ok(name + ": clearing the search gives the short list back", (await seen()).length === first.length, (await seen()).length);
    const h = await p.evaluate(() => document.documentElement.scrollHeight / innerHeight);
    ok(name + ": the page is not hundreds of screens long", h < 40, Math.round(h));
    ok(name + ": no page errors", !errs.length, errs.slice(0, 3));
    await c.close();
  }
  await b.close(); console.log(fails ? fails + " FAILED" : "all ok"); process.exit(fails ? 1 : 0);
})().catch((e) => { console.log("FAIL crashed: " + e); process.exit(1); });

// /items/ (the item prices index): search, categories and "Show all" really hide the items they leave out (Dec 22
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
    const p = await c.newPage(), errs = []; p.on("pageerror", (e) => { if (!/Transition was aborted|ViewTransition/.test(e.message)) errs.push(String(e)); });   // the page fade cut short by a fast click is not an error
    await p.goto("https://maplefm.gg/items/", { waitUntil: "load" }); await p.waitForTimeout(500);
    const seen = () => p.evaluate(() => [].slice.call(document.querySelectorAll(".it")).filter((a) => a.getClientRects().length > 0).map((a) => a.dataset.n));
    const all = await p.evaluate(() => document.querySelectorAll(".it").length), first = await seen(), hid = await p.evaluate(() => document.querySelectorAll(".it[hidden]").length);
    ok(name + ": the page opens with a short list, not all " + all + " items", hid > 0 && first.length === all - hid && first.length < all / 4, { shown: first.length, all, hid });
    await p.fill("#q", "bandana"); await p.waitForTimeout(400);
    const s = await seen();
    ok(name + ": a search for bandana shows only bandanas", s.length > 0 && s.length < 40 && s.every((n) => n.includes("bandana")), { shown: s.length, odd: s.filter((n) => !n.includes("bandana")).slice(0, 3) });
    await p.fill("#q", ""); await p.waitForTimeout(400);
    ok(name + ": clearing the search gives the short list back", (await seen()).length === first.length, (await seen()).length);
    // every match can be found, in a picked category or not (owner, Dec 22 2026)
    const on = () => p.evaluate(() => document.querySelector(".cc.on").dataset.c);
    await p.click('.cc[data-c="Scrolls"]'); await p.fill("#q", "glove"); await p.waitForTimeout(400);
    const g = await seen(), scrolls = await p.evaluate(() => [...document.querySelectorAll('.cat[data-c="Scrolls"] .it')].map((a) => a.dataset.n));
    ok(name + ": a search in a category shows that category's matches", g.length > 0 && g.every((n) => scrolls.includes(n)) && await on() === "Scrolls", g.slice(0, 3));
    await p.fill("#q", "bandana"); await p.waitForTimeout(400);
    ok(name + ": a match in another category is shown, not said not to exist", (await seen()).length === s.length && !await p.isVisible("#none") && await on() === "", { shown: (await seen()).length });
    await p.fill("#q", ""); await p.waitForTimeout(400); ok(name + ": and the picked category comes back with the box empty", await on() === "Scrolls", await on());
    // back from an item's own page: the same list
    await p.click('.cc[data-c=""]'); await p.click('.cat[data-c="Etc"] .more'); await p.click('.cc[data-c="Weapons"]'); await p.waitForTimeout(200);
    const left = await seen(); await p.goto("https://maplefm.gg/item/work-gloves/", { waitUntil: "load" }); await p.goBack({ waitUntil: "load" }); await p.waitForTimeout(500);
    ok(name + ": Back from an item brings the category back", await on() === "Weapons" && (await seen()).join() === left.join(), { on: await on(), left: left.length, now: (await seen()).length });
    await p.click('.cc[data-c=""]'); await p.waitForTimeout(200);
    ok(name + ": and the list opened with Show all is still open", !await p.isVisible('.cat[data-c="Etc"] .more'), "closed again");
    const h = await p.evaluate(() => document.documentElement.scrollHeight / innerHeight);
    ok(name + ": the page is not hundreds of screens long", h < 40, Math.round(h));
    ok(name + ": no page errors", !errs.length, errs.slice(0, 3));
    await c.close();
  }
  await b.close(); console.log(fails ? fails + " FAILED" : "all ok"); process.exit(fails ? 1 : 0);
})().catch((e) => { console.log("FAIL crashed: " + e); process.exit(1); });

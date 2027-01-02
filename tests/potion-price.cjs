// Training (map.html): the potion behind "mesos an hour" is one whose price can be trusted. On Dec 25 2026 a single
// Hamburger listed for 1 meso on Zenith made healing free there and every map's mesos an hour too high.
// Serves this checkout with the live branch's data; the prices of the potions are planted here.
// Run: NODE_PATH=$(npm root -g) node tests/potion-price.cjs WORLD.json [MAP.html to test instead]
const { chromium } = require("playwright");
const http = require("http"), fs = require("fs"), path = require("path");
const ROOT = path.join(__dirname, ".."), WORLD = fs.readFileSync(process.argv[2] || "/tmp/world.json"), PAGE = process.argv[3];
const POTS = JSON.parse(WORLD).pots, TYPES = { ".html": "text/html", ".js": "text/javascript", ".json": "application/json", ".css": "text/css" };
let fails = 0; const ok = (n, c, x) => { console.log((c ? "ok   " : "FAIL ") + n + (c ? "" : " | " + JSON.stringify(x))); if (!c) fails++; };
const srv = http.createServer((q, r) => {
  const u = decodeURIComponent(q.url.split("?")[0]), f = PAGE && u === "/map.html" ? PAGE : path.join(ROOT, u);
  if (!fs.existsSync(f) || fs.statSync(f).isDirectory()) { r.writeHead(404); return r.end(); }
  r.writeHead(200, { "Content-Type": TYPES[path.extname(f)] || "application/octet-stream" }); fs.createReadStream(f).pipe(r);
});
const sold = (item, typ, more) => Object.assign({ item, typ, lo: typ, hi: typ, n: 20, kind: "sale", conf: "verified", salesN: 12 }, more);
(async () => {
  await new Promise((res) => srv.listen(0, res)); const base = "http://localhost:" + srv.address().port, br = await chromium.launch();
  async function say(world, rows) {
    const ctx = await br.newContext(), pg = await ctx.newPage(), errs = []; pg.on("pageerror", (e) => errs.push(String(e)));
    await pg.addInitScript(() => localStorage.setItem("fm-map-me", JSON.stringify({ lv: 45, cls: "Fighter" })));
    await pg.route((u) => u.hostname !== "localhost", (r) => {
      const n = new URL(r.request().url()).pathname.split("/").pop(), h = { "access-control-allow-origin": "*" };
      if (n === "world.json") return r.fulfill({ contentType: "application/json", headers: h, body: WORLD });
      if (/^prices-/.test(n)) return r.fulfill({ contentType: "application/json", headers: h, body: JSON.stringify({ at: Date.now(), rows }) });
      return r.abort();
    });
    await pg.goto(base + "/map.html?w=" + world + "#train", { waitUntil: "domcontentloaded" });
    await pg.waitForFunction(() => /today's cheapest: /.test(document.body.textContent), null, { timeout: 60000 });
    const t = await pg.evaluate(() => (/HP potions count at today's cheapest: (.+?), ([\d.]+) per HP( on the| at the)/.exec([...document.querySelectorAll("p.note")].map((p) => p.textContent).join(" ")) || []).slice(1, 4));
    await ctx.close(); return { pot: t[0], per: +t[1], fm: t[2] === " on the", errs };
  }
  const red = sold("Red Potion", 34), per = (n, v) => +(v / POTS[n].hp).toFixed(2), is = (r, n, v) => r.pot === n && r.per === per(n, v) && r.fm && !r.errs.length;
  for (const w of ["zenith", "windia"]) {
    const r = await say(w, [red, { item: "Hamburger", typ: 1, lo: 1, hi: 1, n: 1, kind: "ask", conf: "lead", salesN: 1 }]);
    ok(w + ": one listing at 1 meso is not the cheapest potion", is(r, "Red Potion", 34), r);
  }
  for (const [n, more] of [["two sales", { salesN: 2 }], ["a price under review", { check: true }], ["a rough price", { flags: ["Rough price: few sales"] }], ["a lead", { conf: "lead" }]]) {
    const r = await say("zenith", [red, sold("Hamburger", 1, more)]); ok(n + ": doesn't count", is(r, "Red Potion", 34), r);
  }
  for (const w of ["zenith", "windia"]) { const r = await say(w, [red, sold("Hamburger", 1, { salesN: 3 })]); ok(w + ": three sold for 1 meso don't count, the shops charge " + POTS.Hamburger.npc, is(r, "Red Potion", 34), r); }
  let r = await say("zenith", [red, sold("Hamburger", 88)]); ok("just over a quarter of the shop's price counts", is(r, "Hamburger", 88), r);
  r = await say("zenith", [red, sold("Hamburger", 87)]); ok("just under it doesn't", is(r, "Red Potion", 34), r);
  r = await say("zenith", [red, sold("Hamburger", 100)]); ok("a cheaper potion with enough sales does count", is(r, "Hamburger", 100), r);
  r = await say("zenith", []); ok("no prices: a shop's potion", r.pot && r.per > 0 && !r.fm && !r.errs.length, r);
  await br.close(); srv.close(); console.log(fails ? "\n" + fails + " failed" : "\nall ok"); process.exit(fails ? 1 : 0);
})();

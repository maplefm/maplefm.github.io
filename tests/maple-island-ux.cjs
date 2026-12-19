// Where to train (map.html), used like a person: no Maple Island map in any sort, pick or row for a character who has
// left the island; island maps only, and a note saying so, for a Beginner who switched on "Still on Maple Island".
// Serves this checkout; world data comes from the live branch, the way the page loads it.
// Run: NODE_PATH=$(npm root -g) node tests/maple-island-ux.cjs [phone|desktop]
const { chromium, devices } = require("playwright");
const http = require("http"), fs = require("fs"), path = require("path");
const ROOT = path.join(__dirname, ".."), FORM = process.argv[2] || "desktop";
const TYPES = { ".html": "text/html", ".js": "text/javascript", ".json": "application/json", ".css": "text/css", ".png": "image/png", ".svg": "image/svg+xml", ".gif": "image/gif", ".webp": "image/webp" };
let fails = 0; const ok = (n, c, x) => { console.log((c ? "ok   " : "FAIL ") + n + (c ? "" : " | " + String(JSON.stringify(x)).slice(0, 300))); if (!c) fails++; };
const srv = http.createServer((q, r) => {
  const u = decodeURIComponent(q.url.split("?")[0].split("#")[0]), f = path.join(ROOT, u.endsWith("/") ? u + "index.html" : u);
  if (!f.startsWith(ROOT) || !fs.existsSync(f) || fs.statSync(f).isDirectory()) { r.writeHead(404); return r.end(); }
  r.writeHead(200, { "Content-Type": TYPES[path.extname(f)] || "application/octet-stream" }); fs.createReadStream(f).pipe(r);
});
(async () => {
  await new Promise((res) => srv.listen(0, res)); const base = "http://localhost:" + srv.address().port;
  const br = await chromium.launch();
  const ctxOpt = FORM === "phone" ? { ...devices["Pixel 7"] } : { viewport: { width: 1280, height: 900 } };
  async function run(cls, lv, sort, island) {
    const ctx = await br.newContext(ctxOpt), pg = await ctx.newPage();
    await pg.addInitScript(([c, l, s, i]) => { localStorage.setItem("fm-map-me", JSON.stringify({ lv: l, cls: c })); localStorage.setItem("fm-train-sort", s); localStorage.setItem("fm-train-island", i ? "1" : ""); }, [cls, lv, sort, island]);
    // nothing leaves for the account server, the character lookup, game data images or analytics
    await pg.route(/maplefm\.gg|classicrank|maplestory\.io|googletag|cloudflareinsights|google-analytics/, (r) => r.abort());
    const errs = []; pg.on("pageerror", (e) => errs.push(String(e)));
    await pg.goto(base + "/map.html#train", { waitUntil: "domcontentloaded" });
    await pg.waitForFunction(() => document.querySelector("table.tw tbody tr") || /No map near level/.test(document.body.innerText), null, { timeout: 60000 });
    const r = await pg.evaluate(() => ({
      picks: [...document.querySelectorAll(".tw-pk")].map((b) => b.dataset.map),
      rows: [...document.querySelectorAll("table.tw tbody tr.tw-r")].map((t) => t.dataset.map),
      toggle: !!document.getElementById("tw-island"), toggleOn: !!(document.getElementById("tw-island") || {}).classList && document.getElementById("tw-island").classList.contains("on"),
      note: /Maple Island maps only/.test(document.body.innerText)
    }));
    // show every row the table can hold, so the check covers the whole list and not only the first ten
    // (clicked inside the page: the table re-renders, so a handle taken from outside can be gone by the time it is clicked)
    for (let i = 0; i < 12; i++) {
      const n = await pg.evaluate(() => { const b = document.querySelector(".tw-more button"); if (!b) return -1; const c = document.querySelectorAll("table.tw tbody tr.tw-r").length; b.click(); return c; });
      if (n < 0) break;
      await pg.waitForFunction((c) => document.querySelectorAll("table.tw tbody tr.tw-r").length > c || !document.querySelector(".tw-more button"), n, { timeout: 15000 });
    }
    r.rows = await pg.evaluate(() => [...document.querySelectorAll("table.tw tbody tr.tw-r")].map((t) => t.dataset.map));
    r.errs = errs; await ctx.close(); return r;
  }
  // which maps are on the island, from the same world data the page loads (region and id, the test's own reading)
  const W = await (await fetch("https://raw.githubusercontent.com/maplefm/maplefm.github.io/live/data/world.json")).json();
  const isle = new Set(Object.keys(W.maps).filter((p) => W.maps[p].region === "Maple Island" || (W.maps[p].id > 0 && W.maps[p].id < 10000000)));
  // rows and picks carry the map's own key (data-map), not the display name: two maps both show as "Mushroom Garden"
  const has = (r) => r.picks.concat(r.rows).filter((n) => !n || isle.has(n));
  const left = [["Warrior", 12], ["Magician", 12], ["Bowman", 14], ["Thief", 12], ["Warrior", 16], ["Warrior", 10], ["Beginner", 8], ["Beginner", 15]];
  for (const [cls, lv] of left) for (const sort of ["exp", "meso", "safe"]) {
    const r = await run(cls, lv, sort, false);
    ok(`${FORM} ${cls} ${lv}, ${sort}: no Maple Island map in picks or rows (${r.rows.length} rows)`, !has(r).length && r.rows.length > 0, has(r));
    ok(`${FORM} ${cls} ${lv}, ${sort}: no script errors`, !r.errs.length, r.errs);
    if (cls !== "Beginner") ok(`${FORM} ${cls} ${lv}: no "Still on Maple Island" switch for a character with a job`, !r.toggle);
  }
  // a stale switch left on from an earlier Beginner must not bring the island back once the character has a job
  const st = await run("Warrior", 12, "meso", true);
  ok(`${FORM} Warrior 12 with the island switch saved on: still no island map`, !has(st).length, has(st));
  for (const lv of [5, 8, 20]) for (const sort of ["exp", "meso", "safe"]) {
    const r = await run("Beginner", lv, sort, true), off = r.picks.concat(r.rows).filter((n) => !isle.has(n));
    ok(`${FORM} Beginner ${lv} on the island, ${sort}: island maps only (${r.rows.length} rows)`, r.rows.length > 0 && !off.length, off);
    ok(`${FORM} Beginner ${lv} on the island: switch shown and on, note says island only`, r.toggle && r.toggleOn && r.note, r);
  }
  await br.close(); srv.close();
  console.log(fails ? `${fails} failed` : "all passed"); process.exit(fails ? 1 : 0);
})().catch((e) => { console.error("HARNESS ERROR (not a pass):", e); process.exit(2); });

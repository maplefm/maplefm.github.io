// The equipment card says what an NPC shop pays, and only when that is certain. The number is the item list's own, in full,
// in words that can't be read as a market price; no line for an item without one, for the list's 1 meso placeholder, or for
// two items that share a name and not a price. Recorded market pack. Run: FIXTURE=market-a node tests/equip-npc-price.cjs
process.env.FIXTURE = process.env.FIXTURE || "market-a";
const pw = require("playwright"), fs = require("fs"), path = require("path"), ROOT = process.env.ROOT || path.join(__dirname, ".."), FX = require("./fixture.cjs"), ENG = process.env.ENGINE || "chromium";
const MIME = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".json": "application/json", ".png": "image/png", ".svg": "image/svg+xml", ".woff2": "font/woff2" };
let bad = 0; const ok = (t, c, more) => { if (!c) bad++; console.log((c ? "ok   " : "FAIL ") + t + (c ? "" : " | " + JSON.stringify(more))); };
const rows = JSON.parse(fs.readFileSync(path.join(ROOT, "data/itemdb.json"), "utf8")).items, of = (n) => [...new Set(rows.filter((r) => r[0] === n).map((r) => r[6]))];
(async () => {
  const b = await pw[ENG].launch();
  for (const [s, w, h] of [["small phone", 320, 568], ["phone", 390, 664], ["tablet", 820, 1180], ["computer", 1366, 768]]) {
    const c = await b.newContext({ viewport: { width: w, height: h }, serviceWorkers: "block" });
    await c.route(/^https:\/\/maplefm\.gg\//, (r) => { let f = path.join(ROOT, decodeURIComponent(new URL(r.request().url()).pathname)); if (f.endsWith(path.sep)) f += "index.html"; return fs.existsSync(f) && fs.statSync(f).isFile() ? r.fulfill({ status: 200, contentType: MIME[path.extname(f)] || "application/octet-stream", body: fs.readFileSync(f) }) : r.fallback(); });
    await FX.use(c, {}); await c.route(/\/live\/data\/icons\/index\.json/, (r) => r.fulfill({ status: 200, contentType: "application/json", headers: { "access-control-allow-origin": "*" }, body: "[]" })); const p = await c.newPage();
    const card = async (n) => { await p.goto("https://maplefm.gg/?n=" + encodeURIComponent(n) + "#item=" + encodeURIComponent(n), { waitUntil: "domcontentloaded" }); await p.waitForFunction((n) => { const e = document.querySelector("#ip .b2-hd h2"); return e && e.textContent === n; }, n, { timeout: 60000 }); await p.waitForTimeout(500); return p.evaluate(() => { const e = document.querySelector("#ip .b2-npc"), r = e && e.getBoundingClientRect(); return { t: e ? e.textContent : "", fits: !r || r.width > 0 && r.right <= innerWidth && e.scrollWidth <= e.clientWidth + 1, inHead: !e || !!e.closest(".b2-hd"), wide: document.documentElement.scrollWidth > innerWidth }; }); };
    for (const n of ["Work Gloves", "Dark Manute", "Steel Slain"]) { const v = of(n), z = await card(n); ok(s + ": " + n + " says what an NPC shop pays, in full, in the card's head", v.length === 1 && v[0] > 1 && z.t === "NPC shops pay " + v[0].toLocaleString("en-US") + " mesos each" && z.fits && z.inHead && !z.wide, [v, z]); }
    if (w !== 390) { await c.close(); continue; }
    let z = await card("Blue Moon"); ok(s + ": two items named Blue Moon with two prices: no line", of("Blue Moon").length === 2 && z.t === "", [of("Blue Moon"), z]);
    z = await card("Kaiser"); ok(s + ": Kaiser has no NPC price in the list: no line, not 0", of("Kaiser").join() === "0" && z.t === "", [of("Kaiser"), z]); await c.close();
    // the placeholder: the same list with Work Gloves at 1 meso
    const c2 = await b.newContext({ viewport: { width: w, height: h }, serviceWorkers: "block" }); await c2.route(/^https:\/\/maplefm\.gg\//, (r) => { let f = path.join(ROOT, decodeURIComponent(new URL(r.request().url()).pathname)); if (f.endsWith(path.sep)) f += "index.html"; return fs.existsSync(f) && fs.statSync(f).isFile() ? r.fulfill({ status: 200, contentType: MIME[path.extname(f)] || "application/octet-stream", body: fs.readFileSync(f) }) : r.fallback(); });
    await FX.use(c2, {}); await c2.route(/\/live\/data\/icons\/index\.json/, (r) => r.fulfill({ status: 200, contentType: "application/json", headers: { "access-control-allow-origin": "*" }, body: "[]" })); await c2.route(/itemdb\.json/, (r) => { const j = JSON.parse(fs.readFileSync(path.join(ROOT, "data/itemdb.json"), "utf8")); j.items.forEach((x) => { if (x[0] === "Work Gloves") x[6] = 1; }); return r.fulfill({ status: 200, headers: { "access-control-allow-origin": "*" }, contentType: "application/json", body: JSON.stringify(j) }); });
    const q = await c2.newPage(); await q.goto("https://maplefm.gg/#item=Work%20Gloves", { waitUntil: "domcontentloaded" }); await q.waitForSelector("#ip .b2-hd h2", { timeout: 60000 }); await q.waitForTimeout(800); ok(s + ": the list's 1 meso placeholder is never shown as a price", await q.locator("#ip .b2-npc").count() === 0, await q.locator("#ip .b2-hd").innerText()); await c2.close();
  }
  await b.close(); process.exit(bad ? 1 : 0);
})().catch((e) => { console.log("CRASH " + e.stack); process.exit(2); });

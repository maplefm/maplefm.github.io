// Item pictures stay inside the space made for them, whatever their source (Dec 22 2026, owner's Heavenpiercer report).
//
// What was wrong on main 9159b17a1: an item with no icon of its own is drawn from a scanner's crop of the shop window (76 x 76
// with the slot's background). Loading it replaced the picture's class, so in Mega Deals it lost its 32 x 32 size and
// covered the row above. This draws the board's item pictures with a crop standing in for a real item, and measures each one.
// Controlled data (FIXTURE=market-a), a made-up member, made-up deals. Nothing is sent anywhere.
//
// Run: FIXTURE=market-a NODE_PATH=$(npm root -g) node tests/item-images.cjs     ROOT=<checkout> tests another copy
process.env.FIXTURE = process.env.FIXTURE || "market-a";
const pw = require("playwright"), fs = require("fs"), path = require("path"), FX = require("./fixture.cjs");
const ROOT = process.env.ROOT || path.join(__dirname, "..");
const MIME = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".json": "application/json", ".png": "image/png", ".svg": "image/svg+xml" };
const SIZES = [["phone", pw.devices["iPhone 14"]], ["unfolded phone, upright", { viewport: { width: 669, height: 780 }, isMobile: true, hasTouch: true }], ["unfolded phone, sideways", { viewport: { width: 871, height: 545 }, isMobile: true, hasTouch: true }], ["desktop", { viewport: { width: 1366, height: 900 } }]];
const log = []; const ok = (n, c, note) => { log.push(!!c); console.log((c ? "ok   " : "FAIL ") + n + (c || !note ? "" : " | " + note)); };
const cors = { "access-control-allow-origin": "https://maplefm.gg", "access-control-allow-credentials": "true" };
const J = (r, j) => r.fulfill({ status: 200, headers: cors, contentType: "application/json", body: JSON.stringify(j) });
const ocrKey = (s) => s.toLowerCase().replace(/ri/g, "n").replace(/rn/g, "m").replace(/vv/g, "w").replace(/[^a-z0-9|]/g, "").replace(/[l1|]/g, "i").replace(/t/g, "f").replace(/[vy]/g, "w").replace(/0/g, "o").replace(/5/g, "s");
const ITEM = "Steely Throwing Knives", ITEM_ID = 2070005;   // a popular item, treated here as one with no icon: it shows in every place pictures do (not an equip: their card draws its own picture)

(async () => {
  const b = await pw[process.env.ENGINE || "chromium"].launch();
  // a stand-in for a shop window crop: 76 x 76, no transparency, a pale slot background
  const px = await b.newPage(), CROP = await px.evaluate(() => { const c = document.createElement("canvas"); c.width = c.height = 76; const g = c.getContext("2d"); g.fillStyle = "#e4ded8"; g.fillRect(0, 0, 76, 76); g.fillStyle = "#654"; g.fillRect(20, 20, 36, 36); return c.toDataURL("image/png"); }); await px.close();
  await Promise.all(SIZES.map(async ([name, dev]) => {
    const c = await b.newContext(Object.assign({}, dev, { serviceWorkers: "block" }));
    await c.route(/^https:\/\/maplefm\.gg\//, (r) => { let f = path.join(ROOT, decodeURIComponent(new URL(r.request().url()).pathname)); if (f.endsWith(path.sep)) f += "index.html"; return fs.existsSync(f) && fs.statSync(f).isFile() ? r.fulfill({ status: 200, contentType: MIME[path.extname(f)] || "application/octet-stream", body: fs.readFileSync(f) }) : r.fulfill({ status: 404, body: "" }); });
    await FX.use(c, { override: { "https://maplefm.gg/i/missing.json": (had) => { const m = JSON.parse(had || "{}"); m[ITEM_ID] = 1; return m; } } });
    await c.route(/\/data\/(live\.)?(sig|live)(\?|$)/, (r) => r.fulfill({ status: 404, headers: { "access-control-allow-origin": "*" }, body: "" }));   // a slow run lasts past the page's next look for newer prices: there are none here
    await c.route(/\/live\/data\/icons\/index\.json/, (r) => J(r, [ocrKey(ITEM).slice(0, 3)]));
    await c.route(/\/live\/data\/icons\/(?!index)/, (r) => J(r, { [ocrKey(ITEM)]: CROP }));
    await c.route(/^https:\/\/maplestory\.io\//, (r) => r.fulfill({ status: 404, body: "" }));
    await c.route(/^https:\/\/api\.maplefm\.gg\/me$/, (r) => J(r, { signedIn: true, account: { id: "900000000000000002", name: "Sample", club: true, watchers: [] } }));
    await c.route(/^https:\/\/api\.maplefm\.gg\/me\/settings/, (r) => J(r, { settings: {}, updated: 0 }));
    let deals = [];
    await c.route(/^https:\/\/api\.maplefm\.gg\/deals\/mega/, (r) => J(r, { world: "Windia", deals }));
    const p = await c.newPage(), errs = []; p.on("pageerror", (e) => errs.push(e.message));
    await p.goto("https://maplefm.gg/", { waitUntil: "domcontentloaded" }); await p.waitForFunction(() => window.fmD && fmD() && fmD().snap && !document.getElementById("tab-mega").hidden, null, { timeout: 90000 });
    deals = await p.evaluate((n) => { const at = Math.floor(Date.now() / 1000), l = fmD().list.filter((i) => i.typ > 3000 && i.item !== n).slice(0, 6).map((i) => i.item); l.splice(1, 0, n); return l.map((x, k) => ({ t: at - 60 * k, item: x, s: "Seller" + k, p: 1000, q: 1, where: "FM3 ch9", flip: 9000, off: 0.4, typ: 20000, roll: "clean" })); }, ITEM);
    // every item picture on screen, its place, and the row or box it belongs to
    const look = (root, box) => p.evaluate(({ root, box, crop }) => [...document.querySelectorAll(root)].map((im) => { const r = im.getBoundingClientRect(), h = im.closest(box) || im.parentNode, k = h.getBoundingClientRect(); const cs = getComputedStyle(h); const clip = /hidden|clip/.test(cs.overflow);
      return { crop: im.src === crop, w: Math.round(r.width), h: Math.round(r.height), out: clip ? 0 : Math.round(Math.max(k.top - r.top, r.bottom - k.bottom, k.left - r.left, r.right - k.right)), broken: im.complete && !im.naturalWidth, item: (h.innerText || "").split("\n")[0].slice(0, 30) }; }).filter((x) => x.w), { root, box, crop: CROP });
    const judge = (where, l, max, needCrop) => {
      const bad = l.filter((x) => x.w > max || x.h > max || x.out > 1 || x.broken);
      ok(`${name}: ${where}: ${l.length} pictures inside their space`, l.length && !bad.length, JSON.stringify(bad.slice(0, 3)));
      if (needCrop) ok(`${name}: ${where}: the crop was really drawn`, l.some((x) => x.crop), "");
    };
    await p.evaluate(() => document.getElementById("tab-mega").click()); await p.waitForFunction((n) => document.querySelectorAll("#mega-list tr[data-item]").length >= n, deals.length, { timeout: 20000 }).catch(() => {});
    await p.waitForFunction((s) => [...document.querySelectorAll("#mega-list img")].some((i) => i.src === s && i.complete), CROP, { timeout: 15000 }).catch(() => {});
    judge("Mega Deals", await look("#mega-list tr[data-item] img", "tr"), 40, true);
    await p.evaluate(() => document.getElementById("tab-prices").click()); await p.waitForTimeout(400);
    judge("price board", (await look("#rows td img", ".itc")).slice(0, 80), 40, false);
    if (/^desktop|sideways/.test(name)) judge("best deals", await look("#fdl .fd img", ".itc"), 44, false);   // beside the list: a computer, or a phone that opens
    else ok(`${name}: the prices have the screen to themselves, the best deals are on the Deals page`, await p.evaluate(() => ![...document.querySelectorAll(".fd")].some((e) => e.offsetHeight)), "");
    await p.evaluate((n) => { location.hash = "#item=" + encodeURIComponent(n); }, ITEM); await p.waitForFunction((s) => [...document.querySelectorAll("#ip .ih img")].some((i) => i.src === s), CROP, { timeout: 15000 }).catch(() => {});
    judge("item card", await look("#ip .ih .itc img", ".itc"), 64, true);
    ok(name + ": no script errors", !errs.length, errs[0]); await c.close();
  }));
  await b.close(); const bad = log.filter((x) => !x).length; console.log(bad ? bad + " of " + log.length + " failed" : "all " + log.length + " passed"); process.exit(bad ? 1 : 0);
})().catch((e) => { console.log("FAIL crashed: " + e.message); process.exit(1); });

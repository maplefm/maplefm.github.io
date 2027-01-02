// Tablets held upright and phones held sideways show an item of the price list on one line. Everything of it stays inside the
// list, so nothing is cut at the right edge, nothing touches, and the list has no sideways scroll whose arrow covers a number.
// What was wrong: a small graph came in beside the change, and its column kept the width of the number alone.
//   FIXTURE=market-a node tests/price-row-fit.cjs     ROOT=<checkout> tests another copy
process.env.FIXTURE = process.env.FIXTURE || "market-a";
const pw = require("playwright"), fs = require("fs"), path = require("path"), FX = require("./fixture.cjs"), DC = require("./day-changes.cjs"), ROOT = process.env.ROOT || path.join(__dirname, "..");
const MIME = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".json": "application/json", ".png": "image/png", ".svg": "image/svg+xml" };
const SIZES = [[744, 1133], [760, 1100], [768, 1024], [820, 1180], [900, 1200], [999, 1300], [844, 390], [932, 430]];
(async () => {
  const b = await pw.chromium.launch(); let bad = 0;
  // not every Chromium enlarges letters by itself: older ones read text-size-adjust and do nothing. There the larger sizes are not run, and say so
  const q = await b.newPage({ isMobile: true, hasTouch: true, viewport: { width: 400, height: 400 } }), tall = (z) => q.setContent('<html style="text-size-adjust:' + z + '%"><meta name="viewport" content="width=device-width"><span>M</span>').then(() => q.evaluate(() => document.querySelector("span").offsetHeight));
  const grows = process.env.NO_BIG !== "1" && await tall(200) > 1.5 * await tall(100); await q.close(); if (!grows) console.log("not run: letters 150% and 200%, this browser doesn't enlarge them (" + b.version() + ")");
  for (const big of grows ? [100, 150, 200] : [100]) {
    const c = await b.newContext({ viewport: { width: 768, height: 1024 }, hasTouch: true, isMobile: true, serviceWorkers: "block" });
    await c.route(/^https:\/\/maplefm\.gg\//, (r) => { let f = path.join(ROOT, decodeURIComponent(new URL(r.request().url()).pathname)); if (f.endsWith(path.sep)) f += "index.html"; return fs.existsSync(f) && fs.statSync(f).isFile() ? r.fulfill({ status: 200, contentType: MIME[path.extname(f)] || "application/octet-stream", body: fs.readFileSync(f) }) : r.fulfill({ status: 404, body: "" }); });
    await FX.use(c, {}); await DC.use(c); if (big > 100) await c.addInitScript((z) => { const f = () => { const e = document.createElement("style"); e.textContent = "html { text-size-adjust: " + z + "% !important; }"; document.documentElement.append(e); }; document.documentElement ? f() : new MutationObserver((l, o) => { if (document.documentElement) { o.disconnect(); f(); } }).observe(document, { childList: true }); }, big);
    const p = await c.newPage(); await p.goto("https://maplefm.gg/", { waitUntil: "domcontentloaded" }); await p.waitForFunction(() => window.fmD && fmD() && fmD().snap && document.querySelectorAll("#rows tr[data-item] .chb").length > 5, null, { timeout: 90000 });
    for (const [width, height] of SIZES) {
      await p.setViewportSize({ width, height }); await p.waitForTimeout(700);
      const o = await p.evaluate(() => {
        const g = document.createRange(), t = document.querySelector("#rows").closest(".tbox"), edge = t.getBoundingClientRect().right, tx = (e) => { const w = document.createTreeWalker(e, 4), q = []; while (w.nextNode()) if (w.currentNode.data.trim() && !w.currentNode.parentElement.closest(".sr")) { g.selectNodeContents(w.currentNode); const r = g.getBoundingClientRect(); if (r.width) q.push(r); } e.querySelectorAll("svg").forEach((v) => q.push(v.getBoundingClientRect())); const m = (k, f) => Math[f](...q.map((r) => r[k])); return { left: m("left", "min"), right: m("right", "max"), top: m("top", "min"), bottom: m("bottom", "max") }; }, R = [...document.querySelectorAll("#rows tr[data-item]")].slice(0, 80);
        // the widest change the list can show
        const w = R.find((r) => r.querySelector(".chb")).querySelector(".pct"), had = w.textContent; w.textContent = "+999%"; const out = [], touch = [];
        for (const r of R) { const B = [...r.cells].filter((e) => e.offsetParent && e.textContent.trim()).map(tx); if (B.some((x) => x.right > edge + .5)) out.push(r.dataset.item); if (B.some((x, i) => B.some((y, j) => j > i && x.left < y.right && y.left < x.right && x.top < y.bottom - 2 && y.top < x.bottom - 2))) touch.push(r.dataset.item); }
        const slide = t.scrollWidth - t.clientWidth; w.textContent = had; return { n: R.length, big: document.documentElement.classList.contains("tx"), cut: out.length, touch: touch.length, slide, eg: out[0] || touch[0] };
      });
      const ok = o.n > 40 && !o.cut && !o.touch && o.slide < 1 && (big === 100 || o.big); if (!ok) bad++; console.log((ok ? "ok   " : "FAIL ") + width + " x " + height + ", letters " + big + "%" + (ok ? "" : " | " + JSON.stringify(o)));
    }
    await c.close();
  }
  await b.close(); console.log(bad ? bad + " FAILED" : "all ok"); process.exit(bad ? 1 : 0);
})().catch((e) => { console.log("CRASH " + e.stack); process.exit(2); });

// Front page header on common laptop widths: one line, and the page doesn't jump while it loads (Core Web Vitals CLS
// under 0.1). Nov 29 2026: the live pill's "No scans yet" flash wrapped the header and shifted the page by 52 px and
// back, CLS 1.15 at 1366 wide; at 1280 and 1536 the header sat on two lines. Serves this checkout's board on maplefm.gg.
// Run: NODE_PATH=$(npm root -g) node tests/header-cls.cjs   (exit 1 on any failure)
const pw = require("playwright"), fs = require("fs"), R = require("path").join(__dirname, "..");
const log = []; const ok = (n, c, note) => log.push((c ? "ok   " : "FAIL ") + n + (note ? " | " + note : ""));
(async () => {
  const b = await pw.chromium.launch();
  for (const [w, h] of [[1280, 720], [1366, 768], [1440, 900], [1536, 864], [1920, 1080]]) {
    const measure = async () => {
    const ctx = await b.newContext({ viewport: { width: w, height: h } });
    await ctx.route(/classicrank\.com/, (r) => r.fulfill({ status: 200, contentType: "application/json", body: '{"data":[]}' }));
    await ctx.route(/api\.maplefm\.gg\/(hit|speed)/, (r) => r.fulfill({ status: 204, body: "" }));
    await ctx.route(/^https:\/\/maplefm\.gg\/(\?[^#]*)?$|^https:\/\/maplefm\.gg\/assets\/(board\.min\.js|board\.min\.css|nav\.css|navback\.js|front\.js|front\.css|deals\.js|equip-roll\.js|equip-b1\.js|equip-b1\.css|deals\.css|sitesearch\.js)/, (r) => {
      const u = new URL(r.request().url()), f = u.pathname === "/" ? "/index.html" : u.pathname;
      r.fulfill({ status: 200, contentType: f.endsWith(".js") ? "application/javascript" : f.endsWith(".css") ? "text/css" : "text/html", body: fs.readFileSync(R + f) });
    });
    const p = await ctx.newPage(); const errs = []; p.on("pageerror", (e) => errs.push(e.message));
    await p.addInitScript(() => { window.__cls = 0; new PerformanceObserver((l) => { for (const e of l.getEntries()) if (!e.hadRecentInput) {window.__cls += e.value; if (e.value > 0.02) (window.__src = window.__src || []).push([+e.value.toFixed(3), Math.round(e.startTime), ...(e.sources || []).slice(0, 3).map((x) => (x.node ? (x.node.id || String(x.node.className) || x.node.nodeName) : "?") + " y" + Math.round(x.previousRect.y) + ">" + Math.round(x.currentRect.y))]);} }).observe({ type: "layout-shift", buffered: true }); });
    await p.goto("https://maplefm.gg/", { waitUntil: "load" });
    await p.waitForFunction(() => document.querySelectorAll("#rows tr[data-item]").length > 20, null, { timeout: 60000 }).catch(() => {});
    await p.waitForTimeout(3000);
    const r = await p.evaluate(() => ({ cls: +window.__cls.toFixed(3), hdr: Math.round(document.querySelector(".top").getBoundingClientRect().height), live: document.getElementById("livetxt").textContent, src: window.__src || [] }));
    await ctx.close();
    return [r, errs];
    };
    // one re-measure before failing: a shared CI runner once read 0.35 at 1536 that no local run (even at 6x slower CPU)
    // repeated; a real regression fails both times and prints the elements that moved
    let [r, errs] = await measure();
    if (r.cls >= 0.1 || r.hdr >= 90) { const first = r; [r, errs] = await measure(); r.first = first; }
    ok(w + " wide: header on one line", r.hdr < 90, JSON.stringify(r));
    ok(w + " wide: page doesn't jump while loading (CLS < 0.1)", r.cls < 0.1, JSON.stringify(r));
    ok(w + " wide: no script errors", !errs.length, errs.join("; "));
  }
  // a wider fallback font (before Outfit loads, or a PC without it) must not wrap the header either: Nov 29 2026 the
  // 1536 wide header went to two lines and back on the CI runner's DejaVu fallback, CLS 0.34
  for (const w of [1280, 1366, 1440, 1536, 1600, 1920]) {
    const ctx = await b.newContext({ viewport: { width: w, height: 864 } });
    await ctx.route(/fonts\.(googleapis|gstatic)\.com|classicrank\.com|api\.maplefm\.gg\/(hit|speed)/, (r) => r.abort());
    await ctx.route(/^https:\/\/maplefm\.gg\/(\?[^#]*)?$|^https:\/\/maplefm\.gg\/assets\/(board\.min\.js|board\.min\.css|nav\.css|navback\.js|front\.js|front\.css|deals\.js|equip-roll\.js|equip-b1\.js|equip-b1\.css|deals\.css|sitesearch\.js)/, (r) => {
      const u = new URL(r.request().url()), f = u.pathname === "/" ? "/index.html" : u.pathname;
      const css = f.endsWith(".css");
      r.fulfill({ status: 200, contentType: f.endsWith(".js") ? "application/javascript" : css ? "text/css" : "text/html", body: css ? fs.readFileSync(R + f, "utf8") + '\n*{font-family:"DejaVu Sans",Verdana,sans-serif !important}' : fs.readFileSync(R + f) });
    });
    const p = await ctx.newPage();
    await p.goto("https://maplefm.gg/", { waitUntil: "domcontentloaded" }); await p.waitForTimeout(400);
    const hh = await p.evaluate(() => Math.round(document.querySelector(".top").getBoundingClientRect().height));
    ok(w + " wide, wide fallback font: header on one line", hh < 90, "header " + hh + " px");
    await ctx.close();
  }
  await b.close();
  console.log(log.join("\n"));
  process.exit(log.some((l) => l.startsWith("FAIL")) ? 1 : 0);
})();

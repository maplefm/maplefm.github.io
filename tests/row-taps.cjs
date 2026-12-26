// A tap on a row of a list opens that row's own item, map or monster, and a tap anywhere else doesn't (Dec 22 2026).
// Safari before its spring 2026 repair ignores position:relative on a table row. The links' invisible tap areas then covered
// the whole first screen, so any tap opened the last row's link. The site checks have no Safari, so Chromium is made to behave
// like that one: rows can't be positioned, and the rules meant for Safari's engine apply. Pages come from this checkout.
//   node tests/row-taps.cjs            Chromium as it is, and Chromium behaving like the older Safari
//   ENGINE=webkit node tests/row-taps.cjs       the real engine, where it is installed
// The box around a list must not be a size container (container-type): Safari's engine then crashes on Back to the page on a
// touch screen 640 to 869 px wide (Dec 26 2026). Read from the styles in every engine; the real one also goes Back.
const pw = require("playwright"), fs = require("fs"), path = require("path");
const ROOT = path.resolve(process.env.SITE_ROOT || path.join(__dirname, "..")), ENGINE = process.env.ENGINE || "chromium";
const TYPES = { html: "text/html", js: "application/javascript", css: "text/css", json: "application/json", png: "image/png", svg: "image/svg+xml", webp: "image/webp", woff2: "font/woff2" };
const PAGES = ["/monster/stirge/", "/map/henesys/", "/item/dark-marble/", "/items/equipment/", "/items/scrolls/", "/quests/level-30-40/", "/crafting/tailoring/", "/windia/"];
const GATE = "@supports (-webkit-hyphens:none)", fails = []; let checks = 0;
const ok = (c, name) => { checks++; if (!c) fails.push(name); console.log((c ? "ok   " : "FAIL ") + name); };
// runs in the page: what answers a tap on a grid over the first screen, and at the start, middle and end of each row
function look() {
  const near = (k, x, y) => x >= k.left - 14 && x <= k.right + 14 && y >= k.top - 14 && y <= k.bottom + 14, out = { stray: 0, points: 0, to: "", rows: 0, wrong: [], none: 0, wide: 0 };
  scrollTo(0, 0);
  for (let y = 75; y < innerHeight - 60; y += 22) for (let x = 14; x < innerWidth - 10; x += 26) {
    const e = document.elementFromPoint(x, y), a = e && e.closest("a[href]"); out.points++; if (!a) continue;
    const row = a.closest("tr,li"), boxes = [...a.getClientRects()].concat(row ? [row.getBoundingClientRect()] : []);
    if (!boxes.some((k) => near(k, x, y))) { out.stray++; out.to = a.textContent.trim().slice(0, 30); }
  }
  for (const tr of document.querySelectorAll("main table.rows tr")) {
    const td = tr.cells[0]; if (!td || td.tagName !== "TD" || !tr.offsetWidth) continue;
    const a = td.querySelector(".mobrow b > a") || [...td.children].map((e) => e.tagName === "A" && !e.classList.contains("lv") ? e : e.tagName === "B" ? e.querySelector("a") : null).find(Boolean); if (!a) continue;
    tr.scrollIntoView({ block: "center" }); const k = tr.getBoundingClientRect(); out.rows++;
    for (const f of [0.03, 0.5, 0.97]) {
      const e = document.elementFromPoint(k.left + k.width * f, k.bottom - 4), h = e && e.closest("a[href]");
      if (!h) out.none++; else if (h !== a && !tr.contains(h)) out.wrong.push(a.textContent.trim().slice(0, 20) + " opens " + h.textContent.trim().slice(0, 20));
    }
  }
  out.boxes = [...document.querySelectorAll("main table.rows")].filter((t) => (getComputedStyle(t.parentElement).containerType || "normal") !== "normal").length;
  out.wide = document.documentElement.scrollWidth - innerWidth; return out;
}
(async () => {
  const b = await pw[ENGINE].launch();
  for (const old of ENGINE === "chromium" ? [false, true] : [false]) for (const [w, h, tag] of [[390, 844, "phone"], [1280, 900, "desktop"]]) {
    const phone = w < 700, ctx = await b.newContext(Object.assign({ viewport: { width: w, height: h } }, phone && ENGINE !== "firefox" ? { hasTouch: true, isMobile: true } : {}));
    await ctx.route("**/*", (route) => {
      const u = new URL(route.request().url()); if (u.host !== "maplefm.gg") return route.abort();
      let f = decodeURIComponent(u.pathname); if (f.endsWith("/")) f += "index.html"; const p = path.join(ROOT, f);
      if (!p.startsWith(ROOT) || !fs.existsSync(p) || !fs.statSync(p).isFile()) return route.fulfill({ status: 404, body: "nf" });
      let body = fs.readFileSync(p); if (old && p.endsWith(".css")) body = body.toString().split(GATE).join("@supports (display:block)") + "\ntr{position:static!important}";
      return route.fulfill({ status: 200, contentType: TYPES[p.split(".").pop()] || "application/octet-stream", body });
    });
    const name = (ENGINE === "chromium" ? (old ? "like the older Safari" : "Chromium") : ENGINE) + ", " + tag;
    for (const u of PAGES) {
      const p = await ctx.newPage(); await p.goto("https://maplefm.gg" + u, { waitUntil: "domcontentloaded", timeout: 60000 }); await p.waitForTimeout(400); const r = await p.evaluate(look);
      ok(!r.stray, `${name}, ${u}: a tap on the first screen opens what is under it` + (r.stray ? ` (${r.stray} of ${r.points} points open ${r.to})` : ""));
      ok(r.rows > 0 && !r.wrong.length && !r.none, `${name}, ${u}: each of ${r.rows} rows opens its own link, from edge to edge` + (r.wrong.length ? ` (${r.wrong[0]})` : r.none ? ` (${r.none} points open nothing)` : ""));
      ok(r.wide <= 0, `${name}, ${u}: no sideways scrolling` + (r.wide > 0 ? ` (${r.wide} px)` : ""));
      ok(!r.boxes, `${name}, ${u}: no list stands in a size container`); await p.close();
    }
    await ctx.close();
  }
  if (ENGINE === "webkit") for (const u of PAGES) {
    const ctx = await b.newContext({ viewport: { width: 820, height: 1180 }, hasTouch: true, isMobile: true }), p = await ctx.newPage(); let crashed = false; p.on("crash", () => { crashed = true; });
    await ctx.route("**/*", (route) => {
      const x = new URL(route.request().url()); if (x.host !== "maplefm.gg") return route.abort();
      const f = path.join(ROOT, decodeURIComponent(x.pathname) + (x.pathname.endsWith("/") ? "index.html" : ""));
      if (x.pathname === "/next") return route.fulfill({ status: 200, contentType: "text/html", body: "<!doctype html><meta name=viewport content='width=device-width'><p>next" });
      return fs.existsSync(f) && fs.statSync(f).isFile() ? route.fulfill({ status: 200, contentType: TYPES[f.split(".").pop()] || "application/octet-stream", body: fs.readFileSync(f) }) : route.fulfill({ status: 404, body: "nf" });
    });
    await p.goto("https://maplefm.gg" + u, { waitUntil: "load", timeout: 60000 }); await p.waitForTimeout(300); await p.goto("https://maplefm.gg/next", { waitUntil: "load" });
    await p.goBack({ waitUntil: "load", timeout: 15000 }).catch(() => {}); await p.waitForTimeout(300);
    ok(!crashed && new URL(p.url()).pathname === u, `webkit, tablet, ${u}: Back opens the page again`); await ctx.close().catch(() => {});
  }
  await b.close(); console.log(fails.length ? `\n${fails.length} of ${checks} FAILED` : `\nall ${checks} passed`); process.exit(fails.length ? 1 : 0);
})();

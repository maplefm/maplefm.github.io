// Map pages where two cards stand side by side on a narrow screen: a tablet held upright, a phone held sideways, an
// unfolded phone. The exits and drops tables were wider than their card, so the page slid sideways or, in Safari, the
// Directions buttons and prices were cut off at the edge, and names on the little map hung over it too. Also after turning, and after a window
// got lower or higher at the same width: a low one has the menu at its side.
// The pages use the device's own Inter or system letters. A test machine may have neither, and what it takes instead is wider than on any
// phone, Mac or Windows PC, so the pages get the site's own Inter here and every machine measures the same.
//
// Run: NODE_PATH=$(npm root -g) node tests/map-pages-fit.cjs     ENGINE=webkit|firefox   ROOT=<checkout>
const pw = require("playwright"), fs = require("fs"), path = require("path"), ROOT = process.env.ROOT || path.join(__dirname, ".."), ENG = process.env.ENGINE || "chromium";
const MIME = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".json": "application/json", ".png": "image/png", ".woff2": "font/woff2" };
const SIZES = [[1366, 768], [768, 1024], [834, 1194], [850, 1100], [920, 1100], [921, 1100], [844, 390], [926, 428], [871, 585], [951, 585], [951, 700], [951, 585], [780, 360], [700, 760], [700, 600], [500, 700], [500, 460], [390, 664]];
const MAPS = ["kerning-city", "caution-falling-down", "ant-tunnel-i", "henesys-park", "remains-tomb-iv", "sleepywood-hotel", "utahs-pig-farm", "3-way-road-split", "the-burnt-land-iii", "the-forest-north-of-ellinia", "lith-harbor", "deep-valley-iii", "in-a-small-forest"];
const INTER = '@font-face{font-family:Inter;src:url(/assets/fonts/inter-1.woff2) format("woff2");font-weight:400 800;font-display:block}\n';
let bad = 0; const ok = (t, c, n) => { if (!c) bad++; console.log((c ? "ok   " : "FAIL ") + ENG + ": " + t + (c || n === undefined ? "" : " | " + JSON.stringify(n).slice(0, 600))); };
(async () => {
  const b = await pw[ENG].launch({ proxy: { server: "http://127.0.0.1:9" } }), found = {}, seen = {}, todo = MAPS.slice(), errs = [];
  await Promise.all([0, 1].map(async () => {
    const c = await b.newContext({ viewport: { width: 1366, height: 768 }, serviceWorkers: "block" }), p = await c.newPage(); p.on("pageerror", (e) => errs.push(e.message));
    await c.route("**/*", (r) => { const u = new URL(r.request().url()); let f = path.join(ROOT, decodeURIComponent(u.pathname)); if (f.endsWith(path.sep)) f += "index.html"; if (u.pathname === "/assets/fonts/inter-1.woff2") f = path.join(__dirname, "..", u.pathname); const t = MIME[path.extname(f)]; return u.hostname === "maplefm.gg" && t && fs.existsSync(f) ? r.fulfill({ status: 200, contentType: t, body: u.pathname === "/item/world.css" ? INTER + fs.readFileSync(f, "utf8") : fs.readFileSync(f) }) : r.abort(); });
    for (let m; (m = todo.shift());) {
      await p.goto("https://maplefm.gg/map/" + m + "/", { waitUntil: "load" });
      const own = await p.evaluate(async () => { await Promise.all(["400", "700", "800"].map((w) => document.fonts.load(w + " 16px Inter"))); return [...document.fonts].some((f) => f.family.replace(/"/g, "") === "Inter" && f.status === "loaded"); }); if (!own) errs.push(m + ": the letters did not load");
      for (const [w, h] of SIZES) {
        await p.setViewportSize({ width: w, height: h }); await p.waitForTimeout(450);   // names and labels are fitted again shortly after a turn
        const z = await p.evaluate(() => {
          const d = document.documentElement, out = [], here = (e) => e.checkVisibility() && e.getBoundingClientRect().width;
          if (d.scrollWidth > d.clientWidth) out.push("page slides " + (d.scrollWidth - d.clientWidth));
          for (const e of document.querySelectorAll(".blk table.rows, .blk table.rows .navh, .blk .pchip")) { if (!here(e)) continue; const r = e.getBoundingClientRect(), q = e.closest(".blk").getBoundingClientRect(); if (r.right > q.right + 1 || r.left < q.left - 1) out.push((e.className || e.tagName) + " over the edge by " + Math.round(Math.max(r.right - q.right, q.left - r.left))); }
          const x = [...document.querySelectorAll("table.exits tr")].slice(1).filter(here), said = x.filter((tr) => { const s = tr.cells[2].textContent.trim(); return !s || [...tr.querySelectorAll("small")].some((e) => here(e) && e.textContent.trim() === s); });
          if (said.length !== x.length) out.push("an exit without its place");
          return [out, x.length];
        });
        const k = w + " x " + h; seen[k] = (seen[k] || 0) + (z[1] > 0); if (z[0].length) (found[k] = found[k] || []).push(m + ": " + z[0].slice(0, 2).join(", "));
      }
    }
  }));
  for (const k of new Set(SIZES.map((s) => s.join(" x ")))) { ok(k + ": tables, buttons and labels stay on their card, each exit says where it is (" + seen[k] + " maps)", !found[k] && seen[k] > 6, found[k] || seen[k]); }
  ok("no script error", !errs.length, errs); await b.close(); console.log(bad ? bad + " FAILED" : "all ok"); process.exit(bad ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });

// The menu at the top of every page: all its places are on the screen, with their names, in one bar, on computers from
// 1000 px wide, signed out and signed in (Dec 26 2026). The new menu has eight places; on pages with a narrow column of text
// (Earn, Terms, Streamers...) it was wider than its bar and the last ones sat behind an arrow. And the pages built by the
// price job carry the menu of the last build for a while after a change: their five places have to keep their names too.
//   node tests/menu-fits.cjs            LOCAL=<checkout> tests another version
const { chromium } = require("playwright"), http = require("http"), fs = require("fs"), path = require("path");
const ROOT = path.resolve(process.env.LOCAL || path.join(__dirname, ".."));
const TYPES = { html: "text/html", js: "text/javascript", css: "text/css", json: "application/json", png: "image/png", svg: "image/svg+xml", woff2: "font/woff2" };
const file = (u) => { let f = decodeURIComponent(new URL(u, "http://x").pathname); if (f.endsWith("/")) f += "index.html"; const p = path.join(ROOT, f); return p.startsWith(ROOT) && fs.existsSync(p) && fs.statSync(p).isFile() ? p : null; };
const srv = http.createServer((q, r) => { const p = file(q.url); if (!p) { r.writeHead(404); return r.end("nf"); } r.writeHead(200, { "Content-Type": TYPES[p.split(".").pop()] || "application/octet-stream" }); fs.createReadStream(p).pipe(r); });
const has = (f) => /class="sitenav/.test(fs.readFileSync(f, "utf8"));
const dirs = ["bot", "help", "items", "guides", "training", "quests", "item/work-gloves", "map/sleepywood", "training/level-30-40", "quest/pios-collecting-recycled-goods"];
const PAGES = fs.readdirSync(ROOT).filter((f) => f.endsWith(".html") && has(path.join(ROOT, f))).map((f) => (f === "index.html" ? "/" : "/" + f))
  .concat(dirs.filter((d) => fs.existsSync(path.join(ROOT, d, "index.html")) && has(path.join(ROOT, d, "index.html"))).map((d) => "/" + d + "/"));
const SIZES = [[1000, 800], [1024, 800], [1024, 600], [1100, 640], [1180, 800], [1216, 800], [1280, 800], [1321, 800], [1366, 800], [1920, 800]], fails = []; let checks = 0;
const ok = (c, name) => { checks++; if (!c) fails.push(name); };
(async () => {
  await new Promise((r) => srv.listen(0, r));
  const at = "http://localhost:" + srv.address().port, b = await chromium.launch(), jobs = [];
  // a computer without our web font shows wider letters: both are looked at
  for (const pg of PAGES) for (const how of ["signed out", "signed in", "wide letters"]) jobs.push([pg, how]);
  ok(PAGES.length >= 15, "at least 15 pages carry the menu, found " + PAGES.length);
  const one = async () => {
    for (let j; (j = jobs.shift());) {
      const [pg, how] = j, c = await b.newContext({ viewport: { width: 1366, height: 800 }, serviceWorkers: "block" });
      await c.route(/^https:/, (r) => /^https:\/\/api\.maplefm\.gg\/me$/.test(r.request().url()) && how === "signed in"
        ? r.fulfill({ status: 200, contentType: "application/json", headers: { "access-control-allow-origin": at, "access-control-allow-credentials": "true" }, body: JSON.stringify({ signedIn: true, account: { id: "900000000000000002", name: "sample", club: true, watchers: [] } }) }) : r.abort());
      if (how === "wide letters") await c.addInitScript(() => document.addEventListener("DOMContentLoaded", () => { const s = document.createElement("style"); s.textContent = '.sitenav *{font-family:"DejaVu Sans",Verdana,sans-serif!important}'; document.head.appendChild(s); }));
      const p = await c.newPage(); await p.goto(at + pg, { waitUntil: "domcontentloaded" }); await p.waitForSelector(".sitenav .sn-links a", { state: "attached" });
      for (const [w, h] of SIZES) {
        await p.setViewportSize({ width: w, height: h }); await p.waitForTimeout(how === "signed in" ? 350 : 200);
        const bad = await p.evaluate(() => {
          const R = (e) => e.getBoundingClientRect(), n = document.querySelector(".sitenav"), l = n.querySelector(".sn-links"), a = [...l.querySelectorAll("a")], out = [], box = R(l);
          // a low window up to 1100 px wide has the bar of the phone at its left side instead: nothing of the page may lie under it
          const side = [...document.querySelectorAll(".nb")].find((e) => e.getClientRects().length && R(e).height > R(e).width); if (side) { const b = n.querySelector(".sn-brand"); if (b && b.getClientRects().length && R(b).left < R(side).right - 1) out.push("the logo lies under the bar at the side"); }
          const want = n.classList.contains("sn-nb") ? 8 : 5; if (a.length !== want) out.push(a.length + " places, not " + want);
          if (l.getClientRects().length) a.forEach((e) => { const r = R(e), name = e.innerText.trim(); if (!name || r.width < 20) out.push("a place without its name: " + e.getAttribute("href")); else if (r.left < Math.max(0, box.left) - 1 || r.right > Math.min(innerWidth, box.right) + 1) out.push(name + " ends at " + Math.round(r.right) + ", the bar at " + Math.round(box.right) + ", the screen at " + innerWidth); });
          if (a.some((e) => Math.abs(R(e).top - R(a[0]).top) > 4)) out.push("more than one row");
          const s = n.querySelector(".sn-search"), q = s && s.getClientRects().length && R(s); if (q && q.width < 90) out.push("the search box is only " + Math.round(q.width) + " px wide"); if (q && q.right > box.left + 1 && q.bottom > box.top + 1 && q.left < box.right) out.push("the search box runs into the menu");
          if (document.documentElement.scrollWidth > innerWidth + 1) out.push("the page scrolls sideways by " + (document.documentElement.scrollWidth - innerWidth));
          return out.slice(0, 3).join("; ");
        });
        ok(!bad, `${pg} at ${w} x ${h}, ${how}: ${bad}`);
      }
      await c.close();
    }
  };
  await Promise.all([one(), one(), one()]);
  await b.close(); srv.close();
  fails.forEach((f) => console.log("FAIL " + f)); console.log(`menu: ${checks - fails.length}/${checks} passed on ${PAGES.length} pages`); process.exit(fails.length ? 1 : 0);
})().catch((e) => { console.log("FAIL the test stopped: " + e.message); process.exit(1); });

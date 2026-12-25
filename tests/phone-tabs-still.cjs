// Item, map, monster, quest and training pages fold their cards into tabs on a phone (assets/pagetabs.js). The bar comes
// with a script, after the page may already be on the screen: the cards must not move when it arrives (Dec 24 2026), and a
// page with one card, which gets no bar, must have no empty strip. The script is held back here, so the order is certain.
// One page of every shape the site has is read from this checkout; nothing reaches the live site.
// Run: NODE_PATH=$(npm root -g) node tests/phone-tabs-still.cjs [chromium|webkit]
const pw = require("playwright"), fs = require("fs"), path = require("path"), ENGINE = pw[process.argv[2] || "chromium"], ROOT = process.env.PAGE_ROOT || path.join(__dirname, "..");
const TYPE = { js: "application/javascript", css: "text/css", png: "image/png", html: "text/html", json: "application/json" };
let bad = 0; const ok = (n, c, x) => { console.log((c ? "ok   " : "FAIL ") + n + (c ? "" : " | " + JSON.stringify(x))); if (!c) bad++; };
const shapes = {};
for (const d of ["quest", "map", "monster", "item", "training"]) for (const n of fs.readdirSync(path.join(ROOT, d)).sort()) {
  const f = path.join(ROOT, d, n, "index.html"); if (!fs.existsSync(f)) continue;
  const s = fs.readFileSync(f, "utf8"), at = s.search(/<div class="lay[^>]*data-tabs/); if (at < 0) continue;
  const cols = s.slice(at).split('<div class="col">').slice(1).map((c) => (c.match(/<section class="blk[^>]*data-tab=/g) || []).map((t) => /[" ]head[" ]/.test(t) ? "h" : "c").join(""));
  const k = d + " " + cols.join("|"); if (!shapes[k]) shapes[k] = "/" + d + "/" + n + "/";
}
(async () => {
  const b = await ENGINE.launch();
  const one = async ([shape, pg]) => {
    const c = await b.newContext({ viewport: { width: 390, height: 844 } }); let letIn; const gate = new Promise((f) => { letIn = f; });
    await c.route(/.*/, async (r) => {
      const u = new URL(r.request().url()); if (u.hostname !== "maplefm.gg") return r.abort().catch(() => {});
      let f = decodeURIComponent(u.pathname); if (f.endsWith("/")) f += "index.html"; f = path.join(ROOT, f);
      if (/pagetabs\.js$/.test(f)) await gate;
      return (fs.existsSync(f) ? r.fulfill({ status: 200, contentType: TYPE[f.split(".").pop()] || "application/octet-stream", body: fs.readFileSync(f) }) : r.fulfill({ status: 404, body: "" })).catch(() => {});
    });
    await c.addInitScript(() => { window.__moved = 0; try { new PerformanceObserver((l) => l.getEntries().forEach((e) => { window.__moved += e.value; })).observe({ type: "layout-shift", buffered: true }); } catch (e) {} });
    const p = await c.newPage(); await p.goto("https://maplefm.gg" + pg, { waitUntil: "commit" }); await p.waitForSelector("footer"); await p.waitForTimeout(500);
    // how far the first card stands under the header (or the top of the cards, where the header is not one of them)
    const y = () => p.evaluate(() => { const l = document.querySelector(".lay[data-tabs]"), h = l.querySelector(".blk.head"), t = [...l.querySelectorAll(".blk[data-tab]:not(.head)")].filter((e) => e.offsetHeight).map((e) => e.getBoundingClientRect().y); return t.length ? Math.min(...t) - (h ? h.getBoundingClientRect().bottom : l.getBoundingClientRect().top) : null; });
    const early = await y(), m0 = await p.evaluate(() => window.__moved);
    letIn(); await p.waitForTimeout(700);
    const done = await y(), bar = await p.evaluate(() => !!document.querySelector(".ptabs")), moved = (await p.evaluate(() => window.__moved)) - m0;
    const empty = bar ? 0 : await p.evaluate(() => { const l = document.querySelector(".lay[data-tabs]"), h = l.offsetHeight; l.classList.add("tabbed"); document.querySelectorAll(".blk[data-tab]").forEach((e) => e.classList.add("on")); return h - l.offsetHeight; });
    const n = shape + " " + pg + ": ";
    if (bar) { ok(n + "the first card stays where it is when the tabs arrive", Math.abs(early - done) < 1, [early, done]); ok(n + "the page moves little (" + moved.toFixed(3) + ", limit 0.1)", moved < 0.1, moved); }
    else ok(n + "no tabs, no empty strip", empty === 0, empty);
    await c.close();
  };
  const all = Object.entries(shapes); ok("pages with tabs found (" + all.length + " shapes)", all.length > 15, all.length);
  for (let i = 0; i < all.length; i += 4) await Promise.all(all.slice(i, i + 4).map(one));
  await b.close(); console.log(bad ? bad + " FAILED" : "all passed"); process.exit(bad ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });

// Links and buttons on a phone answer a finger: about 44 px high, counted by what lies under each point, not by the box that
// is drawn. A link in a running sentence may be smaller when the lines around it leave no room.
//   node tests/finger-size.cjs BUILT_SITE     e.g. /tmp/ip after tools/itempages.py ran there
const pw = require("playwright"), fs = require("fs"), path = require("path");
const ROOT = path.resolve(process.argv[2] || path.join(__dirname, "..")), HOME = path.join(__dirname, "..");
const TYPES = { html: "text/html", js: "application/javascript", css: "text/css", json: "application/json", png: "image/png", svg: "image/svg+xml" };
const PAGES = ["/quests.html", "/map.html", "/report.html", "/terms.html", "/how-it-works.html", "/item/work-gloves/", "/items/scrolls/", "/quests/", "/quest/rogers-apple/", "/monster/orange-mushroom/", "/maps/", "/training/", "/training/level-21-30/", "/training/thief/", "/windia/", "/shop.html", "/guides/", "/scan/", "/builds/fighter-sword/", "/crafting/smithing/"];
const MIN = 38;                                                              // Android asks for 48 dp, Apple for 44 pt; under this a finger misses
function look(min) {
  const out = [], all = [...document.querySelectorAll("a[href],button,select,summary,input:not([type=hidden])")].filter((e) => e.checkVisibility({ visibilityProperty: true }) && !e.closest(".sitenav,.clubfoot,.nextbar"));
  for (const e of all) {
    if (e.getBoundingClientRect().width < 2) continue;
    scrollTo(0, scrollY + e.getBoundingClientRect().top - 350); const r = e.getBoundingClientRect(), x = r.left + Math.min(r.width / 2, 40), m = r.top + Math.min(r.height / 2, 12);
    const hit = (y) => { const t = document.elementFromPoint(x, y), l = t && t.closest("label"); return !!t && (t === e || e.contains(t) || !!(l && l.contains(e))); };
    if (!hit(m)) continue;                                                   // under the fixed bars, or covered by its row's own link
    let a = 0, b = 0; while (a < 40 && hit(m - a - 1)) a++; while (b < 40 && hit(m + b + 1)) b++;
    // what ends it above and below: a small one seen only once in CI can then be explained from the log
    const at = (y) => { const t = document.elementFromPoint(x, y); return t ? (t.tagName + "." + t.className).toLowerCase() + " " + t.textContent.trim().slice(0, 20) : "nothing"; };
    out.push([a + b + 1, (e.innerText || e.getAttribute("aria-label") || e.id).trim().slice(0, 24), a + b + 1 < min ? " (" + a + " up to " + at(m - a - 1) + ", " + b + " down to " + at(m + b + 1) + ", box " + Math.round(r.height) + " at " + Math.round(r.top) + ")" : ""]);
  }
  return out;
}
// words of one column never run over, or get cut off before, the next one
function spill() {
  const out = [];
  for (const td of document.querySelectorAll("main td")) {
    if (!td.checkVisibility() || !td.textContent.trim()) continue; const g = document.createRange(); g.selectNodeContents(td); let R = -1;
    for (const q of g.getClientRects()) R = Math.max(R, q.right); if (R > td.getBoundingClientRect().right + 1) out.push(td.textContent.trim().slice(0, 36));
  }
  return out;
}
(async () => {
  const b = await pw.chromium.launch(); let bad = 0;
  const ctx = await b.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
  await ctx.route("**/*", (route) => {
    const u = new URL(route.request().url()); if (u.host !== "maplefm.gg") return route.abort();
    let f = decodeURIComponent(u.pathname); if (f.endsWith("/")) f += "index.html";
    const p = [path.join(ROOT, f), path.join(HOME, f)].find((q) => fs.existsSync(q) && fs.statSync(q).isFile());
    return p ? route.fulfill({ contentType: TYPES[p.split(".").pop()] || "application/octet-stream", body: fs.readFileSync(p) }) : route.fulfill({ status: 404, body: "nf" });
  });
  await Promise.all(PAGES.map(async (u) => {
    const p = await ctx.newPage(); await p.goto("https://maplefm.gg" + u, { waitUntil: "load", timeout: 60000 }); await p.waitForTimeout(900);
    await p.setViewportSize({ width: 360, height: 800 }); await p.waitForTimeout(400); const over = await p.evaluate(spill); await p.setViewportSize({ width: 390, height: 844 }); await p.waitForTimeout(400);
    const r = await p.evaluate(look, MIN), small = r.filter((k) => k[0] < MIN), ok = r.length > 0 && !small.length && !over.length; if (!ok) bad++;
    console.log((ok ? "ok   " : "FAIL ") + u + ": " + r.length + " links and buttons, " + (small.length ? small.length + " too small: " + small.slice(0, 4).map((k) => k[1] + " " + k[0] + " px" + k[2]).join(", ") : "all " + MIN + " px or more") + (over.length ? "; " + over.length + " names leave their column: " + over.slice(0, 3).join(", ") : "")); await p.close();
  }));
  await b.close(); console.log(bad ? bad + " of " + PAGES.length + " pages FAILED" : "all " + PAGES.length + " pages pass"); process.exit(bad ? 1 : 0);
})();

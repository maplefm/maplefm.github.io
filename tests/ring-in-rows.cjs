// The keyboard ring is whole: in a row that scrolls sideways a ring outside the button is cut off, so it is drawn inside
// there, in the letters' colour on a filled button. Tab goes through each page; both themes, a phone and a computer.
// With the map data the training maps are listed too.
//   node tests/ring-in-rows.cjs [folder with built pages] [chromium|webkit|firefox] [world.json]
const pw = require("playwright"), fs = require("fs"), path = require("path"), ROOT = path.join(__dirname, "..");
const BUILT = process.argv[2] || "", T = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".json": "application/json", ".png": "image/png", ".gif": "image/gif", ".svg": "image/svg+xml" };
const Q = (id, n, lv) => ({ id, n, lv, g: "Sam", gid: 4, a: "Maple Island", rep: 0, jobs: [0], pre: [], need: [], kill: [], exp: 10, meso: 0, fame: 0, get: [], end: 4, town: "Amherst" });
const GUIDE = JSON.stringify({ items: {}, ids: {}, mobimg: {}, quests: [Q(1, "Blue Letter", 10), Q(2, "Blue Lamp", 15), Q(3, "Red Letter", 11)] });
const WORLD = process.argv[4] ? fs.readFileSync(process.argv[4], "utf8") : "";
const find = (p) => { if (p.endsWith("/")) p += "index.html"; return [...(BUILT && /\.html$/.test(p) ? [BUILT] : []), ROOT].map((d) => path.join(d, decodeURIComponent(p))).find((f) => fs.existsSync(f) && fs.statSync(f).isFile()); };
const PAGES = ["/quests.html", "/map.html", "/shop.html", "/streamers.html", "/404.html", "/quest/rogers-apple/", "/quests/", "/monster/orange-mushroom/", "/map/henesys/", "/training/", "/items/", "/item/work-gloves/"].filter((u) => find(u));
// where the ring of the element with the keyboard lies, what cuts it, and how it stands out from what is behind it
function ring(again) {
  const e = document.activeElement; if (!e || e === document.body) return null; if (e.__seen && !again) return "again"; e.__seen = 1;
  const s = getComputedStyle(e), r = e.getBoundingClientRect(), w = parseFloat(s.outlineWidth), off = parseFloat(s.outlineOffset), out = w + off;
  if (s.outlineStyle === "none" || !r.width) return "other";
  const cut = []; for (let m = e.parentElement; m && m !== document.body; m = m.parentElement) {
    const t = getComputedStyle(m); if (!/auto|scroll|hidden|clip/.test(t.overflowX + t.overflowY)) continue;
    const b = m.getBoundingClientRect(); if (b.top - (r.top - out) > 1 || r.bottom + out - b.bottom > 1) cut.push(String(m.id || m.className || m.tagName).slice(0, 24) + " " + [b.top - (r.top - out), r.bottom + out - b.bottom].map((v) => Math.round(v * 10) / 10)); }
  const P = (c) => (c.match(/[\d.]+/g) || []).map(Number), L = (c) => { const f = c.slice(0, 3).map((v) => { v /= 255; return v <= .03928 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4; }); return .2126 * f[0] + .7152 * f[1] + .0722 * f[2]; };
  let g = null; for (let n = off < 0 ? e : e.parentElement; n; n = n.parentElement) { const t = getComputedStyle(n); if (t.backgroundImage !== "none" && !/url/.test(t.backgroundImage)) return { name: "", cut: cut, ratio: 9 }; const c = P(t.backgroundColor); if (c.length === 3 || c[3] > .9) { g = c; break; } }
  const x = L(P(s.outlineColor)), y = L(g || [255, 255, 255]);
  return { name: e.tagName.toLowerCase() + "." + String(e.className).slice(0, 20) + " \"" + e.textContent.trim().slice(0, 20) + "\" in " + String(e.parentElement.id || e.parentElement.className).slice(0, 24), cut, ratio: +((Math.max(x, y) + .05) / (Math.min(x, y) + .05)).toFixed(2) };
}
(async () => {
  const b = await pw[process.argv[3] || "chromium"].launch(); let bad = 0, rows = 0; const errs = new Set();
  for (const dark of [false, true]) for (const w of [390, 1280]) {
    const c = await b.newContext({ viewport: { width: w, height: 800 }, colorScheme: dark ? "dark" : "light", reducedMotion: "reduce", serviceWorkers: "block" });
    await c.addInitScript((d) => { localStorage.setItem("fm-night", String(d)); localStorage.setItem("fm-map-me", '{"lv":30,"cls":"Fighter"}'); }, dark);
    await c.route("**/*", (r) => { const u = new URL(r.request().url()); if (WORLD && /data\/world\.json/.test(u.pathname)) return r.fulfill({ contentType: "application/json", headers: { "access-control-allow-origin": "*" }, body: WORLD }); if (/itemguide\.json/.test(u.pathname)) return r.fulfill({ contentType: "application/json", headers: { "access-control-allow-origin": "*" }, body: GUIDE }); const f = u.hostname === "maplefm.test" && find(u.pathname); return f ? r.fulfill({ contentType: T[path.extname(f)] || "application/octet-stream", body: fs.readFileSync(f) }) : r.abort(); });
    for (const u of PAGES) {
      const p = await c.newPage(); await p.goto("http://maplefm.test" + u); await p.waitForTimeout(600); if (WORLD && u === "/map.html") { await p.goto("http://maplefm.test/map.html#train"); await p.waitForSelector(".tw-sort button"); } await p.evaluate(() => { document.activeElement.blur(); scrollTo(0, 0); });
      for (let i = 0; i < 90; i++) {
        await p.keyboard.press("Tab"); let o = await p.evaluate(ring, false); if (o && o.cut && o.cut.length) { await p.waitForTimeout(250); o = await p.evaluate(ring, true); }   // a list may still be moving to it
        if (!o || o === "again") break; if (o === "other") continue; rows++;
        if (o.cut.length || o.ratio < 3) errs.add(`${u} ${w} ${dark ? "dark" : "light"}: ${o.name}${o.cut.length ? " cut by " + o.cut.join(", ") : ""}${o.ratio < 3 ? " " + o.ratio + " to 1" : ""}`);
      }
      await p.close();
    }
    await c.close();
  }
  await b.close(); errs.forEach((x) => console.log("FAIL " + x)); bad = errs.size;
  console.log(bad ? bad + " FAILED of " + rows : "ok   " + rows + " rings are whole and can be seen, on " + PAGES.length + " pages"); process.exit(bad || rows < 200 ? 1 : 0);
})();

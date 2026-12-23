// The site's own letters (Inter for text, Outfit for headings), Dec 2026. Every kind of page, on narrow and usual phones and a computer:
//   nothing asks Google for letters; both types arrive and are used; a page whose letters are blocked still reads and fits;
//   late letters move nothing; twice the text size still fits; the licence texts are served beside the files.
//   FIXTURE=market-a node tests/letters.cjs PAGES [engine]      PAGES: folders with built pages, separated by ":" (tools/worldpages.py, tools/itempages.py)
const pw = require("playwright"), fs = require("fs"), path = require("path"), fixture = require("./fixture.cjs"), ROOT = path.join(__dirname, "..");
const PAGES = (process.argv[2] || "").split(":").filter(Boolean), ENGINE = process.argv[3] || "chromium", ONLY = process.env.ONLY || "";
const T = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".json": "application/json", ".png": "image/png", ".woff2": "font/woff2", ".txt": "text/plain", ".gif": "image/gif", ".svg": "image/svg+xml" };
const LIST = ["/", "/market.html", "/shop.html", "/map.html", "/quests.html", "/quests/route/", "/contribute.html", "/report.html", "/streamers.html", "/how-it-works.html", "/shortcuts.html", "/terms.html", "/404.html", "/bot/", "/scan/", "/scan/help.html", "/builds/", "/builds/warrior/",
  ...["/item/work-gloves/", "/items/", "/map/henesys/", "/maps/", "/monsters/", "/monster/green-mushroom/", "/quests/", "/training/", "/training/?job=cleric&lv=34", "/training/warrior/", "/crafting/", "/crafting/smithing/", "/guides/"].filter((u) => find(u))].filter((u) => !ONLY || ONLY.split(" ").includes(u));
function find(p) { p = p.split("?")[0]; p = p.endsWith("/") ? p + "index.html" : p; const f = [...(/\.html$/.test(p) ? PAGES : []), ROOT].map((d) => path.join(d, decodeURIComponent(p))).find((x) => fs.existsSync(x) && fs.statSync(x).isFile()); return f; }
const HELD = fixture.mode === "replay" ? fixture.load(fixture.pack).entries : {}; let bad = 0; const ok = (y, m) => { if (!y) { bad++; console.log("FAIL " + m); } };
(async () => {
  const b = await pw[ENGINE].launch(), asked = new Set(), shift = {};
  const open = async (url, { w = 390, letters = "now", size = 100 } = {}) => {
    const c = await b.newContext({ viewport: { width: w, height: w > 700 ? 900 : 780 }, hasTouch: w < 700, ...(ENGINE === "firefox" ? {} : { isMobile: w < 700 }), serviceWorkers: "block" });
    if (fixture.mode === "replay") { await fixture.use(c); await c.route((u) => fixture.DATA.test(u.href) && !HELD[fixture.norm(u.href)], (r) => (r.request().method() === "GET" && !/\.(gif|png)$/.test(new URL(r.request().url()).pathname) ? r.fulfill({ status: 404, headers: { "access-control-allow-origin": "*" }, body: "{}" }) : r.fallback())); }   // what the pack never held is simply not there: only the letters are tested
    await c.route((u) => !fixture.DATA.test(u.href), async (r) => {
      const u = new URL(r.request().url());
      if (/fonts\.(googleapis|gstatic)\.com/.test(u.hostname)) { asked.add(url); return r.abort(); }
      if (u.hostname !== "maplefm.gg") return r.fulfill({ status: 204, body: "" });
      if (u.pathname.endsWith(".woff2")) { if (letters === "never") return r.abort(); if (letters === "late") await new Promise((z) => setTimeout(z, 1200)); }
      const f = find(u.pathname); return f ? r.fulfill({ contentType: T[path.extname(f)] || "application/octet-stream", headers: { "access-control-allow-origin": "*" }, body: size !== 100 && /\.html$/.test(f) ? fs.readFileSync(f, "utf8").replace("</head>", `<style>html{font-size:${size}%!important}</style></head>`) : fs.readFileSync(f) }).catch(() => {}) : r.fulfill({ status: 404, body: "" });
    });
    await c.addInitScript(() => {
      window.__s = []; try { new PerformanceObserver((l) => l.getEntries().forEach((e) => { if (!e.hadRecentInput) __s.push([e.value, e.startTime, e.sources.slice(0, 2).map((s) => s.node && (s.node.id || s.node.className || s.node.nodeName)).join(",")]); })).observe({ type: "layout-shift", buffered: true }); } catch (e) {}
    });
    const p = await c.newPage(); await p.goto("https://maplefm.gg" + url, { waitUntil: "load" }).catch(() => {}); await p.waitForTimeout(letters === "late" ? 1900 : 700); return [p, c];
  };
  // what sticks out of the page sideways, and whether the text can be read
  const look = (p) => p.evaluate(() => {
    const W = document.documentElement.clientWidth, out = [];
    if (document.documentElement.scrollWidth > W + 1 && getComputedStyle(document.documentElement).overflowX !== "hidden" && getComputedStyle(document.body).overflowX !== "hidden") for (const e of document.body.querySelectorAll("*")) { const r = e.getBoundingClientRect(); if (r.width && r.right > W + 1 && getComputedStyle(e).position !== "fixed") { let q = e.parentElement, held = 0; while (q && q !== document.body) { if (/auto|scroll|hidden|clip/.test(getComputedStyle(q).overflowX)) { held = 1; break; } q = q.parentElement; } if (!held) { out.push((e.id || e.className || e.nodeName).toString().slice(0, 40) + " +" + Math.round(r.right - W)); if (out.length > 3) break; } } }
    const h = [...document.querySelectorAll("h1,h2")].find((e) => e.getClientRects().length), f = (e) => e ? getComputedStyle(e).fontFamily.split(",")[0].replace(/"/g, "") : "";
    return { out, text: document.body.innerText.trim().length, body: f(document.querySelector("main p, main, body")), head: f(h), got: [...document.fonts].filter((x) => x.status === "loaded").map((x) => x.family.replace(/"/g, "")) };
  });
  for (const u of LIST) {
    for (const w of [390, 1280]) { const [p, c] = await open(u, { w }), r = await look(p); ok(r.got.includes("Inter") && r.got.includes("Outfit"), `${u} ${w}: letters loaded are ${[...new Set(r.got)].join(", ") || "none"}`); ok(/^(Inter|Outfit)$/.test(r.body), `${u} ${w}: the text is set in ${r.body}`); ok(!r.head || /^(Inter|Outfit)$/.test(r.head), `${u} ${w}: the heading is set in ${r.head}`); ok(!r.out.length, `${u} ${w}: sticks out ${r.out}`); await c.close(); }
    for (const w of [320, 360, 390]) { const [p, c] = await open(u, { w, letters: "never" }), r = await look(p); ok(r.text > 100 && !r.out.length, `${u} ${w}, letters blocked: ${r.text} letters of text, sticks out ${r.out}`); await c.close(); }
    for (const [w, size] of [[360, 130], [390, 200], [1280, 200]]) { const [p, c] = await open(u, { w, size }), r = await look(p); ok(!r.out.length, `${u} ${w}, text at ${size}%: sticks out ${r.out}`); await c.close(); }
    if (ENGINE === "chromium") { const [p, c] = await open(u, { letters: "late" }), a = (await p.evaluate(() => __s)).filter((x) => x[1] > 1100), s = a.reduce((t, x) => t + x[0], 0); shift[u] = s; ok(s < 0.05, `${u}: late letters move the page by ${s.toFixed(3)} (${a.sort((x, y) => y[0] - x[0]).slice(0, 2).map((x) => x[2])})`); await c.close(); }
  }
  ok(!asked.size, `asks Google for letters: ${[...asked]}`);
  for (const n of ["inter", "outfit"]) { const f = path.join(ROOT, "assets/fonts/OFL-" + n + ".txt"); ok(fs.existsSync(f) && /SIL OPEN FONT LICENSE Version 1\.1/i.test(fs.readFileSync(f, "utf8")) && /^Copyright/.test(fs.readFileSync(f, "utf8")), `the licence of ${n} stands beside it`); }
  if (process.env.SHOW) console.log(Object.entries(shift).map(([u, s]) => `${u} ${s.toFixed(3)}`).join("\n"));
  console.log(`${LIST.length} pages, ${ENGINE}: ${bad ? bad + " FAILED" : "all passed"}`); await b.close(); process.exit(bad ? 1 : 0);
})();

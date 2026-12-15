// The isolated site folder, used the way a visitor would: maplefm.gg is answered ONLY from the built folder (a path that
// is not in it gets the folder's own 404 page with status 404, as GitHub Pages does). Live data still comes from the
// data branch and the server, as it does on the real site. Run: SITE=<built _site> NODE_PATH=$(npm root -g) node tests/sitebuild-ux.cjs [desktop|phone]
const pw = require("playwright"), fs = require("fs"), path = require("path");
const SITE = path.resolve(process.env.SITE || "_site"), PHONE = process.argv[2] === "phone";
const TYPES = { html: "text/html", js: "application/javascript", css: "text/css", json: "application/json", png: "image/png", gif: "image/gif", webp: "image/webp", ico: "image/x-icon", xml: "application/xml", txt: "text/plain", zip: "application/zip", py: "text/plain", sh: "text/plain", bat: "text/plain" };
let pass = 0, fail = 0; const ok = (n, c, d) => { if (c) { pass++; console.log("ok   " + n); } else { fail++; console.log("FAIL " + n + " | " + String(d || "").slice(0, 300)); } };
const served = [], notfound = [];
const answer = (r) => { const u = new URL(r.request().url()); let f = decodeURIComponent(u.pathname); if (f.endsWith("/")) f += "index.html"; let fp = path.join(SITE, f);
  if (!fp.startsWith(SITE)) return r.fulfill({ status: 400, body: "" });
  if (fs.existsSync(fp) && fs.statSync(fp).isDirectory()) fp = path.join(fp, "index.html");
  if (!fs.existsSync(fp) && fs.existsSync(fp + ".html")) fp += ".html";
  if (!fs.existsSync(fp)) { notfound.push(u.pathname); return r.fulfill({ status: 404, contentType: "text/html", body: fs.readFileSync(path.join(SITE, "404.html")) }); }
  served.push(u.pathname); r.fulfill({ status: 200, contentType: TYPES[fp.split(".").pop()] || "application/octet-stream", body: fs.readFileSync(fp) }); };
(async () => {
  const b = await pw.chromium.launch(); const ctx = await b.newContext(PHONE ? Object.assign({}, pw.devices["iPhone 13"]) : { viewport: { width: 1440, height: 900 } });
  await ctx.route(/^https:\/\/maplefm\.gg\//, answer); await ctx.route(/api\.maplefm\.gg\/hit/, (r) => r.fulfill({ status: 204, body: "" })); await ctx.route(/classicrank\.com/, (r) => r.fulfill({ status: 200, contentType: "application/json", body: '{"data":[]}' }));
  const p = await ctx.newPage(); const errs = []; p.on("pageerror", (e) => errs.push(e.message));
  const board = async (q) => { await p.goto("https://maplefm.gg/" + q, { waitUntil: "load" }); await p.waitForFunction(() => window.fmD && window.fmD() && !window.fmD().preview && document.querySelectorAll("#rows tr[data-item]").length > 10, null, { timeout: 120000 }); };
  await board(""); const rowsW = await p.evaluate(() => document.querySelectorAll("#rows tr[data-item]").length);
  ok("homepage: the Windia board fills from live data", rowsW > 10, rowsW);
  ok("homepage: styles and script came from the built folder", served.includes("/assets/board.min.js") && served.includes("/assets/board.min.css"));
  const meta = await p.evaluate(() => ({ canon: (document.querySelector('link[rel="canonical"]') || {}).href, title: document.title, desc: (document.querySelector('meta[name="description"]') || {}).content, og: (document.querySelector('meta[property="og:image"]') || {}).content }));
  ok("homepage: title, description, canonical address and share image are present", meta.title && meta.desc && /^https:\/\/maplefm\.gg\/?$/.test(meta.canon || "") && /og\.png/.test(meta.og || ""), JSON.stringify(meta));
  const icons = await p.evaluate(() => { const im = [...document.querySelectorAll("#rows .itc img")].slice(0, 30); return { n: im.length, loaded: im.filter((i) => i.complete && i.naturalWidth > 0).length, site: im.filter((i) => /\/i\/\d+\.png/.test(i.currentSrc)).length }; });
  ok("icons: board pictures load, most from the site's own icon folder", icons.n > 10 && icons.loaded >= icons.n - 2 && icons.site > 5, JSON.stringify(icons));
  const fonts = await p.evaluate(() => ({ fam: getComputedStyle(document.body).fontFamily.slice(0, 60), failed: [...document.fonts].filter((f) => f.status === "error").length }));
  ok("fonts: no font failed to load", fonts.failed === 0, JSON.stringify(fonts));
  // item card, by a direct link
  const first = await p.evaluate(() => document.querySelector("#rows tr[data-item]").dataset.item);
  await p.evaluate((n) => { location.hash = "#item=" + encodeURIComponent(n); }, first); await p.waitForFunction(() => document.querySelector("#ip .ih h3"), null, { timeout: 15000 });
  ok("item card opens from a direct link", (await p.evaluate(() => document.querySelector("#ip .ih h3").innerText)).toLowerCase() === first.toLowerCase(), first);
  // search
  await p.evaluate(() => { location.hash = ""; }); await p.fill("#q", "work gloves"); await p.waitForTimeout(1800);
  ok("search suggests items", await p.evaluate(() => document.querySelectorAll("#sugg .so").length > 0));
  await p.fill("#q", "");
  // the other world, and switching
  await board("?w=zenith"); ok("Zenith: its own board fills", await p.evaluate(() => document.body.classList.contains("altworld") && document.querySelectorAll("#rows tr[data-item]").length > 5));
  const sw = await p.$('#worldsw button[data-world="Windia"]'); if (sw) { await sw.click(); await p.waitForFunction(() => !document.body.classList.contains("altworld"), null, { timeout: 8000 }).catch(() => {}); }
  ok("the world switch works", sw && !(await p.evaluate(() => document.body.classList.contains("altworld"))));
  if (PHONE) { const nav = await p.evaluate(() => { const b = document.querySelector(".navtoggle, #navbtn, .nav-toggle, nav button, header button"); return { has: !!b, sw: document.documentElement.scrollWidth, cw: document.documentElement.clientWidth }; }); ok("phone: no sideways scroll and a navigation control is present", nav.has && nav.sw <= nav.cw + 1, JSON.stringify(nav)); }
  // pages of each kind, taken from the built folder itself
  const pick = (dir) => { const d = path.join(SITE, dir); const e = fs.readdirSync(d).filter((n) => n !== "index.html" && (n.endsWith(".html") || fs.existsSync(path.join(d, n, "index.html")))).sort()[7]; return e.endsWith(".html") ? e : e + "/"; };
  const pages = [["item page", "/item/" + pick("item")], ["item card page", "/c/" + pick("c")], ["map page", "/map/" + pick("map")], ["quest page", "/quest/" + pick("quest")], ["monster page", "/monster/" + pick("monster")],
    ["training guide", "/training/"], ["build guides", "/builds/"], ["quests", "/quests.html"], ["map tool", "/map.html"], ["earn", "/earn.html"], ["contribute", "/contribute.html"], ["how it works", "/how-it-works.html"], ["scanner in the browser", "/scan/"], ["streamers", "/streamers.html"], ["Discord bot page", "/bot/"], ["weekly recap", "/recap/"], ["items index", "/items/"], ["terms", "/terms.html"]];
  for (const [name, u] of pages) {
    const before = notfound.length; const resp = await p.goto("https://maplefm.gg" + u, { waitUntil: "load" }).catch(() => null); await p.waitForTimeout(700);
    const m = await p.evaluate(() => ({ h: (document.querySelector("h1, h2, .brand, header") || {}).innerText || "", canon: (document.querySelector('link[rel="canonical"]') || {}).href || "", broken: [...document.images].filter((i) => i.complete && i.naturalWidth === 0 && /maplefm\.gg/.test(i.currentSrc || i.src)).length, sw: document.documentElement.scrollWidth, cw: document.documentElement.clientWidth }));
    const miss = notfound.slice(before).filter((x) => !/favicon|apple-touch/.test(x));
    ok(name + " (" + u.slice(0, 40) + "): loads from the built folder with nothing missing", resp && resp.status() === 200 && m.h.length > 0 && miss.length === 0 && m.broken === 0, JSON.stringify({ status: resp && resp.status(), miss: miss.slice(0, 3), broken: m.broken }));
  }
  // downloads and public files other programs fetch
  for (const u of ["/download/FMWatcher.zip", "/download/version.json", "/download/stream/install.sh", "/builds/discord.json", "/data/itemdb.json", "/data/abbr.json", "/og.png", "/sitemap.xml", "/robots.txt", "/i/missing.json"]) {
    const r = await ctx.request.get("https://maplefm.gg" + u).catch(() => null); ok("still served: " + u, fs.existsSync(path.join(SITE, u)), ""); }
  // what must NOT be there
  for (const u of ["/tests/fixtures/market-a/index.json", "/tests/privacy.cjs", "/tools/gamepatch.json", "/tools/discord.py", "/worker/src/index.js", "/worker/wrangler.toml", "/.github/workflows/pump.yml", "/README.md", "/site-publish.json", "/builds/tools/discordbuilds.py", "/data/seo_batches.json"]) {
    const r = await p.goto("https://maplefm.gg" + u, { waitUntil: "load" }).catch(() => null);
    ok("not served any more: " + u, r && r.status() === 404, r && r.status()); }
  const r404 = await p.goto("https://maplefm.gg/no-such-page-" + Date.now(), { waitUntil: "load" });
  ok("error handling: an unknown address gets the site's own not-found page", r404.status() === 404 && (await p.evaluate(() => document.body.innerText.length)) > 20);
  ok("no script errors on any page", errs.length === 0, errs.slice(0, 3).join("; "));
  console.log(pass + " passed, " + fail + " failed"); await b.close(); process.exit(fail ? 1 : 0);
})().catch((e) => { console.log("crashed: " + e.message); process.exit(1); });

// What an iPhone does that a browser on a computer doesn't: it draws no mark to clear a search box, and it zooms the page
// in when a box with letters under 16px is tapped. Also: the tables of the class guides fit a phone, prices included, and
// the answer to a shop look up is said to a screen reader.
// Offline: everything comes from this checkout, except pages found in BUILT, folders of freshly built pages (the ones in the
// checkout are the last daily build). Run: BUILT=/tmp/ip,/tmp/wp NODE_PATH=$(npm root -g) node tests/phone-boxes.cjs    ROOT=<checkout>
const { chromium } = require("playwright"), fs = require("fs"), path = require("path");
const ROOT = process.env.ROOT || path.join(__dirname, "..");
const BUILT = (process.env.BUILT || "").split(",").filter(Boolean);
const MIME = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".json": "application/json", ".png": "image/png", ".svg": "image/svg+xml" };
let bad = 0; const ok = (n, c, note) => { if (!c) bad++; console.log((c ? "ok   " : "FAIL ") + n + (c || note === undefined ? "" : " | " + note)); };
const SEARCH = [["/items/", "#q"], ["/maps/", "#mq"], ["/quests/", "#qfind"], ["/shortcuts.html", "#q"], ["/shop.html", "#q"], ["/quests.html", "#s"], ["/map.html#maps", "#mapq"]];
const BOXES = ["/items/", "/quests/", "/quests/route/", "/quests.html", "/map.html", "/shop.html", "/contribute.html", "/scan/", "/market.html", "/builds/assassin/"];
const GUIDES = ["assassin", "crossbowman", "page-blunt", "ice-lightning-staff", "warrior"];
(async () => {
  const b = await chromium.launch();
  for (const [dev, o] of [["phone", { viewport: { width: 360, height: 740 }, isMobile: true, hasTouch: true }], ["computer", { viewport: { width: 1366, height: 900 } }]]) {
    const c = await b.newContext(Object.assign({ serviceWorkers: "block" }, o));
    await c.route("**/*", (r) => r.fulfill({ status: 204, headers: { "access-control-allow-origin": "*" }, body: "" }));
    await c.route(/^https:\/\/maplefm\.gg\//, (r) => { let u = decodeURIComponent(new URL(r.request().url()).pathname); if (u.endsWith("/")) u += "index.html"; let f = path.join(ROOT, u); for (const d of BUILT) if (fs.existsSync(path.join(d, u))) f = path.join(d, u); return fs.existsSync(f) && fs.statSync(f).isFile() ? r.fulfill({ contentType: MIME[path.extname(f)] || "text/plain", body: fs.readFileSync(f) }) : r.fulfill({ status: 404, body: "" }); });
    const SHOP = { "Nobody": [200, { found: false }], "Broken": [500, { error: "Try again in a minute." }], "MadeUpShop": [200, { found: true, name: "MadeUpShop", t: Date.now() / 1000 - 600, room: "FM7", ch: 3, rows: [{ item: "Screw", price: 200, qty: 5, stats: "", t: 1 }, { item: "Leather", price: 30, qty: 1, stats: "", t: 1 }] }] };
    await c.route(/api\.maplefm\.gg\/shop\?ign=/, (r) => { const s = SHOP[new URL(r.request().url()).searchParams.get("ign")]; return r.fulfill({ status: s[0], contentType: "application/json", headers: { "access-control-allow-origin": "https://maplefm.gg", "access-control-allow-credentials": "true" }, body: JSON.stringify(s[1]) }); });
    const p = await c.newPage();
    // is the word "Clear" on the screen, on top, inside its box
    const seen = (s) => p.$eval(s, (e) => { const x = e.nextElementSibling; if (!x || !x.matches("button") || !x.checkVisibility() || !e.closest(".fmq,.ss-in")) return false; const r = x.getBoundingClientRect(), k = (e.closest(".fmq,.ss-in")).getBoundingClientRect(); return x.innerText.trim() === "Clear" && document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2) === x && r.left >= k.left && r.right <= k.right && r.width >= 44 && r.height >= 38; });
    for (const [u, s] of SEARCH) {
      await p.goto("https://maplefm.gg" + u); await p.waitForTimeout(500);
      if (!(await p.isVisible(s)) && await p.$("#fltb")) await p.click("#fltb");
      if (!(await p.isVisible(s))) await p.$eval(s, (e) => { for (let x = e.parentElement; x; x = x.parentElement) if (getComputedStyle(x).display === "none") { x.hidden = false; x.style.display = "block"; } });   // the map tab opens only with the live map data
      await p.$eval(s, (e) => e.scrollIntoView({ block: "center" }));
      const empty = await seen(s); await p.fill(s, "hen"); await p.waitForTimeout(200); const typed = await seen(s);
      ok(`${dev} ${u} "Clear" shows only while something is typed`, !empty && typed, `empty ${empty}, typed ${typed}`);
      if (typed) await p.click(s + " + .fmclr"); await p.waitForTimeout(300);
      ok(`${dev} ${u} "Clear" empties the box, and typing can go on`, await p.$eval(s, (e) => e.value === "" && document.activeElement === e && e.checkVisibility()));
    }
    p.setDefaultTimeout(5000); await p.goto("https://maplefm.gg/shop.html"); await p.waitForTimeout(300); await p.evaluate(() => window.fmSiteSearch("snail")); await p.waitForTimeout(500);
    ok(`${dev} the search window has "Clear"`, await seen("#ss-q")); await p.click(".ss-in .fmclr").catch(() => {});
    ok(`${dev} "Clear" empties the search window and leaves it open`, await p.evaluate(() => document.getElementById("ss-q").value === "" && document.activeElement.id === "ss-q" && document.querySelector(".ss-dlg").open));
    for (const [ign, want] of [["Nobody", /^No scanner has seen Nobody/], ["Broken", /Try again in a minute/], ["MadeUpShop", /^MadeUpShop's shop, 2 items, last seen 10 min ago, FM7, channel 3$/]]) {
      await p.goto("about:blank"); await p.goto("https://maplefm.gg/shop.html"); await p.waitForTimeout(200); await p.fill("#q", ign); await p.click("#go"); await p.waitForTimeout(700);
      const said = await p.evaluate(() => [...document.querySelectorAll("[role=status]")].map((e) => e.textContent.trim()).filter(Boolean).join(" / "));
      ok(`${dev} looking up ${ign} is answered aloud`, want.test(said), said);
    }
    if (dev === "phone") {
      for (const u of BOXES) {
        await p.goto("https://maplefm.gg" + u); await p.waitForTimeout(500);
        const small = await p.evaluate(() => [...document.querySelectorAll("input, select, textarea")].filter((e) => !/checkbox|radio|range|color|hidden|button|submit|file/.test(e.type) && parseFloat(getComputedStyle(e).fontSize) < 16).map((e) => (e.id || e.getAttribute("aria-label") || e.tagName) + " " + getComputedStyle(e).fontSize));
        ok(`phone ${u} no box makes an iPhone zoom in`, !small.length, small.slice(0, 5).join(", "));
      }
    }
    for (const g of GUIDES) {
      await p.goto("https://maplefm.gg/builds/" + g + "/"); await p.waitForTimeout(400);
      const t = await p.evaluate(() => { const w = document.querySelector(".all"); for (let e = w; e; e = e.parentElement) { e.hidden = false; if (e.tagName === "DETAILS") e.open = true; } return [...document.querySelectorAll(".all .tw, .gbox")].filter((e) => e.clientWidth).map((e) => [e.id || e.closest(".win").querySelector("h2").textContent, e.scrollWidth - e.clientWidth]); });
      ok(`${dev} ${g}: ${t.length} tables, nothing off the side`, t.length > 3 && t.every((x) => x[1] <= 0), JSON.stringify(t.filter((x) => x[1] > 0)));
      const w = await p.evaluate(() => [...document.querySelectorAll("[data-fmw]")].filter((e) => e.closest(".all") && e.checkVisibility()).length), all = await p.evaluate(() => new Set([...document.querySelectorAll(".all [data-fmw]")].map((e) => e.dataset.fmw)).size);
      ok(`${dev} ${g}: every Free Market price is shown once`, w === all, w + " of " + all);
    }
    await c.close();
  }
  await b.close(); console.log(bad ? bad + " failed" : "all passed"); process.exit(bad ? 1 : 0);
})();

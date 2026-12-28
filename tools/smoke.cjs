// The site's smoke test: every hand-built page at phone and desktop width, in a real browser, served from this
// checkout. Fails on a page error, sideways scrolling, a missing menu or a board control that doesn't respond.
//   node tools/smoke.cjs [port]      (serves the repo itself; needs playwright)
const { chromium } = require("playwright");
const http = require("http"), fs = require("fs"), path = require("path");
const ROOT = path.join(__dirname, ".."), PORT = +process.argv[2] || 8899;
const TYPES = { html: "text/html", js: "application/javascript", css: "text/css", json: "application/json", png: "image/png", ico: "image/x-icon", gif: "image/gif", svg: "image/svg+xml", txt: "text/plain", xml: "application/xml", otf: "font/otf" };
const srv = http.createServer((q, r) => {
  let f = decodeURIComponent(q.url.split("?")[0].split("#")[0]); if (f.endsWith("/")) f += "index.html";
  const p = path.join(ROOT, f);
  if (!p.startsWith(ROOT) || !fs.existsSync(p) || !fs.statSync(p).isFile()) { r.writeHead(404); return r.end("nf"); }
  r.writeHead(200, { "Content-Type": TYPES[p.split(".").pop()] || "application/octet-stream" }); fs.createReadStream(p).pipe(r);
});
const PAGES = [["/", ".sitenav:visible, .nb:visible"], ["/market.html", ".ctl"], ["/shop.html", "#q"], ["/map.html", ".sitenav"], ["/quests.html", ".sitenav"], ["/contribute.html", ".sitenav"],
  ["/report.html", ".sitenav"], ["/streamers.html", ".sitenav"], ["/how-it-works.html", ".sitenav"], ["/shortcuts.html", ".sitenav"], ["/terms.html", ".sitenav"], ["/bot/", ".sitenav"], ["/items/", ".sitenav"], ["/item/work-gloves/", ".backchip, .crumbs"], ["/map/sleepywood/", ".backchip"], ["/training/", ".sitenav"], ["/quests/", ".sitenav"], ["/training/level-30-40/", ".backchip"], ["/quest/pios-collecting-recycled-goods/", ".backchip"], ["/guides/", ".backchip, .crumbs"], ["/guides/make-mesos/", ".backchip, .crumbs"], ["/items/class/thief/", ".backchip, .crumbs"]];
const fails = []; let checks = 0;
const ok = (c, name) => { checks++; if (!c) fails.push(name); };
(async () => {
  await new Promise((r) => srv.listen(PORT, r));
  const b = await chromium.launch();
  // the small phone uses a plain, wider font, the way a phone without our web fonts loaded sees the page
  for (const [w, h, tag] of [[1366, 900, "desktop"], [390, 844, "phone"], [360, 780, "small phone"], [1366, 900, "dark desktop"]]) {
    for (const [pg, must] of PAGES) {
      const ctx = await b.newContext({ viewport: { width: w, height: h }, colorScheme: tag.startsWith("dark") ? "dark" : "light" });
      // the live site's own address answers from this checkout, so absolute links and data paths work
      // answered straight from this checkout: switching an https request to http isn't allowed for every request type
      await ctx.route(/classicrank\.com/, (r) => r.fulfill({ status: 200, contentType: "application/json", body: '{"data":[]}' }));   // automated checks stay off classicrank.com's keyless API (Nov 19 2026)
      await ctx.route("https://maplefm.gg/**", (route) => {
        let f = decodeURIComponent(new URL(route.request().url()).pathname); if (f.endsWith("/")) f += "index.html";
        const p = path.join(ROOT, f);
        if (!p.startsWith(ROOT) || !fs.existsSync(p) || !fs.statSync(p).isFile()) return route.fulfill({ status: 404, body: "nf" });
        return route.fulfill({ status: 200, contentType: TYPES[p.split(".").pop()] || "application/octet-stream", body: fs.readFileSync(p) });
      });
      await ctx.route(/fonts\.(googleapis|gstatic)\.com|googletagmanager|google-analytics/, (r) => r.abort());
      if (tag === "small phone") await ctx.addInitScript(() => document.addEventListener("DOMContentLoaded", () => { const st = document.createElement("style"); st.textContent = '*{font-family:"DejaVu Sans",Verdana,sans-serif!important}'; document.head.appendChild(st); }));
      // layout jumps: summed the way browsers score them, for the pages most visitors open
      // each jump > 0.02 is kept with when it happened against the first paint, how far the page had loaded and the moved
      // elements (a pseudo-element by its owner), so a jump that shows only on GitHub's machines can be traced from the log
      await ctx.addInitScript(() => { window.__cls = 0; window.__src = []; try { const nm = (n) => !n ? "?" : n.nodeType !== 1 && n.parentNode ? nm(n.parentNode) + n.nodeName : n.nodeName && n.nodeName.startsWith("::") ? (n.parentElement ? nm(n.parentElement) : "") + n.nodeName : n.id ? "#" + n.id : n.className && typeof n.className === "string" && n.className.trim() ? n.nodeName.toLowerCase() + "." + n.className.trim().split(/\s+/)[0] : n.nodeName.toLowerCase(); new PerformanceObserver((l) => l.getEntries().forEach((e) => { if (!e.hadRecentInput) { window.__cls += e.value; if (e.value > 0.02) { const fcp = (performance.getEntriesByName("first-contentful-paint")[0] || {}).startTime, done = performance.getEntriesByType("resource").filter((r) => r.responseEnd <= e.startTime), last = done.sort((a, b) => b.responseEnd - a.responseEnd)[0]; window.__src.push(Math.round(e.startTime) + "ms " + e.value.toFixed(3) + " [first paint " + (fcp == null ? "?" : Math.round(fcp) + "ms") + ", " + document.readyState + ", " + done.length + " files in" + (last ? ", last " + last.name.split("/").pop().split("?")[0] : "") + "] " + (e.sources || []).slice(0, 4).map((x) => nm(x.node) + " " + Math.round(x.previousRect.y) + ">" + Math.round(x.currentRect.y) + (x.previousRect.height !== x.currentRect.height ? " h" + Math.round(x.previousRect.height) + ">" + Math.round(x.currentRect.height) : "")).join(" | ")); } } })).observe({ type: "layout-shift", buffered: true }); } catch (e) {} });
      const p = await ctx.newPage(), errs = [];
      p.on("pageerror", (e) => errs.push(e.message));
      const t0 = Date.now();
      await p.goto("http://localhost:" + PORT + pg, { waitUntil: "domcontentloaded" });
      const found = await p.waitForSelector(must, { timeout: 15000 }).then(() => true, () => false), readyMs = Date.now() - t0;
      ok(readyMs < 6000, `${tag} ${pg}: usable in ${readyMs} ms (limit 6000)`);
      await p.waitForTimeout(pg === "/" ? 5000 : 1500);
      ok(found, `${tag} ${pg}: shows ${must}`);
      if (["/", "/market.html", "/quests.html", "/map.html", "/training/level-30-40/", "/quest/pios-collecting-recycled-goods/", "/item/work-gloves/"].includes(pg) && !tag.startsWith("small")) {
        const cls = await p.evaluate(() => window.__cls || 0);
        ok(cls < 0.15, `${tag} ${pg}: layout jumps ${cls.toFixed(3)} (limit 0.15)` + (cls >= 0.15 ? " " + (await p.evaluate(() => window.__src.join(" ; "))) : ""));
      }
      const wide = await p.evaluate(() => {
        const over = document.documentElement.scrollWidth - window.innerWidth; if (over <= 1) return "";
        const bad = [...document.querySelectorAll("body *")].filter((e) => { const r = e.getBoundingClientRect(); if (!r.width || r.right <= window.innerWidth + 1 || getComputedStyle(e).position === "fixed") return false;
          // clipped inside a scroller or a box that hides its overflow: that doesn't widen the page
          for (let a = e.parentElement; a && a !== document.body; a = a.parentElement) { const o = getComputedStyle(a).overflowX; if (o !== "visible") return false; }
          return true; })
          .filter((e) => !e.closest("[hidden]")).slice(0, 4).map((e) => (e.id ? "#" + e.id : e.tagName.toLowerCase() + "." + String(e.className).split(" ")[0]) + "→" + Math.round(e.getBoundingClientRect().right));
        return over + "px wider: " + bad.join(" ");
      });
      ok(!wide, `${tag} ${pg}: no sideways scroll ${wide}`);
      // eight places in the top row; the pages the price job builds keep the five of their last build until they are built again
      ok(await p.evaluate(() => document.querySelectorAll(".sitenav .sn-links a").length === (document.querySelector(".sitenav.sn-nb") ? 8 : 5)), `${tag} ${pg}: site menu`);
      // on a phone the new menu is the bar along the bottom: its five places are on the screen, with their names
      ok(await p.evaluate(() => { if (!document.querySelector(".sitenav.sn-nb") || innerWidth >= 1000) return true; const a = [...document.querySelectorAll(".nb a, .nb button")]; return a.length === 5 && a.every((e) => { const r = e.getBoundingClientRect(); return e.innerText.trim() && r.width > 40 && r.left >= -1 && r.right <= innerWidth + 1 && r.bottom <= innerHeight + 1; }); }), `${tag} ${pg}: the bar along the bottom`);
      // all the places fit on screen, nothing hidden off the side
      ok(await p.evaluate(() => [...document.querySelectorAll(".sitenav .sn-links a")].every((a) => { const r = a.getBoundingClientRect(); return r.left >= -1 && r.right <= innerWidth + 1; })), `${tag} ${pg}: whole menu visible`);
      ok(await p.evaluate(() => !!document.querySelector(".clubfoot .sf-cols a[href='/market.html']")), `${tag} ${pg}: site footer`);
      // the menu's text stays readable on its own background (dark pages, light pages)
      const contrast = await p.evaluate(() => {
        const rgb = (c) => (c.match(/[\d.]+/g) || []).map(Number);
        const lum = (c) => { const [r, g, b] = rgb(c).slice(0, 3).map((v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); }); return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
        const bgOf = (e) => { for (let a = e; a; a = a.parentElement) { const c = getComputedStyle(a).backgroundColor; const v = rgb(c); if (v.length && (v.length < 4 || v[3] > 0.5)) return c; } return "rgb(255,255,255)"; };
        const out = [];
        document.querySelectorAll(".sitenav .sn-brand, .sitenav .sn-links a:not([aria-current]), .crumbs a, .backchip").forEach((e) => {
          const a = lum(getComputedStyle(e).color), b = lum(bgOf(e)), r = (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
          if (r < 3) out.push((e.className || e.textContent.trim()).slice(0, 20) + " " + r.toFixed(1));
        });
        return out.slice(0, 3).join(", ");
      });
      ok(!contrast, `${tag} ${pg}: menu text readable ${contrast}`);
      ok(await p.evaluate(() => document.querySelectorAll(".clubfoot").length === 1 && !document.querySelector("footer.sitefoot")), `${tag} ${pg}: one footer`);
      if (pg !== "/") {
        ok(await p.evaluate(() => !!document.querySelector(".sitenav .sn-search input")), `${tag} ${pg}: price search in the menu`);
        // the menu stays reachable: still there after scrolling down and back up a little
        await p.evaluate(() => window.scrollTo(0, document.body.scrollHeight / 2)); await p.waitForTimeout(1200);
        await p.mouse.move(w / 2, h / 2); await p.mouse.wheel(0, -300); await p.waitForTimeout(900);
        const menuAt = () => p.evaluate(() => { const n = document.querySelector(".sitenav"), r = n.getBoundingClientRect(), c = getComputedStyle(n); return r.top >= -5 && r.top < 80 && r.bottom > 30 ? "" : [Math.round(r.top), Math.round(r.bottom), Math.round(scrollY), n.className, c.position, "top " + c.top, "box " + Math.round(n.parentElement.getBoundingClientRect().height)].join(" "); });
        let back = await menuAt();
        // it failed three times on GitHub's machines (Dec 26 and 27 2026): the pointer rested on an item, and its popup opened without a click and held the page still (assets/quickcard.js)
        if (back) { await p.waitForTimeout(2000); back += " | 2 s later: " + ((await menuAt()) || "back"); await p.mouse.wheel(0, -40); await p.waitForTimeout(900); back += " | after one more scroll: " + ((await menuAt()) || "back"); }
        ok(!back, `${tag} ${pg}: menu comes back on scroll up ${back}`);
        await p.evaluate(() => window.scrollTo(0, 0));
      }
      if (pg === "/") {
        // the picked category's count badge is readable
        const chipC = await p.evaluate(() => {
          const e = document.querySelector('.cchip[aria-pressed="true"] em'); if (!e) return "";
          const rgb = (c) => (c.match(/[\d.]+/g) || []).map(Number);
          const lum = (c) => { const [r, g, b] = rgb(c).slice(0, 3).map((v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); }); return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
          const a = lum(getComputedStyle(e).color), b = lum(getComputedStyle(e).backgroundColor), r = (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
          return r < 3 ? r.toFixed(1) : "";
        });
        ok(!chipC, `${tag} picked category count readable ${chipC}`);
        for (const t of ["tab-sell", "tab-pos", "tab-deals", "tab-prices"]) {
          await p.evaluate((id) => document.getElementById(id).click(), t); await p.waitForTimeout(300);
          ok(await p.evaluate((id) => document.getElementById(id).getAttribute("aria-selected") === "true" || document.getElementById(id).classList.contains("on") || document.getElementById(id).getAttribute("aria-pressed") === "true", t), `${tag} board tab ${t} switches`);
        }
        for (const [btn, dlg] of [["m-about", "help"], ["m-sources", "sources"]] ) {
          await p.evaluate((x) => { document.getElementById("menubtn").click(); document.getElementById(x).click(); }, btn); await p.waitForTimeout(400);
          ok(await p.evaluate((d) => !!document.getElementById(d).open, dlg), `${tag} menu opens ${dlg}`);
          await p.evaluate((d) => document.getElementById(d).close && document.getElementById(d).close(), dlg);
        }
        // anything open on top must really be on top: sample points across the menu and make sure nothing sticky covers it,
        // at the top of the page and scrolled down
        for (const y of [0, 600]) {
          await p.evaluate((y) => window.scrollTo(0, y), y); await p.waitForTimeout(200);
          await p.evaluate(() => { const m = document.getElementById("menu"); if (m.hidden) document.getElementById("menubtn").click(); }); await p.waitForTimeout(300);
          const cover = await p.evaluate(() => {
            const m = document.getElementById("menu"), r = m.getBoundingClientRect(), bad = [];
            for (let i = 1; i < 10; i++) for (let j = 1; j < 4; j++) {
              const x = r.left + (r.width * j) / 4, yy = r.top + (r.height * i) / 10;
              if (yy < 0 || yy > innerHeight || x < 0 || x > innerWidth) continue;
              const e = document.elementFromPoint(x, yy);
              if (e && !m.contains(e)) bad.push((e.id || e.className || e.tagName) + "");
            }
            return [...new Set(bad)].slice(0, 3);
          });
          ok(!cover.length, `${tag} menu not covered (scroll ${y}) ${cover.join(",")}`);
          await p.evaluate(() => { const m = document.getElementById("menu"); if (!m.hidden) document.getElementById("menubtn").click(); });
        }
        await p.evaluate(() => window.scrollTo(0, 0));
        await p.waitForFunction(() => window.fmQA && window.fmQA.items().length > 100, null, { timeout: 30000 }).catch(() => {});
        await p.evaluate(() => window.fmQA.pick("Work Gloves")); await p.waitForTimeout(1500);
        ok(await p.evaluate(() => !!document.querySelector("#side") && document.querySelector("#side").textContent.indexOf("Work Gloves") >= 0), `${tag} search opens an item card`);
        // stats an item can't have never count as its roll
        const sf = await p.evaluate(() => [JSON.stringify(window.fmQA.statsFix("Emerald Earrings", { ATT: 50, ATT_b: 47, SLOTS: 5 })),
          JSON.stringify(window.fmQA.statsFix("Work Gloves", { ATT: 5, WDEF: 6, SLOTS: 2 })), JSON.stringify(window.fmQA.statsFix("Korean Fan", { ATT: 58, ATT_b: 55, LUK: 70, SLOTS: 7 }))]);
        ok(sf[0] === "null" && sf[1] === '{"ATT":5,"WDEF":6,"SLOTS":2}' && sf[2] === '{"ATT":58,"ATT_b":55,"SLOTS":7}', `${tag} impossible stats are thrown out, real ones kept ${sf.join(" ")}`);
        // searching from another tab lands back on the board
        await p.evaluate(() => document.getElementById("tab-pos").click()); await p.waitForTimeout(300);
        await p.fill("#q", "pan lid"); await p.waitForTimeout(500); await p.keyboard.press("Enter"); await p.waitForTimeout(900);
        ok(await p.evaluate(() => document.getElementById("tab-prices").getAttribute("aria-selected") === "true"), `${tag} search from My positions switches to the board`);
      }
      if (pg === "/market.html") {
        // Dec 1 2026: the menu's one box searches items, quests, maps and monsters; Enter opens the first result's page
        await p.locator(":is(.sitenav, .hd-2) .sn-search input:visible").first().fill("work gloves"); await p.waitForTimeout(1500);
        const ssOpen = await p.evaluate(() => { const d = document.querySelector("dialog.ss-dlg"); return !!(d && d.open) && (document.getElementById("ss-q") || {}).value === "work gloves"; });
        ok(ssOpen, `${tag} menu search opens the search with the text`);
        await p.keyboard.press("Enter"); await p.waitForURL(/\/item\/work-gloves\//, { timeout: 20000 }).catch(() => {});
        ok(await p.evaluate(() => /^\/item\/work-gloves\/$/.test(location.pathname)), `${tag} menu search opens the item's page`);
        // "See X on the price board" from a listing opens that item's card
        await p.goto("http://localhost:" + PORT + "/#item=" + encodeURIComponent("Pan Lid"), { waitUntil: "domcontentloaded" });
        await p.waitForFunction(() => document.querySelector("#ip") && /Pan Lid/.test(document.querySelector("#ip").textContent), null, { timeout: 30000 }).catch(() => {});
        ok(await p.evaluate(() => !!document.querySelector("#side") && /Pan Lid/.test(document.querySelector("#side").textContent)), `${tag} a #item= link opens the item card`);
      }
      ok(!errs.length, `${tag} ${pg}: no page errors ${errs.slice(0, 2).join(" | ")}`);
      await ctx.close();
    }
  }
  await b.close(); srv.close();
  console.log(`smoke: ${checks - fails.length}/${checks} passed`); fails.forEach((f) => console.log("FAIL", f));
  process.exit(fails.length ? 1 : 0);
})();

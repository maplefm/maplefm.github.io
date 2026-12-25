// Back, shared links and the fixed top bar keep the visitor's place (Dec 22 2026). Offline on the recorded pack market-a, this checkout served as https://maplefm.gg.
//   Choosing a second map added no step to the browser's history, so Back left the maps page.
//   Directions and the three parts of the page added no step either, so Back from them left the page too.
//   The map saved with "I'm here" was forgotten on the next visit: the note about an unsaved build used the same name.
//   A shared route (/map.html#route=A|B) opened at the empty form, above its directions.
//   A link to one quest (/quests.html#q-1003) put the quest under the fixed top bar.
//   Back from a link on a training guide put a computer reader up to ~560 px from where they were: the phone tab
//          bar (hidden on computers) was added while the browser was putting them back.
//   "Full page" in a Zenith item window opened the item's page in Windia.
// Run: FIXTURE=market-a NODE_PATH=$(npm root -g) node tests/nav-place.cjs /tmp/world.json   (exit 1 on any failure)
// world.json from the live branch (the Smoke job downloads it first): the maps page needs it and the pack does not hold it.
const path = require("path"); process.env.FIXTURE = process.env.FIXTURE || "market-a";
const S = require(path.join(__dirname, "qa", "site.cjs"));
const log = []; const ok = (n, c, x) => log.push((c ? "ok   " : "FAIL ") + n + (c ? "" : " | " + String(x).slice(0, 300)));
const fs = require("fs"), WJ = process.argv[2] || process.env.WORLD_JSON || "";
const world = async (c) => { if (WJ && fs.existsSync(WJ)) await c.route(/raw\.githubusercontent\.com\/maplefm\/maplefm\.github\.io\/live\/data\/world\.json/, (r) => r.fulfill({ status: 200, contentType: "application/json", body: fs.readFileSync(WJ) })); };
const bar = (p) => p.evaluate(() => { const b = document.querySelector(".sitenav.sn-pin"); return b ? Math.round(b.getBoundingClientRect().bottom) : 0; });
(async () => {
  const { browser, context } = await S.start();
  try {
    ok("the maps page's world.json is given (or the map checks prove nothing)", WJ && fs.existsSync(WJ), WJ || "none");
    for (const view of ["desktop", "phone"]) {
      // a link to one quest
      {
        const c = await context(view), p = await c.newPage(); const errs = []; p.on("pageerror", (e) => errs.push(e.message));
        await p.goto("https://maplefm.gg/quests.html#q-1003", { waitUntil: "domcontentloaded" });
        await p.waitForFunction(() => document.getElementById("q-1003"), null, { timeout: 30000 }).catch(() => {});
        await p.waitForTimeout(1500);
        const top = await p.evaluate(() => { const q = document.getElementById("q-1003"); return q ? Math.round(q.getBoundingClientRect().top) : null; }), b = await bar(p);
        ok("a link to one quest shows it below the top bar, " + view, top !== null && top >= b && top < 400, JSON.stringify({ top, bar: b }));
        ok("no page errors, " + view, !errs.length, errs.join(" | "));
        await c.close();
      }
      // map, then another map, then Back
      {
        const c = await context(view); await world(c); const p = await c.newPage(); const errs = []; p.on("pageerror", (e) => errs.push(e.message));
        await p.goto("https://maplefm.gg/map.html#map=Henesys", { waitUntil: "domcontentloaded" });
        await p.waitForFunction(() => { const h = document.querySelector("#mapview h2"); return h && h.textContent === "Henesys"; }, null, { timeout: 30000 }).catch(() => {});
        const to = await p.evaluate(() => { const a = [...document.querySelectorAll("#mapview li a[href^='#map=']")][0]; if (!a) return null; const n = a.textContent; a.click(); return n; });
        await p.waitForFunction((n) => { const h = document.querySelector("#mapview h2"); return h && h.textContent === n; }, to, { timeout: 8000 }).catch(() => {});
        const second = await p.evaluate(() => [decodeURIComponent(location.hash), (document.querySelector("#mapview h2") || {}).textContent]);
        ok("a portal in the list opens the next map, " + view, to && second[1] === to && second[0] === "#map=" + to, JSON.stringify({ to, second }));
        await p.goBack({ waitUntil: "commit" }).catch(() => {}); await p.waitForTimeout(800);
        const back = await p.evaluate(() => ({ url: location.pathname + decodeURIComponent(location.hash), h2: (document.querySelector("#mapview h2") || {}).textContent, maps: !!document.getElementById("v-maps") && !document.getElementById("v-maps").hidden })).catch((e) => ({ error: e.message }));
        ok("Back returns to the first map on the maps page, " + view, back.url === "/map.html#map=Henesys" && back.h2 === "Henesys" && back.maps, JSON.stringify(back));
        await p.goForward({ waitUntil: "commit" }).catch(() => {}); await p.waitForTimeout(800);
        const fwd = await p.evaluate(() => (document.querySelector("#mapview h2") || {}).textContent).catch((e) => "error: " + e.message);
        ok("Forward goes to the second map again, " + view, fwd === to, fwd);
        ok("no page errors, " + view, !errs.length, errs.join(" | "));
        await c.close();
      }
      // from a place in the training list to Directions, on to a map, and Back twice: the same list at the same place
      {
        const c = await context(view); await world(c); const p = await c.newPage(); const errs = []; p.on("pageerror", (e) => errs.push(e.message));
        for (const from of ["", "Henesys"]) {
          await p.goto("https://maplefm.gg/how-it-works.html", { waitUntil: "domcontentloaded" }); await p.evaluate((f) => { try { localStorage.setItem("fm-map-me", JSON.stringify({ lv: 25, cls: "Thief" })); f ? localStorage.setItem("fm-map-from", f) : localStorage.removeItem("fm-map-from"); } catch (e) {} }, from);
          await p.goto("https://maplefm.gg/map.html", { waitUntil: "domcontentloaded" });
          const find = () => [...document.querySelectorAll("#v-train button")].filter((b) => b.offsetWidth && /^(Directions|Route here)/.test(b.textContent.trim()));
          await p.waitForFunction(() => [...document.querySelectorAll("#v-train button")].some((b) => b.offsetWidth && /^(Directions|Route here)/.test(b.textContent.trim())), null, { timeout: 30000 }).catch(() => {});
          await p.waitForTimeout(600);
          const y0 = await p.evaluate((f) => { const l = eval("(" + f + ")")(), b = l[Math.min(l.length - 1, 4)]; if (!b) return -1; b.scrollIntoView({ block: "center" }); const y = Math.round(scrollY); b.click(); return y; }, String(find));
          await p.waitForTimeout(700);
          const r = await p.evaluate(() => ({ h: decodeURIComponent(location.hash), route: !document.getElementById("v-route").hidden, to: document.getElementById("to").value }));
          const say = (from ? "starting map known" : "starting map not known") + ", " + view;
          ok("Directions opens the route part and names the map, " + say, y0 >= 0 && r.route && r.to && (from ? r.h === "#route=" + from + "|" + r.to : r.h === "#route"), JSON.stringify([y0, r]));
          await p.evaluate(() => document.querySelector(".tabs button[data-t='maps']").click()); await p.waitForTimeout(300);
          await p.goBack({ waitUntil: "commit" }).catch(() => {}); await p.waitForTimeout(600);
          const b1 = await p.evaluate(() => ({ p: location.pathname, route: !(document.getElementById("v-route") || { hidden: true }).hidden, to: (document.getElementById("to") || {}).value }));
          ok("Back from the maps part returns to the directions, " + say, b1.p === "/map.html" && b1.route && b1.to === r.to, JSON.stringify(b1));
          await p.goBack({ waitUntil: "commit" }).catch(() => {}); await p.waitForTimeout(900);
          const b2 = await p.evaluate(() => ({ p: location.pathname, train: !(document.getElementById("v-train") || { hidden: true }).hidden, y: Math.round(scrollY) }));
          ok("Back from Directions returns to the same place in the list, " + say, b2.p === "/map.html" && b2.train && Math.abs(b2.y - y0) <= 40, JSON.stringify([y0, b2]));
          await p.goBack({ waitUntil: "commit" }).catch(() => {}); await p.waitForTimeout(600);
          ok("One more Back leaves the maps page: no step too many, " + say, /how-it-works/.test(p.url()), p.url());
        }
        ok("no page errors on the way, " + view, !errs.length, errs.join(" | "));
        await c.close();
      }
      // a shared route opens at its directions
      {
        const c = await context(view); await world(c); const p = await c.newPage(); const errs = []; p.on("pageerror", (e) => errs.push(e.message));
        await p.goto("https://maplefm.gg/map.html#route=Henesys|Ellinia", { waitUntil: "domcontentloaded" });
        await p.waitForFunction(() => { const r = document.getElementById("routes"); return r && r.children.length > 0; }, null, { timeout: 30000 }).catch(() => {});
        await p.waitForTimeout(1200);
        const r = await p.evaluate(() => { const e = document.getElementById("routes"); const q = e.getBoundingClientRect(); return { top: Math.round(q.top), h: Math.round(q.height), vh: innerHeight, n: e.children.length }; }), b = await bar(p);
        ok("the route's directions are drawn (or this proves nothing), " + view, r.n > 0 && r.h > 50, JSON.stringify(r));
        ok("a shared route opens at its directions, below the top bar, " + view, r.top >= b - 1 && r.top < r.vh * 0.35, JSON.stringify(Object.assign({ bar: b }, r)));
        ok("no page errors, " + view, !errs.length, errs.join(" | "));
        await c.close();
      }
    }
    // Back from a link on a training guide returns the reader to where they were (a computer), and phones still get tabs
    for (const pg of ["/training/level-21-30/", "/training/bowman/"]) {
      const c = await context("desktop"), p = await c.newPage(); const errs = []; p.on("pageerror", (e) => errs.push(e.message));
      await p.goto("https://maplefm.gg" + pg, { waitUntil: "load" }); await p.waitForTimeout(800);
      await p.evaluate(() => window.scrollTo(0, 1281)); await p.waitForTimeout(400);
      const y0 = await p.evaluate(() => Math.round(scrollY));
      const l = await p.evaluate(() => { const a = [...document.querySelectorAll("main a[href^='/']")].find((a) => { const r = a.getBoundingClientRect(); return r.top > 80 && r.bottom < innerHeight - 20 && r.width > 0; }); if (!a) return null; const r = a.getBoundingClientRect(); return { h: a.getAttribute("href"), x: r.left + 4, y: r.top + r.height / 2 }; });
      if (l) { await p.mouse.click(l.x, l.y); await p.waitForURL((u) => !u.pathname.endsWith(pg) || u.hash, { timeout: 15000 }).catch(() => {}); await p.waitForTimeout(800); await p.goBack({ waitUntil: "load" }); await p.waitForTimeout(1000); }
      const y1 = await p.evaluate(() => Math.round(scrollY));
      ok("the guide was scrolled and a link followed (or this proves nothing), " + pg, l && y0 > 1000, JSON.stringify({ y0, l }));
      ok("Back from a link returns to the same place on " + pg, Math.abs(y1 - y0) <= 40, JSON.stringify({ left: y0, back: y1, link: l && l.h }));
      ok("no page errors, " + pg, !errs.length, errs.join(" | "));
      await c.close();
    }
    {
      const c = await context("phone"), p = await c.newPage();
      await p.goto("https://maplefm.gg/training/level-21-30/", { waitUntil: "load" }); await p.waitForTimeout(600);
      const t = await p.evaluate(() => { const b = document.querySelector(".ptabs"); return { tabs: b ? b.querySelectorAll("button").length : 0, shown: b ? getComputedStyle(b).display : "none", hidden: [...document.querySelectorAll(".lay section.blk[data-tab]:not(.head)")].filter((s) => getComputedStyle(s).display === "none").length }; });
      ok("phones still show a guide's parts as tabs, one at a time", t.tabs >= 2 && t.shown !== "none" && t.hidden >= 1, JSON.stringify(t));
      await c.close();
    }
    // the item window's Full page link keeps the window's world
    for (const [w, want] of [["zenith", "/item/work-gloves/?w=zenith"], ["", "/item/work-gloves/"]]) {
      const c = await context("desktop"), p = await c.newPage(); const errs = []; p.on("pageerror", (e) => errs.push(e.message));
      await c.route(/api\.maplefm\.gg\/data\/card/, (r) => r.fulfill({ status: 404, contentType: "application/json", headers: { "access-control-allow-origin": "*" }, body: "{}" }));   // newer than the pack
      await p.goto("https://maplefm.gg/?card=1" + (w ? "&w=" + w : "") + "&page=work-gloves#item=Work%20Gloves", { waitUntil: "domcontentloaded" });
      await p.waitForFunction(() => [...document.querySelectorAll("a.cgo")].some((a) => a.textContent === "Full page"), null, { timeout: 60000 }).catch(() => {});
      const href = await p.evaluate(() => { const a = [...document.querySelectorAll("a.cgo")].find((a) => a.textContent === "Full page"); return a ? a.getAttribute("href") : null; });
      ok("Full page in a " + (w || "Windia") + " item window opens " + want, href === want, href);
      await c.close();
    }
  } finally { await browser.close(); }
  console.log(log.join("\n")); const bad = log.filter((l) => l.startsWith("FAIL")).length;
  console.log(bad ? bad + " FAILED" : "all ok"); process.exit(bad ? 1 : 0);
})().catch((e) => { console.log(log.join("\n")); console.log("CRASH " + (e && e.stack || e)); process.exit(2); });

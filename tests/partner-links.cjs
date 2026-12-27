// The links other sites and apps are told they can rely on (Leafline, Dec 5 2026). The owner promised to say so
// before any of these change, so a change that breaks one fails here first:
//   /?q=<item name>&ref=<tag>              opens that item's card (the game's own names, any case)
//   &a=st:STAT.MIN-  and  st:STAT.MIN-MAX  only copies whose total stat is in range
//   &w=zenith | &w=windia                  that world for this visit; the saved world is left alone
//   &ref=<tag>                             counted as the visit's partner tag, also when a card opens
// Run: NODE_PATH=$(npm root -g) node tests/partner-links.cjs   (exit 1 on any failure)
const pw = require("playwright"), fs = require("fs"), R = require("path").join(__dirname, "..") + "/";
let fails = 0; const ok = (n, c, x) => { console.log((c ? "ok   " : "FAIL ") + n + (c || x === undefined ? "" : " | " + (typeof x === "string" ? x : JSON.stringify(x)))); if (!c) fails++; };
(async () => {
  const b = await pw.chromium.launch();
  const open = async (url, dev) => {
    const ctx = await b.newContext(dev || { viewport: { width: 1440, height: 900 } });
    await ctx.addInitScript(() => Object.defineProperty(navigator, "webdriver", { get: () => false }));   // so the visit counter runs; its posts are caught below
    const hits = [];
    await ctx.route(/api\.maplefm\.gg\/hit/, (r) => { hits.push(r.request().postData() || ""); r.fulfill({ status: 204, body: "" }); });
    await ctx.route(/classicrank\.com/, (r) => r.fulfill({ status: 200, contentType: "application/json", body: '{"data":[]}' }));
    await ctx.route(/^https:\/\/maplefm\.gg\/(\?[^#]*)?$|^https:\/\/maplefm\.gg\/assets\/(board\.min\.js|board\.min\.css|nav\.css|navback\.js|front\.js|front\.css|deals\.js|equip-roll\.js|equip-b1\.js|equip-b1\.css|deals\.css|sitesearch\.js|advsearch\.js|hscroll\.js|kofigoal\.js|hit\.js)/, (r) => { const u = new URL(r.request().url()); const f = u.pathname === "/" ? "index.html" : u.pathname.slice(1); r.fulfill({ status: 200, contentType: f.endsWith(".html") ? "text/html" : f.endsWith(".css") ? "text/css" : "text/javascript", body: fs.readFileSync(R + f) }); });
    const p = await ctx.newPage(); const errs = []; p.on("pageerror", (e) => errs.push(e.message));
    await p.goto(url, { waitUntil: "domcontentloaded" });
    return { ctx, p, hits, errs };
  };
  const card = (p, name) => p.waitForFunction((n) => { const s = document.querySelector("#side"); return decodeURIComponent(location.hash) === "#item=" + n && s && s.textContent.includes(n.replace(/: (Lesser|Intermediate|Greater)$/, "")); }, name, { timeout: 120000 }).then(() => true, () => false);
  const tagged = (hits, tag) => hits.some((h) => { try { const j = JSON.parse(h); return j.p === "/" && j.q === tag; } catch (e) { return false; } });
  const allErrs = [];

  // 1. an item link opens the item's card, and the visit keeps its tag
  for (const [what, q, name, dev] of [["item link", "Work%20Gloves", "Work Gloves"], ["any case", "work%20gloves", "Work Gloves"],
    ["the game's scroll name", "Gloves%20Attack%20Scroll%3A%20Intermediate", "Gloves Attack Scroll: Intermediate"], ["item link on a phone", "Work%20Gloves", "Work Gloves", pw.devices["iPhone 13"]]]) {
    const t = await open("https://maplefm.gg/?q=" + q + "&ref=leafline", dev);
    ok(what + ": opens the item's card", await card(t.p, name), await t.p.evaluate(() => location.href));
    await t.p.waitForTimeout(2500);
    ok(what + ": the visit is counted with its tag", tagged(t.hits, "leafline"), t.hits);
    allErrs.push(...t.errs); await t.ctx.close();
  }
  // 2. stats from the address: a minimum, then a range
  const stats = async (a, lo, hi, what) => {
    const t = await open("https://maplefm.gg/?q=Fairy%20Wand&a=" + a + "&ref=leafline");
    const shown = await t.p.waitForSelector("#sres .ax-sum", { timeout: 120000 }).then(() => true, () => false);
    ok(what + ": the By stats results show", shown);
    await t.p.waitForFunction(() => { const e = document.querySelector("#sres .ax-sum"); return e && !/Loading/.test(e.textContent); }, null, { timeout: 120000 }).catch(() => {});
    await t.p.waitForTimeout(800);
    const v = await t.p.evaluate(() => [...document.querySelectorAll("#sres .ax-st.hit")].map((e) => { const m = /^MATT (\d+)/.exec(e.textContent.trim()); return m ? +m[1] : null; }).filter((x) => x != null));
    const sum = await t.p.evaluate(() => (document.querySelector("#sres .ax-sum") || {}).textContent || "");
    ok(what + ": every copy shown is in range (" + v.length + " copies)", v.every((x) => x >= lo && x <= hi) && (v.length > 0 || /^0 |no cop|none/i.test(sum)), { v: v.slice(0, 20), sum });
    ok(what + ": the visit is counted with its tag", tagged(t.hits, "leafline"), t.hits);
    allErrs.push(...t.errs); await t.ctx.close();
  };
  await stats("st:MATT.80-", 80, 1e9, "minimum stat");
  await stats("st:MATT.80-85", 80, 85, "stat range");
  // 3. the world from the address, for this visit only
  const z = await open("https://maplefm.gg/?q=Work%20Gloves&w=zenith&ref=leafline");
  ok("world link: opens the item's card", await card(z.p, "Work Gloves"));
  const zw = await z.p.evaluate(() => { const b = document.querySelector('[data-world][aria-pressed="true"]'); let s = null; try { s = localStorage.getItem("fm-world"); } catch (e) {} return { shown: b && b.dataset.world, saved: s }; });
  ok("world link: Zenith is shown", zw.shown === "Zenith", zw);
  ok("world link: the saved world is left alone", zw.saved !== "Zenith", zw);
  allErrs.push(...z.errs); await z.ctx.close();
  ok("no script errors", !allErrs.length, allErrs.slice(0, 3));
  await b.close();
  console.log(fails ? "partner links: " + fails + " failed" : "partner links: all passed");
  process.exit(fails ? 1 : 0);
})();

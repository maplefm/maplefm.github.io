// Two small production defects (owner, Dec 22 2026, section 12E). Offline on the recorded pack market-a.
// 1. While an item picture's sources fail, the board showed the browser's broken-picture box for 3-10 s (the retry waits
//    2.5 s). A picture that failed stays invisible until one actually loads.
// 2. The equipment card before B1 (?equip=cur, also B1's fallback) still had roll-grade wording in its hover titles
//    ("average roll, no scrolls used", "before any roll", "priced by roll"). Owner rule Dec 22: no natural roll / scroll
//    breakdown anywhere a visitor sees it.
// Run: FIXTURE=market-a NODE_PATH=$(npm root -g) node tests/icon-hover-words.cjs   (exit 1 on any failure)
const path = require("path"); process.env.FIXTURE = process.env.FIXTURE || "market-a";
const S = require(path.join(__dirname, "qa", "site.cjs"));
const log = []; const ok = (n, c, x) => log.push((c ? "ok   " : "FAIL ") + n + (c ? "" : " | " + String(x).slice(0, 300)));
const OLD = /average roll|before any roll|priced by roll|natural roll|from scrolls|scrolls? passed|\d+\/\d+ used/i;
(async () => {
  const { browser, context } = await S.start();
  for (const view of ["desktop", "phone"]) {
    // 1. every item picture fails to load
    {
      const c = await context(view);
      await c.route(/\.(png|gif|webp|jpe?g)(\?|$)/i, (r) => r.fulfill({ status: 404, contentType: "text/plain", body: "" }));
      const p = await c.newPage(); const errs = []; p.on("pageerror", (e) => errs.push(e.message));
      await p.goto("https://maplefm.gg/", { waitUntil: "domcontentloaded" });
      await p.waitForFunction(() => document.querySelectorAll("#rows tr[data-item] .itc").length > 10, null, { timeout: 60000 }).catch(() => {});
      const seen = [];
      for (let i = 0; i < 8; i++) {   // over about 4 s: before, during and after the 2.5 s retry
        seen.push(await p.evaluate(() => [...document.querySelectorAll(".itc img")].filter((im) => im.isConnected && im.complete && im.getAttribute("src")
          && im.naturalWidth === 0 && getComputedStyle(im).visibility !== "hidden" && im.getClientRects().length).length));
        await p.waitForTimeout(500);
      }
      const n = await p.evaluate(() => document.querySelectorAll("#rows tr[data-item] .itc").length);
      ok(view + ": the board drew rows with picture boxes (or this proves nothing)", n > 10, n);
      ok(view + ": no broken-picture box is ever visible while sources fail", seen.every((x) => x === 0), seen.join(","));
      ok(view + ": no page errors", !errs.length, errs.join(" | "));
      await c.close();
    }
    // 2. the card before B1: every title a visitor can hover or long-press
    for (const item of ["Work Gloves", "Steel Pipe"]) {
      const c = await context(view), p = await c.newPage(); const errs = []; p.on("pageerror", (e) => errs.push(e.message));
      await p.goto("https://maplefm.gg/?equip=cur#item=" + encodeURIComponent(item), { waitUntil: "domcontentloaded" });
      await p.waitForFunction(() => { const D = window.fmD && window.fmD(); return D && !D.preview && document.querySelector("#ip .ih"); }, null, { timeout: 60000 }).catch(() => {});
      await p.waitForTimeout(1500);
      const r = await p.evaluate(() => { const ip = document.getElementById("ip"); const t = ip ? [...ip.querySelectorAll("[title]")].map((e) => e.getAttribute("title")) : [];
        return { n: t.length, base: !!(ip && ip.querySelector(".baseln")), titles: t }; });
      const bad = r.titles.filter((t) => OLD.test(t));
      ok(view + ", " + item + " (?equip=cur): the card has hover titles to check", r.n > 0, r.n);
      ok(view + ", " + item + " (?equip=cur): no roll-grade or scroll-breakdown wording in any title", !bad.length, bad.join(" || "));
      ok(view + ", " + item + ": no page errors", !errs.length, errs.join(" | "));
      await c.close();
    }
  }
  await browser.close();
  console.log(log.join("\n")); const bad = log.filter((l) => l.startsWith("FAIL")).length;
  console.log(bad ? bad + " failed" : "all ok"); process.exit(bad ? 1 : 0);
})().catch((e) => { console.log("FAIL icon-hover-words crashed: " + e.message); process.exit(1); });

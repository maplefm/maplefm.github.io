// Small faults the whole-site audit found in shared pages (Dec 22 2026, master review, audit/FINDINGS/site-audit.csv).
// Offline on the recorded pack market-a, this checkout served as https://maplefm.gg.
//   SA-05  maplefm.gg/earn#crew (the Discord bot's crew link) lost "#crew" on its way to the Earn page.
//   SA-06  "the market" on the scan page's phone card went to /#market, which means nothing.
//   SA-08  Market Close said "No report yet" when its file simply didn't load, and its tabs then threw errors.
//   SA-14  The quest route was wider than a phone: long "Also bring" lines pushed the page sideways.
//   SA-31  An item link cut inside a % code stopped the whole board (an unguarded decodeURIComponent).
//   SA-45  The quest route's share picture named a file that doesn't exist.
// Run: FIXTURE=market-a NODE_PATH=$(npm root -g) node tests/audit-small-fixes.cjs   (exit 1 on any failure)
const fs = require("fs"), path = require("path"); process.env.FIXTURE = process.env.FIXTURE || "market-a";
const S = require(path.join(__dirname, "qa", "site.cjs"));
const ROOT = process.env.SITE_ROOT ? path.resolve(process.env.SITE_ROOT) : path.join(__dirname, "..");
const OVER = process.env.SITE_OVERLAY ? path.resolve(process.env.SITE_OVERLAY) : null;
const read = (f) => fs.readFileSync(OVER && fs.existsSync(path.join(OVER, f)) ? path.join(OVER, f) : path.join(ROOT, f), "utf8");
const log = []; const ok = (n, c, x) => log.push((c ? "ok   " : "FAIL ") + n + (c ? "" : " | " + String(x).slice(0, 300)));
(async () => {
  const { browser, context } = await S.start();
  try {
    // SA-05: the crew link keeps its place; other addresses still land on #earn
    for (const [from, want] of [["/earn#crew", "#crew"], ["/earn.html#crew", "#crew"], ["/earn", "#earn"], ["/earn#anything", "#earn"]]) {
      const c = await context("phone"), p = await c.newPage();
      await p.goto("https://maplefm.gg" + from, { waitUntil: "domcontentloaded" });
      await p.waitForURL(/contribute\.html/, { timeout: 15000 }).catch(() => {});
      const u = new URL(p.url());
      ok("SA-05: " + from + " lands on the Earn page at " + want, u.pathname === "/contribute.html" && u.hash === want, p.url());
      await c.close();
    }
    // SA-06: the scan page's phone card sends "the market" to the Player Market
    {
      const html = read("scan/index.html");
      ok("SA-06: the scan page has no /#market link", !/href="\/#market"/.test(html), "still there");
      const m = /<a[^>]*href="([^"]+)"[^>]*>the market<\/a>/.exec(html);
      ok("SA-06: \"the market\" opens the Player Market", m && m[1] === "/market.html", m && m[1]);
    }
    // SA-08: Market Close when its report can't be reached, and when there really is none
    for (const [name, how, want] of [["can't be reached", "abort", /didn't load/], ["doesn't exist yet (404)", 404, /No report yet/]]) {
      const c = await context("phone");
      await c.route(/\/data\/report\.json/, (r) => how === "abort" ? r.abort() : r.fulfill({ status: 404, contentType: "text/plain", body: "" }));
      const p = await c.newPage(); const errs = []; p.on("pageerror", (e) => errs.push(e.message));
      await p.goto("https://maplefm.gg/report.html", { waitUntil: "domcontentloaded" });
      await p.waitForFunction(() => !/Loading/.test(document.getElementById("sub").textContent), null, { timeout: 15000 }).catch(() => {});
      const r = await p.evaluate(() => ({ sub: document.getElementById("sub").textContent, tabs: document.getElementById("tabs").hidden,
        again: !!document.querySelector("#sub button"), prev: document.getElementById("prev").hidden }));
      ok("SA-08: report " + name + ": says " + want, want.test(r.sub), r.sub);
      ok("SA-08: report " + name + ": the range tabs and day arrows are put away", r.tabs && r.prev, JSON.stringify(r));
      if (how === "abort") ok("SA-08: report can't be reached: a Try again button is offered", r.again, JSON.stringify(r));
      // the tabs were the crash: press every one even though they are put away
      await p.evaluate(() => document.querySelectorAll("#tabs button, #prev, #next").forEach((b) => b.click()));
      await p.waitForTimeout(200);
      ok("SA-08: report " + name + ": no script errors, even when its tabs are pressed", !errs.length, errs.join(" | "));
      await c.close();
    }
    {   // Try again asks again: first the file can't be reached, then it answers (here: none made yet)
      const c = await context("phone"); let fail = true, asked = 0;
      await c.route(/\/data\/report\.json/, (r) => { asked++; return fail ? r.abort() : r.fulfill({ status: 404, contentType: "text/plain", body: "" }); });
      const p = await c.newPage(); const errs = []; p.on("pageerror", (e) => errs.push(e.message));
      await p.goto("https://maplefm.gg/report.html", { waitUntil: "domcontentloaded" });
      await p.waitForSelector("#sub button", { timeout: 15000 }).catch(() => {});
      const before = asked; fail = false; await p.click("#sub button").catch(() => {});
      await p.waitForFunction(() => /No report yet/.test(document.getElementById("sub").textContent), null, { timeout: 15000 }).catch(() => {});
      const r = await p.evaluate(() => document.getElementById("sub").textContent);
      ok("SA-08: Try again asks for the report again and shows the new answer", asked > before && before > 0 && /No report yet/.test(r), JSON.stringify([before, asked, r]));
      ok("SA-08: Try again: no script errors", !errs.length, errs.join(" | "));
      await c.close();
    }
    // SA-14: the quest route fits a phone, at 390 and 320 wide
    for (const view of ["phone", "narrow"]) {
      const c = await context(view), p = await c.newPage();
      await p.goto("https://maplefm.gg/quests/route/", { waitUntil: "domcontentloaded" });
      await p.waitForFunction(() => document.querySelectorAll(".acts .bring").length > 5, null, { timeout: 30000 }).catch(() => {});
      const r = await p.evaluate(() => ({ n: document.querySelectorAll(".acts .bring").length, W: document.documentElement.clientWidth, sw: document.documentElement.scrollWidth }));
      ok("SA-14: quest route drew its \"Also bring\" lines (or this proves nothing), " + view, r.n > 5, JSON.stringify(r));
      ok("SA-14: quest route is no wider than the screen, " + view, r.sw <= r.W, JSON.stringify(r));
      await c.close();
    }
    // SA-31: a damaged item link still opens the board
    for (const view of ["desktop", "phone"]) {
      const c = await context(view), p = await c.newPage(); const errs = []; p.on("pageerror", (e) => errs.push(e.message));
      await p.goto("https://maplefm.gg/#item=%E0%A4%A", { waitUntil: "domcontentloaded" });
      await p.waitForFunction(() => document.querySelectorAll("#rows tr[data-item]").length > 10, null, { timeout: 60000 }).catch(() => {});
      const n = await p.evaluate(() => document.querySelectorAll("#rows tr[data-item]").length);
      ok("SA-31: a link cut inside a % code still draws the board, " + view, n > 10, n);
      ok("SA-31: no \"URI malformed\" error, " + view, !errs.some((e) => /URI/.test(e)), errs.join(" | "));
      await c.close();
    }
    // SA-45: every share picture the quest route names exists in this checkout
    {
      const html = read("quests/route/index.html"), imgs = [...html.matchAll(/<meta[^>]+(?:property|name)="(?:og|twitter):image"[^>]+content="https:\/\/maplefm\.gg\/([^"]+)"/g)].map((m) => m[1]);
      ok("SA-45: the quest route names a share picture", imgs.length > 0, "none");
      for (const f of imgs) ok("SA-45: share picture " + f + " exists", fs.existsSync(path.join(ROOT, f)), f);
    }
  } finally { await browser.close(); }
  console.log(log.join("\n")); const bad = log.filter((l) => l.startsWith("FAIL")).length;
  console.log(bad ? bad + " FAILED" : "all ok"); process.exit(bad ? 1 : 0);
})().catch((e) => { console.log(log.join("\n")); console.log("CRASH " + (e && e.stack || e)); process.exit(2); });

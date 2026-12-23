// Quest page incident (Dec 20 2026): when the live data host (raw.githubusercontent.com) fails, quest pages and the
// quest log fall back to the last good information and say how old it is, instead of calling old prices "today's"
// or showing an empty quest list.
//
// Runs offline in Chromium: maplefm.gg is served from this checkout (quest pages from QUEST_PAGES when given, e.g. the
// fresh build in /tmp/wp), the live data host is played by the test with every failure kind: answers, 503, hangs,
// stale data, a price the live board no longer has. Other hosts are blocked.
//
//   node tests/quest-freshness.cjs                       (needs /tmp/itemguide.json and /tmp/summary-public.json,
//   QUEST_PAGES=/tmp/wp node tests/quest-freshness.cjs    the smoke job's "Page builders" step fetches them)
//   ASSETS=<dir> ...  serve assets/fmprice.js and quests.html from <dir> instead (fault run: the pre-fix files must FAIL)
const fs = require("fs"), path = require("path");
const { chromium } = require("playwright");
const ROOT = path.resolve(__dirname, ".."), QP = process.env.QUEST_PAGES || "", AS = process.env.ASSETS || "";
const GUIDE = JSON.parse(fs.readFileSync(process.env.ITEMGUIDE || "/tmp/itemguide.json", "utf8"));
const SUMMARY = JSON.parse(fs.readFileSync(process.env.SUMMARY || "/tmp/summary-public.json", "utf8"));
let fails = 0;
const ok = (n, c, x) => { console.log((c ? "ok   " : "FAIL ") + n + (c ? "" : " | " + String(x || "").slice(0, 300))); if (!c) fails++; };
const TYPES = { ".html": "text/html", ".js": "application/javascript", ".css": "text/css", ".json": "application/json", ".png": "image/png", ".ico": "image/x-icon", ".svg": "image/svg+xml" };

function file(p) {
  // the site from this checkout; quest pages and the two files under test can come from elsewhere
  if (AS && (p === "/assets/fmprice.js" || p === "/quests.html")) return path.join(AS, path.basename(p));
  if (QP && p.startsWith("/quest/")) return path.join(QP, p, p.endsWith("/") ? "index.html" : "");
  return path.join(ROOT, p, p.endsWith("/") ? "index.html" : "");
}

// live: { summary: "ok" | "503" | "hang" | "stale" | object, guide: "ok" | "503" }
async function open(ctx, url, live) {
  const page = await ctx.newPage(), seen = { guide: 0, summary: 0 };
  await page.route("**/*", async (route) => {
    const u = new URL(route.request().url());
    if (u.hostname === "maplefm.gg") {
      const f = file(u.pathname);
      if (fs.existsSync(f) && fs.statSync(f).isFile()) return route.fulfill({ status: 200, contentType: TYPES[path.extname(f)] || "application/octet-stream", body: fs.readFileSync(f) });
      return route.fulfill({ status: 404, body: "" });
    }
    if (u.hostname === "raw.githubusercontent.com" && /\/(summary-public|prices-windia)\.json$/.test(u.pathname)) {
      seen.summary++;
      const s = live.summary || "ok";
      if (s === "503") return route.fulfill({ status: 503, body: "Service Unavailable" });
      if (s === "hang") return;   // never answers
      const body = typeof s === "object" ? s : Object.assign({}, SUMMARY, { at: s === "stale" ? Date.now() - 864e5 : Date.now() });
      return route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(body) });
    }
    if (u.hostname === "raw.githubusercontent.com" && u.pathname.endsWith("/itemguide.json")) {
      seen.guide++;
      if ((live.guide || "ok") === "503") return route.fulfill({ status: 503, body: "Service Unavailable" });
      return route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(GUIDE) });
    }
    return route.abort();
  });
  await page.goto("https://maplefm.gg" + url, { waitUntil: "load" });
  return { page, seen };
}
const notes = (page) => page.$$eval(".fpnote", (ns) => ns.map((n) => ({ t: n.textContent, old: n.classList.contains("fpold") })));
async function settle(page, ms) { await page.waitForTimeout(ms || 1500); }

(async () => {
  const browser = await chromium.launch();
  const ctx = await browser.newContext();
  const Q = "/quest/special-taste-of-florina-beach-i/";   // Bring list with FM prices
  const R = "/quest/a-fairys-insight/";                    // rewards with prices only (no note in pages built before the fix)

  // 1. live prices load and are fresh: today's, with the time
  let { page } = await open(ctx, Q, { summary: "ok" }); await settle(page);
  let n = await notes(page);
  ok("1. fresh live prices: note says today's with a time", n.length && /today's, as of/.test(n[0].t) && !n[0].old, JSON.stringify(n));
  await page.close();

  // 2. live data host answers 503: built prices stay, labelled with when they're from, not "today's"
  ({ page } = await open(ctx, Q, { summary: "503" })); await settle(page);
  n = await notes(page);
  ok("2. data host 503: note says prices couldn't load and are from the build", n.length && /Couldn't load today's FM prices/.test(n[0].t) && !/today's, as of/.test(n[0].t) && n[0].old, JSON.stringify(n));
  ok("2. data host 503: the built prices are still on the page", (await page.$$eval("[data-fmi] b.mz", (b) => b.length)) > 0);
  if (QP) ok("2. a page built with the fix names the build date", n.length && /from [A-Z][a-z]{2} \d+/.test(n[0].t), JSON.stringify(n));
  await page.close();

  // 3. live data host never answers: after the time limit, the same fallback
  ({ page } = await open(ctx, Q, { summary: "hang" })); await settle(page, 13500);
  n = await notes(page);
  ok("3. data host hangs: fallback note after the time limit", n.length && /Couldn't load today's FM prices/.test(n[0].t) && n[0].old, JSON.stringify(n));
  await page.close();

  // 4. live data loads but is a day old: not called today's
  ({ page } = await open(ctx, Q, { summary: "stale" })); await settle(page);
  n = await notes(page);
  ok("4. day-old live data: note says it may be out of date, not today's", n.length && /may be out of date/.test(n[0].t) && !/today's, as of/.test(n[0].t) && n[0].old, JSON.stringify(n));
  await page.close();

  // 5. a price the live board no longer has: the built price stays, marked as older
  const first = (fs.readFileSync(file(Q), "utf8").match(/data-fmi="([^"]+)"[^>]*>about/) || [])[1];
  const fewer = Object.assign({}, SUMMARY, { at: Date.now(), rows: SUMMARY.rows.filter((r) => r.item !== first.replace(/&#x27;/g, "'").replace(/&amp;/g, "&")) });
  ({ page } = await open(ctx, Q, { summary: fewer })); await settle(page);
  const marked = await page.$$eval("[data-fmi] .fpo", (x) => x.map((e) => e.textContent));
  ok("5. price missing from today's board is marked as older (" + first + ")", marked.length >= 1 && /price from|older price/.test(marked[0]), JSON.stringify(marked));
  await page.close();

  // 6. rewards-only page and a 503: a visible note appears even where the build put none
  ({ page } = await open(ctx, R, { summary: "503" })); await settle(page);
  n = await notes(page);
  ok("6. rewards-only page, data host 503: a visible fallback note", n.length >= 1 && /Couldn't load today's FM prices/.test(n[n.length - 1].t) && (await page.isVisible(".fpnote")), JSON.stringify(n));
  await page.close();

  // 6b. phone: each tab that shows prices carries its own note (Bring and Rewards are separate tabs there)
  const phone = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
  ({ page } = await open(phone, Q, { summary: "503" })); await settle(page);
  const tabs = await page.$$eval("[data-tab]", (ts) => ts.filter((t) => t.querySelector("[data-fmi]")).map((t) => ({ tab: t.dataset.tab, note: !!t.querySelector(".fpnote.fpold") })));
  ok("6b. phone, data host 503: every tab with prices has the dated note", tabs.length >= 2 && tabs.every((t) => t.note), JSON.stringify(tabs));
  await page.close(); await phone.close();

  // 7. quest log: live list loads, a copy is saved in this browser, no warning
  let r = await open(ctx, "/quests.html", { guide: "ok", summary: "ok" }); await settle(r.page, 2500);
  const rows7 = await r.page.$$eval("#qs .q, #qs article, #qs li, #qs .qrow", (x) => x.length).catch(() => 0);
  const saved = await r.page.evaluate(() => !!localStorage.getItem("fm-qguide"));
  ok("7. quest log loads with no warning and saves a copy", !(await r.page.$(".qstale")) && saved && !/Couldn't load/.test(await r.page.textContent("#qs")), "rows " + rows7 + " saved " + saved);
  const text7 = (await r.page.textContent("#qs")).length;
  await r.page.close();

  // 8. quest log: data host 503 (both tries), copy from step 7 in this browser: list shows, with a dated warning
  r = await open(ctx, "/quests.html", { guide: "503", summary: "ok" }); await settle(r.page, 5000);
  const b8 = await r.page.$(".qstale"), t8 = b8 ? await b8.textContent() : "";
  ok("8. quest log, data host 503: shows the saved copy with a dated warning", /copy this browser saved on/.test(t8) && (await r.page.isVisible(".qstale")) && !/Couldn't load the quest list/.test(await r.page.textContent("#qs")) && (await r.page.textContent("#qs")).length > text7 * 0.5, t8 || (await r.page.textContent("#qs")).slice(0, 200));
  ok("8. quest log asked the data host twice before falling back", r.seen.guide >= 2, "asked " + r.seen.guide);
  await r.page.close();

  // 9. quest log: data host 503, nothing saved (first visit): a plain error, not an empty page
  const ctx2 = await browser.newContext();
  r = await open(ctx2, "/quests.html", { guide: "503", summary: "ok" }); await settle(r.page, 5000);
  ok("9. first visit, data host 503: says the list couldn't load", /Couldn't load the quest list/.test(await r.page.textContent("#qs")), (await r.page.textContent("#qs")).slice(0, 200));
  await r.page.close(); await ctx2.close();

  // 10. quest log: prices fail but the list loads: says costs aren't shown
  r = await open(ctx, "/quests.html", { guide: "ok", summary: "503" }); await settle(r.page, 5000);
  const b10 = await r.page.$(".qstale"), t10 = b10 ? await b10.textContent() : "";
  ok("10. quest log, prices 503: warns that costs aren't shown", /FM prices/.test(t10), t10);
  await r.page.close();

  await browser.close();
  console.log(fails ? fails + " FAILED" : "all passed");
  process.exit(fails ? 1 : 0);
})().catch((e) => { console.log("FAIL crashed: " + e.message); process.exit(2); });

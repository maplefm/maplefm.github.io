// Every page that shows a price says which world it is from, and a visitor who picked Zenith gets Zenith's prices or a
// plain "none yet", never Windia's in their place (Dec 22 2026). Quest pages, the Quest Log, the
// training map, the stars page, monster and map pages, quest lists and link previews.
//
// Runs offline in Chromium: the pages are built into /tmp by the smoke job's "Page builders" step. The two worlds get
// made-up prices that can't be mistaken for each other: Windia's all start with 7, Zenith's all start with 3.
//
//   QUEST_PAGES=/tmp/wp ITEM_PAGES=/tmp/ip node tests/world-names-ux.cjs [chromium|webkit|firefox]
//   ROOT=<checkout> ...   test another checkout's quests.html, map.html and assets (the version before this must FAIL)
const fs = require("fs"), path = require("path"), pw = require("playwright");
const ENGINE = process.argv[2] || "chromium", ROOT = process.env.ROOT || path.resolve(__dirname, "..");
const QP = process.env.QUEST_PAGES || "/tmp/wp", IP = process.env.ITEM_PAGES || "/tmp/ip";
const GUIDE = JSON.parse(fs.readFileSync("/tmp/itemguide.json", "utf8")), WORLDJ = fs.readFileSync("/tmp/world.json"), REAL = JSON.parse(fs.readFileSync("/tmp/summary-public.json", "utf8"));
let fails = 0, n = 0;
const ok = (t, c, x) => { n++; console.log((c ? "ok   " : "FAIL ") + t + (c ? "" : " | " + String(x === undefined ? "" : typeof x === "string" ? x : JSON.stringify(x)).slice(0, 300))); if (!c) fails++; };
const TYPES = { ".html": "text/html", ".js": "application/javascript", ".css": "text/css", ".json": "application/json", ".png": "image/png", ".svg": "image/svg+xml" };

// the quest both price views are read from: two or more things to bring, one of them crafted, and an item reward
const Q = GUIDE.quests.find((q) => q.need.length >= 3 && q.need.every((x) => x[1] > 1) && q.need.some((x) => ((GUIDE.items[x[0]] || {}).c || []).length) && (q.get || []).length === 1 && !q.ended && q.lv < 40)
  || GUIDE.quests.find((q) => q.need.length >= 2 && (q.get || []).length);
const slug = (s) => s.toLowerCase().replace(/'/g, "").replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");
const NONE = Q.need[Q.need.length - 1][0];      // the item Zenith has no price for
const W7 = 7, Z3 = 3;                           // each item's price: 7 or 3
const rows = (p, leave) => REAL.rows.filter((r) => r && r.item && r.item !== leave).map((r) => Object.assign({}, r, { typ: p, lo: p, hi: p }));
const FILES = { "summary-public.json": { at: Date.now(), world: "Windia", rows: rows(W7) }, "summary-zenith-public.json": { at: Date.now(), world: "Zenith", rows: rows(Z3, NONE) } };

function file(p) {
  if (p.endsWith("/")) p += "index.html";
  for (const d of p.startsWith("/quest/") || p.startsWith("/monster/") || p.startsWith("/map/") || p.startsWith("/quests/") ? [QP, ROOT] : [ROOT]) { const f = path.join(d, p); if (fs.existsSync(f) && fs.statSync(f).isFile()) return f; }
  return "";
}
let browser;
async function open(url, o) {
  const ctx = await browser.newContext(Object.assign({ viewport: { width: 390, height: 844 } }, ENGINE === "firefox" ? {} : { isMobile: true, hasTouch: true })), asked = [], errs = [];
  if (o.pick) await ctx.addInitScript((w) => { try { if (!localStorage.getItem("fm-world")) localStorage.setItem("fm-world", w); } catch (e) {} }, o.pick);
  await ctx.addInitScript(() => { try { localStorage.setItem("fm-play", JSON.stringify({ lv: 32, fam: 4 })); } catch (e) {} });
  await ctx.route("**/*", async (r) => {
    if (o.late && /\/assets\/fmprice\.js/.test(r.request().url())) { if (o.late < 0) return r.abort(); await new Promise((y) => setTimeout(y, o.late)); }
    const u = new URL(r.request().url()), cors = { "access-control-allow-origin": "*" }, base = path.basename(u.pathname);
    if (u.hostname === "maplefm.gg") { const f = file(u.pathname); return f ? r.fulfill({ status: 200, contentType: TYPES[path.extname(f)] || "application/octet-stream", body: fs.readFileSync(f) }) : r.fulfill({ status: 404, body: "" }); }
    if (/\/live\/data\//.test(u.pathname)) {
      if (/^(summary|prices)-/.test(base)) {
        asked.push(base);
        // once the pages read the small price files (prices-<world>.json) the same numbers answer there
        const k = base === "prices-windia.json" ? "summary-public.json" : base === "prices-zenith.json" ? "summary-zenith-public.json" : base;
        if (o.fail || !FILES[k]) return r.fulfill({ status: 503, headers: cors, body: "" });
        if (o.wait) await new Promise((y) => setTimeout(y, o.wait));
        return r.fulfill({ status: 200, contentType: "application/json", headers: cors, body: JSON.stringify(FILES[k]) }).catch(() => {});
      }
      if (base === "itemguide.json") return r.fulfill({ status: 200, contentType: "application/json", headers: cors, body: JSON.stringify(GUIDE) });
      if (base === "world.json") return r.fulfill({ status: 200, contentType: "application/json", headers: cors, body: WORLDJ });
    }
    return r.abort();
  });
  const p = await ctx.newPage(); p.on("pageerror", (e) => errs.push(String(e)));
  let early;
  if (o.late > 0) {
    await p.goto("https://maplefm.gg" + url, { waitUntil: "commit" }); await p.waitForSelector("[data-fmi]", { state: "attached" }); await p.waitForTimeout(400);
    early = await p.$$eval("[data-fmi], [data-fmtot], .fpnote", (e) => e.filter((x) => getComputedStyle(x).visibility === "visible").map((x) => x.textContent)); await p.waitForLoadState("load");
  } else await p.goto("https://maplefm.gg" + url, { waitUntil: "load" }); if (!o.now) await p.waitForTimeout(o.ms || 1200);
  return { p, early, asked, errs, close: () => ctx.close() };
}
const fps = (p) => p.$$eval(".fp", (e) => e.map((x) => ({ i: x.dataset.fmi || "", t: x.textContent })));
const fps2 = (p) => p.$$eval("[data-fmi]", (e) => e.map((x) => x.textContent));
const pageText = (p) => p.evaluate(() => { const b = (document.querySelector("main") || document.body).cloneNode(true); b.querySelectorAll(".sitenav, .hd-2, script, style").forEach((e) => e.remove()); return b.textContent; });   // what a visitor reads, without the header: it names both worlds
const WAYS = [["saved choice", { pick: "Zenith" }, ""], ["address", {}, "?w=zenith"], ["address over the saved choice", { pick: "Windia" }, "?w=zenith"]];

(async () => {
  browser = await pw[ENGINE].launch();
  const qp = "/quest/" + slug(Q.n) + "/";
  console.log("quest: " + Q.n + ", no Zenith price for " + NONE);

  // ---- quest pages
  for (const [how, o, tail] of WAYS) {
    const s = await open(qp + tail, o), f = await fps(s.p), t = await pageText(s.p);
    ok("quest page, Zenith by " + how + ": every price is Zenith's and says so", f.length > 2 && f.every((x) => /on the Zenith FM/.test(x.t) && !/Windia/.test(x.t)), f);
    ok("quest page, Zenith by " + how + ": no Windia number anywhere", f.every((x) => !/about 7 /.test(x.t) && !/about 7$/.test(x.t)) && !/Windia/.test(t), t.match(/.{40}Windia.{40}/));
    ok("quest page, Zenith by " + how + ": an item without a Zenith price says so", f.some((x) => x.i === NONE) && f.filter((x) => x.i === NONE).every((x) => x.t === "not seen on the Zenith FM yet"), f.filter((x) => x.i === NONE));
    ok("quest page, Zenith by " + how + ": only Zenith's prices are fetched", s.asked.length && s.asked.every((x) => /zenith/.test(x)), s.asked);
    const tot = await s.p.$$eval("[data-fmtot]", (e) => e.filter((x) => !x.hidden).map((x) => x.textContent));
    const sum = Q.need.filter((x) => x[0] !== NONE).reduce((a, x) => a + 3 * x[1], 0);
    ok("quest page, Zenith by " + how + ": the total is Zenith's", tot.some((x) => /Buy it all on the Zenith Free Market: at least/.test(x) && x.replace(/,/g, "").includes(String(sum))) && tot.every((x) => /Zenith Free Market/.test(x)), [tot, sum]);
    ok("quest page, Zenith by " + how + ": the note names Zenith", /Zenith FM prices change with the market; these are today's, as of/.test(t), t.match(/.{0,60}change with the market.{0,60}/));
    ok("quest page, Zenith by " + how + ": no errors, fits the phone", !s.errs.length && await s.p.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), s.errs);
    await s.close();
  }
  { // nothing of Windia's shows while Zenith's prices are on their way, or when they never come
    let s = await open(qp, { pick: "Zenith", wait: 4000, ms: 500 }), f = await fps(s.p);
    ok("quest page, Zenith still loading: no price from the built page", f.length && f.every((x) => !/\d/.test(x.t)), f);
    ok("quest page, Zenith still loading: no total", !(await s.p.$$eval("[data-fmtot]", (e) => e.some((x) => !x.hidden)))); await s.close();
    s = await open(qp, { pick: "Zenith", fail: true }); f = await fps(s.p); const t = await pageText(s.p);
    ok("quest page, Zenith's prices don't load: says so, shows none", f.every((x) => x.t === "Zenith price didn't load") && /Couldn't load Zenith's FM prices just now/.test(t), f);
    ok("quest page, Zenith's prices don't load: no total", !(await s.p.$$eval("[data-fmtot]", (e) => e.some((x) => !x.hidden)))); await s.close();
  }
  for (const [how, o, tail] of WAYS.slice(0, 2)) { // a slow connection: the page is drawn before the price script arrives, or it never does
    let s = await open(qp + tail, Object.assign({ late: 1500, now: true }, o)); await s.p.waitForTimeout(100);
    const seen = () => s.p.$$eval("[data-fmi], [data-fmtot], .fpnote", (e) => e.filter((x) => !x.hidden && getComputedStyle(x).visibility === "visible" && /\d/.test(x.textContent)).map((x) => x.textContent));
    // "load" waits for the script, so look while the page is still loading
    ok("quest page, slow connection, Zenith by " + how + ": no built price before the script", s.early && !s.early.length, s.early);
    await s.p.waitForTimeout(1000); const v = await seen();
    ok("quest page, slow connection, Zenith by " + how + ": then Zenith's prices", v.length > 3 && v.every((x) => !/Windia/.test(x)), v); await s.close();
    s = await open(qp + tail, Object.assign({ late: -1 }, o)); const f = await fps(s.p);
    ok("quest page, price script never arrives, Zenith by " + how + ": says so, shows none", f.length && f.every((x) => /^price didn.t load$/.test(x.t)) && !(await seen()).length, f); await s.close();
  }
  { // Windia, picked or by default, is named too
    const s = await open(qp, {}), f = await fps(s.p);
    ok("quest page, nobody picked a world: Windia's prices, by name", f.length > 2 && f.every((x) => /about 7 .*on the Windia FM/.test(x.t.replace("about 7each", "about 7 each").replace("about 7on", "about 7 on")) || /about 7\b.*on the Windia FM/.test(x.t)), f);
    ok("quest page, nobody picked a world: no Zenith", !/Zenith (FM|Free Market)/.test(await pageText(s.p))); await s.close();
    const b = await open(qp, { fail: true }), g = await fps(b.p);
    ok("quest page, Windia's prices don't load: the built ones stay, named and dated", g.some((x) => /on the Windia FM/.test(x.t) && /\d/.test(x.t)) && /these are Windia's from/.test(await pageText(b.p)), g); await b.close();
  }
  { // coming Back to a page after picking the other world: a kept page loads again in the new one
    const s = await open(qp, { pick: "Windia" });
    await s.p.evaluate(() => { localStorage.setItem("fm-world", "Zenith"); });
    await Promise.all([s.p.waitForNavigation({ timeout: 5000 }).catch(() => null), s.p.evaluate(() => { window.dispatchEvent(new PageTransitionEvent("pageshow", { persisted: true })); })]);
    await s.p.waitForTimeout(1200); const f = await fps(s.p);
    ok("quest page, world changed elsewhere, then Back: shows the new world", f.length && f.every((x) => /Zenith/.test(x.t)), f); await s.close();
  }

  // ---- the Quest Log
  for (const [how, o, tail] of WAYS) {
    const s = await open("/quests.html" + tail + "#q-" + Q.id, Object.assign({ ms: 1800 }, o)), f = await fps(s.p), t = await pageText(s.p);
    ok("quest log, Zenith by " + how + ": every price is Zenith's and says so", f.length > 2 && f.every((x) => /Zenith FM/.test(x.t) && !/about 7\b/.test(x.t)), f);
    ok("quest log, Zenith by " + how + ": the list says whose prices its costs are", /Costs and reward values are Zenith Free Market prices\./.test(t) && !/Windia/.test(t) && await s.p.isVisible("#wn"), t.match(/.{40}Windia.{40}/));
    ok("quest log, Zenith by " + how + ": buying it all names Zenith", /Buy it all on the Zenith Free Market/.test(t) && !/on the Free Market:/.test(t));
    ok("quest log, Zenith by " + how + ": only Zenith's prices are fetched", s.asked.length && s.asked.every((x) => /zenith/.test(x)), s.asked);
    const links = await s.p.$$eval(".q.open a[href^='/item/'], .q.focus a[href^='/item/']", (a) => a.map((x) => x.getAttribute("href")));
    ok("quest log, Zenith by " + how + ": item names still open their pages", links.length >= 2 && links.every((h) => fs.existsSync(path.join(ROOT, h, "index.html"))), links.filter((h) => !fs.existsSync(path.join(ROOT, h, "index.html"))));
    ok("quest log, Zenith by " + how + ": no errors, fits the phone", !s.errs.length && await s.p.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), s.errs);
    await s.close();
  }
  {
    let s = await open("/quests.html#q-" + Q.id, { ms: 1800 }), f = await fps(s.p), t = await pageText(s.p);
    ok("quest log, nobody picked a world: Windia's prices, by name", f.length > 2 && f.every((x) => /about 7\b.*Windia FM/.test(x.t)) && /are Windia Free Market prices/.test(t), f); await s.close();
    s = await open("/quests.html#q-" + Q.id, { pick: "Zenith", fail: true, ms: 7000 }); f = await fps(s.p); t = await pageText(s.p);
    ok("quest log, Zenith's prices don't load: says so, never \"not seen\"", f.length && f.every((x) => x.t === "price didn't load") && /Couldn't load today's Zenith FM prices/.test(t) && !/Costs and reward values are/.test(t), [f.slice(0, 2), t.match(/Couldn't load.{0,80}/)]); await s.close();
  }

  // ---- the training map
  const pots = async (s) => { await s.p.$$eval("details.tmore", (d) => d.forEach((x) => { x.open = true; })); return pageText(s.p); };
  for (const [how, o, tail] of WAYS) {
    const s = await open("/map.html" + tail, Object.assign({ ms: 3000 }, o)), t = await pots(s);
    ok("training map, Zenith by " + how + ": says whose prices the mesos use", /Mesos at Zenith prices/.test(t) && /Monster drops count at Zenith Free Market prices/.test(t) && !/on the Free Market/.test(t) && !/Windia('s)? (FM|Free Market|prices)/.test(t), t.match(/.{40}Windia.{40}/));
    ok("training map, Zenith by " + how + ": potion prices are Zenith's", /Zenith FM 3(?!\d)/.test(t) && !/FM 7(?!\d)/.test(t), t.match(/· [A-Za-z ]*FM.{0,10}/));
    ok("training map, Zenith by " + how + ": only Zenith's prices are fetched", s.asked.length && s.asked.every((x) => /zenith/.test(x)), s.asked);
    ok("training map, Zenith by " + how + ": no errors, fits the phone", !s.errs.length && await s.p.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), s.errs);
    await s.close();
  }
  {
    let s = await open("/map.html", { ms: 3000 }), t = await pots(s);
    ok("training map, nobody picked a world: Windia's prices, by name", /Mesos at Windia prices/.test(t) && /Windia FM 7(?!\d)/.test(t)); await s.close();
    s = await open("/map.html", { pick: "Zenith", fail: true, ms: 3000 }); t = await pots(s);
    ok("training map, Zenith's prices don't load: says so", /Zenith's prices didn't load/.test(t) && /monster drops aren't counted/.test(t) && !/Zenith FM \d/.test(t), t.match(/Zenith.{0,80}/)); await s.close();
  }
  // changing the world while a page is open: everything on it (prices, totals, best maps, mesos an hour) must read as on a
  // fresh visit in the new world, and one whose address names a world stays as it is
  // (without the letters that stand in for people's pictures, which come and go with the loading of the pictures)
  const words = (p) => p.evaluate(() => { const k = (document.querySelector("main") || document.body).cloneNode(true); k.querySelectorAll(".ph").forEach((e) => e.remove()); return k.textContent; });
  for (const [name, url, ms] of [["quest page", qp, 1200], ["quest log", "/quests.html#q-" + Q.id, 1800], ["training map", "/map.html", 3000]])
    for (const [from, to] of [["Windia", "Zenith"], ["Zenith", "Windia"]]) {
      const s = await open(url, { pick: from, ms }), ctx = s.p.context(), was = await words(s.p), other = await ctx.newPage();
      const fixed = await ctx.newPage(); await fixed.goto("https://maplefm.gg" + url.replace(/(#|$)/, "?w=" + from.toLowerCase() + "$1"), { waitUntil: "load" }); await fixed.waitForTimeout(ms); const fwas = await words(fixed);
      await other.goto("https://maplefm.gg/about.html"); await other.evaluate((w) => localStorage.setItem("fm-world", w), to);
      await s.p.waitForTimeout(ms + 600); const now = await words(s.p), fnow = await words(fixed);
      const fresh = await ctx.newPage(); await fresh.goto("https://maplefm.gg" + url, { waitUntil: "load" }); await fresh.waitForTimeout(ms); const want = await words(fresh);
      ok(`${name}, ${from} changed to ${to} in another tab: reads as a fresh visit in ${to}`, now === want && now !== was && new RegExp(to + " (FM|Free Market|prices)").test(now) && !new RegExp(from + " (FM|Free Market|prices)").test(now), [now.length, want.length, was.length]);
      ok(`${name}, opened with ?w=${from.toLowerCase()}: stays ${from}`, fnow === fwas && !new RegExp(to + " (FM|Free Market|prices)").test(fnow), [fnow.length, fwas.length]);
      await s.close();
    }
  { // the stars page keeps to Windia: its sales counts are Windia's
    const s = await open("/items/stars/", { pick: "Zenith" }), f = await fps2(s.p);
    ok("stars page, Zenith picked: every price is Windia's and says so", f.length > 3 && f.every((x) => /about 7 ?on the Windia FM/.test(x)) && s.asked.every((x) => !/zenith/.test(x)), [f, s.asked]); await s.close();
  }
  await browser.close();

  // ---- pages with built prices only, and link previews: always Windia's, always by name
  const all = (d) => fs.existsSync(path.join(QP, d)) ? fs.readdirSync(path.join(QP, d)).map((x) => path.join(QP, d, x, "index.html")).filter((f) => fs.existsSync(f)) : [];
  const bare = (html) => html.replace(/<script[\s\S]*?<\/script>|<style[\s\S]*?<\/style>/g, "");
  let kills = 0, tables = 0, bad = [];
  for (const f of all("monster").concat(all("map"))) {
    const h = bare(fs.readFileSync(f, "utf8"));
    // the drops' estimate per kill: at Windia's sale prices by name, or at what an NPC pays
    const say = (/Estimated average per kill: .*?\)\./.exec(h.replace(/<[^>]+>/g, "")) || [""])[0];
    if (say) { kills++; if (!/at Windia Free Market sale prices as of |\(at what an NPC pays\)/.test(say)) bad.push(f); }
    if (/Windia price<\/th>/.test(h)) tables++; if (/<th>Sells for<\/th>/.test(h)) bad.push(f);
  }
  ok("monster and map pages: every price column and drop value names Windia (" + kills + " values, " + tables + " tables)", kills > 5 && tables > 100 && !bad.length, bad.slice(0, 3));
  bad = all("quest").filter((f) => { const h = bare(fs.readFileSync(f, "utf8")); return / on the FM[,<]|>not seen on the FM|(Buy it all|<\/b>) on the Free Market/.test(h); });
  ok("quest pages as built: every price names Windia", !bad.length, bad.slice(0, 3));
  bad = all("quests").filter((f) => /level-/.test(f)).filter((f) => !/<th>Buy it all in Windia<\/th>/.test(fs.readFileSync(f, "utf8")));
  ok("quest lists by level: the cost column names Windia", all("quests").length > 3 && !bad.length, bad);

  let priced = 0, pics = 0; bad = [];
  for (const d of ["item", "c"]) for (const x of fs.readdirSync(path.join(IP, d))) {
    const f = path.join(IP, d, x, "index.html"); if (!fs.existsSync(f)) continue;
    const h = fs.readFileSync(f, "utf8"), og = (/og:title" content="([^"]*)"/.exec(h) || [])[1] || "";
    const t = (/<title>([^<]*)</.exec(h) || [])[1] || ""; if (/ price: ?~?\d/.test(t)) bad.push(d + "/" + x + " (title): " + t);
    if (/ price: ?~?\d/.test(og)) bad.push(d + "/" + x + ": " + og); if (/ price in Windia: /.test(og)) priced++;
    if (/og:image" content="[^"]*\/og\/[^"]*\.png\?v=/.test(h)) pics++;
  }
  ok("titles and link previews: every one with a price names Windia (" + priced + " titles, " + pics + " pictures)", priced > 500 && !bad.length, bad.slice(0, 3));
  const og = fs.readFileSync(path.join(ROOT, "tools/ogimages.py"), "utf8");
  ok("link preview pictures: the price line names Windia", /"Typical price in Windia"/.test(og) && !/"Typical Free Market price"/.test(og));
  const st = fs.readFileSync(path.join(ROOT, "builds/tools/starspage.py"), "utf8");
  ok("stars page: Windia's prices by name, and never swapped for another world's", /data-fmworld="Windia"/.test(st) && /<th>Windia Free Market<\/th>/.test(st));

  console.log(fails ? fails + " of " + n + " FAILED" : "all " + n + " ok"); process.exit(fails ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(2); });

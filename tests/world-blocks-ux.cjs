// Monster, map, training and quest list pages in the visitor's world (Dec 22 2026). Each part with a price is built twice,
// once from each world's prices (tools/worldpages.py, worlds()), and the page shows one. This builds the pages and checks
//   1. every page: Zenith's view reads exactly as a page built with Zenith's prices and no others, so no price, total,
//      "worth a kill" or order can come from Windia; and Windia's view the same with Windia's
//      It also says what is missing: no empty price cell, "at least" and how many drops a sum counts, and the day of
//      that world's own price file
//   2. in the browser: the picked world, the address over it, a world changed in another tab or before Back, a phone
// Run: NODE_PATH=$(npm root -g) node tests/world-blocks-ux.cjs WORLD.json ITEMGUIDE.json SUMMARY.json ZENITH_SUMMARY.json [chromium|webkit]
const pw = require("playwright"), fs = require("fs"), path = require("path"), os = require("os"), cp = require("child_process");
const R = path.join(__dirname, ".."), [WORLDJ, GUIDE, WIN, ZEN, ENGINE] = process.argv.slice(2), T = fs.mkdtempSync(path.join(os.tmpdir(), "blocks-"));
let bad = 0; const ok = (n, c, x) => { console.log((c ? "ok   " : "FAIL ") + n + (c ? "" : " | " + JSON.stringify(x))); if (!c) bad++; };
const build = (name, sum, zen) => { const d = path.join(T, name); fs.mkdirSync(path.join(d, "item"), { recursive: true }); cp.execFileSync("python3", [path.join(R, "tools/worldpages.py"), WORLDJ, GUIDE, sum, path.join(R, "assets/training-notes.json"), d].concat(zen ? [zen] : []), { env: Object.assign({}, process.env, { PYTHONHASHSEED: "0" }) }); return d; };
const BOTH = build("both", WIN, ZEN), ONLY = { Windia: build("windia", WIN), Zenith: build("zenith", ZEN) };
const pages = ["monster", "map", "training", "quests"].flatMap((d) => fs.readdirSync(path.join(BOTH, d)).map((x) => `${d}/${x}`)).filter((p) => fs.existsSync(path.join(BOTH, p, "index.html")));
const text = (h) => h.replace(/<style[\s\S]*?<\/style>|<script[\s\S]*?<\/script>/g, "").replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
const TPL = /<template class="fz">([\s\S]*?)<\/template>/g;
// the page as the browser shows it: for Zenith each part's content is its template's
const view = (h, w) => w === "Windia" ? h.replace(TPL, "") : h.replace(/<(div|span) class="fw">(?:(?!<template class="fz">)[\s\S])*<template class="fz">([\s\S]*?)<\/template><\/\1>/g, "$2");
const NONE = /<h2>Most valuable drops here<\/h2><p class="note">No Zenith prices for these drops yet\.<\/p>/;
let two = 0, wrong = { Windia: [], Zenith: [] }, left = [];
for (const p of pages) {
  const h = fs.readFileSync(path.join(BOTH, p, "index.html"), "utf8"); if (TPL.test(h)) two++; TPL.lastIndex = 0;
  for (const w of ["Windia", "Zenith"]) {
    const o = fs.readFileSync(path.join(ONLY[w], p, "index.html"), "utf8"), plain = (t) => text(t).replace(/Windia|Zenith/g, "W").replace(/\s+/g, ""), want = plain(o), got = plain(view(h, w).replace(NONE, ""));
    // a map whose drops only Zenith has a price for shows none, never Windia's: nothing to compare there
    if (want !== got && !(w === "Zenith" && p.startsWith("map/") && !/Most valuable drops/.test(text(h)) && /Mostvaluabledrops/.test(want))) wrong[w].push(p);
  }
  if (/Windia (price|Free)|in Windia</.test(view(h, "Zenith").replace(/<(style|script)[\s\S]*?<\/\1>/g, ""))) left.push(p);
}
ok(`${pages.length} pages built, ${two} with both worlds' prices`, pages.length > 300 && two > 150, [pages.length, two]);
for (const w of ["Windia", "Zenith"]) ok(`${w}'s view of every page reads as one built with only ${w}'s prices`, !wrong[w].length, [wrong[w].length, wrong[w].slice(0, 5)]);
ok("no part of a page names Windia's prices in Zenith's view", !left.length, left.slice(0, 5));
const day = (f) => new Date(JSON.parse(fs.readFileSync(f)).at).toLocaleDateString("en-US", { timeZone: "America/New_York", month: "short", day: "numeric" });
for (const [w, f] of [["Windia", WIN], ["Zenith", ZEN]]) {
  const v = pages.map((p) => [p, view(fs.readFileSync(path.join(BOTH, p, "index.html"), "utf8"), w)]), of = (re) => v.filter((x) => re(x[1], text(x[1]), x[0])).map((x) => x[0]);
  const empty = of((h) => /<td class="n"><\/td>|>Mesos?<[\s\S]{0,80}no price yet/.test(h)), undated = of((h, t) => new RegExp(w + " price<|Buy it all in " + w).test(h) && !t.includes(`${w} prices as of ${day(f)}`));
  const loose = of((h, t) => /Drops worth/.test(t) || (/Estimated average per kill/.test(t) && !(([, a, b, c]) => +a + +(c || 0) === +b)(/Estimated average per kill: [\d.,KMB]+ from (\d+) of its (\d+) item drops? \([^)]*(?:sale prices as of|what an NPC pays)[^)]*\)\.(?: The other (\d+) ha)?/.exec(t) || [0, 1, 0])));
  ok(`${w}: no empty price cell, every price part dated ${day(f)}, every sum says how many drops it counts`, !empty.length && !undated.length && !loose.length, [empty.slice(0, 3), undated.slice(0, 3), loose.slice(0, 3)]);
}
const size = pages.reduce((a, p) => Math.max(a, require("zlib").gzipSync(fs.readFileSync(path.join(BOTH, p, "index.html"))).length - require("zlib").gzipSync(fs.readFileSync(path.join(ONLY.Windia, p, "index.html"))).length), 0);
// the largest is the quest list for levels 10-20: 3.5 KB since the holiday quests joined it (Dec 23 2026), every other page
// under 1 KB. A list grows with each event, so the limit leaves room for it to grow by half again
ok("both worlds cost a page at most 5 KB more to load", size < 5120, size);

(async () => {
  const b = await pw[ENGINE || "chromium"].launch();
  const ctx = async (w, width) => { const c = await b.newContext({ viewport: { width: width || 360, height: 800 } }), asked = []; if (w) await c.addInitScript((w) => { if (!localStorage.getItem("fm-world")) localStorage.setItem("fm-world", w); }, w);
    await c.route("**/*", (r) => { const u = new URL(r.request().url()), f = [BOTH, R].map((d) => path.join(d, u.pathname.endsWith("/") ? u.pathname + "index.html" : u.pathname)).find((x) => fs.existsSync(x) && fs.statSync(x).isFile()); if (/summary-|prices-/.test(u.pathname)) asked.push(u.pathname); return u.hostname === "maplefm.gg" && f ? r.fulfill({ status: 200, contentType: { ".html": "text/html", ".js": "application/javascript", ".css": "text/css" }[path.extname(f)] || "application/octet-stream", body: fs.readFileSync(f) }) : r.abort(); });
    c.asked = asked; return c; };
  const see = (p) => p.evaluate(() => { const m = document.querySelector("main").cloneNode(true); m.querySelectorAll("script,style,template").forEach((e) => e.remove()); return { t: m.textContent.replace(/\s+/g, " "), wide: document.documentElement.scrollWidth - innerWidth, hid: [...document.querySelectorAll(".fw")].some((e) => getComputedStyle(e).visibility !== "visible"), parts: document.querySelectorAll(".fw").length }; });
  const has = (h) => { TPL.lastIndex = 0; return TPL.test(h); };
  const most = (d) => pages.filter((p) => p.startsWith(d)).map((p) => [p, fs.readFileSync(path.join(BOTH, p, "index.html"), "utf8")]).filter((x) => has(x[1]) && text(view(x[1], "Zenith")) !== text(view(x[1], "Windia")).replace(/Windia/g, "Zenith")).sort((a, c) => c[1].length - a[1].length)[0][0];
  for (const d of ["monster/", "map/", "quests/level"]) {
    const u = `https://maplefm.gg/${most(d)}/`, is = (s, w) => new RegExp(w + " price|" + w + " Free Market|in " + w).test(s.t) && !new RegExp((w === "Zenith" ? "Windia" : "Zenith") + "( price| Free Market)|in " + (w === "Zenith" ? "Windia" : "Zenith")).test(s.t) && !s.hid && s.parts > 0;
    for (const [pick, tail, want] of [["", "", "Windia"], ["Windia", "", "Windia"], ["Zenith", "", "Zenith"], ["Windia", "?w=zenith", "Zenith"], ["Zenith", "?w=windia", "Windia"]]) {
      const c = await ctx(pick), p = await c.newPage(), errs = []; p.on("pageerror", (e) => errs.push(e.message)); await p.goto(u + tail); const s = await see(p);
      ok(`${u.slice(19)}${tail}, ${pick || "nothing"} picked: ${want}'s, on a 360 px phone`, is(s, want) && s.wide <= 0 && !errs.length && !c.asked.length, [s.wide, s.hid, errs, c.asked]); await c.close();
    }
    const c = await ctx("Windia", 1280), p = await c.newPage(), q = await c.newPage(); await p.goto(u); await q.goto(u + "?w=windia");
    for (const w of ["Zenith", "Windia", "Zenith"]) { await q.evaluate((w) => localStorage.setItem("fm-world", w), w); await p.waitForTimeout(700); const s = await see(p), f = await c.newPage(); await f.goto(u); const t = await see(f); await f.close(); ok(`${u.slice(19)}: ${w} picked in another tab, reads as a fresh visit`, is(s, w) && s.t === t.t, s.t.slice(0, 200)); }
    await p.evaluate(() => { localStorage.setItem("fm-world", "Windia"); }); await Promise.all([p.waitForNavigation({ timeout: 4000 }).catch(() => null), p.evaluate(() => dispatchEvent(new PageTransitionEvent("pageshow", { persisted: true })))]); await p.waitForTimeout(300);
    ok(`${u.slice(19)}: world changed before Back, the kept page follows`, is(await see(p), "Windia")); await c.close();
  }
  // a link that opened the other world keeps it: on the next page, and in the item card that opens over this one. The
  // visitor's own world needs nothing in the address
  for (const [pick, tail, want, card] of [["Windia", "?w=zenith", "?w=zenith", "zenith"], ["Zenith", "?w=windia", "?w=windia", "windia"], ["Zenith", "?w=zenith", "", "zenith"], ["Zenith", "", "", "zenith"], ["Windia", "", "", null]]) {
    const c = await ctx(pick, 1280), p = await c.newPage(), u = `https://maplefm.gg/${most("monster/")}/${tail}`; await p.goto(u);
    await p.locator('main table.rows a[href^="/item/"]').first().click(); const w = await p.waitForFunction(() => { const f = document.querySelector("dialog.qc iframe[data-u]"); return f && [new URL(f.getAttribute("data-u"), location).searchParams.get("w")]; }, null, { timeout: 5000 }).then((h) => h.jsonValue()).catch(() => ["no card"]);
    await p.goto(u); const l = p.locator('main table.rows a[href^="/map/"]').first(), to = await l.getAttribute("href"); await l.click(); await p.waitForURL((x) => x.pathname.startsWith("/map/"), { timeout: 5000 }).catch(() => {}); const n = new URL(p.url());
    ok(`${pick} picked, page opened with "${tail}": the item card is ${card ? card + "'s" : "the saved world's"}, the next page's address ends with "${want}"`, w[0] === card && n.pathname === to && n.search === want, [w[0], n.pathname + n.search]); await c.close();
  }
  await b.close(); fs.rmSync(T, { recursive: true, force: true }); console.log(bad ? bad + " FAILED" : "all passed"); process.exit(bad ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });

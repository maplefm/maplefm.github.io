// A phone zoomed far in still opens item, map and monster pages (Dec 2026). The Safari of 2024 crashed on item pages from about 130% zoom: something that couldn't
// break stood in a table or column wider than the screen. A 390 px phone is 300 px wide at 130%, 241 at 160%, 195 at 200% and 160 at 240%.
//   node tests/pages-open-zoomed.cjs PAGES [engine]      PAGES: folders with built pages, separated by ":" (tools/worldpages.py, tools/itempages.py)
const pw = require("playwright"), fs = require("fs"), path = require("path"), ROOT = path.join(__dirname, "..");
const PAGES = (process.argv[2] || "").split(":").filter(Boolean), ENGINE = process.argv[3] || "webkit", WIDTHS = [300, 270, 241, 195, 160];
const T = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".json": "application/json", ".png": "image/png", ".woff2": "font/woff2" };
function find(p) { p = p.split("?")[0]; if (p.endsWith("/")) p += "index.html"; return [...(/\.html$/.test(p) ? PAGES : []), ROOT].map((d) => path.join(d, decodeURIComponent(p))).find((x) => fs.existsSync(x) && fs.statSync(x).isFile()); }
// items that crashed, and a dozen more spread over all of them; then one of every other kind, and the monster and maps that crashed at 241 to 270 px
const items = [...new Set(PAGES.flatMap((d) => fs.existsSync(path.join(d, "item")) ? fs.readdirSync(path.join(d, "item")).filter((x) => fs.existsSync(path.join(d, "item", x, "index.html"))) : []))].sort();
const some = ["work-gloves", "white-bandana", "sapphire-staff", "overall-armor-str-scroll-10", "pan-lid", ...Array.from({ length: 12 }, (_, i) => items[Math.floor((i + 0.5) * items.length / 12)])].filter((x) => items.includes(x));
const LIST = [...some.map((x) => "/item/" + x + "/"), "/monster/slime/", "/monster/super-jr-necki/", "/monster/duskmander/", "/map/henesys/", "/map/pig-town/", "/map/b1-area-2/", "/map/the-burnt-land-iii/"].filter(find);

(async () => {
  const jobs = LIST.flatMap((u) => WIDTHS.map((w) => [u, w])), fail = []; let n = 0;
  const one = async (job, again) => {   // a browser that dies before it has a page says nothing about the page: once more
    const [url, w] = job;
    const b = await pw[ENGINE].launch(), c = await b.newContext({ viewport: { width: w, height: 640 }, hasTouch: true, ...(ENGINE === "firefox" ? {} : { isMobile: true }), serviceWorkers: "block" });
    await c.route("**/*", (r) => { const u = new URL(r.request().url()), f = u.hostname === "maplefm.gg" && find(u.pathname); return f ? r.fulfill({ contentType: T[path.extname(f)] || "application/octet-stream", body: fs.readFileSync(f) }) : r.fulfill({ status: 404, headers: { "access-control-allow-origin": "*" }, body: "" }); });
    const p = await c.newPage().catch(() => null); if (!p) { await b.close().catch(() => {}); if (again) { n++; fail.push(url + " at " + w + " px: the browser doesn't start"); return; } return one(job, true); } let gone = false, crashed = false; const crash = new Promise((z) => p.on("crash", () => { gone = crashed = true; z(); }));
    await Promise.race([p.goto("https://maplefm.gg" + url, { waitUntil: "domcontentloaded", timeout: 30000 }).catch(() => { gone = true; }), crash]); if (!gone) await Promise.race([p.waitForTimeout(900), crash]);
    const alive = !gone && await Promise.race([p.evaluate(() => {
      if (document.querySelector("main,body").textContent.length <= 50) return false;
      // what the repair itself once broke: cards keep the space between them, a column's heading stays one word, a monster's line isn't cut
      const lines = (e) => { const g = document.createRange(); g.selectNodeContents(e); return g; }, seen = [...document.querySelectorAll("main .col")].flatMap((c) => [...c.children].filter((e) => e.offsetHeight).map((e, i, l) => i ? e.getBoundingClientRect().top - l[i - 1].getBoundingClientRect().bottom : 99));
      if (innerWidth < 320 && seen.some((g) => g < 8)) return "cards touch";
      if ([...document.querySelectorAll("main th")].some((e) => !/\s/.test(e.textContent.trim()) && new Set([...lines(e).getClientRects()].map((x) => Math.round(x.top))).size > 1)) return "a heading breaks inside its word";
      if (innerWidth > 190 && [...document.querySelectorAll("main .mob small")].some((e) => lines(e).getBoundingClientRect().right > e.closest(".card,section,main").getBoundingClientRect().right + 1)) return "a monster's line is cut";
      // lists with columns: every name whole, nothing past the edge, and still a table for screen readers although each row stands as lines under each other
      const g = document.createRange(); for (const t of document.querySelectorAll("main table.rows")) { if (!t.offsetHeight) continue; if (innerWidth < 301 && [t, ...t.querySelectorAll("tr,th,td")].some((e) => !e.getAttribute("role"))) return "a list says no longer that it is a table";
        const k = document.createTreeWalker(t, 4); for (let n; (n = k.nextNode());) for (const m of n.data.matchAll(/[^\s\-\u2013\/]+/g)) { g.setStart(n, m.index); g.setEnd(n, m.index + m[0].length); const r = [...g.getClientRects()].filter((x) => x.width > 0);
          if (innerWidth > 190 && new Set(r.map((x) => Math.round(x.top))).size > 1) return "a word breaks in a list: " + m[0]; if (innerWidth > 190 && r.some((x) => x.right > innerWidth + 1)) return "a list is cut: " + m[0]; } }
      return true;
    }).catch(() => false), crash.then(() => false), new Promise((z) => setTimeout(z, 15000, false))]);
    await Promise.race([b.close(), new Promise((z) => setTimeout(z, 3000))]);
    if (!alive && !crashed && !again) return one(job, true);   // the longest list sometimes hangs in this engine on a busy machine, without a crash
    n++; if (!alive) fail.push(url + " doesn't open at " + w + " px" + (crashed ? " (crash)" : "")); else if (alive !== true) fail.push(url + " at " + w + " px: " + alive);
  };
  await Promise.all([0, 1, 2, 3].map(async () => { for (let j; (j = jobs.shift());) await one(j); }));
  for (const f of fail.sort()) console.log("FAIL " + f);
  // only these pages: every other one looks at these widths as it did before
  const cls = (u) => /<main class="zoomfit">/.test(fs.readFileSync(find(u), "utf8")), wrong = [...LIST.filter((u) => !cls(u)), ...["/windia/", "/zenith/", "/items/", "/maps/", "/monsters/", "/quests/", "/training/", "/crafting/"].filter((u) => find(u) && cls(u))];
  const css = fs.readFileSync(path.join(ROOT, "assets/nav.css"), "utf8"), loose = [...css.matchAll(/@media \(max-width:(?:319|300|240)px\)\{((?:[^{}]*\{[^{}]*\})*)\}/g)].flatMap((m) => [...m[1].matchAll(/([^{}]*)\{/g)]).flatMap((m) => m[1].split(",")).filter((x) => !x.includes("zoomfit"));
  if (wrong.length || loose.length) { console.log("FAIL the zoom repair reaches the wrong pages: " + [...wrong, ...loose].join(" ")); fail.push(1); }
  if (some.length < 12) { console.log("FAIL only " + some.length + " item pages found"); fail.push(1); }
  console.log((fail.length ? fail.length + " FAILED, " : "ok   ") + LIST.length + " pages at " + WIDTHS.join(", ") + " px, " + n + " openings (" + ENGINE + ")"); process.exit(fail.length ? 1 : 0);
})();

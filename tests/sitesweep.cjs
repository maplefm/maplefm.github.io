// Sweep of every page template, started by hand for now (Dec 22 2026): phone overflow, controls pushed off the
// screen or covered by another control, same-site pictures that don't load, script errors and accessibility (axe-core,
// WCAG 2.2 A and AA). Each template is opened at four sizes on this checkout, with the recorded market pack for data, so
// the answer depends only on the code. Nothing is sent anywhere; other sites are refused.
//
//   FIXTURE=market-a NODE_PATH=$(npm root -g) node tests/sitesweep.cjs [out.json]
//   PAGES="/,/terms.html" limits the pages; SIZES="phone,desktop" limits the sizes; AXE=0 skips accessibility.
//
// Which pages: every page that is the only one of its kind, and for each folder of generated pages (items, quests,
// maps, monsters, builds, recaps, ...) its index, its first page, its largest page and one page picked by a fixed seed.
// That is a sample of the generated pages, never all 4,960: tests/sitelinks.py checks every page's links without a
// browser. Admin pages are left out: they need a signed-in admin and are checked by tests/admin-gate.mjs.
//
// Known problems: no list of them is kept in this repository. SITESWEEP_KNOWN=<file> names a list kept elsewhere,
// { "problems": { "check | page | size | what": note } }: a problem on it is reported but does not fail, a new one
// fails, and a listed one that no longer happens is named. Without that file every problem found is new.
//
// Load budgets (phone size): for each kind of page (the first part of its address: item, map, builds, ...; a page that
// is the only one of its kind is its own kind), how many requests it makes, how many bytes of script, style, pictures
// and data it loads (as served, before compression), and how many elements it builds. tests/sitesweep-budgets.json holds
// the limits; going over one is a new problem. `--budgets` prints limits measured on this checkout (20% over today) for
// a person to review and commit: limits are never raised by the run itself.
const fs = require("fs"), path = require("path"), cp = require("child_process");
const pw = require("playwright"), fx = require("./fixture.cjs");
const ROOT = path.join(__dirname, ".."), OUT = process.argv.slice(2).find((a) => !a.startsWith("--")) || path.join(require("os").tmpdir(), "sitesweep.json");
const BUDGETS = (() => { try { return JSON.parse(fs.readFileSync(path.join(__dirname, "sitesweep-budgets.json"), "utf8")).kinds || {}; } catch (e) { return {}; } })();
const SHA = (pg) => "sha256:" + require("crypto").createHash("sha256").update(pg).digest("hex").slice(0, 12);
// a page named after a person is listed by a hash of its address, in the budgets and in the known problems alike
const HASHED = new Set(Object.keys(BUDGETS).filter((x) => x.startsWith("sha256:")));
const budgetKey = (k) => HASHED.has(SHA(k)) ? SHA(k) : k;
const kindOf = (pg) => { const m = pg.match(/^\/([^/]+)\/./); return m ? m[1] : pg; };   // /item/apple/ -> item; /market/ and /map.html are their own
// item, monster and quest pages differ a lot in size (a drop table of 3 pictures or of 60), so they get a limit for each
// size, read from the pictures in the page's own file: under 10, 10 to 19, 20 to 39, 40 or more. Then a small page that grows is
// caught by the small pages' limit, not only when it passes the largest page's
const SIZED = ["item", "monster", "quest"], SIZES_BY_PICS = [[10, "under 10"], [20, "10 to 19"], [40, "20 to 39"], [1e9, "40 or more"]];
const SIZE_OF = (n) => SIZES_BY_PICS.find((x) => n < x[0])[1] + " pictures";
const picsIn = (pg) => { try { return (fs.readFileSync(path.join(ROOT, pg.replace(/^\//, "").replace(/(^|\/)$/, "$1index.html")), "utf8").match(/<img\b/g) || []).length; } catch (e) { return 0; } };
const budgetFor = (pg) => { const k = budgetKey(kindOf(pg)); return SIZED.includes(k) ? k + ", " + SIZE_OF(picsIn(pg)) : k; };
const LOAD = ["requests", "script", "stylesheet", "image", "data", "elements", "lazy", "lazybytes"];
// a picture of the site's own, by its file in this checkout (other sites' pictures count 0): the steady way to weigh pictures
// whose loading time depends on the browser
const ownBytes = (u) => { const m = String(u).match(/^(?:https:\/\/maplefm\.gg)?\/([^?#]+)/); try { return m ? fs.statSync(path.join(ROOT, m[1])).size : 0; } catch (e) { return 0; } };
const MIME = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".json": "application/json", ".png": "image/png", ".jpg": "image/jpeg",
  ".gif": "image/gif", ".svg": "image/svg+xml", ".ico": "image/x-icon", ".webp": "image/webp", ".woff2": "font/woff2", ".txt": "text/plain", ".xml": "application/xml", ".webmanifest": "application/manifest+json" };
const SIZES = { phone: { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 1 },
  narrow: { viewport: { width: 320, height: 640 }, isMobile: true, hasTouch: true, deviceScaleFactor: 1 },
  tablet: { viewport: { width: 768, height: 1024 }, isMobile: true, hasTouch: true, deviceScaleFactor: 1 },
  desktop: { viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1 } };
const AXE_SIZES = new Set(["phone", "desktop"]);   // accessibility rules barely change with width; two sizes cover them
const readJson = (f, d) => { try { return JSON.parse(fs.readFileSync(f, "utf8")); } catch (e) { return d; } };
// "check | page | size | what", the page by its hash if it is named after a person
const normKey = (k) => { const p = k.split(" | "); if (p[1] && HASHED.has(SHA(p[1]))) p[1] = SHA(p[1]); return p.join(" | "); };
const KNOWN = process.env.SITESWEEP_KNOWN ? readJson(process.env.SITESWEEP_KNOWN, null) : { problems: {} };

function pages() {
  if (process.env.PAGES) return process.env.PAGES.split(",");
  const all = cp.execFileSync("git", ["-C", ROOT, "ls-files", "*.html"], { encoding: "utf8" }).split("\n").filter(Boolean)
    .filter((f) => !/^(tests|worker|admin|node_modules)\//.test(f) && !/^google[0-9a-f]+\.html$/.test(f) && f !== "assets/emoji/relay.html");
  const groups = {};
  all.forEach((f) => { const k = f.includes("/") ? f.split("/")[0] + "/" : f; (groups[k] || (groups[k] = [])).push(f); });
  const pick = new Set();
  let seed = 20261222; const rnd = () => (seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648;
  Object.keys(groups).sort().forEach((k) => {
    const g = groups[k].sort(); if (g.length === 1) { pick.add(g[0]); return; }
    if (g.includes(k + "index.html")) pick.add(k + "index.html");
    const pages = g.filter((f) => f !== k + "index.html"); if (!pages.length) return;
    pick.add(pages[0]);
    pick.add(pages.reduce((m, f) => (fs.statSync(path.join(ROOT, f)).size > fs.statSync(path.join(ROOT, m)).size ? f : m)));
    pick.add(pages[Math.floor(rnd() * pages.length)]);
  });
  return [...pick].map((f) => "/" + f.replace(/(^|\/)index\.html$/, "$1"));
}

async function serve(ctx) {
  // a beacon sent as a page closes (visit counts, page speed) can leave after the page's routes are gone, and would count
  // a test visit on the live site: beacons here go nowhere and report success
  await ctx.addInitScript(() => { try { Object.defineProperty(navigator, "sendBeacon", { value: () => true, configurable: true }); } catch (e) {} });
  // nothing reaches the network: other sites are refused, and an address of ours that no route below serves gets a 404
  // (registered first, so it runs last, after every route below has passed the request on)
  await ctx.route((u) => !/^(data|blob|about):/.test(u.href), (r) => fx.DATA.test(r.request().url()) ? r.fallback()   // the pack's own route (fixture.cjs) answers
    : /^https:\/\/(maplefm\.gg|api\.maplefm\.gg|raw\.githubusercontent\.com)\//.test(r.request().url())
    ? r.fulfill({ status: 404, headers: { "access-control-allow-origin": "*" }, body: "" }) : r.abort());
  await ctx.route(/^https:\/\/api\.maplefm\.gg\/(hit|me)(\/|\?|$)/, (r) => fx.DATA.test(r.request().url()) ? r.fallback() : r.fulfill({ status: r.request().url().includes("/hit") ? 204 : 401, headers: { "access-control-allow-origin": "*" }, body: "" }));
  // market data the pack holds comes from the pack. Data the pack doesn't hold: the site's own files from this checkout,
  // anything else answers 404, so a page shows its no-data state (a sweep looks at layout, not at prices)
  const ix = fx.mode === "replay" ? fx.load(fx.pack) : { entries: {} };
  await ctx.route((u) => fx.DATA.test(u.href), (r) => {
    // the site's own files in this checkout come first: a pack recorded earlier can hold an older shape of them
    const u = r.request().url(), x = new URL(u), f = path.join(ROOT, decodeURIComponent(x.pathname));
    if (x.hostname === "maplefm.gg" && fs.existsSync(f) && fs.statSync(f).isFile()) return r.fulfill({ status: 200, contentType: MIME[path.extname(f)] || "application/octet-stream", body: fs.readFileSync(f) });
    if (ix.entries[fx.norm(u)]) return r.fallback();
    return r.fulfill({ status: 404, headers: { "access-control-allow-origin": "*" }, body: "" });
  });
  await ctx.route(/\/live\/data\/icons\//, (r) => r.fulfill({ status: 404, headers: { "access-control-allow-origin": "*" }, body: "" }));   // icon crops: not in the pack; the board copes without them
  await ctx.route(/^https:\/\/maplefm\.gg\//, (r) => {
    const u = r.request().url();
    if (fx.mode === "replay" && fx.DATA.test(u)) return r.fallback();   // market data: the recorded pack answers
    let f = path.join(ROOT, decodeURIComponent(new URL(u).pathname));
    if (f.endsWith(path.sep)) f += "index.html"; else if (!path.extname(f) && fs.existsSync(f + "/index.html")) f += "/index.html";
    return fs.existsSync(f) && fs.statSync(f).isFile() ? r.fulfill({ status: 200, contentType: MIME[path.extname(f)] || "application/octet-stream", body: fs.readFileSync(f) })
      : r.fulfill({ status: 404, contentType: "text/html", body: fs.readFileSync(path.join(ROOT, "404.html")) });
  });
}

// everything measured inside the page, in one pass; the page is scrolled a screen at a time so lazy parts draw
async function measure(p, size) {
  return p.evaluate(async (size) => {
    const vw = document.documentElement.clientWidth, sel = (e) => { let s = e.tagName.toLowerCase(); if (e.id) return s + "#" + e.id; const c = [...e.classList].slice(0, 2).join("."); return c ? s + "." + c : s; };
    const path = (e) => { const a = []; for (let x = e; x && x !== document.body && a.length < 4; x = x.parentElement) a.unshift(sel(x)); return a.join(" > "); };
    // checkVisibility also leaves out what a closed <details> hides: its content keeps a box but is not drawn
    const shown = (e) => { const r = e.getBoundingClientRect(), s = getComputedStyle(e); return r.width > 0 && r.height > 0 && s.visibility !== "hidden" && s.display !== "none" && +s.opacity > 0.05
      && (!e.checkVisibility || e.checkVisibility({ contentVisibilityAuto: true, opacityProperty: true, visibilityProperty: true })) && !(e.closest("details:not([open])") && !e.closest("summary")); };
    const out = { overflow: [], offscreen: [], covered: [], images: [] };
    // 1. the page is wider than the screen: name the elements that stick out (outermost only). Something inside a box of
    // its own that scrolls or clips sideways (a row of chips with an arrow) is not what makes the page wide.
    const inScroll = (e) => { for (let x = e.parentElement; x && x !== document.body; x = x.parentElement) if (/(auto|scroll|hidden|clip)/.test(getComputedStyle(x).overflowX)) return true; return false; };
    if (document.documentElement.scrollWidth > vw + 1) {
      const wide = [...document.body.querySelectorAll("*")].filter((e) => { const r = e.getBoundingClientRect(); return shown(e) && r.right > vw + 1 && r.left < vw && !inScroll(e); });
      out.overflow = wide.filter((e) => !wide.includes(e.parentElement)).slice(0, 5).map((e) => path(e) + " (" + Math.round(e.getBoundingClientRect().right - vw) + " px)");
      if (!out.overflow.length) out.overflow = ["page " + (document.documentElement.scrollWidth - vw) + " px wider than the screen"];
    }
    // a control inside a box that scrolls or clips (a sideways chip row, a table that scrolls) is judged against that box,
    // and anything a fixed or sticky bar covers at one scroll position is reachable at another: neither is a problem
    const clipBoxes = (e) => { const a = []; for (let x = e.parentElement; x && x !== document.documentElement; x = x.parentElement) { const s = getComputedStyle(x); if (/(auto|scroll|hidden|clip)/.test(s.overflowX + s.overflowY)) a.push(x); } return a; };
    const inside = (r, b) => { const q = b.getBoundingClientRect(); return r.left + r.width / 2 >= q.left && r.left + r.width / 2 <= q.right && r.top + r.height / 2 >= q.top && r.top + r.height / 2 <= q.bottom; };
    const pinned = (e) => { for (let x = e; x && x !== document.documentElement; x = x.parentElement) { const ps = getComputedStyle(x).position; if (ps === "fixed" || ps === "sticky") return true; } return false; };
    const H = innerHeight, steps = Math.min(8, Math.ceil(document.documentElement.scrollHeight / H)), seen = new Set();
    const ACT = "a[href], button, input:not([type=hidden]), select, textarea, summary, [role=button], [role=tab], [role=link], [tabindex]:not([tabindex='-1'])";
    for (let i = 0; i < steps; i++) {
      scrollTo({ top: i * H, behavior: "instant" }); await new Promise((r) => setTimeout(r, 150));
      for (const e of document.querySelectorAll(ACT)) {
        if (seen.has(e) || !shown(e)) continue; const r = e.getBoundingClientRect();
        if (r.bottom < 0 || r.top > H) continue;
        const boxes = clipBoxes(e); if (boxes.some((b) => !inside(r, b))) continue;   // scrolled out of its own box for now
        seen.add(e);
        // 2. a control pushed partly off the side of the screen, with no sideways-scrolling box to bring it back
        if ((r.left < -1 || r.right > vw + 1) && !boxes.some((b) => /(auto|scroll)/.test(getComputedStyle(b).overflowX))) { out.offscreen.push(path(e)); continue; }
        // 3. a control whose middle is covered by something else (another control, a bar, a box), so a tap there misses
        const x = Math.min(vw - 1, Math.max(0, r.left + r.width / 2)), y = Math.min(H - 1, Math.max(0, r.top + r.height / 2)), hit = document.elementFromPoint(x, y);
        if (hit && hit !== e && !e.contains(hit) && !hit.contains(e) && !pinned(hit) && !(e.labels && [...e.labels].some((l) => l.contains(hit)))) out.covered.push(path(e) + " under " + path(hit));
      }
    }
    // 4. pictures from this site that did not load (pictures from other sites are not fetched in this check)
    for (const im of document.images) {
      if (!im.complete || !im.currentSrc) continue; let u; try { u = new URL(im.currentSrc); } catch (e) { continue; }
      if (u.hostname === "maplefm.gg" && im.naturalWidth === 0) out.images.push(u.pathname);
    }
    scrollTo({ top: 0, behavior: "instant" });
    return out;
  }, size);
}

async function sweep(list, sizes, axeSrc) {
  const browser = fx.attach(await pw.chromium.launch()), res = [], problems = {};
  const add = (check, page, size, what) => { const k = [check, page, size, what].join(" | "); problems[k] = true; };
  for (const size of sizes) {
    const ctx = await browser.newContext(Object.assign({ colorScheme: "light", reducedMotion: "reduce" }, SIZES[size])); await serve(ctx);
    for (const pg of list) {
      const p = await ctx.newPage(), errs = [], got = [], sized = [];
      // files still on their way: the count is read only once every file asked for is in
      // every picture the page ever marks to load lazily, also one it removes again (a picture whose host the replay cannot
      // answer takes itself out of the page on error, sooner or later depending on timing)
      if (size === "phone") await p.addInitScript(() => { const seen = (window.__lazySeen = new Set()), eager = (window.__eagerSeen = new Set());
        const look = (n) => { if (n.tagName === "IMG") { const u = n.currentSrc || n.src; if (u) (n.loading === "lazy" ? seen : eager).add(u); } if (n.querySelectorAll) n.querySelectorAll("img").forEach(look); };
        new MutationObserver((ms) => ms.forEach((m) => { if (m.type === "attributes") look(m.target); else m.addedNodes.forEach(look); })).observe(document, { childList: true, subtree: true, attributes: true, attributeFilter: ["src", "loading"] }); });
      let open = 0; p.on("request", () => open++); p.on("requestfailed", () => open--); p.on("requestfinished", () => open--);
      const settle = async () => { let quiet = 0; for (let t = 0; t < 100 && quiet < 5; t++) { await p.waitForTimeout(100); quiet = open > 0 ? 0 : quiet + 1; } };
      if (size === "phone") p.on("requestfinished", (rq) => sized.push(rq.sizes().then((z) => { const t = rq.resourceType();
        got.push({ url: rq.url(), k: t === "script" ? "script" : t === "stylesheet" ? "stylesheet" : t === "image" ? "image" : t === "fetch" || t === "xhr" ? "data" : null, n: z.responseBodySize }); }).catch(() => {})));
      // a script that fails only because another site was refused here (a CDN, a font) is not the page's fault
      p.on("pageerror", (e) => { const m = String(e.message).split("\n")[0]; if (!/https?:\/\/(?!maplefm\.gg|api\.maplefm\.gg|raw\.githubusercontent\.com)[^\s'"]+.*(failed to load|Failed to fetch|NetworkError)/i.test(m)) errs.push(m.slice(0, 160)); });
      let r = { page: pg, size }; const t0 = Date.now();
      try {
        const resp = await p.goto("https://maplefm.gg" + pg, { waitUntil: "load", timeout: 45000 });
        r.status = resp ? resp.status() : 0;
        await p.waitForLoadState("networkidle", { timeout: 3000 }).catch(() => {});
        await p.waitForTimeout(500);
        // the weight counted is what the page always costs to open: everything it loads before the scroll below, less the
        // pictures it marks to load lazily. Whether the browser starts those early depends on where they sit when it looks,
        // which moves as the page fills in: the same page weighed 3 KB of pictures on one run and 23 KB on the next
        // the lazy pictures are still counted, by how many the page marks and by their files' sizes in this checkout
        // (lazybytes), so a page that gains many, or one whose lazy picture grows, is caught, at the top of the page or further down
        let opening = null;
        if (size === "phone") { await settle(); await Promise.all(sized);
          const lazy = new Set(await p.evaluate(() => { const e = new Set(window.__eagerSeen || []), l = new Set(window.__lazySeen || []);
            document.querySelectorAll("img").forEach((i) => (i.loading === "lazy" ? l : e).add(i.currentSrc || i.src)); return [...l].filter((u) => u && !e.has(u)); }));
          opening = { requests: 0, script: 0, stylesheet: 0, image: 0, data: 0, lazy: lazy.size, lazybytes: [...lazy].reduce((a, u) => a + ownBytes(u), 0) }; got.filter((g) => !(g.k === "image" && lazy.has(g.url))).forEach((g) => { opening.requests++; if (g.k) opening[g.k] += g.n; }); }
        Object.assign(r, await measure(p, size));
        if (size === "phone") { const w = Object.assign(opening, { elements: await p.evaluate(() => document.getElementsByTagName("*").length) }); r.load = w;
          const b = BUDGETS[budgetFor(pg)]; if (b) LOAD.forEach((k) => { if (b[k] != null && w[k] > b[k]) add("over its load budget", pg, size, k); }); }
        if (axeSrc && AXE_SIZES.has(size)) {
          await p.addScriptTag({ content: axeSrc });
          r.axe = await p.evaluate(async () => { const a = await window.axe.run(document, { runOnly: { type: "tag", values: ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"] }, resultTypes: ["violations"] });
            return a.violations.filter((v) => v.impact === "serious" || v.impact === "critical").map((v) => ({ id: v.id, impact: v.impact, n: v.nodes.length, eg: v.nodes.slice(0, 2).map((x) => x.target.join(" ")) })); });
        }
      } catch (e) { r.crash = String(e.message).split("\n")[0].slice(0, 200); }
      r.errors = errs;
      if (r.status && r.status !== 200) add("page answers 404", pg, size, String(r.status));
      if (r.crash) add("page did not load", pg, size, r.crash);
      (r.overflow || []).forEach((w) => add("wider than the screen", pg, size, w.replace(/ \(\d+ px\)$/, "")));
      (r.offscreen || []).forEach((w) => add("control off the side of the screen", pg, size, w));
      (r.covered || []).forEach((w) => add("control covered by another element", pg, size, w));
      (r.images || []).forEach((w) => add("picture does not load", pg, size, w));
      errs.forEach((w) => add("script error", pg, size, w));
      (r.axe || []).forEach((v) => add("accessibility " + v.impact, pg, size, v.id));
      r.ms = Date.now() - t0; if (process.env.VERBOSE) console.log(`  ${size} ${pg} ${r.ms} ms`);
      res.push(r); await p.close();
    }
    await ctx.close();
  }
  await browser.close();
  return { problems, res };
}

// Self-test: tests/sitesweep-plants/ holds a clean page and one page per kind of problem. The clean page must pass at
// every size; each planted page must be caught by the check named for it, at phone size. A crash never counts as a catch.
async function selftest(axeSrc) {
  const D = "/tests/sitesweep-plants/", want = { wide: "wider than the screen", offside: "control off the side of the screen", covered: "control covered by another element",
    picture: "picture does not load", error: "script error", noname: "accessibility critical", heavy: "over its load budget", lazy: "over its load budget",
    lazytop: "over its load budget", lazybig: "over its load budget" };
  if (!axeSrc) delete want.noname;
  BUDGETS.tests = { requests: 20, script: 20000, stylesheet: 20000, image: 50000, data: 1000, elements: 400, lazy: 20, lazybytes: 50000 };   // the plants' own kind (/tests/...)
  let fails = 0; const ok = (n, c, note) => { fails += !c; console.log((c ? "ok   " : "FAIL ") + n + (c ? "" : " | " + note)); };
  const clean = await sweep([D + "clean.html"], Object.keys(SIZES), axeSrc);
  ok("the clean page passes at every size (sideways row, sticky header, labelled field, picture)", !Object.keys(clean.problems).length, Object.keys(clean.problems).join("; "));
  const planted = await sweep(Object.keys(want).map((k) => D + k + ".html"), ["phone"], axeSrc);
  for (const [k, check] of Object.entries(want)) {
    const r = planted.res.find((x) => x.page === D + k + ".html") || {}, hits = Object.keys(planted.problems).filter((x) => x.split(" | ")[1] === D + k + ".html");
    const field = { heavy: "elements", lazy: "lazy", lazytop: "lazybytes", lazybig: "lazybytes" }[k];   // each weight plant is caught by its own figure
    ok("caught: " + k + " (" + check + (field ? ", " + field : "") + ")", !r.crash && hits.some((x) => x.startsWith(check + " | ") && (!field || x.endsWith(" | " + field))), r.crash || hits.join("; ") || "nothing found");
  }
  console.log(fails ? fails + " failed" : "all passed"); process.exit(fails ? 1 : 0);
}

module.exports = { serve, measure, pages, SIZES };
if (require.main === module) (async () => {
  const axeSrc = process.env.AXE === "0" ? null : (() => { try { return fs.readFileSync(require.resolve("axe-core/axe.min.js"), "utf8"); } catch (e) { return null; } })();
  if (process.env.AXE !== "0" && !axeSrc) { console.log("FAIL axe-core is not installed (npm i --no-save axe-core@4.14.1), or set AXE=0"); process.exit(1); }
  if (process.argv.includes("--selftest")) return selftest(axeSrc);
  if (process.argv.includes("--budgets")) {
    // the day's sample changes as pages are added, so for the big kinds the limit also comes from their heaviest pages:
    // the five with the most pictures, the five largest files and the five with the most picture bytes of each (pictures drive
    // requests and picture bytes, size drives elements)
    const heavy = [];
    ["item", "monster", "quest"].forEach((k) => {
      const fl = cp.execFileSync("git", ["-C", ROOT, "ls-files", k + "/*/index.html"], { encoding: "utf8" }).split("\n").filter(Boolean);
      // picture bytes: the site's own pictures this page shows, as files in this checkout (other sites' pictures stand in blank)
      const info = fl.map((f) => { const t = fs.readFileSync(path.join(ROOT, f), "utf8"), srcs = [...t.matchAll(/<img\b[^>]*\ssrc="([^"]+)"/g)].map((m) => m[1]);
        return { f, img: (t.match(/<img\b/g) || []).length, size: t.length, pics: srcs.reduce((a, u) => a + ownBytes(u), 0) }; });
      SIZES_BY_PICS.forEach((b) => {
        const mine = info.filter((x) => SIZE_OF(x.img) === b[1] + " pictures"), top = (key) => mine.slice().sort((x, y) => y[key] - x[key] || (x.f < y.f ? -1 : 1)).slice(0, 5).map((x) => x.f);
        new Set([...top("img"), ...top("size"), ...top("pics")]).forEach((f) => heavy.push("/" + f.replace(/index\.html$/, "")));
      });
    });
    const { res } = await sweep([...new Set([...pages(), ...heavy])], ["phone"], null), kinds = {};
    res.filter((r) => r.load).forEach((r) => { const k = budgetFor(r.page), b = kinds[k] || (kinds[k] = {}); LOAD.forEach((x) => { b[x] = Math.max(b[x] || 0, Math.ceil(r.load[x] * 1.2)); }); });
    console.log(JSON.stringify({ about: "Load budgets per kind of page, phone size, recorded market pack (tests/sitesweep.cjs). Each limit is 20% over the largest page of that kind measured when it was set: the sampled pages, and for item, monster and quest pages, which have a limit for each size (by the pictures in the page: under 10, 10 to 19, 20 to 39, 40 or more), also the five with the most pictures, the five largest files and the five with the most picture bytes of each size. Raise one only in a reviewed pull request that says why.", at: new Date().toISOString().slice(0, 10), kinds: Object.fromEntries(Object.entries(kinds).sort()) }, null, 1));
    return;
  }
  if (!KNOWN || typeof KNOWN.problems !== "object") { console.log("FAIL SITESWEEP_KNOWN is not a readable list: " + process.env.SITESWEEP_KNOWN); process.exit(2); }
  const list = pages(), sizes = (process.env.SIZES || Object.keys(SIZES).join(",")).split(",");
  console.log(`${list.length} pages at ${sizes.length} sizes (${sizes.join(", ")}), accessibility ${axeSrc ? "on" : "off"}`);
  const { problems, res } = await sweep(list, sizes, axeSrc);
  // a page that is named after a person (a streamer's page) is listed by the start of its address's sha256, "sha256:" + 12
  // hex, so no real name goes into the test files (tests/fixture-names.py checks them)
  const known = new Set(Object.keys(KNOWN.problems).map(normKey)), now = Object.keys(problems);
  const fresh = now.filter((k) => !known.has(normKey(k))), seen = new Set(now.map(normKey));
  const pageOf = (k) => { const p = k.split(" | ")[1]; return p.startsWith("sha256:") ? list.find((x) => SHA(x) === p) : p; };
  const gone = [...known].filter((k) => !seen.has(k) && list.includes(pageOf(k)) && sizes.includes(k.split(" | ")[2]));
  const byCheck = {}; now.forEach((k) => { const c = k.split(" | ")[0]; byCheck[c] = (byCheck[c] || 0) + 1; });
  fs.writeFileSync(OUT, JSON.stringify({ at: new Date().toISOString(), pages: list, sizes, byCheck, problems: now, fresh, gone, results: res }, null, 1));
  Object.keys(byCheck).sort().forEach((c) => console.log(`  ${c}: ${byCheck[c]}`));
  console.log(`${now.length} problems: ${now.length - fresh.length} already known, ${fresh.length} new; ${gone.length} listed ones no longer happen. Details: ${OUT}`);
  fresh.slice(0, 60).forEach((k) => console.log("FAIL new: " + k));
  gone.forEach((k) => console.log("fixed? " + k + ": take it off the list once a person confirms it"));
  process.exit(fresh.length ? 1 : 0);
})().catch((e) => { console.log("FAIL crashed: " + e.message); process.exit(2); });

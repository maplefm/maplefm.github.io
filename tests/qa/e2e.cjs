// Whole-site end-to-end harness (UX directive section 11, Dec 22 2026, thread 02).
//
// Why a second harness next to tests/qa/site.cjs: the checks before this one (a) drew every picture as a 1x1 blank,
// (b) ran signed out on Chromium only, and (c) never pressed a button and then looked at what the press did. Four
// defects the owner found in minutes of browsing (Sold button, Mega Deals sorting, phone overflow, Heavenpiercer's
// picture) sat in exactly those gaps (dev-cycle-8/02/ux-qa/01-WHY-CHECKS-MISSED.md). This harness:
//   - runs the same checkout on Chromium, WebKit (Safari's engine) or Firefox: QA_ENGINE=chromium|webkit|firefox
//   - serves this checkout's real item pictures (/i/<id>.png) and answers maplestory.io with 404, so a missing icon
//     falls back exactly as it does for a player whose browser can't reach it; QA_ICONS=blank restores the old blank
//   - signs in a synthetic member (made-up name, Club role) and answers the member reads (/me, /data/live, /deals/mega,
//     /gone) from a small in-process fake server, so member screens are drawn and member actions can be pressed.
//     Nothing ever reaches api.maplefm.gg: no real account, no real vote, no real data is touched
//   - every screen size is EMULATION (Playwright's device settings in a desktop browser), never a real device
// Data: the recorded market pack (FIXTURE, default market-a) plus synthetic listings a check adds.
"use strict";
process.env.FIXTURE = process.env.FIXTURE === undefined ? "market-a" : process.env.FIXTURE;
const fs = require("fs"), path = require("path"), pw = require("playwright");
const R = path.resolve(process.env.SITE_ROOT || path.join(__dirname, "..", ".."));
const fixture = require(path.join(R, "tests", "fixture.cjs"));
const ENGINE = process.env.QA_ENGINE || "chromium";
const ICONS = process.env.QA_ICONS || "real";
// SITE_OVERLAY: a folder whose files are served in place of the checkout's (planted faults; the checkout is never edited)
const OVER = process.env.SITE_OVERLAY ? path.resolve(process.env.SITE_OVERLAY) : null;
// Screen sizes. All emulated. "zoom125" is a 390 px phone at 125% browser zoom (the page gets 312 CSS px), which is what
// larger text and zoom do to the layout width. Firefox can't emulate touch or mobile viewports, so there it is the size only.
const VIEWS = {
  desktop: { viewport: { width: 1440, height: 900 } },
  laptop: { viewport: { width: 1280, height: 720 } },
  tablet: { viewport: { width: 820, height: 1180 }, isMobile: true, hasTouch: true },
  "tablet-land": { viewport: { width: 1180, height: 820 }, isMobile: true, hasTouch: true },
  phone: { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true },
  "phone-land": { viewport: { width: 844, height: 390 }, isMobile: true, hasTouch: true },
  narrow: { viewport: { width: 320, height: 640 }, isMobile: true, hasTouch: true },
  zoom125: { viewport: { width: 312, height: 675 }, isMobile: true, hasTouch: true },
};
const TYPES = { html: "text/html", js: "application/javascript", mjs: "application/javascript", css: "text/css", json: "application/json", svg: "image/svg+xml", png: "image/png", gif: "image/gif", jpg: "image/jpeg", webp: "image/webp", ico: "image/x-icon", xml: "application/xml", txt: "text/plain", woff2: "font/woff2" };
const BLANK = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mN89+5dPQAI1gN0rFbCzQAAAABJRU5ErkJggg==", "base64");
const STILL = "*,*::before,*::after{animation-duration:0s!important;animation-delay:0s!important;transition:none!important;caret-color:transparent!important}";
function local(u) {
  let p = decodeURIComponent(new URL(u).pathname); if (p.endsWith("/")) p += "index.html";
  if (OVER) { const o = path.join(OVER, p); if (o.startsWith(OVER) && fs.existsSync(o) && !fs.statSync(o).isDirectory()) return o; }
  let f = path.join(R, p); if (!f.startsWith(R)) return null;
  if (!fs.existsSync(f) && fs.existsSync(f + ".html")) f += ".html";
  if (!fs.existsSync(f) || fs.statSync(f).isDirectory()) { const d = path.join(f, "index.html"); if (fs.existsSync(d)) f = d; else return null; }
  return f;
}
// Items with no game icon get a scanner's crop of the shop window (a 76 px slot picture with its background). The live
// crops are not part of this checkout, so a made-up crop (tests/qa/fixtures/synthetic-crop.png, drawn for this test, no
// game art) stands in for each name in CROPS. The board finds crops by its own spelling key (ocrKey in board.js).
const CROPS = (process.env.QA_CROPS || "Heavenpiercer").split(",").filter(Boolean);
const ocrKey = (s) => String(s).toLowerCase().replace(/ri/g, "n").replace(/rn/g, "m").replace(/vv/g, "w").replace(/[^a-z0-9|]/g, "").replace(/[l1|]/g, "i").replace(/t/g, "f").replace(/[vy]/g, "w").replace(/ww+/g, "w").replace(/0/g, "o").replace(/5/g, "s");
function cropShards() {
  const uri = "data:image/png;base64," + fs.readFileSync(path.join(__dirname, "fixtures", "synthetic-crop.png")).toString("base64"), sh = {};
  for (const n of CROPS) { const k = ocrKey(n); (sh[k.slice(0, 3)] = sh[k.slice(0, 3)] || {})[k] = uri; }
  return sh;
}
const CORS = (req) => ({ "access-control-allow-origin": req.headers().origin || "https://maplefm.gg", "access-control-allow-credentials": "true", "cache-control": "no-store" });
// The fake member server. One per context, so each check starts clean. Records every write the page makes.
function fakeServer(o) {
  const S = { member: !!o.member, writes: [], gone: { need: 2, items: {} }, goneMode: o.gone || "ok", mega: o.mega || [], live: o.live || null };
  S.handle = async (r) => {
    const req = r.request(), u = new URL(req.url()), p = u.pathname, h = CORS(req), json = (st, b) => r.fulfill({ status: st, contentType: "application/json", body: JSON.stringify(b), headers: h });
    if (req.method() === "OPTIONS") return r.fulfill({ status: 204, body: "", headers: Object.assign({ "access-control-allow-methods": "GET,POST", "access-control-allow-headers": "content-type" }, h) });
    if (req.method() === "POST") {
      S.writes.push({ path: p, body: req.postData() });
      if (p === "/gone") {
        if (S.goneMode === "fail") return json(500, { error: "synthetic failure" });
        if (S.goneMode === "offline") return r.abort("failed");
        if (S.goneMode === "slow") await new Promise((ok) => setTimeout(ok, 6000));   // a slow line: the answer comes after 6 s
        try { const k = JSON.parse(req.postData() || "{}").k; const cur = S.gone.items[k] || [0, 0]; S.gone.items[k] = [cur[0] + 1, Math.floor(fixture.now() / 1000)]; } catch (e) {}
        return json(200, { ok: true });
      }
      return json(200, { ok: true });
    }
    if (p === "/me") return json(200, S.member ? { signedIn: true, account: { name: "SynMember", club: true, watchers: [] } } : { signedIn: false });
    if (p === "/me/settings") return json(S.member ? 200 : 401, S.member ? { settings: {}, updated: 0 } : { error: "sign in" });
    if (p === "/public/gone") return json(200, S.gone);
    if (p === "/deals/mega") return S.member ? json(200, { deals: S.mega }) : json(401, { error: "sign in" });
    if (S.live && p === "/data/live") return S.member ? json(200, S.live) : json(401, { error: "sign in" });
    if (S.live && p === "/data/sig") return json(200, { v: 1 });
    if (S.live && p === "/data/snap" && !u.searchParams.get("w")) return r.fulfill({ status: 200, contentType: "application/json", body: "null", headers: h });
    if (S.live && p === "/data/fast") return json(200, { at: fixture.now(), docs: [] });
    return r.fallback();
  };
  return S;
}
async function start() {
  const browser = await pw[ENGINE].launch(); const outside = {}, missing = [], notInPack = new Set();
  // opts: { member, gone: ok|fail|offline, mega: [...], live: bundle, motion }
  async function context(view, opts) {
    opts = opts || {};
    let v = Object.assign({}, VIEWS[view] || VIEWS.desktop);
    if (ENGINE === "firefox") { delete v.isMobile; delete v.hasTouch; }
    const ctx = await browser.newContext(Object.assign({ serviceWorkers: "block", reducedMotion: opts.motion ? "no-preference" : "reduce", locale: "en-US", timezoneId: "America/New_York", deviceScaleFactor: 1 }, v));
    await ctx.route("**/*", (r) => {
      const u = r.request().url(), h = new URL(u).host;
      if (h === "fonts.googleapis.com" || h === "fonts.gstatic.com") return r.fulfill({ status: 200, contentType: "text/css", body: "" });
      if (h === "maplefm.gg" || h === "www.maplefm.gg") {
        const pth = new URL(u).pathname;
        if (ICONS === "blank" && /\.(png|gif|jpe?g|webp)$/.test(pth)) return r.fulfill({ status: 200, contentType: "image/png", body: BLANK });
        const f = local(u); if (!f) { missing.push(pth); return r.fulfill({ status: 404, contentType: "text/html", body: "not found" }); }
        return r.fulfill({ status: 200, contentType: TYPES[path.extname(f).slice(1)] || "application/octet-stream", body: fs.readFileSync(f) });
      }
      if (h === "classicrank.com" || h.endsWith(".classicrank.com")) return r.fulfill({ status: 200, contentType: "application/json", body: '{"data":[]}' });
      // maplestory.io is not reachable here: answer as a failed host would, so the page's own fallback is what's tested
      // maplestory.io stands in as a mirror of this checkout's own icons: /api/MCW/<v>/item/<id>/icon answers i/<id>.png
      // when the site ships it and 404 when not, so an item with no icon anywhere falls back as it does for a player
      if (h === "maplestory.io") { if (ICONS === "blank") return r.fulfill({ status: 200, contentType: "image/png", body: BLANK }); const m = /\/item\/(\d+)\/icon/.exec(new URL(u).pathname), f = m && path.join(R, "i", m[1] + ".png"); return f && fs.existsSync(f) ? r.fulfill({ status: 200, contentType: "image/png", body: fs.readFileSync(f) }) : r.fulfill({ status: 404, body: "" }); }
      if (/\.(png|gif|jpe?g|webp)(\?|$)/.test(u)) return r.fulfill({ status: 200, contentType: "image/png", body: BLANK });
      outside[h] = (outside[h] || 0) + 1; return r.fulfill({ status: 204, body: "" });
    });
    const ix = await fixture.use(ctx);
    if (ix) await ctx.route(fixture.DATA, (r) => {
      const req = r.request(), u = req.url(), k = fixture.norm(u);
      if (ix.entries[k] || req.method() !== "GET") return r.fallback();
      if (/^https:\/\/api\.maplefm\.gg\/(me(\/|$|\?)|earn\/)|[?&]mine=1/.test(u)) return r.fulfill({ status: 401, contentType: "application/json", body: '{"error":"sign in"}', headers: CORS(req) });
      const bare = u.split("?")[0]; if (ix.entries[bare]) { const e = ix.entries[bare]; return r.fulfill({ status: e.status, contentType: e.type, body: e.bytes ? fixture.body(ix, e) : "" }); }
      const x = new URL(u), ic = /\/live\/data\/icons\/(index|[a-z0-9]{1,3})\.json$/.exec(x.pathname);
      if (ic) { const sh = cropShards(); return r.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(ic[1] === "index" ? Object.keys(sh) : sh[ic[1]] || {}) }); }
      if (x.host === "maplefm.gg" && x.pathname.startsWith("/data/")) { const f = local(u); if (f) return r.fulfill({ status: 200, contentType: "application/json", body: fs.readFileSync(f) }); }
      if (x.host === "maplefm.gg" && x.pathname.startsWith("/i/")) { const f = local(u); if (f) return r.fulfill({ status: 200, contentType: TYPES[path.extname(f).slice(1)] || "application/octet-stream", body: fs.readFileSync(f) }); }
      if (x.host === "raw.githubusercontent.com" && /\/live\/data\//.test(x.pathname)) { const f = path.join(R, "data", x.pathname.split("/live/data/")[1]); if (fs.existsSync(f)) return r.fulfill({ status: 200, contentType: "application/json", body: fs.readFileSync(f) });
        // a live data file the pack never recorded and the checkout doesn't hold: the page must cope with a 404 (listed, not hidden)
        notInPack.add(x.pathname.split("/live/data/")[1]); return r.fulfill({ status: 404, contentType: "application/json", body: "{}", headers: CORS(req) }); }
      return r.fallback();
    });
    const S = fakeServer(opts); ctx.fake = S;
    // last registered is tried first: the fake member server answers before the pack
    await ctx.route(/^https:\/\/api\.maplefm\.gg\//, S.handle);
    if (!opts.motion) await ctx.addInitScript({ content: "(" + function (css) { const add = () => { const s = document.createElement("style"); s.textContent = css; (document.head || document.documentElement).appendChild(s); }; if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", add); else add(); } + ")(" + JSON.stringify(STILL) + ")" });
    return ctx;
  }
  async function open(url, view, opts, wait) {
    const ctx = await context(view, opts), p = await ctx.newPage(); p.errs = []; p.fake = ctx.fake;
    p.on("pageerror", (e) => p.errs.push(e.message));
    p.on("console", (m) => { if (m.type() === "error" && !/Failed to load resource|net::ERR|404|status of 40[134]/.test(m.text())) p.errs.push("console: " + m.text().slice(0, 200)); });
    await p.goto("https://maplefm.gg" + url, { waitUntil: "load", timeout: 90000 });
    if (wait) await p.waitForFunction(wait, null, { timeout: 90000 }).catch(() => p.errs.push("not ready: " + String(wait).slice(0, 120)));
    await p.waitForTimeout(800);
    return p;
  }
  return { browser, context, open, outside, missing, notInPack, VIEWS, ENGINE, ICONS };
}
// A synthetic live bundle (the shape /data/live answers): rows are { s seller, i item, p price, q qty, t unix s, r room, c channel, x stats }
function bundle(rows) {
  const ix = fixture.load(fixture.pack), at = ix.at;
  return { "data/inbox.json": [{ at: new Date(at).toISOString(), src: "watcher-shop", who: "Partner", inbox: "e2e-fixture", day: new Date(at).toISOString().slice(0, 10), fast: 1, rows }] };
}
const T = () => Math.floor(fixture.load(fixture.pack).at / 1000);
module.exports = { start, bundle, T, VIEWS, R, local, ENGINE, fixture };

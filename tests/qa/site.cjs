// Shared harness for the quality checks in tests/qa (Cycle 4, thread 01): this checkout's pages, served as
// https://maplefm.gg, on the recorded market pack (tests/fixture.cjs, FIXTURE=market-a by default), with nothing else
// reaching the network. So the same commit gives the same pixels: fixed data, fixed clock, fonts from disk, game icons
// replaced by one neutral square, animations and the text caret switched off.
//   const S = require("./site.cjs"); const { browser, open } = await S.start(); const p = await open("/item/work-gloves/", "phone");
"use strict";
process.env.FIXTURE = process.env.FIXTURE === undefined ? "market-a" : process.env.FIXTURE;
const fs = require("fs"), path = require("path"), pw = require("playwright");
// SITE_ROOT: the checkout whose pages are tested (default: this one); its own tests/fixture.cjs and packs are used
const R = path.resolve(process.env.SITE_ROOT || path.join(__dirname, "..", "..")), fixture = require(path.join(R, "tests", "fixture.cjs"));
const VIEWS = {
  desktop: { viewport: { width: 1440, height: 900 } },
  tablet: { viewport: { width: 820, height: 1180 }, isMobile: true, hasTouch: true, deviceScaleFactor: 1 },
  phone: { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 1, userAgent: "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1" },
  narrow: { viewport: { width: 320, height: 640 }, isMobile: true, hasTouch: true, deviceScaleFactor: 1 },
};
const TYPES = { html: "text/html", js: "application/javascript", mjs: "application/javascript", css: "text/css", json: "application/json", svg: "image/svg+xml", png: "image/png", gif: "image/gif", jpg: "image/jpeg", webp: "image/webp", ico: "image/x-icon", txt: "text/plain", xml: "application/xml", woff2: "font/woff2" };
const FONTS = path.join(__dirname, "..", "..", "proto", "training", "fonts");   // the same Inter and Outfit files Google Fonts serves (OFL)
const BLANK = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mN89+5dPQAI1gN0rFbCzQAAAABJRU5ErkJggg==", "base64");
// QA_MOTION=1 keeps the site's own animations (journeys that wait for a transition to end must not be judged without it)
const STILL = process.env.QA_MOTION ? "*{caret-color:transparent!important}" : "*,*::before,*::after{animation-duration:0s!important;animation-delay:0s!important;transition:none!important;caret-color:transparent!important;scroll-behavior:auto!important}";
// SITE_OVERLAY: a folder whose files take the place of the checkout's (planted faults use it; the checkout is never edited)
const OVER = process.env.SITE_OVERLAY ? path.resolve(process.env.SITE_OVERLAY) : null;
function local(u) {
  let p = decodeURIComponent(new URL(u).pathname); if (p.endsWith("/")) p += "index.html";
  if (OVER) { const o = path.join(OVER, p); if (o.startsWith(OVER) && fs.existsSync(o) && !fs.statSync(o).isDirectory()) return o; }
  let f = path.join(R, p); if (!f.startsWith(R)) return null;
  if (!fs.existsSync(f) && fs.existsSync(f + ".html")) f += ".html";
  if (!fs.existsSync(f) || fs.statSync(f).isDirectory()) { const d = path.join(f, "index.html"); if (fs.existsSync(d)) f = d; else return null; }
  return f;
}
async function start(opts) {
  opts = opts || {};
  // ENGINE=webkit|firefox: Safari's and Firefox's engines
  const engine = process.env.ENGINE || "chromium", browser = await pw[engine].launch(); const outside = {}, missing = [], notInPack = new Set();
  async function context(view) {
    const ctx = await browser.newContext(Object.assign({ serviceWorkers: "block", reducedMotion: process.env.QA_MOTION ? "no-preference" : "reduce", locale: "en-US", timezoneId: "America/New_York" }, VIEWS[view] || VIEWS.desktop, engine === "firefox" ? { isMobile: undefined, hasTouch: false } : {}));   // Firefox has no phone emulation
    // order matters: Playwright tries the last route first, so the catch-all goes in before the fixture's data routes
    await ctx.route("**/*", (r) => {
      const u = r.request().url(), h = new URL(u).host;
      if (/^blob:/.test(u)) return r.continue();   // the page's own background worker: Safari's engine asks for it here
      if (h === "fonts.googleapis.com") return r.fulfill({ status: 200, contentType: "text/css", body: "" });
      if (h === "maplefm.gg" || h === "www.maplefm.gg") { const f = local(u); if (!f) { missing.push(new URL(u).pathname); return r.fulfill({ status: 404, contentType: "text/html", body: fs.existsSync(path.join(R, "404.html")) ? fs.readFileSync(path.join(R, "404.html")) : "" }); }
        return r.fulfill({ status: 200, contentType: TYPES[path.extname(f).slice(1)] || "application/octet-stream", body: fs.readFileSync(f) }); }
      if (h === "classicrank.com" || h.endsWith(".classicrank.com")) return r.fulfill({ status: 200, contentType: "application/json", body: '{"data":[]}' });
      if (h === "maplestory.io" || /\.(png|gif|jpe?g|webp)(\?|$)/.test(u)) return r.fulfill({ status: 200, contentType: "image/png", body: BLANK });
      outside[h] = (outside[h] || 0) + 1; return r.fulfill({ status: 204, body: "" });
    });
    const ix = await fixture.use(ctx);
    // after the pack: what it does not hold. A cache-busting query the pack does not know is answered with the recorded
    // file; files under maplefm.gg/data/ the pack never recorded come from this checkout (the same commit, the same bytes).
    // Anything else is the pack's own 404, counted by the fixture as before.
    if (ix) await ctx.route(fixture.DATA, (r) => {
      const u = r.request().url(), k = fixture.norm(u);
      if (ix.entries[k] || r.request().method() !== "GET") return r.fallback();
      // a signed-out visitor: member and Earn reads answer 401, as the Worker does without a session (the pack was
      // recorded signed out, so it never holds them)
      if (/^https:\/\/api\.maplefm\.gg\/(me(\/|$|\?)|earn\/)|[?&]mine=1/.test(u)) { notInPack.add(k); return r.fulfill({ status: 401, contentType: "application/json", body: '{"error":"sign in"}', headers: { "access-control-allow-origin": "https://maplefm.gg", "access-control-allow-credentials": "true" } }); }
      const bare = u.split("?")[0]; if (ix.entries[bare]) { const e = ix.entries[bare]; return r.fulfill({ status: e.status, contentType: e.type, body: e.bytes ? fixture.body(ix, e) : "" }); }
      const h = new URL(u); if (h.host === "maplefm.gg" && h.pathname.startsWith("/data/")) { const f = local(u); if (f) return r.fulfill({ status: 200, contentType: "application/json", body: fs.readFileSync(f) }); }
      if (h.host === "raw.githubusercontent.com" && /\/live\/data\//.test(h.pathname)) { const f = path.join(R, "data", h.pathname.split("/live/data/")[1]); if (fs.existsSync(f) && !/\.(gif|png)$/.test(f)) return r.fulfill({ status: 200, contentType: "application/json", body: fs.readFileSync(f) }); }
      if (h.host === "raw.githubusercontent.com" && !/\.(gif|png|jpe?g|webp)$/.test(h.pathname)) { notInPack.add(k); return r.fulfill({ status: 404, contentType: "application/json", body: "{}" }); }
      return r.fallback();
    });
    await ctx.addInitScript({ content: "(" + function (css, faces) { const add = () => { const s = document.createElement("style"); s.textContent = faces + css; (document.head || document.documentElement).appendChild(s); }; if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", add); else add(); }.toString() + ")(" + JSON.stringify(STILL) + "," + JSON.stringify(fontFaces()) + ")" });
    return ctx;
  }
  async function open(url, view, wait) {
    const ctx = await context(view), p = await ctx.newPage(); p.errs = [];
    p.on("pageerror", (e) => p.errs.push(e.message));
    await p.goto("https://maplefm.gg" + url, { waitUntil: "load", timeout: 60000 });
    if (wait) await p.waitForFunction(wait, null, { timeout: 60000 }).catch(() => { p.errs.push("not ready: " + wait); });
    await p.evaluate(() => document.fonts && document.fonts.ready); await p.waitForTimeout(opts.settle || 1200);
    return p;
  }
  return { browser, context, open, outside, missing, notInPack, VIEWS };
}
let FACES = null;
function fontFaces() {
  if (FACES != null) return FACES;
  const f = (fam, file) => fs.existsSync(path.join(FONTS, file)) ? "@font-face{font-family:'" + fam + "';font-weight:100 900;src:url(data:font/woff2;base64," + fs.readFileSync(path.join(FONTS, file)).toString("base64") + ") format('woff2')}" : "";
  return (FACES = f("Inter", "inter-latin.woff2") + f("Outfit", "outfit-latin.woff2"));
}
module.exports = { start, VIEWS, R, local };

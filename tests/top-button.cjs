// The Top button on a phone never stays on the words (Dec 22 2026). It came back after a scroll up and then stood over the
// text until the reader scrolled down. Now it fades about two seconds after the scrolling stops, comes back at the next
// scroll up, and stays while the keyboard is on it. On a computer it stays where it is, beside the page.
// Offline: everything comes from this checkout. Run: NODE_PATH=$(npm root -g) node tests/top-button.cjs    ROOT=<checkout>
const pw = require("playwright"), fs = require("fs"), path = require("path");
const ROOT = process.env.ROOT || path.join(__dirname, "..");
const MIME = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".json": "application/json", ".png": "image/png", ".svg": "image/svg+xml" };
let bad = 0; const ok = (n, c, note) => { if (!c) bad++; console.log((c ? "ok   " : "FAIL ") + n + (c || note === undefined ? "" : " | " + note)); };
const PHONE = { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true }, DESK = { viewport: { width: 1366, height: 900 } };
async function open(b, dev, url, o = {}) {
  const c = await b.newContext(Object.assign({ serviceWorkers: "block" }, dev, o));
  // pictures from elsewhere answer with a dot: a picture that fails is taken out, and the page would shrink under the scroll
  const DOT = Buffer.from("R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7", "base64");
  await c.route("**/*", (r) => r.request().resourceType() === "image" ? r.fulfill({ contentType: "image/gif", body: DOT }) : r.fulfill({ status: 204, headers: { "access-control-allow-origin": "*" }, body: "" }));
  await c.route(/^https:\/\/maplefm\.gg\//, (r) => { let f = path.join(ROOT, decodeURIComponent(new URL(r.request().url()).pathname)); if (f.endsWith(path.sep)) f += "index.html"; return fs.existsSync(f) && fs.statSync(f).isFile() ? r.fulfill({ contentType: MIME[path.extname(f)] || "text/plain", body: fs.readFileSync(f) }) : r.fulfill({ status: 404, body: "" }); });
  const p = await c.newPage(); p.errs = []; p.on("pageerror", (e) => p.errs.push(e.message));
  await p.goto("https://maplefm.gg" + url); await p.waitForTimeout(700); return p;
}
const wheel = async (p, dy) => { await p.mouse.wheel(0, dy); await p.waitForTimeout(350); };
const seen = (p) => p.evaluate(() => { const t = document.querySelector(".sn-top"); return !!t && !t.hidden && getComputedStyle(t).display !== "none" && +getComputedStyle(t).opacity > 0.05; });
(async () => {
  const b = await pw[process.env.ENGINE || "chromium"].launch();
  const jobs = ["/items/", "/how-it-works.html", "/terms.html", "/map/line-2-area-1/", "/monsters/"].map((u) => async () => {
    const p = await open(b, PHONE, u), tall = await p.evaluate(() => document.documentElement.scrollHeight > innerHeight * 3.2);
    if (!tall) { ok("phone " + u + " is short, no button", !(await seen(p))); await p.context().close(); return; }
    await wheel(p, 2000); ok("phone " + u + " none while reading down", !(await seen(p)));
    await wheel(p, -200); ok("phone " + u + " there after a scroll up", await seen(p));
    await p.waitForTimeout(2600); ok("phone " + u + " gone once the page rests", !(await seen(p)));
    await wheel(p, -60); ok("phone " + u + " back at the next scroll up", await seen(p));
    ok("phone " + u + " no script errors", !p.errs.length, p.errs.join("; ")); await p.context().close();
  });
  jobs.push(async () => {
    const p = await open(b, PHONE, "/items/"); await wheel(p, 3000);
    for (let i = 0; i < 6; i++) { await wheel(p, -120); await p.waitForTimeout(250); } ok("phone: stays while still scrolling up", await seen(p));
    await p.locator(".sn-top").tap(); await p.waitForTimeout(1300); ok("phone: a tap goes to the top", (await p.evaluate(() => scrollY)) < 5); ok("phone: not there at the top", !(await seen(p)));
    await wheel(p, 3000); await wheel(p, -200);
    ok("phone: while it fades it still takes the tap, not a link behind it", await p.evaluate(() => new Promise((done) => { const t = document.querySelector(".sn-top"), t0 = Date.now(); (function look() { if (t.classList.contains("sn-away") && !t.hidden) { const r = t.getBoundingClientRect(); return done(t.contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2))); } if (Date.now() - t0 > 4000) return done(false); requestAnimationFrame(look); })(); })));
    await wheel(p, -120); await p.keyboard.press("Shift"); await p.evaluate(() => document.querySelector(".sn-top").focus({ focusVisible: true })); await p.waitForTimeout(3000);
    ok("phone with a keyboard: stays while the keyboard is on it", await seen(p)); await p.evaluate(() => document.activeElement.blur()); await p.waitForTimeout(2600); ok("phone with a keyboard: goes once it has left", !(await seen(p)));
    await p.context().close();
  }, async () => {
    const p = await open(b, PHONE, "/items/", { reducedMotion: "reduce" }); await wheel(p, 3000); await wheel(p, -200); ok("less motion: there after a scroll up", await seen(p)); await p.waitForTimeout(2300); ok("less motion: gone once the page rests", !(await seen(p))); await p.context().close();
  }, async () => {
    const p = await open(b, DESK, "/items/"); await wheel(p, 4000); ok("computer: there on a long page", await seen(p)); await p.waitForTimeout(2800); ok("computer: stays, it stands beside the page", await seen(p)); await p.context().close();
  });
  await Promise.all(jobs.map((j) => j())); await b.close();
  console.log(bad ? bad + " failed" : "all passed"); process.exit(bad ? 1 : 0);
})();

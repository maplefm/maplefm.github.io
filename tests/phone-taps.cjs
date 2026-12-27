// What a player on a phone gets from a tap (Dec 23 2026):
//   - a place in a deals list, or in an item card, opens its small map where it can be seen, and × closes it
//   - a box for a number opens the number keyboard: every number box says so itself, or an iPhone shows letters
// "The map is on the page" is not enough: it once opened below the screen. So each check asks what is at that point.
// Recorded market, a made-up member and made-up deals.
//
// Run: NODE_PATH=$(npm root -g) node tests/phone-taps.cjs [size,size]     ENGINE=webkit|firefox   ROOT=<checkout>
process.env.FIXTURE = process.env.FIXTURE || "market-a";
const pw = require("playwright"), fs = require("fs"), path = require("path"), ROOT = path.resolve(process.env.ROOT || path.join(__dirname, "..")), FX = require("./fixture.cjs"), ENG = process.env.ENGINE || "chromium";
const SIZES = { phone: [390, 664], side: [844, 390], wide: [669, 835], desk: [1366, 768] };
const MIME = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".json": "application/json", ".png": "image/png", ".svg": "image/svg+xml", ".woff2": "font/woff2" }, cors = { "access-control-allow-origin": "https://maplefm.gg", "access-control-allow-credentials": "true" };
const J = (r, j) => r.fulfill({ status: 200, headers: cors, contentType: "application/json", body: JSON.stringify(j) });
let bad = 0, n = 0; const ok = (s, t, c, note) => { n++; if (!c) bad++; console.log((c ? "ok   " : "FAIL ") + ENG + " " + s + ": " + t + (c || note === undefined ? "" : " | " + JSON.stringify(note).slice(0, 400))); };

async function open(b, s) {
  const [w, h] = SIZES[s], touch = s !== "desk", c = await b.newContext(Object.assign({ viewport: { width: w, height: h }, hasTouch: touch, serviceWorkers: "block" }, ENG === "firefox" ? {} : { isMobile: touch }));
  c.deals = [];
  await c.route(/^https:\/\/maplefm\.gg\//, (r) => { let f = path.join(ROOT, decodeURIComponent(new URL(r.request().url()).pathname)); if (f.endsWith(path.sep)) f += "index.html"; return fs.existsSync(f) && fs.statSync(f).isFile() ? r.fulfill({ status: 200, contentType: MIME[path.extname(f)] || "application/octet-stream", body: fs.readFileSync(f) }) : r.fulfill({ status: 404, body: "" }); });
  await FX.use(c, {});
  await c.route(/\/data\/(live\.)?(sig|live)(\?|$)/, (r) => r.fulfill({ status: 404, headers: { "access-control-allow-origin": "*" }, body: "" }));
  await c.route(/\/live\/data\/icons\/index\.json/, (r) => J(r, []));
  await c.route(/^https:\/\/api\.maplefm\.gg\/deals\/mega/, (r) => J(r, { world: "Windia", deals: c.deals }));
  await c.route(/^https:\/\/api\.maplefm\.gg\/me$/, (r) => J(r, { signedIn: true, account: { id: "900000000000000002", name: "sample", club: true, watchers: [] } }));
  await c.route(/^https:\/\/api\.maplefm\.gg\/me\/settings/, (r) => J(r, { settings: {}, updated: 0 }));
  await c.route(/^https:\/\/([a-z.]*\.)?classicrank\.com\//, (r) => J(r, { data: [] }));
  await c.route(/^https:\/\/maplefm\.gg\/data\/(fmrooms\.json|fmmini\/)/, (r) => { const f = path.join(ROOT, new URL(r.request().url()).pathname); return fs.existsSync(f) ? r.fulfill({ status: 200, contentType: MIME[path.extname(f)], body: fs.readFileSync(f) }) : r.fulfill({ status: 404, body: "" }); });
  await c.addInitScript(() => { if (location.protocol === "https:" && !localStorage.getItem("fm-watch")) localStorage.setItem("fm-watch", JSON.stringify({ "Red Potion": { t: 1 } })); });
  const p = await c.newPage(); p.errs = []; p.on("pageerror", (e) => p.errs.push(e.message));
  await p.goto("https://maplefm.gg/", { waitUntil: "domcontentloaded" });
  await p.waitForFunction(() => window.fmD && fmD() && fmD().snap && document.querySelector("#rows tr"), null, { timeout: 60000 }); await p.waitForTimeout(400);
  c.deals = await p.evaluate(() => { const at = Math.floor(Date.now() / 1000), out = []; for (const i of fmD().list) { if (i.equip || !i.typ || !i.buy || out.length > 23) continue; const x = i.buy.find((l) => l.c && /^FM\d/.test(l.r || "") && l.s); if (x) out.push({ t: at - 60 * (out.length + 1), item: i.item, s: x.s, p: Math.round(i.typ * .6), q: 1, where: x.r + " ch" + x.c, flip: Math.round(i.typ * .35), off: .4, typ: i.typ, roll: "" }); } return out; });
  return p;
}
const press = (l, s) => s === "desk" ? l.click() : l.tap();
// the place on screen nearest the middle, pressed; then what a person would see
async function place(p, s, inside, nth) {
  const i = nth !== undefined ? nth : await p.evaluate((box) => { const mid = innerHeight / 2, L = [...document.querySelectorAll(".pin")]; let best = -1, d = 1e9; L.forEach((e, k) => { if (!e.closest(box)) return; const r = e.getBoundingClientRect(), y = Math.abs(r.top - mid); if (!r.width || r.top < 0 || r.bottom > innerHeight || r.right > innerWidth) return; const t = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2); if (e.contains(t) && y < d) { d = y; best = k; } }); return best; }, inside);
  if (i < 0) return { none: true };
  await press(p.locator(".pin").nth(i), s); await p.waitForTimeout(600);
  return p.evaluate(() => { const o = document.querySelector(".pinpop"); if (!o) return { map: false }; const r = o.getBoundingClientRect(), at = [[.5, .15], [.5, .5], [.1, .9], [.9, .9]].map(([x, y]) => { const e = document.elementFromPoint(r.left + r.width * x, r.top + r.height * y); return !!e && o.contains(e); }), im = o.querySelector("img"); return { map: true, whole: r.top >= 0 && r.left >= 0 && r.bottom <= innerHeight + 1 && r.right <= innerWidth + 1, seen: at.every(Boolean), box: [r.left | 0, r.top | 0, r.right | 0, r.bottom | 0], screen: [innerWidth, innerHeight], picture: im ? im.complete && im.naturalWidth > 0 : null }; });
}
async function shut(p, s) { if (s === "desk") await p.mouse.move(2, 2); else { const x = p.locator(".pinpop .ppx:visible"); if (await x.count()) await x.tap({ timeout: 3000 }).catch(() => {}); else await p.evaluate(() => document.body.click()); } await p.waitForTimeout(200); return p.evaluate(() => !document.querySelector(".pinpop")); }

async function run(b, s) {
  const p = await open(b, s);
  await p.evaluate(() => { document.querySelector("#tab-mega").click(); }); await p.waitForSelector("#mega-rows .pin", { state: "attached", timeout: 20000 }); await p.waitForTimeout(500);
  for (const down of [0, 1]) {
    await p.evaluate((d) => { const L = [...document.querySelectorAll("#mega-rows .pin")], e = L[d ? Math.min(L.length - 1, 14) : 1]; e.scrollIntoView({ block: "center" }); }, down); await p.waitForTimeout(400);
    const r = await place(p, s, "#mega-rows"), t = down ? "further down the list" : "at the top of the list";
    ok(s, "deals, " + t + ": a place opens its map, whole and in view", r.map && r.whole && r.seen, r);
    ok(s, "deals, " + t + ": the map closes again", await shut(p, s));
  }
  // the same in an item card, where the map always worked
  await p.evaluate(() => { const i = fmD().list.find((x) => !x.equip && (x.buy || []).filter((l) => l.c && /^FM\d/.test(l.r || "")).length > 4); location.hash = "#item=" + encodeURIComponent(i.item); }); await p.waitForSelector("#side .pin", { timeout: 20000 }); await p.waitForTimeout(900);
  await p.evaluate(() => document.querySelector("#side .pin").scrollIntoView({ block: "center" })); await p.waitForTimeout(300);
  const c = await place(p, s, "#side"); ok(s, "item card: a place opens its map, whole and in view", c.map && c.whole && c.seen, c);
  ok(s, "item card: the map closes again", await shut(p, s));
  // every place on the card's first screen: the top ones have the search over them, the last ones the end of the screen under them
  const hid = [], N = await p.evaluate(() => [...document.querySelectorAll(".pin")].map((e, k) => [e, k]).filter(([e]) => { const r = e.getBoundingClientRect(), t = e.closest("#side") && document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2), low = document.elementFromPoint(r.left + r.width / 2, r.bottom + 2); return t && e.contains(t) && low && e.closest("#side").contains(low); }).map((x) => x[1]).slice(0, 12));   // whole ones: a place cut off by the window's edge is scrolled into view by the press, which closes its map
  for (const k of N) { const r = await place(p, s, "#side", k); if (!(r.map && r.whole && r.seen)) hid.push([k, r]); await shut(p, s); }
  ok(s, "item card: so does every other place on the screen (" + N.length + ")", N.length > 1 && !hid.length, hid);
  // number boxes, open or not: the ones made by the page's scripts too
  for (const u of ["/", "/map.html", "/quests.html"]) {   // the other two pages need no market for this, and the recording holds none for them
    if (u === "/map.html") { await p.goto("about:blank"); await p.context().route(/^https:\/\/(raw\.githubusercontent\.com|api\.maplefm\.gg|maplefm\.gg\/data)\//, (r) => r.fulfill({ status: 404, headers: cors, body: "" })); }
    if (u !== "/") { await p.goto("https://maplefm.gg" + u, { waitUntil: "domcontentloaded" }); await p.waitForTimeout(500); }
    const L = await p.evaluate(() => [...document.querySelectorAll('input[type="number"]')].map((i) => [i.id || i.getAttribute("aria-label"), i.inputMode])), no = L.filter((x) => !/^(numeric|decimal)$/.test(x[1]));
    ok(s, u + " every number box (" + L.length + ") asks for the number keyboard", !no.length, no);
    // an iPhone zooms the whole page in when a box with words under 16 px is tapped, and stays there
    if (u === "/") { const Z = await p.evaluate(() => matchMedia("(pointer: coarse)").matches ? [...document.querySelectorAll('select, textarea, input:not([type="checkbox"], [type="radio"], [type="range"])')].map((e) => [e.id || e.getAttribute("aria-label") || e.className, parseFloat(getComputedStyle(e).fontSize)]) : null), z = Z && Z.filter((x) => x[1] < 16); if (Z) ok(s, "no box's words are under 16 px, so the page never zooms in on a tap (" + Z.length + ")", Z.length > 10 && !z.length, z); }
    // a price can be 15m, and an iPhone's number keyboard has no letters
    if (u === "/") ok(s, "the smallest profit takes K and M: the full keyboard", await p.evaluate(() => document.querySelector("#m-minprof").inputMode) === "text");
    // so can the price of an alert: its box is made for each watched item, and what is typed there must be kept
    if (u === "/") {
      await p.evaluate(() => document.querySelector("#tab-pos").click()); await p.waitForSelector("#watch-rows .under-in", { timeout: 10000 }).catch(() => {});
      const W = await p.evaluate(() => { const i = document.querySelector("#watch-rows .under-in"); if (!i) return null; const mode = i.inputMode, type = i.type; i.value = "1.5m"; i.dispatchEvent(new Event("change", { bubbles: true })); return { mode, type, kept: JSON.parse(localStorage.getItem("fm-watch"))["Red Potion"].under }; });
      ok(s, "an alert's price takes K and M: the full keyboard, and 1.5m is kept", !!W && W.mode === "text" && W.type === "text" && W.kept === 1500000, W);
    }
    // a percent can be 2.5: only "decimal" has the point key on an iPhone
    if (u === "/") { const P = L.filter((x) => /^(pf-fee|watch-th|fast-pct)$/.test(x[0])); ok(s, "percent boxes keep the point key", P.length === 3 && P.every((x) => x[1] === "decimal"), P); }
  }
  ok(s, "no script errors", !p.errs.length, p.errs); await p.context().close();
}
(async () => {
  const b = await pw[ENG].launch(process.env.PW_EXE ? { executablePath: process.env.PW_EXE } : {});
  for (const s of (process.argv[2] || "phone,side,wide,desk").split(",")) await run(b, s);
  await b.close(); console.log(bad ? bad + " of " + n + " checks failed" : "all " + n + " ok"); process.exit(bad ? 1 : process.exitCode || 0);
})();

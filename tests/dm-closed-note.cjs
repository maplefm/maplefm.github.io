// The note for a member whose Discord turned our last message away (Dec 25 2026). It stood in the Mega Deals tab only, which
// somebody with just the daily watchlist message or stat alerts never opens. It also stands above the open watchlist and in
// the stat alert window, only when the server says so (dmClosed), and only the page of a member with that message asks. It asks
// before the watchlist is opened, so the list doesn't jump under a finger. It goes once a message got through.
// Recorded market, a made-up member.
//
// Run: NODE_PATH=$(npm root -g) node tests/dm-closed-note.cjs [size,size]     ENGINE=webkit|firefox   ROOT=<checkout>
process.env.FIXTURE = process.env.FIXTURE || "market-a";
const pw = require("playwright"), fs = require("fs"), path = require("path"), ROOT = path.resolve(process.env.ROOT || path.join(__dirname, "..")), FX = require("./fixture.cjs"), ENG = process.env.ENGINE || "chromium";
const SIZES = { phone: [390, 664], side: [844, 390], wide: [669, 835], desk: [1366, 768] };
const MIME = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".json": "application/json", ".png": "image/png", ".svg": "image/svg+xml", ".woff2": "font/woff2" }, cors = { "access-control-allow-origin": "https://maplefm.gg", "access-control-allow-credentials": "true" };
const J = (r, j) => r.fulfill({ status: 200, headers: cors, contentType: "application/json", body: JSON.stringify(j) });
let bad = 0, n = 0; const ok = (s, t, c, note) => { n++; if (!c) bad++; console.log((c ? "ok   " : "FAIL ") + ENG + " " + s + ": " + t + (c || note === undefined ? "" : " | " + JSON.stringify(note).slice(0, 400))); };

async function open(b, s, o) {
  const [w, h] = SIZES[s], touch = s !== "desk", c = await b.newContext(Object.assign({ viewport: { width: w, height: h }, hasTouch: touch, serviceWorkers: "block" }, ENG === "firefox" ? {} : { isMobile: touch }));
  await c.route(/^https:\/\/maplefm\.gg\//, (r) => { let f = path.join(ROOT, decodeURIComponent(new URL(r.request().url()).pathname)); if (f.endsWith(path.sep)) f += "index.html"; return fs.existsSync(f) && fs.statSync(f).isFile() ? r.fulfill({ status: 200, contentType: MIME[path.extname(f)] || "application/octet-stream", body: fs.readFileSync(f) }) : r.fulfill({ status: 404, body: "" }); });
  await FX.use(c, {});
  await c.route(/\/data\/(live\.)?(sig|live)(\?|$)/, (r) => r.fulfill({ status: 404, headers: { "access-control-allow-origin": "*" }, body: "" }));
  await c.route(/\/live\/data\/icons\/index\.json/, (r) => J(r, []));
  c.asked = 0;
  await c.route(/^https:\/\/api\.maplefm\.gg\/me\/alerts/, (r) => { c.asked++; return o.fails ? r.fulfill({ status: 500, headers: cors, body: "no" }) : J(r, Object.assign({ allowed: true, max: 25, alerts: [] }, o.answer)); });
  c.megas = 0; await c.route(/^https:\/\/api\.maplefm\.gg\/deals\/mega/, (r) => { c.megas++; const t = Math.floor(Date.now() / 1000); return J(r, Object.assign({ world: "Windia", total: 1, deals: [{ t: t - 60, item: "Work Gloves", s: "SampleSeller", p: 9e6, q: 1, where: "FM2 ch12", flip: 2e6, off: 0.3, typ: 13e6, roll: "" }] }, o.mega || {})); });
  await c.addInitScript((d) => { try { localStorage.setItem("fm-digest", JSON.stringify(d)); localStorage.setItem("fm-watch", JSON.stringify({ "Work Gloves": { t: 1 }, "Emerald Earrings": { t: 1 }, "Pan Lid": { t: 1 } })); } catch (e) {} }, o.digest);
  await c.route(/^https:\/\/api\.maplefm\.gg\/me$/, (r) => J(r, o.out ? { signedIn: false } : { signedIn: true, account: { id: "900000000000000002", name: "sample", club: true, watchers: [] } }));
  await c.route(/^https:\/\/api\.maplefm\.gg\/me\/settings/, (r) => J(r, { settings: { "fm-digest": o.digest, "fm-watch": { "Work Gloves": { t: 1 }, "Emerald Earrings": { t: 1 }, "Pan Lid": { t: 1 } } }, updated: 0 }));
  await c.route(/^https:\/\/([a-z.]*\.)?classicrank\.com\//, (r) => J(r, { data: [] }));
  await c.route(/^https:\/\/maplefm\.gg\/data\/(fmrooms\.json|fmmini\/)/, (r) => { const f = path.join(ROOT, new URL(r.request().url()).pathname); return fs.existsSync(f) ? r.fulfill({ status: 200, contentType: MIME[path.extname(f)], body: fs.readFileSync(f) }) : r.fulfill({ status: 404, body: "" }); });
  const p = await c.newPage(); p.errs = []; p.on("pageerror", (e) => p.errs.push(e.message));
  await p.goto("https://maplefm.gg/", { waitUntil: "domcontentloaded" });
  await p.waitForFunction(() => window.fmD && fmD() && fmD().snap && document.querySelector("#rows tr"), null, { timeout: 60000 }); await p.waitForTimeout(400);
  return p;
}
const see = (p) => p.evaluate(() => { const n = document.getElementById("watch-shut"), r = n && n.getBoundingClientRect(); return { shown: !!n && !n.hidden && r.height > 0, fits: !n || (r.left >= 0 && r.right <= innerWidth && n.scrollWidth <= n.clientWidth + 1), wide: document.documentElement.scrollWidth <= innerWidth + 1 }; });
const star = async (p) => { await p.evaluate(() => document.getElementById("wonly").click()); await p.waitForTimeout(700); };
const bell = async (p) => { await p.evaluate(() => document.getElementById("walerts").click()); await p.waitForFunction(() => { const d = document.getElementById("alertdlg"); return d && d.open && !/Loading/.test(d.textContent); }, null, { timeout: 15000 }); return p.evaluate(() => { const d = document.getElementById("alertdlg"), n = d.querySelector(".megashut"); return { open: d.open, note: n ? n.innerText : "", shown: !!n && n.getBoundingClientRect().height > 0 && n.scrollWidth <= n.clientWidth + 1 }; }); };

async function run(b, s) {
  let p = await open(b, s, { digest: true, answer: { dmClosed: true } }), c = p.context(), v = await see(p);
  ok(s, "watchlist closed: no note, asked already", !v.shown && c.asked === 1, [v, c.asked]);
  const jump = await p.evaluate(async () => { const y = () => document.querySelector("#prices-view table").getBoundingClientRect().top - document.getElementById("prices-view").getBoundingClientRect().top; document.getElementById("wonly").click(); const a = y(); await new Promise((q) => setTimeout(q, 900)); return [a, y()]; });
  ok(s, "the open list doesn't move afterwards", Math.abs(jump[0] - jump[1]) < 2, jump);
  v = await see(p); ok(s, "turned away: the note stands above the open watchlist", v.shown && v.fits && v.wide, v); ok(s, "asked once", c.asked === 1, c.asked);
  const say = await p.evaluate(() => { const n = document.getElementById("watch-shut"); return [n.textContent, parseFloat(getComputedStyle(n).fontSize)]; }); ok(s, "says what to do, when it goes away, in letters of 13", /Privacy Settings, and allow direct messages\. This note goes away when the next message arrives\.$/.test(say[0]) && say[1] >= 13, say);
  if (process.env.SHOT) await p.screenshot({ path: process.env.SHOT + "-" + s + "-watch.png" });
  let w = await bell(p); ok(s, "and in the stat alert window", w.open && w.shown && /^Your stat alerts can't reach you/.test(w.note), w);
  if (process.env.SHOT) await p.screenshot({ path: process.env.SHOT + "-" + s + "-alerts.png" });
  await p.evaluate(() => document.getElementById("alertdlg").close()); await star(p); v = await see(p); ok(s, "watchlist closed again: the note is gone", !v.shown, v); ok(s, "no script errors", p.errs.length === 0, p.errs); await c.close();
  p = await open(b, s, { digest: true, answer: { signedIn: true, allowed: false, dmClosed: true } }); c = p.context(); await star(p); v = await see(p); ok(s, "a member without Mega Deals sees it too", v.shown && v.fits, v); await c.close();
  p = await open(b, s, { digest: false, answer: { dmClosed: true } }); c = p.context(); w = await bell(p); ok(s, "stat alerts only, no watchlist message: the alert window says it", c.asked === 1 && w.open && w.shown && /^Your stat alerts can't reach you/.test(w.note), [c.asked, w]);
  await p.evaluate(() => document.getElementById("alertdlg").close()); await star(p); v = await see(p); ok(s, "  and nothing about watchlist messages they don't get", !v.shown, v); await c.close();
  // the page stays open while they go to Discord: asked again when they come back, not more than twice a minute
  { const o = { digest: true, answer: { dmClosed: true } }; p = await open(b, s, o); c = p.context(); await star(p);
    const back = async (ms) => { await p.evaluate((m) => { const t = Date.now; Date.now = () => t() + m; document.dispatchEvent(new Event("visibilitychange")); }, ms); await p.waitForTimeout(500); };
    await back(1000); ok(s, "back within seconds: not asked again", c.asked === 1, c.asked);
    await back(60000); v = await see(p); ok(s, "back later, still closed: asked, and the note stays", c.asked === 2 && v.shown, [c.asked, v]);
    await bell(p); o.answer = { dmClosed: false }; await back(60000); v = await see(p); ok(s, "a message got through: the note is gone, in the list and in the open window", c.asked >= 3 && !v.shown && !(await p.evaluate(() => document.querySelector("#alertdlg .megashut"))), [c.asked, v]);
    const n0 = c.asked; await back(60000); ok(s, "and nothing is asked after that", c.asked === n0, c.asked); await c.close(); }
  // the same for the Mega Deals tab, which has its own answer from the server
  { const o = { digest: true, answer: { dmClosed: true }, mega: { dmClosed: true } }; p = await open(b, s, o); c = p.context(); await p.evaluate(() => document.getElementById("tab-mega").click()); await p.waitForFunction(() => document.querySelector("#mega-rows tr[data-item]"), null, { timeout: 15000 });
    const tab = () => p.evaluate(() => { const v = document.getElementById("mega-view"), n = document.getElementById("mega-shut"); return { open: !v.hidden, note: !n.hidden && n.getBoundingClientRect().height > 0, rows: document.querySelectorAll("#mega-rows tr").length }; });
    const back = async () => { await p.evaluate(() => { const t = Date.now; Date.now = () => t() + 60000; document.dispatchEvent(new Event("visibilitychange")); }); await p.waitForTimeout(600); };
    let m = await tab(); ok(s, "Mega Deals tab: the note, and the deals under it", m.open && m.note && m.rows > 0, m);
    await back(); m = await tab(); ok(s, "  back, still closed: it stays", m.note && m.rows > 0, m);
    o.mega = {}; await back(); m = await tab(); ok(s, "  back after a message got through: gone, the deals still there", m.open && !m.note && m.rows > 0, m);
    const k = c.megas; await p.evaluate(() => { const t = Date.now; Date.now = () => t() + 60000; document.dispatchEvent(new Event("visibilitychange")); Date.now = t; }); await p.waitForTimeout(600);   // later only for that moment: the list's own refresh, twice a minute, isn't meant here
    ok(s, "  and nothing more is asked because of it", c.megas === k, [k, c.megas]); ok(s, "  no script errors", !p.errs.length, p.errs); await c.close(); }
  // signing out: what the note says is about the member, so nothing of it may stay for whoever uses the page next, not even hidden
  { const out = async (c, p) => { c.out = true; await p.evaluate(() => document.getElementById("m-acct").click()); return p.waitForFunction(() => /Sign in with Discord/.test(document.getElementById("m-acct").textContent), null, { timeout: 20000 }).then(() => true, () => false); };
    const left = (p) => p.evaluate(() => [...document.querySelectorAll(".megashut")].filter((n) => !n.hidden || n.textContent).map((n) => [n.id || "alert window", n.textContent.slice(0, 40)]));
    for (const where of ["watchlist", "alert window", "Mega Deals", "an answer still on its way"]) {
      const o = { digest: true, answer: { dmClosed: true }, mega: { dmClosed: true } }; p = await open(b, s, o); c = p.context(); let let_go = null, held = null;
      await c.route(/^https:\/\/api\.maplefm\.gg\/me$/, (r) => J(r, c.out ? { signedIn: false } : { signedIn: true, account: { id: "900000000000000002", name: "sample", club: true, watchers: [] } })); await c.route(/^https:\/\/api\.maplefm\.gg\/logout/, (r) => { c.out = true; return J(r, { ok: true }); });
      if (where === "an answer still on its way") { held = new Promise((q) => { let_go = q; }); c.late = 0; await c.route(/^https:\/\/api\.maplefm\.gg\/me\/alerts/, async (r) => { c.late++; if (c.late > 1) return; await held; return J(r, { allowed: true, max: 25, alerts: [], dmClosed: true }).catch(() => {}); }); await p.reload({ waitUntil: "domcontentloaded" }); await p.waitForFunction(() => window.fmD && fmD() && fmD().snap && document.querySelector("#rows tr"), null, { timeout: 60000 }); for (let i = 0; i < 100 && !c.late; i++) await p.waitForTimeout(100); }
      await star(p); if (where === "alert window") await bell(p); if (where === "Mega Deals") { await p.evaluate(() => document.getElementById("tab-mega").click()); await p.waitForFunction(() => document.querySelector("#mega-rows tr[data-item]"), null, { timeout: 15000 }); }
      const was = await left(p), gone = await out(c, p), now = await left(p); await p.waitForTimeout(1500); const later = await left(p);
      ok(s, "signing out, " + where + ": nothing of the note stays", gone && (let_go ? c.late === 1 && !was.length : was.length > 0 && (where !== "alert window" || was.some((x) => x[0] === where)) && (where !== "Mega Deals" || was.some((x) => x[0] === "mega-shut"))) && !now.length && !later.length, { gone, late: c.late, was, now, later });
      // the next member signs in elsewhere in this browser; only then the first one's answer arrives
      if (let_go) { c.out = false; await p.evaluate(() => { localStorage.setItem("fm-digest", "true"); const v = String(Date.now() + 5); localStorage.setItem("fm-out-at", v); window.dispatchEvent(new StorageEvent("storage", { key: "fm-out-at", newValue: v })); }); await p.waitForFunction(() => !/Sign in with Discord/.test(document.getElementById("m-acct").textContent), null, { timeout: 15000 }).catch(() => {});
        for (let i = 0; i < 60 && c.late < 2; i++) await p.waitForTimeout(100); if (await p.evaluate(() => document.getElementById("wonly").getAttribute("aria-pressed") !== "true")) await star(p); let_go(); await p.waitForTimeout(600); const next = await left(p); ok(s, "  the next member on that page isn't told it either", c.late === 2 && !next.length, [c.late, next, await see(p)]); } ok(s, "  no script errors", !p.errs.length, p.errs); await c.close(); } }
  for (const [name, o, asks] of [["messages arrive (dmClosed false)", { digest: true, answer: { dmClosed: false } }, 1], ["a server that doesn't say", { digest: "week", answer: {} }, 1], ["no answer", { digest: true, fails: true }, 1], ["Daily DM off", { digest: false, answer: { dmClosed: true } }, 0], ["signed out", { digest: true, out: true, answer: { dmClosed: true } }, 0]]) {
    p = await open(b, s, o); c = p.context(); await star(p); v = await see(p); ok(s, name + ": no note above the watchlist", !v.shown, v); await star(p); await star(p); ok(s, name + ": asked " + asks + " times", c.asked === asks, c.asked);
    if (asks) { w = await bell(p); ok(s, name + ": none in the stat alert window", w.open && !w.note, w); } ok(s, name + ": no script errors", p.errs.length === 0, p.errs); await c.close();
  }
}
(async () => {
  const b = await pw[ENG].launch(process.env.PW_EXE ? { executablePath: process.env.PW_EXE } : {});
  for (const s of (process.argv[2] || "phone,side,wide,desk").split(",")) await run(b, s);
  await b.close(); console.log(bad ? bad + " of " + n + " checks failed" : "all " + n + " ok"); process.exit(bad ? 1 : 0);
})();

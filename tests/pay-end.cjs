// The last paid week, on the Earn page and everywhere else pay was promised. Made-up players, nothing leaves this machine.
//   node tests/pay-end.cjs        (exit 1 on a failure, 3 if it crashed)   SHOTS=<folder> also saves pictures
// 1. One last day: data/pay.json, the page's own words and the scanning guide (and what builds it) name the same one.
// 2. Until that day ends (Eastern) the page shows rates and claims as before; from midnight on the rates and crews are gone.
// 3. Pay already earned stays on screen: claims open, claimed and sent, and and the 50K minimum is said plainly.
"use strict";
const fs = require("fs"), path = require("path"), { chromium } = require("playwright");
const R = path.resolve(process.env.SITE_ROOT || path.join(__dirname, "..")), API = "https://api.maplefm.gg", SHOTS = process.env.SHOTS || "";
const T = { html: "text/html", js: "application/javascript", css: "text/css", json: "application/json", svg: "image/svg+xml", png: "image/png", woff2: "font/woff2" };
const H = { "access-control-allow-origin": "https://maplefm.gg", "access-control-allow-credentials": "true", "access-control-allow-headers": "content-type" };
let fails = 0; const ok = (n, c, x) => { console.log((c ? "ok   " : "FAIL ") + n + (c ? "" : " | " + JSON.stringify(x === undefined ? null : x).slice(0, 400))); if (!c) fails++; };
const read = (f) => fs.readFileSync(path.join(R, f), "utf8"), RATE = { Windia: { per1kNX: 44444, per100: 11111, cap: 1111100, note: "" }, Zenith: { per1kNX: 52000, per100: 13000, cap: 1300000, note: "" } };
const claim = (week, status, mesos) => ({ week, status, mesos, ign: "SynZen", world: "Zenith", by: "January 15" });
const ST = { signedIn: true, name: "Lab", steps: { discord: true, scanner: true, character: true }, ready: true, scanned: true, pending: [], chars: [{ ign: "SynZen", world: "Zenith" }], payTo: { ign: "SynZen", world: "Zenith" },
  week: { mesos: 123000, credits: 950, hovers: 40, sales: 800 }, pool: { used: 12, scale: 100 }, board: [{ name: "Lab", mesos: 123000, credits: 950, sales: 800, hovers: 40, me: true }, { name: "Lab Two", mesos: 9000, credits: 70, sales: 60, hovers: 2 }],
  claims: [claim("2026-12-28", "open", 900000), claim("2026-12-21", "expired", 700000), claim("2026-12-14", "expired", 600000), claim("2026-12-07", "claimed", 500000)],
  crew: { code: "ABC234", on: true, settings: { first: 0.1, activeCredits: 500, holdDays: 14, countDays: 3 }, depth: 2, levels: [], legs: 0, recruits: [], me: { active: true, credits: 950 } } };
const OFF = { signedIn: false, steps: {} };
(async () => {
  const last = JSON.parse(read("data/pay.json")).meso.to, page = read("contribute.html"), m = /LASTSCAN = "([\d-]+)", LASTPAY = "([\d-]+)"/.exec(page) || [], D = (d, o) => new Date(d + "T12:00:00Z").toLocaleDateString("en-US", Object.assign({ weekday: "long", month: "long", day: "numeric", timeZone: "UTC" }, o));
  ok("pay.json has a last paid day, and it is a Sunday", /^\d{4}-\d\d-\d\d$/.test(last || "") && new Date(last + "T12:00:00Z").getUTCDay() === 0, last);
  ok("the page has the same day", m[1] === last, m);
  ok("the last payday is the Friday after it", m[2] === new Date(Date.parse(last + "T12:00:00Z") + 5 * 864e5).toISOString().slice(0, 10), m);
  const plain = "Scans through " + D(last) + ", 11:59 PM ET count for pay";
  for (const f of ["contribute.html", "guides/scan-and-earn/index.html", "tools/guidepages.py"]) ok(f + " names both days in its plain words", read(f).includes(plain) && new RegExp("last payday is " + D(m[2])).test(read(f)), plain);
  for (const f of ["index.html", "scan/index.html", "scan/scan.js", "help/index.html", "how-it-works.html", "guides/index.html", "guides/make-mesos/index.html", "assets/board.js", "assets/board.min.js", "assets/scannow.js", "assets/ranks.js"]) { const t = read(f).replace(/data-k="[^"]*"/g, ""), x = /(get paid|paid in mesos|pays you in mesos|earn mesos|every Friday|Paid Friday|Pay unlocks|donations go to)/i.exec(t); ok(f + " promises no pay", !x, x && t.slice(x.index - 60, x.index + 60)); }
  const b = await chromium.launch(), at = { before: Date.parse(last + "T12:00:00Z") + 17 * 36e5 - 6e4, after: Date.parse(last + "T12:00:00Z") + 17 * 36e5 + 6e4 };   // 11:59 PM and 12:01 AM Eastern (winter)
  async function open(when, st, o) { o = o || {}; const c = await b.newContext({ viewport: { width: o.w || 390, height: 844 }, deviceScaleFactor: SHOTS ? 2 : 1, colorScheme: o.dark ? "dark" : "light" }), p = await c.newPage(); p.errs = []; p.on("pageerror", (e) => p.errs.push(e.message)); await p.clock.setFixedTime(when);
    await c.route("**/*", (r) => { const u = new URL(r.request().url()), J = (x) => r.fulfill({ status: 200, headers: H, contentType: "application/json", body: JSON.stringify(x) });
      if (u.host === "maplefm.gg") { const f = path.join(R, decodeURIComponent(u.pathname)); return fs.existsSync(f) && fs.statSync(f).isFile() ? r.fulfill({ status: 200, contentType: T[path.extname(f).slice(1)] || "text/plain", body: fs.readFileSync(f) }) : r.fulfill({ status: 404, body: "" }); }
      if (u.origin !== API) return r.abort(); if (u.pathname === "/earn/rate") return J(RATE); if (u.pathname === "/earn/status") return o.fail ? r.fulfill({ status: 500, headers: H, body: "x" }) : J(st); return J({}); });
    await p.goto("https://maplefm.gg/contribute.html" + (o.q || ""), { waitUntil: "load" }); await p.waitForTimeout(500); return p; }
  const see = (p) => p.evaluate(() => { const v = (i) => { const e = document.getElementById(i); return !!e && e.getClientRects().length > 0; }; document.getElementById("pay").open = true; return { strip: v("strip"), rate: v("ratebox"), world: v("rworld"), crewtab: v("tab-crew"), crew: v("pane-crew"), join: v("crewjoin"), mine: v("mine"), t: document.getElementById("payend").innerText, rules: document.getElementById("payrules").innerText, mineT: document.getElementById("mine").innerText, rank: document.getElementById("rank").innerText, wide: document.documentElement.scrollWidth - innerWidth, body: document.body.innerText }; });
  const shot = async (p, n) => { if (SHOTS) { fs.mkdirSync(SHOTS, { recursive: true }); await p.screenshot({ path: path.join(SHOTS, n + ".png"), fullPage: true }); } };
  { const p = await open(at.before, ST, { q: "#crew" }), s = await see(p); await shot(p, "phone-before-signed-in");
    ok("a minute before the end: rates, crews and this week's mesos are there", s.strip && s.rate && s.crewtab && s.crew && /is ending/.test(s.t) && s.t.includes(plain), s);
    ok("... the rules name the last week and the last payday, and say the minimum applies then too", s.rules.includes(D(last)) && s.rules.includes(D(m[2])) && /minimum applies on the last payday too/.test(s.rules) && /minimum still applies on the last payday\..*If you're close/.test(s.t) && !/rolls into|still yours|still owed/.test(s.rules + s.t), s.rules);
    await p.locator("#tab-scan").click(); const z = await see(p); ok("... and this week's mesos show", /so far this week/i.test(z.mineT), z.mineT); ok("no script error, nothing too wide", !p.errs.length && s.wide <= 0, [p.errs, s.wide]); await p.context().close(); }
  { const p = await open(at.after, ST, { q: "#crew" }), s = await see(p); await shot(p, "phone-after-signed-in");
    ok("a minute after: rates, world button and crews are gone", !s.strip && !s.rate && !s.world && !s.crewtab && !s.crew && !s.join && /has ended/.test(s.t) && s.t.includes(plain), s);
    ok("... this week shows sales and credits, no mesos", /sales caught this week/i.test(s.mineT) && !/so far/i.test(s.mineT + s.rank) && /credits/i.test(s.rank), [s.mineT, s.rank]);
    ok("... claims stay: one to claim, one claimed", /claim by January 15/.test(s.mineT) && /claimed, Maya sends it/.test(s.mineT) && await p.locator('[data-k="claim:2026-12-28"]').isVisible(), s.mineT);
    ok("... not claimed in time says expired, and nobody is told to scan for the minimum any more", (s.mineT.match(/· expired/g) || []).length === 2 && /minimum still applies/.test(s.t) && !/If you're close/.test(s.t), [s.mineT, s.t]);
    ok("... the rules speak of the last pay only", /minimum applies on the last payday too/.test(s.rules) && !/per 100|100 credits pays|pool|today/.test(s.rules), s.rules); ok("... setup speaks only of pay still owed", /All set\. Any pay you're still owed goes to SynZen on Zenith\./.test(s.body) && !/Your pay is sent there|only for pay/.test(s.body + page.slice(page.indexOf("tpl-sec"), page.indexOf("<script>", page.indexOf("tpl-sec")))), s.body.slice(0, 900)); ok("no script error, nothing too wide (after)", !p.errs.length && s.wide <= 0, [p.errs, s.wide]); await p.context().close(); }
  for (const [n, w, when, st, o] of [["phone-before-signed-out", 390, at.before, OFF, { dark: 1 }], ["phone-after-signed-out", 390, at.after, OFF, {}], ["desk-before-signed-out", 1280, at.before, OFF, {}], ["desk-after-signed-in", 1280, at.after, ST, { dark: 1 }], ["phone-after-an-invite-link", 390, at.after, OFF, { q: "?r=ABC234" }], ["phone-after-no-answer", 390, at.after, null, { fail: 1 }]]) {
    const p = await open(when, st, Object.assign({ w }, o)), s = await see(p), over = when === at.after; await shot(p, n);
    ok(n + ": the right words, nothing too wide, no error", (over ? /has ended/ : /is ending/).test(s.t) && s.strip === !over && s.wide <= 0 && !p.errs.length && !/Start earning|only for pay|every Friday|Get paid in mesos/i.test(s.body), [s.t, s.strip, s.wide, p.errs]); await p.context().close(); }
  await b.close(); console.log(fails ? fails + " failed" : "all ok"); process.exit(fails ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(3); });

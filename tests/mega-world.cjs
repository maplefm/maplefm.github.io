// The Mega Deals tab shows the deals of the world on screen, and only those (Dec 25 2026). After Zenith was pressed, Windia's
// deals stayed under Zenith's name for up to a minute, and an answer still on its way could put them there again.
// Recorded market, a made-up member and made-up deals. The answers wait until the test lets them go.
//
// Run: NODE_PATH=$(npm root -g) node tests/mega-world.cjs [phone|desk]     ENGINE=webkit|firefox
// Without PLANT it also puts the old faults back into a copy and must catch them.
process.env.FIXTURE = process.env.FIXTURE || "market-a";
const pw = require("playwright"), fs = require("fs"), path = require("path"), { execFile } = require("child_process"), ROOT = path.join(__dirname, ".."), FX = require("./fixture.cjs"), ENG = process.env.ENGINE || "chromium";
const S = process.argv[2] || "phone", [W, H] = { phone: [390, 664], desk: [1366, 768] }[S], touch = S !== "desk";
const PLANTS = { stays: ["MKT.at = 0; megaClear();", "MKT.at = 0;"], late: ["if (n !== MEGA_N) return;\n      // a passing", "// a passing"], fallen: ["(nt ? Math.min(back, nt * 0.95) : back)", "back"], profit: ["no && no !== RSFEW &&", "no &&"], undercut: ["no && no !== RSFEW &&", "false &&"], crash: ["i.typ < d.typ * 0.95", "false"], lateerror: ["function () { if (n !== MEGA_N) return; MEGA_ERR", "function () { MEGA_ERR"] };
const MIME = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".json": "application/json", ".png": "image/png", ".svg": "image/svg+xml", ".woff2": "font/woff2" }, cors = { "access-control-allow-origin": "https://maplefm.gg", "access-control-allow-credentials": "true" };
const J = (r, j) => r.fulfill({ status: 200, headers: cors, contentType: "application/json", body: JSON.stringify(j) });
let bad = 0, n = 0; const ok = (t, c, note) => { n++; if (!c) bad++; console.log((c ? "ok   " : "FAIL ") + ENG + " " + S + ": " + t + (c || note === undefined ? "" : " | " + JSON.stringify(note).slice(0, 300))); };
const deal = (s) => ({ t: Math.floor(FX.now() / 1000) - 300, item: "Work Gloves", s, p: 900000, q: 1, where: "FM3 CH2", flip: 400000, off: 0.3, typ: 1400000, roll: "" });
const SAY = { Windia: { deals: [deal("WindiaSeller"), deal("WWWWWWWWWWWW"), Object.assign(deal("StackSeller"), { t: deal("").t - 72000, q: 3, flip: 1200000 })] }, Zenith: { deals: [deal("ZenithSeller")] } };

async function open(b, width) {
  const c = await b.newContext(Object.assign({ viewport: { width: width || W, height: H }, hasTouch: touch, serviceWorkers: "block" }, ENG === "firefox" ? {} : { isMobile: touch }));
  await c.route(/^https:\/\/maplefm\.gg\//, (r) => { let f = path.join(ROOT, decodeURIComponent(new URL(r.request().url()).pathname)); if (f.endsWith(path.sep)) f += "index.html"; if (process.env.PLANT && f.endsWith("board.min.js")) { const [a, z] = PLANTS[process.env.PLANT], js = fs.readFileSync(path.join(ROOT, "assets/board.js"), "utf8"); if (js.split(a).length !== 2) { console.log("could not be planted"); process.exit(3); } return r.fulfill({ status: 200, contentType: MIME[".js"], body: js.replace(a, () => z) }); } return fs.existsSync(f) && fs.statSync(f).isFile() ? r.fulfill({ status: 200, contentType: MIME[path.extname(f)] || "application/octet-stream", body: fs.readFileSync(f) }) : r.fulfill({ status: 404, body: "" }); });
  await FX.use(c, {});
  await c.route(/\/data\/(live\.)?(sig|live)(\?|$)/, (r) => r.fulfill({ status: 404, headers: { "access-control-allow-origin": "*" }, body: "" }));
  await c.route(/\/live\/data\/icons\/index\.json/, (r) => J(r, []));
  // each question about the deals: which world, and answer() to let it go
  c.asks = []; await c.route(/^https:\/\/api\.maplefm\.gg\/deals\/mega/, (r) => { const w = /world=zenith/.test(r.request().url()) ? "Zenith" : "Windia"; const a = { w, answer: () => J(r, SAY[w]).catch(() => {}), fail: () => r.abort().catch(() => {}), broken: () => r.fulfill({ status: 500, headers: cors, body: "{}" }).catch(() => {}) }; c.asks.push(a); if (c.now) a.answer(); });
  await c.route(/^https:\/\/api\.maplefm\.gg\/me$/, (r) => J(r, { signedIn: true, account: { id: "900000000000000002", name: "sample", club: true, watchers: [] } }));
  await c.route(/^https:\/\/api\.maplefm\.gg\/me\/settings/, (r) => J(r, { settings: {}, updated: 0 }));
  await c.route(/^https:\/\/([a-z.]*\.)?classicrank\.com\//, (r) => J(r, { data: [] }));
  await c.route(/^https:\/\/maplefm\.gg\/data\/(fmrooms\.json|fmmini\/)/, (r) => { const f = path.join(ROOT, new URL(r.request().url()).pathname); return fs.existsSync(f) ? r.fulfill({ status: 200, contentType: MIME[path.extname(f)], body: fs.readFileSync(f) }) : r.fulfill({ status: 404, body: "" }); });
  const p = await c.newPage(); p.errs = []; p.on("pageerror", (e) => p.errs.push(e.message));
  await p.goto("https://maplefm.gg/#mega", { waitUntil: "domcontentloaded" });
  await p.waitForFunction(() => window.fmD && fmD() && fmD().snap && !document.getElementById("mega-view").hidden && document.getElementById("mega-list"), null, { timeout: 60000 });
  await asked(p, 1); return p;
}
const asked = async (p, k) => { const c = p.context(); for (let i = 0; i < 200 && c.asks.length < k; i++) await p.waitForTimeout(50); await p.waitForTimeout(150); return c.asks.length; };
const see = (p) => p.evaluate(() => { const L = document.getElementById("mega-list"), t = L.innerText.replace(/\s+/g, " "), rows = [...document.querySelectorAll("#mega-rows tr[data-item]")]; return { alt: document.body.classList.contains("altworld"), sellers: rows.map((x) => (/(Windia|Zenith)Seller|W{12}/.exec(x.innerText) || [""])[0]), empty: rows.length ? "" : t.slice(0, 200), text: t }; });
const go = async (p, w) => { await p.evaluate((w) => document.querySelector('#worldsw button[data-world="' + w + '"]').click(), w); await p.waitForFunction((z) => document.body.classList.contains("altworld") === z, w === "Zenith", { timeout: 30000 }); };
// the deals are on the page: waited for, not guessed at (slow machines, other engines)
const rows = (p) => p.waitForFunction(() => document.querySelector("#mega-rows tr[data-item]"), null, { timeout: 15000 }).catch(() => {});
const has = (v, s) => v.sellers.includes(s);

(async () => {
  const b = await pw[ENG].launch(process.env.PW_EXE ? { executablePath: process.env.PW_EXE } : {});
  // the plain way there and back
  let p = await open(b), c = p.context(), v; c.asks[0].answer(); await p.waitForFunction(() => document.querySelector("#mega-rows tr[data-item]"), null, { timeout: 15000 }); v = await see(p);
  ok("Windia: its deals", c.asks[0].w === "Windia" && has(v, "WindiaSeller"), v);
  // the profit members were told when it was posted, also once the shop's copy is no longer on the board, and for a stack in one
  await p.evaluate(() => { const m = [...document.querySelectorAll("#mega-list button")].find((x) => /older or sold/.test(x.textContent)); if (m) m.click(); }); await p.waitForTimeout(200);
  v = await p.evaluate(() => [...document.querySelectorAll("#mega-rows tr[data-item]")].map((x) => x.innerText.replace(/\s+/g, " ")).filter((x) => !/W{12}/.test(x))); ok("each shows the profit it was posted with, 20 hours later too", v.length === 2 && v.some((x) => /WindiaSeller/.test(x) && /\+400K/.test(x)) && v.some((x) => /StackSeller/.test(x) && /\+1\.2M/.test(x)) && !/No estimate/.test(v.join()), v);
  // a scroll or potion whose usual price fell to half since the post: today's figure, a loss, not the old profit; one that rose keeps the posted one
  { const g = await p.evaluate(() => { const i = fmD().list.find((i) => !i.equip && i.kind === "sale" && !i.check && fmFirm(i.item) && i.typ > 1e5 && i.typ < 1e9); return i && [i.item, i.typ]; }), keep = SAY.Windia, [item, typ] = g;
    const mk = (s, was, p) => Object.assign(deal(s), { item, p, typ: was, flip: Math.round(was * .95 - p) }), fell = mk("WindiaSeller", typ * 2, Math.round(typ * 1.2)), rose = mk("StackSeller", Math.round(typ * .8), Math.round(typ * .4)); SAY.Windia = { deals: [fell, rose] };
    const q = await open(b); q.context().asks[0].answer(); await q.waitForFunction(() => document.querySelector("#mega-rows tr[data-item]"), null, { timeout: 15000 });
    const net = await q.evaluate(() => { const o = {}; FMDEALS._.views.mega.rows.forEach((r) => { const w = FMDEALS._.est(r); o[r.id.split("|")[1]] = [Math.round(w.net), r.typ]; }); return o; }), near = (a, z) => Math.abs(a - z) <= Math.max(2, typ * 1e-6);
    ok("a price that fell since the post: a loss, not the old profit", net.WindiaSeller && near(net.WindiaSeller[0], typ * .95 - fell.p) && net.WindiaSeller[1] === typ, [net, typ]); ok("a price that rose: still the profit it was posted with", net.StackSeller && near(net.StackSeller[0], rose.flip), [net, rose]);
    await q.context().close();
    // what other shops say now wins over the posted profit: one asks 5% more than the deal; and a price that fell so far that typical is no longer sure doesn't bring the old one back
    const e = await p.evaluate(() => { const now = Date.now(), L = fmD().list.filter((i) => !i.equip && i.typ > 1e4 && i.typ < 1e9), under = (i) => (i.buy || []).filter((x) => !x.chat && x.s && x.st !== "gone" && x.st !== "sold" && now - x.t < 36e5 && x.u > i.typ * .2 && x.u < i.typ * .8).sort((a, z) => a.u - z.u)[0];
      const a = L.find((i) => i.kind === "sale" && !i.check && fmFirm(i.item) && under(i)), z = L.find((i) => i !== a && i.kind === "sale" && !i.check && fmFirm(i.item)); return { a: a && [a.item, a.typ, under(a).u], z: z && [z.item, z.typ] }; });
    ok("the market has a case of each", e.a && e.z, e);
    if (e.a && e.z) { const m2 = (s, item, was, p) => Object.assign(deal(s), { item, p, typ: was, flip: Math.round(was * .95 - p) }); SAY.Windia = { deals: [m2("WindiaSeller", e.a[0], e.a[1], Math.round(e.a[2] / 1.05)), m2("StackSeller", e.z[0], e.z[1], Math.round(e.z[1] * .6))] };
      const q = await open(b);
      // so far down that the board marks it to be checked, and nobody else to compare with
      await q.evaluate((n) => { const i = fmD().byName[n]; i.typ = Math.round(i.typ / 3); i.check = true; i.buy = []; i.sales = []; }, e.z[0]); q.context().asks[0].answer(); await rows(q); const o = await q.evaluate(() => { const o = {}; FMDEALS._.views.mega.rows.forEach((r) => { const w = FMDEALS._.est(r); o[r.id.split("|")[1]] = [w.net, w.no]; }); return o; });
      ok("another shop asks little more than the deal: no profit is shown, and why", o.WindiaSeller && o.WindiaSeller[0] == null && /Another shop is asking/.test(o.WindiaSeller[1]), [o, e]); ok("a price that fell to a third: the old profit doesn't come back", o.StackSeller && o.StackSeller[0] == null, [o, e]); await q.context().close(); }
    SAY.Windia = keep; }
  await go(p, "Zenith"); v = await see(p); ok("Zenith pressed: nothing of Windia's is left while its own are read", !v.sellers.length && /Loading/.test(v.empty) && !/WindiaSeller|\d+ deals?\b/.test(v.text), v);
  await asked(p, 2); ok("Zenith's are asked for at once", c.asks.length === 2 && c.asks[1].w === "Zenith", c.asks.map((x) => x.w)); c.asks[1].answer(); await rows(p); v = await see(p); ok("and shown", v.sellers.join() === "ZenithSeller", v);
  await go(p, "Windia"); await asked(p, 3); c.asks[2].answer(); await rows(p); v = await see(p); ok("back in Windia: Windia's again", c.asks[2].w === "Windia" && has(v, "WindiaSeller") && !has(v, "ZenithSeller"), v); ok("no script errors", !p.errs.length, p.errs); await c.close();
  // Windia's answer comes after the switch
  p = await open(b); c = p.context(); await go(p, "Zenith"); await asked(p, 2); c.asks[1].answer(); await rows(p); c.asks[0].answer(); await p.waitForTimeout(400); v = await see(p); ok("Windia's slow answer after Zenith's: dropped", v.alt && v.sellers.join() === "ZenithSeller", v); await c.close();
  p = await open(b); c = p.context(); await go(p, "Zenith"); await asked(p, 2); c.asks[0].answer(); await p.waitForTimeout(400); v = await see(p); ok("Windia's slow answer before Zenith's: dropped", v.alt && !v.sellers.length, v); c.asks[1].answer(); await rows(p); v = await see(p); ok("  then Zenith's is shown", v.sellers.join() === "ZenithSeller", v); await c.close();
  p = await open(b); c = p.context(); await go(p, "Zenith"); await asked(p, 2); c.asks[0].fail(); await p.waitForTimeout(400); v = await see(p); ok("Windia's question fails late: Zenith doesn't say so", /Loading/.test(v.empty), v); await c.close();
  // Zenith's can't be read
  for (const how of ["fail", "broken"]) { p = await open(b); c = p.context(); c.asks[0].answer(); await rows(p); await go(p, "Zenith"); await asked(p, 2); c.asks[1][how](); await p.waitForFunction(() => /couldn't load/.test(document.getElementById("mega-list").innerText), null, { timeout: 15000 }).catch(() => {}); v = await see(p); ok("Zenith's can't be read (" + how + "): said so, nothing of Windia's", !v.sellers.length && /couldn't load/.test(v.empty), v);
    await go(p, "Windia"); await asked(p, 3); c.asks[2].answer(); await rows(p); v = await see(p); ok("  and back in Windia its deals are there", has(v, "WindiaSeller"), v); await c.close(); }
  // there and back at once
  p = await open(b); c = p.context(); await go(p, "Zenith"); await asked(p, 2); await go(p, "Windia"); await asked(p, 3); c.asks[1].answer(); await p.waitForTimeout(300); v = await see(p); ok("there and back: Zenith's answer is dropped", !v.sellers.length, v); c.asks[2].answer(); await rows(p); v = await see(p); ok("  and Windia's shown", has(v, "WindiaSeller") && !has(v, "ZenithSeller"), v); ok("no script errors there either", !p.errs.length, p.errs); await c.close();
  await b.close();
  // three at a time: each is a browser of its own
  const plants = process.env.PLANT ? [] : [["profit", "20 hours later too"], ["fallen", "a price that fell since"], ["undercut", "asks little more"], ["crash", "fell to a third"], ["stays", "nothing of Windia's is left"], ["late", "slow answer after Zenith's"], ["lateerror", "fails late"]];
  const one = async () => { for (let x; (x = plants.shift());) { const [k, want] = x, o = await new Promise((done) => execFile(process.execPath, [__filename, S], { env: { ...process.env, PLANT: k }, encoding: "utf8", timeout: 240000 }, (e, out) => done(out || ""))); ok("planted fault caught: " + k, o.split("\n").some((l) => l.startsWith("FAIL") && l.includes(want)), o.slice(-300)); } };
  await Promise.all([one(), one(), one()]);
  console.log(bad ? bad + " of " + n + " checks failed" : "all " + n + " ok"); process.exit(bad ? 1 : 0);
})().catch((e) => { console.log("FAIL crashed: " + e.message); process.exit(1); });

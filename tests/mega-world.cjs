// The Mega Deals tab shows the deals of the world on screen, and only those (Dec 25 2026). After Zenith was pressed, Windia's
// deals stayed under Zenith's name for up to a minute, and an answer still on its way could put them there again.
// Recorded market, a made-up member and made-up deals. The answers wait until the test lets them go.
//
// Run: NODE_PATH=$(npm root -g) node tests/mega-world.cjs [phone|desk]     ENGINE=webkit|firefox
// Without PLANT it also puts the old faults back into a copy and must catch them.
process.env.FIXTURE = process.env.FIXTURE || "market-a";
const pw = require("playwright"), fs = require("fs"), path = require("path"), { spawnSync } = require("child_process"), ROOT = path.join(__dirname, ".."), FX = require("./fixture.cjs"), ENG = process.env.ENGINE || "chromium";
const S = process.argv[2] || "phone", [W, H] = { phone: [390, 664], desk: [1366, 768] }[S], touch = S !== "desk";
const PLANTS = { stays: ["MKT.at = 0; megaClear();", "MKT.at = 0;"], late: ["if (n !== MEGA_N) return;\n      // a passing", "// a passing"], lateerror: ["function () { if (n !== MEGA_N) return; MEGA_ERR", "function () { MEGA_ERR"] };
const MIME = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".json": "application/json", ".png": "image/png", ".svg": "image/svg+xml", ".woff2": "font/woff2" }, cors = { "access-control-allow-origin": "https://maplefm.gg", "access-control-allow-credentials": "true" };
const J = (r, j) => r.fulfill({ status: 200, headers: cors, contentType: "application/json", body: JSON.stringify(j) });
let bad = 0, n = 0; const ok = (t, c, note) => { n++; if (!c) bad++; console.log((c ? "ok   " : "FAIL ") + ENG + " " + S + ": " + t + (c || note === undefined ? "" : " | " + JSON.stringify(note).slice(0, 300))); };
const deal = (s) => ({ t: Math.floor(FX.now() / 1000) - 300, item: "Work Gloves", s, p: 900000, q: 1, where: "FM3 CH2", flip: 400000, off: 0.3, typ: 1400000, roll: "" });
const SAY = { Windia: { deals: [deal("WindiaSeller"), deal("WWWWWWWWWWWW")] }, Zenith: { deals: [deal("ZenithSeller")] } };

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
const has = (v, s) => v.sellers.includes(s);
// the list is drawn some time after its answer, longer on a busy machine: wait for the seller, then look once
const shown = async (p, s) => { await p.waitForFunction((s) => [...document.querySelectorAll("#mega-rows tr[data-item]")].some((x) => x.innerText.includes(s)), s, { timeout: 20000 }).catch(() => {}); return see(p); };

(async () => {
  const b = await pw[ENG].launch(process.env.PW_EXE ? { executablePath: process.env.PW_EXE } : {});
  // the plain way there and back
  let p = await open(b), c = p.context(), v; c.asks[0].answer(); v = await shown(p, "WindiaSeller");
  ok("Windia: its deals", c.asks[0].w === "Windia" && has(v, "WindiaSeller"), v);
  await go(p, "Zenith"); v = await see(p); ok("Zenith pressed: nothing of Windia's is left while its own are read", !v.sellers.length && /Loading/.test(v.empty) && !/WindiaSeller|\d+ deals?\b/.test(v.text), v);
  await asked(p, 2); ok("Zenith's are asked for at once", c.asks.length === 2 && c.asks[1].w === "Zenith", c.asks.map((x) => x.w)); c.asks[1].answer(); v = await shown(p, "ZenithSeller"); ok("and shown", v.sellers.join() === "ZenithSeller", v);
  await go(p, "Windia"); await asked(p, 3); c.asks[2].answer(); v = await shown(p, "WindiaSeller"); ok("back in Windia: Windia's again", c.asks[2].w === "Windia" && has(v, "WindiaSeller") && !has(v, "ZenithSeller"), v); ok("no script errors", !p.errs.length, p.errs); await c.close();
  // Windia's answer comes after the switch
  p = await open(b); c = p.context(); await go(p, "Zenith"); await asked(p, 2); c.asks[1].answer(); await shown(p, "ZenithSeller"); c.asks[0].answer(); await p.waitForTimeout(400); v = await see(p); ok("Windia's slow answer after Zenith's: dropped", v.alt && v.sellers.join() === "ZenithSeller", v); await c.close();
  p = await open(b); c = p.context(); await go(p, "Zenith"); await asked(p, 2); c.asks[0].answer(); await p.waitForTimeout(400); v = await see(p); ok("Windia's slow answer before Zenith's: dropped", v.alt && !v.sellers.length, v); c.asks[1].answer(); v = await shown(p, "ZenithSeller"); ok("  then Zenith's is shown", v.sellers.join() === "ZenithSeller", v); await c.close();
  p = await open(b); c = p.context(); await go(p, "Zenith"); await asked(p, 2); c.asks[0].fail(); await p.waitForTimeout(400); v = await see(p); ok("Windia's question fails late: Zenith doesn't say so", /Loading/.test(v.empty), v); await c.close();
  // Zenith's can't be read
  for (const how of ["fail", "broken"]) { p = await open(b); c = p.context(); c.asks[0].answer(); await shown(p, "WindiaSeller"); await go(p, "Zenith"); await asked(p, 2); c.asks[1][how](); await p.waitForTimeout(400); v = await see(p); ok("Zenith's can't be read (" + how + "): said so, nothing of Windia's", !v.sellers.length && /couldn't load/.test(v.empty), v);
    await go(p, "Windia"); await asked(p, 3); c.asks[2].answer(); v = await shown(p, "WindiaSeller"); ok("  and back in Windia its deals are there", has(v, "WindiaSeller"), v); await c.close(); }
  // there and back at once
  p = await open(b); c = p.context(); await go(p, "Zenith"); await asked(p, 2); await go(p, "Windia"); await asked(p, 3); c.asks[1].answer(); await p.waitForTimeout(300); v = await see(p); ok("there and back: Zenith's answer is dropped", !v.sellers.length, v); c.asks[2].answer(); v = await shown(p, "WindiaSeller"); ok("  and Windia's shown", has(v, "WindiaSeller") && !has(v, "ZenithSeller"), v); ok("no script errors there either", !p.errs.length, p.errs); await c.close();
  await b.close();
  if (!process.env.PLANT) for (const [k, want] of [["stays", "nothing of Windia's is left"], ["late", "slow answer after Zenith's"], ["lateerror", "fails late"]]) { const o = spawnSync(process.execPath, [__filename, S], { env: { ...process.env, PLANT: k }, encoding: "utf8", timeout: 240000 }).stdout; ok("planted fault caught: " + k, o.split("\n").some((l) => l.startsWith("FAIL") && l.includes(want)), o.slice(-300)); }
  console.log(bad ? bad + " of " + n + " checks failed" : "all " + n + " ok"); process.exit(bad ? 1 : 0);
})().catch((e) => { console.log("FAIL crashed: " + e.message); process.exit(1); });

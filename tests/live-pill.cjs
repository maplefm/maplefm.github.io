// The header's Live, Delayed, Loading and No prices (CF-086, owner Dec 23 2026): the word follows the newest shop scan of
// the world on screen, from the first screen on. It never shows a green Live for a board that was merely built a moment
// ago, for trade chat or a stream, or for the world just left, and a page left open says Delayed when the scans stop.
// Recorded market with its times moved, so nothing depends on who is scanning now.
// Run: NODE_PATH=$(npm root -g) FIXTURE=market-a node tests/live-pill.cjs [desk,phone,slow]   (ENGINE=webkit|firefox)
const pw = require("playwright"), fs = require("fs"), path = require("path"), R = path.join(__dirname, "..");
process.env.FIXTURE = process.env.FIXTURE || "market-a";
const FX = require("./fixture.cjs"), IX = FX.load(FX.pack), LV = "https://raw.githubusercontent.com/maplefm/maplefm.github.io/live/data/", API = "https://api.maplefm.gg/data/";
const log = []; const ok = (n, c, note) => { const l = (c ? "ok   " : "FAIL ") + n + (note && !c ? " | " + JSON.stringify(note).slice(0, 400) : ""); log.push(l); console.log(l); };
const RAW = {}; const get = (u) => JSON.parse(RAW[u] = RAW[u] || String(FX.body(IX, IX.entries[u]))), MIN = 60;
const HDR = { "access-control-allow-origin": "https://maplefm.gg", "access-control-allow-credentials": "true", "cache-control": "no-store" };
// a world's board, built a minute ago, whose newest shop scan is `age` seconds old. One trade chat or stream row is
// always seconds old: it must not count
// plant: "chat" = a trade chat row that isn't from a stream, seconds old; "ahead" = a shop row an hour in the future
function board(w, age, clk, plant) {
  const j = get(API + "snap" + (w === "Zenith" ? "?w=zenith" : "")), now = Math.floor(clk() / 1000) * 1000, talk = new Set(), t = j.cols.t;
  for (const k of ["stream", "chat"]) { const c = j.cols[k]; if (!c) continue; if (c.g) { let at = -1; c.g.forEach((g, n) => { at += g; if (c.v[n]) talk.add(at); }); } else c.forEach((v, n) => v && talk.add(n)); }
  if (!Array.isArray(t)) throw new Error("the pack keeps scan times another way now");
  const own = Math.min(...t.filter((v, n) => !talk.has(n))), first = [...talk][0];
  j.T = now; j.at = now - 6e4; j.cols.t = t.map((v, n) => talk.has(n) ? (n === first ? 5 : v) : v - own + age);
  if (plant === "chat" && w === "Windia") {   // (Zenith's recorded board has no trade chat)
    const at = (c) => { let k = -1; return c.g.map((g) => (k += g)); }, row = at(j.cols.chat).find((x, n) => j.cols.chat.v[n]); j.cols.t[row] = 5; at(j.cols.stream).forEach((x, n) => { if (x === row) j.cols.stream.v[n] = 0; }); }
  if (plant === "ahead") j.cols.t[t.findIndex((v, n) => !talk.has(n))] = -3600;
  if (j.D._lst) { j.D._lst.at = j.at; j.D._lst.lastT = now - (talk.size ? 5e3 : age * 1e3); }
  return { body: JSON.stringify(j), talk: talk.size };
}
function early(age, clk) { const j = get(LV + "summary-public.json"); j.at = clk() - 6e4; j.kpi = Object.assign({}, j.kpi, { last: clk() - age * 1e3 }); return j; }
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
let B;
// o: ages in seconds per world (w, z), how late each answer comes (snapMs, zenMs, sumMs), dead: no data answers at all
async function open(s, o) {
  const desk = s === "desk", c = await B.newContext({ viewport: desk ? { width: 1366, height: 768 } : { width: 390, height: 844 }, hasTouch: !desk, serviceWorkers: "block" }), net = Object.assign({ fast: [] }, o);
  const C0 = Date.now(), clk = () => IX.at + Date.now() - C0;   // the page's clock starts at the pack's moment with each new context: the answers are made on that clock
  await FX.use(c, {});
  const J = async (r, ms, make) => { if (ms) await wait(ms); if (net.dead) return r.abort().catch(() => {}); return r.fulfill({ status: 200, contentType: "application/json", headers: HDR, body: make() }).catch(() => {}); };
  await c.route(/classicrank\.com/, (r) => r.fulfill({ status: 200, contentType: "application/json", headers: HDR, body: '{"data":[]}' }));
  await c.route(/^https:\/\/api\.maplefm\.gg\/data\/snap(\?|$)/, (r) => { const z = /w=zenith/.test(r.request().url()); return J(r, z ? net.zenMs : net.snapMs, () => { const b = board(z ? "Zenith" : "Windia", z ? net.z : net.w, clk, net.plant); if (!z) net.talk = b.talk; return b.body; }); });
  await c.route(/^https:\/\/api\.maplefm\.gg\/data\/snap-status/, (r) => J(r, 0, () => "{}"));
  await c.route(/^https:\/\/api\.maplefm\.gg\/data\/fast/, (r) => J(r, 0, () => JSON.stringify({ at: clk(), docs: /zenith/.test(r.request().url()) ? [] : net.fast })));
  await c.route(/live\/data\/summary-public\.json/, (r) => J(r, net.sumMs, () => JSON.stringify(early(net.w, clk))));
  if (o.dead) await c.route(/^https:\/\/(raw\.githubusercontent\.com|api\.maplefm\.gg)\//, (r) => r.abort());
  await c.route(/^https:\/\/maplefm\.gg\//, (r) => { const u = new URL(r.request().url()); if (/^\/(data|i)\//.test(u.pathname)) return o.dead ? r.abort() : r.fallback(); const f = path.join(R, u.pathname === "/" ? "index.html" : decodeURIComponent(u.pathname)); return fs.existsSync(f) && fs.statSync(f).isFile() ? r.fulfill({ status: 200, contentType: /\.js$/.test(f) ? "text/javascript" : /\.css$/.test(f) ? "text/css" : /\.html$/.test(f) ? "text/html" : "application/octet-stream", body: fs.readFileSync(f) }) : r.fulfill({ status: 404, body: "" }); });
  const p = await c.newPage(); p.errs = []; p.on("pageerror", (e) => p.errs.push(e.message)); p.net = net;
  // every word the pill ever shows, and whether it was green
  await p.addInitScript((saved) => {
    window.__said = []; if (saved) try { localStorage.setItem("fm-summary", saved); } catch (e) {}
    const see = () => { const l = document.getElementById("livetxt"); if (!l) return; const s = l.textContent + (document.getElementById("livepill").classList.contains("stale") ? "" : " green"), a = window.__said; if (a[a.length - 1] !== s) a.push(s); };
    new MutationObserver(see).observe(document, { subtree: true, childList: true, characterData: true, attributes: true, attributeFilter: ["class"] });
  }, o.saved ? JSON.stringify(early(o.saved, clk)) : "");
  if (s === "slow" && !process.env.ENGINE) await (await c.newCDPSession(p)).send("Emulation.setCPUThrottlingRate", { rate: 4 });
  await p.goto("https://maplefm.gg/" + (o.world === "Zenith" ? "?w=zenith" : ""), { waitUntil: "domcontentloaded" });
  return p;
}
const said = (p) => p.evaluate(() => window.__said), full = (p) => p.waitForFunction(() => window.fmD && fmD() && fmD().snap && fmD().list.length > 20, null, { timeout: 90000 });
const until = (p, w, ms) => p.waitForFunction((w) => { const a = window.__said; return a[a.length - 1] === w; }, w, { timeout: ms }).then(() => true, () => false);
const at = (p) => p.evaluate(() => [window.__said, document.getElementById("livepill").title, Math.round(performance.now() / 1000), document.hidden]);
const only = (L, W) => L.every((x) => W.includes(x));
async function run(s) {
  let p, L;
  for (const world of ["Windia", "Zenith"]) {
    p = await open(s, { world, w: 60 * MIN, z: 60 * MIN, snapMs: 2500, zenMs: 2500 }); await full(p); await until(p, "Delayed", 5000); await wait(800); L = await said(p);
    ok(s + " " + world + ": scans an hour old are Delayed from the first screen on, never Live or No scans yet", only(L, ["Loading", "Delayed"]) && L[L.length - 1] === "Delayed", L);
    if (world === "Windia") ok(s + ": trade chat and stream rows seconds old don't count as scans (" + p.net.talk + " in the pack)", p.net.talk > 0 && L[L.length - 1] === "Delayed", L);
    ok(s + " " + world + ": the age beside it is the newest shop scan's", /Newest scan 1h ago/.test(await p.evaluate(() => document.getElementById("livepill").title)), await p.evaluate(() => document.getElementById("livepill").title));
    if (world === "Windia") {   // a scan lands: Live again, without a new board
      p.net.fast = await p.evaluate(() => { const i = fmD().list.find((x) => x.typ > 1000 && !x.equip && (x.asks || []).length > 3); return [{ at: new Date().toISOString(), src: "watcher-shop", who: "Tester", inbox: "fast-test", rows: [{ s: "FreshShop", i: i.item, p: Math.round(i.typ * 2), q: 1, t: Math.floor(Date.now() / 1000) - 20 }] }]; });
      ok(s + ": a new shop scan turns it to Live within half a minute", await until(p, "Live green", 40000), await said(p));
    }
    ok(s + " " + world + ": no script errors", !p.errs.length, p.errs); await p.context().close();
    p = await open(s, { world, w: 2 * MIN, z: 2 * MIN, snapMs: 1500, zenMs: 1500 }); await full(p); await until(p, "Live green", 5000); L = await said(p);
    ok(s + " " + world + ": fresh scans go from Loading to Live, nothing between", only(L, ["Loading", "Live green"]) && L[L.length - 1] === "Live green", L); await p.context().close();
  }
  for (const [plant, t] of [["chat", "a trade chat row seconds old, not from a stream"], ["ahead", "a shop row an hour in the future"]]) {   // (from thread 02's check)
    p = await open(s, { w: 60 * MIN, z: 60 * MIN, snapMs: 1000, plant }); await full(p); await until(p, "Delayed", 5000); await wait(500); L = await said(p); ok(s + ": " + t + " doesn't make it Live", only(L, ["Loading", "Delayed"]) && L[L.length - 1] === "Delayed", L); await p.context().close(); }
  // a page kept in the browser from an earlier visit
  p = await open(s, { w: 60 * MIN, z: 60 * MIN, saved: 180 * MIN, sumMs: 3000, snapMs: 5000 }); await until(p, "Delayed", 4000); L = await said(p); await full(p); await wait(500); const L2 = await said(p);
  ok(s + ": prices kept from an earlier visit say Delayed at once, never Live", L[L.length - 1] === "Delayed" && only(L2, ["Loading", "Delayed"]), [L, L2]); await p.context().close();
  // the other world, while its board is on the way
  p = await open(s, { w: 2 * MIN, z: 60 * MIN, zenMs: 6000 }); await full(p); await until(p, "Live green", 5000); await p.evaluate(() => { window.__said.length = 0; document.querySelector('#worldsw button[data-world="Zenith"]').click(); });
  await p.waitForFunction(() => document.body.classList.contains("altworld") && fmD().snap, null, { timeout: 60000 }); await until(p, "Delayed", 3000); await wait(500); L = await said(p);
  ok(s + ": changing world never carries the old world's Live over", !L.includes("Live green") && L[L.length - 1] === "Delayed", L);
  await p.evaluate(() => { window.__said.length = 0; document.querySelector('#worldsw button[data-world="Windia"]').click(); }); ok(s + ": and back again it is that world's own Live", await until(p, "Live green", 5000), await said(p)); await p.context().close();
  // left open, the connection gone: half an hour after the last scan it says so by itself
  p = await open(s, { w: 29 * MIN + 20, z: 29 * MIN }); await full(p); const was = await until(p, "Live green", 5000); p.net.dead = true;
  ok(s + ": a page left open turns to Delayed when the scans stop, with nothing new arriving", was && await until(p, "Delayed", 75000), await at(p)); await p.context().close();
  // nothing arrives at all
  p = await open(s, { dead: true, w: 0, z: 0 }); await wait(7000); L = await said(p); await until(p, "No prices", 15000); const E = await said(p);
  ok(s + ": with no answer from the server it says Loading, then No prices, never Live or No scans yet", only(L, ["Loading"]) && E[E.length - 1] === "No prices" && only(E, ["Loading", "No prices"]), [L, E]); await p.context().close();
}
(async () => {
  B = await pw[process.env.ENGINE || "chromium"].launch();
  for (const s of (process.argv[2] || "desk,phone").split(",")) await run(s);
  await B.close(); const bad = log.filter((x) => x.startsWith("FAIL")).length; console.log(bad ? bad + " of " + log.length + " FAILED" : "all " + log.length + " passed"); process.exit(bad ? 1 : 0);
})().catch((e) => { console.log("FAIL crashed: " + e.message); process.exit(1); });

// The header's Live, Delayed, Loading and No prices (owner Dec 23 2026): the word follows the newest shop scan of
// the world on screen, from the first screen on. It never shows a green Live for a board that was merely built a moment
// ago, for trade chat or a stream, or for the world just left, and a page left open says Delayed when the scans stop.
// Not known, or known only from an older answer: Loading. A failed download is never "No prices". The age: by tap or keyboard.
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
// A shop price read from a stream is among them unless plant is "quiet"
// scanAt = that same time as the price job works it out; a board from before it was in the file has none (o.oldSnap)
// plant: "chat" = a trade chat row that isn't from a stream, seconds old; "ahead" = a shop row an hour in the future
function board(w, age, clk, plant, old, built) {
  const j = get(API + "snap" + (w === "Zenith" ? "?w=zenith" : "")), now = Math.floor(clk() / 1000) * 1000, talk = new Set(), t = j.cols.t;
  for (const k of ["stream", "chat"]) { const c = j.cols[k]; if (!c) continue; if (c.g) { let at = -1; c.g.forEach((g, n) => { at += g; if (c.v[n]) talk.add(at); }); } else c.forEach((v, n) => v && talk.add(n)); }
  if (!Array.isArray(t)) throw new Error("the pack keeps scan times another way now");
  const own = Math.min(...t.filter((v, n) => !talk.has(n))), first = [...talk][0];
  j.T = now; j.at = now - (built || 60) * 1e3; j.cols.t = t.map((v, n) => talk.has(n) ? (n === first ? 5 : v) : v - own + age);
  if (plant === "chat" && w === "Windia") {   // (Zenith's recorded board has no trade chat)
    const at = (c) => { let k = -1; return c.g.map((g) => (k += g)); }, row = at(j.cols.chat).find((x, n) => j.cols.chat.v[n]); j.cols.t[row] = 5; at(j.cols.stream).forEach((x, n) => { if (x === row) j.cols.stream.v[n] = 0; }); }
  if (plant === "test") { const n = t.findIndex((v, n) => !talk.has(n)); j.words.i.push("Club FM test item"); j.cols.i[n] = j.words.i.length; j.cols.t[n] = 5; }   // the hourly made-up scan, should it ever get this far
  if (!old && !["chat", "test", "ahead"].includes(plant)) j.D.scanAt = now - age * 1e3;
  if (plant === "quiet") j.cols.t = j.cols.t.map((v, n) => talk.has(n) ? v + 1e5 : v);
  if (plant === "ahead") j.cols.t[t.findIndex((v, n) => !talk.has(n))] = -3600;
  if (j.D._lst) { j.D._lst.at = j.at; j.D._lst.lastT = now - (talk.size ? 5e3 : age * 1e3); }
  return { body: JSON.stringify(j), talk: talk.size };
}
// the quick first board: "scan" is the newest shop scan; "last", which an older copy has alone, also counts trade chat (seconds old here)
function early(age, clk, o = {}) { const j = get(LV + "summary-public.json"); j.at = clk() - (o.built || 60) * 1e3; j.kpi = Object.assign({}, j.kpi, { last: clk() - 5e3 }, o.old ? {} : { scan: clk() - age * 1e3 }); return j; }
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
let B;
// o: ages in seconds per world (w, z), how late each answer comes (snapMs, zenMs, sumMs), dead: no data answers at all
async function open(s, o) {
  const desk = s === "desk", c = await B.newContext({ viewport: desk ? { width: 1366, height: 768 } : { width: 390, height: 844 }, hasTouch: !desk, serviceWorkers: "block" }), net = Object.assign({ fast: [] }, o);
  const C0 = Date.now(), clk = () => IX.at + Date.now() - C0 + (o.behind || 0);   // the page's clock starts at the pack's moment with each new context: the answers are made on that clock. behind: how far the player's own clock is behind the server's (less than 0: ahead)
  await FX.use(c, {});
  const J = async (r, ms, make) => { if (ms) await wait(ms); if (net.dead) return r.abort().catch(() => {}); return r.fulfill({ status: 200, contentType: "application/json", headers: HDR, body: make() }).catch(() => {}); };
  await c.route(/classicrank\.com/, (r) => r.fulfill({ status: 200, contentType: "application/json", headers: HDR, body: '{"data":[]}' }));
  await c.route(/^https:\/\/api\.maplefm\.gg\/data\/snap(\?|$)/, async (r) => { const z = /w=zenith/.test(r.request().url()); while (net.snapWait) await wait(50); return J(r, z ? net.zenMs : net.snapMs, () => { const b = board(z ? "Zenith" : "Windia", z ? net.z : net.w, clk, net.plant, net.oldSnap, net.built); if (!z) net.talk = b.talk; return b.body; }); });
  await c.route(/^https:\/\/api\.maplefm\.gg\/data\/snap-status/, (r) => net.status === null ? r.abort() : J(r, 0, () => JSON.stringify(net.status ? net.status(clk) : {})));
  // net.snapWait: the whole board waits until the test lets it go
  // net.hold: an ask for new scans waits until the test answers it (net.asks: let(true) answers, let(false) breaks it off)
  await c.route(/^https:\/\/api\.maplefm\.gg\/data\/fast/, async (r) => { if (net.hold && !(await new Promise((answer) => (net.asks = net.asks || []).push(answer)))) return r.abort().catch(() => {}); return J(r, net.fastMs, () => JSON.stringify({ at: net.noTime ? undefined : clk(), docs: /zenith/.test(r.request().url()) ? [] : net.fast })); });
  await c.route(/live\/data\/summary-public\.json/, (r) => J(r, net.sumMs, () => JSON.stringify(early(net.sum || net.w, clk, { old: net.oldSum }))));
  await c.route(/^https:\/\/api\.maplefm\.gg\/data\/(sig|live)/, (r) => { const g = /sig/.test(r.request().url()); if (net.refuse && !g) return r.fulfill({ status: 503, headers: HDR, body: "{}" }); if (net.dead || (g ? net.noTime : !net.raw)) return r.abort(); return J(r, net.sigMs, () => g ? JSON.stringify({ v: 1, at: clk() }) : JSON.stringify(net.raw(clk))); });
  if (o.empty) await c.route(/\/live\/data\/icons\//, (r) => r.fulfill({ status: 200, contentType: "application/json", headers: HDR, body: "{}" }));   // the made-up item has no picture in the pack
  if (o.empty) await c.route(/^https:\/\/(raw\.githubusercontent\.com\/.*summary|api\.maplefm\.gg\/data\/snap(\?|$))/, (r) => r.fulfill({ status: 404, headers: HDR, body: "" }));
  if (o.newWorld) await c.route(/lifetime-public/, (r) => r.fulfill({ status: 200, contentType: "application/json", headers: HDR, body: "{}" }));
  if (o.dead) await c.route(/^https:\/\/(raw\.githubusercontent\.com|api\.maplefm\.gg)\//, (r) => net.dead || !/data\/(sig|live)/.test(r.request().url()) ? r.abort() : r.fallback());
  await c.route(/^https:\/\/maplefm\.gg\//, (r) => { const u = new URL(r.request().url()); if (/^\/(data|i)\//.test(u.pathname)) return o.dead ? r.abort() : r.fallback(); const f = path.join(R, u.pathname === "/" ? "index.html" : decodeURIComponent(u.pathname)); return fs.existsSync(f) && fs.statSync(f).isFile() ? r.fulfill({ status: 200, contentType: /\.js$/.test(f) ? "text/javascript" : /\.css$/.test(f) ? "text/css" : /\.html$/.test(f) ? "text/html" : "application/octet-stream", body: fs.readFileSync(f) }) : r.fulfill({ status: 404, body: "" }); });
  if (o.empty) await c.route("https://maplefm.gg/robots.txt", (r) => net.stay ? r.abort() : r.fallback());   // front.js loads the page again by itself about 30 seconds in, once this file and the prices' site answer: on a slow machine that's just when the words are read
  const p = await c.newPage(); p.errs = []; p.on("pageerror", (e) => p.errs.push(e.message)); p.net = net;
  // every word the pill ever shows, and whether it was green
  await p.addInitScript((saved) => {
    window.__said = []; if (saved) try { localStorage.setItem("fm-summary", saved); } catch (e) {}
    const see = () => { const l = document.getElementById("livetxt"); if (!l || (!l.textContent && document.readyState === "loading")) return; /* the browser can stop reading the page between the tag and its word: not something it says */ const s = l.textContent + (document.getElementById("livepill").classList.contains("stale") ? "" : " green"), a = window.__said; if (a[a.length - 1] !== s) { a.push(s); window.__at = Date.now(); } };
    new MutationObserver(see).observe(document, { subtree: true, childList: true, characterData: true, attributes: true, attributeFilter: ["class"] });
  }, o.saved ? JSON.stringify(early(o.saved, clk, { built: o.saved, old: o.oldSum })) : "");
  if (s === "slow" && !process.env.ENGINE) await (await c.newCDPSession(p)).send("Emulation.setCPUThrottlingRate", { rate: 4 });
  await p.goto("https://maplefm.gg/" + (o.world === "Zenith" ? "?w=zenith" : ""), { waitUntil: "domcontentloaded" });
  return p;
}
const said = (p) => p.evaluate(() => window.__said), full = (p) => p.waitForFunction(() => window.fmD && fmD() && fmD().snap && fmD().list.length > 20, null, { timeout: 90000 });
const until = (p, w, ms) => p.waitForFunction((w) => { const a = window.__said; return a[a.length - 1] === w; }, w, { timeout: ms }).then(() => true, () => false);
const at = (p) => p.evaluate(() => [window.__said, document.getElementById("livepill").title, Math.round(performance.now() / 1000), document.hidden]);
const title = (p) => p.evaluate(() => document.getElementById("livepill").title);
const fr = (p) => p.evaluate(() => document.documentElement.classList.contains("fr"));   // the redesigned front page, which says it in words
const only = (L, W) => L.every((x) => W.includes(x));
// the age by a tap, by Enter and by Space: whole on the screen, closed by Escape, a tap elsewhere or leaving it
async function tip(s, p) {
  if (await fr(p)) {   // the sign stands in the header, left of the worlds, and no line about old prices pushes the page down
    const g = await p.evaluate(() => { const r = (e) => e.getBoundingClientRect(), a = r(document.getElementById("livepill")), w = r(document.getElementById("worldsw")), o = document.getElementById("oldline"); return { left: a.left > 0 && a.right <= w.left + 1, row: a.top < w.bottom && a.bottom > w.top, line: o.getClientRects().length > 0 }; });
    ok(s + ": the sign stands left of the worlds, in the same row", g.left && g.row, g); ok(s + ": no line about old prices under the header", !g.line, g);
  }
  const b = p.locator("#livepill"), t = p.locator("#livetip"), press = () => s === "desk" ? b.click() : b.tap(), see = () => t.isVisible(), W = p.viewportSize();
  await p.evaluate(() => scrollTo(0, 0)); await press(); const words = await t.innerText().catch(() => ""); ok(s + ": a tap says how old the newest scan is", /^No new shop scans in the last 30 minutes\. Newest shop scan in Windia: 1 hour ago\./.test(words), words);
  for (const w of s === "desk" ? [1024, W.width] : [320, 360, W.width]) { await p.setViewportSize({ width: w, height: W.height }); await wait(150); const r = await t.evaluate((e) => { const a = e.getBoundingClientRect(), top = document.elementFromPoint(a.left + a.width / 2, a.top + a.height / 2); return [Math.round(a.left), Math.round(a.right), innerWidth, e.contains(top), document.documentElement.scrollWidth - innerWidth]; }); ok(s + " " + w + " px: that line is whole and on top of the page", r[0] >= 0 && r[1] <= r[2] && r[3] && r[4] <= 0, r); }
  await press(); ok(s + ": a second tap closes it", !(await see())); await press(); await p.mouse.click(W.width / 2, W.height - 120); ok(s + ": a tap elsewhere closes it", !(await see())); await p.keyboard.press("Escape");
  await b.focus(); for (const k of ["Enter", "Space"]) { await p.keyboard.press(k); const on = await see(), ex = await b.getAttribute("aria-expanded"); await p.keyboard.press("Escape"); ok(s + ": " + k + " opens it, Escape closes it, the keyboard stays there", on && ex === "true" && !(await see()) && await p.evaluate(() => document.activeElement.id) === "livepill", [on, ex]); }
  const nm = await p.getByRole("button", { name: "Delayed", exact: true }).count(); ok(s + ": it is a button called what it shows", nm === 1, nm);
  // the words against the colour behind them
  for (const dark of [0, 1]) for (const live of [0, 1]) { const c = await p.evaluate(([d, l]) => { const h = document.documentElement, b = document.getElementById("livepill"), was = [h.dataset.theme, b.className]; b.style.transition = "none"; h.dataset.theme = d ? "dark" : "light"; b.classList.toggle("stale", !l); const s = getComputedStyle(b), L = (x) => { const v = x.match(/[\d.]+/g).slice(0, 3).map((n) => { n /= 255; return n <= .04045 ? n / 12.92 : ((n + .055) / 1.055) ** 2.4; }); return .2126 * v[0] + .7152 * v[1] + .0722 * v[2]; }, back = (e) => { const c = getComputedStyle(e).backgroundColor; return /, 0\)$|transparent/.test(c) && e.parentElement ? back(e.parentElement) : c; }, a = [L(s.color), L(back(b))].sort((x, y) => y - x); if (was[0]) h.dataset.theme = was[0]; else delete h.dataset.theme; b.className = was[1]; const r = +((a[0] + .05) / (a[1] + .05)).toFixed(2); b.style.transition = ""; return [r, /, 0\)$|transparent/.test(s.backgroundColor)]; }, [dark, live]); ok(s + (dark ? " dark" : " light") + (live ? " green" : " yellow") + ": the words stand out at least 4.5 to 1", c[0] >= 4.5, c); if (await fr(p)) ok(s + (dark ? " dark" : " light") + (live ? " green" : " yellow") + ": no box of its own color", c[1], c); }
}
// the cases that mostly wait (a minute left open, twenty seconds away, a new try after a minute) run beside the others
async function run(s) { const beside = [away, leftOpen, nothing, clocks, outage, line].map((f) => f(s).then(() => 0, (e) => e)); await sights(s); for (const e of await Promise.all(beside)) if (e) throw e; }
async function sights(s) {
  let p, L;
  for (const world of ["Windia", "Zenith"]) {
    p = await open(s, { world, w: 60 * MIN, z: 60 * MIN, snapMs: 2500, zenMs: 2500 }); await full(p); await until(p, "Delayed", 5000); await wait(800); L = await said(p);
    ok(s + " " + world + ": scans an hour old are Delayed from the first screen on, never Live or No scans yet", only(L, ["Loading", "Delayed"]) && L[L.length - 1] === "Delayed", L);
    if (world === "Windia") ok(s + ": trade chat and stream rows seconds old don't count as scans (" + p.net.talk + " in the pack)", p.net.talk > 0 && L[L.length - 1] === "Delayed", L);
    ok(s + " " + world + ": the age beside it is the newest shop scan's", (await title(p)).includes("Newest shop scan in " + world + ": 1 hour ago."), await title(p));
    if (world === "Windia") await tip(s, p);
    if (world === "Windia") {   // a scan lands: Live again, without a new board
      const at = await p.evaluate(() => [fmD().list.find((x) => x.typ > 1000 && !x.equip && (x.asks || []).length > 3).item, Date.now() / 1000]), doc = (r) => ({ at: new Date().toISOString(), src: "watcher-shop", who: "Tester", inbox: "odd", rows: [Object.assign({ s: "Oddly", p: 5000, q: 1, r: "FM3", c: 2 }, r)] });
      p.net.fast = [doc({ i: at[0] }), doc({ i: at[0], t: Math.round(at[1]) + 3600 }), doc({ i: at[0], t: "soon" }), doc({ i: "Club FM test item", t: Math.round(at[1]) - 5 })]; await wait(24000);
      ok(s + ": a scan without a time, one from the future and the hourly made-up one don't turn it to Live", (await said(p)).slice(-1)[0] === "Delayed" && !(await said(p)).includes("Live green"), await said(p));
      p.net.fast = await p.evaluate(() => { const i = fmD().list.find((x) => x.typ > 1000 && !x.equip && (x.asks || []).length > 3); return [{ at: new Date().toISOString(), src: "watcher-shop", who: "Tester", inbox: "fast-test", rows: [{ s: "FreshShop", i: i.item, p: Math.round(i.typ * 2), q: 1, t: Math.floor(Date.now() / 1000) - 20 }] }]; });
      ok(s + ": a new shop scan turns it to Live within half a minute", await until(p, "Live green", 40000), await said(p));
    }
    ok(s + " " + world + ": no script errors", !p.errs.length, p.errs); await p.context().close();
    p = await open(s, { world, w: 2 * MIN, z: 2 * MIN, snapMs: 1500, zenMs: 1500 }); await full(p); await until(p, "Live green", 5000); L = await said(p);
    ok(s + " " + world + ": fresh scans go from Loading to Live, nothing between", only(L, ["Loading", "Live green"]) && L[L.length - 1] === "Live green", L);
    const lt = await title(p); ok(s + " " + world + ": Live says only what was seen, never that anyone is scanning now", lt === "Newest shop scan in " + world + ": 2 minutes ago.", lt); await p.context().close();
  }
  for (const [plant, t] of [["chat", "a trade chat row seconds old, not from a stream"], ["ahead", "a shop row an hour in the future"], ["test", "the hourly made-up scan"]]) {   // (from thread 02's check)
    p = await open(s, { w: 60 * MIN, z: 60 * MIN, snapMs: 1000, plant }); await full(p); await until(p, "Delayed", 5000); await wait(500); L = await said(p); ok(s + ": " + t + " doesn't make it Live", only(L, ["Loading", "Delayed"]) && L[L.length - 1] === "Delayed", L); await p.context().close(); }
  // an older answer: a copy kept from an earlier visit, and a server file from before "scan" was in it. Loading until the server says how things are now
  p = await open(s, { w: 60 * MIN, z: 60 * MIN, saved: 180 * MIN, sumMs: 9000, snapWait: true }); await p.waitForFunction(() => window.fmD && fmD() && fmD().preview && fmD().list.length > 20, null, { timeout: 30000 }); await wait(500); L = await said(p); const T1 = await title(p); p.net.snapWait = false; await full(p); await until(p, "Delayed", 5000); const L2 = await said(p);
  ok(s + ": prices kept from an earlier visit say Loading until the server answers, then Delayed", only(L, ["Loading"]) && L2[L2.length - 1] === "Delayed" && only(L2, ["Loading", "Delayed"]), [L, L2]); ok(s + ": and how old those kept prices are can be read meanwhile", /Looking for newer scans\. Newest shop scan in Windia: 3 hours ago/.test(T1), T1); await p.context().close();
  p = await open(s, { w: 60 * MIN, z: 60 * MIN, oldSum: true, snapMs: 5000 }); await p.waitForFunction(() => window.fmD && fmD() && fmD().preview && fmD().list.length > 20, null, { timeout: 30000 }); await wait(700); L = await said(p); await full(p); await until(p, "Delayed", 5000); const L3 = await said(p);
  ok(s + ": a server file without the shop scan's time says Loading, not Live from trade chat", only(L, ["Loading"]) && L3[L3.length - 1] === "Delayed" && only(L3, ["Loading", "Delayed"]), [L, L3]); await p.context().close();
  // old scans are said by the sign alone: a line about them moved everything under it up and down (seen live, Dec 26 2026)
  for (const world of ["Windia", "Zenith"]) {
    p = await open(s, { world, w: 60 * MIN, z: 60 * MIN, built: 300, snapMs: 1500, zenMs: 1500, hold: true }); if (!(await fr(p))) { await p.context().close(); break; }
    await p.evaluate(() => { const o = document.getElementById("oldline"), S = window.__line = []; const f = () => { const v = !o.hidden && o.offsetHeight > 0; if (S[S.length - 1] !== v) S.push(v); requestAnimationFrame(f); }; f(); });
    await full(p); await wait(1500); const mid = await p.evaluate(() => [document.getElementById("livepill").dataset.say, document.getElementById("oldline").textContent, window.__line.slice()]); p.net.hold = false; (p.net.asks || []).forEach((f) => f(true)); await until(p, "Delayed", 12000); await wait(500); const end = await p.evaluate(() => window.__line), up = (x) => x.join().replace(/^false,?/, "");
    if (world === "Windia") ok(s + ": the sign asks, then says Delayed, and no line about old prices moves the page", mid[0] === "Loading" && up(mid[2]) === "" && up(end) === "" && /: 1 hour ago/.test(await title(p)), [mid, end, await title(p)]);
    else ok(s + " Zenith: the same, with Zenith's age", up(end) === "" && /in Zenith: 1 hour ago/.test(await title(p)), [mid, end, await title(p)]);
    p.net.fast = await p.evaluate(() => { const i = fmD().list.find((x) => x.typ > 1000 && !x.equip && (x.asks || []).length); return [{ at: new Date().toISOString(), src: "watcher-shop", who: "Tester", inbox: "fast-line", rows: [{ s: "FreshShop", i: i.item, p: Math.round(i.typ * 2), q: 1, t: Math.floor(Date.now() / 1000) - 20 }] }]; });
    if (world === "Windia") { const live = await until(p, "Live green", 40000); await wait(300); ok(s + ": and a new shop scan makes it Live", live && !(await p.locator("#oldline").isVisible()), await said(p)); }
    await p.context().close();
  }
  // new scans after a break: the quick first prices still know only the old one. The line never comes, so nothing jumps (seen live, Dec 26 2026)
  p = await open(s, { sum: 60 * MIN, w: 2 * MIN, z: 60 * MIN, snapMs: 3000 }); if (await fr(p)) {
    await p.evaluate(() => { const o = document.getElementById("oldline"); window.__line = 0; (function f() { if (!o.hidden && o.offsetHeight) window.__line++; requestAnimationFrame(f); })(); });
    await p.waitForFunction(() => window.fmD && fmD() && fmD().preview && fmD().list.length > 20, null, { timeout: 30000 }); await until(p, "Delayed", 2000); const first = await said(p); await full(p); await until(p, "Live green", 12000); await wait(300);
    const n = await p.evaluate(() => window.__line); ok(s + ": new scans after a break, with older first prices: the line about old prices never comes", n === 0 && first.includes("Delayed") && (await said(p)).slice(-1)[0] === "Live green", [n, first, await said(p)]); } await p.context().close();
  // the other world, while its board is on the way
  p = await open(s, { w: 2 * MIN, z: 60 * MIN, zenMs: 15000 }); await full(p); await until(p, "Live green", 5000); await p.evaluate(() => { window.__said.length = 0; document.querySelector('#worldsw button[data-world="Zenith"]').click(); });
  await p.waitForFunction(() => document.body.classList.contains("altworld") && fmD().snap, null, { timeout: 60000 }); await until(p, "Delayed", 3000); await wait(500); L = await said(p);
  ok(s + ": changing world never carries the old world's Live over: Loading until the new world's own time is there", L[0] === "Loading" && !L.includes("Live green") && L[L.length - 1] === "Delayed", L);
  await p.evaluate(() => { window.__said.length = 0; document.querySelector('#worldsw button[data-world="Windia"]').click(); }); ok(s + ": and back again it is that world's own Live", await until(p, "Live green", 5000), await said(p)); await p.context().close();
  // the server answers and has none
  p = await open(s, { empty: true, w: 0, z: 0, newWorld: true, raw: () => ({}) }); const none = await until(p, "No prices", 30000); L = await said(p); ok(s + ": No prices only when the server answered and has none", none && only(L, ["Loading", "No prices"]) && (await title(p)) === "There are no prices for Windia yet.", [L, await title(p)]); 
  if (await fr(p)) { await p.locator("#empty", { hasText: "yet" }).waitFor({ timeout: 12000 }).catch(() => {}); const x = await p.locator("#empty").innerText(); ok(s + ": and the front page says there are none yet, not that they failed to load", /^No Windia prices yet\s+Prices show here as players scan/.test(x) && !/loading|down/.test(x), x); }
  await p.context().close();
  // a page that builds the board itself from the scans: a row without a time of its own carries its upload's, seconds old,
  // and is no proof that a shop was just scanned (the price job leaves such rows out before that: tests/scan-time.py)
  const doc = (clk, inbox, sec, rows) => ({ at: new Date(clk() - sec * 1e3).toISOString(), src: "watcher-shop", who: "Tester", inbox, rows }), old = (clk) => Array.from({ length: 9 }, (x, k) => ({ s: "Shop" + k, i: "Steel Plate", p: 1e5 + k, q: 1, t: Math.floor(clk() / 1000) - 3600 - k * 4000, r: "FM3", c: 2 }));
  p = await open(s, { empty: true, w: 0, z: 0, raw: (clk) => ({ "data/inbox.json": [doc(clk, "aaaa", 3500, old(clk)), doc(clk, "aaab", 5, [{ s: "Timeless", i: "Steel Plate", p: 100500, q: 1, r: "FM4", c: 2 }])] }) });
  await until(p, "Delayed", 30000); await wait(1500); L = await said(p); const T = await title(p), there = await p.evaluate(() => fmD().L.some((l) => l.s === "Timeless" && l.tx === false && l.t > Math.max(...fmD().L.filter((x) => x.s !== "Timeless").map((x) => x.t))));
  ok(s + ": a row without a time of its own is there, the newest of all, and doesn't make it Live", there && only(L, ["Loading", "Delayed"]) && L[L.length - 1] === "Delayed" && T.includes("in Windia: 1 hour ago."), [there, L, T]); await p.context().close();
}
// a player's own clock can be wrong, and the server's time can be missing: never Live by guessing
async function clocks(s) {
  const H = 60 * MIN * 1e3; let p, L;
  for (const [how, behind] of [["3 hours behind", 3 * H], ["40 minutes behind", 40 * 6e4], ["3 hours ahead", -3 * H]]) for (const w of s === "slow" ? [60] : [60, 2]) {
    p = await open(s, { w: w * MIN, z: w * MIN, snapMs: 1200, behind }); const want = w === 60 ? "Delayed" : "Live green"; await full(p); await until(p, want, 9000); await wait(300); L = await said(p); const T = await title(p);
    ok(s + ": device clock " + how + ", newest scan " + w + " minutes old: " + want + ", with the true age", L[L.length - 1] === want && only(L, ["Loading", want]) && T.includes("in Windia: " + (w === 60 ? "1 hour" : "2 minutes") + " ago."), [L, T]);
    if (w === 2 && behind > 0) { await p.evaluate(() => { const R = Date.now; Date.now = () => R() - 72e5; document.dispatchEvent(new Event("visibilitychange")); }); await wait(500); ok(s + ": and when the clock is set back further while the page is open the age stays true", (await title(p)).endsWith("2 minutes ago."), await title(p)); }
    await p.context().close();
  }
  // exactly 30 minutes is Delayed, a thousandth of a second less is Live. Both clocks are stopped, and what time the sign
  // takes it to be is found from its own words: "1 minute ago" begins at 60,000 thousandths
  p = await open(s, { w: 2 * MIN, z: 2 * MIN }); await full(p); await until(p, "Live green", 9000); await wait(500);
  const edge = await p.evaluate(() => {
    const N = Date.now(), P = performance.now(); Date.now = () => N; performance.now = () => P;
    const D = fmD(), b = document.getElementById("livepill"), say = (t) => { D._scanF = 0; D._scanT = t; document.dispatchEvent(new Event("visibilitychange")); return [document.getElementById("livetxt").textContent, b.title]; };
    let lo = N - 6e5, hi = N + 6e5; while (hi - lo > 1) { const m = Math.floor((lo + hi) / 2); if (/less than a minute/.test(say(m)[1])) hi = m; else lo = m; }
    const now = lo + 6e4; return { at: say(now - 18e5), before: say(now - 18e5 + 1), after: say(now - 18e5 - 1) };
  });
  ok(s + ": exactly 30 minutes is Delayed, a thousandth of a second less is Live", edge.at[0] === "Delayed" && edge.after[0] === "Delayed" && edge.before[0] === "Live" && /30 minutes ago/.test(edge.at[1]) && /29 minutes ago/.test(edge.before[1]), edge); await p.context().close();
  // the time comes late: Loading until then. It never comes: Loading, and it says why. A board that is itself 30 minutes newer than its last scan is proof enough
  p = await open(s, { w: 2 * MIN, z: 2 * MIN, sigMs: 15000, fastMs: 15000 }); await full(p); await wait(1500); L = await said(p); const late = await until(p, "Live green", 30000); ok(s + ": the server's time comes late: Loading until it is there, then Live", only(L, ["Loading"]) && late, [L, await said(p)]); await p.context().close();
  p = await open(s, { w: 2 * MIN, z: 2 * MIN, noTime: true }); await full(p); await wait(11000); L = await said(p); let T = await title(p); ok(s + ": the server's time never comes: never Live, and it says why", only(L, ["Loading"]) && /can't check the time with the price server/.test(T), [L, T]); await p.context().close();
  p = await open(s, { w: 60 * MIN, z: 60 * MIN, noTime: true }); await full(p); await until(p, "Delayed", 9000); L = await said(p); T = await title(p); ok(s + ": an old scan is still called old then", L[L.length - 1] === "Delayed" && /at least \d+ minutes ago|at least 1 hour ago/.test(T), [L, T]); await p.context().close();
  // stream prices keep coming while no shop is scanned: Delayed, and it says what the sign is about
  p = await open(s, { w: 60 * MIN, z: 60 * MIN, }); await full(p); await until(p, "Delayed", 9000); await wait(300); T = await title(p); ok(s + ": stream prices are newer: still Delayed, and it says that it counts shop scans only", (await said(p)).slice(-1)[0] === "Delayed" && T === "No new shop scans in the last 30 minutes. Newest shop scan in Windia: 1 hour ago. Prices read from streams are newer. This sign counts shop scans only.", T); await p.context().close();
  p = await open(s, { w: 60 * MIN, z: 60 * MIN, plant: "quiet" }); await full(p); await until(p, "Delayed", 9000); await wait(300); T = await title(p); ok(s + ": no newer stream prices: nothing about them", T === "No new shop scans in the last 30 minutes. Newest shop scan in Windia: 1 hour ago.", T); await p.context().close();
  // a board from before the scan's time was in the file: worked out from its rows
  p = await open(s, { w: 2 * MIN, z: 2 * MIN, oldSnap: true }); await full(p); ok(s + ": a board file from before this version still turns Live by its own rows", await until(p, "Live green", 9000), await said(p)); await p.context().close();
}
async function away(s) {
  // back after a long time away: Loading while the server is asked, then what it says
  const p = await open(s, { w: 60 * MIN, z: 60 * MIN }); await full(p); await until(p, "Delayed", 8000); await wait(20000);
  // put away (hidden) and back, as a browser says it
  const gone = (ms) => p.evaluate((ms) => { const D = fmD(); D._heard = D.snapAt = Date.now() - ms; Object.defineProperty(document, "hidden", { configurable: true, get: () => true }); document.dispatchEvent(new Event("visibilitychange")); delete document.hidden; window.__said.length = 0; document.dispatchEvent(new Event("visibilitychange")); }, ms);
  // the answers wait for the test, so a busy computer can't let one in before the look (Dec 26 2026: 700 ms against 1.5 s wasn't enough on GitHub)
  p.net.hold = true; await gone(6e5); await wait(700); const L = await said(p); p.net.hold = false; (p.net.asks || []).forEach((f) => f(true)); const back = await until(p, "Delayed", 9000); ok(s + ": back on a page left for ten minutes: Loading while it asks, then Delayed when there is nothing newer", L[L.length - 1] === "Loading" && back && !(await said(p)).includes("Live green"), [L, await said(p)]);
  // a phone put away while the page was asking: that old question breaks off on the way back, and says nothing about now
  const hide = () => p.evaluate(() => { Object.defineProperty(document, "hidden", { configurable: true, get: () => true }); document.dispatchEvent(new Event("visibilitychange")); });
  const says = async (x) => { for (let k = 0; k < 90; k++) { if (x.test(await title(p))) return true; await wait(100); } return false; };
  p.net.asks = []; p.net.hold = true; for (let k = 0; k < 300 && !p.net.asks.length; k++) await wait(100); await hide(); await wait(18500); await gone(6e5); for (let k = 0; k < 60 && p.net.asks.length < 2; k++) await wait(100);
  const asked = p.net.asks.length; p.net.asks[0](false); await wait(500); const M = await said(p), why = await title(p); p.net.hold = false; p.net.asks.slice(1).forEach((f) => f(true)); const then = await says(/^No new shop scans/);
  ok(s + ": back while an older question breaks off: still Loading until the new one is answered", asked === 2 && M[M.length - 1] === "Loading" && then, [asked, M, why, await title(p)]);
  // Back from another page: the browser signals twice, visible and a moment later pageshow, and the page asks after the first. The answer to that counts
  const show = (ms) => p.evaluate((ms) => { delete document.hidden; const D = fmD(); D._heard = D.snapAt = Date.now() - ms; window.__said.length = 0; document.dispatchEvent(new Event("visibilitychange")); return new Promise((r) => setTimeout(() => { window.dispatchEvent(new PageTransitionEvent("pageshow", { persisted: true })); r(); }, 5)); }, ms);
  const sent = async (n) => { for (let k = 0; k < 60 && p.net.asks.length < n; k++) await wait(100); return p.net.asks.length; };
  await hide(); await wait(18500); p.net.asks = []; p.net.hold = true; await show(6e5); const one = await sent(1); await wait(600); const B0 = await said(p); p.net.asks.forEach((f) => f(true)); const quick = await until(p, "Delayed", 5000), B = await title(p);
  ok(s + ": Back from another page: Loading, then what the first answer says", one === 1 && B0[B0.length - 1] === "Loading" && quick && /^No new shop scans/.test(B), [one, B0, quick, B]);
  // away a second time before the answer came: the question from the first time back is an old one by then
  await hide(); await wait(18500); p.net.asks = []; await show(6e5); const first = await sent(1); await hide(); await wait(18500); await show(6e5); const second = await sent(2); p.net.asks[0](false); await wait(500); const Z = await said(p), zt = await title(p); p.net.hold = false; p.net.asks.slice(1).forEach((f) => f(true)); const end = await says(/^No new shop scans/);
  ok(s + ": away twice before an answer: the older question breaking off says nothing", first === 1 && second === 2 && Z[Z.length - 1] === "Loading" && end, [first, second, Z, zt, await title(p)]);
  await p.context().close();
}
// the front page never says more than is known: "haven't loaded" goes once they have, also when the server's time never comes, and
// back after hours away the sign doesn't give the age from before, not even while the server is being asked
async function line(s) {
  const says = (p) => p.evaluate(() => { const o = document.getElementById("oldline"); return o.hidden ? "" : o.textContent; });
  const p = await open(s, { w: 2 * MIN, z: 2 * MIN, built: 300, snapWait: true, noTime: true }); if (!(await fr(p))) return p.context().close();
  await p.waitForFunction(() => /haven't loaded/.test(document.getElementById("oldline").textContent), null, { timeout: 60000 }).catch(() => {}); const before = await says(p); p.net.snapWait = false; await full(p); await wait(1000); const soon = await says(p); await wait(9500); const later = await says(p);
  ok(s + ": the line that the newest prices haven't loaded goes as soon as they have", /haven't loaded/.test(before) && !/haven't loaded/.test(soon + later), [before, soon, later]); await p.context().close();
  const q = await open(s, { w: 60 * MIN, z: 60 * MIN, built: 300 }); await full(q); await until(q, "Delayed", 30000); await wait(9000); q.net.hold = true; const was = await title(q);
  await q.evaluate(() => { const D = fmD(); Object.defineProperty(document, "hidden", { configurable: true, get: () => true }); document.dispatchEvent(new Event("visibilitychange")); D._heard = D.snapAt = Date.now() - 72e5; D._scanF = 0; D._scanT = Date.now() - 3.5 * 36e5; delete document.hidden; document.dispatchEvent(new Event("visibilitychange")); });
  await wait(700); const back = await title(q), sign = await q.evaluate(() => document.getElementById("livepill").dataset.say); ok(s + ": back after hours away the sign gives today's age, not the one from before", /: 1 hour ago/.test(was) && sign === "Loading" && /: 3 hours ago/.test(back), [was, sign, back]);
  q.net.hold = false; (q.net.asks || []).forEach((f) => f(true)); await q.context().close();
}
async function leftOpen(s) {
  // left open, the connection gone: on the minute half an hour after the last scan it says so by itself
  const p = await open(s, { w: 29 * MIN + 20, z: 29 * MIN }); await full(p); const was = await until(p, "Live green", 15000); const T = await p.evaluate(() => Math.max(...fmD().L.filter((l) => !l.chat && !l.stream && l.t < Date.now()).map((l) => l.t))); p.net.dead = true;
  // the browser's own alarm for that minute: with many pages open at once a slow machine rings every alarm seconds late, the sign's too
  await p.evaluate((T) => { setTimeout(() => { window.__rang = Date.now(); }, Math.max(0, T + 30 * 6e4 - Date.now())); }, T);
  const went = was && await until(p, "Delayed", 75000); await p.waitForFunction(() => window.__rang, null, { timeout: 10000 }).catch(() => {}); const [late, slow] = await p.evaluate((T) => [window.__at - T - 30 * 6e4, Math.max(0, window.__rang - T - 30 * 6e4)], T); ok(s + ": a page left open turns to Delayed when the scans stop, with nothing new arriving", went, await at(p)); ok(s + ": exactly at 30 minutes, not at the next look", late >= 0 && late - slow < 2500, [late, slow]);
  // cut off for longer: it can't know that nobody scanned, so it doesn't say so
  await p.evaluate(() => { const D = fmD(); D._heard = D.snapAt = Date.now() - 18e4; document.dispatchEvent(new Event("visibilitychange")); }); await wait(9000); const cut = await title(p); ok(s + ": cut off from the server it says it can't reach the newest scans, not that there were none", /^This page can't reach the newest scans right now\. Newest shop scan in Windia: \d+ minutes ago\.$/.test(cut), cut);
  if (await fr(p)) { const x = (await p.locator("#oldline").innerText()).replace(/\s/g, " "); ok(s + ": and so does the line on the front page", /^This page can't reach the newest scans\. Newest shop scan in Windia: \d+ minutes ago\.$/.test(x), x); }
  await p.context().close();
}
async function outage(s) {
  // the server is up but can't reach its own store: it answers with an empty list, the same as for a world nobody has scanned.
  // "yet" only for a world the server never had a finished board for (owner, Dec 24 2026). All others: missing right now, with the last update where it is known
  const E = (w) => () => ({ ["data/inbox" + (w === "Zenith" ? "-zenith" : "") + ".json"]: [] }), ago = (h) => (clk) => ({ at: clk() - h * 36e5, ok: true, bytes: 5e6 }), N = " right now. The page tries again every minute.", list = (p) => p.evaluate(() => { const e = document.getElementById("empty"); return e.offsetHeight ? e.innerText.replace(/\s+/g, " ").trim() : ""; });
  const one = async (w, status, word, box, words, o = {}) => { const p = await open(s, Object.assign({ world: w, empty: true, stay: true, w: 0, z: 0, raw: E(w), status }, o)); const there = await until(p, word, 60000); if (word === "Loading") await wait(12000); else await wait(1500); const got = [await said(p), await title(p), await list(p)]; p.net.stay = false; 
    // the redesigned page has the way to try again beside the words, and says in its own words that nothing loads
    if (await fr(p)) words = (word === "Loading" ? "Prices aren't loading right now Your connection or our price server may be down. This page keeps trying." + words.slice(words.indexOf(" Last ")) : words) + " Try again";
    return [p, there && only(got[0], ["Loading", word]) && got[1] === box && got[2] === words, got]; };
  await Promise.all(["Windia", "Zenith"].map(async (w) => {
    const L2 = " Last successful update: 2 hours ago."; let p, y, g;
    [p, y, g] = await one(w, ago(2), "No prices", "No prices for " + w + N + L2, "No " + w + " prices right now This page tries again every minute." + L2); ok(s + " " + w + ": an empty answer for a world that has had prices: missing right now, with the last update, never none yet", y, g);
    if (s !== "slow") { await wait(8000); p.net.raw = (clk) => ({ ["data/inbox" + (w === "Zenith" ? "-zenith" : "") + ".json"]: [{ at: new Date(clk() - 5e3).toISOString(), src: "watcher-shop", who: "Tester", inbox: "aaaa", rows: Array.from({ length: 9 }, (x, k) => ({ s: "Shop" + k, i: "Steel Plate", p: 1e5 + k, q: 1, t: Math.floor(clk() / 1000) - 60 - k * 4000, r: "FM3", c: 2 })) }] }); ok(s + " " + w + ": and it does look again: Live once the prices are back, though the server's stamp never moved, with nine rows, the oldest nine hours old", await until(p, "Live green", 80000) && await p.evaluate(() => fmD().L.filter((l) => /^Shop/.test(l.s)).length === 9), await at(p)); } await p.context().close();
    [p, y, g] = await one(w, null, "No prices", "No prices for " + w + N, "No " + w + " prices right now This page tries again every minute."); ok(s + " " + w + ": and when the last update isn't known it says nothing about one", y, g); await p.context().close();
    [p, y, g] = await one(w, (clk) => ({ at: clk() - 6e4, error: "size" }), "No prices", "No prices for " + w + N, "No " + w + " prices right now This page tries again every minute."); ok(s + " " + w + ": a board that was refused is no successful update", y, g); await p.context().close();
    [p, y, g] = await one(w, () => ({}), "No prices", "There are no prices for " + w + " yet.", "No " + w + " prices yet Prices show here as players scan its Free Market.", { newWorld: true }); ok(s + " " + w + ": a world the server never had a board for: none yet", y, g); await p.context().close();
    [p, y, g] = await one(w, () => ({}), "No prices", "No prices for " + w + N, "No " + w + " prices right now This page tries again every minute."); ok(s + " " + w + ": no board known, but its totals count priced items: not a new world, so not none yet", y, g); await p.context().close();
    [p, y, g] = await one(w, ago(5), "Loading", "Prices didn't load. The page tries again every minute. Last successful update: 5 hours ago.", "No " + w + " prices right now This page tries again every minute. Last successful update: 5 hours ago.", { raw: () => { throw 0; }, refuse: true }); ok(s + " " + w + ": a failed download stays Loading, and also says when the last update was", y, g); await p.context().close();
  }));
}
async function nothing(s) {
  // nothing arrives at all: that is not the same as having no prices
  const p = await open(s, { dead: true, w: 0, z: 0 }); await wait(12500); const L = await said(p); const why = await title(p);
  ok(s + ": with no answer from the server it stays Loading, never No prices, Live or No scans yet", only(L, ["Loading"]), L); ok(s + ": and says that the prices didn't load and that it tries again", why === "Prices didn't load. The page tries again every minute.", why);
  if (await fr(p)) { const x = await p.locator("#empty").innerText(); ok(s + ": and the front page says they aren't loading, not that there are none", /^Prices aren't loading right now/.test(x), x); }
  p.net.dead = false; p.net.raw = (clk) => ({ "data/inbox.json": [{ at: new Date(clk() - 5e3).toISOString(), src: "watcher-shop", who: "Tester", inbox: "aaaa", rows: Array.from({ length: 9 }, (x, k) => ({ s: "Shop" + k, i: "Steel Plate", p: 1e5 + k, q: 1, t: Math.floor(clk() / 1000) - 60 - k * 4000, r: "FM3", c: 2 })) }] });
  if (s !== "slow") ok(s + ": it does try again: Live once a new scan arrives", await until(p, "Live green", 80000), await at(p)); await p.context().close();
}
(async () => {
  B = await pw[process.env.ENGINE || "chromium"].launch();
  await Promise.all((process.argv[2] || "desk,phone").split(",").map(run));
  await B.close(); const bad = log.filter((x) => x.startsWith("FAIL")).length; console.log(bad ? bad + " of " + log.length + " FAILED" : "all " + log.length + " passed"); process.exit(bad ? 1 : 0);
})().catch((e) => { console.log("FAIL crashed: " + e.stack); process.exit(1); });

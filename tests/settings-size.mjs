// A long-time player's saved settings stay under the server's 60,000-character limit (Dec 22 2026). Made-up account
// and data; the real Worker and the real page. Reproduced on the page before this change: the account copy held a
// "watchlist moves already seen" mark for every move of every day, never trimmed, and every scanner's tier
// (fm-tiers-seen, saved again on each board refresh). Past 60,000 characters the server refused every later save.
// Checks:
//   1. the first save of a browser carrying 258 trades, months of old move marks and 750 scanners' tiers is accepted;
//   2. the account keeps every trade;
//      and every position: what is still held, worked out here from the trades: how many, at what price, since when;
//   3. the account copy has no fm-tiers-seen, and this browser still has it (moves are still celebrated here);
//   4. the account copy keeps today's move marks and none older than 3 days, also in this browser;
//   5. a trade logged afterwards reaches the account; no page errors.
// Run: FIXTURE=market-a NODE_PATH=$(npm root -g) node --experimental-sqlite tests/settings-size.mjs
import { createRequire } from "module"; import { fileURLToPath } from "url"; import fs from "fs"; import path from "path";
const rq = createRequire(import.meta.url), pw = rq("playwright"), R = path.join(path.dirname(fileURLToPath(import.meta.url)), ".."), fx = rq("./fixture.cjs");
const { makeRig } = await import("./signedin/rig.mjs");
let fails = 0; const ok = (n, c, x) => { console.log((c ? "ok   " : "FAIL ") + n + (c ? "" : " | " + JSON.stringify(x))); if (!c) fails++; };
if (fx.mode !== "replay") { console.log("FAIL settings-size needs FIXTURE=<pack>"); process.exit(1); }
const TYPE = { ".json": "application/json", ".html": "text/html", ".css": "text/css", ".js": "application/javascript", ".png": "image/png" };
const b = fx.attach(await pw.chromium.launch());
const c = await b.newContext({ viewport: { width: 1280, height: 900 } });
await c.route(/classicrank\.com/, (r) => r.fulfill({ status: 200, contentType: "application/json", body: '{"data":[]}' }));
await c.route(/api\.maplefm\.gg\/hit/, (r) => r.fulfill({ status: 204, body: "" }));
await c.route(/^https:\/\/maplefm\.gg\/(\?[^#]*)?$|^https:\/\/maplefm\.gg\/(assets\/|data\/(itemdb|abbr|mapnames|nx_prices)\.json)/, (r) => { const u = new URL(r.request().url()), f = path.join(R, u.pathname === "/" ? "index.html" : u.pathname); if (!fs.existsSync(f)) return r.fulfill({ status: 404, body: "" }); r.fulfill({ status: 200, contentType: TYPE[path.extname(f)] || "text/plain", body: fs.readFileSync(f) }); });
const REAL = Date.now();   // (the rig moves this process's clock; the page runs on the real one)
const rig = await makeRig({});
const posts = [];
await c.route(/^https:\/\/api\.maplefm\.gg\/me/, async (route) => {
  const q = route.request(), u = new URL(q.url()), h = { "content-type": "application/json", "access-control-allow-origin": "https://maplefm.gg", "access-control-allow-credentials": "true" };
  const res = await rig.call(u.pathname + u.search, "member", { method: q.method(), headers: { "Content-Type": "application/json" }, body: q.method() === "POST" ? q.postData() : undefined });
  if (q.method() === "POST" && u.pathname === "/me/settings") posts.push({ len: (q.postData() || "").length, status: res.status });
  await route.fulfill({ status: res.status, headers: h, body: await res.text() });
});
// what a long-time player's browser holds (synthetic): 258 trades, move marks for 120 days, 750 scanners' tiers
const DAYMS = 864e5, now = REAL, items = ["Steely Throwing Knives", "Pan Lid", "Dark Shadow", "Work Gloves", "Red Whip"];
const trades = Array.from({ length: 258 }, (_, i) => ({ id: "s" + i, i: items[i % 5], side: i % 3 ? "buy" : "sell", q: 1 + (i % 4), p: 1000000 + i * 1000, t: now - (300 - i) * 36e5 }));
// (move marks are dated by the page's own clock, which the recorded market sets)
const marks = (at) => { const o = {}; for (let d = 0; d < 120; d++) for (let k = 0; k < 8; k++) o["Synthetic Item " + k + "|" + new Date(at - d * 864e5).toDateString() + "|" + (k % 2 ? "up" : "down")] = 1; return o; };
const tiers = {}; for (let i = 0; i < 750; i++) tiers["SyntheticScanner" + i] = [i % 6, i + 1];
await c.addInitScript(([t, m, ti]) => { if (sessionStorage.getItem("seeded")) return; sessionStorage.setItem("seeded", "1"); localStorage.setItem("fm-trades", t); localStorage.setItem("fm-watch-seen", JSON.stringify((0, eval)("(" + m + ")")(Date.now()))); localStorage.setItem("fm-tiers-seen", ti); }, [JSON.stringify(trades), marks.toString(), JSON.stringify(tiers)]);
const errs = []; const p = await c.newPage(); p.on("pageerror", (e) => errs.push(String(e)));
const before = JSON.stringify({ settings: { "fm-trades": JSON.stringify(trades), "fm-watch-seen": JSON.stringify(marks(now)), "fm-tiers-seen": JSON.stringify(tiers) } }).length;
console.log("browser holds about " + before + " characters of these three lists (the server takes 60,000)");
await p.goto("https://maplefm.gg/#positions", { waitUntil: "load" });
await p.waitForFunction(() => window.fmD && window.fmD() && !window.fmD().preview && window.fmD().list.length > 50, null, { timeout: 25000 });
const until = async (f, ms = 20000) => { const t0 = performance.now(); while (performance.now() - t0 < ms) { if (await f()) return true; await new Promise((r) => setTimeout(r, 200)); } return false; };
const acct = async () => { const s = await (await rig.call("/me/settings", "member")).json(); return s.settings || {}; };
const J = (v) => { try { return JSON.parse(v); } catch (e) { return null; } };
await until(async () => posts.length > 0);
await until(async () => (J((await acct())["fm-trades"]) || []).length >= 258, 8000);
ok("1. the first save is accepted", posts.length > 0 && posts.every((x) => x.status === 200), posts);
const a = await acct(), at = J(a["fm-trades"]) || [];
ok("2. the account keeps all 258 trades", at.length === 258 && trades.every((t) => at.some((x) => x.id === t.id)), at.length);
// what is still held, by this test's own count: each sale takes the oldest copies, a sale of nothing takes nothing
const held = (() => { const lots = []; for (const t of trades) { if (t.side !== "sell") { lots.push({ i: t.i, q: t.q, paid: t.p, t: t.t }); continue; } let n = t.q; for (const l of lots) if (l.i === t.i) { const k = Math.min(n, l.q); l.q -= k; n -= k; } } return items.map((i) => { const l = lots.filter((x) => x.i === i && x.q > 0), q = l.reduce((n, x) => n + x.q, 0); return { i, q, paid: Math.round(l.reduce((n, x) => n + x.q * x.paid, 0) / q), t: Math.min(...l.map((x) => x.t)) }; }).filter((x) => x.q > 0); })();
const lots = (v) => (Array.isArray(v) ? v : [{ "not a list": typeof v }]).map((l) => [l.i, l.q, l.paid, l.t].join("|")).sort().join("\n");
const pos = await p.evaluate(() => localStorage.getItem("fm-pos"));
ok("2. every position stays, in the account and here (" + held.length + " of them)", held.length === 5 && lots(J(a["fm-pos"])) === lots(held) && lots(J(pos)) === lots(held), [held.length, (J(a["fm-pos"]) || []).length, (J(pos) || []).length, held[0], (J(a["fm-pos"]) || [])[0]]);
const here = await p.evaluate(() => ({ tiers: localStorage.getItem("fm-tiers-seen"), seen: localStorage.getItem("fm-watch-seen") }));
ok("3. the account has no fm-tiers-seen", !("fm-tiers-seen" in a), Object.keys(a));
ok("3. this browser still has its tiers", !!J(here.tiers) && Object.keys(J(here.tiers)).length > 0, (here.tiers || "").length);
const pnow = await p.evaluate(() => Date.now());   // (the recorded market may set the page's clock)
const seen = marks(pnow), today = new Date(pnow).toDateString();
const old = (o) => Object.keys(o || {}).filter((k) => { const d = Date.parse(k.split("|").slice(-2)[0]); return d < pnow - 4 * DAYMS; });
const as = J(a["fm-watch-seen"]) || {}, hs = J(here.seen) || {};
ok("4. the account keeps today's move marks", Object.keys(seen).filter((k) => k.includes("|" + today + "|")).every((k) => as[k]), Object.keys(as).length);
ok("4. and none older than 3 days, in the account and here", !old(as).length && !old(hs).length, [old(as).length, old(hs).length]);
ok("4. the saved copy is under 40,000 characters", posts.length && Math.max(...posts.map((x) => x.len)) < 40000, posts.map((x) => x.len));
await p.fill("#pos-item", "Pan Lid"); await p.fill("#pos-paid", "1m"); await p.click("#pos-add");
ok("5. a trade logged afterwards reaches the account", await until(async () => (J((await acct())["fm-trades"]) || []).length === 259), (J((await acct())["fm-trades"]) || []).length);
ok("5. no page errors", !errs.length, errs.slice(0, 3));
await b.close();
console.log(fails ? fails + " FAILED" : "all ok"); process.exit(fails ? 1 : 0);

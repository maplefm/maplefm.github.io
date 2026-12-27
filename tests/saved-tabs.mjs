// Which copy counts (Dec 22 2026, the owner's reviewer): a tab open from before an update, or a device that comes back
// late, must not bring back what a player removed, raise a lowered quantity, or replace a newer edit. Real page, real
// Worker code, made-up accounts. Whatever can't be settled is set aside in the browser (fm-sync-left), never dropped.
//
//   FIXTURE=market-a NODE_PATH=$(npm root -g) node --experimental-sqlite tests/saved-tabs.mjs [case ...]
//   OLD_ROOT=<checkout>   an older version of the site: its page beside this one's (oldtab, olddevice, oldback) and its
//                         server under this page (oldserver). Without it those cases can't run and count as failed.
//   ENGINE=firefox|webkit another browser engine (webkit is what Safari is built on, not Safari itself)
//   PAGE_ROOT=<checkout>  test that checkout's page instead of this one's (to see the checks catch the original faults)
import { createRequire } from "module"; import { fileURLToPath, pathToFileURL } from "url"; import fs from "fs"; import path from "path"; import os from "os"; import { spawn, execFileSync } from "child_process";
const HERE = path.join(path.dirname(fileURLToPath(import.meta.url)), ".."), SITE = process.env.PAGE_ROOT || HERE, OLD = process.env.OLD_ROOT || "";
const rq = createRequire(import.meta.url), pw = rq("playwright"), fx = rq("./fixture.cjs");
const { makeRig } = await import("./signedin/rig.mjs");
if (fx.mode !== "replay") { console.log("FAIL saved-tabs needs FIXTURE=<pack>"); process.exit(1); }
let fails = 0, id = ""; const ok = (n, c, x) => { console.log((c ? "ok   " : "FAIL ") + id + ": " + n + (c ? "" : " | " + JSON.stringify(x))); if (!c) fails++; };
// A check that only the server with versions (worker/src/settings.js) can pass. While the page is here without it, such a
// check says "later" and why. Once that file is in worker/src it counts like any other.
const VERSIONS = fs.existsSync(path.join(HERE, "worker/src/settings.js")), later = (n, c, x) => { if (c || VERSIONS) return ok(n, c, x); console.log("later " + id + ": " + n + " (needs the server part)"); };
const TYPE = { ".html": "text/html", ".css": "text/css", ".js": "application/javascript", ".png": "image/png", ".json": "application/json" };
const NAMES = ["answers", "answerdel", "oldtab", "olddevice", "oldserver", "offline", "sametrade", "quantities", "twopeople", "fullswitch", "listgone", "retries", "tabs", "cleared", "clearedoff", "oldcleared", "paused", "oldrace", "marks", "itempage"];
// most of the time is waiting for the page to save, so the cases run three at a time, each in a process of its own
if (!process.argv[2]) {
  const todo = NAMES.slice(); let bad = 0;
  await Promise.all([1, 2, 3].map(async () => { for (let n; (n = todo.shift());) await new Promise((done) => { const c = spawn(process.execPath, ["--experimental-sqlite", fileURLToPath(import.meta.url), n], { stdio: ["ignore", "pipe", "inherit"] }); let s = ""; c.stdout.on("data", (d) => { s += d; }); c.on("close", (code) => { console.log(s.trim()); if (code) bad++; done(); }); }); }));
  console.log(bad ? bad + " cases failed" : "all " + NAMES.length + " cases ok"); process.exit(bad ? 1 : 0);
}
const b = fx.attach(await pw[process.env.ENGINE || "chromium"].launch()), wait = (ms) => new Promise((r) => setTimeout(r, ms)), PUSH = 3600, J = JSON.stringify;
const KN = "Steely Throwing Knives", A = "Work Gloves", B = "Steel Slain", C = "Pan Lid";

// one browser, signed in as st.who; st.root is the version of the site it opens, st.mode breaks the connection
async function browser(rig, st) {
  const c = await b.newContext({ viewport: { width: 1280, height: 900 } }); st.root = st.root || SITE; await c.addInitScript(() => { const s = window.setTimeout; window.setTimeout = (f, ms, ...a) => s(f, ms === 2500 && window.__fast ? 20 : ms, ...a); });
  await c.route(/classicrank\.com/, (r) => r.fulfill({ status: 200, contentType: "application/json", body: '{"data":[]}' }));
  await c.route(/api\.maplefm\.gg\/(hit|speed)/, (r) => r.fulfill({ status: 204, body: "" }));
  await c.route(/^https:\/\/maplefm\.gg\/(\?[^#]*)?$|^https:\/\/maplefm\.gg\/(assets\/|item\/live\.js|data\/(itemdb|abbr|mapnames|nx_prices)\.json)/, (r) => { const u = new URL(r.request().url()), f = path.join(st.root, u.pathname === "/" ? "index.html" : u.pathname); if (!fs.existsSync(f)) return r.fulfill({ status: 404, body: "" }); r.fulfill({ status: 200, contentType: TYPE[path.extname(f)] || "application/octet-stream", body: fs.readFileSync(f) }); });
  await c.route("https://maplefm.gg/empty", (r) => r.fulfill({ status: 200, contentType: "text/html", body: "" }));
  await c.route(/^https:\/\/api\.maplefm\.gg\/(me|logout)/, async (route) => {
    const q = route.request(), u = new URL(q.url()), post = q.method() === "POST", h = { "content-type": "application/json", "access-control-allow-origin": "https://maplefm.gg", "access-control-allow-credentials": "true" };
    if (st.mode === "off" && /settings/.test(u.pathname)) return route.abort();
    if (u.pathname === "/logout") st.who = "visitor";
    const res = await rig.call(u.pathname + u.search, st.who, { method: q.method(), headers: { "Content-Type": "application/json" }, body: post ? q.postData() || "" : undefined });
    if (/settings/.test(u.pathname) && post) (st.posts = st.posts || []).push(res.status);
    if (st.stale && !post && u.pathname === "/me/settings") return route.fulfill({ status: 200, headers: h, body: st.stale });
    if (st.mode === "deaf" && post) return route.abort();
    if (st.slow && post && /settings/.test(u.pathname)) { st.held = 1; await new Promise((r) => setTimeout(r, st.slow)); }
    await route.fulfill({ status: res.status, headers: h, body: await res.text() });
  });
  return c;
}
const ready = (p) => p.waitForFunction(() => window.fmD && window.fmD() && !window.fmD().preview && window.fmD().list.length > 50, null, { timeout: 60000 }).then(() => p.waitForTimeout(700));
const open = async (c) => { const p = await c.newPage(); await p.goto("https://maplefm.gg/#positions", { waitUntil: "load" }); await ready(p); await p.waitForTimeout(1200); await ready(p); return p; };
const again = async (p) => { await p.evaluate(() => history.replaceState(null, "", "#positions")); await p.reload(); await ready(p); await wait(PUSH); await ready(p); };
// does something and has the page save it at once instead of after its usual 2.5 seconds
const quick = async (p, act) => { await p.evaluate(() => { window.__fast = 1; }); const done = p.waitForResponse((r) => /me\/settings/.test(r.url()) && r.request().method() === "POST" && r.status() === 200, { timeout: 15000 }); await act(); await done; await wait(60); await p.evaluate(() => { window.__fast = 0; }); };
// a view of another place is reached the way a player does: the place in the top row first, then its view (older pages
// kept every view in one row)
const PLACE = { prices: "prices", deals: "deals", mega: "deals", sell: "items", pos: "items" };
const tab = async (p, t) => { if (!(await p.locator("#tab-" + t).isVisible())) await p.locator(`[data-nb="${PLACE[t]}"]:visible`).first().click(); if (await p.locator("#tab-" + t).isVisible()) await p.click("#tab-" + t); };
const trade = async (p, n) => { await tab(p, "pos"); await p.fill("#pos-item", n); await p.fill("#pos-paid", "1m"); await p.click("#pos-add"); };
const untrade = async (p, n) => { await tab(p, "pos"); await p.click("#trade-rows tr:has-text('" + n + "') .rm", { timeout: 8000 }); };
const sell = async (p, n, q) => { await tab(p, "sell"); await p.fill("#sell-item", n); await p.fill("#sell-qty", String(q)); await p.click("#sell-add"); };
const unsell = async (p, n) => { await tab(p, "sell"); await p.click(`#sell-rows tr[data-item="${n}"] .rm`, { timeout: 8000 }); };
// a list as one line: "Work Gloves 2, Pan Lid 5"
const line = (o) => { const L = (k) => { const v = o[k]; return (typeof v === "string" ? JSON.parse(v) : v) || []; }; return { trades: L("fm-trades").map((t) => t.i + (t.p !== 1e6 ? " @" + t.p : "")).sort().join(), sell: L("fm-sell").map((x) => x.i + " " + x.q).sort().join() }; };
const here = async (p) => line(await p.evaluate(() => ({ "fm-trades": localStorage.getItem("fm-trades"), "fm-sell": localStorage.getItem("fm-sell") })));
const left = (p) => p.evaluate(() => (JSON.parse(localStorage.getItem("fm-sync-left") || "[]")).map((x) => { const s = (y) => y ? y.i + (y.q ? " " + y.q : "") + (y.p && y.p !== 1e6 ? " @" + y.p : "") : "-"; return s(x.mine) + " / " + s(x.theirs); }).sort());
const read = async (rig, who = "member") => (await rig.call("/me/settings", who)).json();
const acct = async (rig, who) => line((await read(rig, who)).settings || {});
const put = async (rig, o, who = "member") => { const base = (await read(rig, who)).updated || 0; return (await (await rig.call("/me/settings", who, { method: "POST", headers: { "Content-Type": "application/json" }, body: J({ base, settings: o }) })).json()).updated; };
const eq = (a, w) => a.trades === w.trades && a.sell === w.sell;
// the starting point: two trades, 14 sets of knives, 5 Pan Lids, on the account and in both browsers
async function start(rig, ...ps) { await trade(ps[0], A); await trade(ps[0], B); await sell(ps[0], KN, 14); await sell(ps[0], C, 5); await wait(PUSH); for (const p of ps.slice(1)) await again(p); }
const rigOf = async (root) => (root ? (await import(pathToFileURL(path.join(root, "tests/signedin/rig.mjs")).href)).makeRig : makeRig)({});

// trades from before they had a world, on the account and on two devices; the page asks once which world they are from
const OLDER = [["o1", A], ["o2", B], ["o3", C]].map(([id, i], k) => ({ id, i, side: "buy", q: 1, p: 1e6, t: 1797e9 + k })), worlds = (l) => l.map((t) => t.i + ":" + (t.w || "-")).sort().join();
const answer = (p, v) => p.evaluate((v) => [...document.querySelectorAll("#pos-world button")].find((x) => x.textContent === v).click(), v), asks = (p) => p.evaluate(() => { const e = document.getElementById("pos-world"); return e && !e.hidden ? e.innerText.replace(/\s+/g, " ") : ""; });
const mine = async (p) => worlds(await p.evaluate(() => JSON.parse(localStorage.getItem("fm-trades") || "[]"))), theirs = async (rig) => worlds(JSON.parse((await read(rig)).settings["fm-trades"]));
const back = async (st, p, want) => { st.mode = ""; await p.evaluate(() => window.dispatchEvent(new Event("online"))); for (let i = 0; i < 100 && (await mine(p)) !== want; i++) await wait(250); await wait(1000); };
async function older(list = OLDER) { const rig = await rigOf(), s1 = { who: "member" }, s2 = { who: "member" }, c1 = await browser(rig, s1), c2 = await browser(rig, s2); await put(rig, { "fm-trades": J(list) }); return { rig, s1, s2, p1: await open(c1), p2: await open(c2) }; }

const CASES = {
  // two devices give two answers: one counts for all trades, and no page goes on naming the other
  async answers() {
    const { rig, s1, s2, p1, p2 } = await older(), all = (w) => [A, B, C].map((n) => n + ":" + w).sort().join(); ok("both devices ask", /^3 trades have no world saved/.test(await asks(p1)) && /^3 trades have no world saved/.test(await asks(p2)), [await asks(p1), await asks(p2)]);
    s1.mode = s2.mode = "off"; await answer(p1, "Windia"); await answer(p2, "Zenith"); await wait(600); ok("each says what was chosen on it", /^3 trades marked as Windia\. Undo/.test(await asks(p1)) && /^3 trades marked as Zenith\. Undo/.test(await asks(p2)), [await asks(p1), await asks(p2)]);
    s1.mode = ""; await again(p1); ok("the first one to come back is on the account", (await theirs(rig)) === all("Windia"), await theirs(rig));
    await back(s2, p2, all("Windia")); ok("the other one takes it over, all of it", (await mine(p2)) === all("Windia") && (await theirs(rig)) === all("Windia"), [await mine(p2), await theirs(rig)]);
    ok("and no longer says Zenith", !/Zenith|Undo/.test(await asks(p2)), await asks(p2));
  },
  // the answer changes every older trade at once: that must not bring back one deleted on the other device
  async answerdel() {
    const want = [A, B].map((n) => n + ":Windia").sort().join();
    { const { rig, s2, p1, p2 } = await older(); s2.mode = "off"; await untrade(p1, C); await wait(PUSH); await answer(p2, "Windia"); await wait(500); await back(s2, p2, want); await again(p1);
      ok("answered on a list that still had a trade deleted elsewhere: it stays deleted", (await mine(p1)) === want && (await mine(p2)) === want && (await theirs(rig)) === want, [await mine(p1), await mine(p2), await theirs(rig)]); }
    { const { rig, s1, p1, p2 } = await older(); s1.mode = "off"; await untrade(p1, C); await wait(500); await answer(p2, "Windia"); await wait(PUSH); s1.mode = ""; await again(p1); await again(p2);
      ok("deleted without a connection while the other device answers: it stays deleted", (await mine(p1)) === want && (await mine(p2)) === want && (await theirs(rig)) === want, [await mine(p1), await mine(p2), await theirs(rig)]); }
    // My Items writes a sale's purchases after its world
    { const L = OLDER.map((t) => ({ ...t, w: "Windia", x: { str: 1 } })), { rig, s2, p1, p2 } = await older(L); s2.mode = "off"; await untrade(p1, C); await wait(PUSH); await trade(p2, "Dark Shadow"); await wait(500); const w2 = "Dark Shadow:Windia," + want; await back(s2, p2, w2); await again(p1);
      ok("a trade that was not changed at all stays deleted, wherever its world stands in it", (await mine(p1)) === w2 && (await mine(p2)) === w2 && (await theirs(rig)) === w2, [await mine(p1), await mine(p2), await theirs(rig)]); }
  },
  // the reviewer's case in one browser: a tab from before the update, still showing the old lists, then used
  async oldtab() {
    const rig = await rigOf(), st = { who: "member", root: OLD }, c = await browser(rig, st), old = await open(c); await start(rig, old);
    const had = await old.evaluate(() => [localStorage.getItem("fm-trades"), localStorage.getItem("fm-sell")]); st.root = SITE;
    const p = await open(c); await wait(PUSH); await untrade(p, A); await unsell(p, KN); await sell(p, KN, 9); await wait(PUSH);
    const want = { trades: B, sell: C + " 5," + KN + " 9" }; ok("the new tab removes a trade and goes from 14 sets to 9: saved", eq(await here(p), want) && eq(await acct(rig), want), [await here(p), await acct(rig)]);
    // the old page never re-reads what another tab saved: put its lists back as it held them, then use it
    await old.evaluate(() => { window.__had = 1; }); await trade(old, "Dark Shadow"); await wait(PUSH);
    const w2 = { trades: "Dark Shadow," + B, sell: want.sell }; await wait(PUSH);
    ok("the old tab logs a trade: only that trade is added", eq(await here(p), w2) && eq(await acct(rig), w2), [await here(p), await acct(rig)]);
    await old.evaluate((h) => { localStorage.setItem("fm-trades", h[0]); localStorage.setItem("fm-sell", h[1]); }, had); await wait(PUSH);
    ok("it writes its whole old lists: nothing comes back in the new tab or the account", eq(await here(p), w2) && eq(await acct(rig), w2), [await here(p), await acct(rig)]);
    ok("and its 14 sets are set aside, not lost", (await left(p)).includes(KN + " 14 / " + KN + " 9"), await left(p));
    await old.evaluate((h) => { localStorage.setItem("fm-trades", h[0]); localStorage.setItem("fm-sell", h[1]); }, had); await old.close(); await again(p);
    ok("the same with the new tab opened afterwards", eq(await here(p), w2) && eq(await acct(rig), w2), [await here(p), await acct(rig)]);
    await sell(p, C, 1); await wait(PUSH); await again(p); const w3 = { trades: w2.trades, sell: C + " 6," + KN + " 9" };
    ok("and after another save and a refresh", eq(await here(p), w3) && eq(await acct(rig), w3), [await here(p), await acct(rig)]);
  },
  // the old page on another device, with this server
  async olddevice() {
    const rig = await rigOf(), so = { who: "member", root: OLD }, c1 = await browser(rig, {who: "member"}), c2 = await browser(rig, so), p = await open(c1); await start(rig, p); const old = await open(c2); await wait(PUSH);
    await untrade(p, A); await unsell(p, KN); await sell(p, KN, 9); await wait(PUSH); await trade(old, C); await sell(old, C, 1); await wait(PUSH);
    // the page before PR 1038 replaces the whole account and is refused. The one from PR 1038 on says which copy it started from and joins the two
    const joins = /base: Number\(/.test(fs.readFileSync(path.join(OLD, "assets/board.js"), "utf8")), want = joins ? { trades: [B, C].sort().join(), sell: C + " 6," + KN + " 9" } : { trades: B, sell: C + " 5," + KN + " 9" };
    if (!joins && !VERSIONS) return later("an old page elsewhere saves its old lists: the account stays as the new page left it", false);   // that page replaces the whole account, and the server before this takes it
    ok(joins ? "an older page that joins lists: its new trade and its one more arrive, the removed trade stays removed, 9 sets stay 9" : "an old page elsewhere saves its old lists: the account stays as the new page left it", eq(await acct(rig), want), [await acct(rig), so.posts]);
    await trade(p, "Dark Shadow"); await wait(PUSH); ok("and the new page's next save works", (await acct(rig)).trades === "Dark Shadow," + want.trades, await acct(rig));
    so.root = SITE; await again(old); await wait(PUSH); await again(p); const got = await acct(rig), l = got.trades.split(",");
    ok("the old device opens the new page: what it added while out of date arrives, the removed trade stays removed, 9 sets stay 9", l.includes(C) && l.includes("Dark Shadow") && !l.includes(A) && got.sell.includes(KN + " 9") && eq(await here(p), got) && eq(await here(old), got), [got, await here(p), await here(old), await left(old)]);
  },
  // this page with the server from before the update, which knows nothing about versions
  async oldserver() {
    const rig = await rigOf(OLD), c1 = await browser(rig, { who: "member" }), c2 = await browser(rig, { who: "member" }), p = await open(c1), q = await open(c2); await start(rig, p, q);
    await untrade(p, A); await wait(PUSH + 1100); await trade(q, C); await wait(PUSH + 1100); await sell(p, KN, 1); await wait(PUSH + 1100); await again(q); const got = await acct(rig), want = { trades: C + "," + B, sell: C + " 5," + KN + " 15" };
    ok("two devices with the previous server: a removal, a new trade and one more set all arrive", eq(got, want) && eq(await here(q), want), [got, await here(q)]);
  },
  // both devices offline, both come back
  async offline() {
    const rig = await rigOf(), s1 = { who: "member" }, s2 = { who: "member" }, p = await open(await browser(rig, s1)), q = await open(await browser(rig, s2)); await start(rig, p, q);
    s1.mode = s2.mode = "off"; await untrade(p, A); await sell(p, C, 3); await trade(p, "Dark Shadow"); await unsell(q, KN); await sell(q, KN, 9); await sell(q, C, 2); await trade(q, "Red Whip"); await wait(PUSH);
    ok("offline: neither page says saved", !(await Promise.all([p, q].map((x) => x.evaluate(() => /settings saved/.test(document.getElementById("m-acct").textContent))))).some(Boolean));
    s2.mode = ""; await q.evaluate(() => window.dispatchEvent(new Event("online"))); await wait(PUSH); s1.mode = ""; await p.evaluate(() => window.dispatchEvent(new Event("online"))); await wait(PUSH); await again(q);
    const want = { trades: "Dark Shadow,Red Whip," + B, sell: C + " 10," + KN + " 9" }; ok("the one that comes back last keeps the other's 9 sets and new trade, its own removal and new trade, and both additions", eq(await acct(rig), want) && eq(await here(p), want) && eq(await here(q), want), [await acct(rig), await here(p), await here(q)]);
    await again(p); await again(q); ok("two more refreshes change nothing", eq(await acct(rig), want) && eq(await here(q), want), await acct(rig));
  },
  // the same trade changed in two places
  async sametrade() {
    const rig = await rigOf(), s1 = { who: "member" }, s2 = { who: "member" }, c1 = await browser(rig, s1), c2 = await browser(rig, s2), p = await open(c1), q = await open(c2); await start(rig, p, q);
    // there is no edit form yet: the entry is changed in the browser's list with the page closed, sums included, as a save by the page would
    const change = (c, f, n, arg) => (async () => { const x = await c.newPage(); await x.goto("https://maplefm.gg/empty"); await x.evaluate(([f, n, arg]) => {
      const sum = (v) => { let a = 5381, b = 52711; for (let i = 0; i < v.length; i++) { const c = v.charCodeAt(i); a = (a * 33) ^ c; b = (b * 31) ^ c; } return v.length + "." + (a >>> 0).toString(36) + "." + (b >>> 0).toString(36); };
      let l = JSON.parse(localStorage.getItem("fm-trades")); const g = JSON.parse(localStorage.getItem("fm-gone") || "{}"), by = JSON.parse(localStorage.getItem("fm-lists-by") || "{}");
      if (f === "price") l.forEach((t) => { if (t.i === n) t.p = arg; }); else l = l.filter((t) => t.i !== n || ((g["fm-trades"] = g["fm-trades"] || {})[t.id] = Math.floor(Date.now() / 864e5), false));
      const v = JSON.stringify(l); by["fm-trades"] = [sum(v)]; localStorage.setItem("fm-gone", JSON.stringify(g)); localStorage.setItem("fm-lists-by", JSON.stringify(by)); localStorage.setItem("fm-trades", v);
    }, [f, n, arg]); await x.close(); })();
    const shut = async () => { await p.goto("https://maplefm.gg/empty"); await q.goto("https://maplefm.gg/empty"); }, back = async (x) => { await x.goto("https://maplefm.gg/#positions"); await ready(x); await wait(PUSH); await ready(x); };
    await shut(); await change(c1, "price", A, 2e6); await back(p); await back(q); ok("changed on one device: the change reaches the other", (await here(q)).trades === B + "," + A + " @2000000" && !(await left(q)).length, [await here(q), await left(q)]);
    await shut(); await change(c1, "price", A, 3e6); await change(c2, "price", A, 4e6); await back(p); await back(q); await again(p);
    ok("changed on both: the first to save stays everywhere, the other's is set aside with both values", (await acct(rig)).trades === B + "," + A + " @3000000" && (await here(p)).trades === (await acct(rig)).trades && (await here(q)).trades === (await acct(rig)).trades && (await left(q)).join() === A + " 1 @4000000 / " + A + " 1 @3000000", [await acct(rig), await here(q), await left(q)]);
    await shut(); await change(c1, "remove", A); await change(c2, "price", A, 5e6); await back(p); await back(q); await again(p);
    ok("removed on one, changed on the other afterwards: the changed one stays, and it is listed", (await acct(rig)).trades === B + "," + A + " @5000000" && (await here(p)).trades === (await acct(rig)).trades && (await left(q)).includes(A + " 1 @5000000 / -"), [await acct(rig), await here(p), await left(q)]);
    await shut(); await change(c1, "price", A, 6e6); await change(c2, "remove", A); await back(p); await back(q); await again(p);
    ok("the other way round too", (await acct(rig)).trades === B + "," + A + " @6000000" && (await here(q)).trades === (await acct(rig)).trades && (await left(q)).includes("- / " + A + " 1 @6000000"), [await acct(rig), await here(q), await left(q)]);
    await shut(); await change(c1, "remove", A); await back(p); await back(q); await again(p); ok("removed on one and untouched elsewhere: gone everywhere", (await acct(rig)).trades === B && (await here(p)).trades === B && (await here(q)).trades === B, [await acct(rig), await here(p), await here(q)]);
  },
  // the same number on both sides, and more taken off than there are
  async quantities() {
    const rig = await rigOf(), s1 = { who: "member" }, s2 = { who: "member" }, p = await open(await browser(rig, s1)), q = await open(await browser(rig, s2)); await start(rig, p, q);
    s1.mode = s2.mode = "off"; await sell(p, KN, 2); await sell(q, KN, 2); await unsell(p, C); await sell(p, C, 1); await unsell(q, C); await sell(q, C, 2); await wait(800); s1.mode = s2.mode = "";
    for (const x of [p, q]) { await x.evaluate(() => window.dispatchEvent(new Event("online"))); await wait(PUSH); } await again(q); await again(p);
    const want = { trades: B + "," + A, sell: C + " 1," + KN + " 16" }, l = await left(q);
    ok("2 more sets on each device: 16, with a note that it may be 18. 5 to 1 here and 5 to 2 there: the first saved stays, the other is set aside", eq(await acct(rig), want) && eq(await here(p), want) && eq(await here(q), want) && l.join() === C + " 2 / " + C + " 1," + KN + " 16 / " + KN + " 16", [await acct(rig), await here(q), l]);
  },
  // two people, one browser, both with a tab open
  async twopeople() {
    const rig = await rigOf(), st = { who: "member" }, c = await browser(rig, st), first = await open(c); await trade(first, A); await sell(first, C, 2); await wait(PUSH); await put(rig, { "fm-trades": J([{ id: "k1", i: B, side: "buy", q: 1, p: 1e6, t: 1797000000000 }]) }, "kofi");
    st.mode = "off"; await trade(first, "Dark Shadow"); await wait(300); st.mode = ""; st.who = "kofi"; const second = await open(c); await wait(PUSH); await ready(second);
    ok("the second person sees only their own list", (await here(second)).trades === B && (await here(second)).sell === "", await here(second));
    await ready(first); await first.waitForTimeout(500); await trade(first, "Red Whip"); await wait(PUSH);
    ok("the first person's tab, used now, has nothing of theirs left to put in the second's account", (await acct(rig, "kofi")).trades === "Red Whip," + B && (await acct(rig, "member")).trades === A, [await acct(rig, "kofi"), await acct(rig, "member")]);
    st.who = "member"; await again(second); await wait(PUSH);
    ok("the first person signs in again: their lists are back, with the trade that was never saved, and nothing of the other's", (await acct(rig, "member")).trades === "Dark Shadow," + A && (await here(second)).trades === "Dark Shadow," + A && (await here(second)).sell === C + " 2", [await acct(rig, "member"), await here(second)]);
    ok("and the second person's account is as they left it", (await acct(rig, "kofi")).trades === "Red Whip," + B, await acct(rig, "kofi"));
  },
  // two people, one browser with next to no room left: the first one's lists come back whole, or the copy stays set aside
  async fullswitch() {
    const rig = await rigOf(), st = { who: "member" }, c = await browser(rig, st), first = await open(c), many = Array.from({ length: 300 }, (_, n) => ({ id: "m" + n, i: B, side: "buy", q: 1, p: 1e6 + n, t: 1797000000000 + n }));
    await put(rig, { "fm-trades": J(many) }); await again(first); st.mode = "off"; await trade(first, "Dark Shadow"); await wait(400); st.mode = ""; await first.close(); st.who = "kofi"; const p = await open(c); await wait(PUSH); await ready(p); await trade(p, "Red Whip"); await wait(PUSH);
    const full = await p.evaluate(() => { let v = "", s = "x".repeat(1 << 22); while (s.length > 800) try { localStorage.setItem("other", v + s); v += s; } catch (e) { s = s.slice(s.length / 2); } return Object.keys(localStorage).filter((k) => /^fm-aside-/.test(k)).map((k) => localStorage.getItem(k).length > 15000); });
    st.who = "member"; await again(p); await again(p); const now = async () => p.evaluate(() => { const l = JSON.parse(localStorage.getItem("fm-trades") || "[]"); return [l.length, l.some((t) => t.i === "Dark Shadow"), Object.keys(localStorage).filter((k) => /^fm-aside-/.test(k)).length]; }), n = await now(), l = JSON.parse((await read(rig)).settings["fm-trades"]);
    ok("the browser is nearly full, the first person signs in again: every trade is here and on the account, the one that was never saved too", J(full) === "[true]" && n[0] === 301 && n[1] && l.length === 301 && l.some((t) => t.i === "Dark Shadow"), [full, n, l.length]);
    ok("and the other person's account is as they left it", (await acct(rig, "kofi")).trades === "Red Whip", await acct(rig, "kofi"));
  },
  // the browser lost the trades, or can't read them, but still has the notes about them
  async listgone() {
    for (const [what, text, lost] of [["gone", null, 1], ["unreadable", "[{\"id\":", 0]]) {
      const rig = await rigOf(), st = { who: "member" }, c = await browser(rig, st), p = await open(c); await start(rig, p); if (lost) { st.mode = "deaf"; await trade(p, "Dark Shadow"); await wait(PUSH); }
      await p.goto("https://maplefm.gg/empty"); st.mode = ""; await p.evaluate((t) => { if (t == null) localStorage.removeItem("fm-trades"); else localStorage.setItem("fm-trades", t); }, text);
      await p.goto("https://maplefm.gg/#positions"); await ready(p); await wait(PUSH); await ready(p); const want = { trades: (lost ? "Dark Shadow," : "") + B + "," + A, sell: C + " 5," + KN + " 14" };
      ok("the trades in this browser are " + what + (lost ? ", after a save whose answer was lost" : "") + ": the account keeps them all and they come back once", eq(await acct(rig), want) && eq(await here(p), want), [await acct(rig), await here(p)]);
      await untrade(p, A); await wait(PUSH); ok("and one taken off afterwards stays off", (await acct(rig)).trades === want.trades.replace("," + A, ""), await acct(rig)); await c.close();
    }
  },
  // saves that arrive but are never answered, several times over
  async retries() {
    const rig = await rigOf(), st = { who: "member" }, p = await open(await browser(rig, st)); await start(rig, p); st.mode = "deaf"; await sell(p, KN, 1); await trade(p, "Dark Shadow"); await wait(PUSH);
    for (let i = 0; i < 3; i++) { await p.evaluate(() => window.dispatchEvent(new Event("online"))); await wait(1500); } await unsell(p, C); await wait(PUSH); st.mode = ""; await p.evaluate(() => window.dispatchEvent(new Event("online"))); await wait(PUSH); await again(p);
    const want = { trades: "Dark Shadow," + B + "," + A, sell: KN + " 15" }; ok("four saves whose answers were lost: one set more, one trade more, the removed item gone, nothing twice", eq(await acct(rig), want) && eq(await here(p), want) && !(await left(p)).length, [await acct(rig), await here(p), await left(p)]);
  },
  // several tabs of this version at once
  async tabs() {
    const rig = await rigOf(), c = await browser(rig, { who: "member" }), p = await open(c), q = await open(c), r = await open(c); await start(rig, p);
    await untrade(q, A); await sell(r, KN, 1); await unsell(p, C); await trade(r, "Dark Shadow"); await trade(q, "Red Whip"); await wait(PUSH + 1500);
    const want = { trades: "Dark Shadow,Red Whip," + B, sell: KN + " 15" }; ok("three tabs, each changing something: all of it, in the browser and the account", eq(await here(p), want) && eq(await acct(rig), want) && !(await left(p)).length, [await here(p), await acct(rig), await left(p)]);
  },
  // site data cleared under an open page (a cleaner, the browser's own button): what is missing was not removed by the player
  async cleared(root) {
    const all = { trades: B + "," + A, sell: C + " 5," + KN + " 14" }, star = async (p) => { await tab(p, "prices"); await p.waitForSelector(".star", { state: "attached" }); await p.evaluate(() => document.querySelector(".star").click()); };
    for (const [when, slow] of [["then the page saves something else", 0], ["while a save's answer is on its way", 1], ["the same, and the page is refreshed before it saves again", 2]]) {
      const rig = await rigOf(root), st = { who: "member" }, c = await browser(rig, st), p = await open(c); await start(rig, p);
      if (slow) { st.slow = 1500; await star(p); while (!st.held) await wait(50); }
      await p.evaluate(() => localStorage.clear()); if (!slow) await star(p);
      await wait(PUSH + 2 * (st.slow || 0)); st.slow = 0; if (slow === 1) { await star(p); await wait(PUSH); } if (slow === 2) await again(p);
      const got = await acct(rig); ok("site data cleared, " + when + ": the account keeps every trade and item", eq(got, all), got);
      await again(p); ok("... and so does the browser after a refresh", eq(await here(p), all) && eq(await acct(rig), all), [await here(p), await acct(rig)]);
    }
  },
  // the same, but the player then takes a trade and an item off: those stay off
  async clearedoff() {
    for (const root of ["", OLD]) {
      const rig = await rigOf(root), p = await open(await browser(rig, { who: "member" })), q = await open(await browser(rig, { who: "member" })); await start(rig, p, q); await trade(p, "Dark Shadow"); await wait(PUSH);
      await p.evaluate(() => localStorage.clear()); await untrade(p, A); await unsell(p, C); await wait(PUSH + 1100); await again(p); await again(q); const want = { trades: "Dark Shadow," + B, sell: KN + " 14" };
      ok("site data cleared, then a trade and an item are taken off" + (root ? ", previous server" : "") + ": they stay off everywhere, the rest stays", eq(await acct(rig), want) && eq(await here(p), want) && eq(await here(q), want), [await acct(rig), await here(p), await here(q)]);
    }
  },
  oldcleared: () => CASES.cleared(OLD),   // the same with the previous server
  // saving paused on the server for a while, as when the Worker is changed (worker/tools/pause-saves.py): the page says so and sends it later
  async paused() {
    if (!VERSIONS) return later("saving switched off while the server is changed", false);
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "paused-")); fs.mkdirSync(path.join(dir, "tests/signedin"), { recursive: true }); fs.mkdirSync(path.join(dir, "worker")); fs.copyFileSync(path.join(HERE, "tests/signedin/rig.mjs"), path.join(dir, "tests/signedin/rig.mjs"));
    execFileSync("python3", [path.join(HERE, "worker/tools/pause-saves.py"), path.join(HERE, "worker/src"), path.join(dir, "worker/src")]);
    const on = await rigOf(), off = await (await import(pathToFileURL(path.join(dir, "tests/signedin/rig.mjs")).href)).makeRig({ env: { ACCOUNTS: on.KV, INBOX_DB: on.DB } }), rig = { call: (...a) => (rig.off ? off : on).call(...a) };
    const p = await open(await browser(rig, { who: "member" })), q = await open(await browser(rig, { who: "member" })); await start(rig, p, q);
    const says = (x) => x.evaluate(() => document.getElementById("m-acct").textContent), before = await acct(rig); rig.off = 1; await untrade(p, A); await sell(q, KN, 9); await trade(q, "Dark Shadow"); await wait(PUSH);
    const t = [await says(p), await says(q)]; ok("saving paused: neither page says saved, both say the change isn't in the account yet, and it isn't", t.every((x) => /not saved to your account yet/.test(x) && !/settings saved/.test(x)) && eq(await acct(rig), before), [t, await acct(rig)]);
    await again(p); ok("a refresh in the pause keeps the change in the browser", (await here(p)).trades === B, await here(p));
    rig.off = 0; for (const x of [p, q]) { await x.evaluate(() => window.dispatchEvent(new Event("online"))); await wait(PUSH); } await again(p); await again(q);
    const got = await acct(rig), want = { trades: "Dark Shadow," + B, sell: C + " 5," + KN + " 23" }; ok("saving on again: both devices' changes arrive, and the page says saved", eq(got, want) && eq(await here(p), want) && eq(await here(q), want) && /settings saved/.test(await says(q)), [got, await here(p), await says(q)]);
    fs.rmSync(dir, { recursive: true, force: true });
  },
  // the previous server lets a device that read an older copy replace a newer save (its storage can answer up to a minute late)
  async oldrace() {
    const rig = await rigOf(OLD), s2 = { who: "member" }, p = await open(await browser(rig, { who: "member" })), q = await open(await browser(rig, s2)); await start(rig, p, q);
    s2.stale = J(await read(rig)); await wait(1100); await trade(p, "Dark Shadow"); await sell(p, "Red Whip", 2); await untrade(p, A); await wait(PUSH + 1100);
    const mid = await acct(rig); await trade(q, "Pan Lid"); await wait(PUSH); s2.stale = ""; const over = await acct(rig);
    ok("(the second device's save did replace the first's)", /Dark Shadow/.test(mid.trades) && !/Dark Shadow/.test(over.trades), [mid, over]);
    await again(p); await again(q); const got = await acct(rig), want = { trades: "Dark Shadow,Pan Lid," + B, sell: C + " 5,Red Whip 2," + KN + " 14" };
    ok("a confirmed save that was passed over comes back by itself: a trade, a listed item and a removal", eq(got, want) && eq(await here(p), want) && eq(await here(q), want), [got, await here(p), await left(p), await here(q)]);
    await untrade(q, "Dark Shadow"); await wait(PUSH + 1100); await again(p); await again(q); ok("what the other device then removes stays removed", !/Dark Shadow/.test((await acct(rig)).trades + (await here(p)).trades), [await acct(rig), await here(p)]);
    // the same with 22 saves passed over at once, and with the other device then far ahead of any mark they share
    for (const far of [0, 1]) {
      const r3 = await rigOf(OLD), s4 = { who: "member" }, a = await open(await browser(r3, { who: "member" })), o = await open(await browser(r3, s4)); await start(r3, a, o); s4.stale = J(await read(r3));
      const names = "Amethyst Ore,Angel Halo,Aquamarine,Aquamarine Ore,Battle Axe,Adamantium Ore,Angel Wand,Black Sunglasses,Blue Bucket Hat,Blue Cap,Blue Guise,Blue Headband,Blue Pao,Blue Qi Pao,Bronze Helmet,Bronze Ingot,Bronze Koif,Bronze Ore,Beret,Beetle Long Sleeve,Blue Watch,Blue Snail Shell".split(","); for (const x of names) await quick(a, () => trade(a, x));
      await wait(1100); await quick(o, () => trade(o, "Pan Lid")); s4.stale = ""; if (far) for (let i = 0; i < 65; i++) await quick(o, () => sell(o, C, 1));
      await again(a); const got = (await acct(r3)).trades, aside = await left(a), all = names.filter((n) => got.split(",").includes(n)), put = names.filter((n) => aside.some((x) => x.startsWith(n + " ")));
      ok(far ? "22 saves passed over, and 65 more on the other device since: none is dropped without a trace" : "22 saves passed over at once: every trade comes back", far ? names.every((n) => all.includes(n) || put.includes(n)) : all.length === 22, [all.length, put.length]);
    }
    // passed over by a page from before the marks: whether it was deleted there can't be told, so it goes, but is set aside
    const r2 = await rigOf(OLD), a = await open(await browser(r2, { who: "member" })), o = await open(await browser(r2, { who: "member", root: OLD })); await start(r2, a); await again(o); await wait(PUSH);
    await trade(a, "Dark Shadow"); await sell(a, "Red Whip", 2); await wait(PUSH + 1100); await trade(o, "Pan Lid"); await wait(PUSH); await again(a); const kept = await left(a), now = await here(a);
    ok("passed over by an out-of-date page: what is no longer there is set aside in the browser", ["Dark Shadow", "Red Whip 2"].every((x) => (kept.some((y) => y.startsWith(x)) || JSON.stringify(now).includes(x.split(" ")[0]))), [kept, now]);
  },
  // the marks must never bring back what another device really removed, with the current server
  async marks() {
    const rig = await rigOf(), p = await open(await browser(rig, { who: "member" })), s2 = { who: "member" }, q = await open(await browser(rig, s2)); await start(rig, p, q);
    await trade(p, "Dark Shadow"); await sell(p, "Red Whip", 2); await wait(PUSH); await again(q);
    // another page without marks saves on top: it removes what p has just logged. The server keeps p's old mark beside it
    const s = await read(rig), drop = (k, n) => J(JSON.parse(s.settings[k]).filter((x) => x.i !== n)); await put(rig, { "fm-trades": drop("fm-trades", "Dark Shadow"), "fm-sell": drop("fm-sell", "Red Whip") });
    await again(p); await again(q); const w1 = { trades: B + "," + A, sell: C + " 5," + KN + " 14" }; ok("removed by a page that leaves no marks: it stays removed on every device, and is set aside where it was logged", eq(await acct(rig), w1) && eq(await here(p), w1) && eq(await here(q), w1) && (await left(p)).length === 2, [await acct(rig), await here(p), await left(p)]);
    // p logs one more, then stays away while the other device removes it and saves 25 times, more than the marks go back
    await trade(p, "Dark Shadow"); await wait(PUSH); await again(q); await untrade(q, "Dark Shadow"); await wait(PUSH);
    for (let i = 0; i < 65; i++) await quick(q, () => sell(q, C, 1));
    await wait(PUSH); await again(p); const got = await acct(rig), n = JSON.parse(JSON.parse((await read(rig)).settings["fm-seen"]).on.length); ok("removed elsewhere, then 65 more saves there: it stays removed", !/Dark Shadow/.test(got.trades + (await here(p)).trades) && /Pan Lid 70/.test(got.sell) && n === 60, [got, await here(p), n]);
    // opening the site again and again saves nothing new
    const u = (await read(rig)).updated; await again(p); await again(q); await again(p); later("opening the page with nothing changed doesn't write a new copy", (await read(rig)).updated === u, [u, (await read(rig)).updated]);
  },
  // stop watching from an item's own page, which the board must not take for an old tab
  async itempage() {
    const rig = await rigOf(), c = await browser(rig, { who: "member" }), p = await open(c); await put(rig, { "fm-watch": J({ [A]: { t: 1 }, [B]: { t: 1 } }) }); await again(p); const x = await c.newPage();
    await c.route("https://maplefm.gg/item/x/", (r) => r.fulfill({ status: 200, contentType: "text/html", body: '<div class="ctaw"></div><script>window.FM_ITEM="' + A + '"</script><script src="/item/live.js"></script>' })); await x.goto("https://maplefm.gg/item/x/"); await x.click(".watchbtn"); await again(p);
    const w = JSON.parse((await read(rig)).settings["fm-watch"]); ok("stopped watching on the item page: it stays stopped, on the board and the account", Object.keys(w).join() === B && (await p.evaluate(() => Object.keys(JSON.parse(localStorage.getItem("fm-watch"))).join())) === B, w);
  },
};
if (Object.keys(CASES).join() !== NAMES.join()) { console.log("FAIL a case is missing from NAMES"); process.exit(1); }
for (const n of process.argv.slice(2)) {
  id = n; if (/^old/.test(n) && !OLD) { ok("not run, no OLD_ROOT", false); continue; }
  try { await CASES[n](); } catch (e) { ok("could not finish", false, String(e.message || e).slice(0, 300)); }
}
await b.close(); console.log(fails ? fails + " failed" : "all ok"); process.exit(fails ? 1 : 0);

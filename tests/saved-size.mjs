// What a player's save weighs after months of ordinary use (Dec 22 2026: a list of "price moves already seen" that grew every
// day, was never trimmed, and pushed an account over the server's limit, so nothing that player changed was saved any
// more). Real page, real Worker code, made-up accounts.
//   - every setting that goes to the account is named below with how it grows. A new one fails here until it has a line.
//   - what only the page needs is trimmed; what the player made is never touched, whatever the size.
//   - an account or a browser that is already too full comes right by itself on the next visit.
//
//   FIXTURE=market-a NODE_PATH=$(npm root -g) node --experimental-sqlite tests/saved-size.mjs [case ...]
//   SERVER_ROOT=<checkout>  that checkout's server     PAGE_ROOT=<checkout>  that checkout's page
import { createRequire } from "module"; import { fileURLToPath, pathToFileURL } from "url"; import fs from "fs"; import path from "path";
const HERE = path.join(path.dirname(fileURLToPath(import.meta.url)), ".."), SITE = process.env.PAGE_ROOT || HERE;
const rq = createRequire(import.meta.url), pw = rq("playwright"), fx = rq("./fixture.cjs");
const { makeRig } = await import(pathToFileURL(path.join(process.env.SERVER_ROOT || HERE, "tests/signedin/rig.mjs")).href);
if (fx.mode !== "replay") { console.log("FAIL saved-size needs FIXTURE=<pack>"); process.exit(1); }
let fails = 0, id = ""; const ok = (n, c, x) => { console.log((c ? "ok   " : "FAIL ") + id + ": " + n + (c ? "" : " | " + JSON.stringify(x))); if (!c) fails++; };
const TYPE = { ".html": "text/html", ".css": "text/css", ".js": "application/javascript", ".png": "image/png", ".json": "application/json" };
const b = fx.attach(await pw.chromium.launch()), wait = (ms) => new Promise((r) => setTimeout(r, ms)), J = JSON.stringify;
const HEAD = { "content-type": "application/json", "access-control-allow-origin": "https://maplefm.gg", "access-control-allow-credentials": "true" };

// own: the player made it, it grows with what they do and is never trimmed. small: one value. page: only the page needs it,
// so it has to stay under the number of characters given, however long the site is used.
const GROWS = { "fm-watch": "own", "fm-pos": "own", "fm-trades": "own", "fm-sell": "own", "fm-sell-hide": "own", "fm-sold": 30000, "fm-watch-seen": 6000, "fm-seen": 1500, "fm-tiers-seen": 2500,
  "fm-watch-th": "small", "fm-fee": "small", "fm-pf-period": "small", "fm-min-profit": "small", "fm-night": "small", "fm-activity": "small", "fm-fast-pct": "small", "fm-sound": "small", "fm-me": "small", "fm-sell-src": "small", "fm-buy-sort": "small", "fm-club": "small", "fm-fb-tuck": "small", "fm-ranks-open": "small", "fm-gatherer": "small", "fm-upd-hide": "small", "fm-digest": "small" };

async function browser(rig, st, local) {
  const c = await b.newContext({ viewport: { width: 1280, height: 900 } });
  await c.addInitScript((o) => { try { if (localStorage.getItem("t-set")) return; localStorage.setItem("t-set", "1"); for (const k of Object.keys(o)) localStorage.setItem(k, o[k]); } catch (e) {} }, local || {});
  await c.route(/classicrank\.com/, (r) => r.fulfill({ status: 200, contentType: "application/json", body: '{"data":[]}' }));
  await c.route(/api\.maplefm\.gg\/(hit|speed)/, (r) => r.fulfill({ status: 204, body: "" }));
  await c.route(/^https:\/\/maplefm\.gg\/(\?[^#]*)?$|^https:\/\/maplefm\.gg\/(assets\/|data\/(itemdb|abbr|mapnames|nx_prices)\.json)/, (r) => { const u = new URL(r.request().url()), f = path.join(SITE, u.pathname === "/" ? "index.html" : u.pathname); return fs.existsSync(f) ? r.fulfill({ status: 200, contentType: TYPE[path.extname(f)] || "application/octet-stream", body: fs.readFileSync(f) }) : r.fulfill({ status: 404, body: "" }); });
  await c.route(/^https:\/\/api\.maplefm\.gg\/me/, async (route) => {
    const q = route.request(), u = new URL(q.url()), post = q.method() === "POST", body = post ? q.postData() || "" : undefined;
    const res = await rig.call(u.pathname + u.search, "member", { method: q.method(), headers: { "Content-Type": "application/json" }, body });
    if (post && /settings/.test(u.pathname)) (st.posts = st.posts || []).push([res.status, body.length]);
    await route.fulfill({ status: res.status, headers: HEAD, body: await res.text() });
  });
  return c;
}
const ready = (p) => p.waitForFunction(() => window.fmD && window.fmD() && !window.fmD().preview && window.fmD().list.length > 50, null, { timeout: 60000 });
const open = async (c) => { const p = await c.newPage(); await p.goto("https://maplefm.gg/#positions", { waitUntil: "load" }); await ready(p); await wait(2500); return p; };
const trade = async (p, n) => { await p.evaluate(() => document.getElementById("tab-pos").click()); await p.fill("#pos-item", n); await p.fill("#pos-paid", "1m"); await p.click("#pos-add"); await wait(3500); };
const acct = async (rig) => { const s = (await (await rig.call("/me/settings", "member")).json()).settings || {}; const o = {}; for (const k of Object.keys(s)) o[k] = typeof s[k] === "string" ? s[k] : J(s[k]); return o; };
const put = async (rig, settings) => (await rig.call("/me/settings", "member", { method: "POST", headers: { "Content-Type": "application/json" }, body: J({ settings, base: 0 }) })).status;
const local = (p) => p.evaluate(() => { const o = {}; for (let i = 0; i < localStorage.length; i++) { const k = localStorage.key(i); o[k] = localStorage.getItem(k); } return o; });

// months of use: moves seen on each past day, by the page's own naming of the days
const ITEMS = ["Work Gloves", "Steel Slain", "Pan Lid", "Ilbi Throwing Stars", "Scroll for Gloves for ATT 60%", "White Label Ring", "Blue Chaos Robe", "Brown Lionheart Battle Mail"];
const moves = (size, at) => { const o = {}; for (let d = 1; J(o).length < size; d++) { const day = new Date(at - d * 864e5).toDateString(); for (const n of ITEMS) for (const w of ["up", "down"]) o[n + "|" + day + "|" + w] = 1; } return J(o); };
const TR = (n) => J(Array.from({ length: n }, (_, k) => ({ id: "t" + k, i: ITEMS[k % 3], side: "buy", q: 1, p: 1000 + k, t: 1790000000000 + k * 1000 })));
const MINE = { "fm-trades": TR(40), "fm-watch": J({ "Work Gloves": { t: 1 }, "Pan Lid": { t: 2 } }), "fm-sell": J([{ i: "Steel Slain", q: 3, t: 1790000000000 }]), "fm-sell-hide": J({ "Pan Lid|{}": 1790000000 }), "fm-watch-th": "20" };
// every position is there, as many, at the price and since the day the trades say (they are all buys)
const posKept = (o) => { const w = {}; for (const x of JSON.parse(o["fm-trades"] || "[]")) { const e = w[x.i] || (w[x.i] = { q: 0, c: 0, t: Infinity }); e.q += x.q; e.c += x.q * x.p; e.t = Math.min(e.t, x.t); }
  let v; try { v = JSON.parse(o["fm-pos"]); } catch (e) {} return Array.isArray(v) && v.length === Object.keys(w).length && v.length > 2 && v.every((l) => w[l.i] && l.q === w[l.i].q && l.paid === Math.round(w[l.i].c / w[l.i].q) && l.t === w[l.i].t); };
const mineKept = (o, extra) => { const t = JSON.parse(o["fm-trades"] || "[]"), ids = new Set(t.map((x) => x.id)); return JSON.parse(MINE["fm-trades"]).every((x) => ids.has(x.id)) && t.length === 40 + (extra || 0) && ["fm-watch", "fm-sell", "fm-sell-hide", "fm-watch-th"].every((k) => o[k] === MINE[k]); };
const clock = await (async () => { const c = await b.newContext(), p = await c.newPage(); const t = await p.evaluate(() => Date.now()); await c.close(); return t; })();

const CASES = {
  async named() {
    const s = fs.readFileSync(path.join(SITE, "assets/board.js"), "utf8"), m = /var SYNC_KEYS = (\[[^\]]*\])/.exec(s), keys = m ? JSON.parse(m[1]) : [];
    ok("every setting that goes to the account has a line above that says how it grows", keys.length > 20 && keys.every((k) => GROWS[k]), keys.filter((k) => !GROWS[k]));
  },
  // the browser and the account are both long past the limit's edge
  async full() {
    const rig = await makeRig({}), st = {}, near = { ...MINE, "fm-watch-seen": moves(38000, clock) }; let s = await put(rig, near); ok("an account that is nearly full to start with", s === 200, s);
    const c = await browser(rig, st, { ...MINE, "fm-watch-seen": moves(56000, clock) }), p = await open(c); await trade(p, "Steel Slain"); const a = await acct(rig), last = st.posts && st.posts[st.posts.length - 1];
    ok("the next visit saves again, with nobody doing anything", last && last[0] === 200 && !st.posts.some((x) => x[0] === 413), st.posts); ok("the trade logged today is on the account", mineKept(a, 1), [JSON.parse(a["fm-trades"]).length]);
    const l = await local(p); ok("trades, sell list, watchlist and what was removed from it are exactly as they were, here and there", mineKept(l, 1) && mineKept(a, 1), 0); ok("every position stays too, here and there", posKept(l) && posKept(a), [l["fm-pos"], a["fm-pos"]]);
    for (const k of Object.keys(GROWS)) if (typeof GROWS[k] === "number") ok(k + " stays under " + GROWS[k] + " characters", (a[k] || "").length < GROWS[k], (a[k] || "").length);
    const rest = Object.keys(a).filter((k) => GROWS[k] !== "own").reduce((n, k) => n + J(a[k]).length + k.length + 4, 0); ok("all that isn't the player's own work stays under 12,000 characters together", rest < 12000, rest); await c.close();
  },
  // another device still has, and sends, the long list
  async other() {
    const rig = await makeRig({}), st = {}, c = await browser(rig, st, MINE), p = await open(c); await trade(p, "Steel Slain"); await p.close(); const a0 = await acct(rig);
    await put(rig, { ...a0, "fm-watch-seen": moves(38000, clock) }); const q = await open(c); await trade(q, "Pan Lid"); const a = await acct(rig); ok("a device with an older page sent the long list back: it's trimmed again", (a["fm-watch-seen"] || "").length < GROWS["fm-watch-seen"] && !st.posts.some((x) => x[0] === 413), [(a["fm-watch-seen"] || "").length, st.posts]); ok("and nothing else changed", mineKept(a, 2), 0); await c.close();
  },
  // a new browser takes over an account that is nearly full: it has to be able to save, too
  async fresh() {
    const rig = await makeRig({}), st = {}; await put(rig, { ...MINE, "fm-watch-seen": moves(56000 - J(J(MINE)).length, clock) }); const c = await browser(rig, st, {}), p = await open(c); await trade(p, "Steel Slain"); const a = await acct(rig);
    ok("signed in on a new browser with a nearly full account: a trade saves", !(st.posts || []).some((x) => x[0] === 413) && mineKept(a, 1), st.posts); ok("the long list is trimmed on the account", (a["fm-watch-seen"] || "").length < GROWS["fm-watch-seen"], (a["fm-watch-seen"] || "").length); await c.close();
  },
  // trimming must not ring the bell again for what was seen today
  async today() {
    const rig = await makeRig({}), st = {}, all = await (async () => { const c = await browser(rig, {}, {}), p = await open(c), n = await p.evaluate(() => window.fmD().list.filter((i) => !i.equip && i.mv && i.mv[0] != null && Math.abs(i.mv[0]) >= 0.2).slice(0, 5).map((i) => i.item)); await c.close(); return n; })();
    if (!all.length) return ok("the pack has items that moved", false, 0); const w = J(Object.fromEntries(all.map((n) => [n, { t: 1 }])));
    const c = await browser(rig, st, { "fm-watch": w, "fm-watch-seen": moves(30000, clock) }), p = await open(c); await wait(1500); const one = JSON.parse((await local(p))["fm-watch-seen"] || "{}"), day = await p.evaluate(() => new Date().toDateString()), got = Object.keys(one).filter((k) => k.includes("|" + day + "|"));
    ok("today's moves are noted", got.length === all.length, [got, all]); await p.reload(); await ready(p); await wait(2000); const two = JSON.parse((await local(p))["fm-watch-seen"]); ok("and are still noted after a reload, so nothing is announced twice", got.every((k) => two[k]), two); await c.close();
  },
};
const want = process.argv.slice(2); for (const k of want.length ? want : Object.keys(CASES)) { id = k; try { await CASES[k](); } catch (e) { ok("ran to its end", false, String(e).slice(0, 500)); } }
await b.close(); console.log(fails ? fails + " failed" : "all ok"); process.exit(fails ? 1 : 0);

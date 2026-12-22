// What a player saves is still there afterwards (Dec 22 2026, saved-data audit). Real page, real Worker code, made-up
// accounts and storage (tests/signedin/rig.mjs). Each case saves something the way a player would, puts it through one
// way a save can go wrong (a second device, a second tab, a signed-out spell, a refused or failed save, a full browser
// store), and then looks at what is really kept, on the account and in the browser, not at what the page says.
//
//   FIXTURE=market-a NODE_PATH=$(npm root -g) node --experimental-sqlite tests/saved-data.mjs
//   ROOT=<another checkout>   test that checkout's page and Worker instead of this one's
//   ONLY=a,b                  only these cases
//   OLD_ROOT=<checkout>       also: a page of that older version left open on one device (case oldpage)
import { createRequire } from "module"; import { fileURLToPath, pathToFileURL } from "url"; import fs from "fs"; import path from "path";
const HERE = path.join(path.dirname(fileURLToPath(import.meta.url)), ".."), SITE = process.env.ROOT || HERE, OLD = process.env.OLD_ROOT || "";
const rq = createRequire(import.meta.url), pw = rq("playwright"), fx = rq("./fixture.cjs");
const { makeRig } = await import(pathToFileURL(path.join(SITE, "tests/signedin/rig.mjs")).href);
// one process holds several made-up stores in turn, and the Worker remembers that it made its tables: made here for each
const newRig = async (o) => { const r = await makeRig(o); r.DB.sq.exec("CREATE TABLE IF NOT EXISTS settings (id TEXT PRIMARY KEY, updated INTEGER NOT NULL, body TEXT NOT NULL, mirrored INTEGER NOT NULL DEFAULT 0, kvseen TEXT NOT NULL DEFAULT ''); CREATE TABLE IF NOT EXISTS settings_old (id TEXT NOT NULL, k TEXT NOT NULL, at INTEGER NOT NULL, updated INTEGER NOT NULL, body TEXT NOT NULL, PRIMARY KEY (id, k))"); return r; };
if (fx.mode !== "replay") { console.log("FAIL saved-data needs FIXTURE=<pack>"); process.exit(1); }
const ONLY = (process.env.ONLY || "").split(",").filter(Boolean), out = [];
const ok = (id, n, c, x) => { out.push({ id, n, ok: !!c }); console.log((c ? "ok   " : "FAIL ") + id + " " + n + (c ? "" : " | " + JSON.stringify(x))); };
const TYPE = { ".html": "text/html", ".css": "text/css", ".js": "application/javascript", ".png": "image/png", ".json": "application/json" };
const same = (a, b) => JSON.stringify([...a].sort()) === JSON.stringify([...b].sort());
const b = fx.attach(await pw.chromium.launch());
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const PUSH = 3200;                       // the page saves to the account 2.5 s after a change

async function ctx(seed, R1) {
  let R = R1 || SITE;
  const c = await b.newContext({ viewport: { width: 1280, height: 900 } });
  await c.route(/classicrank\.com/, (r) => r.fulfill({ status: 200, contentType: "application/json", body: '{"data":[]}' }));
  await c.route(/api\.maplefm\.gg\/(hit|speed)/, (r) => r.fulfill({ status: 204, body: "" }));
  await c.route(/^https:\/\/maplefm\.gg\/(\?[^#]*)?$|^https:\/\/maplefm\.gg\/(assets\/|quests\.html|map\.html|item\/live\.js)/, (r) => { const u = new URL(r.request().url()), f = path.join(R, u.pathname === "/" ? "index.html" : u.pathname); if (!fs.existsSync(f)) return r.fulfill({ status: 404, body: "" }); r.fulfill({ status: 200, contentType: TYPE[path.extname(f)] || "application/octet-stream", body: fs.readFileSync(f) }); });
  c.useRoot = (x) => { R = x; };
  if (seed) await c.addInitScript((o) => { if (!localStorage.getItem("seeded")) { localStorage.setItem("seeded", "1"); for (const k in o) localStorage.setItem(k, o[k]); } }, seed);
  return c;
}
// the signed-in side: who can change (sign out, another account); mode can break the saving
async function link(c, rig, st) {
  await c.route(/^https:\/\/api\.maplefm\.gg\/(me|logout)/, async (route) => {
    const q = route.request(), u = new URL(q.url());
    if (st.mode === "off" && /settings|quests|build|alerts/.test(u.pathname)) return route.abort();
    if (st.mode === "500" && q.method() === "POST" && /settings|quests|build|alerts/.test(u.pathname)) return route.fulfill({ status: 500, headers: { "access-control-allow-origin": "https://maplefm.gg", "access-control-allow-credentials": "true" }, body: "error code: 1101" });
    if (u.pathname === "/logout") st.who = "visitor";
    const res = await rig.call(u.pathname + u.search, st.who, { method: q.method(), headers: { "Content-Type": "application/json" }, body: q.method() === "POST" ? q.postData() || "" : undefined });
    if (/settings/.test(u.pathname) && q.method() === "POST") (st.posts = st.posts || []).push(res.status);
    await route.fulfill({ status: res.status, headers: { "content-type": "application/json", "access-control-allow-origin": "https://maplefm.gg", "access-control-allow-credentials": "true" }, body: await res.text() });
  });
}
const ready = (p) => p.waitForFunction(() => window.fmD && window.fmD() && !window.fmD().preview && window.fmD().list.length > 50, null, { timeout: 90000 }).then(() => p.waitForTimeout(1000));
async function open(c, hash) { const p = await c.newPage(); await p.goto("https://maplefm.gg/" + (hash || "#positions"), { waitUntil: "load" }); await ready(p); return p; }
// reopened on My positions: reopening on Sell my items is its own case (sellreopen)
const reload = async (p) => { await p.evaluate(() => history.replaceState(null, "", "#positions")); await p.reload(); await ready(p); await p.waitForTimeout(1500); };
const tab = (p, t) => p.click("#tab-" + t);
const trade = async (p, n) => { await tab(p, "pos"); await p.fill("#pos-item", n); await p.fill("#pos-paid", "1m"); await p.click("#pos-add"); };
const sell = async (p, n) => { await tab(p, "sell"); await p.fill("#sell-item", n); await p.fill("#sell-qty", "2"); await p.click("#sell-add"); };
const watch = async (p, n) => { await tab(p, "prices"); await p.fill("#q", n); await p.click('tr[data-item="' + n + '"] .star', { timeout: 15000 }); await p.fill("#q", ""); };
const kept = (p, k) => p.evaluate((k) => { const v = JSON.parse(localStorage.getItem(k) || "null"); return !v ? [] : Array.isArray(v) ? v.map((x) => x.i) : Object.keys(v); }, k);
async function acct(rig, who, k) { const v = JSON.parse(((await (await rig.call("/me/settings", who)).json()).settings || {})[k] || "null"); return !v ? [] : Array.isArray(v) ? v.map((x) => x.i) : Object.keys(v); }
const journal = (n, tag, t0) => JSON.stringify([...Array(n)].map((_, k) => ({ id: tag + k.toString(36).padStart(8, "0"), i: "Work Gloves", side: "buy", q: 1, p: 1000 + k, t: (t0 || 1797000000000) + k * 1000 })));
const A = "Work Gloves", B = "Steel Slain", C = "Steely Throwing Knives", DD = "Dark Shadow";

const CASES = {
  // two devices on one account, one left open while the other saves
  async watchlist() { await twoDevices("watchlist", "fm-watch", watch); },
  async selllist() { await twoDevices("selllist", "fm-sell", sell); },
  async trades() { await twoDevices("trades", "fm-trades", trade); },
  // the item page's Watch button, then the board opened after another device saved
  async itemwatch(cs) {
    const rig = await newRig({}), pc = { who: "member" }, ph = { who: "member" }; await link(cs[0], rig, pc); await link(cs[1], rig, ph);
    const p = await open(cs[0]), q = await open(cs[1]); await watch(p, A); await wait(PUSH);
    await cs[0].route("https://maplefm.gg/item/x/", (r) => r.fulfill({ status: 200, contentType: "text/html", body: '<div class="ctaw"></div><script>window.FM_ITEM="' + C + '"</script><script src="/item/live.js"></script>' }));
    await p.goto("https://maplefm.gg/item/x/"); await p.click(".watchbtn"); const said = await p.innerText(".watchnote");
    await wait(1100); await watch(q, B); await wait(PUSH); await p.goto("https://maplefm.gg/#positions"); await ready(p); await wait(PUSH);
    ok("itemwatch", 'watched on an item page ("' + said.slice(0, 22) + '"), another device saved since: still watched', (await kept(p, "fm-watch")).includes(C), { browser: await kept(p, "fm-watch"), account: await acct(rig, "member", "fm-watch") });
  },
  // signed out for a while (sign-ins last 30 days), trades logged here meanwhile, then signed in again
  async signedout(cs) {
    const rig = await newRig({}), pc = { who: "visitor" }, ph = { who: "member" }; await link(cs[0], rig, pc); await link(cs[1], rig, ph);
    const p = await open(cs[0]); await trade(p, A); await sell(p, A); const q = await open(cs[1]); await trade(q, B); await wait(PUSH);
    pc.who = "member"; await reload(p); await wait(PUSH);
    ok("signedout", "trades logged before signing in are kept beside the account's", same(await kept(p, "fm-trades"), [A, B]), { browser: await kept(p, "fm-trades"), account: await acct(rig, "member", "fm-trades") });
    ok("signedout", "and they reach the account", same(await acct(rig, "member", "fm-trades"), [A, B]), await acct(rig, "member", "fm-trades"));
    ok("signedout", "the sell list made before signing in is kept", (await kept(p, "fm-sell")).includes(A), await kept(p, "fm-sell"));
  },
  // both devices change the same things while neither can reach the account, then both come back
  async conflict(cs) {
    const rig = await newRig({}), pc = { who: "member" }, ph = { who: "member" }; await link(cs[0], rig, pc); await link(cs[1], rig, ph);
    const p = await open(cs[0]); await trade(p, A); await trade(p, B); await sell(p, A); await sell(p, B); await watch(p, A); await wait(PUSH + 1100); const q = await open(cs[1]); await wait(PUSH);
    const start = await kept(q, "fm-trades"); pc.mode = ph.mode = "off";
    const del = async (x, view, row, n) => { await tab(x, view); await x.click(row + ":has-text('" + n + "') .rm", { timeout: 8000 }); };
    await del(p, "pos", "#trade-rows tr", A); await trade(p, C); await sell(p, A);            // PC: deletes the A trade, logs C, two more A to sell
    await trade(q, DD); await sell(q, A); await del(q, "sell", "#sell-rows tr:not(.whyrow)", B);   // phone: logs DD, two more A to sell, takes B off
    pc.mode = ph.mode = ""; await reload(p); await wait(PUSH); await reload(q); await wait(PUSH); await reload(p); await wait(PUSH);
    const t = { start, pc: await kept(p, "fm-trades"), phone: await kept(q, "fm-trades"), account: await acct(rig, "member", "fm-trades") }, want = [B, C, DD];
    ok("conflict", "both logged offline, one also deleted: both new trades kept, the deleted one gone, everywhere the same", same(t.pc, want) && same(t.phone, want) && same(t.account, want), t);
    const sl = JSON.parse((await (await rig.call("/me/settings", "member")).json()).settings["fm-sell"] || "[]").map((x) => x.i + " x" + x.q);
    // the same number on both sides can be one sale entered twice or two of them, so it isn't added up: it is noted
    ok("conflict", "sell list: 2 more added on each device: 4 with a note that it may be 6, the one taken off stays off", same(sl, [A + " x4"]) && (await q.evaluate(() => (JSON.parse(localStorage.getItem("fm-sync-left")) || []).map((x) => x.k + " " + x.mine.i + " " + x.mine.q + " was " + x.mine.was).join())) === "fm-sell " + A + " 4 was 2", sl);
  },
  // an older version of the page left open on the PC while the phone uses the new one. It can't say what it started from,
  // so its save doesn't change the account; what was logged in it arrives once that PC opens the new page
  async oldpage(cs) {
    if (!OLD) return console.log("     oldpage not run (no OLD_ROOT)");
    const rig = await newRig({}), pc = { who: "member" }, ph = { who: "member" }; await link(cs[3], rig, pc); await link(cs[1], rig, ph);
    const p = await open(cs[3]), q = await open(cs[1]); await trade(q, A); await wait(PUSH + 1100); await trade(p, B); await wait(PUSH + 1100);
    ok("oldpage", "an old page left open saves after the phone: the phone's trade stays", same(await acct(rig, "member", "fm-trades"), [A]), await acct(rig, "member", "fm-trades"));
    cs[3].useRoot(SITE); await reload(p); await wait(PUSH); await reload(q); await wait(PUSH);
    ok("oldpage", "the PC opens the new page: both trades everywhere", same(await acct(rig, "member", "fm-trades"), [A, B]) && same(await kept(q, "fm-trades"), [A, B]) && same(await kept(p, "fm-trades"), [A, B]), { phone: await kept(q, "fm-trades"), pc: await kept(p, "fm-trades"), account: await acct(rig, "member", "fm-trades") });
  },
  // a trade wiped from the account by the old page and the old server, but still in the phone that logged it. From here
  // it looks the same as one deleted on purpose, so it isn't put back by itself: it is kept in the phone, set aside
  async recovers(cs) {
    if (!OLD) return console.log("     recovers not run (no OLD_ROOT)");
    const rig = await (await import(pathToFileURL(path.join(OLD, "tests/signedin/rig.mjs")).href)).makeRig({}), pc = { who: "member" }, ph = { who: "member" }; await link(cs[0], rig, pc); await link(cs[1], rig, ph); cs[0].useRoot(OLD); cs[1].useRoot(OLD);
    const p = await open(cs[0]), q = await open(cs[1]); await trade(q, A); await wait(PUSH + 1100); await trade(p, B); await wait(PUSH + 1100); const lost = await acct(rig, "member", "fm-trades");
    await p.close(); cs[1].useRoot(SITE); await reload(q); await wait(PUSH); const left = await q.evaluate(() => (JSON.parse(localStorage.getItem("fm-sync-left")) || []).map((x) => x.mine && x.mine.i));
    ok("recovers", "after an old page saved over the phone's trade (account then: " + lost.join() + "), the phone opens the new page: the wiped trade is still in the phone, set aside", same(lost, [B]) && (await kept(q, "fm-trades")).includes(B) && ((await kept(q, "fm-trades")).includes(A) || left.includes(A)), { lost, phone: await kept(q, "fm-trades"), left });
  },
  // two devices, a history far past the old limit
  async bighistory(cs) {
    const rig = await newRig({}), pc = { who: "member" }, ph = { who: "member" }; await link(cs[4], rig, pc); await link(cs[1], rig, ph);
    const p = await open(cs[4]); await trade(p, B); await wait(PUSH + 2000); const q = await open(cs[1]); await wait(PUSH); await trade(q, C); await wait(PUSH + 2000); await trade(p, DD); await wait(PUSH + 3000); await reload(q); await wait(PUSH);
    const n = { account: (await acct(rig, "member", "fm-trades")).length, pc: (await kept(p, "fm-trades")).length, phone: (await kept(q, "fm-trades")).length };
    ok("bighistory", "8,000 trades and one more from each of two devices, twice from the PC: 8,003 everywhere", n.account === 8003 && n.pc === 8003 && n.phone === 8003, n);
  },
  // a journal past the account's size limit
  async bigjournal(cs) {
    const rig = await newRig({}), pc = { who: "member" }, ph = { who: "member" }; await link(cs[2], rig, pc); await link(cs[1], rig, ph);
    const p = await open(cs[2]); await trade(p, B); await wait(PUSH); const n = (await kept(p, "fm-trades")).length, a0 = (await acct(rig, "member", "fm-trades")).length;
    const says = await p.evaluate(() => document.getElementById("m-acct").textContent + " / " + document.getElementById("signpill").title);
    ok("bigjournal", n + " trades: the account holds them all", a0 === n, { onAccount: a0, answers: pc.posts });
    ok("bigjournal", n + " trades: the page doesn't say saved when the account refused", a0 === n || !/saved/i.test(says), says);
    const q = await open(cs[1]); await trade(q, C); await wait(PUSH); await reload(p); await wait(PUSH);
    ok("bigjournal", "after a phone saves one trade, the PC still has its " + n, (await kept(p, "fm-trades")).length >= n, { pcNow: (await kept(p, "fm-trades")).length });
  },
  // a saved sell list, the page opened straight on Sell my items
  async sellreopen(cs) {
    const p = await open(cs[0], "#sell"); await sell(p, A); await wait(2500); await p.reload(); await p.waitForTimeout(12000);
    const r = await p.evaluate(() => ({ rows: document.getElementById("sell-rows").children.length, saysEmpty: !document.getElementById("sell-empty").hidden, fullBoard: !!(window.fmD && window.fmD() && !window.fmD().preview) }));
    ok("sellreopen", "reopened on Sell my items: the saved item is listed and the board loads", r.rows > 0 && !r.saysEmpty && r.fullBoard, Object.assign(r, { stored: await kept(p, "fm-sell") }));
  },
  // two tabs of the board in one browser, signed out
  async twotabs(cs) {
    const p = await open(cs[0]), q = await open(cs[0]);
    await trade(p, A); await trade(q, B); ok("twotabs", "a trade in each of two tabs: both kept", same(await kept(p, "fm-trades"), [A, B]), await kept(p, "fm-trades"));
    await sell(p, A); await sell(q, B); ok("twotabs", "a sell-list item in each of two tabs: both kept", same(await kept(p, "fm-sell"), [A, B]), await kept(p, "fm-sell"));
    await watch(p, A); await watch(q, B); await wait(700); ok("twotabs", "a watched item in each of two tabs: both kept", same(await kept(p, "fm-watch"), [A, B]), await kept(p, "fm-watch"));
  },
  // the same, signed in: the account must not lose the first tab's trade either
  async twotabsin(cs) {
    const rig = await newRig({}), st = { who: "member" }; await link(cs[0], rig, st); const p = await open(cs[0]), q = await open(cs[0]);
    await trade(p, A); await wait(PUSH + 1000); await trade(q, B); await wait(PUSH + 1000);
    ok("twotabsin", "a trade in each of two tabs, signed in: the account has both", same(await acct(rig, "member", "fm-trades"), [A, B]), await acct(rig, "member", "fm-trades"));
  },
  // two people sharing one browser
  async shared(cs) {
    const rig = await newRig({}), st = { who: "member" }, other = { who: "club" }; await link(cs[0], rig, st); await link(cs[1], rig, other);
    const q = await open(cs[1]); await trade(q, B); await wait(PUSH + 1100); const p = await open(cs[0]); await trade(p, A); await wait(PUSH);
    await p.evaluate(() => document.getElementById("m-acct").click()); await wait(800); st.who = "club"; await p.evaluate(() => sessionStorage.clear()); await reload(p); await wait(PUSH);
    ok("shared", "signing in as someone else leaves their account's trades alone", same(await acct(rig, "club", "fm-trades"), [B]), { theirAccount: await acct(rig, "club", "fm-trades") });
    ok("shared", "and the first person's account keeps theirs", same(await acct(rig, "member", "fm-trades"), [A]), await acct(rig, "member", "fm-trades"));
  },
  // the save fails
  async failed(cs) {
    const rig = await newRig({}), st = { who: "member", mode: "500" }; await link(cs[0], rig, st); const p = await open(cs[0]); await trade(p, A); await wait(PUSH);
    const says = await p.evaluate(() => document.getElementById("m-acct").textContent + " / " + document.getElementById("signpill").title);
    ok("failed", "the server failed the save: the page doesn't say saved", !/settings (are )?saved/i.test(says) && says.split(" / ").every((x) => /not saved/i.test(x)), says);
    st.mode = ""; await reload(p); await wait(PUSH); ok("failed", "and the trade reaches the account on the next visit", same(await acct(rig, "member", "fm-trades"), [A]), await acct(rig, "member", "fm-trades"));
  },
  // changed, and the page closed before the 2.5 s are up, while another device saved
  async quickclose(cs) {
    const rig = await newRig({}), pc = { who: "member" }, ph = { who: "member" }; await link(cs[0], rig, pc); await link(cs[1], rig, ph);
    const p = await open(cs[0]); await trade(p, A); await wait(PUSH + 1100); const q = await open(cs[1]); await trade(q, B); await sell(q, B); await wait(PUSH);
    await trade(p, C); await sell(p, C); await reload(p); await wait(PUSH);
    ok("quickclose", "trade logged, page closed at once, another device had saved: kept", (await kept(p, "fm-trades")).includes(C), await kept(p, "fm-trades"));
    ok("quickclose", "the same for the sell list", (await kept(p, "fm-sell")).includes(C), await kept(p, "fm-sell"));
  },
  // the browser's own store is full
  async full(cs) {
    const p = await open(cs[0]); await trade(p, A);
    const filled = await p.evaluate(() => { let s = "x".repeat(1 << 20), k = 0; for (; s.length;) { try { localStorage.setItem("zz" + k++, s); } catch (e) { s = s.slice(0, s.length >> 1); } } return k; });
    await trade(p, B); const shown = await p.evaluate(() => document.getElementById("trade-rows").children.length), text = await p.evaluate(() => document.body.innerText); const k = await kept(p, "fm-trades");
    ok("full", "browser store full: a trade that wasn't kept isn't shown as logged without a warning", k.length === shown || /couldn.t (be )?save|not saved|storage is full|no room to save this/i.test(text), { shown, kept: k.length, filled });
  },
};
async function twoDevices(id, key, add) {
  const cs = pool.splice(0, 2), rig = await newRig({}), pc = { who: "member" }, ph = { who: "member" }; await link(cs[0], rig, pc); await link(cs[1], rig, ph);
  const p = await open(cs[0]), q = await open(cs[1]);
  await add(q, A); await wait(PUSH + 1100); await add(p, B); await wait(PUSH + 1100);
  ok(id, "added on the phone, then on a PC left open: the account has both", same(await acct(rig, "member", key), [A, B]), await acct(rig, "member", key));
  await reload(q); await wait(PUSH); ok(id, "and the phone still has its own", (await kept(q, key)).includes(A), await kept(q, key));
}
// contexts first: the rig moves this process's clock (tests/signedin/rig.mjs)
const pool = []; for (let i = 0; i < 6; i++) pool.push(await ctx());
const run = Object.keys(CASES).filter((k) => !ONLY.length || ONLY.includes(k)), sets = {};
for (const k of run) sets[k] = CASES[k].length ? [await ctx(), await ctx(), await ctx({ "fm-trades": journal(900, "pc") }), OLD && k === "oldpage" ? await ctx(null, OLD) : null, k === "bighistory" ? await ctx({ "fm-trades": journal(8000, "pc") }) : null].filter((c, i) => c || i < 5) : null;
for (const k of run) { try { await CASES[k](sets[k]); } catch (e) { ok(k, "could not run", false, String(e.message || e).slice(0, 300)); } if (sets[k]) for (const c of sets[k].filter(Boolean)) await c.close().catch(() => {}); }
await b.close(); const bad = out.filter((x) => !x.ok).length;
if (process.env.OUT) fs.writeFileSync(process.env.OUT, JSON.stringify(out, null, 1));
console.log(bad ? bad + " of " + out.length + " failed" : "all " + out.length + " ok"); process.exit(bad ? 1 : 0);

// A player's saved things reach their account, or the page says they did not (Dec 22 2026). Made-up accounts and data;
// the real Worker and the real page. Reproduced on the code before this change:
//   D. a sell list or watch list open on two devices: the one that saved last replaced the other's whole list.
//   E. two tabs: the second one's save dropped the trade logged in the first, here and in the account.
//   F. someone else signing in on the same browser got the first person's lists saved over their account.
//   K. a page left open for one person saved that person's lists into the account of the next one to sign in.
//   I. the browser's storage emptied under an open page: its next save emptied the account's trades.
//   G. a list that had never been saved was replaced by whatever the account held.
//   H. a browser last used with the older page brought back what another device had deleted, and the larger quantity won.
//   A. over 60,000 characters (about 600 trades) the server refused every later save, and nothing said so.
//   B. two devices saving at the same moment: both were told "saved", one of them was lost.
//   C. a save that failed still read "settings saved" in the account menu, and wasn't tried again.
// Run: FIXTURE=market-a NODE_PATH=$(npm root -g) node --experimental-sqlite tests/settings-save.mjs [page|race|two|one|old|share]
// (no word: all the parts, one after the other, each in a process of its own: each starts from an empty account)
import { createRequire } from "module"; import { fileURLToPath } from "url"; import fs from "fs"; import path from "path"; import { spawnSync } from "child_process";
if (!process.argv[2]) process.exit(["page", "race", "two", "one", "old", "share"].map((p) => spawnSync(process.execPath, ["--experimental-sqlite", fileURLToPath(import.meta.url), p], { stdio: "inherit" }).status).some((x) => x !== 0) ? 1 : 0);
const rq = createRequire(import.meta.url), pw = rq("playwright"), R = path.join(path.dirname(fileURLToPath(import.meta.url)), ".."), fx = rq("./fixture.cjs");
const { makeRig } = await import("./signedin/rig.mjs");
let fails = 0; const ok = (n, c, x) => { console.log((c ? "ok   " : "FAIL ") + n + (c ? "" : " | " + JSON.stringify(x))); if (!c) fails++; };
if (fx.mode !== "replay") { console.log("FAIL settings-save needs FIXTURE=<pack>"); process.exit(1); }
// the site's own lists are served too: a reload cuts off the first request for one, and the page then asks here
const TYPE = { ".json": "application/json", ".html": "text/html", ".css": "text/css", ".js": "application/javascript", ".png": "image/png" };
const b = fx.attach(await pw.chromium.launch()), many = (n, k = "m") => Array.from({ length: n }, (_, i) => ({ id: k + i, i: "Steely Throwing Knives", side: "buy", q: 1, p: 13000000, t: 1797000000000 + i }));
async function ctx() {
  const c = await b.newContext({ viewport: { width: 1280, height: 900 } });
  await c.route(/classicrank\.com/, (r) => r.fulfill({ status: 200, contentType: "application/json", body: '{"data":[]}' }));
  await c.route(/api\.maplefm\.gg\/hit/, (r) => r.fulfill({ status: 204, body: "" }));
  await c.route(/^https:\/\/maplefm\.gg\/(\?[^#]*)?$|^https:\/\/maplefm\.gg\/(assets\/|data\/(itemdb|abbr|mapnames|nx_prices)\.json)/, (r) => { const u = new URL(r.request().url()), f = path.join(R, u.pathname === "/" ? "index.html" : u.pathname); if (!fs.existsSync(f)) return r.fulfill({ status: 404, body: "" }); r.fulfill({ status: 200, contentType: TYPE[path.extname(f)] || "text/plain", body: fs.readFileSync(f) }); });
  return c;
}
// contexts first: the rig moves this process's clock (tests/signedin/rig.mjs)
const c1 = await ctx(), c2 = await ctx();

const rig = await makeRig({});
const get = async (r = rig) => (await r.call("/me/settings", "member")).json();
const held = (s) => { try { return JSON.parse(s.settings["fm-trades"]); } catch (e) { return []; } };

const on = (x) => process.argv[2] === x;
// ---- the page
if (on("page") || on("race") || on("two") || on("one") || on("old") || on("share")) {
  let hold = null, held1 = 0; const rg = rig; let who = "member", mode = "", gate = null, posts = 0, lastMe = Date.now();
  // (the server knows who asks by the cookie of that moment, so nobody is switched here while a page is still talking to it)
  for (const c of [c1, c2]) for (const ev of ["request", "requestfinished", "requestfailed"]) c.on(ev, (q) => { if (/api\.maplefm\.gg\/me/.test(q.url())) lastMe = Date.now(); });
  for (const c of [c1, c2]) await c.route(/^https:\/\/api\.maplefm\.gg\/me/, async (route) => {
    const q = route.request(), u = new URL(q.url()), h = { "content-type": "application/json", "access-control-allow-origin": "https://maplefm.gg", "access-control-allow-credentials": "true" };
    if (q.method() === "POST") { posts++; if (mode === "500") return route.fulfill({ status: 500, headers: h, body: "error" }); if (mode === "cut") return route.abort(); if (mode === "deaf") { await rg.call(u.pathname + u.search, who, { method: "POST", headers: { "Content-Type": "application/json" }, body: q.postData() }); return route.abort(); } if (gate) await gate(); }
    const res = await rg.call(u.pathname + u.search, who, { method: q.method(), headers: { "Content-Type": "application/json" }, body: q.method() === "POST" ? q.postData() : undefined });
    if (hold && q.method() === "POST") { held1++; await hold; }
    await route.fulfill({ status: res.status, headers: h, body: await res.text() });
  });
  const ready = (p) => p.waitForFunction(() => window.fmD && window.fmD() && !window.fmD().preview && window.fmD().list.length > 50, null, { timeout: 25000 }).then(() => p.waitForTimeout(800));
  const open = async (c) => { const p = await c.newPage(); await p.goto("https://maplefm.gg/?items=old#positions", { waitUntil: "load" }); await ready(p); return p; };
  const add = async (p, n) => { await p.fill("#pos-item", n); await p.fill("#pos-paid", "1m"); await p.click("#pos-add"); };
  const acct = async () => held(await get(rg)).map((t) => t.i).sort().join(), menu = (p) => p.evaluate(() => document.getElementById("m-acct").textContent);
  const until = async (f, ms = 15000) => { const t = performance.now(); while (performance.now() - t < ms) { if (await f()) return true; await new Promise((r) => setTimeout(r, 200)); } return false; };
  const [p1, p2] = await Promise.all([open(c1), open(c2)]);
  if (on("page")) {
  for (const m of ["500", "cut"]) {
    mode = m; const n = posts, item = m === "500" ? "Pan Lid" : "Dark Shadow"; await add(p1, item); await until(async () => posts > n && /not saved/.test(await menu(p1)));
    ok("C. a save that fails (" + m + ") is not called saved", !/settings saved/.test(await menu(p1)) && /not saved/.test(await menu(p1)), await menu(p1));
    const tip = () => p1.evaluate(() => document.getElementById("signpill").title); ok("C. nor by the name's hover text", !/are saved/.test(await tip()) && /not saved/.test(await tip()), await tip());
    mode = ""; await p1.evaluate(() => window.dispatchEvent(new Event("online")));
    ok("C. once it can, it is saved without the player doing anything, and says so", await until(async () => (await acct()).includes(item) && /settings saved/.test(await menu(p1))), [await acct(), await menu(p1)]);
    ok("C. and the hover text agrees again", !/not saved/.test(await tip()), await tip());
  }
  const n0 = posts; await p1.evaluate(() => { for (let i = 0; i < 5; i++) window.syncTouch("fm-trades"); }); await p1.waitForTimeout(4000); ok("five changes in a row are one save", posts === n0 + 1, posts - n0);
  const list = await acct(); await p1.reload(); await ready(p1); await p1.waitForTimeout(1500); ok("a refresh keeps every trade once", (await p1.evaluate(() => JSON.parse(localStorage.getItem("fm-trades")).map((t) => t.i).sort().join())) === list && (await acct()) === list, await acct());
  }
  // A and B are about the server with versions (worker/src/settings.js). While the page is here without it they can't pass
  const VERSIONS = fs.existsSync(path.join(R, "worker/src/settings.js"));
  if (on("race") && !VERSIONS) console.log("later A, B (need the server part)");
  if (on("race") && VERSIONS) {
  // both have read the account before either saves
  let waiting = 0, go; const both = new Promise((r) => { go = r; }); gate = async () => { if (++waiting >= 2) go(); await Promise.race([both, new Promise((r) => setTimeout(r, 6000))]); };
  await Promise.all([add(p1, "Work Gloves"), add(p2, "Steel Slain")]);
  ok("B. the same moment on two devices: the account ends with both", await until(async () => (await acct()) === "Steel Slain,Work Gloves"), await acct()); gate = null;
  // a large history
  const big = await p1.evaluate((l) => { const a = JSON.parse(localStorage.getItem("fm-trades")).concat(l); localStorage.setItem("fm-trades", JSON.stringify(a)); return a.length; }, many(900)); await p1.reload(); await ready(p1); await add(p1, "Red Whip");
  ok("A. 900 more trades and one new one all reach the account", await until(async () => (await acct()).split(",").length === big + 1), (await acct()).split(",").length);
  ok("A. and the menu says saved", await until(async () => /settings saved/.test(await menu(p1))), await menu(p1));
  }
  if (on("one")) {
  // E. one browser: two tabs, then two people
  const names = (p) => p.evaluate(() => JSON.parse(localStorage.getItem("fm-trades") || "[]").map((t) => t.i).sort().join()), rows = (p) => p.evaluate(() => [...document.querySelectorAll("#trade-rows tr[data-item], #trade-rows tr")].map((x) => x.innerText).join("|"));
  await p2.context().close(); const t2 = await open(c1); await add(p1, "Work Gloves"); await p1.waitForTimeout(300); await add(t2, "Steel Slain");
  ok("E. a trade in one tab, then one in another tab that was already open: the browser and the account have both", await until(async () => (await names(p1)) === "Steel Slain,Work Gloves" && (await acct()) === "Steel Slain,Work Gloves"), [await names(p1), await acct()]);
  ok("E. and the first tab shows both", /Steel Slain/.test(await rows(p1)) && /Work Gloves/.test(await rows(p1)), await rows(p1)); await t2.close();
  // (a page left open for the first person while someone else signs in is another matter: tests/saved-tabs.mjs, PR 1046)
  mode = "500"; const n1 = posts; await add(p1, "Pan Lid"); await until(async () => posts > n1 && /not saved/.test(await menu(p1)));   // the first person's last trade never reached the account
  await p1.goto("about:blank"); mode = ""; who = "kofi"; await p1.goto("https://maplefm.gg/?items=old#positions"); await ready(p1); await p1.waitForTimeout(1500); await ready(p1);
  ok("F. someone else signs in on this browser: they don't see the first person's trades", (await names(p1)) === "", await names(p1));
  const kofis = async () => held(await (await rg.call("/me/settings", "kofi")).json()).map((t) => t.i).join(); await add(p1, "Dark Cleave"); await until(async () => (await kofis()) !== "" && /settings saved/.test(await menu(p1))); const other = await kofis();
  ok("F. their account holds only their own trade, and the first person's account is unchanged", other === "Dark Cleave" && (await acct()) === "Steel Slain,Work Gloves", [other, await acct()]);
  await p1.goto("about:blank"); who = "member"; await p1.goto("https://maplefm.gg/?items=old#positions"); await ready(p1); await p1.waitForTimeout(1500); await ready(p1);
  ok("F. the first person signs in again: their trades are back, with the one that had not been saved, now saved", await until(async () => (await names(p1)) === "Pan Lid,Steel Slain,Work Gloves" && (await acct()) === "Pan Lid,Steel Slain,Work Gloves"), [await names(p1), await acct()]);
  // a journal this browser could never save, and a newer copy from a phone
  // (written while no page of the site is open: an open one may still be waiting for the answer to its last save, and that
  // answer notes what the account holds. With the notes back, the account's three count as deleted here: 300, not 303)
  await p1.goto("about:blank"); const w = await c1.newPage(); await w.route("https://maplefm.gg/set", (r) => r.fulfill({ status: 200, contentType: "text/html", body: "" })); await w.goto("https://maplefm.gg/set");
  await w.evaluate((l) => { ["fm-sync-at", "fm-sync-base", "fm-trades-base", "fm-sync-try"].forEach((k) => localStorage.removeItem(k)); localStorage.setItem("fm-trades", JSON.stringify(l)); }, many(300));
  ok("G. (a browser that has never saved, holding 300 trades; the account holds 3 others)", (await w.evaluate(() => [localStorage.getItem("fm-sync-at"), localStorage.getItem("fm-trades-base"), JSON.parse(localStorage.getItem("fm-trades")).length].join())) === ",,300" && (await acct()).split(",").length === 3, await acct()); await w.close();
  await p1.goto("https://maplefm.gg/?items=old#positions"); await ready(p1); const count = async () => [(await names(p1)).split(",").length, (await acct()).split(",").length].join(); await until(async () => (await count()) === "303,303");
  ok("G. 300 trades that had never been saved are kept when the account holds others: all of both", (await count()) === "303,303", await count());
  // I. the browser's storage is emptied under an open page, by a cleaning tool or the browser's settings
  await p1.evaluate(() => { localStorage.clear(); localStorage.setItem("fm-watch", JSON.stringify({ "Pan Lid": { t: Date.now() } })); window.syncTouch("fm-watch"); });
  await until(async () => /Pan Lid/.test((await (await rg.call("/me/settings", "member")).json()).settings["fm-watch"] || "")); ok("I. storage emptied, then the open page saves something else: the account keeps its trades", (await count()) === "303,303", await count());
  await p1.reload(); await ready(p1); await p1.waitForTimeout(1500); ok("I. and after a refresh", (await count()) === "303,303", await count());
  let answer; hold = new Promise((r) => { answer = r; }); await p1.evaluate(() => window.syncTouch("fm-watch")); ok("I. (a save is waiting for its answer)", await until(async () => held1 > 0), held1);
  await p1.evaluate(() => localStorage.clear()); hold = null; answer(); await p1.waitForTimeout(500); await p1.reload(); await ready(p1); await until(async () => (await count()) === "303,303"); await p1.waitForTimeout(3500);
  ok("I. storage emptied while a save waits for its answer, then a refresh: browser and account have them all", (await count()) === "303,303", await count());
  // J. a player's own clear-out stays: every trade removed by its button, the last one while a save waits for its answer
  await p1.goto("about:blank"); who = "kofi"; await p1.goto("https://maplefm.gg/?items=old#positions"); await ready(p1); await p1.waitForTimeout(1500); await ready(p1); await add(p1, "Pan Lid"); await add(p1, "Red Whip");
  const sizes = async () => [await p1.evaluate(() => JSON.parse(localStorage.getItem("fm-trades") || "[]").length), (await kofis()).split(",").filter(Boolean).length].join(), rm = () => p1.click("#trade-rows .rm");
  ok("J. (three trades in the browser and the account)", await until(async () => (await sizes()) === "3,3"), await sizes());
  const n2 = held1; await rm(); await rm(); hold = new Promise((r) => { answer = r; }); await until(async () => held1 > n2); await rm(); hold = null; answer();
  ok("J. all three removed: none in the browser, none in the account", await until(async () => (await sizes()) === "0,0"), await sizes());
  await p1.reload(); await ready(p1); await p1.waitForTimeout(4000); ok("J. and none come back after a refresh", (await sizes()) === "0,0", await sizes());
  const c3 = await ctx(), p3 = await open(c3); await p3.waitForTimeout(4000); ok("J. or on another device", (await names(p3)) === "" && (await sizes()) === "0,0", [await names(p3), await sizes()]); await c3.close(); who = "member";
  // I. again, on an account that holds no trades yet: one is logged and storage is emptied before it could be saved
  await p1.goto("about:blank"); who = "kofi"; await p1.goto("https://maplefm.gg/?items=old#positions"); await ready(p1); await add(p1, "Pan Lid"); await p1.evaluate(() => { localStorage.clear(); window.syncTouch("fm-watch"); });
  ok("I. one trade logged on an empty account, storage emptied before the save: it is saved", await until(async () => (await sizes()) === "1,1"), await sizes()); await rm(); await until(async () => (await sizes()) === "0,0"); who = "member";
  }
  if (on("share")) {
  // K. two people share this browser, and pages of the first person stay open while the second signs in
  const names = (p) => p.evaluate(() => JSON.parse(localStorage.getItem("fm-trades") || "[]").map((t) => t.i).sort().join()), rows = (p) => p.evaluate(() => document.getElementById("trade-rows").innerText); let answer;
  await p2.context().close(); await p1.goto("about:blank"); await rg.call("/me/settings", "member", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ base: (await get(rg)).updated || 0, settings: { "fm-trades": JSON.stringify(many(30)) } }) });
  const list = async (w) => held(await (await rg.call("/me/settings", w)).json()).map((t) => t.i).sort().join(), len = (l) => l.split(",").filter(Boolean).length, mine = await list("member"), quiet = async () => { lastMe = Date.now(); while (Date.now() - lastMe < 3600) await new Promise((r) => setTimeout(r, 200)); };
  ok("K. (the first person's account holds 30 trades)", len(mine) === 30, len(mine));
  const loads = []; p1.on("load", () => loads.push(1));
  const signIn = async (w) => { await p1.goto("about:blank"); who = w; await p1.goto("https://maplefm.gg/?items=old#positions"); await until(async () => (await names(p1).catch(() => "")) === (await list(w)) && /settings saved/.test(await menu(p1).catch(() => ""))); await quiet(); await ready(p1); loads.length = 0; };
  const all = async (...ps) => { const o = []; for (const p of ps) o.push(await names(p)); return o; };
  await signIn("member"); who = "kofi"; await add(p1, "Red Whip"); await until(async () => loads.length > 0); await quiet(); await ready(p1);   // signed in elsewhere, no page of theirs open yet
  ok("K. the first person's open page saves nothing into the second person's account", (await list("kofi")) === "" && (await list("member")) === mine, [len(await list("kofi")), len(await list("member"))]);
  ok("K. and then shows the second person's list, not the first's", (await names(p1)) === "", len(await names(p1)));
  await add(p1, "Work Gloves"); await until(async () => (await list("kofi")) === "Work Gloves"); await p1.goto("about:blank"); who = "member"; await p1.goto("https://maplefm.gg/?items=old#positions"); await until(async () => len(await list("member")) === 31); await quiet(); await ready(p1);
  const firsts = await list("member"); ok("K. the first person signs in again: all their trades and the one that was never saved, nothing of the other's", (await names(p1)) === firsts && len(firsts) === 31 && (await list("kofi")) === "Work Gloves", [len(await names(p1)), len(firsts), await list("kofi")]);
  loads.length = 0; who = "kofi"; const p4 = await open(c1); await until(async () => loads.length > 0); await quiet(); await ready(p1);
  ok("K. the second person opens their own page beside it: both pages show only the second person's list", (await all(p1, p4)).every((x) => x === "Work Gloves") && !/Pan Lid|m\d+/.test(await rows(p1)), (await all(p1, p4)).map(len));
  await add(p1, "Steel Slain"); await until(async () => (await list("kofi")) === "Steel Slain,Work Gloves"); await quiet(); const theirs = "Steel Slain,Work Gloves";
  ok("K. and what is logged there goes to the second person only", (await list("kofi")) === theirs && (await list("member")) === firsts, [len(await list("kofi")), len(await list("member"))]); await p4.close();
  const deafTo = (p) => p.addInitScript(() => window.addEventListener("storage", (e) => e.stopImmediatePropagation(), true));   // (the note from another tab comes too late)
  const same = async (...ps) => (await all(...ps)).every((x) => x === theirs) && (await list("kofi")) === theirs && (await list("member")) === firsts, sizesK = async (...ps) => [...(await all(...ps)).map(len), len(await list("kofi")), len(await list("member"))];
  // a save of the first person still waits for its answer when the second person's page opens
  await signIn("member"); await p1.goto("about:blank"); const p7 = await c1.newPage(); await deafTo(p7); await p7.goto("https://maplefm.gg/?items=old#positions"); await quiet(); await ready(p7);
  const n3 = held1, keys = await p7.evaluate(() => Object.keys(localStorage).filter((k) => localStorage.getItem(k) != null).join()); hold = new Promise((r) => { answer = r; }); await p7.evaluate(() => window.syncTouch("fm-watch")); ok("K. (a save of the first person is waiting for its answer)", await until(async () => held1 > n3), held1);
  hold = null; who = "kofi"; const p5 = await open(c1); await quiet(); await p5.evaluate((l) => l.split(",").forEach((k) => { if (localStorage.getItem(k) == null) localStorage.setItem(k, "{}"); }), keys);   // (both have used the same parts of the site)
  const notes = () => p5.evaluate(() => ["fm-sync-who", "fm-trades-base"].map((k) => localStorage.getItem(k)).join("|")).catch(() => "the page is loading again"), n0 = await notes(); answer(); await until(async () => (await notes()) !== n0, 2500);
  ok("K. its late answer leaves the second person's notes alone", (await notes()) === n0, (await notes()).length); await quiet(); await p5.reload(); await quiet(); await ready(p5); await ready(p7);
  ok("K. and changes nothing for the second person: lists and accounts are as before", await same(p7, p5), await sizesK(p7, p5)); await p5.close(); await p7.close();
  // two tabs open at the same moment after the change, both started with the first person's lists: one changes over first
  await signIn("member"); await p1.goto("about:blank"); who = "kofi"; let go; const gate = new Promise((r) => { go = r; }), p6 = await c1.newPage(); let asked = 0;
  await deafTo(p6);
  await p6.route(/^https:\/\/api\.maplefm\.gg\/me$/, async (route) => { asked++; await gate; await route.fallback(); }); await p6.goto("https://maplefm.gg/?items=old#positions"); await until(async () => asked > 0);
  await p1.goto("https://maplefm.gg/?items=old#positions"); await until(async () => /Synthetic 05/.test(await menu(p1).catch(() => "")) && (await names(p1).catch(() => "")) === theirs); go(); await quiet(); await ready(p1); await ready(p6);
  ok("K. two tabs opened at the same moment after the change: neither shows the first person's trades or brings them along", await same(p1, p6) && !/Pan Lid|Steely/.test(await rows(p1)) && !/Pan Lid|Steely/.test(await rows(p6)), [...await sizesK(p1, p6), (await rows(p6)).split("\n").length]); await p6.close();
  // the first person's page logs a trade in the instant after the change, before it has loaded again
  await signIn("member"); let typed = ""; await p1.exposeFunction("typed", (v) => { typed = v; }); await p1.goto("about:blank"); await signIn("member");
  await p1.evaluate(() => { localStorage.setItem("fm-sync-who", "someone-else"); localStorage.setItem("fm-trades", "[]"); document.getElementById("tab-pos").click(); document.getElementById("pos-item").value = "Red Whip"; document.getElementById("pos-paid").value = "1m"; document.getElementById("pos-add").click(); window.typed(localStorage.getItem("fm-trades")); }).catch(() => {});
  await until(async () => typed !== ""); ok("K. a page that is out of date writes nothing into the other person's lists", typed === "[]", typed.length);
  await until(() => p1.goto("about:blank").then(() => true, () => false));   // (the page is loading itself again just then, and that can cut this off)
  // the same in My Items, the new page: it stays open while the second person signs in elsewhere
  await signIn("member"); await p1.goto("about:blank"); await p1.goto("https://maplefm.gg/#items"); await p1.waitForSelector('#items-view[data-ready="1"]'); await quiet(); loads.length = 0; who = "kofi";
  await p1.fill("#mi-q", "2 power elixir"); await p1.press("#mi-q", "Enter"); await until(async () => loads.length > 0); await quiet(); await p1.waitForSelector('#items-view[data-ready="1"]');
  ok("K. My Items of the first person saves nothing into the second person's account, then shows only the second person's items", (await list("kofi")) === theirs && (await names(p1)) === theirs && /Steel Slain/.test(await p1.evaluate(() => document.getElementById("items-view").innerText)) && !/Pan Lid|Steely/.test(await p1.evaluate(() => document.getElementById("items-view").innerText)), [len(await list("kofi")), len(await names(p1))]);
  }
  if (on("old")) {
  // H. a browser that last saved with the page before this change: it knows when that was (fm-sync-at), not what
  const KN = "Steely Throwing Knives", save = async (o) => { const base = (await get(rg)).updated || 0; return (await rg.call("/me/settings", "member", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ base, settings: Object.fromEntries(Object.entries(o).map(([k, v]) => [k, JSON.stringify(v)])) }) })).json(); };
  const T = (id, i, t) => ({ id, i, side: "buy", q: 1, p: 1000000, t }), S = (i, q, t) => ({ i, q, t });
  const start = async (p, o) => { await p.goto("about:blank"); const c = p.context(); const s = await c.newPage(); await s.route("https://maplefm.gg/set", (r) => r.fulfill({ status: 200, contentType: "text/html", body: "" })); await s.goto("https://maplefm.gg/set"); await s.evaluate((o) => { localStorage.clear(); for (const k in o) localStorage.setItem(k, typeof o[k] === "string" ? o[k] : JSON.stringify(o[k])); }, o); await s.close(); await p.goto("https://maplefm.gg/?items=old#positions"); await ready(p); await p.waitForTimeout(4500); };
  const see = (p) => p.evaluate(() => { const J = (k) => JSON.parse(localStorage.getItem(k) || "null"); return { trades: (J("fm-trades") || []).map((t) => t.id).sort().join(), sell: (J("fm-sell") || []).map((x) => x.i + " " + x.q).sort().join(), watch: Object.keys(J("fm-watch") || {}).sort().join(), left: J("fm-sync-left") }; });
  const inAcct = async () => { const s = (await get(rg)).settings, J = (k) => JSON.parse(s[k] || "null"); return { trades: (J("fm-trades") || []).map((t) => t.id).sort().join(), sell: (J("fm-sell") || []).map((x) => x.i + " " + x.q).sort().join(), watch: Object.keys(J("fm-watch") || {}).sort().join() }; };
  const both = async (p, w) => { const a = await see(p), c = await inAcct(); return ["trades", "sell", "watch"].every((k) => a[k] === w[k] && c[k] === w[k]); };
  const left = async (p) => ((await see(p)).left || []).map((x) => x.k + " " + (x.mine.id || x.mine.i + (x.mine.q ? " " + x.mine.q : "")) + (x.theirs && x.theirs.q ? " / " + x.theirs.q : "")).sort().join();
  await p2.goto("about:blank"); await p1.goto("about:blank"); const off = !VERSIONS ? 0 : (await p1.context().newPage().then(async (x) => { await x.goto("https://maplefm.gg/?items=old#positions"); const t = await x.evaluate(() => Date.now()); await x.close(); return t; })) - Date.now(), old = Date.now() + off - 3e6, wait = () => new Promise((r) => setTimeout(r, 1100));   // the account's time is in whole seconds
  // (off: an entry carries its device's own time, and the recorded pack sets the page's clock days back: a device with a wrong clock. The server before this doesn't say what time it is, so there the entries carry the right time)
  // the browser and the account held the same; then another device deleted a trade, went from 14 sets to 9, stopped watching an item and logged a trade
  const A = { "fm-trades": [T("keep", "Pan Lid", old), T("gone", "Work Gloves", old + 1)], "fm-sell": [S(KN, 14, old + 2), S("Pan Lid", 2, old + 3)], "fm-watch": { "Pan Lid": { t: old }, "Work Gloves": { t: old } } };
  const t0 = (await save(A)).updated, was = { ...A, "fm-sync-at": String(t0) }, after = (t0 + 5) * 1000 + off; await wait();
  const now = { "fm-trades": [T("keep", "Pan Lid", old), T("new", "Steel Slain", after)], "fm-sell": [S(KN, 9, after)], "fm-watch": { "Pan Lid": { t: old } } }, want = { trades: "keep,new", sell: KN + " 9", watch: "Pan Lid" };
  await save(now); await start(p1, was); const LEFT = "fm-sell Pan Lid 2,fm-sell " + KN + " 14 / 9,fm-trades gone,fm-watch Work Gloves";
  ok("H. an older browser opens the page: the deleted trade stays deleted, 9 sets stay 9, the new trade arrives", await both(p1, want), [await see(p1), await inAcct()]);
  ok("H. what was left out is still in this browser", (await left(p1)) === LEFT, await left(p1));
  await p1.reload(); await ready(p1); await add(p1, "Red Whip"); await p1.waitForTimeout(4000); const a1 = await inAcct();
  ok("H. a refresh and the next save bring nothing back", a1.sell === want.sell && a1.watch === want.watch && a1.trades.split(",").length === 3 && !/gone/.test(a1.trades) && (await left(p1)) === LEFT, [a1, await left(p1)]);
  // someone else signs in here and leaves again: the set-aside list is the first person's, not seen by the other, and still there after
  const visit = async (n) => { who = n; await p1.goto("about:blank"); await p1.goto("https://maplefm.gg/?items=old#positions"); await ready(p1); await p1.waitForTimeout(1500); await ready(p1); return left(p1); };
  const theirs = await visit("kofi"), again = await visit("member"); ok("H. another person on this browser doesn't see what was set aside, and its owner finds it again", theirs === "" && again === LEFT, [theirs, again]);
  // a trade the older page's saves wiped from the account looks the same from here as one that was deleted: it is never lost
  await save(A); await wait(); await p1.evaluate(() => { ["fm-sync-base", "fm-trades-base", "fm-sync-try"].forEach((k) => localStorage.removeItem(k)); });
  const t2 = (await save({ ...A, "fm-trades": A["fm-trades"].concat([T("wiped", "Steel Slain", old + 9)]) })).updated; await wait(); await save(A);
  await p1.evaluate(([o, at]) => { localStorage.setItem("fm-trades", o); localStorage.setItem("fm-sync-at", at); }, [JSON.stringify(A["fm-trades"].concat([T("wiped", "Steel Slain", old + 9)])), String(t2)]);
  await p1.reload(); await ready(p1); await p1.waitForTimeout(4500);
  ok("H. a trade wiped by an older page's save is set aside whole, next to what was there", /fm-trades gone/.test(await left(p1)) && /fm-trades wiped/.test(await left(p1)) && (await see(p1)).left.some((x) => x.mine.id === "wiped" && x.mine.p === 1000000 && x.mine.i === "Steel Slain"), await left(p1));
  // the same, with changes of its own that never reached the account
  await wait(); await save(now); await start(p1, { ...was, "fm-trades": A["fm-trades"].concat([T("mine", "Dark Cleave", after + 9)]), "fm-sell": [S(KN, 16, after + 9), S("Dark Cleave", 3, after + 9)] });
  ok("H. what it added after its last save is kept, and the later quantity counts", await both(p1, { trades: "keep,mine,new", sell: "Dark Cleave 3," + KN + " 16", watch: "Pan Lid" }), [await see(p1), await inAcct()]);
  // nothing changed in the account since: a deletion and a lower quantity made here stand
  await wait(); const t1 = (await save(A)).updated;
  await start(p1, { "fm-trades": [A["fm-trades"][0]], "fm-sell": [S(KN, 9, (t1 + 5) * 1000 + off)], "fm-watch": { "Pan Lid": { t: old } }, "fm-sync-at": String(t1) });
  ok("H. changes made here just before the new page: deleted stays deleted, 9 stays 9, nothing set aside", await both(p1, { trades: "keep", sell: KN + " 9", watch: "Pan Lid" }) && !(await see(p1)).left, [await see(p1), await inAcct()]);
  // two devices that both know the last shared copy: 14 sets, 5 Pan Lids
  const meet = async (mine, other) => { await wait(); const s = { "fm-trades": [], "fm-sell": [S(KN, 14, old), S("Pan Lid", 5, old)] }, at = (await save(s)).updated; await wait(); await save({ ...s, "fm-sell": other }); await start(p1, { "fm-trades": [], "fm-trades-base": [], "fm-sell": mine, "fm-sync-at": String(at), "fm-sync-base": { "fm-sell": JSON.stringify(s["fm-sell"]) } }); return [(await inAcct()).sell, await left(p1)]; };
  const m1 = await meet([S(KN, 9, after), S("Pan Lid", 2, after)], [S(KN, 9, after), S("Pan Lid", 1, after)]);
  ok("H. 14 to 9 on both devices is 9, noted as it may have been two sales. 5 to 2 here and 5 to 1 there: the account's 1 stays, the 2 is set aside", m1[0] === "Pan Lid 1," + KN + " 9" && m1[1] === "fm-sell Pan Lid 2 / 1,fm-sell " + KN + " 9 / 9", m1);
  const m2 = await meet([S(KN, 11, after), S("Pan Lid", 5, old)], [S(KN, 12, after), S("Pan Lid", 4, after)]);
  ok("H. 3 sold here and 2 there: 9 of 14 left. Lowered there only: lowered", m2[0] === "Pan Lid 4," + KN + " 9" && m2[1] === "", m2);
  // no room to set anything aside: nothing may be left out
  await wait(); await save(now); await p1.addInitScript(() => { const s = Storage.prototype.setItem; Storage.prototype.setItem = function (k, v) { if (k === "fm-sync-left") throw new DOMException("full", "QuotaExceededError"); return s.call(this, k, v); }; });
  await start(p1, was); ok("H. no room to set it aside: every trade is kept", (await see(p1)).trades === "gone,keep,new", await see(p1));
  }
  if (on("two")) {
  // D. overlapping edits and removals, each device saving without having seen the other's change
  const tr = (p) => p.evaluate(() => JSON.parse(localStorage.getItem("fm-trades")).map((t) => t.i).sort().join());
  const doc = async (k) => { try { return JSON.parse((await get(rg)).settings[k]); } catch (e) { return null; } };
  const local = (p, k) => p.evaluate((k) => JSON.parse(localStorage.getItem(k) || "null"), k), calm = () => p1.waitForTimeout(4000);
  const tab = async (p, h) => { await p.evaluate((h) => document.getElementById(h === "#sell" ? "tab-sell" : "tab-pos").click(), h); await p.waitForTimeout(200); };
  const sell = async (p, n, q) => { await tab(p, "#sell"); await p.fill("#sell-item", n); await p.fill("#sell-qty", String(q)); await p.click("#sell-add"); };
  const drop = async (p, n) => { await tab(p, "#sell"); await p.click(`#sell-rows tr[data-item="${n}"] .rm`); };
  const q = (l) => (l || []).map((x) => x.i + " " + x.q).sort().join(), fresh = async () => { for (const p of [p1, p2]) { await p.reload(); await ready(p); } await calm(); };
  await tab(p1, "#positions"); if (!(await acct()).includes("Work Gloves")) await add(p1, "Work Gloves"); await calm(); await fresh(); await tab(p1, "#positions"); await tab(p2, "#positions");
  await p1.click("#trade-rows tr:has-text('Work Gloves') .rm"); await calm(); await add(p2, "Red Whip"); await calm();
  ok("D. a trade removed on one device while the other, with the older list, logs a new one: removed stays removed, new one kept", !(await acct()).includes("Work Gloves") && (await acct()).includes("Red Whip") && (await tr(p2)) === (await acct()), [await acct(), await tr(p2)]);
  await sell(p1, "Pan Lid", 5); await sell(p1, "Work Gloves", 2); await sell(p1, "Red Whip", 1); await calm(); await fresh();
  ok("D. the sell list reaches the other device", q(await local(p2, "fm-sell")) === "Pan Lid 5,Red Whip 1,Work Gloves 2", q(await local(p2, "fm-sell")));
  // the same moment: one adds 3 more Pan Lids and removes Work Gloves, the other adds 2 Pan Lids and 4 Work Gloves
  await sell(p1, "Pan Lid", 3); await drop(p1, "Work Gloves"); await sell(p2, "Pan Lid", 2); await sell(p2, "Work Gloves", 4); await drop(p2, "Red Whip"); await calm(); await fresh();
  const want = "Pan Lid 10,Work Gloves 6"; ok("D. 5 Pan Lids, 3 added on one device and 2 on the other: 10. Removed on one, added to on the other: kept. Removed and untouched elsewhere: gone", q(await doc("fm-sell")) === want && q(await local(p1, "fm-sell")) === want && q(await local(p2, "fm-sell")) === want, [q(await doc("fm-sell")), q(await local(p1, "fm-sell")), q(await local(p2, "fm-sell"))]);
  // the page stays open on an older list and saves later: what it shows and saves must include the other's change
  await sell(p1, "Steel Slain", 1); await calm(); await sell(p2, "Dark Cleave", 1); await calm(); await sell(p2, "Pan Lid", 1); await calm();
  ok("D. an open page's next save doesn't bring its older list back", q(await doc("fm-sell")) === "Dark Cleave 1,Pan Lid 11,Steel Slain 1,Work Gloves 6", q(await doc("fm-sell")));
  // changed offline, page closed before it could save, then a newer save from the other device
  mode = "cut"; await sell(p1, "Red Whip", 7); await tab(p1, "#positions"); await add(p1, "Blue Arten"); await p1.waitForTimeout(3500); await p1.goto("about:blank"); mode = "";
  await sell(p2, "Pan Lid", 1); await calm(); await p1.goto("https://maplefm.gg/?items=old#positions"); await ready(p1); await calm();
  ok("D. added offline, the page closed, the other device saved meanwhile: both are in the account", q(await doc("fm-sell")) === "Dark Cleave 1,Pan Lid 12,Red Whip 7,Steel Slain 1,Work Gloves 6" && (await acct()).includes("Blue Arten"), [q(await doc("fm-sell")), await acct()]);
  // the save arrived but its answer was lost: 1 more Steel Slain is one more, and a trade removed right after stays removed
  mode = "deaf"; await sell(p1, "Steel Slain", 1); await calm(); await tab(p1, "#positions"); await p1.click("#trade-rows tr:has-text('Blue Arten') .rm"); await sell(p1, "Steel Slain", 1); mode = ""; await p1.evaluate(() => window.dispatchEvent(new Event("online"))); await calm();
  ok("D. a save that arrived but was never answered isn't counted twice", /Steel Slain 3/.test(q(await doc("fm-sell"))) && !(await acct()).includes("Blue Arten"), [q(await doc("fm-sell")), await acct()]);
  }
}
await b.close(); console.log(fails ? fails + " failed" : "all ok"); process.exit(fails ? 1 : 0);

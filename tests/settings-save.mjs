// A player's saved things reach their account, or the page says they did not (Dec 22 2026). Made-up accounts and data;
// the real Worker and the real page. Reproduced on the code before this change:
//   D. a sell list or watch list open on two devices: the one that saved last replaced the other's whole list.
//   E. two tabs: the second one's save dropped the trade logged in the first, here and in the account.
//   F. someone else signing in on the same browser got the first person's lists saved over their account.
//   G. a list that had never been saved was replaced by whatever the account held.
//   C. a save that failed still read "settings saved" in the account menu, and wasn't tried again.
// Run: FIXTURE=market-a NODE_PATH=$(npm root -g) node --experimental-sqlite tests/settings-save.mjs [page|two|one]
// (no word: all the parts, one after the other, each in a process of its own: each starts from an empty account)
import { createRequire } from "module"; import { fileURLToPath } from "url"; import fs from "fs"; import path from "path"; import { spawnSync } from "child_process";
if (!process.argv[2]) process.exit(["page", "two", "one"].map((p) => spawnSync(process.execPath, ["--experimental-sqlite", fileURLToPath(import.meta.url), p], { stdio: "inherit" }).status).some((x) => x !== 0) ? 1 : 0);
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
if (on("page") || on("two") || on("one")) {
  const rg = rig; let who = "member", mode = "", posts = 0;
  for (const c of [c1, c2]) await c.route(/^https:\/\/api\.maplefm\.gg\/me/, async (route) => {
    const q = route.request(), u = new URL(q.url()), h = { "content-type": "application/json", "access-control-allow-origin": "https://maplefm.gg", "access-control-allow-credentials": "true" };
    if (q.method() === "POST") { posts++; if (mode === "500") return route.fulfill({ status: 500, headers: h, body: "error" }); if (mode === "cut") return route.abort(); if (mode === "deaf") { await rg.call(u.pathname + u.search, who, { method: "POST", headers: { "Content-Type": "application/json" }, body: q.postData() }); return route.abort(); } }
    const res = await rg.call(u.pathname + u.search, who, { method: q.method(), headers: { "Content-Type": "application/json" }, body: q.method() === "POST" ? q.postData() : undefined });
    await route.fulfill({ status: res.status, headers: h, body: await res.text() });
  });
  const ready = (p) => p.waitForFunction(() => window.fmD && window.fmD() && !window.fmD().preview && window.fmD().list.length > 50, null, { timeout: 25000 }).then(() => p.waitForTimeout(800));
  const open = async (c) => { const p = await c.newPage(); await p.goto("https://maplefm.gg/#positions", { waitUntil: "load" }); await ready(p); return p; };
  const add = async (p, n) => { await p.fill("#pos-item", n); await p.fill("#pos-paid", "1m"); await p.click("#pos-add"); };
  const acct = async () => held(await get(rg)).map((t) => t.i).sort().join(), menu = (p) => p.evaluate(() => document.getElementById("m-acct").textContent);
  const until = async (f, ms = 15000) => { const t = performance.now(); while (performance.now() - t < ms) { if (await f()) return true; await new Promise((r) => setTimeout(r, 200)); } return false; };
  const [p1, p2] = await Promise.all([open(c1), open(c2)]);
  if (on("page")) {
  for (const m of ["500", "cut"]) {
    mode = m; const n = posts, item = m === "500" ? "Pan Lid" : "Dark Shadow"; await add(p1, item); await until(async () => posts > n && /not saved/.test(await menu(p1)));
    ok("C. a save that fails (" + m + ") is not called saved", !/settings saved/.test(await menu(p1)) && /not saved/.test(await menu(p1)), await menu(p1));
    mode = ""; await p1.evaluate(() => window.dispatchEvent(new Event("online")));
    ok("C. once it can, it is saved without the player doing anything, and says so", await until(async () => (await acct()).includes(item) && /settings saved/.test(await menu(p1))), [await acct(), await menu(p1)]);
  }
  const n0 = posts; await p1.evaluate(() => { for (let i = 0; i < 5; i++) window.syncTouch("fm-trades"); }); await p1.waitForTimeout(4000); ok("five changes in a row are one save", posts === n0 + 1, posts - n0);
  const list = await acct(); await p1.reload(); await ready(p1); await p1.waitForTimeout(1500); ok("a refresh keeps every trade once", (await p1.evaluate(() => JSON.parse(localStorage.getItem("fm-trades")).map((t) => t.i).sort().join())) === list && (await acct()) === list, await acct());
  }
  if (on("one")) {
  // E. one browser: two tabs, then two people
  const names = (p) => p.evaluate(() => JSON.parse(localStorage.getItem("fm-trades") || "[]").map((t) => t.i).sort().join()), rows = (p) => p.evaluate(() => [...document.querySelectorAll("#trade-rows tr[data-item], #trade-rows tr")].map((x) => x.innerText).join("|"));
  await p2.context().close(); const t2 = await open(c1); await add(p1, "Work Gloves"); await p1.waitForTimeout(300); await add(t2, "Steel Slain");
  ok("E. a trade in one tab, then one in another tab that was already open: the browser and the account have both", await until(async () => (await names(p1)) === "Steel Slain,Work Gloves" && (await acct()) === "Steel Slain,Work Gloves"), [await names(p1), await acct()]);
  ok("E. and the first tab shows both", /Steel Slain/.test(await rows(p1)) && /Work Gloves/.test(await rows(p1)), await rows(p1)); await t2.close();
  mode = "500"; await add(p1, "Pan Lid"); await p1.waitForTimeout(3200);   // the first person's last trade never reached the account
  mode = ""; who = "kofi"; await p1.goto("about:blank"); await p1.goto("https://maplefm.gg/#positions"); await ready(p1); await p1.waitForTimeout(1500); await ready(p1);
  ok("F. someone else signs in on this browser: they don't see the first person's trades", (await names(p1)) === "", await names(p1));
  await add(p1, "Dark Cleave"); await p1.waitForTimeout(3500); const other = held(await (await rg.call("/me/settings", "kofi")).json()).map((t) => t.i).join();
  ok("F. their account holds only their own trade, and the first person's account is unchanged", other === "Dark Cleave" && (await acct()) === "Steel Slain,Work Gloves", [other, await acct()]);
  who = "member"; await p1.goto("about:blank"); await p1.goto("https://maplefm.gg/#positions"); await ready(p1); await p1.waitForTimeout(1500); await ready(p1);
  ok("F. the first person signs in again: their trades are back, with the one that had not been saved, now saved", await until(async () => (await names(p1)) === "Pan Lid,Steel Slain,Work Gloves" && (await acct()) === "Pan Lid,Steel Slain,Work Gloves"), [await names(p1), await acct()]);
  // a journal this browser could never save, and a newer copy from a phone
  await p1.evaluate((l) => { ["fm-sync-at", "fm-sync-base", "fm-trades-base", "fm-sync-try"].forEach((k) => localStorage.removeItem(k)); localStorage.setItem("fm-trades", JSON.stringify(l)); }, many(300)); await p1.reload(); await ready(p1); await p1.waitForTimeout(1500);
  ok("G. 300 trades that had never been saved are kept when the account holds others: all of both", (await names(p1)).split(",").length === 303, (await names(p1)).split(",").length);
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
  await sell(p2, "Pan Lid", 1); await calm(); await p1.goto("https://maplefm.gg/#positions"); await ready(p1); await calm();
  ok("D. added offline, the page closed, the other device saved meanwhile: both are in the account", q(await doc("fm-sell")) === "Dark Cleave 1,Pan Lid 12,Red Whip 7,Steel Slain 1,Work Gloves 6" && (await acct()).includes("Blue Arten"), [q(await doc("fm-sell")), await acct()]);
  // the save arrived but its answer was lost: 1 more Steel Slain is one more, and a trade removed right after stays removed
  mode = "deaf"; await sell(p1, "Steel Slain", 1); await calm(); await tab(p1, "#positions"); await p1.click("#trade-rows tr:has-text('Blue Arten') .rm"); await sell(p1, "Steel Slain", 1); mode = ""; await p1.evaluate(() => window.dispatchEvent(new Event("online"))); await calm();
  ok("D. a save that arrived but was never answered isn't counted twice", /Steel Slain 3/.test(q(await doc("fm-sell"))) && !(await acct()).includes("Blue Arten"), [q(await doc("fm-sell")), await acct()]);
  }
}
await b.close(); console.log(fails ? fails + " failed" : "all ok"); process.exit(fails ? 1 : 0);

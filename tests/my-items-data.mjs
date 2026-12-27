// What a player saves in Sell my items and My positions stays what they saved (Dec 22 2026). Five defects, found while
// auditing both pages, each reproduced here on made-up data through the real page and the real Worker:
//   A. 10 or more sets of throwing stars or knives were shown and priced as one set (the saved number was right).
//   B. two devices on one account: the one that saved last wiped the trades logged on the other, for good.
//   E. coming back to Sell my items with items saved: a script error, and the page never got past loading.
//   F. a browser with no room left: a trade it could not keep showed as logged and was gone after a refresh.
//   C. a saved item this world has no price for was shown, and valued, as the nearest search hit ("Flaming" became
//      Flaming Feather).
// Run: FIXTURE=market-a NODE_PATH=$(npm root -g) node --experimental-sqlite tests/my-items-data.mjs
import { createRequire } from "module"; import { fileURLToPath } from "url"; import fs from "fs"; import path from "path";
const rq = createRequire(import.meta.url), pw = rq("playwright"), R = path.join(path.dirname(fileURLToPath(import.meta.url)), ".."), fx = rq("./fixture.cjs");
const { makeRig } = await import("./signedin/rig.mjs");
let fails = 0; const ok = (n, c, x) => { console.log((c ? "ok   " : "FAIL ") + n + (c ? "" : " | " + JSON.stringify(x))); if (!c) fails++; };
if (fx.mode !== "replay") { console.log("FAIL my-items-data needs FIXTURE=<pack>"); process.exit(1); }
// the site's own lists are served too: a reload cuts off the first request for one, and the page then asks here
const TYPE = { ".json": "application/json", ".html": "text/html", ".css": "text/css", ".js": "application/javascript", ".png": "image/png" };
const KN = "Steely Throwing Knives", same = (a, b) => JSON.stringify([...a].sort()) === JSON.stringify([...b].sort());
const b = fx.attach(await pw.chromium.launch());
async function ctx(init) {
  const c = await b.newContext({ viewport: { width: 1280, height: 900 } });
  await c.route(/classicrank\.com/, (r) => r.fulfill({ status: 200, contentType: "application/json", body: '{"data":[]}' }));
  await c.route(/api\.maplefm\.gg\/hit/, (r) => r.fulfill({ status: 204, body: "" }));
  await c.route(/^https:\/\/maplefm\.gg\/(\?[^#]*)?$|^https:\/\/maplefm\.gg\/(assets\/|data\/(itemdb|abbr|mapnames|nx_prices)\.json)/, (r) => { const u = new URL(r.request().url()), f = path.join(R, u.pathname === "/" ? "index.html" : u.pathname); if (!fs.existsSync(f)) return r.fulfill({ status: 404, body: "" }); r.fulfill({ status: 200, contentType: TYPE[path.extname(f)] || "application/octet-stream", body: fs.readFileSync(f) }); });
  if (init) await c.addInitScript((o) => { if (!localStorage.getItem("seeded")) { localStorage.setItem("seeded", "1"); for (const k in o) localStorage.setItem(k, o[k]); } }, init);
  return c;
}
async function open(c, hash) {
  const p = await c.newPage(); await p.goto("https://maplefm.gg/" + hash, { waitUntil: "load" }); await ready(p); return p;
}
const ready = (p) => p.waitForFunction(() => window.fmD && window.fmD() && !window.fmD().preview && window.fmD().list.length > 50, null, { timeout: 60000 }).then(() => p.waitForTimeout(800));
// contexts first: the rig moves this process's clock (tests/signedin/rig.mjs)
const cF = await ctx();
const cE = await ctx({ "fm-sell": JSON.stringify([{ i: "Work Gloves", q: 2, t: 1797000000000 }, { i: KN, q: 11, t: 1797000000001 }]) });
const cA = await ctx(), cPC = await ctx(), cPH = await ctx(), cC = await ctx({ "fm-trades": JSON.stringify([{ id: "c1", i: "Flaming", side: "buy", q: 1, p: 1000, t: 1797000000000, w: "Windia" }, { id: "c2", i: KN, side: "buy", q: 2, p: 1000, t: 1797000000000, w: "Windia" }]) });

// A. quantities
{
  const p = await open(cA, "#sell"), num = (s) => { const m = /([\d.,]+)\s*([KMB]?)/.exec(s); return parseFloat(m[1].replace(/,/g, "")) * ({ K: 1e3, M: 1e6, B: 1e9 }[m[2]] || 1); };
  let each = 0;
  for (const q of [1, 2, 9, 10, 11, 50, 1000]) {
    await p.fill("#sell-item", KN); await p.fill("#sell-qty", String(q)); await p.click("#sell-add");
    const r = await p.evaluate(() => { const c = document.querySelector("#sell-rows tr").children; return { q: c[2].innerText, total: c[c.length - 1].innerText, kept: JSON.parse(localStorage.getItem("fm-sell"))[0].q }; });
    const tot = num(r.total); if (q === 1) each = tot;
    ok("A. " + q + " sets: shown, kept and priced as " + q, r.q.replace(/,/g, "") === String(q) && r.kept === q && Math.abs(tot / (each * q) - 1) < 0.06, r);
    await p.click("#sell-clear");
  }
  for (const q of [6, 4]) { await p.fill("#sell-item", KN); await p.fill("#sell-qty", String(q)); await p.click("#sell-add"); }
  const t = await p.evaluate(() => document.querySelector("#sell-rows tr").children[2].innerText);
  ok("A. 6 sets and then 4 more: 10", t === "10", t);
}
// C. a saved name is itself or nothing
{
  const p = await open(cC, "#positions");
  const rows = await p.evaluate(() => [...document.querySelectorAll("#pos-rows tr")].map((r) => [r.dataset.item, r.children[3].innerText]));
  const f = rows.find((r) => /^Flaming/.test(r[0])), k = rows.find((r) => r[0] === KN);
  ok("C. an item with no price here keeps its own name and says so", f && f[0] === "Flaming" && /no price/.test(f[1]), rows);
  ok("C. an item with a price still shows it", k && /\d/.test(k[1]), rows);
}
// E. the second visit starts from the saved copy of the board
{
  const p = await open(cE, "#sell"), errs = []; p.on("pageerror", (e) => errs.push(e.message)); await p.waitForFunction(() => localStorage.getItem("fm-summary"), null, { timeout: 20000 });
  await p.reload(); const up = await p.waitForFunction(() => window.fmD && window.fmD() && !window.fmD().preview, null, { timeout: 20000 }).then(() => true, () => false); await p.waitForTimeout(500);
  const r = await p.evaluate(() => [...document.querySelectorAll("#sell-rows tr[data-item]")].map((t) => [t.dataset.item, t.children[2].innerText, /\d/.test(t.children[3].innerText)].join())).catch(() => []);
  ok("E. back on Sell my items with items saved: prices load and both items are there", up && !errs.length && same(r, ["Work Gloves,2,true", KN + ",11,true"]), { up, errs, r });
}
// F. the browser has no room left
{
  const p = await open(cF, "#positions"), add = async (n) => { await p.fill("#pos-item", n); await p.fill("#pos-paid", "1m"); await p.click("#pos-add"); };
  const kept = () => p.evaluate(() => JSON.parse(localStorage.getItem("fm-trades") || "[]").map((t) => t.i)), says = (id) => p.evaluate((i) => /no room to save/.test(document.getElementById(i).textContent), id);
  await add("Work Gloves"); ok("F. with room, nothing is said", !(await says("pf-hint")) && same(await kept(), ["Work Gloves"]), await kept());
  await p.evaluate(() => { for (let s = "x".repeat(1 << 20), k = 0; s.length;) { try { localStorage.setItem("zz" + k, s); k++; } catch (e) { s = s.slice(0, s.length >> 1); } } });
  await add("Steel Slain"); ok("F. no room: the trade that can't be kept is not passed off as saved", same(await kept(), ["Work Gloves"]) && await says("pf-hint"), [await kept(), await says("pf-hint")]);
  await p.evaluate(() => document.getElementById("tab-sell").click()); ok("F. Sell my items says so too", await says("sell-help"));
  await p.evaluate(() => Object.keys(localStorage).filter((k) => /^zz/.test(k)).forEach((k) => localStorage.removeItem(k)));
  await p.evaluate(() => document.getElementById("tab-pos").click()); await add("Pan Lid"); ok("F. room again: all three are kept and the warning is gone", same(await kept(), ["Work Gloves", "Steel Slain", "Pan Lid"]) && !(await says("pf-hint")), await kept());
}
// B. one account, a PC left open and a phone
{
  const rig = await makeRig({});
  for (const c of [cPC, cPH]) await c.route(/^https:\/\/api\.maplefm\.gg\/me/, async (route) => {
    const q = route.request(), u = new URL(q.url()), res = await rig.call(u.pathname + u.search, "member", { method: q.method(), headers: { "Content-Type": "application/json" }, body: q.method() === "POST" ? q.postData() : undefined });
    await route.fulfill({ status: res.status, headers: { "content-type": "application/json", "access-control-allow-origin": "https://maplefm.gg", "access-control-allow-credentials": "true" }, body: await res.text() });
  });
  const pc = await open(cPC, "#positions"), ph = await open(cPH, "#positions");
  const add = async (p, n) => { await p.fill("#pos-item", n); await p.fill("#pos-paid", "1m"); await p.click("#pos-add"); await p.waitForTimeout(3000); };
  const until = async (f, ms = 15000) => { const t = performance.now(); while (performance.now() - t < ms) { if (await f()) return true; await new Promise((r) => setTimeout(r, 200)); } return false; };
  const has = (p) => p.evaluate(() => JSON.parse(localStorage.getItem("fm-trades") || "[]").map((t) => t.i));
  const acct = async () => JSON.parse((await (await rig.call("/me/settings", "member")).json()).settings["fm-trades"] || "[]").map((t) => t.i);
  await add(ph, "Work Gloves"); await add(pc, "Steel Slain");
  ok("B. logged on the phone, then on the PC: the account has both", await until(async () => same(await acct(), ["Work Gloves", "Steel Slain"])), await acct());
  await ph.reload(); await ready(ph); await ph.waitForTimeout(1500);
  ok("B. the phone reopened has both", same(await has(ph), ["Work Gloves", "Steel Slain"]), await has(ph));
  ok("B. the PC has both without a reload", same(await has(pc), ["Work Gloves", "Steel Slain"]), await has(pc));
  // deleted on the phone: gone everywhere, never brought back by the PC's older copy
  const gone = await ph.click("#trade-rows tr:has-text('Work Gloves') .rm", { timeout: 4000 }).then(() => true, () => false); await ph.waitForTimeout(3000);
  ok("B. the phone still lists the trade it logged, so it can be deleted", gone);
  await add(pc, KN);
  ok("B. a trade deleted on the phone stays deleted after the PC saves", await until(async () => same(await acct(), ["Steel Slain", KN]) && same(await has(pc), ["Steel Slain", KN])), { acct: await acct(), pc: await has(pc) });
  await ph.reload(); await ready(ph); await ph.waitForTimeout(1500);
  ok("B. and the phone agrees", same(await has(ph), ["Steel Slain", KN]), await has(ph));
  // logged while the account can't be reached: kept, and added once it can
  await cPH.route(/\/me\/settings/, (r) => r.abort()); await add(ph, "Dark Shadow");
  await add(pc, "Pan Lid");
  await cPH.unroute(/\/me\/settings/); await ph.reload(); await ready(ph); await ph.waitForTimeout(3500);
  const want = ["Steel Slain", KN, "Dark Shadow", "Pan Lid"];
  ok("B. a trade logged while offline survives a newer save from the PC", await until(async () => same(await has(ph), want) && same(await acct(), want)), { ph: await has(ph), acct: await acct() });
}
await b.close(); console.log(fails ? fails + " failed" : "all ok"); process.exit(fails ? 1 : 0);

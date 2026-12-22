// My Items on two devices of one account: a part sale, its Undo and the money figures reach the other device whole, and an
// Undo never takes back what the other device did meanwhile (Dec 22 2026). Made-up account and items; the real Worker and
// the real page, in two separate browsers.
// Run: FIXTURE=market-a NODE_PATH=$(npm root -g) node --experimental-sqlite tests/my-items-sync.mjs
import { createRequire } from "module"; import { fileURLToPath } from "url"; import fs from "fs"; import path from "path";
const rq = createRequire(import.meta.url), pw = rq("playwright"), R = path.join(path.dirname(fileURLToPath(import.meta.url)), ".."), fx = rq("./fixture.cjs");
const { makeRig } = await import("./signedin/rig.mjs");
let fails = 0, n = 0; const ok = (name, c, x) => { n++; console.log((c ? "ok   " : "FAIL ") + name + (c ? "" : " | " + JSON.stringify(x))); if (!c) fails++; };
if (fx.mode !== "replay") { console.log("FAIL my-items-sync needs FIXTURE=<pack>"); process.exit(1); }
const TYPE = { ".json": "application/json", ".html": "text/html", ".css": "text/css", ".js": "application/javascript", ".png": "image/png" };
const KN = "Steely Throwing Knives", DAY = 864e5, b = fx.attach(await pw.chromium.launch());
async function ctx(phone) {
  const c = await b.newContext(phone ? { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, reducedMotion: "reduce" } : { viewport: { width: 1280, height: 900 }, reducedMotion: "reduce" });
  await c.route(/classicrank\.com/, (r) => r.fulfill({ status: 200, contentType: "application/json", body: '{"data":[]}' }));
  await c.route(/api\.maplefm\.gg\/hit/, (r) => r.fulfill({ status: 204, body: "" }));
  await c.route(/^https:\/\/maplefm\.gg\/(\?[^#]*)?$|^https:\/\/maplefm\.gg\/(assets\/|data\/)/, (r) => { const u = new URL(r.request().url()), f = path.join(R, u.pathname === "/" ? "index.html" : u.pathname); if (!fs.existsSync(f)) return r.fulfill({ status: 404, body: "" }); r.fulfill({ status: 200, contentType: TYPE[path.extname(f)] || "application/octet-stream", body: fs.readFileSync(f) }); });
  return c;
}
// contexts first: the rig moves this process's clock (tests/signedin/rig.mjs)
const cA = await ctx(), cB = await ctx(1), rig = await makeRig({});
for (const c of [cA, cB]) await c.route(/^https:\/\/api\.maplefm\.gg\/me/, async (route) => {
  const q = route.request(), u = new URL(q.url()), h = { "content-type": "application/json", "access-control-allow-origin": "https://maplefm.gg", "access-control-allow-credentials": "true" };
  const res = await rig.call(u.pathname + u.search, "member", { method: q.method(), headers: { "Content-Type": "application/json" }, body: q.method() === "POST" ? q.postData() : undefined }); await route.fulfill({ status: res.status, headers: h, body: await res.text() });
});
const acct = async () => { try { return JSON.parse((await (await rig.call("/me/settings", "member")).json()).settings["fm-trades"]); } catch (e) { return []; } };
const until = async (f, ms = 15000) => { const t = performance.now(); while (performance.now() - t < ms) { if (await f()) return true; await new Promise((r) => setTimeout(r, 200)); } return false; };
const go = async (p) => { await p.goto("about:blank"); await p.goto("https://maplefm.gg/#items", { waitUntil: "load" }); await p.waitForSelector('#items-view[data-ready="1"]', { timeout: 60000 }); await p.waitForTimeout(1200); };
const list = (p) => p.evaluate(() => JSON.parse(localStorage.getItem("fm-trades") || "[]")), key = (t) => Object.keys(t).sort().map((k) => k + JSON.stringify(t[k])).join(), same = (a, z) => JSON.stringify(a.map(key).sort()) === JSON.stringify(z.map(key).sort());
const money = (p) => p.evaluate(() => { const t = FMItems.test, z = t.totals(t.groups()), s = t.series(0); return { held: z.q, cost: z.cost, known: z.known, made: z.real, worth: Math.round(z.v), last: s.length ? s[s.length - 1][1] : 0, adds: s.length < 2 || s[0][1] + s.slice(1).reduce((a, e) => a + e[2] + e[3] + e[4], 0) === s[s.length - 1][1] }; });
const eq = (a, z) => ["held", "cost", "known", "made", "worth", "last"].every((k) => Math.abs(a[k] - z[k]) < 1) && a.adds && z.adds;
const sell = async (p, q) => { await p.click('[data-act="sale"]'); await p.fill("#mi-sq", String(q)); await p.fill("#mi-sp", "20m"); await p.click("#mi-ss"); await p.waitForTimeout(100); };
const both = async (want) => { await until(async () => want(await acct())); await go(A); await go(B); };

const A = await cA.newPage(), B = await cB.newPage(), errs = []; for (const p of [A, B]) p.on("pageerror", (e) => errs.push(e.message));
await go(A); const T0 = await A.evaluate(() => Date.now());
await A.evaluate(([KN, T0, DAY]) => { const o = FMItems.test.ops; FMItems.test.change("three purchases", (L) => { [[5, 10e6, 9], [4, null, 6], [3, 14e6, 3]].forEach(([q, p, d]) => o.add(L, { n: KN, q, p, t: T0 - d * DAY })); return L; }); }, [KN, T0, DAY]);
await both((L) => L.length === 3); const three = await list(A); ok("three purchases, one with no cost, reach the other device as they are", three.length === 3 && same(three, await list(B)) && three.filter((t) => t.p === null).length === 1, [three, await list(B)]);
const before = await money(A); ok("  both show the same amounts", eq(before, await money(B)), [before, await money(B)]);

await sell(A, 8); await both((L) => L.length === 4); let a = await money(A), z = await money(B), L = await list(B), s = L.find((t) => t.side === "sell");
ok("8 of 12 sold on the computer: the phone has the sale with the purchases it came from, 5 at 10M and 3 with no cost", !!s && s.of.length === 2 && s.of[0][1] === 5 && s.of[1][1] === 3 && same(await list(A), L), s);
ok("  50M profit on both, for the 5 with a cost, and 4 left", a.made === 50e6 && a.held === 4 && eq(a, z), [a, z]);

await A.click('[data-act="undo"]'); await A.waitForTimeout(100); await both((l) => l.length === 3); a = await money(A); z = await money(B);
ok("undone on the computer after a refresh: gone from the account and the phone too, with every purchase and cost as before", same(await acct(), three) && same(await list(A), three) && same(await list(B), three), [await acct(), await list(B)]);
ok("  and the amounts and the end of the line are the first ones again on both", eq(a, before) && eq(z, before), [before, a, z]);

// the phone buys while the computer sells; the computer's Undo takes back its own sale only
await Promise.all([sell(A, 2), B.evaluate((KN) => FMItems.test.change("bought", (l) => FMItems.test.ops.add(l, { n: KN, q: 6, p: 11e6 })), KN)]); await both((l) => l.length === 5);
ok("a sale on one and a purchase on the other at the same moment: both are kept", (await list(A)).length === 5 && same(await list(A), await list(B)), [await list(A), await list(B)]);
await A.click('[data-act="undo"]'); await A.waitForTimeout(100); await both((l) => l.length === 4); L = await list(B); ok("Undo takes back the sale and leaves the other device's purchase", L.length === 4 && !L.some((t) => t.side === "sell") && L.some((t) => t.q === 6 && t.p === 11e6) && same(L, await list(A)), L); ok("  the amounts agree", eq(await money(A), await money(B)), [await money(A), await money(B)]);

// a change the other device has made to the same entry since is not thrown away
await sell(A, 1); await both((l) => l.length === 5); await B.evaluate(() => FMItems.test.change("price put right", (l) => { l.forEach((t) => { if (t.side === "sell") t.p = 21e6; }); })); await both((l) => l.some((t) => t.side === "sell" && t.p === 21e6));
await A.click('[data-act="undo"]'); await A.waitForTimeout(100); const said = await A.locator(".mi.toast").innerText().catch(() => ""); L = await list(A); ok("a sale corrected on the phone since is not undone by the computer, and it says so", L.some((t) => t.side === "sell" && t.p === 21e6) && /Not undone\. It has changed since/.test(said), [said, L]);
// a sale that was never bought here: both devices write down what it cost before either has seen the other's
await A.evaluate(([KN, T0]) => { const H = FMItems.test.host(); H.save([{ id: "alone", i: KN, side: "sell", q: 2, p: 20e6, t: T0 - 1000, w: "Windia" }]); }, [KN, T0]); await both((l) => l.length === 1 && l[0].id === "alone");
const cost = (p) => p.evaluate(() => { const t = FMItems.test, c = t.groups().sold[0].c; t.change("cost", (l) => t.ops.costOf(l, c, 15e6)); }); await Promise.all([cost(A), cost(B)]); await both((l) => l.length === 2); await A.waitForTimeout(3000); await go(A); await go(B);
ok("the same missing cost given on both devices at once: one purchase, 10M profit on both, nothing held", (await list(A)).length === 2 && same(await list(A), await list(B)) && (await money(A)).made === 10e6 && (await money(B)).made === 10e6 && (await money(B)).held === 0, [await list(A), await list(B)]);
ok("no script errors", !errs.length, errs);
await b.close(); console.log(fails ? `${fails} of ${n} checks failed` : `all ${n} checks passed`); process.exit(fails ? 1 : 0);

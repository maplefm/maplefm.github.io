// Nothing a player saved is lost on the way to My Items or on it (Dec 22 2026): the old sell list brought over by two
// devices, an item put on that list again, a browser with no room, two tabs, a lost connection during an Undo, another
// player on the same browser. The real page and the real Worker; made-up accounts and items.
// Run: FIXTURE=market-a NODE_PATH=$(npm root -g) node --experimental-sqlite tests/my-items-lost.mjs [case ...]
//   OLD_ROOT=<checkout>     an older version of the site for the other device; without it that device uses ?items=old
//   PAGE_ROOT, SERVER_ROOT  another checkout's page or Worker, to see the checks catch the original faults or to try a new server
import { createRequire } from "module"; import { fileURLToPath, pathToFileURL } from "url"; import fs from "fs"; import path from "path"; import { spawn } from "child_process";
const HERE = path.join(path.dirname(fileURLToPath(import.meta.url)), ".."), NEW = process.env.PAGE_ROOT || HERE, SERVER = process.env.SERVER_ROOT || HERE, OLD = process.env.OLD_ROOT || NEW, OLDQ = process.env.OLD_ROOT ? "" : "?items=old", ALONE = process.argv.length === 3, CASE = ALONE ? process.argv[2] : "";
const NAMES = ["oldlists", "mixed", "adoptboth", "adoptlate", "adoptworked", "adoptsold", "readd", "sellaside", "signedout", "twopeople", "undofail", "costof", "setaside", "twotabs", "closed", "worlds", "fullbrowser", "fullthenroom", "unsaved"];   // "long" by hand: N=8000
// most of the time is waiting for the page to save, so the cases run three at a time, each in a process of its own
if (!ALONE) {
  const todo = process.argv.length > 3 ? process.argv.slice(2) : NAMES.slice(), all = todo.length; let bad = 0;
  await Promise.all([1, 2, 3].map(async () => { for (let n; (n = todo.shift());) await new Promise((done) => { const c = spawn(process.execPath, ["--experimental-sqlite", fileURLToPath(import.meta.url), n], { stdio: ["ignore", "pipe", "inherit"] }); let t = ""; c.stdout.on("data", (d) => { t += d; }); c.on("close", (code) => { console.log(t.trim()); if (code) bad++; done(); }); }); }));
  console.log(bad ? bad + " cases failed" : "all " + all + " cases ok"); process.exit(bad ? 1 : 0);
}
const rq = createRequire(import.meta.url), pw = rq("playwright"), fx = rq("./fixture.cjs");
const FAULT = process.env.FAULT ? rq("./my-items-faults.cjs").FAULTS[+process.env.FAULT] : null;
const { makeRig } = await import(pathToFileURL(SERVER + "/tests/signedin/rig.mjs").href);
let fails = 0; const J = JSON.stringify, ok = (n, c, x) => { console.log((c ? "ok   " : "FAIL ") + CASE + ": " + n + (c ? "" : " | " + (J(x) || "").slice(0, 900))); if (!c) fails++; }, note = (n, x) => console.log("note " + CASE + ": " + n + " " + (J(x) || "").slice(0, 600));
const TYPE = { ".html": "text/html", ".css": "text/css", ".js": "application/javascript", ".png": "image/png", ".json": "application/json" }, DAY = 864e5, PUSH = 3800;
if (fx.mode !== "replay") { console.log("FAIL my-items-lost needs FIXTURE=<pack>"); process.exit(1); }
const b = fx.attach(await pw.chromium.launch()), wait = (ms) => new Promise((r) => setTimeout(r, ms));
const KN = "Steely Throwing Knives", WG = "Work Gloves", SL = "Steel Slain", PL = "Pan Lid", errs = [];
async function browser(rig, st) {
  st.root = st.root || NEW; const c = await b.newContext({ viewport: { width: 1280, height: 900 }, reducedMotion: "reduce" });
  await c.route(/classicrank\.com/, (r) => r.fulfill({ status: 200, contentType: "application/json", body: '{"data":[]}' }));
  await c.route(/api\.maplefm\.gg\/(hit|speed)/, (r) => r.fulfill({ status: 204, body: "" }));
  await c.route(/^https:\/\/maplefm\.gg\/(\?[^#]*)?$|^https:\/\/maplefm\.gg\/(assets\/|data\/(itemdb|abbr|mapnames|nx_prices|equip-rolls\.public)\.json)/, (r) => { const u = new URL(r.request().url()), f = path.join(st.root, u.pathname === "/" ? "index.html" : u.pathname); if (!fs.existsSync(f)) return r.fulfill({ status: 404, body: "" }); let body = fs.readFileSync(f); if (FAULT && u.pathname.endsWith(FAULT.file)) { const t = body.toString("utf8"); if (t.split(FAULT.from).length !== 2) { console.log("FAULT-NOT-PLANTED"); process.exit(3); } body = t.replace(FAULT.from, () => FAULT.to); }
    r.fulfill({ status: 200, contentType: TYPE[path.extname(f)] || "application/octet-stream", body }); });
  await c.route(/^https:\/\/api\.maplefm\.gg\/(me|logout)/, async (route) => {
    const q = route.request(), u = new URL(q.url()), post = q.method() === "POST", h = { "content-type": "application/json", "access-control-allow-origin": "https://maplefm.gg", "access-control-allow-credentials": "true" }, set = /settings/.test(u.pathname);
    if (st.mode === "off" && set) return route.abort(); if (u.pathname === "/logout") st.who = "visitor";
    if (st.late && set && !post) await wait(st.late);
    if (st.mode === "big" && set && post) return route.fulfill({ status: 413, headers: h, body: '{"error":"too big"}' });
    const res = await rig.call(u.pathname + u.search, st.who, { method: q.method(), headers: { "Content-Type": "application/json" }, body: post ? q.postData() || "" : undefined }); if (set && post) (st.posts = st.posts || []).push(res.status);
    if (st.mode === "deaf" && post) return route.abort(); await route.fulfill({ status: res.status, headers: h, body: await res.text() }).catch(() => {});
  });
  c.on("page", (p) => p.on("pageerror", (e) => errs.push(e.message))); return c;
}
const ready = (p) => p.waitForFunction(() => window.fmD && window.fmD() && !window.fmD().preview && window.fmD().list.length > 50, null, { timeout: 60000 });
const mi = async (p, q = "") => { await p.goto("about:blank"); await p.goto("https://maplefm.gg/" + q + "#items", { waitUntil: "load" }); await p.waitForSelector('#items-view[data-ready="1"]', { timeout: 90000 }); await ready(p); await p.waitForTimeout(1200); return p; };
const old = async (p, q = "") => { await p.goto("about:blank"); await p.goto("https://maplefm.gg/" + q + "#positions", { waitUntil: "load" }); await ready(p); await p.waitForTimeout(1500); return p; };
const quiet = async (p) => { await p.waitForTimeout(PUSH); await ready(p); };
const L = (p, k = "fm-trades") => p.evaluate((k) => JSON.parse(localStorage.getItem(k) || (k === "fm-watch" ? "{}" : "[]")), k);
const read = async (rig, who = "member") => (await (await rig.call("/me/settings", who)).json());
const A = async (rig, k = "fm-trades", who) => JSON.parse(((await read(rig, who)).settings || {})[k] || (k === "fm-watch" ? "{}" : "[]"));
const put = async (rig, o, who = "member") => { const base = (await read(rig, who)).updated || 0; const s = {}; for (const k in o) s[k] = J(o[k]); const r = await rig.call("/me/settings", who, { method: "POST", headers: { "Content-Type": "application/json" }, body: J({ base, settings: s }) }); if (r.status !== 200) throw new Error("put " + r.status + await r.text()); };
const can = (t) => J(Object.keys(t).sort().map((k) => [k, t[k]])), same = (a, z) => J(a.map(can).sort()) === J(z.map(can).sort()), sameNoW = (a, z) => same(a.map((t) => ({ ...t, w: 0 })), z.map((t) => ({ ...t, w: 0 })));
const ch = (p, src, arg) => p.evaluate(([src, arg]) => { const T = FMItems.test, o = T.ops, H = T.host(); return T.change("test", (L) => (new Function("L", "o", "H", "a", "T", src))(L, o, H, arg, T) || L); }, [src, arg]);
const add = (p, n, q, pr, id) => ch(p, "return o.add(L,{n:a[0],q:a[1],p:a[2],id:a[3]||undefined})", [n, q, pr, id]);
const tab = (p, t) => p.click("#tab-" + t);
const trade = async (p, n) => { await tab(p, "pos"); await p.fill("#pos-item", n); await p.fill("#pos-paid", "1m"); await p.click("#pos-add"); };
const sellOld = async (p, n, q) => { await tab(p, "sell"); await p.fill("#sell-item", n); await p.fill("#sell-qty", String(q)); await p.click("#sell-add"); };
const unsell = async (p, n) => { await tab(p, "sell"); await p.click(`#sell-rows tr[data-item="${n}"] .rm`, { timeout: 8000 }); };
const old5 = () => { const t = Date.now(); return [ { id: "m0-" + (t - 40 * DAY), i: SL, side: "buy", q: 1, p: 3e6, t: t - 40 * DAY }, { id: "a1", i: WG, side: "buy", q: 2, p: 1e6, t: t - 9 * DAY }, { id: "a2", i: WG, side: "sell", q: 1, p: 2e6, t: t - 5 * DAY }, { id: "a3", i: "Dark Shadow", side: "sell", q: 1, p: 9e6, t: t - 4 * DAY }, { id: "a4", i: "Brown Skullcap", side: "buy", q: 3, p: 5e5, t: t - 3 * DAY } ]; };
const sells = () => [{ i: KN, q: 14, t: Date.now() - 2 * DAY }, { i: PL, q: 5, t: Date.now() - DAY }], WAT = { [KN]: { under: 9e6, underT: "9m" }, "Red Whip": {} };
const seed = (rig) => put(rig, { "fm-trades": old5(), "fm-sell": sells(), "fm-watch": WAT });
const names = (l) => l.map((t) => (t.side === "sell" ? "-" : "") + t.i + " " + t.q + (t.p == null ? "" : "@" + t.p / 1e6)).sort();
const slow = (rig) => { for (const k of ["get", "put"]) { const f = rig.KV[k]; rig.KV[k] = async (...a) => { await wait(4); return f(...a); }; } return rig; };

const C = {
  // everything saved by today's page opens on My Items; back to the old pages with ?items=old
  async oldlists() {
    const rig = slow(await makeRig({})); await seed(rig); const t0 = await A(rig), st = { who: "member" }, c = await browser(rig, st), p = await mi(await c.newPage()); await quiet(p);
    const l = await L(p), a = await A(rig), byId = Object.fromEntries(l.map((t) => [t.id, t]));
    ok("all five old entries are still there, unchanged", t0.every((t) => byId[t.id] && can(byId[t.id]) === can(t)), [t0, l]); ok("the two sell-list items came in once, with no cost", l.length === 7 && l.filter((t) => t.p === null).length === 2, names(l)); ok("the account holds the same", same(l, a), [names(l), names(a)]);
    ok("the watch list and its alert are unchanged, here and on the account", J(await L(p, "fm-watch")) === J(WAT) && J(await A(rig, "fm-watch")) === J(WAT), [await L(p, "fm-watch"), await A(rig, "fm-watch")]);
    await p.click('[data-w="Windia"]'); await quiet(p); ok("the world question: every entry keeps its amounts and has a world", sameNoW(await A(rig), l) && (await A(rig)).every((t) => t.w === "Windia"), await A(rig));
    const l2 = await L(p); await old(p, "?items=old"); await quiet(p); ok("back on the old pages: the same journal, sell list 14 and 5, watch list as before", same(await L(p), l2) && same(await A(rig), l2) && J((await L(p, "fm-sell")).map((x) => x.q)) === "[14,5]" && J(await L(p, "fm-watch")) === J(WAT), [names(await L(p)), await L(p, "fm-sell")]);
    await trade(p, PL); await quiet(p); await mi(p); await quiet(p); ok("a trade logged there is on My Items and the account, nothing came in twice", (await L(p)).length === 8 && same(await L(p), await A(rig)), names(await L(p)));
  },
  // the other device stays on today's page
  async mixed() {
    const rig = slow(await makeRig({})); await seed(rig); const c1 = await browser(rig, { who: "member" }), c2 = await browser(rig, { who: "member", root: OLD }), q = await old(await c2.newPage(), OLDQ), p = await mi(await c1.newPage()); await quiet(p); await quiet(q);
    await add(p, "Red Whip", 2, 4e6); await quiet(p); await trade(q, "Bronze Koif"); await quiet(q); await mi(p); await quiet(p); let a = await A(rig);
    ok("one buys on My Items, the other on today's page: both are kept", a.some((t) => t.i === "Red Whip") && a.some((t) => t.i === "Bronze Koif") && a.length === 9 && same(a, await L(p)), names(a));
    await sellOld(q, KN, 3); await quiet(q); await mi(p); await quiet(p); a = await A(rig); note("3 more knives added on today's sell list: on My Items", [names(await L(p)).filter((x) => /Knives/.test(x)), await L(p, "fm-sell"), await p.locator(".m-ask").allInnerTexts()]);
    ok("the 3 more knives: in the list or asked about", /sell list/.test((await p.locator(".m-ask").allInnerTexts()).join()) || (await L(p)).filter((t) => t.i === KN).reduce((s, t) => s + t.q, 0) === 17, [names(await L(p)), await L(p, "fm-sell")]);
    await ch(p, "L.forEach(t=>{if(t.i===a)t.ask=2e7})", KN); await quiet(p); await old(q, OLDQ); await trade(q, PL); await quiet(q); await mi(p); await quiet(p); a = await A(rig);
    ok("a listing price set on My Items survives a save from today's page", a.some((t) => t.i === KN && t.ask === 2e7) && a.some((t) => t.p === null), names(a)); ok("  and today's page drew without an error", !errs.length, errs);
  },
  // both devices bring the same sell list over at the same moment
  async adoptboth() {
    const rig = slow(await makeRig({})); await seed(rig); const c1 = await browser(rig, { who: "member" }), c2 = await browser(rig, { who: "member" }), p = await c1.newPage(), q = await c2.newPage(); await Promise.all([mi(p), mi(q)]); await quiet(p); await quiet(q); await mi(p); await quiet(p); await mi(q); await quiet(q);
    ok("no doubles: 7 entries on both and the account", (await L(p)).length === 7 && same(await L(p), await L(q)) && same(await L(p), await A(rig)), [names(await L(p)), names(await L(q)), names(await A(rig))]);
  },
  // removed on My Items by one device; the other, last used before that, opens My Items
  async adoptlate() {
    const rig = slow(await makeRig({})); await seed(rig); const s2 = { who: "member", root: OLD }, c1 = await browser(rig, { who: "member" }), c2 = await browser(rig, s2), q = await old(await c2.newPage(), OLDQ); await quiet(q); const p = await mi(await c1.newPage()); await quiet(p);
    await ch(p, "return L.filter(t=>t.i!==a)", KN); await quiet(p); ok("removed on one device", !(await A(rig)).some((t) => t.i === KN), names(await A(rig)));
    s2.root = NEW; s2.late = 3000; await mi(q); await quiet(q); await quiet(q); const a = await A(rig); ok("the other device opens My Items on a slow line: the removed item does not come back", !a.some((t) => t.i === KN), [names(a), names(await L(q))]);
    await mi(p); ok("  nor on the first device", !(await L(p)).some((t) => t.i === KN), names(await L(p)));
  },
  // an item brought over, given a cost, then taken off the old sell list and put on it again
  async readd() {
    const rig = slow(await makeRig({})); await seed(rig); const c = await browser(rig, { who: "member" }), p = await mi(await c.newPage()); await quiet(p);
    await ch(p, "L.forEach(t=>{if(t.i===a){t.p=5e6;t.ask=2e7}})", KN); await quiet(p); await old(p, "?items=old"); await unsell(p, KN); await sellOld(p, KN, 3); await quiet(p); await mi(p); note("asked", await p.locator(".m-ask").allInnerTexts());
    await p.click('[data-act="dup"]'); await p.click("[data-dy]"); await quiet(p); const k = (await L(p)).filter((t) => t.i === KN); ok("'Add' for 3 more knives keeps the first 14 with their cost and adds 3", k.reduce((s, t) => s + t.q, 0) === 17 && k.some((t) => t.p === 5e6 && t.q === 14), k);
  },
  // the old sell list was changed on two devices; the number set aside is chosen on My Items, where the item has a cost and a price
  async sellaside() {
    const rig = slow(await makeRig({})); await seed(rig); const c = await browser(rig, { who: "member" }), p = await mi(await c.newPage()); await quiet(p); await ch(p, "L.forEach(t=>{if(t.i===a){t.p=5e6;t.ask=2e7}})", KN); await quiet(p);
    await p.evaluate((KN) => localStorage.setItem("fm-sync-left", JSON.stringify([{ k: "fm-sell", mine: { i: KN, q: 3, t: 5 }, theirs: { i: KN, q: 5, t: 6 }, at: 7 }])), KN); await mi(p); await p.click('[data-act="aside"]'); note("asked", (await p.locator(".asd").allInnerTexts()).join().slice(0, 200)); await p.click("[data-back]"); await quiet(p);
    const k = (await A(rig)).filter((t) => t.i === KN); ok("'Use this instead' takes the number and keeps the cost and the price", k.length === 1 && k[0].q === 3 && k[0].p === 5e6 && k[0].ask === 2e7, k);
  },
  // the late device had already worked on the item it brought over: that is kept
  async adoptworked() {
    const rig = slow(await makeRig({})); await seed(rig); const s2 = { who: "member", root: OLD }, c1 = await browser(rig, { who: "member" }), c2 = await browser(rig, s2), q = await old(await c2.newPage(), OLDQ); await quiet(q); const p = await mi(await c1.newPage()); await quiet(p); await ch(p, "return L.filter(t=>t.i!==a)", KN); await quiet(p);
    s2.root = NEW; s2.mode = "off"; await mi(q); await ch(q, "L.forEach(t=>{if(t.i===a)t.p=5e6})", KN); s2.mode = ""; await mi(q); await quiet(q); await quiet(q); const a = await A(rig); ok("the entry it gave a cost while offline is kept, the untouched ones are as on the account", a.some((t) => t.i === KN && t.p === 5e6 && t.q === 14) && a.filter((t) => t.i === PL).length === 1, names(a));
  },
  // sold from while offline, with no cost given: the purchase behind the sale stays with it
  async adoptsold() {
    const rig = slow(await makeRig({})); await seed(rig); const s2 = { who: "member", root: OLD }, c1 = await browser(rig, { who: "member" }), c2 = await browser(rig, s2), q = await old(await c2.newPage(), OLDQ); await quiet(q); const p = await mi(await c1.newPage()); await quiet(p); await ch(p, "return L.filter(t=>t.i!==a)", KN); await quiet(p);
    s2.root = NEW; s2.mode = "off"; await mi(q); await ch(q, "const g=T.groups().hold.filter(g=>g.n===a)[0];return o.sell(L,g,4,9e6,Date.now())", KN); s2.mode = ""; await mi(q); await quiet(q); await quiet(q); const a = await A(rig), sale = a.find((t) => t.i === KN && t.side === "sell"); ok("the sale and the purchase it came from are both on the account", !!sale && !!sale.of && a.some((t) => t.id === sale.of[0][0] && t.q === 14), a.filter((t) => t.i === KN));
  },
  async signedout() {
    const rig = slow(await makeRig({})), st = { who: "visitor" }, c = await browser(rig, st), p = await old(await c.newPage(), "?items=old"); await trade(p, WG); await trade(p, SL); await sellOld(p, KN, 14); await mi(p); await add(p, "Red Whip", 2, 4e6); const l = await L(p);
    ok("signed out: old trades, sell list and a new purchase are together", l.length === 4, names(l)); await mi(p); ok("still there after closing and opening", same(await L(p), l), names(await L(p)));
    await put(rig, { "fm-trades": [{ id: "z1", i: PL, side: "buy", q: 1, p: 7e6, t: Date.now() - DAY }] }); st.who = "member"; await mi(p); await quiet(p); ok("signing in: this browser's and the account's are both kept", (await A(rig)).length === 5 && same(await A(rig), await L(p)), names(await A(rig)));
  },
  async twopeople() {
    const rig = slow(await makeRig({})); await seed(rig); await put(rig, { "fm-trades": [{ id: "z1", i: "Red Whip", side: "buy", q: 1, p: 7e6, t: Date.now() - DAY }] }, "club"); const st = { who: "member" }, c = await browser(rig, st), p = await mi(await c.newPage()); await quiet(p); await add(p, WG, 4, 1e6); await quiet(p); const m = await A(rig);
    await add(p, WG, 6, 1e6, "unsent"); st.mode = "off"; await p.close(); st.mode = ""; st.who = "club"; const q = await mi(await c.newPage()); await quiet(q); await mi(q); await quiet(q);
    ok("the second person sees only their own", names(await L(q)).join() === "Red Whip 1@7" && names(await A(rig, "fm-trades", "club")).join() === "Red Whip 1@7", [names(await L(q)), names(await A(rig, "fm-trades", "club"))]); ok("  and has no Undo of the first person's change", !(await q.locator('[data-act="undo"]').count()), 0);
    ok("the first person's account is unchanged", same(m, (await A(rig)).filter((t) => t.id !== "unsent")), names(await A(rig))); st.who = "member"; await mi(q); await quiet(q); await quiet(q); const a = await A(rig); ok("back to the first person: everything, with the change that had not been sent", a.length === m.length + 1 && a.some((t) => t.id === "unsent") && same(a, await L(q)), [names(a), names(await L(q))]);
  },
  // the save fails while something is undone; then the answer is lost
  async undofail() {
    const rig = slow(await makeRig({})); await seed(rig); const st = { who: "member" }, c = await browser(rig, st); let p = await mi(await c.newPage()); await quiet(p); const before = await A(rig);
    { const how = "off";
      st.mode = how; await add(p, "Red Whip", 2, 4e6); await quiet(p); await p.evaluate(() => FMItems.test.undo()); await quiet(p); ok(how + ": undone here", same(await L(p), before), names(await L(p))); st.mode = ""; await mi(p); await quiet(p); ok(how + ": connection back: account and page both as before", same(await A(rig), before) && same(await L(p), before), [names(await A(rig)), names(await L(p))]);
      st.mode = how; await ch(p, "return L.filter(t=>t.i!==a)", WG); await quiet(p); await mi(p); st.mode = how; await p.click('[data-act="undo"]'); await quiet(p); st.mode = ""; await mi(p); await quiet(p); ok(how + ": a removal undone after a refresh, without a connection: all back", same(await A(rig), before) && same(await L(p), before), [names(await A(rig)), names(await L(p))]);
      st.mode = how; await ch(p, "L.forEach(t=>{if(t.id==='a1'){t.q=1;t.p=3e6}})", 0); await quiet(p); st.mode = ""; await quiet(p); await p.evaluate(() => FMItems.test.undo()); await p.close(); const p2 = await mi(await c.newPage()); await quiet(p2); ok(how + ": an edit undone and the page closed at once", same(await A(rig), before) && same(await L(p2), before), [names(await A(rig)), names(await L(p2))]); await p2.close(); }
    p = await mi(await c.newPage()); st.mode = "deaf"; await add(p, "Red Whip", 2, 4e6); await quiet(p); ok("deaf: the account did get it", (await A(rig)).some((t) => t.i === "Red Whip"), 0); await p.evaluate(() => FMItems.test.undo()); await quiet(p); st.mode = ""; await mi(p); await quiet(p); await quiet(p); ok("deaf: undone after a save whose answer was lost: gone everywhere", same(await A(rig), before) && same(await L(p), before), [names(await A(rig)), names(await L(p))]);
    st.mode = "deaf"; await ch(p, "return L.filter(t=>t.i!==a)", WG); await quiet(p); await p.evaluate(() => FMItems.test.undo()); await quiet(p); st.mode = ""; await mi(p); await quiet(p); ok("deaf: a removal undone: all back", same(await A(rig), before) && same(await L(p), before), [names(await A(rig)), names(await L(p))]);
  },
  // the cost of a sale with no purchase: "c" + sale id, 1 ms before it
  async costof() {
    const rig = slow(await makeRig({})); await seed(rig); const c1 = await browser(rig, { who: "member" }), c2 = await browser(rig, { who: "member" }), p = await mi(await c1.newPage()), q = await mi(await c2.newPage()); await quiet(p); await quiet(q); await mi(q); await mi(p);
    const cost = (x) => x.evaluate(() => { const t = FMItems.test, c = t.groups().sold.map((g) => g.c).filter((c) => c.tr.id === "a3")[0]; return c ? t.change("cost", (l) => t.ops.costOf(l, c, 4e6)) : "gone"; }); await cost(p); await quiet(p); await mi(q); await quiet(q); ok("the cost reaches the other device", (await L(q)).some((t) => t.id === "ca3" && t.p === 4e6), names(await L(q)));
    // the other device removes the sale while this one corrects its cost
    await Promise.all([ch(q, "return L.filter(t=>t.id!=='a3')", 0), ch(p, "L.forEach(t=>{if(t.id==='ca3')t.p=5e6})", 0)]); await quiet(p); await quiet(q); await mi(p); await quiet(p); await mi(q); await quiet(q);
    // when both save in the same few milliseconds, today's server keeps only the later one, and the first device sends its change again when it is next opened; so the other one is opened once more too
    await mi(p); await quiet(p); let a = await A(rig); note("sale removed on one, its cost corrected on the other", a.filter((t) => t.i === "Dark Shadow"));
    ok("the corrected cost is not lost, the sale stays removed and both agree", a.some((t) => t.id === "ca3" && t.p === 5e6) && !a.some((t) => t.id === "a3") && same(a, await L(p)) && same(a, await L(q)), [names(a), names(await L(p)), names(await L(q))]);
    // the other device removes the added purchase
    await ch(q, "return L.filter(t=>t.id!=='ca3')", 0); await quiet(q); await mi(p); await quiet(p); a = await A(rig); ok("the added purchase removed on the other device stays removed", !a.some((t) => t.id === "ca3") && same(a, await L(p)), names(a)); ok("no script errors", !errs.length, errs);
  },
  // changed on both devices: set aside, shown, put back
  async setaside() {
    const rig = slow(await makeRig({})); await seed(rig); const s2 = { who: "member" }, c1 = await browser(rig, { who: "member" }), c2 = await browser(rig, s2), p = await mi(await c1.newPage()); await quiet(p); const q = await mi(await c2.newPage()); await quiet(q); await quiet(q);
    s2.mode = "off"; await ch(q, "L.forEach(t=>{if(t.id==='a1')t.p=1.5e6;if(t.id==='a4')t.q=9})", 0); await ch(p, "L.forEach(t=>{if(t.id==='a1')t.p=1.2e6});return L.filter(t=>t.id!=='a4')", 0); await quiet(p); await quiet(q); s2.mode = ""; await mi(q); await quiet(q);
    const g = (l, id) => l.find((t) => t.id === id), sa = await q.evaluate(() => JSON.parse(localStorage.getItem("fm-sync-left") || "[]")); let a = await A(rig); ok("the account's price stays and this device's is set aside, with the entry the other removed", g(a, "a1").p === 1.2e6 && sa.some((e) => e.mine && e.mine.id === "a1" && e.mine.p === 1.5e6) && (g(a, "a4") || sa.some((e) => e.mine && e.mine.id === "a4" && e.mine.q === 9)), [a, sa]);
    ok("My Items says so", /set aside/.test((await q.locator(".m-ask").allInnerTexts()).join()), await q.locator(".m-ask").allInnerTexts()); await q.click('[data-act="aside"]'); const n = await q.locator("[data-back]").count(); for (let k = 0; k < n; k++) { await q.click("[data-back]"); await q.waitForTimeout(150); } await quiet(q); a = await A(rig);
    ok("both put back: price 1.5M and the 9 skullcaps, on the account too", g(a, "a1").p === 1.5e6 && g(a, "a4") && g(a, "a4").q === 9 && same(a, await L(q)), names(a)); await mi(p); await quiet(p); ok("and on the other device, for good", same(await L(p), a) && same(await A(rig), a), names(await L(p)));
    await mi(q); ok("not asked again", !/set aside/.test((await q.locator(".m-ask").allInnerTexts()).join()), await q.locator(".m-ask").allInnerTexts());
  },
  // two tabs of one browser
  async twotabs() {
    const rig = slow(await makeRig({})); await seed(rig); const c = await browser(rig, { who: "member" }), p = await mi(await c.newPage()); await quiet(p); const q = await mi(await c.newPage()); await quiet(q);
    await add(p, "Red Whip", 2, 4e6); await q.bringToFront(); await q.waitForTimeout(600); ok("a purchase in one tab shows in the other without a refresh", /Red Whip/.test(await q.locator("#items-view").innerText()), "not shown"); await add(q, SL, 1, 2e6); await quiet(q); await quiet(p); ok("then one in the other: both kept", (await L(p)).length === 9 && same(await L(p), await A(rig)), names(await L(p)));
    await ch(p, "return L.filter(t=>t.i!==a)", KN); await q.waitForTimeout(500); await add(q, PL, 1, 1e6); await quiet(q); ok("removed in one, the other saves: stays removed", !(await A(rig)).some((t) => t.i === KN), names(await A(rig)));
    // an open sale form in one tab, the copies sold in the other
    await mi(q); await q.click('[data-act="sale"]'); await q.waitForTimeout(300); note("sale form", (await q.locator(".mi.veil").allInnerTexts()).join().slice(0, 200)); ok("no script errors", !errs.length, errs);
  },
  // the page closed right after a change
  async closed() {
    const rig = slow(await makeRig({})); await seed(rig); const c = await browser(rig, { who: "member" }), p = await mi(await c.newPage()); await quiet(p); await add(p, "Red Whip", 2, 4e6); await p.close(); const q = await mi(await c.newPage()); await quiet(q); ok("bought and closed at once: there and on the account", (await A(rig)).some((t) => t.i === "Red Whip") && same(await L(q), await A(rig)), names(await A(rig)));
  },
  // different answers to the world question on two devices
  async worlds() {
    const rig = slow(await makeRig({})); await seed(rig); const c1 = await browser(rig, { who: "member" }), c2 = await browser(rig, { who: "member" }), p = await mi(await c1.newPage()); await quiet(p); const q = await mi(await c2.newPage()); await quiet(q); const l = await A(rig);
    await Promise.all([p.click('[data-w="Windia"]'), q.click('[data-w="Zenith"]')]); await quiet(p); await quiet(q); await mi(p); await quiet(p); await mi(q); await quiet(q); await mi(p); await quiet(p); const a = await A(rig); ok("no entry lost, both devices agree", sameNoW(a, l) && same(a, await L(p)) && same(a, await L(q)), [a, await L(p), await L(q)]); note("worlds", a.map((t) => t.w));
  },
  // no room in the browser at the moment the old sell list is brought over
  async fullbrowser() {
    const rig = slow(await makeRig({})), st = { who: "visitor" }, c = await browser(rig, st), p = await old(await c.newPage(), "?items=old"); await trade(p, WG); await sellOld(p, KN, 14); await sellOld(p, PL, 5);
    await c.addInitScript(() => { const s = Storage.prototype.setItem; Storage.prototype.setItem = function (k, v) { if (window.__full !== 0 && k === "fm-trades" && String(v).length > (window.__cap || 200)) throw new DOMException("full", "QuotaExceededError"); return s.call(this, k, v); }; }); await mi(p); note("said", [await p.locator(".m-ask").allInnerTexts(), await p.locator(".toast").allInnerTexts()]); const c2 = await p.evaluate(() => [localStorage.getItem("fm-trades"), localStorage.getItem("fm-sell")]);
    await p.evaluate(() => 0); await p.goto("about:blank"); await c.addInitScript(() => { window.__full = 0; }); await mi(p); const l = await L(p), s = await L(p, "fm-sell"); ok("with room again, the 14 knives and 5 lids are on My Items", l.some((t) => t.i === KN && t.q === 14) && l.some((t) => t.i === PL), [names(l), s, c2]);
  },
  // room again while the page is still open: the old list is marked then, and nothing is asked about what just came over
  async fullthenroom() {
    const rig = slow(await makeRig({})), st = { who: "visitor" }, c = await browser(rig, st), p = await old(await c.newPage(), "?items=old"); await trade(p, WG); await sellOld(p, KN, 14);
    await c.addInitScript(() => { const s = Storage.prototype.setItem; Storage.prototype.setItem = function (k, v) { if (window.__full !== 0 && k === "fm-trades" && String(v).length > 200) throw new DOMException("full", "QuotaExceededError"); return s.call(this, k, v); }; }); await mi(p);
    await p.evaluate(() => { window.__full = 0; }); await add(p, "Red Whip", 1, 1e6); await tab(p, "items"); await p.waitForTimeout(400); const l = await L(p); ok("saved once, marked, and not asked about", l.filter((t) => t.i === KN).length === 1 && (await L(p, "fm-sell")).every((s) => s.in === s.q) && !(await p.locator('[data-act="dup"]').count()), [names(l), await L(p, "fm-sell")]);
  },
  // the account does not take a save: the page says so where the list is, and says no more once it is saved
  async unsaved() {
    const rig = slow(await makeRig({})); await seed(rig); const st = { who: "member" }, c = await browser(rig, st), p = await mi(await c.newPage()), says = async () => { const e = p.locator("#mi-unsaved"); return (await e.count()) && (await e.isVisible()) ? e.innerText() : ""; }; await quiet(p); ok("nothing is said while saves arrive", (await says()) === "", await says());
    st.mode = "off"; await add(p, "Red Whip", 2, 4e6); await quiet(p); ok("no connection: the page says the change is only in this browser", /isn't in your account yet/.test(await says()) && !(await A(rig)).some((t) => t.i === "Red Whip"), await says()); ok("  and it is said aloud", /isn't in your account yet/.test(await p.locator("#mi-live").innerText()), 0);
    st.mode = ""; await p.click('[data-act="again"]'); await quiet(p); ok("Try again saves it and the words go", (await says()) === "" && (await A(rig)).some((t) => t.i === "Red Whip"), await says());
    st.mode = "big"; await add(p, "Red Whip", 3, 4e6); await quiet(p); ok("too long for the account: said, with a way to keep a copy", /too long for your account/.test(await says()) && (await p.locator('#mi-unsaved [data-act="csv"]').count()) === 1, await says());
    st.mode = ""; st.who = "visitor"; await add(p, "Red Whip", 1, 4e6); await quiet(p); ok("signed out meanwhile: said", /You were signed out/.test(await says()), await says());
  },
  async long() {
    const N = +process.env.N || 3000, rig = await makeRig({}), st = { who: "member" }, c = await browser(rig, st), p = await mi(await c.newPage()); await quiet(p); const now = Date.now();
    await ch(p, "for(let k=0;k<a;k++)L.push({id:'t'+k,i:['" + WG + "','" + SL + "','" + PL + "','Red Whip'][k%4],side:k%3===2?'sell':'buy',q:1+k%5,p:1e6+k,t:" + (now - 90 * DAY) + "+k*1000,w:'Windia'});return L", N); note("message after adding " + N, await p.locator(".toast").allInnerTexts()); await wait(8000); let a = await A(rig); note("statuses", st.posts); const had = a.length;
    const vis = () => p.evaluate(() => [...document.querySelectorAll("body *")].filter((e) => !e.children.length && /only in this browser|not saved|not saving/.test(e.textContent)).map((e) => { const r = e.getBoundingClientRect(); return [e.id || e.className, e.textContent.slice(0, 90), e.checkVisibility(), Math.round(r.top), Math.round(r.width)]; })); const said = await vis(); note("said about saving", said);
    const t = performance.now(); await mi(p); note("My Items opens in ms", Math.round(performance.now() - t)); ok("this browser has all " + N, (await L(p)).length === N, (await L(p)).length); const say = await p.evaluate(() => document.body.innerText.match(/[^\n]*(too long|not saved|couldn't save|no room|isn't saved|can't be saved)[^\n]*/gi));
    ok("the account has all, or the page says it hasn't", had === N || said.some((x) => x[2] && x[4]), [had, said]); await add(p, KN, 1, 1e6); await wait(8000); a = await A(rig); ok("one more: likewise", a.length === N + 1 || had !== N, a.length); await p.evaluate(() => FMItems.test.undo()); await wait(8000); ok("undone: likewise", (await L(p)).length === N && ((await A(rig)).length === N || had !== N), [(await L(p)).length, (await A(rig)).length]);
  }
};
try { await C[CASE](); } catch (e) { ok("ran to the end", false, e.message.slice(0, 500)); }
await b.close(); process.exit(fails ? 1 : 0);

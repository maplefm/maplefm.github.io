// The server's half of the new Discord messages (Dec 22 2026), with a made-up Discord, made-up people and Node's own
// SQLite standing in for D1: what counts as delivered, the owner's alerts and morning report, the supporter thank-you, the
// grouped selling post and the check of the automatic posts. Nothing leaves this machine.
// Run: node tests/discord-new.mjs            SRC=<folder> checks another copy of worker/src
import fs from "node:fs"; import os from "node:os"; import path from "node:path"; import { spawnSync } from "node:child_process"; import { DatabaseSync } from "node:sqlite"; import { fileURLToPath, pathToFileURL } from "node:url";
const HERE = path.dirname(fileURLToPath(import.meta.url)), SRC = process.env.SRC || path.join(HERE, "../worker/src"), get = (f) => import(pathToFileURL(path.join(SRC, f)).href);
const O = await get("outbox.js"), M = await get("messages.js"), S = await get("shoppost.js"), F = await get("feedcheck.js"), I = await get("index.js"), K = await get("market.js");
let fails = 0; const ok = (n, c, x) => { console.log((c ? "ok   " : "FAIL ") + n + (c ? "" : " | " + String(JSON.stringify(x)).slice(0, 500))); if (!c) fails++; };
const real = Date.now; let T = Date.parse("2026-12-23T17:00:00Z"); Date.now = () => T; const sec = () => Math.floor(T / 1000);

const db = new DatabaseSync(":memory:");      // one database, emptied for each case: the modules make their tables once
function world(kv = {}) {
  for (const t of db.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all()) db.exec("DELETE FROM " + t.name);
  const sent = [], W = { db, kv, sent, dm: 200, ch: 200, patch: 200, files: {} }; let id = 100;
  const stmt = (sql) => { let a = []; const o = { bind: (...x) => { a = x.map((v) => (v === undefined ? null : v)); return o; }, first: async () => db.prepare(sql).get(...a) || null, all: async () => ({ results: db.prepare(sql).all(...a) }), run: async () => ({ meta: { changes: Number(db.prepare(sql).run(...a).changes) } }) }; return o; };
  W.env = { DISCORD_BOT_TOKEN: "made-up", ADMIN_IDS: "900000000000000001", INBOX_DB: { prepare: stmt, batch: async (p) => { for (const x of p) await x.run(); } },
    ACCOUNTS: { get: async (k, t) => (kv[k] == null ? null : t === "json" ? JSON.parse(kv[k]) : kv[k]), put: async (k, v) => { kv[k] = v; }, delete: async (k) => { delete kv[k]; }, list: async () => ({ keys: [], list_complete: true }) } };
  W.fetch = async (u, o = {}) => {
    u = String(u); const m = o.method || "GET", body = typeof o.body === "string" ? JSON.parse(o.body) : o.body, say = (code, j = {}) => { if (!code) throw new Error("no answer"); return new Response(JSON.stringify(j), { status: code, headers: code === 429 ? { "retry-after": "60" } : {} }); };
    if (/raw\.githubusercontent|maplefm\.gg|api\.github/.test(u)) { const f = Object.keys(W.files).find((x) => u.includes(x)); return f ? say(200, W.files[f]) : say(404); }
    if (/users\/@me\/channels$/.test(u)) return say(200, { id: "dm" + body.recipient_id });
    if (m === "POST" && /channels\/dm\w+\/messages$/.test(u)) { const c = typeof W.dm === "function" ? W.dm() : W.dm; if (c !== 429) sent.push({ to: "dm", who: u.split("/dm")[1].split("/")[0], body, code: c }); return say(c, c === 403 ? { code: 50007 } : c === 429 ? { retry_after: 60 } : { id: String(++id) }); }
    if (m === "POST") { sent.push({ to: /threads$/.test(u) ? "thread" : "ch", ch: u.split("/channels/")[1].split("/")[0], body, code: W.ch }); return say(W.ch, { id: String(++id), name: body.name }); }
    if (m === "PATCH") { sent.push({ to: "patch", ch: u.split("/channels/")[1], body, code: W.patch }); return say(W.patch); }
    if (/\/channels\/\w+$/.test(u)) return say(200, { available_tags: [{ id: "t1", name: "Etc" }, { id: "t2", name: "Sold" }] });
    return W.get ? W.get(u, say) : say(200, []);
  };
  globalThis.fetch = W.fetch; W.count = () => Object.fromEntries(db.prepare("SELECT kind || '|' || status AS k, n FROM msgcount").all().map((r) => [r.k, r.n]));
  W.msgs = () => sent.filter((x) => x.code >= 200 && x.code < 300); return W;
}

// ---------------------------------------------------------------- delivered means Discord took it
let w = world(); const E1 = { embeds: [{ title: "Made up" }] };
ok("taken: sent", await O.sendKept(w.env, "1", E1, "k1", "test") === "sent" && w.count()["test|sent"] === 1, w.count());
w = world(); w.dm = 429; ok("busy: kept, not sent", await O.sendKept(w.env, "1", E1, "k1", "test") === "waiting" && !w.count()["test|sent"], w.count());
await O.flushKept(w.env); ok("not tried again at once", w.sent.length === 0);
T += 700e3; w.dm = 200; const n1 = await O.flushKept(w.env); ok("ten minutes later it goes out, once", n1 === 1 && w.msgs().length === 1 && (T += 9000e3) && await O.flushKept(w.env) === 0 && w.msgs().length === 1, w.sent);
w = world(); w.dm = 429; await O.sendKept(w.env, "1", E1, "k1", "test"); for (let i = 0; i < 40; i++) { T += 3600e3; await O.flushKept(w.env); }
ok("still refused after a day: given up, and counted as that", w.count()["test|gave up"] === 1 && !w.count()["test|sent"], w.count());
w = world(); w.dm = 0; const st0 = await O.sendKept(w.env, "1", E1, "k1", "test"), tried = w.sent.length; T += 9000e3; w.dm = 200; await O.flushKept(w.env);
ok("no answer: unclear, and never sent again later", st0 === "unclear" && w.sent.length === tried, [st0, w.sent.length]);
w = world(); w.dm = 403; ok("a closed door is said to be closed", await O.sendKept(w.env, "1", E1, "k1", "test") === "closed");
w = world(); w.dm = 429; await O.sendKept(w.env, "9", E1, "a1", "owner alert", { replace: true }); w.dm = 200; await O.sendKept(w.env, "9", { embeds: [{ title: "Newer" }] }, "a2", "owner alert", { replace: true }); T += 700e3; await O.flushKept(w.env);
ok("a newer alert takes the place of a waiting older one", w.msgs().length === 1 && w.msgs()[0].body.embeds[0].title === "Newer", w.msgs());

// ---------------------------------------------------------------- the owner's alerts
const chk = (n, d) => ({ name: n, ok: false, detail: d || "x" }), wd = (at, ...f) => ({ at, failing: f.map((n) => n + ": x"), checks: f.map((n) => chk(n)), repairs: [] });
const alerts = async (steps, more) => { const W = world({ "data/x": "" }); W.env.ACCOUNTS.get = ((g) => async (k, t) => (k === "wd:silent" ? (more || null) : g(k, t)))(W.env.ACCOUNTS.get); W.files["data/messages.json"] = { plain_alerts: true };
  for (const s of steps) { T = s.at * 1000 + 5000; W.files["watchdog.json"] = s; await I.watchdogAlert(W.env); } return W.msgs().map((x) => x.body.embeds[0]); };
let t0 = sec();
let a = await alerts([wd(t0), wd(t0 + 3600, "Fresh prices"), wd(t0 + 7200, "Fresh prices"), wd(t0 + 10800)]);
ok("one message when it breaks and one when it's over", a.length === 2 && /^⚠️/.test(a[0].title) && /^✅ Prices are updating again/.test(a[1].title), a.map((x) => x.title));
t0 += 90000; a = await alerts([wd(t0), wd(t0 + 3600, "Fresh prices"), wd(t0 + 7200, "Discord feeds")]);
ok("over is said to be over even with a small check still failing", a.length === 2 && /^✅/.test(a[1].title) && /morning report/.test(JSON.stringify(a[1].fields)), a);
t0 += 90000; a = await alerts([wd(t0), wd(t0 + 3600, "Discord feeds"), wd(t0 + 7200, "Discord feeds", "Search basics"), wd(t0 + 9000)]);
ok("small checks never wake anyone", a.length === 0, a.map((x) => x.title));
t0 += 90000; a = await alerts([wd(t0)].concat([1, 2, 3, 4, 5, 6, 7, 12].map((h) => wd(t0 + h * 3600, "Fresh prices"))));
ok("still broken: one reminder after four hours, not one an hour", a.length === 2 && /^⏰ Not fixed yet/.test(a[1].title), a.map((x) => x.title));
t0 += 90000; a = await alerts([wd(t0)].concat([1, 6, 7].map((h) => wd(t0 + h * 3600, ...(h < 7 ? ["Fresh prices"] : [])))), { told: 1, over: 1 });
ok("while the silence alert speaks, no reminder and no second all-clear", a.length === 1 && /^⚠️/.test(a[0].title), a.map((x) => x.title));
{ // a check without words of its own would read "Zenith listings isn't working". The two world checks come with a later change
  const { readFileSync } = await import("node:fs"), names = [...readFileSync(new URL("../tools/watchdog.py", import.meta.url), "utf8").matchAll(/^\s*(?:.*[ :])?check\("([^"]+)"/gm)].map((m) => m[1]).concat("Windia listings", "Zenith listings");
  const bare = [...new Set(names)].filter((n) => { const e = M.alertEmbeds(wd(t0, n), wd(t0 - 1)); return M.urgentChecks(wd(t0, n)).length && JSON.stringify(e).includes(n + " isn't working"); });
  ok("every urgent check has plain words of its own", names.length > 12 && !bare.length, bare);
  // the server's own two-hour check tells about these (PR 1073), so the hourly one must not tell it a second time
  ok("a world without listings isn't alerted twice: here it waits for the morning report", M.alertFor(wd(t0, "Zenith listings"), wd(t0 - 1)) === null && M.laterChecks(wd(t0, "Zenith listings")).length === 1);
}
ok("no message tells the owner to ask an assistant", !/claude|chatgpt|\bAI\b/i.test(JSON.stringify(M.alertEmbeds(wd(t0, "Fresh prices", "Main site", "Accounts backup"), wd(t0 - 1)))));

// ---------------------------------------------------------------- the morning report
const day = { visitors: 1200, returning: 700, fresh: 500, signedIn: 20, dl: 4, earn: 60, bang: 472, dprice: 1, src: { google: 600, direct: 400 } };
const rep = M.morningReport({ day: "2026-12-22", last: "Tue", y: day, p: { ...day, visitors: 1000 }, w: { ...day, visitors: 1500 }, sy: {}, sp: {}, site: { checked: sec() - 600, down: [], fresh: sec() - 300, alerts: 1 }, urgent: [], later: [], fixed: [] });
const R = JSON.stringify(rep); ok("visitors with both comparisons, right ones", /1,200/.test(R) && /up 20% on the day before/.test(R) && /down 20% on last Tue/.test(R), rep);
ok("whether the site works and how old the prices are, then visitors, and little else", /Working when last checked/.test(R) && /Newest prices: <t:\d+:t>/.test(R) && /now over/.test(R) && !/google|Price checks|most viewed/i.test(R) && R.length < 900, rep);
{ const quiet = JSON.stringify(M.morningReport({ day: "2026-12-22", last: "Tue", y: { ...day, dl: 90, bang: 500 }, w: { ...day, dl: 30 }, site: {}, urgent: [], later: [] }));
  ok("a big change is named, a small one isn't", /FM Watcher downloads\*\* 90, up 200% on last Tue/.test(quiet) && !/Price checks in stream chat/.test(quiet), quiet);
  ok("checks that never reported aren't called fine", /this is unknown/.test(quiet) && /couldn't be read/.test(quiet) && !/Working when/.test(quiet), quiet); }
{ const more = JSON.stringify(M.morningMore(day, day, { views: 5000, finds: 900, opens: Array.from({ length: 8 }, (_, i) => ({ i: "Item " + i, n: 80 - i })) })); ok("searches, sources and most viewed went to the admin page", /900/.test(more) && /google/.test(more) && /Item 2/.test(more), more); }
ok("nothing wrong: it says so first", /Nothing needs you/.test(rep.title));
ok("a broken check comes first and is counted", /One thing needs you/.test(M.morningReport({ day: "2026-12-22", last: "Tue", y: day, urgent: ["Fresh prices"], later: [], fixed: [] }).title));

ok("a small check is never called something that needs the owner", ((x) => /Nothing urgent/.test(x.title) && /When you have time/.test(x.description) && !/Needs you/.test(x.description))(M.morningReport({ day: "2026-12-22", last: "Tue", y: day, urgent: [], later: ["Scanner health: x"], fixed: [] })));

// ---------------------------------------------------------------- the supporter thank-you
const yes = { role: true, mega: true, ign: true, failed: [] }, no = { role: false, mega: false, ign: false, failed: ["Tiger", "Mega Deals"] };
let tx = M.thanksText(2, true, {}, no); ok("roles Discord refused aren't called on", !/roles are on now/i.test(tx) && tx.indexOf("Mega Deals") > tx.indexOf("Still to come") && tx.indexOf("Tiger role") > tx.indexOf("Still to come"), tx);
tx = M.thanksText(2, true, {}, yes); ok("roles Discord gave are", tx.indexOf("Tiger role") < tx.indexOf("Still to come") && (tx.match(/Mega Deals/g) || []).length === 1 && tx.indexOf("Mega Deals") < tx.indexOf("Still to come"), tx);
ok("a perk nothing delivers is never promised to someone new", !/market close|announcements/.test(M.thanksText(4, true, {}, yes)), M.thanksText(4, true, {}, yes));
ok("but the owner is told it may be owed", /Not built yet/.test(M.ownerLines(3, {}, yes, "sent").join("\n")) && /announcements/.test(M.ownerLines(3, {}, yes, "sent").join("\n")));
for (const [how, want] of [["sent", /reached them/], ["waiting", /hasn't reached/], ["closed", /couldn't be delivered/], ["unclear", /didn't confirm/], ["refused", /didn't reach/]]) ok("the owner reads the truth: " + how, want.test(M.ownerLines(0, {}, yes, how)[0]) && (how === "sent" || !/^The thank-you reached/.test(M.ownerLines(0, {}, yes, how)[0])));

w = world(); w.env.KOFI_TOKEN = "made-up-token"; const pay = (o) => I.kofi(new Request("https://api.test/kofi", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ verification_token: "made-up-token", amount: "15", message_id: "m1", from_name: "Someone Made Up", ...o }) }), w.env);
await pay({ currency: "EUR" }); await pay({ currency: "EUR" }); ok("a payment in another currency reaches the owner, once, and isn't counted", w.msgs().length === 1 && /EUR/.test(w.msgs()[0].body.embeds[0].title) && !Object.keys(w.kv).some((k) => /^kofi-log/.test(k)), [w.msgs(), Object.keys(w.kv)]);

// ---------------------------------------------------------------- the grouped selling post
const IDS = { at: 1, roles: { Windia: "RW", Zenith: "RZ", Both: "RB", mega: {} }, Windia: { selling: K.SELL_FORUM, mega: "MW", talk: "TW", feed: "FW" }, Zenith: { selling: "SZ", mega: "MZ", talk: "TZ", feed: "FZ" } };
let NAMES = Array.from({ length: 12 }, (_, i) => "Item " + i), me = { id: "111", name: "Seller", ign: "Sellerguy", discordCreated: 1 };
const ctx = { whoami: async () => me, isAdmin: () => false, overLimit: () => false, rows: NAMES.map((item) => ({ item, typ: 1000 })), rowsFor: async () => [], findRows: () => [], abbr: {}, splitRoll: () => null };
const call = async (W, p, body) => { const u = new URL("https://api.test" + p); return (await K.marketRoute(new Request(u, { method: "POST", body: JSON.stringify(body || {}), headers: { "Content-Type": "application/json" } }), W.env, u, p, ctx)).json(); };
const market = (on) => { const W = world({ "worlds:ids": JSON.stringify(IDS) }); W.files["data/messages.json"] = { group_selling: on }; T += 3600e3; return W; };
const list = (W, i, more) => call(W, "/market", { item: NAMES[i], price: 1000000 + i * 1000, ign: "Sellerguy", world: "Windia", ...more });
const run = async (W) => { T += 300e3; return K.marketSync(W.env, ctx); }, threads = (W) => W.msgs().filter((x) => x.to === "thread" && [K.SELL_FORUM, "SZ"].includes(x.ch));
w = market(false); for (let i = 0; i < 4; i++) await list(w, i); ok("switched off: a post for each, at once, as today", threads(w).length === 4, threads(w).length);
w = market(true); await list(w, 0); await list(w, 1, { qty: 3 }); await run(w); ok("one or two items still get their own post", threads(w).length === 2 && /^WTS Item 0/.test(threads(w)[0].body.name), threads(w).map((x) => x.body.name));
w = market(true); const L = []; for (let i = 0; i < 6; i++) L.push((await list(w, i, i === 2 ? { qty: 5, stats: "+5 ATT" } : {})).listing); await list(w, 7, { world: "Zenith" }); await run(w);
let th = threads(w).filter((x) => x.ch === K.SELL_FORUM), D = th[0] && th[0].body.message.embeds[0].description;
ok("six items: one post, every item on its own line with its price and link", th.length === 1 && D.split("\n").filter((x) => /^\[Item/.test(x)).length === 6 && L.every((l) => D.includes(l.id)) && /1\.005M|1,005,000|1M/.test(D), th.map((x) => x.body));
ok("amounts and stats stay with their item", /Item 2 \(\+5 ATT\)\]\([^)]*\) · 5 at \*\*[^*]+\*\* each/.test(D), D);
ok("the items are in the title, so a search finds them; the other world has its own post", /Item \d/.test(th[0].body.name) && threads(w).filter((x) => x.ch === "SZ").length === 1, threads(w).map((x) => [x.ch, x.body.name]));
let before = w.sent.length; await run(w); ok("nothing changed: nothing is sent", w.sent.length === before, w.sent.slice(before));
await call(w, "/market/" + L[0].id + "/edit", { price: 777000 }); await call(w, "/market/" + L[1].id + "/sold"); await call(w, "/market/" + L[3].id + "/delete"); before = w.sent.length; await run(w);
let up = w.sent.slice(before).filter((x) => x.to === "patch" && /messages/.test(x.ch)), U = up[0] && up[0].body.embeds[0].description;
ok("a new price, a sale and a removal change the same post", threads(w).filter((x) => x.ch === K.SELL_FORUM).length === 1 && up.length === 1 && /777/.test(U) && U.indexOf("no longer available") > U.indexOf("[Item 5") && U.indexOf("~~Item 1~~") > U.indexOf("no longer available") && !/Item 3/.test(U), U);
await list(w, 8); before = w.sent.length; await run(w); ok("a later item joins the shop's post", threads(w).filter((x) => x.ch === K.SELL_FORUM).length === 1 && /Item 8/.test(JSON.stringify(w.sent.slice(before))));
w.patch = 500; await call(w, "/market/" + L[4].id + "/sold"); await run(w); w.patch = 200; before = w.sent.length; await run(w); ok("Discord refused the change: tried again", /no longer available[^]*~~Item 4~~/.test(JSON.stringify(w.sent.slice(before))), w.sent.slice(before));
for (const l of w.db.prepare("SELECT id FROM market_listings WHERE status = 'active' AND shop = 1").all()) await call(w, "/market/" + l.id + "/cancel"); before = w.sent.length; await run(w);
ok("the last item goes: the post is closed", w.sent.slice(before).some((x) => x.to === "patch" && x.body.archived && x.body.locked), w.sent.slice(before));
w = market(true); w.ch = 0; for (let i = 0; i < 4; i++) await list(w, i); await run(w); const once = w.sent.filter((x) => x.to === "thread").length; await run(w); await run(w); ok("no clear answer to the new post: never a second one", once === 1 && w.sent.filter((x) => x.to === "thread").length === 1, w.sent.length);
w = market(true); w.ch = 403; for (let i = 0; i < 4; i++) await list(w, i); await run(w); w.ch = 200; await run(w); ok("a refused one is tried again", threads(w).length === 1, threads(w).length);
const big = Array.from({ length: 80 }, (_, i) => ({ id: "x" + i, item: "A Long Item Name Number " + i, stats: "STR 3 · LUK 8", qty: 2, price: 1e6 + i, status: "active", seller_name: "S", ign: "Sellerguy" }));
const f = { shown: (x) => x, meso: String, url: (i) => "https://maplefm.gg/market.html?l=" + i, world: () => "Windia", sellerUrl: () => "https://maplefm.gg/market.html" }, em = S.shopEmbeds(big, f, sec());
ok("a huge shop stays inside Discord's limits and says how many more", em.every((x) => x.description.length <= 4096) && JSON.stringify(em).length < 6000 + 400 && /and \d+ more on maplefm\.gg/.test(em.at(-1).description), em.map((x) => x.description.length));

// ---------------------------------------------------------------- the member deal, and a refused public one
w = market(false); const x1 = await list(w, 0, { price: 100 }); w.db.prepare("UPDATE market_listings SET deal_sent = NULL").run(); w.ch = 429; const dctx = { rowsFor: async () => [{ item: "Item 0", typ: 900000 }] };
await K.dealAlerts(w.env, dctx); w.ch = 200; w.sent.length = 0; const dr = await K.dealAlerts(w.env, dctx); ok("a member's deal Discord was too busy for goes out on the next run", dr.posted === 1 && w.msgs().some((x) => x.ch === "MW"), [dr, w.sent]);
w.sent.length = 0; await K.dealAlerts(w.env, dctx); ok("and only once", w.sent.length === 0);

// ---------------------------------------------------------------- are the automatic posts arriving
const snow = (t) => String((BigInt(Math.floor(t * 1000)) - 1420070400000n) << 22n), post = (age, e) => ({ id: snow(sec() - age), author: { bot: true }, embeds: [e] }), fine = () => ({ feed: { Windia: [post(3600, { title: "Windia deals", description: "a", url: "https://maplefm.gg/?w=windia" })], Zenith: [post(3600, { title: "Zenith deals", description: "b", url: "https://maplefm.gg/?w=zenith" })] }, mega: { Windia: [post(60, {})], Zenith: [post(60, {})] } });
ok("all in order: nothing to say", F.feedFaults(fine(), sec()).length === 0, F.feedFaults(fine(), sec()));
for (const [n, g, re] of [["a silent channel", (c) => { c.feed.Zenith = [post(40 * 3600, { title: "x" })]; }, /Zenith market-feed has had no automatic post for 40 hours/], ["the same post twice", (c) => c.feed.Windia.push(post(7200, { title: "Windia deals", description: "a", url: "https://maplefm.gg/?w=windia" })), /1 post twice/],
  ["a Zenith post in Windia's channel", (c) => c.feed.Windia.push(post(60, { title: "Deal", description: "z", url: "https://maplefm.gg/?q=x&w=zenith&ref=a" })), /from the other world/]]) { const c = fine(); g(c); ok("named: " + n, F.feedFaults(c, sec()).some((x) => re.test(x)), F.feedFaults(c, sec())); }
ok("a person's message isn't an automatic post", F.feedFaults({ feed: { Windia: [{ id: snow(sec()), author: {}, content: "hi" }] }, mega: {} }, sec()).length === 1);
w = world(); w.get = (u, say) => say(503); const fc = await F.feedCheck(w.env, "G", IDS, sec()); ok("Discord down: noted, not called a fault", fc.faults.length === 0 && /not read/.test(fc.error), fc);
ok("it only ever reads", w.sent.length === 0);

// ---------------------------------------------------------------- planted faults
if (!process.env.SRC) for (const [n, file, x, y, want] of [
  ["busy is called sent", "outbox.js", 'let status = r.status;', 'let status = r.status === "later" ? "sent" : r.status;', "busy: kept, not sent"],
  ["unclear is kept and sent again", "outbox.js", 'if (status === "later") {', 'if (status === "later" || status === "unclear") {', "no answer: unclear"],
  ["a reminder every hour", "messages.js", "!prev.reminded && ", "", "one reminder after four hours"],
  ["the all-clear waits for every small check", "messages.js", 'if (was.length && !now.length) return "over";', 'if (was.length && !(wd.failing || []).length) return "over";', "over is said to be over"],
  ["undelivered perks are promised", "messages.js", "else out.missing.push(text);", "else out.now.push(text);", "a perk nothing delivers"],
  ["every item its own post again", "shoppost.js", "waiting + recentSingles > SINGLES", "waiting + recentSingles > 999", "six items: one post"],
  ["a new post for every change", "shoppost.js", "} else if (shop.sig !== sig) {", "} else if (false) {", "change the same post"],
  ["an unclear new post is made again", "shoppost.js", "if (!r.code || r.code >= 500) for", "if (false) for", "never a second one"],
  ["a busy member deal is written off", "market.js", "if (x.status !== 429) await run", "await run", "goes out on the next run"],
  ["doubles aren't noticed", "feedcheck.js", "if (seen.has(f)) twice++;", "", "the same post twice"]]) {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), "dn-")); fs.cpSync(path.join(HERE, "../worker/src"), d, { recursive: true }); const p = path.join(d, file), src = fs.readFileSync(p, "utf8");
  if (src.split(x).length !== 2) { ok("planted fault caught: " + n, false, "could not be planted"); continue; }
  fs.writeFileSync(p, src.replace(x, y)); fs.writeFileSync(path.join(d, "package.json"), '{"type":"module"}');
  const r = spawnSync(process.execPath, [fileURLToPath(import.meta.url)], { env: { ...process.env, SRC: d }, encoding: "utf8" });
  ok("planted fault caught: " + n, r.stdout.split("\n").some((l) => l.startsWith("FAIL") && l.includes(want)) && /checks ran/.test(r.stdout), r.stdout.split("\n").filter((l) => /^FAIL/.test(l)).join(" / ").slice(0, 300) + r.stderr.slice(-300)); fs.rmSync(d, { recursive: true });
}
console.log((fails ? fails + " failed" : "all passed") + ", checks ran"); process.exit(fails ? 1 : 0);

// Named regression test for the silent-watchdog alert, made-up answers only.
//   node --experimental-sqlite tests/silent-alert.mjs [REPO_ROOT]      exit 0 only if every case holds
import { DatabaseSync } from "node:sqlite"; import { pathToFileURL } from "node:url"; import path from "node:path";
const W = (await import(pathToFileURL(path.resolve(process.argv[2] || new URL("..", import.meta.url).pathname) + "/worker/src/index.js"))).default;
const real = Date.now.bind(Date), O = "111111111111111111", H = 36e5; let off = 0, fails = 0; Date.now = () => real() + off;
async function world() {
  const kv = new Map([["acct:" + O, JSON.stringify({ id: O, name: "Owner", watchers: [] })], ["wd:admins", JSON.stringify([O])]]), dms = [], sq = new DatabaseSync(":memory:"); let writes = 0, kept = 0;
  const KV = { get: async (k, t) => { const v = kv.get(k); return v == null ? null : (t === "json" || (t && t.type === "json")) ? JSON.parse(v) : v; }, put: async (k, v) => { if (k.startsWith("wd:")) writes++; kv.set(k, String(v)); }, delete: async (k) => { kv.delete(k); }, list: async (o) => ({ keys: [...kv.keys()].filter((k) => k.startsWith((o && o.prefix) || "")).map((name) => ({ name })), list_complete: true }) };
  const mk = (s, a) => ({ run: async () => { sq.prepare(s).run(...a); return { meta: {} }; }, all: async () => ({ results: sq.prepare(s).all(...a) }), first: async () => sq.prepare(s).get(...a) || null, bind: (...b) => mk(s, b) });
  const DB = { prepare: (s) => { if (/^INSERT INTO ownerfeed/.test(s)) kept++; return mk(s, []); }, batch: async (l) => Promise.all(l.map((x) => x.run())), exec: async (s) => sq.exec(s) };
  const w = { wd: null, sig: null, down: false, dmDown: "", onlyMsg: false, onlyFor: "", to: [], dms, writes: () => writes, kv, rows: () => kept };
  globalThis.fetch = async (u, o) => { u = String(u && u.url || u);
    if (u.includes("raw.githubusercontent.com") && w.down) throw new Error("no route");
    if (u.includes("watchdog.json")) return w.noCheck ? new Response("", { status: 503 }) : new Response(JSON.stringify(w.wd)); if (u.includes("live.sig")) return new Response(JSON.stringify(w.live));
    if (u.includes("summary-public.json")) { if ((o && o.headers || {}).Range !== "bytes=0-1023") w.whole = true; return new Response(JSON.stringify({ v: 1, ...w.sig, rows: [] }).slice(0, 1024), { status: 206 }); }
    const isMsg = /channels\/c\d+\/messages$/.test(u), who = u.endsWith("/users/@me/channels") ? JSON.parse(o.body).recipient_id : (/channels\/c(\d*)\/messages$/.exec(u) || [])[1];
    // onlyMsg: the DM channel opens and the message itself is refused. onlyFor: only this owner's DMs fail
    if (w.dmDown && u.includes("discord.test") && (!w.onlyMsg || isMsg) && (!w.onlyFor || who === w.onlyFor)) { w.tries = (w.tries || 0) + 1; if (w.dmDown === "throws") throw new Error("no route"); return new Response("{}", { status: w.dmDown }); }
    if (u.endsWith("/users/@me/channels")) return new Response(JSON.stringify({ id: "c" + who })); if (isMsg) { w.to.push(who); dms.push(...JSON.parse(o.body).embeds.map((e) => e.title)); return new Response("{}"); }
    return new Response("{}", { status: 404 }); };
  const env = { SITE: "https://maplefm.gg", ACCOUNTS: KV, INBOX_DB: DB, ADMIN_IDS: O, SESSION_SECRET: "t", DISCORD_BOT_TOKEN: "t", DISCORD_API: "https://discord.test" };
  w.tick = async () => { const p = []; await W.scheduled({ cron: "*/5 * * * *" }, env, { waitUntil: (x) => p.push(x) }); await Promise.allSettled(p); };
  w.scans = () => { w.live = { at: Date.now() }; }; w.pump = (quiet) => { w.sig = { at: Date.now() }; if (quiet !== true) w.scans(); }; w.check = () => { w.wd = { at: Math.floor(Date.now() / 1000), failing: [], repairs: [], checks: [{}] }; };
  w.run = async (hours, each) => { for (let i = 0; i < hours * 4; i++) { off += H / 4; each && each(i); await w.tick(); } };
  w.pump(); w.check(); await w.tick(); return w;
}
const silent = (w) => w.dms.filter((t) => /silent/.test(t)).length, over = (w) => w.dms.filter((t) => /updating again/.test(t)).length;
const is = (n, ok, x) => { console.log((ok ? "ok   " : "FAIL ") + n, x === undefined ? "" : "| " + x); if (!ok) fails++; };
let w = await world(), b = w.writes(); await w.run(48, (i) => { w.pump(); if (i % 19 === 0) w.check(); }); is("48 healthy hours with the watchdog's file up to 4.75 hours old: no DM", w.dms.length === 0, w.dms.length);
w = await world(); await w.run(1.75); is("prices 1 h 45 min old: no DM yet", silent(w) === 0);
await w.run(1); is("everything stopped for over 2 hours: one DM", silent(w) === 1, silent(w));
await w.run(48); is("still stopped two days later: one reminder a day", silent(w) === 3, silent(w));
w.pump(); w.check(); await w.tick(); await w.tick(); is("running again: one all-clear", over(w) === 1, over(w));
w = await world(); await w.run(12, () => w.pump()); is("only the watchdog stopped, prices fine: one DM after 6 hours", silent(w) === 1, silent(w));
w = await world(); await w.run(5, (i) => { w.pump(true); if (i % 4 === 0) w.check(); }); is("scanners quiet for 5 hours while the board keeps rebuilding: no DM", w.dms.length === 0, w.dms.length);
is("only the start of the board file is downloaded", !w.whole);
w = await world(); w.down = true; await w.run(1.5); is("GitHub unreachable for 90 minutes: no DM yet", silent(w) === 0); await w.run(1.5); is("GitHub unreachable for 3 hours: one DM", silent(w) === 1, silent(w));
w.down = false; w.pump(); w.check(); await w.tick(); is("GitHub back: one all-clear", over(w) === 1, over(w));
w = await world(); w.down = true; await w.run(0.5); w.down = false; await w.run(3, () => { w.pump(); w.check(); }); is("a short GitHub blip: no DM", w.dms.length === 0, w.dms.join());
for (const onlyMsg of [false, true]) for (const how of [500, 429, "throws"]) {
  w = await world(); w.onlyMsg = onlyMsg; w.dmDown = how; await w.run(6); is(`Discord refuses ${onlyMsg ? "only the message" : "every call"} (${how}): nothing counted as sent, tried again half-hourly`, silent(w) === 0 && w.tries >= 6 && w.tries <= 10, w.tries);
  is("  and kept once in the owner's list, not once per try", w.rows() === 1, w.rows());
  w.dmDown = ""; await w.run(1); is("  Discord back: the DM arrives, once", silent(w) === 1, silent(w));
  w.dmDown = how; w.tries = 0; w.pump(); w.check(); await w.tick(); await w.run(2, () => { w.pump(); w.check(); }); const n = w.tries; w.dmDown = ""; await w.run(1, () => { w.pump(); w.check(); }); is("  a refused all-clear is sent later, once", over(w) === 1 && n >= 3 && n <= 6, over(w) + " after " + n);
}
w = await world(); await w.run(3); w.dmDown = 500; w.pump(); w.check(); await w.tick(); await w.run(3); w.dmDown = ""; await w.run(1); is("silent again before the all-clear got through: told as a new silence", silent(w) === 2 && over(w) === 0, w.dms.join());
w = await world(); w.dmDown = 500; await w.run(4); w.dmDown = ""; await w.run(1, () => { w.pump(); w.check(); }); is("never told and over by itself: no lone all-clear", w.dms.length === 0, w.dms.join());
w = await world(); await w.run(8, () => w.pump()); w.noCheck = true; await w.run(1, () => w.pump()); is("the watchdog stopped and its file can't be read either: no all-clear", silent(w) === 1 && over(w) === 0, w.dms.join());
w.noCheck = false; await w.run(1, () => w.pump()); is("  read again, still the old one: still none, and no second warning", silent(w) === 1 && over(w) === 0, w.dms.join());
w.check(); await w.tick(); is("  a new one: one all-clear", over(w) === 1, w.dms.join());
w = await world(); w.noCheck = true; await w.run(5, () => w.pump()); is("only the watchdog's file can't be read, for 5 hours: no DM yet", w.dms.length === 0, w.dms.join()); await w.run(2, () => w.pump()); is("  for over 6 hours: told once", silent(w) === 1, w.dms.join());
const P = "222222222222222222", told = (w) => !!(JSON.parse(w.kv.get("wd:silent") || "{}").told);
for (const onlyMsg of [false, true]) {
  w = await world(); w.kv.set("wd:admins", JSON.stringify([O, P])); w.onlyFor = O; w.onlyMsg = onlyMsg; w.dmDown = "throws"; await w.run(6);
  is(`two owners, the first one's ${onlyMsg ? "message" : "channel"} throws: the second is told once, nothing repeated`, w.to.join() === P && w.tries === 1 && told(w), w.to.length + " sent, " + w.tries + " refused");
}
w = await world(); w.kv.set("feed:quiet", '{"alert":true}'); await w.run(2.5); is("muted: settled at the first check", told(w));
w = await world(); w.kv.set("feed:quiet", '{"alert":true}'); await w.run(6); is("the owner muted site problems: no DM and no endless retries", w.dms.length === 0 && w.rows() <= 1, w.rows());
console.log(fails ? fails + " failed" : "all passed"); process.exit(fails ? 1 : 0);

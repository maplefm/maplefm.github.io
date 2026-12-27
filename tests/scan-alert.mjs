// The owner's messages from the private scan check (worker/src/scanalert.js), and the hourly test scan at the server: stored like a
// player's and in no list, count or deal. In-memory storage, made-up data, no live address.
// node --experimental-sqlite tests/scan-alert.mjs
import { DatabaseSync } from "node:sqlite"; import { execFileSync } from "node:child_process"; import { fileURLToPath } from "node:url"; import path from "node:path";
const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
let fails = 0; const ok = (n, c, x) => { console.log((c ? "ok   " : "FAIL ") + n + (c ? "" : " | " + JSON.stringify(x))); if (!c) fails++; };
const { scanAlert, STEP_WORDS } = await import(path.join(ROOT, "worker/src/scanalert.js"));
const T0 = 1798000000, NAMES = ["Windia", "Zenith"].flatMap((w) => ["FM Watcher scans", "browser scans", "stream reads", "player prices"].map((n) => w + " " + n)).concat("Scan uploads");
// bad: the steps that fail; unknown: that failed and can't be judged now; dark: that the report says nothing of. The others were seen working
const rep = (at, bad = {}, unknown = {}, ended = [], dark = {}) => ({ at, ended, lines: NAMES.map((name) => { const why = bad[name] || [], held = unknown[name] || [];
  return { name, state: why.length ? "bad" : held.length ? "unknown" : "ok", why, held, fine: Object.keys(STEP_WORDS).filter((x) => !why.concat(held, dark[name] || []).includes(x)) }; }) });
function owner() {
  const kv = new Map(), sent = []; const o = { sent, kv, up: true, tries: 0, wd: { checks: [] }, reads: 0,
    env: { ACCOUNTS: { get: async (k) => (kv.has(k) ? JSON.parse(kv.get(k)) : null), put: async (k, v) => { kv.set(k, v); }, delete: async (k) => { kv.delete(k); } } },
    async go(report, now) { const n = sent.length; await scanAlert(o.env, { report: async () => { if (report === "error") throw new Error("made-up"); return report; }, wd: async () => { o.reads++; return o.wd; }, tell: async (e) => { o.tries++; if (o.broken) throw new Error("made-up"); if (!o.up) return false; sent.push(e); return true; }, now }); return sent.slice(n); } };
  return o;
}
const text = (l) => l.map((e) => e.title + " / " + e.description).join(" || "), A = "Zenith FM Watcher scans", B = "Windia player prices", C = "Zenith player prices", H = 1800;
let o = owner(), m;
ok("no report was ever made: nothing is said or kept", !(await o.go(null, T0)).length && !(await o.go("error", T0)).length && !o.kv.size);
ok("switched off: nothing", !(await o.go({ at: T0, off: true }, T0)).length && !o.kv.size);
ok("all well: nothing", !(await o.go(rep(T0), T0 + 60)).length);
m = await o.go(rep(T0 + H, { [A]: ["door"] }), T0 + H + 60); ok("a failure: one message that names the world, the tool and what is wrong", m.length === 1 && m[0].description === "**" + A + "**: " + STEP_WORDS.door, m);
ok("told once", !(await o.go(rep(T0 + H, { [A]: ["door"] }), T0 + H + 360)).length && !(await o.go(rep(T0 + 2 * H, { [A]: ["door"] }), T0 + 2 * H + 60)).length);
m = await o.go(rep(T0 + 3 * H, { [A]: ["door"], [B]: ["public"] }), T0 + 3 * H + 60); ok("a second failure while the first goes on: its own message, at once", m.length === 1 && m[0].description.includes(B) && !m[0].description.includes(A), m);
m = await o.go(rep(T0 + 4 * H, { [A]: ["door", "lost"], [B]: ["public"] }), T0 + 4 * H + 60); ok("another step of a line that is failing already: told too, only the new step", m.length === 1 && m[0].description.includes(STEP_WORDS.lost) && !m[0].description.includes(STEP_WORDS.door), m);
m = await o.go(rep(T0 + 5 * H, { [A]: ["door", "lost"] }, { [B]: ["public"] }), T0 + 5 * H + 60); ok("can't be told now: no all-clear", !m.length, m);
m = await o.go(rep(T0 + 6 * H, { [A]: ["door", "lost"] }), T0 + 6 * H + 60); ok("over: one message, with what is still open", m.length === 1 && m[0].title.endsWith("Fixed: " + B) && m[0].description.includes("Still open: " + A), m);
m = await o.go(rep(T0 + 7 * H, { [A]: ["lost"] }), T0 + 7 * H + 60); const n = await o.go(rep(T0 + 8 * H, { [A]: ["door", "lost"] }), T0 + 8 * H + 60); ok("a step that worked again and fails again is news", !m.length && n.length === 1 && n[0].description.includes(STEP_WORDS.door), [m, n]);
m = await o.go(rep(T0 + 9 * H), T0 + 9 * H + 60); ok("all over", m.length === 1 && !/Still open/.test(m[0].description), m);
// the report stops
m = await o.go(rep(T0 + 9 * H), T0 + 9 * H + 3 * 3600 + 60); ok("a report that stops: a message of its own", m.length === 1 && /scan check itself/.test(m[0].description), m);
ok("once", !(await o.go(null, T0 + 9 * H + 4 * 3600)).length && !(await o.go("error", T0 + 9 * H + 5 * 3600)).length);
m = await o.go(rep(T0 + 30 * H, { [C]: ["board"] }), T0 + 30 * H + 60); ok("and one when it is back, with a failure it brings", m.length === 2 && m[0].description.includes(C) && /Fixed: the scan check itself/.test(m[1].title) && m[1].description.includes("Still open: " + C), m);
o = owner(); await o.go(rep(T0), T0); m = await o.go(null, T0 + 2 * 3600); ok("a report that can't be read once or twice: nothing", !m.length); m = await o.go(null, T0 + 3 * 3600 + 60); ok("not readable for 3 hours: told", m.length === 1, m);
for (const x of ["Fresh prices", "Private archive"]) { o = owner(); await o.go(rep(T0), T0); o.wd = { checks: [{ name: x, ok: false, detail: "" }] }; m = await o.go(null, T0 + 4 * 3600); ok("not when another alarm tells it already: " + x, !m.length, m); o.wd = { checks: [] }; ok("but when that one ends and this doesn't", (await o.go(null, T0 + 5 * 3600)).length === 1); }
o = owner(); await o.go(rep(T0, { [A]: ["door"] }), T0); m = await o.go(null, T0 + 4 * 3600); ok("a report that stops while a failure is open: told, and the failure stays open", m.length === 1 && Object.keys(JSON.parse(o.kv.get("wd:scans")).open).length === 2, m);
// what others tell
o = owner(); await o.go(rep(T0), T0); o.wd = { checks: [{ name: "Price data", ok: false, detail: "Zenith prices are 66 min old" }] };
m = await o.go(rep(T0 + H, { [C]: ["board", "public"], [B]: ["board"] }), T0 + H); ok("old prices of a world are told once, by the alarm that has them; the other world's still come through", m.length === 1 && m[0].description.includes(B) && !m[0].description.includes(C), m);
o.wd = { checks: [] }; m = await o.go(rep(T0 + 2 * H, { [C]: ["board"], [B]: ["board"] }), T0 + 2 * H); ok("told here when that alarm is over and this isn't", m.length === 1 && m[0].description.includes(C), m);
const down = ["!price (api.maplefm.gg)", "Server-built board", "Player market"].map((name) => ({ name, ok: false, detail: "" }));
o = owner(); await o.go(rep(T0), T0); o.wd = { checks: down }; const four = Object.fromEntries(NAMES.filter((x) => /Watcher|browser/.test(x)).map((x) => [x, ["door"]])); ok("the whole server down: not told again here", !(await o.go(rep(T0 + H, four), T0 + H)).length);
o.wd = { checks: down.slice(1) }; m = await o.go(rep(T0 + 2 * H, four), T0 + 2 * H); ok("the server up and only scans refused: one message with the four lines", m.length === 1 && m[0].description.split("\n").length === 4, m);
// a message that doesn't get through
o = owner(); await o.go(rep(T0), T0); o.up = false; await o.go(rep(T0 + H, { [A]: ["door"] }), T0 + H); o.up = true; ok("not sent: tried again after half an hour, not every 5 minutes", !(await o.go(rep(T0 + H, { [A]: ["door"] }), T0 + H + 300)).length && (await o.go(rep(T0 + H, { [A]: ["door"] }), T0 + H + 1900)).length === 1);
o.up = false; await o.go(rep(T0 + 4 * H), T0 + 4 * H); o.up = true; ok("the same for the message that it is over", (await o.go(rep(T0 + 4 * H), T0 + 4 * H + 1900)).length === 1);
o = owner(); await o.go(rep(T0, { [A]: ["door"] }), T0); m = await o.go(rep(T0 + H, {}, {}, [{ id: ["Zenith", "watcher", "door"], name: A, until: T0 + H, seen: false }], { [A]: ["door"] }), T0 + H); ok("closed without being seen working: the title says so, not \"fixed\"", m.length === 1 && m[0].title === "Closed, not proven fixed: " + A && !/working again/i.test(text(m)), m);
o = owner(); await o.go(rep(T0, { [A]: ["lost"] }), T0); m = await o.go(rep(T0 + H), T0 + H); o = owner(); await o.go(rep(T0, { [A]: ["door"] }), T0); const n3 = await o.go(rep(T0 + H), T0 + H); ok("failed uploads that are over: says it proves nothing for one player, other ends don't", /doesn't prove it for each player/.test(text(m)) && !/each player/.test(text(n3)), [m, n3]);
// an end needs proof (thread 15's cases)
o = owner(); await o.go(rep(T0, { [C]: ["board"] }), T0); m = await o.go(rep(T0 + H, {}, {}, [], { [C]: ["board"] }), T0 + H); const again = await o.go(rep(T0 + 2 * H, { [C]: ["board"] }), T0 + 2 * H);
ok("the last report was lost while it still fails: no all-clear, no second warning", !m.length && !again.length, [m, again]); m = await o.go(rep(T0 + 3 * H), T0 + 3 * H); ok("then its real end is told", m.length === 1 && m[0].title.endsWith("Fixed: " + C), m);
o = owner(); await o.go(rep(T0, { [C]: ["board"] }), T0); for (let i = 1; i < 15 * 48; i += 24) m = await o.go(rep(T0 + i * H, {}, {}, [], { [C]: ["board"] }), T0 + i * H); ok("never heard of again: open for 15 days", !m.length && o.sent.length === 1, m);
m = await o.go(rep(T0 + 15 * 86400 + 2 * H, {}, {}, [], { [C]: ["board"] }), T0 + 15 * 86400 + 2 * H); ok("then closed, not called fixed", m.length === 1 && /not proven fixed/.test(m[0].title), m);
o = owner(); await o.go(rep(T0, { [A]: ["door", "lost"] }), T0); m = await o.go(rep(T0 + H, { [A]: ["door"] }, { [A]: ["lost"] }), T0 + H); const n2 = await o.go(rep(T0 + 2 * H, { [A]: ["door", "lost"] }), T0 + 2 * H); ok("a step that can't be judged beside one that fails: no second warning later", !m.length && !n2.length, [m, n2]);
m = await o.go(rep(T0 + 3 * H, {}, { [A]: ["lost"] }), T0 + 3 * H); ok("one step works, the other isn't known: the line isn't over", !m.length, m);
o = owner(); await o.go(rep(T0, { [A]: ["door"], [B]: ["public"] }), T0); m = await o.go(rep(T0 + H, {}, {}, [{ id: ["Windia", "players", "public"], name: B, until: T0 + H, seen: false }], { [B]: ["public"] }), T0 + H); ok("one fixed and one closed unproven: two messages", m.length === 2 && m[0].title.endsWith("Fixed: " + A) && m[1].title === "Closed, not proven fixed: " + B, m);
// the main feeds have their own alarm: an end here never sounds as if they were back
o = owner(); await o.go(rep(T0, { [C]: ["board"] }), T0); o.wd = { checks: [{ name: "Zenith listings", ok: false }, { name: "Windia listings", ok: true }] }; m = await o.go(rep(T0 + H), T0 + H);
ok("an end while Zenith's main feed is off: names the line, and says what is still open", m.length === 1 && m[0].title.endsWith("Fixed: " + C) && m[0].description.includes("Still open: Zenith's main scan feed.") && !/Windia/.test(text(m)), m);
o = owner(); await o.go(rep(T0, { [C]: ["board"] }), T0); o.wd = null; m = await o.go(rep(T0 + H), T0 + H); ok("the health file can't be read: says the feeds weren't checked", m.length === 1 && /couldn't be checked/.test(m[0].description), m);
o = owner(); await o.go(rep(T0, { [C]: ["board"], [A]: ["door"] }), T0); o.wd = { checks: [{ name: "Price data", ok: false, detail: "Zenith prices are 66 min old" }] }; await o.go(rep(T0 + H, { [A]: ["door"] }), T0 + H); m = await o.go(rep(T0 + 2 * H, { [C]: ["board"] }), T0 + 2 * H); ok("a line another alarm has told of never makes this one say fixed", m.every((e) => !e.title.includes(C)), m);
// storage, network and the health check's own silence
o = owner(); await o.go(rep(T0), T0); o.broken = true; o.tries = 0; for (let i = 1; i < 7; i++) await o.go(rep(T0 + H, { [A]: ["door"] }), T0 + H + i * 300); ok("a send that breaks off counts as not sent: one try in half an hour", o.tries === 1, o.tries); o.broken = false; m = await o.go(rep(T0 + H, { [A]: ["door"] }), T0 + H + 2200); ok("then it arrives, once", m.length === 1 && !(await o.go(rep(T0 + H, { [A]: ["door"] }), T0 + H + 2500)).length, m);
o = owner(); await o.go(rep(T0), T0); o.env.ACCOUNTS.put = async () => { throw new Error("made-up"); }; for (let i = 1; i < 7; i++) await o.go(rep(T0 + H, { [A]: ["door"] }), T0 + H + i * 300).catch(() => {}); ok("storage can't save: no message each 5 minutes", !o.sent.length, o.sent);
o = owner(); await o.go(rep(T0), T0); o.kv.set("wd:silent", JSON.stringify({ told: T0 + 7200 })); ok("everything stopped, and the owner was told: not told again", !(await o.go(rep(T0), T0 + 11000)).length); o.kv.delete("wd:silent"); ok("but told if only this stays silent", (await o.go(rep(T0), T0 + 14000)).length === 1);
o = owner(); await o.go(rep(T0, { [A]: ["door"] }), T0); ok("switched off with a failure open: silent, and forgotten", !(await o.go({ at: T0 + H, off: true }, T0 + H)).length && !o.kv.size);
ok("no message names a step by its short name", !/undefined|null/.test(text(o.sent)));

// ---- the test scan at the real server code
const db = new DatabaseSync(":memory:"); db.exec("CREATE TABLE posts (id INTEGER PRIMARY KEY AUTOINCREMENT, t INTEGER NOT NULL, msg TEXT NOT NULL)");
let full = false; const D1 = { prepare: (sql) => { const st = { a: [], bind: (...a) => { st.a = a; return st; }, all: async () => ({ results: db.prepare(sql).all(...st.a) }), first: async () => db.prepare(sql).get(...st.a) || null, run: async () => { if (full && /INSERT INTO posts/.test(sql)) throw new Error("made-up"); return { meta: { changes: db.prepare(sql).run(...st.a).changes } }; } }; return st; }, batch: async (l) => { const r = []; for (const s of l) r.push(await s.run()); return r; } };
const kv = new Map(), KV = { get: async (k, t) => { const v = kv.get(k); return v == null ? null : t === "json" || (t && t.type === "json") ? JSON.parse(v) : v; }, put: async (k, v) => { kv.set(k, String(v)); }, delete: async (k) => { kv.delete(k); }, list: async () => ({ keys: [], list_complete: true }), getWithMetadata: async (k) => ({ value: kv.get(k) ?? null, metadata: null }) };
globalThis.caches = { default: { match: async () => undefined, put: async () => {} } };
let report = null, health = { at: 1, checks: [], failing: [] }; const dms = [], asked = [];
globalThis.fetch = async (u, i) => { u = String((u && u.url) || u); asked.push(u.split("?")[0]);
  if (u.includes("scan-stages.json")) return report ? new Response(JSON.stringify(report)) : new Response("", { status: 404 }); if (u.includes("watchdog.json")) return new Response(JSON.stringify(health));
  if (u.endsWith("/users/@me/channels")) return new Response('{"id":"9"}'); if (u.endsWith("/channels/9/messages")) { dms.push(JSON.parse(i.body).embeds[0]); return new Response("{}"); } return new Response("[]", { status: 404 }); };
const W = (await import(path.join(ROOT, "worker/src/index.js"))).default, waits = [], ctx = { waitUntil: (p) => waits.push(Promise.resolve(p).catch(() => {})), passThroughOnException() {} };
const env = { INBOX_DB: D1, ACCOUNTS: KV, INBOX_PULL_KEY: "test-pull", SESSION_SECRET: "s", ARCHIVE_READ: "made-up", DISCORD_BOT_TOKEN: "made-up", ADMIN_IDS: "100000000000000001" };
const made = JSON.parse(execFileSync("python3", ["-c", "import sys,json,time;sys.path.insert(0," + JSON.stringify(path.join(ROOT, "tools")) + ")\nimport scantest\nn=time.time()-5\nprint(json.dumps([[t,b.decode()] for i,(t,w) in enumerate((t,w) for t in scantest.TOOLS for w in scantest.WORLDS) for b in scantest.upload('n%d'%i,w,'2026.12.3.1',n+i/100)]))"], { encoding: "utf8" }));
const send = (body, via) => W.fetch(new Request("https://api.maplefm.gg/inbox" + (via ? "?via=browser" : ""), { method: "POST", body, headers: { "Content-Type": "application/x-www-form-urlencoded", "CF-Connecting-IP": "203.0.113.7" } }), env, ctx);
const count = (t) => { try { return db.prepare("SELECT COUNT(*) n FROM " + t).get().n; } catch (e) { return 0; } };
const got = []; for (const [t, b] of made) { const r = await send(b, t === "browser"); got.push([r.status, (await r.json()).ok]); } await Promise.all(waits);
ok("the server takes every test scan and stores it", got.length === 8 && got.every(([s, x]) => s === 200 && x === true) && count("posts") === 8, got);
ok("with no block list to read: still not among the scanners seen, the scanner counts or the deals", !count("fast") && !count("seen") && !count("scanhr") && !count("rejlog"), ["fast", "seen", "scanhr", "rejlog"].map(count));
full = true; const r5 = await send(made[0][1]); full = false; await Promise.all(waits); ok("not stored: it is told, and the players' refusal counts stay as they are", r5.status === 503 && !count("rejlog") && ![...kv.keys()].some((k) => k.startsWith("inbox:rej")), r5.status);
const rows = db.prepare("SELECT t, msg FROM posts").all().map((r) => [new Date(r.t).toISOString(), r.msg]);
const st = JSON.parse(execFileSync("python3", ["-c", "import sys,json;sys.path.insert(0," + JSON.stringify(path.join(ROOT, "tools")) + ")\nimport inbox\ninbox.INBOX_KEY='x'\ninbox.STG.sent={'n0','n1','n2','n3'}\nprint(json.dumps(inbox.merge({'slots0_cleaned':1,'ids':{}},json.load(sys.stdin))))"], { input: JSON.stringify(rows), encoding: "utf8" }));
ok("the pump reads each back with its own tool and world, and keeps none", JSON.stringify(Object.keys(st.stages.test).sort().map((k) => st.stages.test[k].slice(0, 2))) === JSON.stringify([["watcher", "Windia"], ["watcher", "Zenith"], ["browser", "Windia"], ["browser", "Zenith"]]) && !Object.keys(st.ids).length, st.stages);
// the server's own timer, end to end
const now = Math.floor(Date.now() / 1000), tick = async () => { const n = dms.length; await W.scheduled({ cron: "*/5 * * * *" }, env, ctx); while (waits.length) await Promise.all(waits.splice(0)); return dms.slice(n).filter((e) => /Scanning:|ixed:/.test(e.title)); };
ok("on the server's timer, never switched on: nothing", !(await tick()).length);
report = rep(now - 60, { [A]: ["door"] }); let d = await tick(); ok("a failure in the report reaches the owner", d.length === 1 && d[0].description.includes(A), d);
report = rep(now - 30, { [A]: ["door"], [C]: ["board"] }); d = await tick(); ok("a second one too, while the first is open", d.length === 1 && d[0].description.includes(C) && !d[0].description.includes(A), d);
report = rep(now - 10); d = await tick(); ok("and the end of both", d.length === 1 && d[0].title.includes(A) && d[0].title.includes(C), d);
ok("no AI service is asked", !asked.some((u) => /anthropic|openai|claude|gemini/i.test(u)), asked);
console.log(fails + " failed"); process.exit(fails ? 1 : 0);

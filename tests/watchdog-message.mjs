// The watchdog's private message to the owner, start to end, with the server's own timer and a stand-in Discord. A check
// that can stay red for weeks (a source offline) sends one message, one when it is over, and never hides another's end.
// Made-up people only.   node --experimental-sqlite tests/watchdog-message.mjs [REPO_ROOT]   exit 0 only if every case holds
import { DatabaseSync } from "node:sqlite"; import { pathToFileURL } from "node:url"; import path from "node:path";
const ROOT = path.resolve(process.argv[2] || new URL("..", import.meta.url).pathname), M = await import(pathToFileURL(ROOT + "/worker/src/index.js"));
const F = "Weekly fact check", W = { bad: [false, "not checked: the wiki since Dec 23 (could not be reached)"], ok: [true, "every part checked (2)"] };
const real = Date.now; let T = Date.UTC(2026, 11, 29, 20, 0), fails = 0; Date.now = () => T;
globalThis.caches = { default: { match: async () => null, put: async () => {} } };
const OWNER = "100000000000000001", is = (n, ok, x) => { console.log((ok ? "ok   " : "FAIL ") + n + (x === undefined ? "" : " | " + x)); if (!ok) fails++; };
const sq = new DatabaseSync(":memory:");   // one for all cases: the server makes its table once per start
function rig() {
  try { sq.exec("DELETE FROM ownerfeed"); } catch {}
  const kv = new Map(), w = { dm: [], elsewhere: [], refuse: false, kv };
  const mk = (s, a) => ({ bind: (...b) => mk(s, b), all: async () => ({ results: sq.prepare(s).all(...a) }), run: async () => sq.prepare(s).run(...a), first: async () => sq.prepare(s).get(...a) || null });
  const env = { DISCORD_BOT_TOKEN: "made-up", DISCORD_API: "https://discord.invalid", ADMIN_IDS: OWNER, INBOX_DB: { prepare: (s) => mk(s, []) },
    ACCOUNTS: { get: async (k, t) => { const v = kv.get(k); return v == null ? null : t === "json" ? JSON.parse(v) : v; }, put: async (k, v) => void kv.set(k, String(v)), delete: async (k) => void kv.delete(k), list: async () => ({ keys: [], list_complete: true }) } };
  let wd = null;
  globalThis.fetch = async (u, o = {}) => { u = String(u);
    if (u.includes("/data/watchdog.json")) return new Response(JSON.stringify(wd));
    if (u.includes("/data/summary-public.json")) return new Response(JSON.stringify({ at: w.siteAt || T }));   // the site itself is up to date
    if (u.endsWith("/users/@me/channels")) return new Response(JSON.stringify({ id: "dm-" + JSON.parse(o.body).recipient_id }));
    if (u.startsWith("https://discord.invalid") && o.method === "POST") { if (w.refuse) return new Response("{}", { status: 503 }); (/\/channels\/dm-/.test(u) ? w.dm : w.elsewhere).push({ to: u.split("/")[4], e: (JSON.parse(o.body).embeds || [])[0] || {} }); return new Response("{}"); }
    return new Response("", { status: 404 }); };
  // one health check, then the server's own five-minute timer
  // like the real report, every check keeps its line once it has one; gone: lines that aren't in this report
  const lines = new Set([F, "Fresh prices", "Price board"]);
  w.check = async (failing, own = [], min = 60, blind = [], gone = []) => { T += min * 60e3; failing.concat(blind).filter((n) => !/, day \d+$/.test(n)).forEach((n) => lines.add(n)); const names = [...new Set([...lines, ...failing])].filter((n) => !gone.includes(n));
    wd = { at: Math.floor(T / 1000), ok: !failing.length, failing, repairs: [], checks: names.map((n) => ({ name: n, ok: !failing.includes(n), ...(own.includes(n) ? { alert: "own" } : {}), ...(blind.includes(n) ? { unknown: true } : {}), detail: n === F ? (failing.includes(n) ? W.bad[1] : W.ok[1]) : failing.includes(n) ? "updated 52 min ago" : "loads" })) };
    const n = w.dm.length, jobs = []; await (w.server || M).default.scheduled({ cron: "*/5 * * * *", scheduledTime: T }, env, { waitUntil: (p) => jobs.push(p) }); await Promise.allSettled(jobs); return w.dm.slice(n); };
  w.kept = () => { try { return sq.prepare("SELECT title, pinged FROM ownerfeed WHERE kind = 'alert' ORDER BY id").all(); } catch { return []; } };
  return w;
}
const text = (m) => JSON.stringify(m.e);
let w = rig(), r;
await w.check([]); r = await w.check([F]);
is("the warning goes out once, as a private message to the owner", r.length === 1 && r[0].to === "dm-" + OWNER, r.length);
is("it names the check, the source and since when", r[0] && text(r[0]).includes(F) && /the wiki since \w+ \d+/.test(text(r[0])), r[0] && r[0].e.fields[0].value);
is("nothing was posted in any channel", w.elsewhere.length === 0);
is("the owner's list keeps it, marked as accepted by Discord", w.kept().length === 1 && w.kept()[0].pinged === 1, JSON.stringify(w.kept()));
let n = 0; for (let i = 0; i < 24 * 14; i++) n += (await w.check([F])).length;
is("two weeks of the same outage, checked every hour: no second message", n === 0, n);
r = await w.check([]); is("the source is back: one message says so and names it", r.length === 1 && text(r[0]).includes("Back up") && text(r[0]).includes(F), r[0] && r[0].e.title);
is("  and that is all", (await w.check([])).length === 0);
// while the outage lasts, do other warnings still work?
w = rig(); await w.check([]); await w.check([F]); r = await w.check([F, "Fresh prices"]);
is("another problem during the outage is still told at once", r.length === 1 && text(r[0]).includes("Fresh prices"));
r = await w.check([F]);
is("  and so is its end, though the fact check is still red", r.length === 1 && /Fixed: Fresh prices/.test(r[0].e.title) && text(r[0]).includes(F), r[0] && r[0].e.title);
r = await w.check([]); is("  the fact check's own end comes later, once", r.length === 1 && text(r[0]).includes("Back up") && text(r[0]).includes(F));
w = rig(); await w.check([]); await w.check(["Fresh prices"]); await w.check(["Fresh prices", F]); r = await w.check(["Fresh prices"]);
is("the fact check's end is told while another problem goes on", r.length === 1 && /Fixed: Weekly fact check/.test(r[0].e.title) && text(r[0]).includes("Fresh prices"), r[0] && r[0].e.title);
w = rig(); await w.check([]); await w.check(["Price board", "Fresh prices"]); r = await w.check(["Fresh prices"]);
is("one of two ordinary problems over: still nothing until both are", r.length === 0, r.length);
w = rig(); await w.check([]); await w.check(["Accounts backup"]); r = await w.check(["Scheduled jobs"]);
is("an end is not announced as a failure when only a morning-list check is left", r.length === 1 && /Fixed: Accounts backup/.test(r[0].e.title), r[0] && r[0].e.title);
w = rig(); await w.check([]); w.refuse = true; await w.check([F]); await w.check([F]); w.refuse = false; r = await w.check([F]);
is("Discord refuses the message twice: it arrives on the next try", r.length === 1 && text(r[0]).includes(F), r.length);
is("  once", (await w.check([F])).length === 0); is("  and the owner's list holds it once", w.kept().length === 1, JSON.stringify(w.kept()));
w = rig(); await w.check([]); w.refuse = true; await w.check([F]); w.refuse = false; r = await w.check([]);
is("refused, and over before it got through: no lone all-clear", r.length === 0, r.length);
// problems that overlap
const titles = (r) => r.map((m) => m.e.title).join(" / ") || "nothing";
w = rig(); await w.check([]); await w.check(["Price board", F]); await w.check(["Price board", "Fresh prices", F]); await w.check(["Fresh prices", "Accounts backup", F]); r = await w.check(["Accounts backup", F]);
is("three ordinary problems overlap: no end message while one is left", r.length === 0, titles(r));
r = await w.check([F]); is("  then one, and it names all three", r.length === 1 && ["Price board", "Fresh prices", "Accounts backup"].every((x) => r[0].e.title.includes(x)) && text(r[0]).includes(F), titles(r));
r = await w.check([]); is("  the fact check's end names only the fact check", r.length === 1 && text(r[0]).includes(F) && !/Fresh prices|Accounts backup/.test(text(r[0])), titles(r));
w = rig(); await w.check([]); await w.check(["Fresh prices", "Price board"]); await w.check(["Price board"]); r = await w.check(["Fresh prices", "Price board"]);
is("a problem that comes back is told again, as before", r.length === 1 && /2 checks failing/.test(r[0].e.title), titles(r));
w = rig(); const own = ["Zenith player scans"]; await w.check([]); r = await w.check(own, own); await w.check([...own, "Fresh prices"], own); const a = await w.check(own, own), b = await w.check([], own);
is("a check the watchdog marks as its own kind: own start, own end, nothing held back", r.length === 1 && /Fixed: Fresh prices/.test(titles(a)) && a.length === 1 && b.length === 1 && text(b[0]).includes(own[0]), [r, a, b].map(titles).join(" | "));
w = rig(); const J = "Jobs still failing"; await w.check([]); r = await w.check([F, J]); await w.check([F, J, "Fresh prices"]); r = [r, await w.check([F, J]), await w.check([F]), await w.check([])];
is("a weekly job that stays red doesn't hide that prices are back; each end is told once", r.every((m) => m.length === 1) && r[1][0].e.title === "\u2705 Fixed: Fresh prices" && r[2][0].e.title === "\u2705 Fixed: " + J && text(r[3][0]).includes(F), r.map(titles).join(" | "));
// the server restarts, and waiting messages
const again = () => import(pathToFileURL(ROOT + "/worker/src/index.js") + "?start=" + Math.random());
w = rig(); await w.check([]); w.refuse = true; await w.check(["Fresh prices"]); w.refuse = false; w.server = await again(); r = await w.check(["Fresh prices"]);
is("refused, then the server restarts: the message still arrives", r.length === 1 && text(r[0]).includes("Fresh prices"), titles(r));
w.server = await again(); is("  another restart sends nothing twice", (await w.check(["Fresh prices"])).length === 0);
w = rig(); await w.check([]); w.refuse = true; await w.check(["Fresh prices"]); r = JSON.parse(w.kv.get("wd:last")); w.refuse = false;
is("  while it waits, the morning summary reads the newest state", r.failing.join() === "Fresh prices" && (r.told || [0]).length === 0, JSON.stringify(r));
r = await w.check(["Accounts backup"]); is("a waiting message is worded from now, not from then", r.length === 1 && text(r[0]).includes("Accounts backup") && !text(r[0]).includes("Fresh prices"), titles(r));
w = rig(); await w.check([]); await w.check(["Fresh prices"]); w.refuse = true; await w.check([]); w.refuse = false; r = await w.check(["Fresh prices"]);
is("an end that was refused, and it broke again meanwhile: no late all-clear", r.length === 0, titles(r));
r = await w.check([]); is("  its real end is told", r.length === 1 && text(r[0]).includes("Fresh prices"), titles(r));
w = rig(); await w.check([]); w.refuse = true; await w.check(["Fresh prices"]); w.refuse = false; r = await w.check([], [], 5);
is("the retry waits half an hour", r.length === 0 && !!JSON.parse(w.kv.get("wd:last")).tried, titles(r));
// Zenith's shops have stopped: nothing may read as if everything were fine
const zenithOff = (kind = "world", over) => { const at = Math.floor(T / 1000); w.kv.set("wd:worlds", JSON.stringify({ at, seen: { Windia: { main: at + 86400 * 9, any: at }, Zenith: { main: at - 9000, any: 0 } }, inc: { Zenith: { n: 1, since: at - 9000, kind, tried: at, told: at, ...(over ? { over: at } : {}) } } })); };
w = rig(); await w.check([]); zenithOff(); await w.check(["Fresh prices", "Zenith listings"]); r = await w.check(["Zenith listings"]);
is("prices are back while Zenith is off: the end names Zenith as still open", r.length === 1 && /Fixed: Fresh prices/.test(r[0].e.title) && /Zenith/.test(JSON.stringify(r[0].e.fields)), titles(r));
w = rig(); await w.check([]); zenithOff(); await w.check(["Fresh prices"]); r = await w.check([]);
is("  also when the watchdog itself is all green", r.length === 1 && !/healthy|All checks/.test(text(r[0])) && /No Zenith shops/.test(text(r[0])), text(r[0] || { e: {} }).slice(0, 160));
w = rig(); await w.check([]); zenithOff(); w.siteAt = T - 3 * 3600e3; await w.check([]); w.siteAt = 0; r = await w.check([]);
is("  and when the whole site was silent and is back", r.some((m) => /updating again/.test(m.e.title) && /no Zenith shops/.test(m.e.description)) && !r.some((m) => /healthy/.test(m.e.title)), titles(r));
w = rig(); await w.check([]); zenithOff("unread"); await w.check(["Fresh prices"]); r = await w.check([]);
is("  when it can't be told whether Zenith's shops arrive, it says that and not more", r.length === 1 && /It can't be told whether Zenith shops/.test(text(r[0])) && !/no Zenith shops|healthy/i.test(text(r[0])), text(r[0] || { e: {} }).slice(0, 200));
w = rig(); await w.check([]); zenithOff("feed"); await w.check(["Fresh prices"]); r = await w.check([]);
is("  when only the main scanner has stopped there, it says that", r.length === 1 && /The main scanner sends no Zenith shops/.test(text(r[0])) && !/healthy/.test(text(r[0])), titles(r));
w = rig(); await w.check([]); await w.check(["Fresh prices", "Price board"]); zenithOff("world", true); w.refuse = true; r = JSON.parse(w.kv.get("wd:worlds")); r.inc.Zenith.tried = Math.floor(T / 1000) + 3600; r.seen.Zenith.main = Math.floor(T / 1000) + 3600; w.kv.set("wd:worlds", JSON.stringify(r)); w.refuse = false; r = await w.check([]);
is("  a world that is back, its own message still waiting, is not named as off", r.length === 1 && !/Zenith shops/.test(text(r[0])), text(r[0] || { e: {} }).slice(0, 200));
// a check that can't be read is not a check that is fine
w = rig(); await w.check([]); await w.check([F]); r = await w.check([], [], 60, [F]);
is("what was failing can't be read: no all-clear", r.length === 0, titles(r));
r = await w.check([F]); is("  read again and still failing: no second warning", r.length === 0, titles(r));
await w.check([], [], 60, [F]); r = await w.check([]); is("  read again and fine: one all-clear", r.length === 1 && text(r[0]).includes(F), titles(r));
w = rig(); await w.check([]); await w.check([F, "Fresh prices"]); r = await w.check([], [], 60, [F]);
is("prices are back while it can't be read: their end is told, nobody says all is healthy", r.length === 1 && /Fixed: Fresh prices$/.test(r[0].e.title) && /can't be read right now/.test(text(r[0])) && !/healthy|All checks/.test(text(r[0])), titles(r));
w = rig(); await w.check([]); await w.check(["Fresh prices", "Price board"]); r = await w.check([], [], 60, ["Fresh prices"]);
is("the same for two ordinary checks: no shared end while one can't be read", r.length === 0, titles(r));
r = await w.check([]); is("  then one, with both", r.length === 1 && ["Fresh prices", "Price board"].every((x) => text(r[0]).includes(x)), titles(r));
w = rig(); await w.check([]); await w.check([F]); w.refuse = true; await w.check([F, "Fresh prices"]); await w.check(["Fresh prices"], [], 60, [F]); w.refuse = false; r = await w.check(["Fresh prices"], [], 60, [F]);
is("unread while another message waits: that one arrives, without an end for it", r.length === 1 && /check failing/.test(r[0].e.title) && !/Back up/.test(text(r[0])), titles(r));
w = rig(); await w.check([]); r = await w.check([], [], 60, [F]); is("never failed and can't be read: nothing", r.length === 0, titles(r));
w = rig(); await w.check([]); await w.check(["Price board"], ["Price board"]); await w.check([], ["Price board"]); await w.check(["Price board", "Fresh prices"]); r = await w.check(["Price board"]);
is("a check that is no longer its own kind shares the end again", r.length === 0, titles(r));
// a line that isn't in the report at all shows nothing: not a fault that is over
const B = "Accounts backup", JF = "Jobs still failing";
for (const x of [B, JF]) {
  w = rig(); await w.check([]); await w.check([x]); r = await w.check([], [], 60, [], [x]);
  is(x + " was failing and its line is gone: no all-clear", r.length === 0, titles(r));
  r = await w.check([]); is("  it is back and fine: one all-clear", r.length === 1 && text(r[0]).includes(x) && /healthy|Fixed/.test(titles(r)), titles(r));
  is("  once", (await w.check([])).length === 0);
}
w = rig(); await w.check([]); await w.check([B]); await w.check([], [], 60, [], [B]); r = await w.check([B]);
is("the line comes back still failing: no second warning", r.length === 0, titles(r));
w = rig(); await w.check([]); await w.check([B, "Price board"]); r = await w.check([], [], 60, [], [B]);
is("another fault is over meanwhile: not called healthy", !/healthy/.test(titles(r)) && !/Fixed[^/]*Accounts backup/.test(titles(r)), titles(r));
w = rig(); await w.check([]); await w.check([B, "Price board", F]); r = await w.check([F], [], 60, [], [B]); r = r.concat(await w.check([], [], 60, [], [B]));
is("  the fact check's end names the missing one as still open", r.length === 1 && /Fixed: Weekly fact check/.test(titles(r)) && /Accounts backup.*isn't in the health check's report/.test(text(r[0])), titles(r));
w = rig(); await w.check([]); await w.check([B]); r = []; for (let i = 0; i < 24 * 5; i++) r = r.concat(await w.check([], [], 60, [], [B]));
is("a line that stays away: told once after 3 days as no longer checked, never as fixed", r.length === 1 && /No longer checked: Accounts backup/.test(titles(r)) && !/fixed:|healthy/i.test(titles(r)), titles(r));
r = await w.check([]); is("  and nothing more when it is back and fine", r.length === 0, titles(r));
w = rig(); await w.check([]); await w.check([B]); w.refuse = true; r = []; for (let i = 0; i < 80; i++) await w.check([], [], 60, [], [B]); w.refuse = false; for (let i = 0; i < 5; i++) r = r.concat(await w.check([], [], 60, [], [B]));
is("  also when Discord refuses it at first", r.length === 1 && /No longer checked/.test(titles(r)), titles(r));
w = rig(); await w.check([]); await w.check([B]); await w.check([B, B + ", day 2"]); r = await w.check([B, B + ", day 3"]);
is("the daily reminder of a missing backup still comes", r.length === 1 && text(r[0]).includes("day 3"), titles(r));
r = await w.check([], [], 60, [], [B]); is("  its line gone: no all-clear for the reminder either", r.length === 0, titles(r));
r = await w.check([]); is("  the backup is back: one all-clear", r.length === 1 && text(r[0]).includes(B), titles(r)); is("  once", (await w.check([])).length === 0);
console.log(fails ? fails + " did not hold" : "all held"); process.exit(fails ? 1 : 0);

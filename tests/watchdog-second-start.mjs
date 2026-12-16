// The Worker's second starter for the watchdog (prepared Dec 16 2026; not deployed). Made-up records and a stand-in
// for GitHub: nothing is started anywhere.  Run: node tests/watchdog-second-start.mjs
import { watchdogSecondStart } from "../worker/src/index.js";
const log = []; const ok = (n, c, note) => log.push((c ? "ok   " : "FAIL ") + n + (note !== undefined && c !== true ? " | " + String(JSON.stringify(note)).slice(0, 300) : ""));
const NOW = 1797400000;
function world({ wdAt, wdStatus = 200, token = "synthetic-token-not-real", gh = 204, last = null }) {
  const kv = new Map(); if (last) kv.set("wdstart:last", JSON.stringify(last)); const calls = [];
  const env = { GH_DISPATCH: token, ACCOUNTS: { async get(k, t) { const v = kv.get(k); return v == null ? null : t === "json" ? JSON.parse(v) : v; }, async put(k, v) { kv.set(k, v); } } };
  const fetcher = async (url, init = {}) => { calls.push({ url: String(url), method: init.method || "GET", auth: !!(init.headers && init.headers.Authorization), body: init.body || "" });
    if (String(url).includes("api.github.com")) { if (gh === "throw") throw new Error("network"); return new Response(null, { status: gh }); }
    if (wdStatus !== 200) return new Response("", { status: wdStatus });
    return new Response(wdAt === "garbage" ? "not json" : JSON.stringify({ at: wdAt, ok: true, failing: [] }), { status: 200 }); };
  return { env, fetcher, calls, kv, starts: () => calls.filter((c) => c.url.includes("api.github.com")) };
}
let w = world({ wdAt: NOW - 20 * 60 }); let r = await watchdogSecondStart(w.env, NOW, w.fetcher);
ok("a watchdog that ran 20 minutes ago: nothing is started", r.did === "nothing" && w.starts().length === 0, r);
w = world({ wdAt: NOW - 74 * 60 }); r = await watchdogSecondStart(w.env, NOW, w.fetcher);
ok("74 minutes: still nothing", r.did === "nothing" && w.starts().length === 0, r);
w = world({ wdAt: NOW - 76 * 60 }); r = await watchdogSecondStart(w.env, NOW, w.fetcher);
ok("76 minutes: the watchdog is started, once", r.did === "started" && w.starts().length === 1 && w.starts()[0].method === "POST" && /workflows\/watchdog\.yml\/dispatches$/.test(w.starts()[0].url) && w.starts()[0].auth, [r, w.starts()]);
ok("it starts the watchdog and nothing else", w.starts().every((c) => /watchdog\.yml/.test(c.url)) && JSON.parse(w.starts()[0].body).ref === "main" && Object.keys(JSON.parse(w.starts()[0].body)).length === 1);
ok("its record says what it did and never holds the token", JSON.parse(w.kv.get("wdstart:last")).did === "started" && !w.kv.get("wdstart:last").includes("synthetic-token"), w.kv.get("wdstart:last"));
r = await watchdogSecondStart(w.env, NOW + 5 * 60, w.fetcher);
ok("five minutes later, still stale: it does not start a second one", r.did === "nothing" && w.starts().length === 1, r);
r = await watchdogSecondStart(w.env, NOW + 31 * 60, w.fetcher);
ok("31 minutes later, still stale: it tries again, once", r.did === "started" && w.starts().length === 2, r);
w = world({ wdAt: NOW - 300 * 60, token: "" }); r = await watchdogSecondStart(w.env, NOW, w.fetcher);
ok("with no token it does nothing, calls nothing and writes nothing", r.did === "nothing" && /not set up/.test(r.why) && w.calls.length === 0 && w.kv.size === 0, r);
w = world({ wdAt: NOW - 300 * 60, wdStatus: 503 }); r = await watchdogSecondStart(w.env, NOW, w.fetcher);
ok("a record that cannot be fetched is not taken as a stopped watchdog: nothing is started", r.did === "nothing" && w.starts().length === 0, r);
w = world({ wdAt: "garbage" }); r = await watchdogSecondStart(w.env, NOW, w.fetcher);
ok("an unreadable record: nothing is started", r.did === "nothing" && w.starts().length === 0, r);
w = world({ wdAt: NOW - 120 * 60, gh: 403 }); r = await watchdogSecondStart(w.env, NOW, w.fetcher);
ok("GitHub refuses the start: recorded as failed with the status, and it may try again at the next timer", r.did === "failed" && r.status === 403 && JSON.parse(w.kv.get("wdstart:last")).did === "failed", r);
r = await watchdogSecondStart(w.env, NOW + 300, w.fetcher);
ok("a failed start does not hold back the next try", w.starts().length === 2, w.starts().length);
w = world({ wdAt: NOW - 120 * 60, gh: "throw" }); r = await watchdogSecondStart(w.env, NOW, w.fetcher);
ok("GitHub cannot be reached: recorded as failed, nothing thrown", r.did === "failed" && r.status === -1, r);
w = world({ wdAt: NOW + 600 }); r = await watchdogSecondStart(w.env, NOW, w.fetcher);
ok("a record stamped in the future is not stale", r.did === "nothing" && w.starts().length === 0, r);
console.log(log.join("\n")); const f = log.filter((l) => l.startsWith("FAIL")).length; console.log((log.length - f) + " passed, " + f + " failed"); process.exit(f ? 1 : 0);

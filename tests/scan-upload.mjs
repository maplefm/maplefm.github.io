// The made-up hourly scan (tools/scantest.py) through the site's real server code, and what happens when an upload can't be
// stored. In-memory storage, made-up scanners, no live address. node --experimental-sqlite tests/scan-upload.mjs
import { DatabaseSync } from "node:sqlite"; import { execFileSync } from "node:child_process"; import { fileURLToPath } from "node:url"; import path from "node:path";
const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), ".."), TEST_ID = "0".repeat(16), NOW = Math.floor(Date.now() / 1000) - 5;
let fails = 0; const ok = (n, c, x) => { console.log((c ? "ok   " : "FAIL ") + n + (c ? "" : " | " + JSON.stringify(x))); if (!c) fails++; };
const py = (code, input) => execFileSync("python3", ["-c", "import sys,json;sys.path.insert(0," + JSON.stringify(path.join(ROOT, "tools")) + ")\n" + code], { input: input || "", encoding: "utf8" });
let full = false;
function server() {
  const db = new DatabaseSync(":memory:"); db.exec("CREATE TABLE posts (id INTEGER PRIMARY KEY AUTOINCREMENT, t INTEGER NOT NULL, msg TEXT NOT NULL)");
  const D1 = { prepare: (sql) => { const st = { a: [], bind: (...a) => { st.a = a; return st; }, all: async () => ({ results: db.prepare(sql).all(...st.a) }), first: async () => db.prepare(sql).get(...st.a) || null,
    run: async () => { if (full && /INSERT INTO posts/.test(sql)) throw new Error("D1_ERROR: made-up"); return { meta: { changes: db.prepare(sql).run(...st.a).changes } }; } }; return st; }, batch: async (l) => { const o = []; for (const s of l) o.push(await s.run()); return o; } };
  const kv = new Map(), KV = { get: async (k, t) => { const v = kv.get(k); return v == null ? null : t === "json" || (t && t.type === "json") ? JSON.parse(v) : v; }, put: async (k, v) => { kv.set(k, String(v)); }, list: async () => ({ keys: [], list_complete: true }), delete: async (k) => { kv.delete(k); } };
  return { db, kv, env: { INBOX_DB: D1, ACCOUNTS: KV, INBOX_PULL_KEY: "test-pull", SESSION_SECRET: "s", ARCHIVE_READ: "made-up" } };
}
globalThis.caches = { default: { match: async () => undefined, put: async () => {} } };
globalThis.fetch = async (u) => new Response(String(u && u.url || u).includes("inbox_block") ? JSON.stringify([TEST_ID]) : "[]", { status: String(u && u.url || u).includes("inbox_block") ? 200 : 404 });
const W = (await import(path.join(ROOT, "worker/src/index.js"))).default, S = server(), waits = [], ctx = { waitUntil: (p) => waits.push(Promise.resolve(p).catch(() => {})), passThroughOnException() {} };
const send = (body, via) => W.fetch(new Request("https://api.maplefm.gg/inbox" + (via ? "?via=browser" : ""), { method: "POST", body, headers: { "Content-Type": "application/x-www-form-urlencoded", "CF-Connecting-IP": "203.0.113.7" } }), S.env, ctx);
const made = JSON.parse(py("import scantest\nprint(json.dumps([[t,w,i,b.decode()] for i,(t,w) in enumerate((t,w) for t in scantest.TOOLS for w in scantest.WORLDS) for b in scantest.upload('n%d'%i,w,'2026.12.3.1'," + NOW + "+i/100)]))"));
const got = []; for (const [t, , , body] of made) { const r = await send(body, t === "browser"); got.push([r.status, (await r.json()).ok]); }
await Promise.all(waits);
ok("the server takes every made-up scan, as it takes a player's", got.length === 8 && got.every(([s, o]) => s === 200 && o === true), got);
const count = (t) => { try { return S.db.prepare("SELECT COUNT(*) n FROM " + t).get().n; } catch (e) { return 0; } };
ok("all stored, none in the fast lane or among the scanners seen", count("posts") === 8 && !count("fast") && !count("seen") && !count("scanhr"), ["posts", "fast", "seen", "scanhr"].map(count));
const rows = S.db.prepare("SELECT t, msg FROM posts").all().map((r) => [new Date(r.t).toISOString(), r.msg]);
const st = JSON.parse(py("import inbox\ninbox.INBOX_KEY='x'\ninbox.STG.sent={'n0','n1','n2','n3'}\nprint(json.dumps(inbox.merge({'slots0_cleaned':1,'ids':{}},json.load(sys.stdin))))", JSON.stringify(rows)));
ok("the pump reads each back with its own tool and world", JSON.stringify(Object.keys(st.stages.test).sort().map((k) => st.stages.test[k].slice(0, 2))) === JSON.stringify([["watcher", "Windia"], ["watcher", "Zenith"], ["browser", "Windia"], ["browser", "Zenith"]]), st.stages);
ok("and keeps none of them as a scan", !Object.keys(st.ids).length && !Object.keys(st.stages.lost).length, st);
// storage that refuses: the scanner must hear it (it then sends the same listings again), and it must be counted
full = true; const r = await send(made[0][3], false); full = false;
ok("an upload that can't be stored: the scanner is told", r.status === 503 && (await r.json()).error === "not stored", r.status);
await Promise.all(waits);
const day = S.kv.get("inbox:rej:" + new Date().toISOString().slice(0, 10));
ok("and it is counted with the day's refusals", !!day && JSON.parse(day)["not stored"] === 1, day);
ok("the next one goes through again", (await send(made[0][3], false)).status === 200);
console.log(fails + " failed"); process.exit(fails ? 1 : 0);

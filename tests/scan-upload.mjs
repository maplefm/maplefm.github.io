// What the site's server does when a scan upload can't be stored: the scanner is told, so it sends the same listings again, and
// it is counted. In-memory storage, made-up scanners, no live address. node --experimental-sqlite tests/scan-upload.mjs
import { DatabaseSync } from "node:sqlite"; import { fileURLToPath } from "node:url"; import path from "node:path";
const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
let fails = 0; const ok = (n, c, x) => { console.log((c ? "ok   " : "FAIL ") + n + (c ? "" : " | " + JSON.stringify(x))); if (!c) fails++; };
let full = false;
function server() {
  const db = new DatabaseSync(":memory:"); db.exec("CREATE TABLE posts (id INTEGER PRIMARY KEY AUTOINCREMENT, t INTEGER NOT NULL, msg TEXT NOT NULL)");
  const D1 = { prepare: (sql) => { const st = { a: [], bind: (...a) => { st.a = a; return st; }, all: async () => ({ results: db.prepare(sql).all(...st.a) }), first: async () => db.prepare(sql).get(...st.a) || null,
    run: async () => { if (full && /INSERT INTO posts/.test(sql)) throw new Error("D1_ERROR: made-up"); return { meta: { changes: db.prepare(sql).run(...st.a).changes } }; } }; return st; }, batch: async (l) => { const o = []; for (const s of l) o.push(await s.run()); return o; } };
  const kv = new Map(), KV = { get: async (k, t) => { const v = kv.get(k); return v == null ? null : t === "json" || (t && t.type === "json") ? JSON.parse(v) : v; }, put: async (k, v) => { kv.set(k, String(v)); }, list: async () => ({ keys: [], list_complete: true }), delete: async (k) => { kv.delete(k); } };
  return { db, kv, env: { INBOX_DB: D1, ACCOUNTS: KV, INBOX_PULL_KEY: "test-pull", SESSION_SECRET: "s", ARCHIVE_READ: "made-up" } };
}
globalThis.caches = { default: { match: async () => undefined, put: async () => {} } };
globalThis.fetch = async (u) => new Response("[]", { status: String(u && u.url || u).includes("inbox_block") ? 200 : 404 });
const W = (await import(path.join(ROOT, "worker/src/index.js"))).default, S = server(), waits = [], ctx = { waitUntil: (p) => waits.push(Promise.resolve(p).catch(() => {})), passThroughOnException() {} };
const send = (body, via) => W.fetch(new Request("https://api.maplefm.gg/inbox" + (via ? "?via=browser" : ""), { method: "POST", body, headers: { "Content-Type": "application/x-www-form-urlencoded", "CF-Connecting-IP": "203.0.113.7" } }), S.env, ctx);
const upload = (tool) => new URLSearchParams({ m: JSON.stringify({ v: 3, id: tool === "browser" ? "00000000000000b1" : "00000000000000a1", nm: "", ign: "", ver: "2026.12.3.1", fp: [0, 0], seq: Date.now(), k: 0, n: 1, z: "eJyLjgUAARUAuQ==", sig: "0".repeat(64), reg: "ab".repeat(32) }) }).toString();
const count = () => S.db.prepare("SELECT COUNT(*) n FROM posts").get().n;
for (const tool of ["watcher", "browser"]) {
  const go = () => send(upload(tool), tool === "browser"), was = count();
  full = true; const r = await go(); full = false;
  ok(tool + ": an upload that can't be stored: the scanner is told, and nothing is kept", r.status === 503 && (await r.json()).error === "not stored" && count() === was, r.status);
  await Promise.all(waits);
  const day = JSON.parse(S.kv.get("inbox:rej:" + new Date().toISOString().slice(0, 10)) || "{}");
  ok(tool + ": and it is counted with the day's refusals", day["not stored"] === (tool === "browser" ? 2 : 1), day);
  const again = await go(); ok(tool + ": the next one is stored", again.status === 200 && (await again.json()).ok === true && count() === was + 1, again.status);
}
console.log(fails + " failed"); process.exit(fails ? 1 : 0);

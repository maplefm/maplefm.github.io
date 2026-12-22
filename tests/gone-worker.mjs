// The Sold button's server side (Dec 22 2026): one vote per visitor per listing, how many identical copies they mean, a
// report the visitor can take back, and nothing else. A report is never a sale and never reaches a price: this runs the
// real Worker on an in-memory database and checks that no other table or saved value changes, whatever is sent.
// Run: node tests/gone-worker.mjs
import { DatabaseSync } from "node:sqlite";
import { readFileSync, readdirSync } from "node:fs";
let fails = 0; const ok = (n, c, x) => { console.log((c ? "ok   " : "FAIL ") + n + (c || x === undefined ? "" : " | " + JSON.stringify(x))); if (!c) fails++; };
const db = new DatabaseSync(":memory:");
const D1 = { prepare: (sql) => { const st = { args: [], bind: (...a) => { st.args = a; return st; }, all: async () => ({ results: db.prepare(sql).all(...st.args) }), first: async () => db.prepare(sql).get(...st.args) || null, run: async () => ({ meta: { changes: db.prepare(sql).run(...st.args).changes } }) }; return st; } };
// the live table as the Worker before this one made it, with a vote already in it
db.exec("CREATE TABLE gone (k TEXT, v TEXT, t INTEGER, PRIMARY KEY (k, v)); CREATE TABLE posts (id INTEGER PRIMARY KEY, t INTEGER, msg TEXT); INSERT INTO posts VALUES (1, 1, 'a scan')");
const K = "synshop|synthetic knives|14000000", K2 = "synshop|synthetic gloves|900000", now = Date.now();
db.prepare("INSERT INTO gone (k, v, t) VALUES (?, ?, ?)").run(K2, "older-worker", now - 36e5);
const kv = new Map([["gone:need", "3"]]), puts = []; const KV = { get: async (k) => kv.get(k) ?? null, put: async (k, v) => { puts.push(k); kv.set(k, v); }, list: async () => ({ keys: [] }), delete: async (k) => { puts.push(k); kv.delete(k); } };
const env = { INBOX_DB: D1, ACCOUNTS: KV, SESSION_SECRET: "test-only" }, W = await import(process.env.WORKER || "../worker/src/index.js");
const say = async (ip, body, ua = "Mozilla/5.0") => { const r = await W.default.fetch(new Request("https://api.maplefm.gg/gone", { method: "POST", headers: { "CF-Connecting-IP": ip, "User-Agent": ua }, body: typeof body === "string" ? body : JSON.stringify(body) }), env, { waitUntil: () => {} }); return { s: r.status, j: await r.json() }; };
const list = async () => (await W.default.fetch(new Request("https://api.maplefm.gg/public/gone"), env, { waitUntil: () => {} })).json();
const votes = () => db.prepare("SELECT COUNT(*) n FROM gone WHERE k = ?").get(K).n;

let L = await list(); ok("a vote saved by the Worker before this one still counts, as one copy", L.items[K2]?.[0] === 1 && L.items[K2][2]?.[0][1] === 1, L);
ok("the page can tell this server can take a report back", L.v === 2 && L.need === 3, L);
let r = await say("203.0.113.1", { k: K }); ok("a report from an older page (no count) is taken as one copy", r.j.ok && r.j.n === 1);
for (let i = 0; i < 4; i++) await say("203.0.113.1", { k: K, n: 1 }); ok("one person pressing five times is one vote", votes() === 1, votes());
await say("203.0.113.1", { k: K, n: 2 }); L = await list(); ok("a second identical copy raises the copies, not the votes", L.items[K][0] === 1 && L.items[K][2]?.[0][1] === 2, L.items[K]);
const before = L.items[K][2][0][0]; await new Promise((f) => setTimeout(f, 5));
r = await say("203.0.113.1", { k: K, n: 1, undo: true }); L = await list(); ok("undoing one of two leaves the other, with its own time", r.j.ok && L.items[K][2][0][1] === 1 && L.items[K][2][0][0] === before, L.items[K]);
await say("203.0.113.2", { k: K, n: 1 }); r = await say("203.0.113.1", { k: K, n: 0, undo: true }); ok("undo takes back only your own vote", r.j.ok && r.j.n === 1 && votes() === 1, r.j);
r = await say("203.0.113.9", { k: K, n: 0, undo: true }); ok("someone who never voted can't undo anything", r.j.ok && votes() === 1);
r = await say("203.0.113.1", { k: K, n: 0, undo: true }); ok("undo twice is harmless", r.j.ok && votes() === 1);
await say("203.0.113.3", { k: K }); await say("203.0.113.4", { k: K }); L = await list(); ok("the first two numbers are what older pages read: votes and the first vote's time", L.items[K][0] === 3 && L.items[K][1] === Math.min(...L.items[K][2].map((v) => v[0])), L.items[K]);
ok("nothing in the public list says who voted", !/203\.0\.113/.test(JSON.stringify(L)) && !db.prepare("SELECT v FROM gone").all().some((x) => JSON.stringify(L).includes(x.v)));
for (const [n, b] of [["no key", {}], ["not JSON", "{"], ["null", "null"], ["no price", { k: "a|b" }], ["a price with letters", { k: "a|b|1x" }], ["zero copies without undo", { k: K, n: 0 }], ["a negative count", { k: K, n: -1, undo: true }], ["half a copy", { k: K, n: 1.5 }], ["a huge count", { k: K, n: 1e6 }], ["a count as text", { k: K, n: "2" }]]) { const c = votes(), z = await say("203.0.113.5", b); ok("refused: " + n, z.s === 400 && !z.j.ok && votes() === c, z); }
ok("a script's report is refused and says so", (await say("203.0.113.6", { k: K }, "python-requests/2")).j.ok === false);
let last; for (let i = 0; i < 25; i++) last = await say("203.0.113.7", { k: "synshop|item " + i + "|5" }); ok("more than 20 in ten minutes is refused, not quietly dropped", last.s === 429 && !last.j.ok, last);
await say("203.0.113.8", { k: K, n: 1, sold: true, price: 1, sale: { p: 1 }, t: 1 }); ok("extra fields change nothing", db.prepare("SELECT t FROM gone WHERE k = ? ORDER BY t DESC").get(K).t >= now);
ok("a report makes no sale: the scans' table is untouched and nothing is saved elsewhere", JSON.stringify(db.prepare("SELECT * FROM posts").all()) === JSON.stringify([{ id: 1, t: 1, msg: "a scan" }]) && !puts.length && db.prepare("SELECT name FROM sqlite_master WHERE type='table'").all().map((x) => x.name).sort().join() === "gone,posts", puts);
// nothing else in the server or the price builders reads the reports
const dir = new URL("../worker/src/", import.meta.url), src = readdirSync(dir).filter((f) => f.endsWith(".js")).map((f) => [f, readFileSync(new URL(f, dir), "utf8")]);
const uses = src.flatMap(([f, s]) => [...s.matchAll(/(?:FROM|INTO|UPDATE|JOIN)\s+gone\b/g)].map((m) => f + ":" + (s.slice(0, m.index).match(/\n(?:async )?function (\w+)/g) || [""]).pop().trim().split(" ").pop()));
ok("only the two report functions touch the reports table", uses.length > 0 && uses.every((u) => /^index\.js:(gonePost|goneList)$/.test(u)), uses);
const tools = new URL("../tools/", import.meta.url), py = readdirSync(tools).filter((f) => f.endsWith(".py") && /public\/gone|["']gone["']\s*\)?\s*\.execute|FROM gone\b/.test(readFileSync(new URL(f, tools), "utf8"))); ok("no price builder reads the reports", !py.length, py);
console.log(fails ? fails + " failed" : "all passed"); process.exit(fails ? 1 : 0);

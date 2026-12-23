// Visitors' /data/fast carries no install tag (Dec 20 2026, after the PR 987 deploy). Each fast-lane document's inbox
// key was "fast-" + the first 4 hex of the hashed scanner id, which is the install tag; the partner's showed in the
// public feed that way. publicFast now asks fastDocs for public keys: "pub-" + a hash of the whole id. The pump's
// /inbox/fast (tools/discord.py reads the tag) keeps the plain key; members' copies use public keys since Dec 21 2026. Made-up scanners only.
// Run: node --experimental-sqlite tests/fast-public-keys.mjs
import { DatabaseSync } from "node:sqlite";
import { readFileSync } from "node:fs";
import { fastDocs, fastForget } from "../worker/src/fast.js";
const log = []; const ok = (n, c, note) => log.push((c ? "ok   " : "FAIL ") + n + (note ? " | " + note : ""));
const db = new DatabaseSync(":memory:");
const D1 = { prepare: (sql) => { const st = { args: [], bind: (...a) => { st.args = a; return st; },
  all: async () => ({ results: db.prepare(sql).all(...st.args) }), first: async () => db.prepare(sql).get(...st.args) || null,
  run: async () => { db.prepare(sql).run(...st.args); return {}; } }; return st; }, batch: async (list) => { for (const s of list) await s.run(); return []; } };
const env = { INBOX_DB: D1 };
const realNow = Date.now; let clock = 1796700000000; Date.now = () => clock;
await fastDocs(env);
// four made-up scanners; one id ends in "c", the letter the chat document's key adds, and two share their first 4 hex
// (the same tag), so a key made from the tag alone would show as one scanner
const ids = ["a1b2000000000001", "c3d4000000000002", "e5f600000000000c", "a1b2000000000099"];
const ins = db.prepare("INSERT OR REPLACE INTO fast (h, k, posted, row, nm) VALUES (?, ?, ?, ?, ?)");
let n = 0;
for (const h of ids) for (const chat of [0, 1]) for (let q = 0; q < 3; q++) {
  n++; const row = { s: "SynShop" + n, i: "Synthetic Item", p: 1000 + n, q: 1, t: Math.floor(clock / 1000) - 30 };
  if (chat) row.chat = 1;
  ins.run(h, "k" + n, clock - 1000 * n, JSON.stringify(row), h === ids[0] ? "Partner" : "");
}
const tags = ids.map((h) => h.slice(0, 4));
const pub1 = (await fastDocs(env, "Windia", { publicKeys: true })).docs;
fastForget(); clock += 5000;
const pub2 = (await fastDocs(env, "Windia", { publicKeys: true })).docs;
const plain = (await fastDocs(env, "Windia")).docs;
ok("documents came back (the check isn't of an empty list)", pub1.length === 8 && plain.length === 8, pub1.length + " / " + plain.length);
const leak = pub1.filter((d) => tags.some((t) => String(d.inbox).includes(t)));
ok("no public inbox key holds an install tag", leak.length === 0, leak.length + " of " + pub1.length);
ok("public keys say pub-, never fast-", pub1.every((d) => /^pub-[0-9a-f]{12}c?$/.test(d.inbox)));
const key = (ds) => ds.map((d) => d.src + "|" + d.who + "|" + d.inbox).sort().join(",");
ok("the same scanner keeps the same key from poll to poll", key(pub1) === key(pub2));
ok("each scanner's shop and chat documents have their own key, even two scanners with the same tag", new Set(pub1.map((d) => d.inbox)).size === 8);
const base = {}; pub1.forEach((d) => { const b = d.src === "watcher-chat" ? d.inbox.slice(0, -1) : d.inbox; (base[b] = base[b] || []).push(d.src); });
ok("a scanner's chat key is its shop key plus c (also for an id ending in c)", Object.values(base).length === 4 && Object.values(base).every((v) => v.length === 2));
ok("the pump's copy keeps the plain key (tools/discord.py reads the tag; members get public keys, tests/member-inbox-keys.mjs)", plain.every((d) => /^fast-[0-9a-f]{4}c?$/.test(d.inbox)) && tags.every((t) => plain.some((d) => d.inbox.startsWith("fast-" + t))));
ok("only the key changes: names, rows and times are the same", JSON.stringify(pub2.map((d) => Object.assign({}, d, { inbox: "" })).sort((a, b) => (a.who + a.src + a.rows.length < b.who + b.src + b.rows.length ? -1 : 1)))
  === JSON.stringify(plain.map((d) => Object.assign({}, d, { inbox: "" })).sort((a, b) => (a.who + a.src + a.rows.length < b.who + b.src + b.rows.length ? -1 : 1))));
ok("the partner still shows as Partner", pub1.some((d) => d.who === "Partner"));
const src = readFileSync(new URL("../worker/src/index.js", import.meta.url), "utf8");
const pf = src.slice(src.indexOf("async function publicFast("), src.indexOf("async function clubFast("));
ok("visitors' /data/fast asks for public keys", /fastDocs\(env, world, \{ publicKeys: true, keepS: KEEP_PUB_S \}\)/.test(pf));
ok("the pump's /inbox/fast keeps the plain key", /async function inboxFast[\s\S]*?fastDocs\(env, w\)\)/.test(src));
Date.now = realNow;
console.log(log.join("\n")); const bad = log.filter((l) => l.startsWith("FAIL")).length;
console.log(bad ? bad + " failed" : "all passed"); process.exit(bad ? 1 : 0);

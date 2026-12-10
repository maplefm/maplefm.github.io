// The owner's inbox (Dec 10 2026): every message the server would DM the owner is kept for the admin page, and a kind
// the owner set to quiet is kept without a Discord ping. Only the owner can read it or change what pings.
//   node --experimental-sqlite tests/owner-feed.mjs
import { DatabaseSync } from "node:sqlite";
import W, { ownerNote, noteQuiet, NOTE_KINDS } from "../worker/src/index.js";
let fails = 0; const ok = (n, c, x) => { console.log((c ? "ok   " : "FAIL ") + n + (c ? "" : " | " + JSON.stringify(x))); if (!c) fails++; };
let dms = [];
globalThis.fetch = async (u, o) => {
  u = String(u);
  if (u.endsWith("/users/@me/channels")) return new Response(JSON.stringify({ id: "chan-" + JSON.parse(o.body).recipient_id }), { status: 200 });
  if (/\/channels\/chan-\d+\/messages$/.test(u)) { dms.push(JSON.parse(o.body)); return new Response("{}", { status: 200 }); }
  return new Response("{}", { status: 404 });
};
const kv = new Map();
const KV = { get: async (k, t) => { const v = kv.get(k); return v == null ? null : (t === "json" || (t && t.type === "json")) ? JSON.parse(v) : v; }, put: async (k, v) => { kv.set(k, typeof v === "string" ? v : JSON.stringify(v)); }, delete: async (k) => { kv.delete(k); },
  list: async (o) => ({ keys: [...kv.keys()].filter((k) => k.startsWith((o && o.prefix) || "")).map((name) => ({ name })), list_complete: true }) };
const sq = new DatabaseSync(":memory:");
const DB = { prepare: (sql) => { const mk = (a) => ({ run: async () => { sq.prepare(sql).run(...a); return { meta: {} }; }, all: async () => ({ results: sq.prepare(sql).all(...a) }), first: async () => sq.prepare(sql).get(...a) || null, bind: (...b) => mk(b) }); return mk([]); }, batch: async (l) => { for (const s of l) await s.run(); } };
const OWNER = "111111111111111111", OTHER = "222222222222222222";
const env = { SITE: "https://maplefm.gg", ACCOUNTS: KV, FM: KV, KV, INBOX_DB: DB, MARKET_DB: DB, DB, SESSION_SECRET: "test-secret", ADMIN_IDS: OWNER, DISCORD_BOT_TOKEN: "t", DISCORD_API: "https://discord.test" };
await KV.put("acct:" + OWNER, JSON.stringify({ id: OWNER, name: "Maya", watchers: [] }));
await KV.put("acct:" + OTHER, JSON.stringify({ id: OTHER, name: "Somebody", watchers: [] }));
const hmac = async (secret, msg) => { const k = await crypto.subtle.importKey("raw", new TextEncoder().encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]); const s = await crypto.subtle.sign("HMAC", k, new TextEncoder().encode(msg)); return [...new Uint8Array(s)].map((b) => b.toString(16).padStart(2, "0")).join(""); };
const tok = async (id) => { const p = id + "|" + (Math.floor(Date.now() / 1000) + 3600); return btoa(p) + "." + await hmac("test-secret", p); };
const call = async (path, t, body) => W.fetch(new Request("https://api.maplefm.gg" + path, { method: body ? "POST" : "GET", headers: Object.assign({ Origin: "https://maplefm.gg" }, t ? { Authorization: "Bearer " + t } : {}, body ? { "Content-Type": "application/json" } : {}), body: body ? JSON.stringify(body) : undefined }), env, { waitUntil: () => {} });
const O = await tok(OWNER);
let r = await call("/me", O), j = await r.json();
if (!(r.status === 200 && j.signedIn === true)) { console.log("FAIL the test sign-in does not work here", r.status, JSON.stringify(j).slice(0, 200)); process.exit(1); }

// 1. defaults: problems, flagged mornings, player reports and supporters ping; routine summaries don't
const q0 = await noteQuiet(env);
ok("site problems ping by default", q0.alert === false && q0["morning-flag"] === false && q0.report === false && q0.kofi === false, q0);
ok("routine summaries are quiet by default", q0.morning === true && q0.scanners === true && q0.weekly === true, q0);

// 2. a quiet kind is kept and not sent; a loud kind is kept and sent
let n = await ownerNote(env, "morning", [{ title: "Club FM morning summary", fields: [{ name: "Site", value: "**Visitors** 120" }], footer: { text: "Eastern" } }]);
ok("an all-clear morning summary sends no DM", n === 0 && dms.length === 0, { n, dms: dms.length });
n = await ownerNote(env, "alert", [{ title: "Club FM: 1 check failing", description: "Checked", fields: [{ name: "What's wrong", value: "site up: down" }] }]);
ok("a site problem still DMs the owner", n === 1 && dms.length === 1 && dms[0].embeds[0].title === "Club FM: 1 check failing", { n, dms });
n = await ownerNote(env, "morning-flag", [{ title: "Club FM morning summary", fields: [{ name: "Stat check", value: "**Unscrolled copies reading 6 off base**" }] }]);
ok("a morning summary with a flag DMs the owner", n === 1 && dms.length === 2, { n, dms: dms.length });
await ownerNote(env, "reddit", [{ title: "A post" }], "A draft reply");
ok("a draft reply goes out as its own message", dms.length === 4 && dms[3].content === "A draft reply", dms.slice(2));

// 3. the inbox holds all of them, newest first, for the owner only
r = await call("/admin/feed", O); j = await r.json();
ok("the owner's inbox lists every message", r.status === 200 && j.items.length === 5 && j.items[0].title === "Draft reply" && j.items[4].title === "Club FM morning summary" && j.items[4].pinged === false && j.items[3].pinged === true, j.items && j.items.map((x) => [x.kind, x.title, x.pinged]));
ok("a message keeps its fields and footer", j.items[4].fields[0].value === "**Visitors** 120" && j.items[4].footer === "Eastern", j.items[4]);
ok("the inbox names each kind and whether it pings", j.kinds.length === NOTE_KINDS.length && j.kinds.find((k) => k.id === "morning").quiet === true, j.kinds);
ok("the inbox carries the schedule", j.jobs.length >= 4 && j.jobs.some((g) => g.items.some((i) => i.file === "watchdog.yml")), j.jobs && j.jobs.length);
r = await call("/admin/feed?kind=alert", O); j = await r.json();
ok("the inbox filters by kind", j.items.length === 1 && j.items[0].kind === "alert", j.items);
for (const [who, t] of [["signed out", ""], ["another account", await tok(OTHER)]]) {
  r = await call("/admin/feed", t); const b = await r.text();
  ok(who + " cannot read the inbox", r.status === 403 && !/morning summary/.test(b), [r.status, b.slice(0, 80)]);
  r = await call("/admin/feed/quiet", t, { kind: "alert", quiet: true });
  ok(who + " cannot change what pings", r.status === 403 && (await noteQuiet(env)).alert === false, r.status);
}

// 4. the owner's switch: turn the scanner report back on, turn supporters off
r = await call("/admin/feed/quiet", O, { kind: "scanners", quiet: false }); j = await r.json();
ok("the owner can turn a kind's pings on", r.status === 200 && j.ok && (await noteQuiet(env)).scanners === false, j);
dms = []; n = await ownerNote(env, "scanners", [{ title: "Scanners today" }]);
ok("and that kind pings from then on", n === 1 && dms.length === 1, { n });
await call("/admin/feed/quiet", O, { kind: "kofi", quiet: true });
dms = []; n = await ownerNote(env, "kofi", [{ title: "Supporter" }]);
ok("the owner can turn a kind's pings off, and it is still kept", n === 0 && dms.length === 0 && (await (await call("/admin/feed?kind=kofi", O)).json()).items.length === 1, { n });
r = await call("/admin/feed/quiet", O, { kind: "nonsense", quiet: true });
ok("an unknown kind is refused", r.status === 400, r.status);

// 5. a broken database never stops a ping
const env2 = Object.assign({}, env, { INBOX_DB: { prepare: () => { throw new Error("db down"); } } });
dms = []; n = await ownerNote(env2, "alert", [{ title: "Down" }]);
ok("a site problem still DMs when the inbox can't be written", n === 1 && dms.length === 1, { n });
console.log(fails ? fails + " FAILED" : "all passed"); process.exit(fails ? 1 : 0);

// Payout privacy, the Worker side (Dec 18 2026). Made-up scanners only.
// 1. The rollover hold list comes from the private archive file; a hold still in the public pay.json is honoured too.
// 2. Fails closed: no private file and no public hold list means no balance rolls over this payday.
// 3. The scanner health detail comes from the private archive file, the public file only while it still has the detail,
//    and nothing at all once the public file is counts only.
// 4. /admin/health answers the owner with the detail and refuses everyone else.
// Run: node tests/pay-privacy-worker.mjs
import { DatabaseSync } from "node:sqlite";
import W from "../worker/src/index.js";
import { rolloverSettings, healthDetail } from "../worker/src/earn.js";
let fails = 0; const ok = (n, c, x) => { console.log((c ? "ok   " : "FAIL ") + n + (c ? "" : " | " + JSON.stringify(x))); if (!c) fails++; };

let SITE_PAY = null, ARCH = {}, PUBLIC_HEALTH = null;
globalThis.fetch = async (u) => {
  u = String(u);
  if (u.endsWith("/data/pay.json")) return SITE_PAY ? new Response(JSON.stringify(SITE_PAY)) : new Response("", { status: 404 });
  const m = u.match(/clubfm-archive\/contents\/(data\/[^?]+)\?ref=live/);
  if (m) return ARCH[m[1]] ? new Response(JSON.stringify(ARCH[m[1]])) : new Response("", { status: 404 });
  if (u.includes("maplefm.github.io/live/data/health.json")) return PUBLIC_HEALTH ? new Response(JSON.stringify(PUBLIC_HEALTH)) : new Response("", { status: 404 });
  return new Response("{}", { status: 404 });
};
// each case gets a fresh token name so the Worker's few-minute cache of archive files doesn't carry between cases
let n = 0; const env = () => ({ SITE: "https://maplefm.gg", ARCHIVE_READ: "t" + (++n) });
const fresh = async (f) => { const mod = await import("../worker/src/earn.js?case=" + (++n)); return f(mod); };

// 1. hold list from the private file
SITE_PAY = { rollover: { on: true } }; ARCH = { "data/pay-people.json": { rollover_hold: ["Ferrule"] } };
let r = await fresh((m) => m.rolloverSettings(env()));
ok("1. the private hold list is read", r.on === true && r.hold.has("ferrule"), [r.on, [...r.hold]]);
SITE_PAY = { rollover: { on: true, hold: ["Quinbee"] } }; ARCH = {};
r = await fresh((m) => m.rolloverSettings(env()));
ok("1. a hold still in the public file is honoured", r.on === true && r.hold.has("quinbee"), [r.on, [...r.hold]]);
// 2. fail closed
SITE_PAY = { rollover: { on: true } }; ARCH = {};
r = await fresh((m) => m.rolloverSettings(env()));
ok("2. no private file and no public hold: nothing rolls over", r.on === false && /unreadable/.test(r.why || ""), r);
r = await fresh((m) => m.rolloverSettings({ SITE: "https://maplefm.gg" }));
ok("2. no archive token at all: nothing rolls over", r.on === false, r);

// 3. the health detail
const detail = { flags: ["Zorblax (a1b2) and Quinbee (c3d4) read the same 6 shops"], scanners: { Zorblax: { eq24: 30 } }, unread: { eq24: 30, tools: {} } };
ARCH = { "data/health-detail.json": detail }; PUBLIC_HEALTH = { flags: ["1 pair(s) of scanners ..."], summary: { scanners: 2 } };
let h = await fresh((m) => m.healthDetail(env()));
ok("3. the private detail is used", h && h.scanners && h.scanners.Zorblax, h);
ARCH = {}; PUBLIC_HEALTH = detail;
h = await fresh((m) => m.healthDetail(env()));
ok("3. before the migration the public file's detail is used", h && h.scanners && h.scanners.Zorblax, h);
ARCH = {}; PUBLIC_HEALTH = { flags: ["1 pair(s) of scanners ..."], summary: { scanners: 2 } };
h = await fresh((m) => m.healthDetail(env()));
ok("3. a counts-only public file is never taken for the detail", h === null, h);

// 4. the admin route (the gate test tries every /admin path as each kind of visitor; this checks the owner's answer)
const OWNER = "111111111111111111";
const kv = new Map();
const KV = { get: async (k, t) => { const v = kv.get(k); return v == null ? null : (t === "json" || (t && t.type === "json")) ? JSON.parse(v) : v; }, put: async (k, v) => { kv.set(k, typeof v === "string" ? v : JSON.stringify(v)); }, delete: async (k) => { kv.delete(k); },
  list: async (o) => ({ keys: [...kv.keys()].filter((k) => k.startsWith((o && o.prefix) || "")).map((name) => ({ name })), list_complete: true }) };
const sq = new DatabaseSync(":memory:");
const DB = { prepare: (sql) => { const mk = (a) => ({ run: async () => { try { sq.prepare(sql).run(...a); } catch (e) {} return { meta: {} }; }, all: async () => { try { return { results: sq.prepare(sql).all(...a) }; } catch (e) { return { results: [] }; } }, first: async () => { try { return sq.prepare(sql).get(...a) || null; } catch (e) { return null; } } }); const o = mk([]); o.bind = (...a) => mk(a); return o; }, batch: async () => [] };
await KV.put("acct:" + OWNER, JSON.stringify({ id: OWNER, name: "Maya", username: "owner", watchers: [] }));
await KV.put("acct:2", JSON.stringify({ id: "2", name: "Somebody", username: "somebody", watchers: [] }));
const wenv = { SITE: "https://maplefm.gg", ACCOUNTS: KV, FM: KV, KV, INBOX_DB: DB, MARKET_DB: DB, DB, SESSION_SECRET: "test-secret", ADMIN_IDS: OWNER, ARCHIVE_READ: "route" };
const hmac = async (secret, msg) => { const k = await crypto.subtle.importKey("raw", new TextEncoder().encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]); const s = await crypto.subtle.sign("HMAC", k, new TextEncoder().encode(msg)); return [...new Uint8Array(s)].map((b) => b.toString(16).padStart(2, "0")).join(""); };
const tok = async (id) => { const p = id + "|" + (Math.floor(Date.now() / 1000) + 3600); return btoa(p) + "." + await hmac("test-secret", p); };
const ctx = { waitUntil: () => {}, passThroughOnException: () => {} };
const get = async (t) => W.fetch(new Request("https://api.maplefm.gg/admin/health", { headers: Object.assign({ Origin: "https://maplefm.gg" }, t ? { Authorization: "Bearer " + t } : {}) }), wenv, ctx);
ARCH = { "data/health-detail.json": detail };
let res = await get(await tok(OWNER)); let body = await res.text();
ok("4. the owner gets the named detail", res.status === 200 && body.includes("Zorblax"), [res.status, body.slice(0, 120)]);
for (const [who, t] of [["signed out", ""], ["another account", await tok("2")]]) {
  res = await get(t); body = await res.text();
  ok("4. " + who + " is refused and sees no name", res.status !== 200 && !body.includes("Zorblax"), [res.status, body.slice(0, 80)]);
}
console.log(fails ? fails + " failed" : "all passed");
process.exit(fails ? 1 : 0);

// The owner's admin page and every admin route on the Worker (Dec 10 2026).
// Only the Discord account whose id is in ADMIN_IDS gets in: not a signed-out visitor, not another signed-in account,
// not an account that took the owner's old username, not a forged or expired sign-in. Every "/admin..." path in the
// Worker's source is tried as each of those, by GET and POST, and none may answer 200.
//   node --experimental-sqlite tests/admin-gate.mjs
import fs from "node:fs";
import { DatabaseSync } from "node:sqlite";
import W from "../worker/src/index.js";
let fails = 0; const ok = (n, c, x) => { console.log((c ? "ok   " : "FAIL ") + n + (c ? "" : " | " + JSON.stringify(x))); if (!c) fails++; };
globalThis.fetch = async () => new Response("{}", { status: 404 });   // nothing leaves this test
const kv = new Map();
const KV = { get: async (k, t) => { const v = kv.get(k); return v == null ? null : (t === "json" || (t && t.type === "json")) ? JSON.parse(v) : v; }, put: async (k, v) => { kv.set(k, typeof v === "string" ? v : JSON.stringify(v)); }, delete: async (k) => { kv.delete(k); },
  list: async (o) => ({ keys: [...kv.keys()].filter((k) => k.startsWith((o && o.prefix) || "")).map((name) => ({ name })), list_complete: true }) };
const sq = new DatabaseSync(":memory:");
const DB = { prepare: (sql) => { const mk = (a) => ({ run: async () => { try { sq.prepare(sql).run(...a); } catch (e) {} return { meta: {} }; }, all: async () => { try { return { results: sq.prepare(sql).all(...a) }; } catch (e) { return { results: [] }; } }, first: async () => { try { return sq.prepare(sql).get(...a) || null; } catch (e) { return null; } } }); return Object.assign(mk([]), { bind: (...a) => mk(a) }); }, batch: async (l) => { for (const s of l) await s.run(); return []; } };
const OWNER = "111111111111111111", OTHER = "222222222222222222", SQUAT = "333333333333333333";
const env = { SITE: "https://maplefm.gg", ACCOUNTS: KV, FM: KV, KV, INBOX_DB: DB, MARKET_DB: DB, DB, SESSION_SECRET: "test-secret", ADMIN_IDS: "formerhandle, pasthandle ," + OWNER };
await KV.put("acct:" + OWNER, JSON.stringify({ id: OWNER, name: "Maya", username: "pasthandle", watchers: [] }));
await KV.put("acct:" + OTHER, JSON.stringify({ id: OTHER, name: "Somebody", username: "somebody", watchers: [] }));
// someone who took the owner's old and current usernames: a name in ADMIN_IDS must never let them in
await KV.put("acct:" + SQUAT, JSON.stringify({ id: SQUAT, name: "Maya", username: "formerhandle", watchers: [] }));
await KV.put("acct:pasthandle", JSON.stringify({ id: "pasthandle", name: "Maya", username: "pasthandle", watchers: [] }));
const hmac = async (secret, msg) => { const k = await crypto.subtle.importKey("raw", new TextEncoder().encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]); const s = await crypto.subtle.sign("HMAC", k, new TextEncoder().encode(msg)); return [...new Uint8Array(s)].map((b) => b.toString(16).padStart(2, "0")).join(""); };
const tok = async (id, secret = "test-secret", exp = Math.floor(Date.now() / 1000) + 3600) => { const p = id + "|" + exp; return btoa(p) + "." + await hmac(secret, p); };
const ctx = { waitUntil: () => {}, passThroughOnException: () => {} };
const call = async (path, t, method = "GET") => W.fetch(new Request("https://api.maplefm.gg" + path, { method, headers: Object.assign({ Origin: "https://maplefm.gg" }, t ? { Authorization: "Bearer " + t } : {}, method === "POST" ? { "Content-Type": "application/json" } : {}), body: method === "POST" ? "{}" : undefined }), env, ctx);
const WHO = { "signed out": "", "another signed-in account": await tok(OTHER), "an account with the owner's old username": await tok(SQUAT), "an account whose id is the owner's username": await tok("pasthandle"),
  "a sign-in forged with the wrong secret": await tok(OWNER, "guess"), "the owner's expired sign-in": await tok(OWNER, "test-secret", 1000), "a made-up token": "abc.def" };

// 1. the sign-in works at all in this harness, so the refusals below mean something
let r = await call("/me", await tok(OWNER)), j = await r.json();
ok("the owner's sign-in is read", j.signedIn === true && j.account.id === OWNER, j);
ok("the owner's /me carries admin", j.account.admin === true, j.account);
r = await call("/admin/hub", await tok(OWNER)); j = await r.json();
ok("the owner gets the admin tabs", r.status === 200 && j.tabs.length >= 4 && j.tabs.some((g) => g.items.some((i) => i.page === "/admin/live/")), r.status);
const items = j.tabs.flatMap((g) => g.items);
ok("every entry has a name, a plain description and exactly one place to go", items.every((i) => i.name && i.what && [i.page, i.report, i.link].filter(Boolean).length === 1), items.filter((i) => [i.page, i.report, i.link].filter(Boolean).length !== 1));
ok("every site page listed exists", items.filter((i) => i.page).every((i) => fs.existsSync(new URL(".." + i.page + "index.html", import.meta.url))), items.filter((i) => i.page).map((i) => i.page));
ok("nothing listed hands out webhooks or tokens", !items.some((i) => /hook|token|secret/i.test(i.report || "")));
r = await call("/admin/overview", await tok(OWNER)); j = await r.json();
ok("the owner gets the overview: pay, preview, scanners, what needs him", r.status === 200 && Array.isArray(j.claims) && Array.isArray(j.scanners) && Array.isArray(j.needs) && j.preview && j.counts && Array.isArray(j.log), [r.status, Object.keys(j)]);

// 2. nobody else: no admin flag on /me, no list
for (const [who, t] of Object.entries(WHO)) {
  const m = await (await call("/me", t)).json();
  ok(who + ": /me never says admin", !(m.account && "admin" in m.account), m);
  const h = await call("/admin/hub", t); const body = await h.text();
  ok(who + ": no admin list", (h.status === 403 || h.status === 401) && !/tabs|items/.test(body), [h.status, body.slice(0, 80)]);
  const o = await call("/admin/overview", t); const ob = await o.text();
  ok(who + ": no overview", (o.status === 403 || o.status === 401) && !/claims|scanners/.test(ob), [o.status, ob.slice(0, 80)]);
}

// 3. every admin path in the Worker's source, GET and POST, as each of them
const src = ["index.js", "earn.js", "rewards.js", "market.js", "alerts.js", "crew.js", "worlds.js", "fast.js", "statcheck.js"].map((f) => { try { return fs.readFileSync(new URL("../worker/src/" + f, import.meta.url), "utf8"); } catch (e) { return ""; } }).join("\n");
const paths = [...new Set([...src.matchAll(/p === "(\/admin[^"]*)"/g)].map((m) => m[1]))].sort();
ok("found the admin routes to try", paths.length >= 46 && paths.includes("/admin/hub") && paths.includes("/admin/overview") && paths.includes("/admin/payouts/run"), paths.length);
let tried = 0; const open = [];
for (const [who, t] of Object.entries(WHO)) for (const p of paths) for (const m of ["GET", "POST"]) {
  tried++; let res; try { res = await call(p, t, m); } catch (e) { open.push([who, m, p, "threw " + e.message]); continue; }
  if (res.status >= 200 && res.status < 300) open.push([who, m, p, res.status]);
}
ok(`all ${tried} tries on ${paths.length} admin routes were refused`, open.length === 0, open.slice(0, 8));

// 4. the admin page holds no list of its own, and the board only shows the button when the server says admin
const page = fs.readFileSync(new URL("../admin/index.html", import.meta.url), "utf8");
ok("the admin page is kept out of search engines", /<meta name="robots" content="noindex,nofollow">/.test(page));
ok("the admin page holds no data of its own: no dashboard links, no names, nothing until the server answers", !/dash\.cloudflare|ko-fi\.com|hetzner|porkbun|discord\.com\/channels/i.test(page) && /call\("\/admin\/overview"\)/.test(page) && /id="app" hidden/.test(page));
const board = fs.readFileSync(new URL("../assets/board.js", import.meta.url), "utf8");
ok("the board's Admin button needs admin === true from the server", /ME_ACCT && ME_ACCT\.admin === true/.test(board) && (board.match(/adminpill/g) || []).length >= 2);
console.log(fails ? fails + " failed" : "all passed"); process.exit(fails ? 1 : 0);

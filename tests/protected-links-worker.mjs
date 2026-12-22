// Protected links (owner directive Dec 22 2026, section 14): a link sent inside the members' 10-minute hold carries a
// random code, never the seller or price, and /link/<code> keeps both back until the hold ends, except for a signed-in
// account the hold doesn't apply to (isClub, the same rule as /data/live). Offline: KV, feed, session and clock are
// stand-ins. WORKER_SRC points it at another copy of worker/src (the planted faults in protected-links-faults.py).
// Run: node tests/protected-links-worker.mjs   (exit 1 on any failure)
import fs from "fs"; import path from "path"; import { pathToFileURL } from "url";
const SRC = process.env.WORKER_SRC ? path.resolve(process.env.WORKER_SRC) : path.resolve(path.dirname(new URL(import.meta.url).pathname), "../worker/src");
const W = await import(pathToFileURL(path.join(SRC, "index.js")).href), A = await import(pathToFileURL(path.join(SRC, "alerts.js")).href);
let fails = 0; const ok = (n, c, x) => { console.log((c ? "ok   " : "FAIL ") + n + (c ? "" : " | " + JSON.stringify(x))); if (!c) fails++; };
const NOW = 1796000000;
const kv = () => { const m = new Map(); return { m, get: async (k, t) => { const v = m.get(k); return v == null ? null : t === "json" ? JSON.parse(v) : v; }, put: async (k, v) => { m.set(k, v); } }; };
const req = (ip) => new Request("https://api.maplefm.gg/link/x", { headers: { "CF-Connecting-IP": ip || "1.2.3.4" } });
const deps = (o) => Object.assign({ now: () => NOW, sessionId: async () => null, isClub: async () => false, vaultJSON: async () => [], overLimit: () => false }, o || {});
const open = async (env, code, o) => { const r = await W.linkOpen(req(), env, code, deps(o)); return { status: r.status, body: await r.json().catch(() => null), cache: r.headers.get("Cache-Control") }; };
const SECRET = ["SellerQq", "12345"];
const leaks = (b) => SECRET.some((x) => JSON.stringify(b || {}).includes(x)) || ["s", "p", "x", "c", "r", "where", "n", "count", "q"].some((k) => b && k in b);

// codes
const codes = new Set(); for (let i = 0; i < 20000; i++) codes.add(W.newLinkCode());
ok("codes are 16 URL-safe characters", [...codes].every((c) => /^[A-Za-z0-9_-]{16}$/.test(c)), [...codes].slice(0, 2));
ok("20,000 codes, no repeat", codes.size === 20000, codes.size);

// links
const wl = W.siteLink("watch", "Windia", { item: "Work Gloves", s: "SellerQq", p: 12345, t: NOW, code: "abcdefghijklmnop" });
ok("a watchlist DM link carries the code, no seller and no price", /[?&]L=abcdefghijklmnop/.test(wl) && !/SellerQq|12345|[?&][sp]=/.test(wl), wl);
{ // the watchlist DM itself (worker/src/index.js) builds its link with a code, never with the seller or price
  const src = fs.readFileSync(path.join(SRC, "index.js"), "utf8"), m = src.match(/url: siteLink\("watch",[^\n]*/);
  ok("the watchlist DM builds its link from a code, not the seller or price", m && /code: await linkCode\(/.test(m[0]) && !/siteLink\("watch", [^{]*\{ item: d\.item, (s|p):/.test(m[0]), m && m[0].slice(0, 160)); }
const al = A.alertLink({ item: "Work Gloves", s: "SellerQq", u: 12345, t: NOW }, "abcdefghijklmnop");
ok("a stat-alert link carries the code, no seller and no price", /[?&]L=abcdefghijklmnop/.test(al) && !/SellerQq|12345|[?&][sp]=/.test(al), al);
ok("a coded link never carries the listing's stats", !/[?&]x=/.test(W.siteLink("watch", "Windia", { item: "Work Gloves", t: NOW, code: "abcdefghijklmnop", x: { ATT: 13 } })) && !/[?&]x=/.test(A.alertLink({ item: "Work Gloves", s: "SellerQq", u: 12345, t: NOW, x: { ATT: 13 } }, "abcdefghijklmnop")));
ok("links sent after the hold (the public feed) are unchanged", W.siteLink("feed", "Windia", { item: "Work Gloves", s: "Bob", p: 9, t: 1 }).includes("&s=Bob&p=9"));

// the route
const env = { ACCOUNTS: kv() };
env.ACCOUNTS.m.set("link:HeldHeldHeldHeld", JSON.stringify({ item: "Work Gloves", w: "Windia", s: "SellerQq", p: 12345, x: "ATT13.SLOTS0", t: NOW - 60 }));
env.ACCOUNTS.m.set("link:PastPastPastPast", JSON.stringify({ item: "Work Gloves", w: "Zenith", s: "SellerQq", p: 12345, x: "ATT13.SLOTS0", t: NOW - 601 }));
env.ACCOUNTS.m.set("acct:club", JSON.stringify({ id: "club" })); env.ACCOUNTS.m.set("acct:plain", JSON.stringify({ id: "plain" })); env.ACCOUNTS.m.set("acct:lock", JSON.stringify({ id: "lock", locked: true }));
let r = await open(env, "HeldHeldHeldHeld");
ok("inside the hold, a visitor gets the item, world and time only (no seller, price, place or count)", r.status === 200 && r.body.held === true && r.body.item === "Work Gloves" && r.body.w === "Windia" && !leaks(r.body), r.body);
ok("the answer is never cached", r.cache === "no-store", r.cache);
r = await open(env, "HeldHeldHeldHeld", { sessionId: async () => "plain" });
ok("inside the hold, a signed-in account without Mega Deals gets the same", r.body.held === true && !leaks(r.body), r.body);
r = await open(env, "HeldHeldHeldHeld", { sessionId: async () => "lock", isClub: async () => true });
ok("inside the hold, a locked account gets nothing more", r.body.held === true && !leaks(r.body), r.body);
r = await open(env, "HeldHeldHeldHeld", { sessionId: async () => "club", isClub: async (a) => a.id === "club" });
ok("inside the hold, a member (the /data/live rule) gets the seller and price: the head start is unchanged", r.body.s === "SellerQq" && r.body.p === 12345 && !r.body.held, r.body);
r = await open(env, "PastPastPastPast");
ok("after the hold, anyone gets the seller and price, in the link's world", r.body.s === "SellerQq" && r.body.p === 12345 && r.body.w === "Zenith", r.body);
ok("after the hold, the listing's stats come with it (so a gone listing can still be described)", r.body.x === "ATT13.SLOTS0", r.body);
r = await open(env, "HeldHeldHeldHeld", { now: () => NOW - 60 + 599 });
ok("one second before the hold ends: still held", r.body.held === true && !leaks(r.body), r.body);
r = await open(env, "HeldHeldHeldHeld", { now: () => NOW - 60 + 600 });
ok("the moment the hold ends: open", r.body.s === "SellerQq", r.body);
r = await open(env, "NoSuchCodeAtAll1"); ok("an unknown code is 404 and names nothing", r.status === 404 && !leaks(r.body), r);
r = await open(env, "../../etc/passwd"); ok("a malformed code is 404", r.status === 404, r);
r = await open(env, "short"); ok("a short code is 404", r.status === 404, r);
r = await W.linkOpen(req(), env, "HeldHeldHeldHeld", deps({ overLimit: () => true })); ok("too many lookups from one address: 429", r.status === 429, r.status);
{ let asked = null; await W.linkOpen(req(), env, "HeldHeldHeldHeld", deps({ overLimit: (k, n, s) => { asked = [k, n, s]; return false; } }));
  ok("guessing is limited: at most 120 lookups per 10 minutes from one address", asked && /^lk:/.test(asked[0]) && asked[1] <= 120 && asked[2] >= 600, asked); }
{ let reads = 0; const e2 = { ACCOUNTS: { get: async () => { reads++; return null; } } };
  for (const c of ["../../etc/passwd", "short", "HeldHeldHeldHel!", "HeldHeldHeldHeldX"]) await W.linkOpen(req(), e2, c, deps({ vaultJSON: async () => { reads++; return []; } }));
  ok("a malformed code is turned away before any store or feed is read", reads === 0, reads); }
// the pump's #mega-deals codes, from the deal feed
const feedW = [{ key: "k1", item: "Steel Slain", s: "SellerQq", p: 12345, t: NOW - 30, lid: "MegaMegaMegaMega" }], feedZ = [{ key: "k2", item: "Sai", s: "SellerQq", p: 12345, t: NOW - 900, lid: "ZenZenZenZenZenZ" }];
const vj = async (e, f) => /zenith/.test(f) ? feedZ : feedW;
r = await open(env, "MegaMegaMegaMega", { vaultJSON: vj });
ok("a #mega-deals code from the Windia feed, inside the hold: item only", r.body.item === "Steel Slain" && r.body.w === "Windia" && r.body.held && !leaks(r.body), r.body);
r = await open(env, "ZenZenZenZenZenZ", { vaultJSON: vj });
ok("a #mega-deals code from the Zenith feed, after the hold: Zenith, seller and price", r.body.item === "Sai" && r.body.w === "Zenith" && r.body.s === "SellerQq", r.body);
r = await open(env, "MegaMegaMegaMega", { vaultJSON: async () => { throw new Error("down"); } });
ok("the feed can't be read: 404, never a guess", r.status === 404 && !leaks(r.body), r);
// recording
const env2 = { ACCOUNTS: kv() }; let ttl = 0; const put0 = env2.ACCOUNTS.put; env2.ACCOUNTS.put = async (k, v, o) => { ttl = o && o.expirationTtl; return put0(k, v); };
const code = await W.linkCode(env2, { item: "Work Gloves", w: "Windia", s: "SellerQq", p: 12345.4, t: (NOW - 10) * 1000 });
ok("a DM's code is kept 30 days", ttl === 30 * 86400 && env2.ACCOUNTS.m.has("link:" + code), ttl);
r = await open(env2, code); ok("a recorded code round-trips: held now", r.body.held && r.body.item === "Work Gloves" && r.body.t === NOW - 10 && !leaks(r.body), r.body);
r = await open(env2, code, { now: () => NOW + 700 }); ok("a recorded code round-trips: open after the hold", r.body.s === "SellerQq" && r.body.p === 12345, r.body);
console.log(fails ? "protected links: " + fails + " failed" : "protected links: all passed"); process.exit(fails ? 1 : 0);

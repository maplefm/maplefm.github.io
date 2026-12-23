// Protected links (owner directive Dec 22 2026, section 14): a link sent inside the members' 10-minute hold carries a
// random code, never the seller or price, and /link/<code> keeps both back until the hold ends, except for a signed-in
// account the hold doesn't apply to (isClub, the same rule as /data/live). Offline: KV, feed, session and clock are
// stand-ins. WORKER_SRC points it at another copy of worker/src (the planted faults in protected-links-faults.py).
// Run: node tests/protected-links-worker.mjs   (exit 1 on any failure)
import fs from "fs"; import path from "path"; import { pathToFileURL } from "url";
const SRC = process.env.WORKER_SRC ? path.resolve(process.env.WORKER_SRC) : path.resolve(path.dirname(new URL(import.meta.url).pathname), "../worker/src");
const W = await import(pathToFileURL(path.join(SRC, "index.js")).href), A = await import(pathToFileURL(path.join(SRC, "alerts.js")).href), HD = await import(pathToFileURL(path.join(SRC, "hold.js")).href);
let fails = 0; const ok = (n, c, x) => { console.log((c ? "ok   " : "FAIL ") + n + (c ? "" : " | " + JSON.stringify(x))); if (!c) fails++; };
const NOW = 1796000000;
const kv = () => { const m = new Map(); return { m, get: async (k, t) => { const v = m.get(k); return v == null ? null : t === "json" ? JSON.parse(v) : v; }, put: async (k, v) => { m.set(k, v); } }; };
const req = (ip) => new Request("https://api.maplefm.gg/link/x", { headers: { "CF-Connecting-IP": ip || "1.2.3.4" } });
// the hold: the real rule (hold.js) on a stand-in market, Work Gloves, Steel Slain and Sai typically 100,000, so 12,345 is a deal
const rule = (typ, feed, at) => async () => { const f = (feed || []).concat({ asof: at || NOW, gaps: [] });      // the posting job has reported by then
  return { table: HD.holdTable({ rows: ["Work Gloves", "Steel Slain", "Sai"].map((item) => ({ item, typ: typ || 100000 })) }), posts: HD.holdPosts(f, at || NOW), feed: f }; };
const deps = (o) => Object.assign({ now: () => NOW, sessionId: async () => null, isClub: async () => false, overLimit: () => false, holdRule: rule() }, o || {});
const open = async (env, code, o) => { const r = await W.linkOpen(req(), env, code, deps(o)); return { status: r.status, body: await r.json().catch(() => null), cache: r.headers.get("Cache-Control") }; };
const SECRET = ["SellerQq", "12345"];
const leaks = (b) => SECRET.some((x) => JSON.stringify(b || {}).includes(x)) || ["s", "p", "c", "r", "where", "n", "count", "q"].some((k) => b && k in b);

// codes
const codes = new Set(); for (let i = 0; i < 20000; i++) codes.add(W.newLinkCode());
ok("codes are 16 URL-safe characters", [...codes].every((c) => /^[A-Za-z0-9_-]{16}$/.test(c)), [...codes].slice(0, 2));
ok("20,000 codes, no repeat", codes.size === 20000, codes.size);

// links
const wl = W.siteLink("watch", "Windia", { item: "Work Gloves", s: "SellerQq", p: 12345, t: NOW, code: "abcdefghijklmnop" });
ok("a watchlist DM link carries the code, no seller and no price", /[?&]L=abcdefghijklmnop/.test(wl) && !/SellerQq|12345|[?&][sp]=/.test(wl), wl);
{ // the watchlist DM itself (worker/src/index.js) builds its link with a code, never with the seller or price
  const src = fs.readFileSync(path.join(SRC, "index.js"), "utf8"), m = src.match(/url: siteLink\("watch",[^\n]*/);
  ok("the watchlist DM builds its link from a code, not the seller or price", m && /code: (d\.lid \|\| )?await linkCode\(/.test(m[0]) && !/siteLink\("watch", [^{]*\{ item: d\.item, (s|p):/.test(m[0]), m && m[0].slice(0, 160)); }
const al = A.alertLink({ item: "Work Gloves", s: "SellerQq", u: 12345, t: NOW }, "abcdefghijklmnop");
ok("a stat-alert link carries the code, no seller and no price", /[?&]L=abcdefghijklmnop/.test(al) && !/SellerQq|12345|[?&][sp]=/.test(al), al);
ok("links sent after the hold (the public feed) are unchanged", W.siteLink("feed", "Windia", { item: "Work Gloves", s: "Bob", p: 9, t: 1 }).includes("&s=Bob&p=9"));

// the route
const env = { ACCOUNTS: kv() };
env.ACCOUNTS.m.set("link:HeldHeldHeldHeld", JSON.stringify({ item: "Work Gloves", w: "Windia", s: "SellerQq", p: 12345, t: NOW - 60 }));
env.ACCOUNTS.m.set("link:PastPastPastPast", JSON.stringify({ item: "Work Gloves", w: "Zenith", s: "SellerQq", p: 12345, t: NOW - 901 }));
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
r = await open(env, "HeldHeldHeldHeld", { now: () => NOW - 60 + 899, holdRule: rule(0, [], NOW + 839) });
ok("never posted: one second before 15 minutes from the scan, still held (the board's rule)", r.body.held === true && r.body.until === NOW - 60 + 900 && !leaks(r.body), r.body);
r = await open(env, "HeldHeldHeldHeld", { now: () => NOW - 60 + 900, holdRule: rule(0, [], NOW + 840) });
ok("never posted: open at 15 minutes from the scan", r.body.s === "SellerQq", r.body);
// thread 02's case (Dec 22): a stat alert sent at the scan, the members' post 12 minutes later. The board holds it to the
// post + 10 minutes (22 minutes after the scan); the code must not open before that
{ const t0 = NOW - 2000, posted = [{ item: "Work Gloves", s: "SellerQq", p: 12345, sent: t0 + 720 }];
  const e3 = { ACCOUNTS: kv() }; e3.ACCOUNTS.m.set("link:StatStatStatStat", JSON.stringify({ item: "Work Gloves", w: "Windia", s: "SellerQq", p: 12345, t: t0 }));
  for (const [m, held] of [[600, true], [1319, true], [1320, false]]) {
    r = await open(e3, "StatStatStatStat", { now: () => t0 + m, holdRule: rule(0, posted, t0 + m) });
    ok("a stat-alert code, posted at 12 minutes: " + (held ? "held" : "open") + " at " + (m / 60).toFixed(2) + " minutes, as on the board", held ? r.body.held === true && !leaks(r.body) : r.body.s === "SellerQq", r.body);
  }
  r = await open(e3, "StatStatStatStat", { now: () => t0 + 600, holdRule: rule(0, posted) });
  ok("a held answer says when it opens (the post + 10 minutes)", r.body.until === t0 + 1320, r.body); }
// the owner, Dec 22: a typical price recalculated after the post never opens a deal early
{ const t0 = NOW - 300, e4 = { ACCOUNTS: kv() };
  e4.ACCOUNTS.m.set("link:DealDealDealDeal", JSON.stringify({ item: "Work Gloves", w: "Windia", s: "SellerQq", p: 12345, q: 1, t: t0 }));
  for (const typ of [100000, 12000, 5000]) {
    r = await open(e4, "DealDealDealDeal", { now: () => t0 + 659, holdRule: rule(typ, [{ item: "Work Gloves", s: "SellerQq", p: 12345, sent: t0 + 60 }], t0 + 659) });
    ok("a deal link stays held to its post + 10 minutes when the typical moves to " + typ, r.body.held === true && !leaks(r.body), r.body);
  }
  r = await open(e4, "DealDealDealDeal", { now: () => t0 + 660, holdRule: rule(5000, [{ item: "Work Gloves", s: "SellerQq", p: 12345, sent: t0 + 60 }], t0 + 660) });
  ok("and opens at its post + 10 minutes", r.body.s === "SellerQq", r.body);
  // a stack: the link and the post show the price each, the hold knows a listing by the price asked for all of it
  e4.ACCOUNTS.m.set("link:StackStackStack1", JSON.stringify({ item: "Work Gloves", w: "Windia", s: "SellerQq", p: 12345, ask: 61725, q: 5, t: t0 }));
  r = await open(e4, "StackStackStack1", { now: () => t0 + 1299, holdRule: rule(0, [{ item: "Work Gloves", s: "SellerQq", p: 12345, ask: 61725, sent: t0 + 700 }], t0 + 1299) });
  ok("a stack's deal link, posted at 11:40: held to its post + 10 minutes", r.body.held === true && r.body.until === t0 + 1300 && !leaks(r.body), r.body);
  // a post after the 15-minute fallback takes nothing back
  e4.ACCOUNTS.m.set("link:LateLateLateLate", JSON.stringify({ item: "Work Gloves", w: "Windia", s: "SellerQq", p: 12345, t: t0 }));
  r = await open(e4, "LateLateLateLate", { now: () => t0 + 902, holdRule: rule(0, [{ item: "Work Gloves", s: "SellerQq", p: 12345, start: t0, sent: t0 + 901 }], t0 + 902) });
  ok("a post after the 15-minute fallback takes nothing back: still open", r.body.s === "SellerQq", r.body);
  // never past 25 minutes from the scan, whatever was recorded
  for (const k of ["DealDealDealDeal", "StackStackStack1", "HeldHeldHeldHeld"]) { r = await open(k === "HeldHeldHeldHeld" ? env : e4, k, { now: () => (k === "HeldHeldHeldHeld" ? NOW - 60 : t0) + 1500, holdRule: async () => ({ table: null, posts: null, feed: null }) });
    ok("25 minutes after the scan every code is open, even with no prices to judge by (" + k.slice(0, 5) + ")", r.body.s === "SellerQq", r.body); }
  r = await open(e4, "DealDealDealDeal", { now: () => t0 + 1499, holdRule: async () => ({ table: null, posts: null, feed: null }) });
  ok("with no prices or feed to judge by, a fresh code is held (late is better than early)", r.body.held === true, r.body); }
// the owner, Dec 22 (second review): a link marked sold, while the same seller has another copy under protection at that price.
// Nothing marks a link sold today, so the records are written here by hand
for (const w of ["Windia", "Zenith"]) {
  const t0 = NOW - 300, e5 = { ACCOUNTS: kv() }, post = [{ item: "Work Gloves", s: "SellerQq", p: 12345, start: t0, sent: t0 + 60 }], key = HD.holdKey("SellerQq", "Work Gloves", 12345);
  // copies: how many of that seller's at that price the board still shows open. The other world has nothing of theirs
  const R = (copies, at) => async (e, x) => { const f = (x === w ? post : []).concat({ asof: at, gaps: [] });
    return { table: HD.holdTable({ rows: [{ item: "Work Gloves", typ: 100000 }], held: x === w ? { [key]: [t0, 5, copies] } : {} }), posts: HD.holdPosts(f, at), feed: f }; };
  e5.ACCOUNTS.m.set("link:SoldSoldSoldSold", JSON.stringify({ item: "Work Gloves", w, s: "SellerQq", p: 12345, q: 1, t: t0, sold: true }));
  e5.ACCOUNTS.m.set("link:SoldElseSoldElse", JSON.stringify({ item: "Work Gloves", w, s: "SellerQq", p: 12399, q: 1, t: t0, sold: true }));
  e5.ACCOUNTS.m.set("acct:1", JSON.stringify({ id: "1" })); e5.ACCOUNTS.m.set("acct:2", JSON.stringify({ id: "2" })); e5.ACCOUNTS.m.set("acct:3", JSON.stringify({ id: "3", locked: true }));
  const club = async (a) => a.id !== "1", as = (id, more) => Object.assign({ now: () => t0 + 659, holdRule: R(1, t0 + 659), sessionId: async () => id, isClub: club }, more);
  for (const [who, id] of [["a visitor", null], ["an account without the role", "1"], ["a locked member", "3"]]) {
    r = await open(e5, "SoldSoldSoldSold", as(id));
    ok(w + ": sold, another copy still protected: " + who + " gets the item only, and until when", r.body.held === true && r.body.until === t0 + 660 && !r.body.sold && !leaks(r.body), r.body);
  }
  r = await open(e5, "SoldSoldSoldSold", as("2")); ok(w + ": the same link opens for a member", !r.body.held && r.body.sold === true && r.body.s === "SellerQq", r.body);
  r = await open(e5, "SoldSoldSoldSold", as(null, { now: () => t0 + 660, holdRule: R(1, t0 + 660) })); ok(w + ": and for everyone at the post + 10 minutes", !r.body.held && r.body.sold === true && r.body.s === "SellerQq", r.body);
  r = await open(e5, "SoldSoldSoldSold", as(null, { holdRule: R(0, t0 + 659) })); ok(w + ": sold and no other copy left: public at once", !r.body.held && r.body.sold === true && r.body.s === "SellerQq", r.body);
  r = await open(e5, "SoldElseSoldElse", as(null)); ok(w + ": sold at another price than the protected copy: public at once", !r.body.held && r.body.s === "SellerQq" && r.body.p === 12399, r.body);
  r = await open(e5, "SoldSoldSoldSold", as(null, { holdRule: async () => ({ table: null, posts: null, feed: null }) })); ok(w + ": sold, but nothing to tell by: held", r.body.held === true && !leaks(r.body), r.body);
}
{ // the seller has two copies at that price and the other one is the deal, by its stats: this copy's link waits as well
  const t0 = NOW - 300, e6 = { ACCOUNTS: kv() }, X = (a) => ({ SLOTS: 5, UP: 0, ATT: a }), row = (x) => ({ s: "SellerQq", i: "Work Gloves", p: 12345, q: 1, t: t0, x });
  const R = (at) => async () => ({ table: HD.holdTable({ rows: [{ item: "Work Gloves", typ: 9000, hl: [[30000, 5, 0, { ATT: 4 }]] }] }), posts: HD.holdPosts([{ asof: at, gaps: [] }], at), feed: [] });
  e6.ACCOUNTS.m.set("link:TwinTwinTwinTwin", JSON.stringify({ item: "Work Gloves", w: "Zenith", s: "SellerQq", p: 12345, q: 1, t: t0, x: X(2) }));
  const see = (at, rows) => ({ now: () => at, holdRule: R(at), fastLooks: async (e, w) => (w === "Zenith" ? HD.listings([{ at: new Date(t0 * 1000).toISOString(), rows }], at) : new Map()) });
  r = await open(e6, "TwinTwinTwinTwin", see(t0 + 899, [row(X(2)), row(X(4))])); ok("another copy at that price is a deal by its stats: this copy's link is held too, and says until when", r.body.held === true && r.body.until === t0 + 900 && !leaks(r.body), r.body);
  r = await open(e6, "TwinTwinTwinTwin", see(t0 + 900, [row(X(2)), row(X(4))])); ok("and opens with it", r.body.s === "SellerQq", r.body);
  // the other copy was scanned 5 minutes after this link was made: the link follows the listing's clock, not its own
  const late = Object.assign(row(X(4)), { t: t0 + 300 });
  for (const [m, held] of [[299, false], [300, true], [1199, true], [1200, false]]) { r = await open(e6, "TwinTwinTwinTwin", see(t0 + m, m < 300 ? [row(X(2))] : [row(X(2)), late]));
    ok("a second copy, a deal, 5 minutes after the link was made: " + (held ? "held" : "open") + " at " + (m / 60).toFixed(1) + " minutes", held ? r.body.held === true && !leaks(r.body) : r.body.s === "SellerQq", r.body); }
  const next = Object.assign(row(X(4)), { t: t0 + 7200 }); r = await open(e6, "TwinTwinTwinTwin", see(t0 + 7260, [row(X(2)), next])); ok("two hours after the link was made: the same", r.body.held === true && !leaks(r.body), r.body);
  r = await open(e6, "TwinTwinTwinTwin", see(t0 + 60, [row(X(2))])); ok("no such copy: open at once", r.body.s === "SellerQq", r.body); }
{ // one rule for every public path: the link asks hold.js and isClub, exactly as /data/live does
  const src = fs.readFileSync(path.join(SRC, "index.js"), "utf8"), lo = src.slice(src.indexOf("export async function linkOpen"), src.indexOf("export function siteLink"));
  ok("/link uses the board's hold rule (holdRule, isHeld, heldUntil) and no private timer", /holdRule\)\(env, w\)/.test(lo) && /isHeld\(rec\.sold && R\.table \? Object\.assign\(\{ so: true \}, row\) : row, R\.table, R\.posts, nowS, looks \? looks\.came : 0, looks\)/.test(lo) && /heldUntil\(row/.test(lo) && !/<\s*HOLD_S\b/.test(lo), lo.slice(0, 120));
  ok("/link and /data/live decide members with the same isClub", /isClub\)\(acct, env\)/.test(lo) && /const club = acct \? await isClub\(acct, env\)/.test(src), "");
}

r = await open(env, "NoSuchCodeAtAll1"); ok("an unknown code is 404 and names nothing", r.status === 404 && !leaks(r.body), r);
r = await open(env, "../../etc/passwd"); ok("a malformed code is 404", r.status === 404, r);
r = await open(env, "short"); ok("a short code is 404", r.status === 404, r);
r = await W.linkOpen(req(), env, "HeldHeldHeldHeld", deps({ overLimit: () => true })); ok("too many lookups from one address: 429", r.status === 429, r.status);
{ let asked = null; await W.linkOpen(req(), env, "HeldHeldHeldHeld", deps({ overLimit: (k, n, s) => { asked = [k, n, s]; return false; } }));
  ok("guessing is limited: at most 120 lookups per 10 minutes from one address", asked && /^lk:/.test(asked[0]) && asked[1] <= 120 && asked[2] >= 600, asked); }
{ let reads = 0; const e2 = { ACCOUNTS: { get: async () => { reads++; return null; } } };
  for (const c of ["../../etc/passwd", "short", "HeldHeldHeldHel!", "HeldHeldHeldHeldX"]) await W.linkOpen(req(), e2, c, deps({ holdRule: async () => { reads++; return {}; } }));
  ok("a malformed code is turned away before any store or feed is read", reads === 0, reads); }
// the pump's #mega-deals codes, from the deal feed
const feedW = [{ key: "k1", item: "Steel Slain", s: "SellerQq", p: 12345, q: 1, t: NOW - 30, start: NOW - 200, sent: NOW - 29, lid: "MegaMegaMegaMega" }], feedZ = [{ key: "k2", item: "Sai", s: "SellerQq", p: 12345, q: 1, t: NOW - 1000, start: NOW - 1100, sent: NOW - 999, lid: "ZenZenZenZenZenZ" }];
const both = async (e, w) => rule(0, w === "Zenith" ? feedZ : feedW)();
r = await open(env, "MegaMegaMegaMega", { holdRule: both });   // the feed that knows the code also says when it was posted
ok("a #mega-deals code from the Windia feed, inside the hold: item only", r.body.item === "Steel Slain" && r.body.w === "Windia" && r.body.held && !leaks(r.body), r.body);
ok("a #mega-deals code opens at its post + 10 minutes", r.body.until === NOW - 29 + 600, r.body);
r = await open(env, "ZenZenZenZenZenZ", { holdRule: both });
ok("a #mega-deals code from the Zenith feed, after the hold: Zenith, seller and price", r.body.item === "Sai" && r.body.w === "Zenith" && r.body.s === "SellerQq", r.body);
// the post failed and nobody knows the listing: the wait still counts from the scan, not from when the job ran
const late = [{ key: "k3", item: "Sai", s: "SellerQq", p: 12345, q: 1, t: NOW - 600, start: NOW - 1500, lid: "LateLateLateLate" }], lost = () => async (e, w) => ({ table: null, posts: null, feed: w === "Windia" ? late : [] });
r = await open(env, "LateLateLateLate", { holdRule: lost() }); ok("a feed code 25 minutes after its scan is public, whatever isn't known", !r.body.held && r.body.s === "SellerQq", r.body);
r = await open(env, "LateLateLateLate", { now: () => NOW - 1, holdRule: lost() }); ok("and one second earlier it isn't", r.body.held === true && !leaks(r.body) && r.body.until === NOW, r.body);
r = await open(env, "MegaMegaMegaMega", { holdRule: async () => { throw new Error("down"); } });
ok("the feed can't be read: 404, never a guess", r.status === 404 && !leaks(r.body), r);
// recording
const env2 = { ACCOUNTS: kv() }; let ttl = 0; const put0 = env2.ACCOUNTS.put; env2.ACCOUNTS.put = async (k, v, o) => { ttl = o && o.expirationTtl; return put0(k, v); };
const code = await W.linkCode(env2, { item: "Work Gloves", w: "Windia", s: "SellerQq", p: 12345.4, t: (NOW - 10) * 1000 });
ok("a DM's code is kept 30 days", ttl === 30 * 86400 && env2.ACCOUNTS.m.has("link:" + code), ttl);
r = await open(env2, code); ok("a recorded code round-trips: held now", r.body.held && r.body.item === "Work Gloves" && r.body.t === NOW - 10 && !leaks(r.body), r.body);
r = await open(env2, code, { now: () => NOW + 900, holdRule: rule(0, [], NOW + 890) }); ok("a recorded code round-trips: open after the hold", r.body.s === "SellerQq" && r.body.p === 12345, r.body);
console.log(fails ? "protected links: " + fails + " failed" : "protected links: all passed"); process.exit(fails ? 1 : 0);

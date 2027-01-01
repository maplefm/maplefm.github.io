// Who sells on the player market stays between the two people in a deal (Dec 22 2026): no public answer carries a Discord ID,
// nor the Discord address of a picture, which has the ID in it. Runs the real Worker on Node's built-in SQLite with made-up
// accounts. WORKER_SRC points it at another copy of worker/src.  node --experimental-sqlite tests/market-private.mjs
import { DatabaseSync } from "node:sqlite"; import path from "path"; import { pathToFileURL } from "url";
const SRC = path.resolve(process.env.WORKER_SRC || path.join(path.dirname(new URL(import.meta.url).pathname), "../worker/src"));
let fails = 0, n = 0; const ok = (t, c, x) => { n++; console.log((c ? "ok   " : "FAIL ") + t + (c ? "" : " | " + JSON.stringify(x).slice(0, 500))); if (!c) fails++; };
// made-up accounts, IDs of the real length
const SELLER = "900000000000000101", BUYER = "900000000000000202", OTHER = "900000000000000303", HASH = "a_0123456789abcdef0123456789abcdef", FACE = (id) => `https://cdn.discordapp.com/avatars/${id}/${HASH}.png?size=64`;
const acct = (id, name) => ({ id, name, username: name.toLowerCase(), avatar: FACE(id), ign: name.slice(0, 10), discordCreated: 1, inGuild: true, roles: ["r1"], kofiTotal: 500, watchers: [{ hid: "abcd1234" + id }], twitch: null });
const A = { [SELLER]: acct(SELLER, "Madeseller"), [BUYER]: acct(BUYER, "Madebuyer"), [OTHER]: acct(OTHER, "Madeother") };
const leak = (t) => [SELLER, BUYER, OTHER].filter((i) => t.includes(i)).concat(/cdn\.discordapp\.com|discord\.com\/users\/\d/.test(t) ? ["a Discord address"] : [], t.includes(HASH) ? ["the picture's Discord name"] : []);
const db = new DatabaseSync(":memory:");
const stmt = (sql) => { let args = []; const o = { bind: (...a) => { args = a.map((v) => (v === undefined ? null : v)); return o; }, first: async () => db.prepare(sql).get(...args) || null, all: async () => ({ results: db.prepare(sql).all(...args) }), run: async () => { const r = db.prepare(sql).run(...args); return { meta: { changes: Number(r.changes) } }; } }; return o; };
const kv = new Map(Object.values(A).map((a) => ["acct:" + a.id, JSON.stringify(a)]));
const KV = { get: async (k, t) => { const v = kv.get(k); return v == null ? null : (t && t.type || t) === "json" ? JSON.parse(v) : v; }, getWithMetadata: async () => ({ value: null }), put: async (k, v) => { kv.set(k, String(v)); }, delete: async (k) => { kv.delete(k); }, list: async ({ prefix = "" } = {}) => ({ keys: [...kv.keys()].filter((k) => k.startsWith(prefix)).map((name) => ({ name })), list_complete: true }) };
const env = { SITE: "https://maplefm.gg", SESSION_SECRET: "made-up", DISCORD_BOT_TOKEN: "t", ADMIN_IDS: "", ACCOUNTS: KV, INBOX_DB: { prepare: stmt, batch: async (ps) => { const r = []; for (const p of ps) r.push(await p.run()); return r; } } };
const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 1, 2, 3]); let asked = [], face = () => new Response(PNG, { headers: { "Content-Type": "image/png", "X-Upstream": SELLER } }), tid = 500;
globalThis.caches = { default: { match: async () => null, put: async () => {} } };
globalThis.fetch = async (u, o) => {
  u = String(u); const m = (o && o.method) || "GET"; if (/cdn\.discordapp\.com|example\.com/.test(u)) { asked.push(u); return face(); }
  if (m === "POST" && /\/threads$/.test(u)) return Response.json({ id: String(++tid), name: "post" });
  if (/\/roles$/.test(u)) return Response.json([{ id: "r1", name: "Supporter" }]);
  if (/\/members\?/.test(u)) return Response.json(Object.values(A).map((a) => ({ user: { id: a.id, username: a.username, avatar: HASH }, roles: ["r1"] })));
  if (/\/channels\/\w+$/.test(u)) return Response.json({ available_tags: [] });
  return new Response("{}", { status: /discord/.test(u) ? 200 : 404 });
};
const M = await import(pathToFileURL(path.join(SRC, "market.js")).href), W = (await import(pathToFileURL(path.join(SRC, "index.js")).href)).default;
const call = async (who, method, p, body) => { const url = new URL("https://api.maplefm.gg" + p); const r = await M.marketRoute(new Request(url, { method, body: body ? JSON.stringify(body) : undefined, headers: { "Content-Type": "application/json" } }), env, url, url.pathname, { whoami: async () => (who ? A[who] : null), isAdmin: () => false, overLimit: () => false, rows: [{ item: "Cromi", kind: "sale", typ: 1300000 }, { item: "Pan Lid", kind: "sale", typ: 9000 }], findRows: () => [], abbr: {}, splitRoll: () => null, dmAdmins: async () => {} }); const t = await r.text(); let j = null; try { j = JSON.parse(t); } catch (e) {} return { s: r.status, t, j, h: [...r.headers].join("\n") }; };

let r = await call(SELLER, "POST", "/market", { item: "Cromi", price: 900000, ign: "Madesell", world: "Windia" }); const id = r.j && r.j.listing && r.j.listing.id; ok("a listing is made", r.s === 200 && !!id, r.t);
r = await call(SELLER, "POST", "/market", { item: "Pan Lid", price: 5000, ign: "Madesell", world: "Windia" }); const id2 = r.j.listing.id;
db.prepare("UPDATE market_listings SET seller_avatar = '' WHERE id = ?").run(id2);
for (const [w, who] of [["signed out", null], ["another member", OTHER]]) for (const p of ["/market", "/market?world=both", "/market?item=Cromi", "/market/" + id, "/market/" + id2]) { r = await call(who, "GET", p); ok(`${p.replace(id, "<id>").replace(id2, "<id2>")}, ${w}: names no account`, r.s === 200 && !leak(r.t).length, [r.s, leak(r.t)]); }
r = await call(null, "GET", "/market/" + id); ok("still says the name, in-game name, picture and post", r.j.seller.name === "Madeseller" && r.j.ign === "Madesell" && r.j.seller.avatar === "https://api.maplefm.gg/market/" + id + "/face" && /discord\.com\/channels\//.test(r.j.thread), r.j);
r = await call(null, "GET", "/market/" + id2); ok("no picture: none is promised", r.j.seller.avatar === "", r.j.seller);

// the picture
r = await call(null, "GET", "/market/" + id + "/face"); ok("the picture comes from our own address, as a picture", r.s === 200 && /content-type,image\/png/i.test(r.h) && asked[0] === FACE(SELLER), [r.s, r.h, asked]); ok("a browser is told not to guess what it is", /x-content-type-options,nosniff/i.test(r.h), r.h); ok("nothing of Discord's answer but the picture goes out", !leak(r.h).length && !/upstream/i.test(r.h), r.h);
for (const [t, f] of [["a page instead of a picture", () => new Response("<b>" + SELLER, { headers: { "Content-Type": "text/html" } })], ["an SVG, which can carry a script", () => new Response("<svg xmlns='http://www.w3.org/2000/svg'/>", { headers: { "Content-Type": "image/svg+xml" } })], ["a move to another address", () => new Response(null, { status: 302, headers: { Location: FACE(SELLER) } })], ["gone", () => new Response("no " + SELLER, { status: 404 })], ["empty", () => new Response("", { headers: { "Content-Type": "image/png" } })], ["far too big", () => new Response(new Uint8Array(2e6), { headers: { "Content-Type": "image/png" } })], ["no connection", () => { throw new Error(FACE(SELLER)); }]]) { face = f; r = await call(null, "GET", "/market/" + id + "/face"); ok("Discord answers with " + t + ": not found, nothing told", r.s === 404 && !leak(r.t + r.h).length, [r.s, r.t, r.h]); }
face = () => new Response(PNG, { headers: { "Content-Type": "image/png" } }); asked = [];
db.prepare("UPDATE market_listings SET seller_avatar = 'https://example.com/x.png' WHERE id = ?").run(id2); r = await call(null, "GET", "/market/" + id2 + "/face"); ok("only Discord's pictures are ever fetched", r.s === 404 && !asked.length, [r.s, asked]); r = await call(null, "GET", "/market/" + id2); ok("nor is another address handed out", r.j.seller.avatar === "", r.j.seller);
db.prepare("UPDATE market_listings SET seller_avatar = ? WHERE id = ?").run("https://example.com/?" + FACE(SELLER), id2); r = await call(null, "GET", "/market/" + id2 + "/face"); ok("nor another address with Discord's inside it", r.s === 404 && !asked.length, [r.s, asked]);
r = await call(null, "GET", "/market/0123456789/face"); ok("a listing that isn't there", r.s === 404 && !asked.length, r.s);

// a deal: the two people in it, and nobody else
r = await call(OTHER, "POST", "/market/" + id + "/offer", { price: 800000, ign: "Madeother" }); ok("an offer tells the buyer nothing about the account", r.s === 200 && !r.t.includes(SELLER), r.t);
r = await call(SELLER, "GET", "/market/" + id); ok("the seller sees who offered", r.t.includes(OTHER), r.t); r = await call(BUYER, "GET", "/market/" + id); ok("another member doesn't", !leak(r.t).length, leak(r.t));
r = await call(BUYER, "POST", "/market/" + id + "/buy", { ign: "Madebuyer" }); ok("the buyer can message the seller", r.s === 200 && r.j.seller.id === SELLER, r.t);
r = await call(BUYER, "GET", "/market/" + id); ok("and after a refresh too", r.j.iAmBuyer === true && r.j.seller.id === SELLER, r.j.seller);
for (const [w, who] of [["signed out", null], ["somebody whose offer is open", OTHER]]) { r = await call(who, "GET", "/market/" + id); ok("on hold, " + w + ": neither side is named", !r.t.includes(SELLER) && !r.t.includes(BUYER) && !/cdn\.discord/.test(r.t), r.t); }
r = await call(null, "GET", "/market"); ok("on hold, the list: neither side is named", !leak(r.t).length, leak(r.t));
r = await call(SELLER, "POST", "/market/" + id + "/release", {}); r = await call(BUYER, "GET", "/market/" + id); ok("the hold ended: the buyer isn't told any more", !r.t.includes(SELLER), r.j.seller);
r = await call(SELLER, "GET", "/market?mine=1"); ok("my own listings still work", r.j.signedIn && r.j.me.id === SELLER && r.j.listings.length === 2, r.t);
r = await call(SELLER, "POST", "/market/" + id + "/delete", {}); asked = []; r = await call(null, "GET", "/market/" + id + "/face"); ok("a deleted listing's picture is gone", r.s === 404 && !asked.length, r.s);

// permission is the server's: asking in other ways tells a member nothing about the seller
const lid = db.prepare("SELECT id FROM market_listings WHERE status = 'active' ORDER BY created DESC").get().id, says = async (who, p, b, method = "POST") => { const x = await call(who, method, p, b); return [x.s, x.t.includes(SELLER), leak(x.t + x.h).length]; };
for (const [t, who, p, b] of [["buying signed out", null, "/buy", { ign: "Madeother" }], ["an offer over the price", OTHER, "/offer", { price: 9e9, ign: "Madeother" }], ["confirming somebody else's trade", OTHER, "/confirm", { ok: true }], ["editing it", OTHER, "/edit", { price: 1 }], ["ending a hold", OTHER, "/release", {}], ["marking it sold", OTHER, "/sold", {}], ["deleting it", OTHER, "/delete", {}], ["renewing it", OTHER, "/renew", {}], ["reporting it", OTHER, "/report", { why: "made up" }]]) { const x = await says(who, "/market/" + lid + p, b); ok("not told by " + t + " (" + x[0] + ")", x[0] > 0 && !x[1] && !x[2], x); }
for (const q of ["?mine=1", "?mine=1&seller=" + SELLER, "?admin=1", "?seller=1&id=1"]) { const x = await says(OTHER, "/market" + q, undefined, "GET"); ok("not told by /market" + q.replace(SELLER, "<id>"), x[0] === 200 && !(q.includes("mine") ? x[1] : x[2]), x); }
await call(BUYER, "POST", "/market/" + lid + "/buy", { ign: "Madebuyer" }); r = await call(OTHER, "POST", "/market/" + lid + "/buy", { ign: "Madeother" }); ok("the second to press Buy isn't told either side", r.s === 409 && !r.t.includes(SELLER) && !r.t.includes(BUYER), r.t);
r = await call(SELLER, "POST", "/market/" + lid + "/sold", {}); r = await call(BUYER, "GET", "/market/" + lid); ok("sold: the buyer still knows the seller", r.j.seller.id === SELLER, r.j.seller); for (const who of [null, OTHER]) { r = await call(who, "GET", "/market/" + lid); ok("sold: nobody else does", !leak(r.t).length, leak(r.t)); }
// an offer that was taken back: the seller no longer has that buyer's number
r = await call(SELLER, "POST", "/market", { item: "Cromi", price: 700000, ign: "Madesell", world: "Windia" }); const id3 = r.j.listing.id; r = await call(OTHER, "POST", "/market/" + id3 + "/offer", { price: 500000, ign: "Madeother" }); const oid = (r.j.offer || {}).id || db.prepare("SELECT id FROM market_offers WHERE listing_id = ? AND status = 'open'").get(id3).id;
await call(OTHER, "POST", "/market/" + id3 + "/offer/" + oid + "/withdraw", {}); r = await call(SELLER, "GET", "/market/" + id3); ok("an offer taken back: the seller no longer gets that member's ID", !r.t.includes(OTHER), r.t);
// words a player typed, or a mention pasted into a Discord post, on the list, the listing, and the shared link with its preview
db.prepare("UPDATE market_listings SET note = ?, detail = ?, stats = ?, seller_name = ? WHERE id = ?").run("pm " + SELLER + " or discord.com/users/" + SELLER + " today", "ATT 12 " + SELLER, "+5 ATT " + SELLER, "Made" + SELLER, id3);
for (const p of ["/market", "/market/" + id3]) { r = await call(null, "GET", p); ok("a number typed in the note, stats, details or name stays out of " + p.replace(id3, "<id>"), !r.t.includes(SELLER) && /\+5 ATT/.test(r.t) && /pm or/.test(r.t) && /today/.test(r.t), r.t); }
{ const x = await M.marketShare(env, id3), t = await x.text(); ok("and out of the shared link and its preview", x.status === 200 && !t.includes(SELLER) && !/cdn\.discordapp/.test(t) && /Cromi/.test(t) && /today/.test(t), t); }
for (const p of ["/market", "/market/" + id3, "/market/" + id3 + "/face"]) { const x = await call(null, "GET", p), c = (/cache-control,(.*)/i.exec(x.h) || [])[1] || "none", age = +(/max-age=(\d+)/.exec(c) || [])[1] || 0; ok("no cache holds the old " + p.replace(id3, "<id>") + " for long (" + c + ")", /face/.test(p) || age <= 60, c); }

// every other answer that needs no sign-in: same made-up accounts, asked through the whole Worker
const SWEEP = ["/", "/me", "/market", "/market?world=both", "/market?mine=1", "/market/" + id2, "/l/" + id2, "/market/stats", "/shop?ign=madesell", "/shop?q=ma", "/public/links", "/public/supporters", "/public/stats", "/public/scanners", "/public/beacons", "/public/popular", "/public/gone", "/public/kofi-income", "/public/earners", "/public/quest-reports", "/public/coin", "/scanners/presence", "/buyer/focus", "/earn/rate", "/earn/status", "/data/fast", "/data/feed-status", "/data/snap-status?w=windia", "/deals/mega", "/scan/hunt", "/admin", "/admin/overview", "/quest/reports/mine", "/me/quests", "/me/build", "/me/alerts", "/me/settings"];
let good = 0; for (const p of SWEEP) { let t = "", s = 0, h = ""; try { const x = await W.fetch(new Request("https://api.maplefm.gg" + p, { headers: { "CF-Connecting-IP": "203.0.113." + (good % 200) } }), env, { waitUntil: () => {} }); s = x.status; t = await x.text(); h = [...x.headers].join("\n"); } catch (e) { s = -1; t = String(e); } if (s === 200) good++; const L = leak(t + h); ok("signed out, " + p.replace(id2, "<id>") + " (" + s + "): names no account", s > 0 && !L.length, [s, L, t.slice(0, 200)]); }
ok("most of them really answered", good >= 20, good);
console.log(n - fails + " of " + n + " passed"); process.exit(fails ? 1 : 0);

// The player market by world (Nov 29 2026): every listing is Windia's or Zenith's, lists show one world, each world's
// listings post in its own #selling forum and deal alerts in its own #mega-deals, judged by its own board's prices.
// Runs the real market code on Node's built-in SQLite standing in for Cloudflare D1.
import { DatabaseSync } from "node:sqlite";
import { marketRoute, dealAlerts, marketCommand, SELL_FORUM } from "../worker/src/market.js";
let fails = 0; const ok = (n, c, x) => { console.log((c ? "ok   " : "FAIL ") + n + (c ? "" : " | " + JSON.stringify(x))); if (!c) fails++; };
const db = new DatabaseSync(":memory:");
const stmt = (sql) => { let args = []; const o = { bind: (...a) => { args = a.map((v) => v === undefined ? null : v); return o; },
  first: async () => db.prepare(sql).get(...args) || null, all: async () => ({ results: db.prepare(sql).all(...args) }), run: async () => db.prepare(sql).run(...args) }; return o; };
const D1 = { prepare: stmt, batch: async (ps) => { for (const p of ps) await p.run(); } };
const kv = { "worlds:ids": JSON.stringify({ at: 1, roles: { Windia: "RW", Zenith: "RZ", Both: "RB", mega: {} }, cats: { Windia: "CW", Zenith: "CZ" },
  Windia: { selling: SELL_FORUM, mega: "MEGAW", talk: "TW", feed: "FW" }, Zenith: { selling: "SELLZ", mega: "MEGAZ", talk: "TZ", feed: "FZ" } }) };
const env = { INBOX_DB: D1, DISCORD_BOT_TOKEN: "t", ACCOUNTS: { get: async (k, t) => kv[k] == null ? null : t === "json" ? JSON.parse(kv[k]) : kv[k], put: async (k, v) => { kv[k] = v; }, delete: async (k) => { delete kv[k]; }, list: async () => ({ keys: [], list_complete: true }) } };
const posts = []; let tid = 100;
globalThis.fetch = async (url, o) => {
  url = String(url); const m = (o && o.method) || "GET";
  if (m === "POST" && /\/threads$/.test(url)) { const id = String(++tid); posts.push(["thread", url.split("/channels/")[1].split("/")[0], JSON.parse(o.body), id]); return new Response(JSON.stringify({ id, name: JSON.parse(o.body).name })); }
  if (m === "POST") { posts.push(["msg", url, JSON.parse(o.body || "{}")]); return new Response("{}"); }
  if (m === "PATCH") { posts.push(["patch", url, JSON.parse(o.body || "{}")]); return new Response("{}"); }
  if (/\/channels\/\w+$/.test(url)) return new Response(JSON.stringify({ available_tags: [{ id: "t1", name: "Etc" }, { id: "t2", name: "Sold" }] }));
  return new Response("{}");
};
const me = { id: "111", name: "Seller", ign: "Sellerguy", discordCreated: 1 };
const rows = [{ item: "Cromi", typ: 1000000 }, { item: "Pan Lid", typ: 150000 }];
const ctx = { whoami: async () => me, isAdmin: () => false, overLimit: () => false, rows, findRows: () => [], abbr: {}, splitRoll: () => null };
const call = async (method, path, body, q) => { const url = new URL("https://api.test" + path + (q || "")); const req = new Request(url, { method, body: body ? JSON.stringify(body) : undefined, headers: { "Content-Type": "application/json" } }); const r = await marketRoute(req, env, url, path, ctx); return [r.status, await r.json()]; };
let [st, d] = await call("POST", "/market", { item: "Cromi", price: 900000, ign: "Sellerguy" });
ok("a listing without a world is refused", st === 400 && /world/i.test(d.error), [st, d]);
[st, d] = await call("POST", "/market", { item: "Cromi", price: 900000, ign: "Sellerguy", world: "Windia" });
const wid = d.listing && d.listing.id;
ok("a Windia listing is made", st === 200 && d.listing.world === "Windia", d);
ok("and posted in Windia's #selling", posts.some((p) => p[0] === "thread" && p[1] === SELL_FORUM), posts.map((p) => p.slice(0, 2)));
posts.length = 0;
[st, d] = await call("POST", "/market", { item: "Pan Lid", price: 100000, ign: "Sellerguy", world: "Zenith" });
const zid = d.listing && d.listing.id;
ok("a Zenith listing is made", st === 200 && d.listing.world === "Zenith", d);
ok("and posted in Zenith's #selling, not Windia's", posts.some((p) => p[0] === "thread" && p[1] === "SELLZ") && !posts.some((p) => p[0] === "thread" && p[1] === SELL_FORUM), posts.map((p) => p.slice(0, 2)));
[st, d] = await call("POST", "/market", { item: "Pan Lid", price: 100000, ign: "Sellerguy", world: "Mars" });
ok("a made-up world is refused", st === 400, [st, d]);
// a listing from before the split has no world: it's Windia's
db.prepare("INSERT INTO market_listings (id, seller_id, item, qty, price, created, updated, expires, status, source) VALUES ('aaaaaaaaaa', '222', 'Pan Lid', 1, 120000, ?, ?, ?, 'active', 'site')").run(Date.now() / 1000 | 0, Date.now() / 1000 | 0, (Date.now() / 1000 | 0) + 86400);
const ids = (r) => r.listings.map((l) => l.id).sort().join(",");
const [, lw] = await call("GET", "/market", null, "?world=Windia"), [, lz] = await call("GET", "/market", null, "?world=Zenith"), [, ln] = await call("GET", "/market"), [, lb] = await call("GET", "/market", null, "?world=both");
ok("Windia's list: Windia and the old listing, no Zenith", ids(lw) === [wid, "aaaaaaaaaa"].sort().join(","), ids(lw));
ok("Zenith's list: Zenith only", ids(lz) === zid, ids(lz));
ok("a page that doesn't say gets Windia's, never mixed", ids(ln) === ids(lw), ids(ln));
ok("both, when asked", lb.listings.length === 3, lb.listings.length);
ok("the old listing reads as Windia", lw.listings.find((l) => l.id === "aaaaaaaaaa").world === "Windia");
posts.length = 0;
[st, d] = await call("POST", "/market/" + wid + "/edit", { world: "Zenith" });
ok("moving a listing to Zenith", st === 200 && d.listing.world === "Zenith", [st, d]);
ok("moves its post to Zenith's #selling", posts.some((p) => p[0] === "thread" && p[1] === "SELLZ"), posts.map((p) => p.slice(0, 2)));
await call("POST", "/market/" + wid + "/edit", { world: "Windia" });
// deal alerts: each listing against its own world's board, posted in its own world's mega-deals
db.prepare("UPDATE market_listings SET deal_sent = NULL").run();
posts.length = 0;
const dctx = { rowsFor: async (w) => w === "Zenith" ? [{ item: "Pan Lid", typ: 200000 }, { item: "Cromi", typ: 3000000 }] : rows };
const r = await dealAlerts(env, dctx);
ok("a Zenith listing at half Zenith's typical goes to Zenith's mega-deals", posts.some((p) => p[0] === "thread" && p[1] === "MEGAZ" && /Pan Lid/.test(JSON.stringify(p[2]))), posts.map((p) => p.slice(0, 2)));
ok("a Windia listing 10% under Windia's typical isn't a deal (Zenith's higher price never judges it)", !posts.some((p) => /Cromi/.test(JSON.stringify(p))), posts.map((p) => p.slice(0, 2)));
ok("the old Windia listing 20% under isn't a deal at 25%", !posts.some((p) => p[1] === "MEGAW" && /120,000/.test(JSON.stringify(p[2]))), r);
// /sell and /market from Discord: the channel's world, else the member's role
const it = (name, channel, roles, options) => ({ data: { name, options }, channel_id: channel, member: { roles, user: { id: "333", username: "z" } } });
let res = await marketCommand(env, it("sell", "TZ", [], [{ name: "item", value: "Cromi" }, { name: "price", value: "2m" }, { name: "ign", value: "Zguy" }]), ctx);
const made = db.prepare("SELECT world FROM market_listings WHERE seller_id = '333'").get();
ok("/sell in Zenith's market-talk lists on Zenith", made && made.world === "Zenith", [made, res.data && res.data.content]);
res = await marketCommand(env, it("market", "TZ", [], []), ctx);
const txt = JSON.stringify(res);
ok("/market in a Zenith channel shows Zenith listings only", /Zenith/.test(txt) && !/900,000/.test(txt), txt.slice(0, 300));
res = await marketCommand(env, it("sell", "GENERAL", ["RZ"], [{ name: "item", value: "Pan Lid" }, { name: "price", value: "90k" }, { name: "ign", value: "Zguy" }]), ctx);
ok("/sell outside a market channel follows a Zenith-only member's role", db.prepare("SELECT world FROM market_listings WHERE seller_id = '333' AND item = 'Pan Lid'").get().world === "Zenith");
process.exit(fails ? 1 : 0);

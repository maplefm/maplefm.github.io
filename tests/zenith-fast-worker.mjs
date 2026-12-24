// Zenith's fast lane, the Worker's half (Nov 29 2026): /inbox/zflush posts the pump's new Zenith Mega Deals at once,
// each once across the fast and 5-minute paths (one claim in D1), waits out a rate limit and keeps the post queued if
// it's still limited, never posts market-feed early, and turns off with zfast:off. The fast lane keeps Zenith's rows
// apart: Windia's board and deal check never see them, Zenith's see only them.
import { zenithFlush, zenithOutbox } from "../worker/src/index.js";
import { fastDocs } from "../worker/src/fast.js";
let fails = 0; const ok = (n, c, x) => { console.log((c ? "ok   " : "FAIL ") + n + (c ? "" : " | " + JSON.stringify(x))); if (!c) fails++; };
// a tiny D1: the zposted claims, and the fast table
const zp = new Set(), fast = [];
const D1 = { prepare: (sql) => { const st = { args: [], bind: (...a) => { st.args = a; return st; },
  run: async () => { if (/INSERT OR IGNORE INTO zposted/.test(sql)) { const k = st.args[0]; if (zp.has(k)) return { meta: { changes: 0 } }; zp.add(k); return { meta: { changes: 1 } }; } if (/DELETE FROM zposted WHERE k/.test(sql)) zp.delete(st.args[0]); return { meta: { changes: 0 } }; },
  first: async () => null, all: async () => ({ results: /FROM fast/.test(sql) ? fast : [] }) }; return st; }, batch: async () => [] };
const kv = {}; const env = { DISCORD_BOT_TOKEN: "t", DISCORD_API: "https://d.test", INBOX_PULL_KEY: "k123", INBOX_DB: D1, ACCOUNTS: { get: async (k, t) => kv[k] == null ? null : t === "json" ? JSON.parse(kv[k]) : kv[k], put: async (k, v) => { kv[k] = v; }, delete: async (k) => { delete kv[k]; } } };
let limited = 0, fail5 = 0, unclear = 0; const posts = [];
globalThis.fetch = async (url, o) => {
  if (/\/guilds\//.test(url)) return new Response("[]");
  if (fail5 > 0) { fail5--; unclear++; return new Response("", { status: 502 }); }
  if (limited > 0) { limited--; return new Response(JSON.stringify({ retry_after: 0.01 }), { status: 429 }); }
  posts.push([url, JSON.parse(o.body)]); return new Response("{}", { status: 200 });
};
env.ACCOUNTS.put("worlds:ids", JSON.stringify({ Zenith: { mega: "MEGA", feed: "FEED" }, Windia: {} }));
const t = Math.floor(Date.now() / 1000);
const deal = (id, ago) => ({ id, t: t - ago, kind: "mega_deals", embeds: [{ title: "Mega deal", description: "Cromi " + id, url: "https://maplefm.gg/?q=Cromi&w=zenith&ref=dc-mega-zenith" }], thread: "Cromi · " + id });
const call = (body, key) => zenithFlush(new Request("https://api.maplefm.gg/inbox/zflush", { method: "POST", headers: { Authorization: "Bearer " + (key || "k123") }, body: JSON.stringify(body) }), env).then((r) => r.json().then((j) => [r.status, j]));
let [st, j] = await call({ box: [deal("a", 20)] }, "wrong-key-x");
ok("no key, nothing posted", st === 403 && !posts.length, [st, j]);
[st, j] = await call({ box: [deal("a", 20)] });
const to = (id) => posts.filter((p) => p[0].includes("/channels/" + id + "/"));
ok("a fresh Zenith deal posts to Zenith mega-deals at once", j.posted === 1 && to("MEGA").length === 1, [j, posts.map((p) => p[0])]);
ok("and not to market-feed (it keeps its 30 minutes)", !to("FEED").length, to("FEED"));
[st, j] = await call({ box: [deal("a", 25)] });
ok("the same deal again: nothing new", j.posted === 0 && to("MEGA").length === 1, j);
await zenithOutbox(env, { box: [deal("a", 30)], now: t, feed: "FEED", mega: "MEGA" });
ok("the 5-minute path doesn't post it again", to("MEGA").length === 1, to("MEGA").length);
// the shared claim holds even when KV hasn't caught up (another Worker copy, KV a minute behind)
delete kv["zout:m:a"]; await zenithOutbox(env, { box: [deal("a", 30)], now: t, feed: "FEED", mega: "MEGA" });
ok("one shared record: with KV behind, the D1 claim still stops a second post", to("MEGA").length === 1, to("MEGA").length);
// rate limited: waits and posts; limited twice: stays queued, then the next call posts it
limited = 1; [st, j] = await call({ box: [deal("b", 10)] });
ok("a rate-limited post waits and goes through", j.posted === 1 && to("MEGA").length === 2, j);
limited = 2; [st, j] = await call({ box: [deal("c", 10)] });
ok("still limited: nothing dropped, it waits", j.posted === 0 && j.waiting === 1 && !zp.has("zout:m:c"), [j, [...zp]]);
[st, j] = await call({ box: [deal("c", 15)] });
ok("and posts on the next try", j.posted === 1 && to("MEGA").length === 3, j);
// the receipt: when Discord accepted each post, which is when the members' 10 minutes start (Dec 22 2026)
ok("the answer names each accepted post and when, a repeat call too", j.sent && j.sent.c >= t && (await call({ box: [deal("b", 40)] }))[1].sent.b >= t, j);
fail5 = 1; [st, j] = await call({ box: [deal("g", 10)] });
ok("no clear answer from Discord: no receipt", unclear === 1 && !(j.sent || {}).g, j);
{ const n = to("MEGA").length; [st, j] = await call({ box: [deal("g", 25)] }); ok("and never sent twice", to("MEGA").length === n && !(j.sent || {}).g, [n, to("MEGA").length, j]); }
{ const n = to("MEGA").length; [st, j] = await call({ box: [Object.assign(deal("h", 20), { until: t - 5 })] });
  await zenithOutbox(env, { box: [Object.assign(deal("h", 20), { until: t - 5 })], now: t, feed: "FEED", mega: "MEGA" });
  ok("past the listing's 12 minutes: no late post on either path, no receipt", to("MEGA").length === n && !(j.sent || {}).h, j); }
// the switch
kv["zfast:off"] = "1"; [st, j] = await call({ box: [deal("d", 5)] });
ok("zfast:off stops fast posting at once", j.off === true && to("MEGA").length === 3, j);
delete kv["zfast:off"];
ok("big sales and old entries never go down the fast path", (await call({ box: [Object.assign(deal("e", 5), { kind: "big_sales" }), deal("f", 3600)] }))[1].posted === 0);
ok("the latency log keeps receipt-to-post seconds", (JSON.parse(kv["zfast:log"] || "[]")).every((x) => typeof x.lag === "number"), kv["zfast:log"]);
// the fast lane by world
const now = Date.now(), R = (o) => ({ h: "abcd1234abcd1234", posted: now, nm: "Brann", row: JSON.stringify(Object.assign({ s: "S", i: "Cromi", p: 5, q: 1, t: Math.floor(now / 1000) - 30 }, o)) });
fast.push(R({ s: "WinShop" }), R({ s: "ZenShop", w: "Zenith" }));
const wd = (await fastDocs(env)).docs, zd = (await fastDocs(env, "Zenith")).docs;
ok("Windia's fast lane never carries a Zenith row", JSON.stringify(wd).includes("WinShop") && !JSON.stringify(wd).includes("ZenShop"), wd);
ok("Zenith's carries only Zenith's, as a Zenith doc", JSON.stringify(zd).includes("ZenShop") && !JSON.stringify(zd).includes("WinShop") && zd.every((d) => d.world === "Zenith"), zd);
process.exit(fails ? 1 : 0);

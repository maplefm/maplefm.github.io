// #zenith-market: the Worker posts the pump's Zenith outbox, a big sale right away, a deal only after 30 minutes, each
// once, nothing older than 3 hours (Nov 29 2026)
import { zenithOutbox } from "../worker/src/index.js";
let fails = 0; const ok = (n, c, x) => { console.log((c ? "ok   " : "FAIL ") + n + (c ? "" : " | " + JSON.stringify(x))); if (!c) fails++; };
const kv = {}; const env = { DISCORD_BOT_TOKEN: "t", DISCORD_API: "https://d.test", ACCOUNTS: { get: async (k) => kv[k] ?? null, put: async (k, v) => { kv[k] = v; } } };
const posts = [];
globalThis.fetch = async (url, o) => { if (/\/guilds\/.*\/channels$/.test(url)) return new Response(JSON.stringify([{ id: "9", name: "zenith-market", type: 0 }])); posts.push([url, JSON.parse(o.body)]); return new Response("{}", { status: 200 }); };
const t = 2000000000;
const box = [{ id: "a", t: t - 60, kind: "big_sales", embeds: [{ title: "Record sale", description: "Cromi" }], thread: "" },
  { id: "b", t: t - 600, kind: "mega_deals", embeds: [{ title: "Mega deal", description: "Sai" }], thread: "Sai · 1" },
  { id: "c", t: t - 2000, kind: "mega_deals", embeds: [{ title: "Mega deal", description: "Pan Lid" }], thread: "Pan Lid · 1" },
  { id: "d", t: t - 4 * 3600, kind: "big_sales", embeds: [{ title: "Big sale", description: "Old" }], thread: "" }];
let r = await zenithOutbox(env, { box, now: t });
const txt = JSON.stringify(posts);
ok("a sale posts right away with its own title", /Cromi/.test(txt) && /Record sale/.test(txt), posts);
ok("a deal older than 30 minutes posts", /Pan Lid/.test(txt) && /Zenith deal/.test(txt), posts);
ok("a deal under 30 minutes old waits", !/Sai/.test(txt), posts);
ok("nothing older than 3 hours", !/Old/.test(txt), posts);
ok("posts go to #zenith-market", posts.every((p) => /\/channels\/9\/messages$/.test(p[0])), posts.map((p) => p[0]));
const n = posts.length; await zenithOutbox(env, { box, now: t });
ok("each once", posts.length === n, posts.length);
await zenithOutbox(env, { box, now: t + 1800 });
ok("the waiting deal posts once it's 30 minutes old", /Sai/.test(JSON.stringify(posts)), posts.length);
// once the worlds setup ran: by channel id, a deal to the Zenith mega-deals forum at once and market-feed 30 minutes on
posts.length = 0; for (const k of Object.keys(kv)) delete kv[k];
await zenithOutbox(env, { box, now: t, feed: "FEED", mega: "MEGA" });
const by = (id) => posts.filter((p) => p[0].includes("/channels/" + id + "/"));
ok("a fresh deal goes to Zenith mega-deals as a thread at once", by("MEGA").some((p) => /threads$/.test(p[0]) && /Sai/.test(JSON.stringify(p[1]))), posts.map((p) => p[0]));
ok("each mega-deals post asks to be hidden after 24 quiet hours", by("MEGA").length > 0 && by("MEGA").every((p) => p[1].auto_archive_duration === 1440), by("MEGA").map((p) => p[1].auto_archive_duration));
ok("a market-feed message doesn't carry that", by("FEED").length > 0 && by("FEED").every((p) => !("auto_archive_duration" in p[1])), by("FEED").length);
ok("and not to market-feed yet", !by("FEED").some((p) => /Sai/.test(JSON.stringify(p[1]))), by("FEED"));
ok("an older deal is in market-feed", by("FEED").some((p) => /Pan Lid/.test(JSON.stringify(p[1]))), by("FEED"));
ok("sales go to market-feed only", by("FEED").some((p) => /Cromi/.test(JSON.stringify(p[1]))) && !by("MEGA").some((p) => /Cromi/.test(JSON.stringify(p[1]))));
ok("nothing by name once ids exist", !posts.some((p) => /\/channels\/9\//.test(p[0])), posts.map((p) => p[0]));
// one post Discord won't take never holds up the ones after it; a rate limit or a closed channel stops the run (Dec 22 2026)
for (const [name, status, others, tries] of [["one post refused for itself (400)", 400, true, 3], ["rate limited", 429, false, 1], ["the channel refuses", 403, false, 1]]) {
  const got = []; let asked = 0; for (const k of Object.keys(kv)) delete kv[k];
  globalThis.fetch = async (url, o) => { asked++; const b = String(o.body); if (/Bad one/.test(b)) return new Response("{}", { status }); got.push(b); return new Response("{}", { status: 200 }); };
  const q = [["x", "Bad one"], ["y", "Next one"], ["z", "Last one"]].map(([id, d], i) => ({ id, t: t - 100 + i, kind: "mega_deals", embeds: [{ title: "Mega deal", description: d }], thread: d }));
  await zenithOutbox(env, { box: q, now: t, feed: "FEED", mega: "MEGA" });
  ok(name + (others ? ": the others still go out" : ": the run stops there"), asked === tries && got.length === (others ? 2 : 0) && !kv["zout:m:x"], [asked, got.length]);
  globalThis.fetch = async (url, o) => { got.push(String(o.body)); return new Response("{}", { status: 200 }); };
  await zenithOutbox(env, { box: q, now: t + 60, feed: "FEED", mega: "MEGA" }); ok(name + ": the next run sends what is left, each once", got.length === 3 && new Set(got).size === 3, got.length);
}
process.exit(fails ? 1 : 0);

// #zenith-market: the Worker posts the pump's Zenith outbox, a big sale right away, a deal only after 30 minutes, each
// once, nothing older than 3 hours (Nov 29 2026)
import { zenithOutbox } from "../worker/src/index.js";
let fails = 0; const ok = (n, c, x) => { console.log((c ? "ok   " : "FAIL ") + n + (c ? "" : " | " + JSON.stringify(x))); if (!c) fails++; };
const kv = {}; const env = { DISCORD_BOT_TOKEN: "t", DISCORD_API: "https://d.test", ACCOUNTS: { get: async (k) => kv[k] ?? null, put: async (k, v) => { kv[k] = v; } } };
const posts = [];
globalThis.fetch = async (url, o) => { if (/\/guilds\/.*\/channels$/.test(url)) return new Response(JSON.stringify([{ id: "9", name: "zenith-market", type: 0 }])); posts.push([url, JSON.parse(o.body)]); return new Response("{}", { status: 200 }); };
const t = 2000000000;
const box = [{ id: "a", t: t - 60, kind: "big_sales", embeds: [{ title: "Big sale", description: "Cromi" }], thread: "" },
  { id: "b", t: t - 600, kind: "mega_deals", embeds: [{ title: "Mega deal", description: "Sai" }], thread: "Sai · 1" },
  { id: "c", t: t - 2000, kind: "mega_deals", embeds: [{ title: "Mega deal", description: "Pan Lid" }], thread: "Pan Lid · 1" },
  { id: "d", t: t - 4 * 3600, kind: "big_sales", embeds: [{ title: "Big sale", description: "Old" }], thread: "" }];
let r = await zenithOutbox(env, { box, now: t });
const txt = JSON.stringify(posts);
ok("a big sale posts right away, titled for Zenith", /Cromi/.test(txt) && /Zenith sale/.test(txt), posts);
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
ok("and not to market-feed yet", !by("FEED").some((p) => /Sai/.test(JSON.stringify(p[1]))), by("FEED"));
ok("an older deal is in market-feed", by("FEED").some((p) => /Pan Lid/.test(JSON.stringify(p[1]))), by("FEED"));
ok("sales go to market-feed only", by("FEED").some((p) => /Cromi/.test(JSON.stringify(p[1]))) && !by("MEGA").some((p) => /Cromi/.test(JSON.stringify(p[1]))));
ok("nothing by name once ids exist", !posts.some((p) => /\/channels\/9\//.test(p[0])), posts.map((p) => p[0]));
process.exit(fails ? 1 : 0);

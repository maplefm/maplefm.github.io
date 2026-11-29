// #mega-deals as a forum: the Worker finds the forum (not the old text channel of the same name) and posts a member
// listing deal as its own thread; a text channel still gets a plain message (Nov 29 2026)
import { channelByName, chPost } from "../worker/src/market.js";
let fails = 0; const ok = (n, c, x) => { console.log((c ? "ok   " : "FAIL ") + n + (c ? "" : " | " + JSON.stringify(x))); if (!c) fails++; };
const kv = {}; const env = { DISCORD_BOT_TOKEN: "t", DISCORD_API: "https://d.test", ACCOUNTS: { get: async (k) => kv[k] ?? null, put: async (k, v) => { kv[k] = v; } } };
const calls = [];
globalThis.fetch = async (url, o) => { calls.push([url, o && o.method, o && o.body]); if (/\/guilds\/.*\/channels$/.test(url)) return new Response(JSON.stringify([{ id: "1", name: "mega-deals", type: 0 }, { id: "2", name: "mega-deals", type: 15 }, { id: "3", name: "general", type: 0 }])); return new Response("{}"); };
const ch = await channelByName(env, "mega-deals");
ok("the forum wins over the old text channel", ch === "2|forum", ch);
await chPost(env, ch, "Work Gloves · 99,999 (member listing)", { embeds: [{ title: "x" }] });
const last = calls[calls.length - 1];
ok("a forum post is its own thread", /\/channels\/2\/threads$/.test(last[0]) && JSON.parse(last[2]).name === "Work Gloves · 99,999 (member listing)" && JSON.parse(last[2]).message.embeds, last);
await chPost(env, "3", "t", { embeds: [{ title: "x" }] });
ok("a text channel gets a plain message", /\/channels\/3\/messages$/.test(calls[calls.length - 1][0]), calls[calls.length - 1]);
process.exit(fails ? 1 : 0);

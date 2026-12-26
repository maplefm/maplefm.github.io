// #deal-feed: a deal is marked posted only after Discord takes it, so a failed post is retried on the next run
// (Nov 28 2026: the Sai 499,999 deal was marked first, its post failed, and it never showed). Watchdog DMs: one per incident.
import { dealFeedPublic, wdWorth } from "../worker/src/index.js";
let fails = 0; const ok = (n, c, x) => { console.log((c ? "ok   " : "FAIL ") + n + (c ? "" : " | " + JSON.stringify(x))); if (!c) fails++; };
const kv = {}; const env = { DISCORD_BOT_TOKEN: "t", ACCOUNTS: { get: async (k) => kv[k] ?? null, put: async (k, v) => { kv[k] = v; } } };
const posts = []; let down = true;
globalThis.fetch = async (url, o) => {
  if (o && o.method === "POST" && /\/channels\/1562554135126216804\/messages$/.test(url)) {
    if (down) return new Response('{"message":"You are being rate limited."}', { status: 429 });
    posts.push(JSON.parse(o.body)); return new Response("{}", { status: 200 });
  }
  return new Response("{}", { status: 404 });
};
const t = 2000000000;
const feed = [{ key: "wholly|sai|499999", item: "Sai", t: t - 40 * 60, p: 499999, typ: 700000, off: 0.29, where: "FM7 ch3", by: "x" },
  { key: "old|thing|1", item: "Old Thing", t: t - 4 * 3600, p: 1, typ: 2 }];
await dealFeedPublic(env, { feed, now: t });
ok("a failed post is not marked done", !kv["dealfeed:wholly|sai|499999"], kv);
ok("the failure is recorded", /429/.test(kv["dealfeed:err"] || ""), kv["dealfeed:err"]);
down = false;
await dealFeedPublic(env, { feed, now: t + 300 });
ok("the next run posts it", posts.length === 1 && /Sai/.test(JSON.stringify(posts)), posts);
ok("and marks it done", kv["dealfeed:wholly|sai|499999"] === "1", kv);
await dealFeedPublic(env, { feed, now: t + 600 });
ok("each once", posts.length === 1, posts.length);
ok("nothing older than 3 hours", !/Old Thing/.test(JSON.stringify(posts)), posts);
await dealFeedPublic(env, { feed: [{ key: "a|b|1", item: "B", t: t - 5 * 60, p: 1, typ: 2 }], now: t });
ok("under 30 minutes waits", posts.length === 1, posts.length);
// Dec 5 2026: only deals that pinged #mega-deals (10,000+ profit) reach the public feed; small ones stay on the board
await dealFeedPublic(env, { feed: [{ key: "small|snail shell|18", item: "Snail Shell", t: t - 40 * 60, p: 18, typ: 100, flip: 77, ping: false }], now: t + 900 });
ok("a small deal that didn't ping stays out of the public feed", posts.length === 1 && !kv["dealfeed:small|snail shell|18"], posts.length);
await dealFeedPublic(env, { feed: [{ key: "big|hat hp scroll: greater|1900", item: "Hat HP Scroll: Greater", t: t + 900 - 40 * 60, p: 1900, typ: 30000, flip: 26000, off: 0.9 }], now: t + 900 });
ok("a feed post shows the scroll's site name", posts.length === 2 && posts[1].embeds[0].title === "Hat HP Scroll 10%", posts[1] && posts[1].embeds[0].title);
ok("watchdog: same check reworded sends nothing", !wdWorth({ failing: ["Fact check: failed 2x"] }, { failing: ["Fact check: failed 1x"] }));
ok("watchdog: a new check failing sends", wdWorth({ failing: ["A: x", "B: y"] }, { failing: ["A: x"] }));
ok("watchdog: one of two clearing sends nothing", !wdWorth({ failing: ["A: x"] }, { failing: ["A: x", "B: y"] }));
ok("watchdog: all clear sends", wdWorth({ failing: [], checks: [{ name: "A", ok: true }] }, { failing: ["A: x"] }));
ok("watchdog: a check that isn't in the report shows nothing, so no all-clear", !wdWorth({ failing: [], checks: [{ name: "B", ok: true }] }, { failing: ["A: x"] }));
ok("watchdog: a self-repair waits for the morning summary", !wdWorth({ failing: [], repairs: [{ what: "rerun", ok: true }] }, { failing: [], repairs: [] }));
ok("watchdog: a first job failure (re-run on its own) waits", !wdWorth({ failing: ["Scheduled jobs: failed: Pump"] }, { failing: [] }));
ok("watchdog: a job failing twice alerts", wdWorth({ failing: ["Jobs still failing: Pump"] }, { failing: [] }));
ok("watchdog: Discord feeds wait for the morning summary", !wdWorth({ failing: ["Discord feeds: deal feed failed"] }, { failing: [] }));
ok("watchdog: a missing or failed accounts backup alerts at once", wdWorth({ failing: ["Accounts backup"] }, { failing: ["Scanner health"] }));
ok("watchdog: the same one an hour later sends nothing", !wdWorth({ failing: ["Accounts backup"] }, { failing: ["Accounts backup"] }));
ok("watchdog: still broken the next day, it reminds", wdWorth({ failing: ["Accounts backup", "Accounts backup, day 2"] }, { failing: ["Accounts backup"] }));
ok("watchdog: good again sends the all-clear", wdWorth({ failing: [], checks: [{ name: "Accounts backup", ok: true }] }, { failing: ["Accounts backup"] }));
ok("watchdog: and a new failure after that alerts again", wdWorth({ failing: ["Accounts backup"] }, { failing: [] }));
ok("watchdog: a page down alerts", wdWorth({ failing: ["Price board: status 503"] }, { failing: [] }));
ok("watchdog: scanner quality waits for the morning summary", !wdWorth({ failing: ["Scanner health: Brann 79% placed"] }, { failing: [] }));
ok("watchdog: stale prices still alert at once", wdWorth({ failing: ["Fresh prices: 40 min old"] }, { failing: ["Scanner health: x"] }));
process.exit(fails ? 1 : 0);

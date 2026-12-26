// GET /deals/mega (Dec 1 2026): the Mega Deals tab's feed. Holders only; the last 24 hours, newest first.
import { megaFeed } from "../worker/src/index.js";
let fails = 0; const ok = (n, c, x) => { console.log((c ? "ok   " : "FAIL ") + n + (c ? "" : " | " + JSON.stringify(x))); if (!c) fails++; };
const NOW = 1796100000, env = { ADMIN_IDS: "", ACCOUNTS: { get: async (k) => (k === "clubroles2" ? ["r-mega"] : null) } };
const feed = [{ t: NOW - 600, key: "a", item: "Work Gloves", s: "Sel", p: 9e6, q: 1, where: "FM2 ch12", flip: 2e6, off: 0.3, typ: 13e6, roll: "ATT 3", by: "Partner" },
  { t: NOW - 60, key: "b", item: "Red Viper", s: "X", p: 14999, q: 1, where: "FM1 ch3", flip: 4000, off: 0.27, typ: 20500, roll: "", by: "Partner" },
  { t: NOW - 90000, key: "c", item: "Old", s: "Y", p: 1, q: 1, where: "", flip: 1, off: 0.3, typ: 2, roll: "", by: "Z" }];
const req = (q) => new Request("https://api.maplefm.gg/deals/mega" + (q || ""));
let r = await megaFeed(req(), env, { acct: { kofiTotal: 1e9 }, feed, now: NOW }), j = await r.json();
ok("a holder gets the deals, newest first", r.status === 200 && j.deals.length === 2 && j.deals[0].item === "Red Viper", j);
ok("older than a day left out", !j.deals.some((d) => d.item === "Old"), j);
ok("who caught it stays private", !("by" in j.deals[0]) && !("key" in j.deals[0]), j.deals[0]);
ok("never cached in a shared cache", r.headers.get("Cache-Control") === "private, no-store");
// every deal posted to members shows, however busy the day, then the small ones Discord never pinged (owner, Dec 2 2026: 184
// in a day, the tab cut off at 80; Dec 22: 1,300 with 172 posted, the newest 400 only, so two in three posted ones were gone)
const many = Array.from({ length: 1300 }, (_, k) => ({ t: NOW - 60 - k * 66, key: "k" + k, item: "Item " + k, s: "S", p: 100, q: 1, where: "", flip: 500, off: 0.3, typ: 150, roll: "", by: "P", ping: k % 8 ? false : undefined }));
r = await megaFeed(req(), env, { acct: { kofiTotal: 1e9 }, feed: many, now: NOW }); j = await r.json();
const posted = many.filter((x) => x.ping !== false).map((x) => x.item), got = j.deals.map((x) => x.item);
ok("a busy day: every posted deal shows, the oldest too", posted.every((x) => got.includes(x)), [posted.length, got.length]);
ok("then the newest small ones, 400 in all, newest first", got.length === 400 && got.includes("Item 1") && !got.includes("Item 1299") && j.deals.every((x, k, l) => !k || l[k - 1].t >= x.t), got.length);
ok("and the answer says how many there were", j.total === 1300, j.total);
r = await megaFeed(req("?all=1"), env, { acct: { kofiTotal: 1e9 }, feed: many, now: NOW }); j = await r.json(); ok("?all=1: the whole day", j.deals.length === 1300, j.deals.length);
r = await megaFeed(req(), env, { acct: { kofiTotal: 1e9 }, feed: many.slice(0, 300), now: NOW }); j = await r.json(); ok("an ordinary day shows whole", j.deals.length === 300, j.deals.length);
r = await megaFeed(req("?all=1"), env, { acct: { kofiTotal: 1e9 }, feed: many.slice(0, 9).concat(many.slice(0, 5)), now: NOW }); j = await r.json(); ok("the same listing recorded twice shows once", j.deals.length === 9 && j.total === 9, j.deals.length);
r = await megaFeed(req("?all=1"), env, { acct: { kofiTotal: 0, roles: ["r-other"] }, feed: many, now: NOW }); ok("?all=1 without Mega Deals: 403", r.status === 403, r.status);
r = await megaFeed(req(), env, { acct: { kofiTotal: 0, roles: ["r-other"] }, feed, now: NOW });
ok("no Mega Deals: 403", r.status === 403, r.status);
r = await megaFeed(req(), env, { acct: { kofiTotal: 0, roles: ["r-mega"] }, feed, now: NOW });
ok("the Mega Deals role opens it", r.status === 200, r.status);
r = await megaFeed(req(), { ACCOUNTS: env.ACCOUNTS }, {});
ok("signed out: 401", r.status === 401, r.status);
process.exit(fails ? 1 : 0);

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
r = await megaFeed(req(), env, { acct: { kofiTotal: 0, roles: ["r-other"] }, feed, now: NOW });
ok("no Mega Deals: 403", r.status === 403, r.status);
r = await megaFeed(req(), env, { acct: { kofiTotal: 0, roles: ["r-mega"] }, feed, now: NOW });
ok("the Mega Deals role opens it", r.status === 200, r.status);
r = await megaFeed(req(), { ACCOUNTS: env.ACCOUNTS }, {});
ok("signed out: 401", r.status === 401, r.status);
process.exit(fails ? 1 : 0);

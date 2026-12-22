// Every Worker link carries its world and a ref tag (Nov 29 2026): /price, the Windia market-feed deals, the Zenith
// outbox's market-feed copy, watch, stat-alert and surprise-sale DMs. Deal and sale links name the seller and price,
// so the board lands on that exact listing or sale.
import { siteLink, zenithOutbox, discordPrice } from "../worker/src/index.js";
import { alertLink, linkX } from "../worker/src/alerts.js";
import fs from "fs";
let fails = 0; const ok = (n, c, x) => { console.log((c ? "ok   " : "FAIL ") + n + (c ? "" : " | " + JSON.stringify(x))); if (!c) fails++; };
ok("a deal link names the item, seller, price, post time, world and ref",
  siteLink("feed", "Windia", { item: "Work Gloves", s: "Bob Shop", p: 900000, t: 1796000000 }) === "https://maplefm.gg/?q=Work%20Gloves&s=Bob%20Shop&p=900000&t=1796000000&w=windia&ref=dc-feed-windia",
  siteLink("feed", "Windia", { item: "Work Gloves", s: "Bob Shop", p: 900000, t: 1796000000 }));
ok("a sale link adds k=sold", siteLink("sdm", "Zenith", { item: "Cromi", s: "Z", p: 5e6, sold: true }) === "https://maplefm.gg/?q=Cromi&s=Z&p=5000000&k=sold&w=zenith&ref=dc-sdm-zenith");
ok("a plain link is the board in its world", siteLink("price", "Zenith") === "https://maplefm.gg/?w=zenith&ref=dc-price-zenith");
ok("a stat alert opens that listing in its world", alertLink({ item: "Work Gloves", s: "Bob", u: 1200, t: 1796000000 }) === "https://maplefm.gg/?q=Work%20Gloves&s=Bob&p=1200&t=1796000000&w=windia&ref=dc-stat-windia", alertLink({ item: "Work Gloves", s: "Bob", u: 1200, t: 1796000000 }));
// Dec 22 2026: a listing's stats ride along (&x=), known stat names and whole numbers only, so a link opened after the
// listing is gone can still say what it was
ok("a deal link carries the listing's stats", siteLink("feed", "Windia", { item: "Steel Slain", s: "Bob", p: 2700000, t: 1796000000, x: { ATT: 35, SLOTS: 7 } }) === "https://maplefm.gg/?q=Steel%20Slain&s=Bob&p=2700000&t=1796000000&x=ATT35.SLOTS7&w=windia&ref=dc-feed-windia",
  siteLink("feed", "Windia", { item: "Steel Slain", s: "Bob", p: 2700000, t: 1796000000, x: { ATT: 35, SLOTS: 7 } }));
ok("unknown stat names, fractions and junk never ride along", linkX({ ATT: 35.5, LUK: 3, evil: 1, "x&y": 2, SLOTS: "7", UP: true, HP: 99999 }) === "LUK3", linkX({ ATT: 35.5, LUK: 3, evil: 1, "x&y": 2, SLOTS: "7", UP: true, HP: 99999 }));
ok("a stat alert link carries the listing's stats", alertLink({ item: "Work Gloves", s: "Bob", u: 1200, t: 1796000000, x: { ATT: 5, SLOTS: 0, UP: 5, _ok: true } }).includes("&x=ATT5.SLOTS0.UP5&w=windia"), alertLink({ item: "Work Gloves", s: "Bob", u: 1200, t: 1796000000, x: { ATT: 5, SLOTS: 0, UP: 5, _ok: true } }));
ok("a link without stats is unchanged", !siteLink("sdm", "Zenith", { item: "Cromi", s: "Z", p: 5e6, sold: true }).includes("&x="));
// the Zenith outbox: the market-feed copy of a deal counts as a feed click, the Mega Deals copy as mega
const kv = {}; const env = { DISCORD_BOT_TOKEN: "t", DISCORD_API: "https://d.test", ACCOUNTS: { get: async (k) => kv[k] ?? null, put: async (k, v) => { kv[k] = v; } } };
const posts = []; globalThis.fetch = async (url, o) => { posts.push([url, JSON.parse(o.body)]); return new Response("{}", { status: 200 }); };
const t = 2000000000, u = "https://maplefm.gg/?q=Sai&s=X&p=5&t=1&w=zenith&ref=dc-mega-zenith";
await zenithOutbox(env, { box: [{ id: "c", t: t - 2000, kind: "mega_deals", embeds: [{ title: "Mega deal", description: "Sai", url: u }], thread: "Sai" }], now: t, feed: "FEED", mega: "MEGA" });
const urlTo = (id) => posts.filter((p) => p[0].includes("/channels/" + id + "/")).map((p) => JSON.stringify(p[1]))[0] || "";
ok("Zenith Mega Deals copy keeps ref=dc-mega-zenith", urlTo("MEGA").includes("ref=dc-mega-zenith"), urlTo("MEGA"));
ok("Zenith market-feed copy says ref=dc-feed-zenith", urlTo("FEED").includes("ref=dc-feed-zenith") && urlTo("FEED").includes("w=zenith"), urlTo("FEED"));
// no bot link left without its world
const src = fs.readFileSync(new URL("../worker/src/index.js", import.meta.url), "utf8") + fs.readFileSync(new URL("../worker/src/alerts.js", import.meta.url), "utf8");
ok("no DM or feed links the board by #item= alone", !/url: "https:\/\/maplefm\.gg\/#item="/.test(src), (src.match(/url: "https:\/\/maplefm\.gg\/#item=[^,]*/g) || []).slice(0, 3));
ok("/price links its world", /const link = siteLink\("price", world\)/.test(src));
// /price in a Zenith channel: Zenith's price and a Zenith link; an item Zenith has no price for says Windia's plainly
globalThis.caches = { default: { match: async () => null, put: async () => {} } };
const row = (item, typ) => ({ item, kind: "sale", typ, lo: typ, hi: typ, salesN: 9, n: 20, conf: "watched" });
const files = { "data/summary.json": { at: 1, rows: [row("Work Gloves", 2000), row("Cromi", 1300000)] }, "data/summary-zenith.json": { at: 1, rows: [row("Work Gloves", 7000)] } };
globalThis.fetch = async (url) => {
  const f = Object.keys(files).find((k) => String(url).endsWith(k));
  if (f) return new Response(JSON.stringify(files[f]), { status: 200 });
  if (/itemdb\.json/.test(url)) return new Response(JSON.stringify({ items: [["Work Gloves"], ["Cromi"]] }), { status: 200 });
  return new Response("{}", { status: 200 });
};
const penv = { ARCHIVE_READ: "x", DISCORD_BOT_TOKEN: "t", ACCOUNTS: env.ACCOUNTS };
const zp = await discordPrice(penv, "work gloves", "Zenith"), ze = zp.data.embeds[0];
ok("/price in Zenith: Zenith's price", /7,000/.test(ze.description) && / · Zenith$/.test(ze.title), ze);
ok("/price in Zenith: the link opens Zenith", ze.url === "https://maplefm.gg/?w=zenith&ref=dc-price-zenith#item=Work%20Gloves", ze.url);
const zc = (await discordPrice(penv, "cromi", "Zenith")).data.embeds[0];
ok("/price in Zenith, no Zenith price: says the prices are Windia's", /No Zenith price for this yet/.test(zc.description) && !/ · Zenith$/.test(zc.title), zc);
const wp = (await discordPrice(penv, "work gloves", "Windia")).data.embeds[0];
ok("/price in Windia: Windia's price and link", /2,000/.test(wp.description) && wp.url === "https://maplefm.gg/?w=windia&ref=dc-price-windia#item=Work%20Gloves", wp);
process.exit(fails ? 1 : 0);

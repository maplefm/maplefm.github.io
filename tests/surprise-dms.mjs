// Surprise sale DMs (Nov 29 2026): people who star an item get a DM for its surprise sales in their own world only,
// once per sale, at most 5 a day, nothing older than 30 minutes.
import { surpriseDMs } from "../worker/src/index.js";
let fails = 0; const ok = (n, c, x) => { console.log((c ? "ok   " : "FAIL ") + n + (c ? "" : " | " + JSON.stringify(x))); if (!c) fails++; };
const t = 2000000000;
const kv = {
  "worlds:ids": JSON.stringify({ roles: { Windia: "W", Zenith: "Z", Both: "B" } }),
  "settings:1": JSON.stringify({ settings: { "fm-watch": JSON.stringify({ "Work Gloves": { t: 1 }, "Pan Lid": { t: 1 } }) } }), "acct:1": JSON.stringify({ roles: ["W"] }),
  "settings:2": JSON.stringify({ settings: { "fm-watch": JSON.stringify({ "Work Gloves": { t: 1 } }) } }), "acct:2": JSON.stringify({ roles: ["Z"] }),
  "settings:3": JSON.stringify({ settings: { "fm-watch": JSON.stringify({ "Work Gloves": { t: 1 } }) } }), "acct:3": JSON.stringify({ roles: ["B"] }),
  "settings:4": JSON.stringify({ settings: { "fm-watch": JSON.stringify({ "Unagi": { t: 1 } }) } }), "acct:4": JSON.stringify({ roles: [] }),
};
const env = { DISCORD_BOT_TOKEN: "x", ACCOUNTS: {
  get: async (k, ty) => kv[k] == null ? null : ty === "json" ? JSON.parse(kv[k]) : kv[k],
  put: async (k, v) => { kv[k] = v; },
  list: async ({ prefix }) => ({ keys: Object.keys(kv).filter((k) => k.startsWith(prefix)).map((name) => ({ name })), list_complete: true }),
} };
const dms = [];
globalThis.fetch = async (url, init) => {
  if (url.endsWith("/users/@me/channels")) { const id = JSON.parse(init.body).recipient_id; return { ok: true, json: async () => ({ id: "dm" + id }) }; }
  const m = /channels\/(dm\d+)\/messages/.exec(url); if (m) { dms.push({ to: m[1], e: JSON.parse(init.body).embeds[0] }); return { ok: true, status: 200 }; }
  return { ok: false, status: 404, json: async () => ({}) };
};
const S = (k, item, world, why, ago) => ({ key: world + "|" + k, world, why, item, p: 900000, q: 1, s: "Seller", where: "FM1 ch1", by: "Brann", t: t - ago, was: 450000, slug: "work-gloves" });
const box = [S("a", "Work Gloves", "Windia", "above", 60), S("b", "Work Gloves", "Zenith", "record", 60), S("c", "Pan Lid", "Windia", "first", 45 * 60), S("d", "Unagi", "Windia", "above", 60)];
await surpriseDMs(env, { box, now: t });
const to = (id) => dms.filter((d) => d.to === "dm" + id);
ok("a Windia member gets the Windia sale of an item they star", to(1).length === 1 && /Work Gloves/.test(to(1)[0].e.title), to(1));
ok("and not the Zenith one", !to(1).some((d) => /Zenith/.test(d.e.description)), to(1));
ok("a Zenith member gets only the Zenith sale", to(2).length === 1 && /in Zenith/.test(to(2)[0].e.description) && /Record sale/.test(to(2)[0].e.title), to(2));
ok("Both gets both worlds", to(3).length === 2, to(3).length);
ok("no world role counts as Windia", to(4).length === 1 && /Unagi/.test(to(4)[0].e.title), to(4));
ok("a sale over 30 minutes old sends nothing", !dms.some((d) => /Pan Lid/.test(d.e.title)), dms.map((d) => d.e.title));
ok("the DM opens the sale on the board in its world", to(1)[0].e.url === "https://maplefm.gg/?q=Work%20Gloves&s=Seller&p=900000&k=sold&w=windia&ref=dc-sdm-windia", to(1)[0].e.url);
const n = dms.length;
await surpriseDMs(env, { box, now: t + 60 });
ok("each sale DMs once", dms.length === n, dms.length - n);
const many = Array.from({ length: 8 }, (_, i) => S("m" + i, "Work Gloves", "Windia", "above", 30));
await surpriseDMs(env, { box: many, now: t + 120 });
ok("at most 5 a day", to(1).length === 5, to(1).length);
process.exit(fails ? 1 : 0);

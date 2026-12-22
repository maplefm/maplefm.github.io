// Stat alert DMs (Dec 22 2026): a member hears of listings in their own world, the message names it, and it counts as sent
// only when Discord took it. Made-up members and listings, no network. Run: node tests/stat-alert-dms.mjs
import { runAlerts } from "../worker/src/alerts.js"; import { dmSend } from "../worker/src/dm.js"; import { memberWorlds } from "../worker/src/worlds.js";
let fails = 0; const ok = (n, c, x) => { console.log((c ? "ok   " : "FAIL ") + n + (c ? "" : " | " + JSON.stringify(x))); if (!c) fails++; };
const roles = { roles: { Windia: "W", Zenith: "Z", Both: "B" } }, now = Math.floor(Date.now() / 1000);
function rig() {
  const kv = { "alerts:index": JSON.stringify({ "work gloves": ["1", "2", "3", "4"] }) };
  [["1", ["W"]], ["2", ["Z"]], ["3", ["B"]], ["4", ["W"], 1]].forEach(([id, r, no]) => { kv["alerts:" + id] = JSON.stringify([{ id: "alert1", item: "Work Gloves", stats: [{ k: "ATT", min: 3 }], max: 0, on: true }]); kv["acct:" + id] = JSON.stringify({ roles: r, no }); });
  const r = { kv, dms: [], tries: 0, answer: () => 200 };
  r.env = { DISCORD_BOT_TOKEN: "x", ACCOUNTS: { get: async (k, ty) => kv[k] == null ? null : ty === "json" ? JSON.parse(kv[k]) : kv[k], put: async (k, v) => { kv[k] = v; } } };
  globalThis.fetch = async (url, init) => { const b = JSON.parse(init.body);
    if (url.endsWith("/users/@me/channels")) return { status: 200, json: async () => ({ id: "dm" + b.recipient_id }) };
    r.tries++; const to = /channels\/dm(\d+)\//.exec(url)[1], s = r.answer(to); if (!s) throw new Error("no answer");
    if (s === 200) r.dms.push({ to, e: b.embeds[0] }); return { status: s, json: async () => ({}) }; };
  const ctx = { hasMega: async (a) => !a.no, worlds: async (a) => memberWorlds(roles, a.roles), base: async () => null, meso: String, dm: (id, e, key) => dmSend(r.env, id, { embeds: [e] }, { key, rest: true, sleep: async () => {} }) };
  r.go = (world, s = "SellerQ") => runAlerts(r.env, { n: 1, T: now * 1000, words: { i: ["Work Gloves"], s: [s], r: ["FM3"] }, cols: { i: [1], s: [1], r: [1], t: [60], u: [900000], c: [2], x: [{ ATT: 4, SLOTS: 0, UP: 5, _ok: 1 }] } }, ctx, world);
  r.to = (id) => r.dms.filter((d) => d.to === id); return r;
}
let r = rig(); await r.go("Windia");
ok("a Windia listing reaches Windia and Both, not Zenith", r.to("1").length === 1 && r.to("3").length === 1 && !r.to("2").length, r.dms);
ok("the message and its link say Windia", /in Windia$/.test(r.to("1")[0].e.description) && /w=windia/.test(r.to("1")[0].e.url), r.to("1"));
ok("without Mega Deals, no message", !r.to("4").length, r.to("4"));
await r.go("Zenith"); ok("the same listing in Zenith reaches Zenith and Both", r.to("2").length === 1 && r.to("3").length === 2 && r.to("1").length === 1, r.dms.length);
ok("and says Zenith", /in Zenith$/.test(r.to("2")[0].e.description) && /w=zenith/.test(r.to("2")[0].e.url), r.to("2"));
let n = r.tries; await r.go("Windia"); await r.go("Zenith"); ok("one message a listing", r.tries === n, r.tries - n);
r = rig(); r.answer = () => 400; await r.go("Windia"); r.answer = () => 200; await r.go("Windia"); ok("refused: the next board sends it", r.to("1").length === 1, r.dms.length);
r = rig(); r.answer = () => 0; await r.go("Windia"); r.answer = () => 200; await r.go("Windia"); ok("no clear answer: never sent twice, and not counted as sent", !r.dms.length && !Object.keys(r.kv).some((k) => k.startsWith("alertday:")), r.dms.length);
r = rig(); r.answer = (to) => to === "1" ? 403 : 200; await r.go("Windia"); n = r.tries; await r.go("Windia", "OtherSeller"); ok("closed DMs rest for a day, the others still hear", r.to("3").length === 2 && r.tries === n + 1, [r.tries - n, r.to("3").length]);
console.log(fails ? "FAILED" : "all passed"); process.exit(fails ? 1 : 0);

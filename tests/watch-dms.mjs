// Watchlist deal DMs (Dec 22 2026): a Mega Deals member who stars an item hears about its deals in their own world, only
// once members have the deal, and again later when Discord refused the message. Made-up members and deals, no network.
// Run: node tests/watch-dms.mjs            WORKER=<file> checks another copy of worker/src/index.js (same folder)
import fs from "node:fs"; import path from "node:path"; import { fileURLToPath, pathToFileURL } from "node:url"; import { spawnSync } from "node:child_process";
const HERE = path.dirname(fileURLToPath(import.meta.url)), SRC = path.join(HERE, "../worker/src/index.js");
const { notifyWatchers } = await import(pathToFileURL(process.env.WORKER || SRC).href);
let fails = 0; const ok = (n, c, x) => { console.log((c ? "ok   " : "FAIL ") + n + (c ? "" : " | " + JSON.stringify(x))); if (!c) fails++; };
const t = 2000000000;
function rig() {
  const star = JSON.stringify({ settings: { "fm-watch": JSON.stringify({ "Work Gloves": { t: 1 } }) } });
  const kv = { "worlds:ids": JSON.stringify({ roles: { Windia: "W", Zenith: "Z", Both: "B" } }) };
  // 1 Windia, 2 Zenith, 3 Both, 4 no world role, 5 not a Mega Deals member (made-up accounts; $100 of support = Mega Deals)
  [["1", ["W"], 100], ["2", ["Z"], 100], ["3", ["B"], 100], ["4", [], 100], ["5", ["B"], 0]].forEach(([id, roles, kofiTotal]) => { kv["settings:" + id] = star; kv["acct:" + id] = JSON.stringify({ id, roles, kofiTotal }); });
  const r = { kv, dms: [], tries: 0, answer: () => 200, env: { DISCORD_BOT_TOKEN: "x", ACCOUNTS: {
    get: async (k, ty) => kv[k] == null ? null : ty === "json" ? JSON.parse(kv[k]) : kv[k], put: async (k, v) => { kv[k] = v; },
    list: async ({ prefix }) => ({ keys: Object.keys(kv).filter((k) => k.startsWith(prefix)).map((name) => ({ name })), list_complete: true }) } } };
  r.to = (id) => r.dms.filter((d) => d.to === "dm" + id);
  r.go = (feeds, now = t) => { globalThis.fetch = async (url, init) => {
    if (url.endsWith("/users/@me/channels")) return { ok: true, status: 200, json: async () => ({ id: "dm" + JSON.parse(init.body).recipient_id }) };
    const m = /channels\/(dm\d+)\/messages/.exec(url); if (!m) return { ok: false, status: 404, json: async () => ({}) };
    r.tries++; const s = r.answer(m[1]); if (!s) throw new Error("no answer");
    if (s === 200) r.dms.push({ to: m[1], e: JSON.parse(init.body).embeds[0] }); return { ok: s === 200, status: s };
  }; return notifyWatchers(r.env, { feeds, now }); };
  return r;
}
const D = (key, o) => Object.assign({ t: t - 60, sent: t - 50, key, item: "Work Gloves", s: "SellerQ", p: 900000, q: 1, where: "FM1 ch1", flip: 100000, off: 0.3, typ: 1300000, roll: "", by: "Brann" }, o);
const feeds = { Windia: [D("a")], Zenith: [D("z", { s: "SellerZ" })] };
let r = rig(); await r.go(feeds);
const url = (id) => r.to(id).map((d) => d.e.url), says = (id) => r.to(id).map((d) => d.e.description);
ok("a Windia member hears of the Windia deal only", r.to(1).length === 1 && /w=windia/.test(url(1)[0]) && /in Windia/.test(says(1)[0]), says(1));
ok("a Zenith member hears of the Zenith deal only, and the message says Zenith", r.to(2).length === 1 && /w=zenith/.test(url(2)[0]) && /in Zenith/.test(says(2)[0]), says(2));
ok("Both hears of both", r.to(3).length === 2, says(3));
ok("no world role counts as Windia", r.to(4).length === 1 && /in Windia/.test(says(4)[0]), says(4));
ok("without Mega Deals, no message", r.to(5).length === 0, says(5));
let n = r.tries; await r.go(feeds, t + 300); ok("one message a deal", r.tries === n, r.tries - n);
r = rig(); await r.go({ Windia: [D("a", { sent: undefined })], Zenith: [D("z", { sent: undefined })] }); ok("nothing before members have the deal", r.tries === 0, r.tries);
await r.go(feeds, t + 60); ok("then it comes", r.to(1).length === 1 && r.to(2).length === 1, r.dms);
r = rig(); await r.go({ Windia: [D("a", { t: t - 21 * 60 })], Zenith: [] }); ok("nothing over 20 minutes old", r.tries === 0, r.tries);
r = rig(); await r.go({ Windia: [D("same")], Zenith: [D("same")] }); ok("the same listing in each world is two deals", r.to(3).length === 2, r.to(3).length);
for (const [name, code] of [["refused", 400], ["rate limited", 429]]) {
  r = rig(); r.answer = () => code; await r.go(feeds); r.answer = () => 200; await r.go(feeds, t + 300);
  ok(name + ": the next run sends it", r.to(1).length === 1 && r.to(2).length === 1 && r.to(3).length === 2, r.dms.length);
}
r = rig(); r.answer = (to) => to === "dm1" ? 403 : 200; await r.go(feeds); ok("one member's closed DMs don't stop the others", r.to(2).length === 1 && r.to(3).length === 2 && !Object.keys(r.kv).some((k) => k.startsWith("dm:1:")), r.dms.length);
for (const [name, code] of [["no answer", 0], ["Discord failing part way", 502]]) {
  r = rig(); r.answer = (to) => to === "dm1" ? code : 200; await r.go(feeds); r.answer = () => 200; await r.go(feeds, t + 300);
  ok(name + ": it may have arrived, so never twice, and the others still get theirs", r.to(1).length === 0 && r.to(2).length === 1, [r.to(1).length, r.to(2).length]);
}
r = rig(); await r.go({ Windia: Array.from({ length: 14 }, (_, i) => D("m" + i)), Zenith: [] }); ok("at most 10 a day", r.to(1).length === 10, r.to(1).length);
if (!process.env.WORKER) {
  const src = fs.readFileSync(SRC, "utf8"), i0 = src.indexOf("export async function notifyWatchers"), i1 = src.indexOf("// stat alerts (alerts.js)");
  const plant = (name, a, b, want) => {
    const f = path.join(path.dirname(SRC), "planted-" + process.pid + ".mjs"), part = src.slice(i0, i1), bad = part.replace(a, b);
    fs.writeFileSync(f, src.slice(0, i0) + bad + src.slice(i1));
    try { const o = spawnSync(process.execPath, [fileURLToPath(import.meta.url)], { env: { ...process.env, WORKER: f }, encoding: "utf8" }).stdout;
      ok("planted: " + name, bad !== part && o.split("\n").some((l) => l.startsWith("FAIL") && l.includes(want)) && o.includes("at most 10"), o.slice(-400)); } finally { fs.unlinkSync(f); }
  };
  plant("the member's world isn't asked", "worlds.includes(d.world)", "true", "a Zenith member hears");
  plant("sent before members have it", " && d.sent)", ")", "nothing before members");
  plant("a refused message counts as sent", "if (r.status >= 400 && r.status < 500) continue;", "", "refused: the next run");
  plant("no answer is tried again", "await env.ACCOUNTS.put(seenKey", "if (r.ok) await env.ACCOUNTS.put(seenKey", "no answer: it may");
}
console.log(fails ? "FAILED" : "all passed"); process.exit(fails ? 1 : 0);

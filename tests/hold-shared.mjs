// The members' head start on every public route of the Worker (Dec 22 2026). The routes held a listing back by the item's
// overall price, while a Mega Deal on equipment is judged by the copy's own line (its slots, scrolls and stats), so a
// good roll at a bargain price reached visitors with, or before, the members' post. Now worker/src/hold.js decides for
// every route, from the prices the board itself worked out, and the 10 minutes run from the post.
// It asks the real Worker the way a signed-out visitor does, in both worlds: /data/fast, /data/live (archive files and
// its fast lane) and /public/gone (Sold marks name a listing by seller, item and price). Then it plants faults in a copy
// of the Worker and expects the checks to name them. Made-up listings only.
// Run: node --experimental-sqlite tests/hold-shared.mjs            WORKER_SRC=<dir> checks another copy of worker/src
import { DatabaseSync } from "node:sqlite";
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createHmac } from "node:crypto";
import { spawn } from "node:child_process";
import { tmpdir } from "node:os";
import { fileURLToPath, pathToFileURL } from "node:url";
import { join, resolve } from "node:path";
const SRC = resolve(process.env.WORKER_SRC || fileURLToPath(new URL("../worker/src", import.meta.url)));
const W = (await import(pathToFileURL(join(SRC, "index.js")).href)).default;
let bad = 0; const ok = (n, c, x) => { console.log((c ? "ok   " : "FAIL ") + n + (c ? "" : " | " + JSON.stringify(x))); if (!c) bad++; };

const realNow = Date.now; let clock = 1796700000000; Date.now = () => clock;
const nowS = () => Math.floor(clock / 1000);
const LINE = { ATT: 4, SLOTS: 0, UP: 5 };                                  // the priced line: 3,000,000; the item overall: 900,000
const summary = (world, hl) => ({ at: clock, world: world === "Zenith" ? "Zenith" : undefined, rows: [
  { item: "Steel Plate", typ: 100000 }, { item: "Bronze Ore", typ: 5000 },
  Object.assign({ item: "Work Gloves", equip: true, typ: 900000, rt: { "4|5|ATT|ATT+4|5": [3000000, 10] } }, hl ? { hl: [[3000000, 0, 5, { ATT: 4 }]] } : {})] });
// s: the seller, which is how a row is found again. min: minutes since the scan. sent: minutes since the members' post
const F = [
  { s: "PlainFair", i: "Steel Plate", p: 98000, min: 2, show: true, why: "a fair price is public at once" },
  { s: "PlainDeal", i: "Steel Plate", p: 61000, min: 2, show: false, why: "a plain deal waits" },
  { s: "RollDeal", i: "Work Gloves", p: 2010000, x: LINE, min: 2, show: false, why: "an equipment deal under its own line waits, though it is far above the item's overall price" },
  { s: "RollOther", i: "Work Gloves", p: 2010000, x: { ATT: 2, SLOTS: 0, UP: 5 }, min: 2, show: true, why: "another copy at that price is no deal and is public at once" },
  { s: "RollFair", i: "Work Gloves", p: 2900000, x: LINE, min: 2, show: true, why: "the same line at a fair price is public at once" },
  { s: "RollNoSlots", i: "Work Gloves", p: 2010000, x: { ATT: 4 }, min: 2, show: false, why: "a copy whose slots weren't read could be that line, so it waits" },
  { s: "Unknown", i: "Never Heard Of It", p: 5, min: 2, show: false, why: "a name with no price to judge by waits" },
  { s: "LatePost", i: "Work Gloves", p: 2020000, x: LINE, min: 11, sent: 3, show: false, why: "posted 8 minutes after the scan: still the members' 3 minutes later" },
  { s: "DonePost", i: "Work Gloves", p: 2030000, x: LINE, min: 13, sent: 11, show: true, why: "public once 10 minutes have passed since the post" },
  { s: "NotYet", i: "Work Gloves", p: 2040000, x: LINE, min: 13, show: false, why: "could still be posted: not public first" },
  { s: "Refused", i: "Work Gloves", p: 2060000, x: LINE, min: 13, tried: 12, show: false, why: "a post that was only tried or queued starts nothing" },
  { s: "GaveUp", i: "Work Gloves", p: 2070000, x: LINE, min: 16, tried: 15, show: true, why: "its post never got through: public 15 minutes after the scan" },
  { s: "Never", i: "Work Gloves", p: 2050000, x: LINE, min: 17, show: true, why: "too old to be posted any more: public" },
  // first: minutes since the first scan that showed the deal, when it was seen again since. line: that scan had its stats
  { s: "SeenAgain", i: "Work Gloves", p: 2080000, x: LINE, min: 1, first: 14, line: true, show: false, why: "seen again a minute ago, first seen 14 minutes ago: it still waits" },
  { s: "NoRestart", i: "Work Gloves", p: 2090000, x: LINE, min: 1, first: 16, line: true, show: true, why: "seen again a minute ago, first seen 16 minutes ago and never posted: seeing it again doesn't restart the wait" },
  { s: "PlainAgain", i: "Steel Plate", p: 62000, min: 1, first: 300, show: true, why: "a plain deal public for hours stays public when it is seen again" },
  { s: "ReadLater", i: "Work Gloves", p: 2100000, x: LINE, min: 1, first: 300, show: false, why: "up for hours with its stats unread, a deal on its own line now they are: its own wait starts" },
  { s: "AgainPosted", i: "Work Gloves", p: 2110000, x: LINE, min: 1, first: 21, line: true, sent: 9, show: false, why: "posted 12 minutes after the first scan: still the members' 9 minutes later, 21 after the scan" },
  { s: "PostedLate", i: "Work Gloves", p: 2120000, x: LINE, min: 1, first: 40, line: true, sent: 2, show: true, why: "already public when it was posted: nothing is taken back" },
];
const row = (f, w) => Object.assign({ s: f.s, i: f.i, p: f.p, q: 1, t: nowS() - f.min * 60, r: "FM5", c: 2 }, f.x ? { x: f.x } : {}, w === "Zenith" ? { w } : {});
const db = new DatabaseSync(":memory:");
const D1 = { prepare: (sql) => { const st = { args: [], bind: (...a) => { st.args = a; return st; },
  all: async () => ({ results: db.prepare(sql).all(...st.args) }), first: async () => db.prepare(sql).get(...st.args) || null,
  run: async () => { db.prepare(sql).run(...st.args); return {}; } }; return st; }, batch: async (l) => { for (const s of l) await s.run(); return []; } };
// made-up accounts: a member, an account without the role, a locked member
const KV = { clubroles2: '["900"]', "acct:1": '{"id":"1","roles":["900"]}', "acct:2": '{"id":"2","roles":["901"]}', "acct:3": '{"id":"3","roles":["900"],"locked":true}' };
const token = (id, secret = "synthetic") => { const p = id + "|" + (nowS() + 3600); return btoa(p) + "." + createHmac("sha256", secret).update(p).digest("hex"); };
const env = { INBOX_DB: D1, ARCHIVE_READ: "t", SESSION_SECRET: "synthetic", ACCOUNTS: { get: async (k, t) => { const v = KV[k]; return v === undefined ? null : t === "json" ? JSON.parse(v) : v; }, put: async () => {}, delete: async () => {} } };
const ctx = { waitUntil: () => {}, passThroughOnException: () => {} };
globalThis.caches = { default: { match: async () => undefined, put: async () => {} } };
let files = {};
globalThis.fetch = async (u) => { const m = /\/data\/([\w-]+\.json)/.exec(String(u && u.url || u)); return m && files[m[1]] !== undefined ? new Response(JSON.stringify(files[m[1]])) : new Response("", { status: 404 }); };
// every request comes well after the last, so nothing is answered from the Worker's own short memory
const get = async (path, tok) => { const r = await W.fetch(new Request("https://api.maplefm.gg" + path, { headers: { "User-Agent": "Mozilla/5.0", "CF-Connecting-IP": "192.0.2.1", ...(tok ? { Authorization: "Bearer " + tok } : {}) } }), env, ctx); return [r.status, await r.text()]; };
await get("/data/fast"); await get("/public/gone");                        // both make their own tables
function setUp(world, opt = {}) {
  clock += 3 * 3600e3;
  const z = world === "Zenith", doc = { at: new Date(clock - 60e3).toISOString(), src: "watcher-shop", who: "Synth", inbox: "aaaa", day: "d", u: nowS() - 60, rows: F.map((f) => row(f, world)) };
  const other = z ? "Windia" : "Zenith";
  files = { [z ? "inbox-zenith.json" : "inbox.json"]: [doc], [z ? "inbox.json" : "inbox-zenith.json"]: [] };
  if (!opt.noPrices) { files[z ? "summary-zenith.json" : "summary.json"] = summary(world, !opt.oldBoard); files["summary-public.json"] = { at: clock, rows: [{ item: "Steel Plate", typ: 100000 }, { item: "Work Gloves", typ: 900000, equip: true }] }; files["summary-zenith-public.json"] = Object.assign({ world: "Zenith" }, files["summary-public.json"]); }
  if (!opt.noPrices) files[z ? "summary-zenith.json" : "summary.json"].held = Object.fromEntries(F.filter((f) => f.first).map((f) => [(f.s + "|" + f.i + "|" + f.p).toLowerCase() + (f.line ? "|x" : ""), nowS() - f.first * 60]));
  if (!opt.noPosts) files[z ? "discord_dealfeed_zenith.json" : "discord_dealfeed.json"] = F.filter((f) => f.sent || f.tried).map((f) => Object.assign({ t: nowS() - (f.sent || f.tried) * 60, item: f.i, s: f.s, p: f.p }, f.sent ? { sent: nowS() - f.sent * 60 } : {}));
  // the other world's files say the opposite, so an answer read from the wrong world shows
  if (!opt.noPrices) files[z ? "summary.json" : "summary-zenith.json"] = { at: clock, world: z ? undefined : "Zenith", rows: [{ item: "Steel Plate", typ: 1000 }, { item: "Work Gloves", equip: true, typ: 1000, hl: [] }] };
  db.exec("DELETE FROM fast");
  F.forEach((f, n) => db.prepare("INSERT INTO fast (h, k, posted, row, nm) VALUES (?, ?, ?, ?, ?)").run("a1b2000000000001", "k" + n, clock - 30e3, JSON.stringify(row(f, world)), "Synth"));
}
const routes = (world) => world === "Zenith"
  ? [["/data/fast", "/data/fast?world=zenith", (t) => t], ["/data/live's archive files", "/data/live?world=zenith", (t) => t]]
  : [["/data/fast", "/data/fast", (t) => t], ["/data/live's archive files", "/data/live", (t) => JSON.stringify(JSON.parse(t)["data/inbox.json"])], ["/data/live's fast lane", "/data/live", (t) => JSON.stringify(JSON.parse(t)["data/fast.json"])]];
for (const world of ["Windia", "Zenith"]) {
  setUp(world);
  for (const [name, path, part] of routes(world)) {
    const [st, body] = await get(path); let text = ""; try { text = part(body) || ""; } catch (e) {}
    for (const f of F) ok(`${world} ${name}: ${f.why}`, st === 200 && text.includes('"' + f.s + '"') === f.show, [st, f.s]);
  }
  setUp(world, { oldBoard: true });
  let [, b] = await get(routes(world)[0][1]);
  ok(`${world}: a board saved before it listed its lines still holds an equipment deal`, !b.includes("RollDeal") && b.includes("PlainFair"), b.slice(0, 200));
  setUp(world, { noPosts: true });
  [, b] = await get(routes(world)[0][1]);
  ok(`${world}: with the record of posts unreadable, a possible deal waits the longest`, !b.includes("DonePost") && !b.includes("Never\"") && b.includes("PlainFair"), b.slice(0, 200));
}
// who sees what: members have every deal at once, nobody else does, whatever they send. Both worlds
for (const world of ["Windia", "Zenith"]) {
  const q = world === "Zenith" ? "world=zenith" : "world=windia", held = F.filter((f) => !f.show).map((f) => f.s);
  const WHO = [["a member", () => token(1), true], ["an account without the role", () => token(2), false], ["a visitor", () => "", false], ["a forged sign-in", () => token(1, "guess"), false], ["a locked member", () => token(3), false]];
  for (const [who, tok, sees] of WHO) {
    setUp(world);
    const [, a] = await get("/data/fast?club=1&" + q, tok()), [, b] = await get("/data/live" + (world === "Zenith" ? "?" + q : ""), tok()), [st, c] = await get("/deals/mega?" + q, tok());
    const n = (t) => held.filter((s) => t.includes('"' + s + '"')).length;
    ok(`${world}: ${who} ${sees ? "has every deal at once" : "gets nothing of a held deal"}, live listings, download and deals tab`, sees ? n(a) === held.length && n(b) === held.length && st === 200 && c.includes("LatePost") : n(a) + n(b) + n(c) === 0 && (st === 401 || st === 403), [who, n(a), n(b), n(c), st, held.length]);
  }
}
// Sold marks
setUp("Windia"); db.exec("DELETE FROM gone");
const mark = (k, min) => db.prepare("INSERT INTO gone (k, v, t) VALUES (?, ?, ?)").run(k, "v" + k + min, clock - min * 60e3);
mark("rolldeal|work gloves|2010000", 1); mark("plaindeal|steel plate|61000", 1); mark("plainfair|steel plate|98000", 1); mark("older|work gloves|2010000", 40);
{ const [, b] = await get("/public/gone"), it = JSON.parse(b).items;
  ok("Sold marks: a mark on a deal still in its head start isn't in the public list", !it["rolldeal|work gloves|2010000"] && !it["plaindeal|steel plate|61000"], it);
  ok("Sold marks: other marks are there at once, and that one once it is older", !!it["plainfair|steel plate|98000"] && !!it["older|work gloves|2010000"], it); }
// no prices at all, asked of a Worker that never had any
if (!process.env.HOLD_COLD) {
  const r = await child(process.env.WORKER_SRC || SRC, { HOLD_COLD: "1" });
  ok("with no prices to judge by, nothing fresh is public and older rows still are", /^ok   cold/m.test(r.out) && !/^FAIL cold/m.test(r.out), r.out.slice(-300));
} else {
  const cold = await import(pathToFileURL(join(SRC, "index.js")).href + "?cold=1");
  setUp("Windia", { noPrices: true });
  const r = await cold.default.fetch(new Request("https://api.maplefm.gg/data/live", { headers: { "User-Agent": "Mozilla/5.0", "CF-Connecting-IP": "192.0.2.2" } }), env, ctx), b = await r.text();
  ok("cold: nothing fresh is public without prices", F.every((f) => f.min > 12 || !b.includes('"' + f.s + '"')) && b.includes("Never"), b.slice(0, 300));
}
function child(src, extra) {
  return new Promise((done) => { const p = spawn(process.execPath, ["--experimental-sqlite", fileURLToPath(import.meta.url)], { env: { ...process.env, WORKER_SRC: src, HOLD_FAULT: "1", ...extra } }); let out = ""; p.stdout.on("data", (d) => { out += d; }); p.stderr.on("data", (d) => { if (!/Experimental/.test(d)) out += d; }); p.on("close", (code) => done({ code, out })); });
}
// planted faults: each must be named by the check it breaks. A copy that crashes doesn't count as caught.
if (!process.env.HOLD_FAULT && !process.env.WORKER_SRC) {
  const FAULTS = [
    ["the old rule: judged by the item's price only", "hold.js", "unit < e.top * HOLD_CUT : e.hl.some(", "false : false && e.hl.some(", /FAIL Windia \/data\/fast: an equipment deal under its own line/],
    ["the 10 minutes counted from the scan", "hold.js", "return at && at <= open && nowS - at < 86400 ? at + HOLD_S : open;", "return t + HOLD_S;", /FAIL Windia \/data\/fast: posted 8 minutes after the scan/],
    ["seeing a listing again restarts its wait", "index.js", "holdTable(v.rows, v.held)", "holdTable(v.rows)", /FAIL Windia \/data\/fast: seen again a minute ago, first seen 16/],
    ["a copy read later gets no wait of its own", "hold.js", '=== 2 ? k + "|x" : k', "=== 9 ? k : k", /FAIL Windia/],
    ["a post counts from when it was tried", "hold.js", "if (d && d.item && d.sent) { const k = postKey(d.s, d.item, d.p); m.set(k, Math.max(m.get(k) || 0, d.sent)); }", "if (d && d.item) { const k = postKey(d.s, d.item, d.p); m.set(k, Math.max(m.get(k) || 0, d.t)); }", /FAIL Windia \/data\/fast: a post that was only tried/],
    ["no prices read as nothing to hold", "hold.js", "if (!table) return 1;", "if (!table) return 0;", /FAIL with no prices to judge by/],
    ["an unknown name read as no deal", "hold.js", "if (!e) return 1;", "if (!e) return 0;", /FAIL Windia \/data\/fast: a name with no price/],
    ["Zenith judged by Windia's prices", "index.js", 'z = world === "Zenith" ? "-zenith" : ""', 'z = ""', /FAIL Zenith \/data\/fast: a/],
    ["the bundle's fast lane not held", "index.js", "if (hp) holdDeals(fd, hp.table, hp.posts);", "", /FAIL Windia \/data\/live's fast lane: a plain deal waits/],
    ["the archive files not held", "index.js", "if (hp) { const a = docAt(t);", "if (false) { const a = docAt(t);", /FAIL Zenith \/data\/live's archive files: a plain deal waits/],
    ["any signed-in account counted as a member", "index.js", "return (a.roles || []).some(r => ids.includes(r));", "return true;", /FAIL Windia: an account without the role/],
    ["Sold marks listed as they come", "index.js", "if (!markHeld(x.k, x.t, tables, t)) ", "", /FAIL Sold marks: a mark on a deal/],
  ];
  const res = await Promise.all(FAULTS.map(async ([name, file, a, b, want]) => {
    const dir = mkdtempSync(join(tmpdir(), "hold-")); cpSync(resolve(SRC, ".."), dir, { recursive: true, filter: (s) => !/node_modules/.test(s) });
    const p = join(dir, "src", file), s = readFileSync(p, "utf8"); if (s.split(a).length !== 2) return [name, false, "the fault could not be planted"];
    writeFileSync(p, s.replace(a, () => b)); const r = await child(join(dir, "src"), {}); rmSync(dir, { recursive: true, force: true });
    return [name, want.test(r.out) && /checks ran/.test(r.out), r.out.split("\n").filter((l) => !/^ok/.test(l)).slice(0, 4)];
  }));
  res.forEach(([n, c, x]) => ok("planted fault caught: " + n, c, x));
}
Date.now = realNow;
console.log(bad ? bad + " failed, checks ran" : "all passed, checks ran"); process.exit(bad ? 1 : 0);

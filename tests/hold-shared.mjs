// The members' head start on every public route of the Worker (Dec 22 2026). The routes held a listing back by the item's
// overall price, while a Mega Deal on equipment is judged by the copy's own line (its slots, scrolls and stats), so a
// good roll at a bargain price reached visitors with, or before, the members' post. Now worker/src/hold.js decides for
// every route, from the prices the board itself worked out, and the 10 minutes run from the post.
// It asks the real Worker the way a signed-out visitor does, in both worlds: /data/fast, /data/live (archive files and
// its fast lane) and /public/gone (Sold marks name a listing by seller, item and price). Then it plants faults in a copy
// of the Worker and expects the checks to name them. Made-up listings only.
// Run: node --experimental-sqlite tests/hold-shared.mjs            WORKER_SRC=<dir> checks another copy of worker/src
// What each of the owner's cases looks like to the server is one row of F below: prices that moved after the post, posts that
// were late, refused, doubled or never answered, listings that left and came back, the exact minute, and so on.
import { DatabaseSync } from "node:sqlite";
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createHmac } from "node:crypto";
import { spawn } from "node:child_process";
import { tmpdir } from "node:os";
import { fileURLToPath, pathToFileURL } from "node:url";
import { join, resolve } from "node:path";
const SRC = resolve(process.env.WORKER_SRC || fileURLToPath(new URL("../worker/src", import.meta.url)));
const W = (await import(pathToFileURL(join(SRC, "index.js")).href)).default, H = await import(pathToFileURL(join(SRC, "hold.js")).href);
let bad = 0; const ok = (n, c, x) => { console.log((c ? "ok   " : "FAIL ") + n + (c ? "" : " | " + JSON.stringify(x))); if (!c) bad++; };

const realNow = Date.now; let clock = 1796700000000; Date.now = () => clock;
const nowS = () => Math.floor(clock / 1000);
const LINE = { ATT: 4, SLOTS: 0, UP: 5 };                                  // the priced line: 3,000,000; the item overall: 900,000
const summary = (world, hl) => ({ at: clock, world: world === "Zenith" ? "Zenith" : undefined, rows: [
  { item: "Steel Plate", typ: 100000 }, { item: "Bronze Ore", typ: 5000 },
  Object.assign({ item: "Work Gloves", equip: true, typ: 900000, rt: { "4|5|ATT|ATT+4|5": [3000000, 10] } }, hl ? { hl: [[3000000, 0, 5, { ATT: 4 }]] } : {})] });
// s: the seller, which is how a row is found again. min: minutes since the scan. sent: minutes
// since the members' post. begun: [minutes since its protection began, what it looked like: 1 could be, 4 a deal, 8 a deal on
// its own line, copies open], as the last board wrote it down. feed: what else the deals job noted about it
const COULD = 1, DEAL = 5, LINED = 9;
const F = [
  { s: "PlainFair", i: "Steel Plate", p: 98000, min: 2, show: true, why: "a fair price is public at once" },
  { s: "PlainDeal", i: "Steel Plate", p: 61000, min: 2, show: false, why: "a plain deal waits" },
  { s: "RollDeal", i: "Work Gloves", p: 2010000, x: LINE, min: 2, show: false, why: "an equipment deal under its own line waits, though it is far above the item's overall price" },
  { s: "RollOther", i: "Work Gloves", p: 2010000, x: { ATT: 2, SLOTS: 0, UP: 5 }, min: 2, show: true, why: "another copy at that price is no deal and is public at once" },
  { s: "RollFair", i: "Work Gloves", p: 2900000, x: LINE, min: 2, show: true, why: "the same line at a fair price is public at once" },
  { s: "RollNoSlots", i: "Work Gloves", p: 2010000, x: { ATT: 4 }, min: 2, show: false, why: "a copy whose slots weren't read could be that line, so it waits" },
  { s: "Unknown", i: "Never Heard Of It", p: 5, min: 2, show: false, why: "a name with no price to judge by waits" },
  // delayed, failed, unclear and repeated posts
  { s: "LatePost", i: "Work Gloves", p: 2020000, x: LINE, min: 11, sent: 3, show: false, why: "posted 8 minutes after the scan: still the members' 3 minutes later" },
  { s: "DonePost", i: "Work Gloves", p: 2030000, x: LINE, min: 13, sent: 11, show: true, why: "public once 10 minutes have passed since the post" },
  { s: "NotYet", i: "Work Gloves", p: 2040000, x: LINE, min: 13, show: false, why: "could still be posted: not public first" },
  { s: "Refused", i: "Work Gloves", p: 2060000, x: LINE, min: 13, feed: { tries: 3 }, show: false, why: "a post that was only tried starts nothing" },
  { s: "GaveUp", i: "Work Gloves", p: 2070000, x: LINE, min: 16, feed: { tries: 40 }, show: true, why: "its post never got through: public 15 minutes after the scan" },
  { s: "Never", i: "Work Gloves", p: 2050000, x: LINE, min: 17, show: true, why: "too old to be posted any more: public" },
  { s: "Maybe", i: "Work Gloves", p: 2130000, x: LINE, min: 17, feed: { maybe: 8 }, show: false, why: "Discord gave no clear answer 8 minutes ago: held as if it had arrived" },
  { s: "MaybeDone", i: "Work Gloves", p: 2140000, x: LINE, min: 17, feed: { maybe: 10 }, show: true, why: "and public 10 minutes after that" },
  { s: "MaybeEarly", i: "Work Gloves", p: 2150000, x: LINE, min: 12, feed: { maybe: 11 }, show: false, why: "an unclear answer never opens a listing before its 15 minutes" },
  { s: "Queued", i: "Work Gloves", p: 2160000, x: LINE, min: 17, feed: { oid: "a1", until: 5 }, show: false, why: "queued for another channel with no receipt: it may have gone out, so it is held as if it had at the last moment" },
  { s: "Dropped", i: "Work Gloves", p: 2170000, x: LINE, min: 17, feed: { oid: "a2", until: 5, asked: 4 }, show: true, why: "the channel says it never posted it: public after 15 minutes" },
  { s: "Doubled", i: "Work Gloves", p: 2180000, x: LINE, min: 14, sent: 11, again: 2, show: true, why: "sent twice: the first one counts, a second doesn't start the 10 minutes again" },
  { s: "AtEdge", i: "Work Gloves", p: 2190000, x: LINE, min: 1, begun: [24, LINED, 1], sent: 9, show: false, why: "accepted exactly at minute 15: it counts, so held 9 minutes later" },
  { s: "PostedLate", i: "Work Gloves", p: 2120000, x: LINE, min: 1, begun: [40, LINED, 1], sent: 2, show: true, why: "already public when it was posted: nothing is taken back" },
  // seeing it again never restarts the wait
  { s: "SeenAgain", i: "Work Gloves", p: 2080000, x: LINE, min: 1, begun: [14, LINED, 1], show: false, why: "seen again a minute ago, first seen 14 minutes ago: it still waits" },
  { s: "NoRestart", i: "Work Gloves", p: 2090000, x: LINE, min: 1, begun: [16, LINED, 1], show: true, why: "seen again a minute ago, first seen 16 minutes ago and never posted: seeing it again doesn't restart the wait" },
  { s: "PlainAgain", i: "Steel Plate", p: 62000, min: 1, begun: [300, DEAL, 1], show: true, why: "a plain deal public for hours stays public when it is seen again" },
  { s: "AgainPosted", i: "Work Gloves", p: 2110000, x: LINE, min: 1, begun: [21, LINED, 1], sent: 9, show: false, why: "posted 12 minutes after the first scan: still the members' 9 minutes later, 21 after the scan" },
  { s: "Gone", i: "Steel Plate", p: 60000, min: 1, begun: [12, DEAL, 0], sent: 8, show: false, why: "left, came back and was scanned as new: the 10 minutes from its post still run" },
  { s: "OldLook", i: "Steel Plate", p: 60100, min: 200, begun: [12, DEAL, 1], sent: 8, old: true, show: false, why: "an older look at a listing now held is held too" },
  { s: "OldFree", i: "Steel Plate", p: 60200, min: 200, show: true, why: "an old row nothing was ever noted about is public" },
  // the price it was judged by moved after its protection began
  { s: "FellPosted", i: "Bronze Ore", p: 4900, min: 6, begun: [6, DEAL, 1], sent: 4, show: false, why: "posted, then the typical price fell and it no longer looks like a deal: still the members'" },
  { s: "FellNew", i: "Bronze Ore", p: 4910, min: 6, sent: 4, show: false, why: "the same before any board wrote its protection down: the post is enough" },
  { s: "FellWaiting", i: "Bronze Ore", p: 4920, min: 8, begun: [8, DEAL, 1], show: false, why: "not posted yet when the price fell: it still waits its 15 minutes" },
  { s: "FellOver", i: "Bronze Ore", p: 4930, min: 1, begun: [16, DEAL, 1], show: true, why: "and is public after them" },
  { s: "FellDone", i: "Bronze Ore", p: 4940, min: 1, begun: [13, DEAL, 1], sent: 11, show: true, why: "and a posted one 10 minutes after its post" },
  { s: "LineGone", i: "Work Gloves", p: 2210000, x: { ATT: 9, SLOTS: 1, UP: 4 }, min: 6, begun: [6, LINED, 1], sent: 4, show: false, why: "posted, then its own line lost its price: still the members'" },
  { s: "ReadAgain", i: "Work Gloves", p: 2220000, x: { ATT: 2, SLOTS: 0, UP: 5 }, min: 2, begun: [6, LINED, 1], sent: 4, show: false, why: "posted, then read again with other stats: still the members'" },
  { s: "Unread", i: "Work Gloves", p: 2230000, min: 2, begun: [6, LINED, 1], sent: 4, show: false, why: "posted, then seen again without its stats: still the members'" },
  // it becomes a deal after it was seen
  { s: "ReadLater", i: "Work Gloves", p: 2100000, x: LINE, min: 1, begun: [300, COULD, 1], show: false, why: "up for hours with its stats unread, a deal on its own line now they are: its own wait starts" },
  { s: "Rose", i: "Steel Plate", p: 63000, min: 1, begun: [300, COULD, 1], show: false, why: "nearly a deal for hours, a real one since the typical price rose: its own wait starts" },
  { s: "RoseNearly", i: "Steel Plate", p: 78000, min: 1, begun: [300, COULD, 1], show: true, why: "still only nearly a deal: public for hours, nothing starts again" },
  { s: "RosePosted", i: "Steel Plate", p: 64000, min: 1, begun: [300, COULD, 1], sent: 0.5, from: 1, show: false, why: "posted before any board noted the new wait: the post says when it began" },
  { s: "RoseTold", i: "Work Gloves", p: 2240000, x: LINE, min: 1, begun: [300, DEAL, 1], sent: 280, show: true, why: "members had it hours ago: no second head start" },
  // seller and price changes, spellings, bundles
  { s: "Reprice", i: "Steel Plate", p: 59000, min: 1, show: false, why: "a lower price is a new listing with its own wait" },
  { s: "Repriced", i: "Steel Plate", p: 95000, min: 1, show: true, why: "raised to a fair price: the new price is public at once" },
  { s: "MiIlie", i: "Steel Plate", p: 60300, min: 6, noted: "Miiiie", begun: [6, DEAL, 1], sent: 4, show: false, why: "a seller's name read with look-alike letters is the same seller" },
  { s: "Misspelt", i: "Steei Plale", p: 60400, min: 6, posted: "Steel Plate", begun: [6, DEAL, 1], sent: 4, show: false, why: "a misspelt item name finds the post by its real name" },
  { s: "MisspeltFair", i: "Steei Plale", p: 97000, min: 6, show: true, why: "and a fair price under a misspelt name is public" },
  { s: "Bundle", i: "Steel Plate", p: 610000, q: 10, min: 2, show: false, why: "a bundle is judged by its price each" },
  { s: "Stack", i: "Steel Plate", p: 600000, q: 10, each: true, min: 13, begun: [13, DEAL, 1], sent: 3, show: false, why: "a posted stack: the record shows the price each, the listing the price of all of it, and they are the same listing" },
  { s: "StackLate", i: "Steel Plate", p: 590000, q: 10, each: true, min: 1, begun: [21, DEAL, 1], sent: 9, show: false, why: "and it keeps its 10 minutes when it was posted late" },
  // copies that sold
  { s: "SoldOut", i: "Steel Plate", p: 60500, min: 1, so: true, begun: [6, DEAL, 0], sent: 4, show: true, why: "sold out: the sale is public at once" },
  { s: "SoldOne", i: "Steel Plate", p: 60600, min: 1, so: true, begun: [6, DEAL, 1], sent: 4, show: false, why: "one copy sold, another still protected at that price: the sale would give it away, so it waits" },
  { s: "SoldDone", i: "Steel Plate", p: 60700, min: 1, so: true, begun: [20, DEAL, 1], sent: 11, show: true, why: "and the sale is public with the rest" },
];
const row = (f, w) => Object.assign({ s: f.s, i: f.i, p: f.p, q: f.q || 1, t: nowS() - f.min * 60, r: "FM5", c: 2 }, f.x ? { x: f.x } : {}, f.so ? { so: true } : {}, w === "Zenith" ? { w } : {});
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
  const ago = (m) => nowS() - Math.round(m * 60), key = (f) => H.holdKey(f.noted || f.s, f.posted || f.i, f.p);
  if (!opt.noPrices) Object.assign(files[z ? "summary-zenith.json" : "summary.json"], { heldNames: { "steei plale": "steel plate" }, heldOld: F.filter((f) => f.old).map((f) => f.s),
    held: Object.fromEntries(F.filter((f) => f.begun).map((f) => [key(f), [ago(f.begun[0]), f.begun[1], f.begun[2]]])) });
  if (!opt.noPosts) files[z ? "discord_dealfeed_zenith.json" : "discord_dealfeed.json"] = F.filter((f) => f.sent || f.feed).flatMap((f) => {
    const e = { t: ago(f.sent || f.min), item: f.posted || f.i, s: f.noted || f.s, p: f.each ? f.p / f.q : f.p, q: f.q || 1, lid: f.lid }, x = f.feed || {}; if (f.each) e.ask = f.p;
    if (f.sent) e.sent = ago(f.sent); if (f.from) e.start = ago(f.from); if (x.tries) e.tries = x.tries; if (x.maybe) e.maybe = ago(x.maybe);
    if (x.oid) { e.oid = x.oid; e.until = ago(x.until); if (x.asked) e.asked = ago(x.asked); }
    return f.again ? [e, Object.assign({}, e, { t: ago(f.again), sent: ago(f.again) })] : [e];
  }).concat(opt.noReport ? [] : [{ asof: ago(opt.asof || 0), run: "1", gaps: (opt.gaps || []).map((g) => g.map(ago)) }]);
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
    // (the fast lane itself only carries the last 20 minutes)
    for (const f of F) if (!(f.show && f.min > 20 && /fast/.test(name))) ok(`${world} ${name}: ${f.why}`, st === 200 && text.includes('"' + f.s + '"') === f.show, [st, f.s]);
  }
  // a protected link opens with the board and not before: a code from a private message (kept in KV) and a code from the
  // members' own post (kept in its record; a post that never went out has no link), each asked by a visitor
  let ip = 0;
  const link = async (code, tok) => { const r = await W.fetch(new Request("https://api.maplefm.gg/link/" + code, { headers: { "User-Agent": "Mozilla/5.0", "CF-Connecting-IP": "192.0.2." + (++ip % 250), ...(tok ? { Authorization: "Bearer " + tok } : {}) } }), env, ctx); return [r.status, await r.text()]; };
  F.forEach((f, n) => { f.lid = f.sent || (f.feed && !f.feed.tries) ? "feedfeedfeed" + String(1000 + n) : undefined; }); setUp(world);
  for (const [n, f] of F.entries()) if (!f.so) {
    const code = "privprivpriv" + String(1000 + n), item = f.i, u = f.p / (f.q || 1);
    KV["link:" + code] = JSON.stringify({ item, w: world, s: f.s, p: u, ask: f.p, q: f.q || 1, x: f.x, t: nowS() - f.min * 60 });
    for (const c of [code].concat(f.lid && !f.old ? [f.lid] : [])) {
      const [st, t] = await link(c), names = /"s":|"p":/.test(t);
      ok(`${world} /link (${c === code ? "private message" : "members' post"}): ${f.why}`, st === 200 && names === f.show && t.includes('"held":true') === !f.show, [f.s, t]);
    }
  }
  setUp(world, { oldBoard: true });
  let [, b] = await get(routes(world)[0][1]);
  ok(`${world}: a board saved before it listed its lines still holds an equipment deal`, !b.includes('"RollDeal"') && b.includes('"PlainFair"'), b.slice(0, 200));
  setUp(world, { noPosts: true });
  [, b] = await get(routes(world)[0][1]);
  ok(`${world}: with the record of posts unreadable, a possible deal waits the longest`, !b.includes('"DonePost"') && !b.includes('"Never"') && b.includes('"PlainFair"'), b.slice(0, 200));
  // the posting job has gone quiet, or was restarted: nobody can say yet that a listing was not posted
  const has = (s) => b.includes('"' + s + '"');
  setUp(world, { asof: 6 }); [, b] = await get(routes(world)[0][1]);
  ok(`${world}: the posting job last reported before minute 12: an unposted deal is held on, a posted one is public on time`, !has("Never") && !has("GaveUp") && has("DonePost") && has("PlainFair"), b.slice(0, 200));
  setUp(world, { asof: 4 }); [, b] = await get(routes(world)[0][1]);
  ok(`${world}: once it has reported after minute 12, the unposted deal is public`, has("Never") && has("GaveUp"), b.slice(0, 200));
  setUp(world, { noReport: true }); [, b] = await get(routes(world)[0][1]);
  ok(`${world}: no report at all: held on`, !has("Never") && has("DonePost"), b.slice(0, 200));
  setUp(world, { gaps: [[9, 7]] }); [, b] = await get(routes(world)[0][1]);
  ok(`${world}: restarted 7 minutes ago: a deal that was waiting then is held as if it had been posted just before`, !has("Never") && !has("GaveUp") && has("DonePost"), b.slice(0, 200));
  setUp(world, { gaps: [[14, 11]] }); [, b] = await get(routes(world)[0][1]);
  ok(`${world}: and is public 10 minutes after the restart`, has("Never") && has("GaveUp"), b.slice(0, 200));
}
// to the second: public exactly when the time is up, not a second before. A new copy of the server gives the same answer
for (const world of ["Windia", "Zenith"]) {
  const at = async (ago, post, look) => {
    setUp(world); const z = world === "Zenith", f = { s: "Second", i: "Steel Plate", p: 61111 }, S = nowS() - ago;
    const r1 = Object.assign({ s: f.s, i: f.i, p: f.p, q: 1, t: nowS() - Math.min(ago, 30), r: "FM5", c: 2 }, z ? { w: "Zenith" } : {});
    files[z ? "inbox-zenith.json" : "inbox.json"][0].rows = [r1];
    files[z ? "summary-zenith.json" : "summary.json"].held = { [H.holdKey(f.s, f.i, f.p)]: [S, DEAL, 1] };
    files[z ? "discord_dealfeed_zenith.json" : "discord_dealfeed.json"] = (post === undefined ? [] : [{ t: S, item: f.i, s: f.s, p: f.p, sent: S + post, start: S }]).concat([{ asof: nowS(), gaps: [] }]);
    const again = (await import(pathToFileURL(join(SRC, "index.js")).href + "?again=" + world + ago + post)).default;
    const one = async (w) => (await (await w.fetch(new Request("https://api.maplefm.gg/data/live" + (z ? "?world=zenith" : ""), { headers: { "User-Agent": "Mozilla/5.0", "CF-Connecting-IP": "192.0.2.3" } }), env, ctx)).text()).includes('"Second"');
    return [await one(W), await one(again)].join() === [look, look].join();
  };
  ok(`${world}: never posted: held at 14:59, public at 15:00`, await at(899, undefined, false) && await at(900, undefined, true));
  ok(`${world}: posted at 2:00: held at 11:59, public at 12:00`, await at(719, 120, false) && await at(720, 120, true));
  ok(`${world}: accepted at 15:00: held at 24:59, public at 25:00`, await at(1499, 900, false) && await at(1500, 900, true));
  ok(`${world}: accepted at 15:01: already public, and stays so`, await at(902, 901, true));
}
// an upload of hours ago that also shows a listing now held, and one that doesn't
{ setUp("Windia"); const o = F.find((f) => f.old), day = (s, p) => ({ at: new Date(clock - 5 * 3600e3).toISOString(), src: "watcher-shop", who: "S", inbox: "bbbb", day: "e", u: nowS() - 18000, rows: [{ s, i: "Steel Plate", p, q: 1, t: nowS() - 18000, r: "FM5", c: 2 }] });
  files["inbox.json"] = [day(o.s, o.p), day(o.s, 99000), day("OldFree", 60200)];
  const [, b] = await get("/data/live");
  ok("an upload from hours ago: the look at a listing now held is out, the seller's other listing and everyone else's are in", !b.includes(":" + o.p) && b.includes(":99000") && b.includes(":60200"), b.slice(0, 300)); }
// who sees what: members have every deal at once, nobody else does, whatever they send. Both worlds
for (const world of ["Windia", "Zenith"]) {
  const q = world === "Zenith" ? "world=zenith" : "world=windia", held = F.filter((f) => !f.show).map((f) => f.s);
  const WHO = [["a member", () => token(1), true], ["an account without the role", () => token(2), false], ["a visitor", () => "", false], ["a forged sign-in", () => token(1, "guess"), false], ["a locked member", () => token(3), false]];
  for (const [who, tok, sees] of WHO) {
    setUp(world);
    const [, a] = await get("/data/fast?club=1&" + q, tok()), [, b] = await get("/data/live" + (world === "Zenith" ? "?" + q : ""), tok()), [st, c] = await get("/deals/mega?" + q, tok());
    const n = (t) => held.filter((s) => t.includes('"' + s + '"')).length, lane = F.filter((f) => !f.show && f.min <= 20).length;
    ok(`${world}: ${who} ${sees ? "has every deal at once" : "gets nothing of a held deal"}, live listings, download and deals tab`, sees ? n(a) === lane && n(b) === held.length && st === 200 && c.includes("LatePost") : n(a) + n(b) + n(c) === 0 && (st === 401 || st === 403), [who, n(a), n(b), n(c), st, held.length]);
  }
}
// Sold marks
setUp("Windia"); db.exec("DELETE FROM gone");
const mark = (k, min) => db.prepare("INSERT INTO gone (k, v, t) VALUES (?, ?, ?)").run(k, "v" + k + min, clock - min * 60e3);
mark("rolldeal|work gloves|2010000", 1); mark("plaindeal|steel plate|61000", 1); mark("plainfair|steel plate|98000", 1); mark("older|work gloves|2010000", 40); mark("fellposted|bronze ore|4900", 1); mark("fellposted|bronze ore|4901", 90); mark("felldone|bronze ore|4940", 1);
{ const [, b] = await get("/public/gone"), it = JSON.parse(b).items;
  ok("Sold marks: a mark on a deal still in its head start isn't in the public list", !it["rolldeal|work gloves|2010000"] && !it["plaindeal|steel plate|61000"], it);
  ok("Sold marks: nor one on a posted deal whose typical price fell since, whatever the mark's age or price", !it["fellposted|bronze ore|4900"] && !it["fellposted|bronze ore|4901"] && !!it["felldone|bronze ore|4940"], it);
  ok("Sold marks: other marks are there at once, and that one once it is older", !!it["plainfair|steel plate|98000"] && !!it["older|work gloves|2010000"], it); }
// no prices at all, asked of a Worker that never had any
if (!process.env.HOLD_COLD) {
  const r = await child(process.env.WORKER_SRC || SRC, { HOLD_COLD: "1" });
  ok("with no prices to judge by, nothing fresh is public and older rows still are", /^ok   cold/m.test(r.out) && !/^FAIL cold/m.test(r.out), r.out.slice(-300));
} else {
  const cold = await import(pathToFileURL(join(SRC, "index.js")).href + "?cold=1");
  setUp("Windia", { noPrices: true });
  const r = await cold.default.fetch(new Request("https://api.maplefm.gg/data/live", { headers: { "User-Agent": "Mozilla/5.0", "CF-Connecting-IP": "192.0.2.2" } }), env, ctx), b = await r.text();
  ok("cold: nothing fresh is public without prices", F.every((f) => f.min > 12 || f.so || f.sent || f.feed || !b.includes('"' + f.s + '"')) && b.includes('"OldFree"'), b.slice(0, 300));
}
function child(src, extra) {
  return new Promise((done) => { const p = spawn(process.execPath, ["--experimental-sqlite", fileURLToPath(import.meta.url)], { env: { ...process.env, WORKER_SRC: src, HOLD_FAULT: "1", ...extra } }); let out = ""; p.stdout.on("data", (d) => { out += d; }); p.stderr.on("data", (d) => { if (!/Experimental/.test(d)) out += d; }); p.on("close", (code) => done({ code, out })); });
}
// planted faults: each must be named by the check it breaks. A copy that crashes doesn't count as caught.
if (!process.env.HOLD_FAULT && !process.env.WORKER_SRC) {
  const FAULTS = [
    ["the old rule: judged by the item's price only", "hold.js", "if (x && typeof x === \"object\") {", "if (false) {", /FAIL Windia \/data\/fast: an equipment deal under its own line/],
    ["a typical price that falls releases a posted deal", "hold.js", "  if (post) return post.start || s", "  if (!bits) return 0;\n  if (post) return post.start || s", /FAIL Windia \/data\/fast: posted, then the typical price fell(?=[^]*FAIL Zenith \/data\/fast: posted, then its own line lost)/],
    ["and one that is still waiting", "hold.js", "  if (!s) return bits ? t : 0;", "  if (!s || !bits) return bits ? t : 0;", /FAIL Windia \/data\/fast: not posted yet when the price fell/],
    ["the 10 minutes counted from the scan", "hold.js", "return post.sent <= open ? post.sent + HOLD_S : open;", "return start + HOLD_S;", /FAIL Windia \/data\/fast: posted 8 minutes after the scan/],
    ["seeing a listing again restarts its wait", "hold.js", "held: obj(v.held)", "held: obj()", /FAIL Windia \/data\/fast: seen again a minute ago, first seen 16/],
    ["a copy read later gets no wait of its own", "hold.js", "return (bits & (B_ITEM | B_LINE) & ~seen[1]) && t >= holdEnd(s, null, rec) ? t : s;", "return s;", /FAIL Windia \/data\/fast: up for hours with its stats unread/],
    ["a post counts from when it was tried", "hold.js", "sent: d.sent || 0, maybe:", "sent: d.sent || d.t, maybe:", /FAIL Windia \/data\/fast: a post that was only tried/],
    ["an unclear answer read as not posted", "hold.js", "maybe: d.sent ? 0 : d.maybe ||", "maybe: d.sent ? 0 : 0 &&", /FAIL Windia \/data\/fast: Discord gave no clear answer/],
    ["the last of two posts counts", "hold.js", "p.sent < was.sent", "p.sent > was.sent", /FAIL Windia \/data\/fast: sent twice/],
    ["a stack's post not found", "hold.js", "holdKey(d.s, d.item, d.ask || d.p)", "holdKey(d.s, d.item, d.p)", /FAIL Windia \/data\/fast: and it keeps its 10 minutes when it was posted late/],
    ["a link's code opened by its own clock", "index.js", "held = isHeld(rec.sold && R.table ? Object.assign({ so: true }, row) : row, R.table, R.posts, nowS, looks ? looks.came : 0, looks)", "held = !rec.sold && nowS - t < 600", /FAIL Zenith \/link \(private message\): could still be posted/],
    ["a job that went quiet read as not posted", "hold.js", "if (rec.asof < start + WIN_S) return start + MAX_S;", "", /FAIL Windia: the posting job last reported before minute 12/],
    ["a restart forgotten", "hold.js", "rec.gaps.forEach(", "[].forEach(", /FAIL Zenith: restarted 7 minutes ago/],
    ["one second early", "hold.js", "if (nowS >= h.end) return false;", "if (nowS + 1 >= h.end) return false;", /FAIL Windia: never posted: held at 14:59(?=[^]*FAIL Zenith: accepted at 15:00)/],
    ["a sold copy shown while another is held", "hold.js", "return !r.so || !!(h.seen && h.seen[2] > 0);", "return !r.so;", /FAIL Windia \/data\/fast: one copy sold, another still protected/],
    ["older looks at a held listing left in", "hold.js", "  if (!table || !table.old.size) return false;", "  return false;", /FAIL an upload from hours ago/],
    ["no prices read as nothing to hold", "hold.js", "if (!e) return B_COULD;", "if (!e) return 0;", /FAIL with no prices to judge by(?=[^]*)|FAIL Windia \/data\/fast: a name with no price/],
    ["Zenith judged by Windia's prices", "index.js", 'z = world === "Zenith" ? "-zenith" : ""', 'z = ""', /FAIL Zenith \/data\/fast: a/],
    ["the bundle's fast lane not held", "index.js", "if (hp) holdDeals(fd, hp.table, hp.posts);", "", /FAIL Windia \/data\/live's fast lane: a plain deal waits/],
    ["the archive files not held", "index.js", "one = hp && mayHold(", "one = false && mayHold(", /FAIL Zenith \/data\/live's archive files: a plain deal waits/],
    ["any signed-in account counted as a member", "index.js", "return (a.roles || []).some(r => ids.includes(r));", "return true;", /FAIL Windia: an account without the role/],
    ["Sold marks listed as they come", "index.js", "if (!markHeld(x.k, x.t, worlds, t)) ", "", /FAIL Sold marks: a mark on a deal/],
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

// The members' head start while something the server reads is failing (hold.js, rule 7): a new listing waits until the
// server knows it judged it by the newest prices, 25 minutes at most.
// This plays hours of made-up market against the real server: prices that move with every build, scans every 15 seconds,
// deals posted to members, GitHub failing in every way we know, new copies of the server in the middle of it. A listing
// seen by a visitor before its time was up is EARLY, if the newest prices of its arrival could make it a deal and so
// could every build until members were sent it.
// Run: node --experimental-sqlite tests/hold-newest.mjs      FAULTS=1 also plants faults (weekly)      NUMBERS=1 counts
// WORKER_SRC=<dir> checks another copy of worker/src
import { DatabaseSync } from "node:sqlite";
import { createHash, createHmac } from "node:crypto";
import { deflateSync } from "node:zlib";
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { tmpdir } from "node:os";
import { fileURLToPath, pathToFileURL } from "node:url";
import { join, resolve } from "node:path";
const SRC = resolve(process.env.WORKER_SRC || fileURLToPath(new URL("../worker/src", import.meta.url))), mod = (n) => import(pathToFileURL(join(SRC, n)).href);
const I = await mod("index.js"), F = await mod("fast.js"), H = await mod("hold.js"), W = I.default;
let bad = 0; const ok = (n, c, x) => { console.log((c ? "ok   " : "FAIL ") + n + (c ? "" : " | " + JSON.stringify(x))); if (!c) bad++; };
let seed = 7; const rnd = () => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed / 2147483648; };

let clock = 1796700000000; Date.now = () => clock; const nowS = () => Math.floor(clock / 1000);
const db = new DatabaseSync(":memory:");
const D1 = { prepare: (sql, args = []) => ({ bind: (...a) => D1.prepare(sql, a), all: async () => ({ results: db.prepare(sql).all(...args) }), first: async () => db.prepare(sql).get(...args) || null, run: async () => { db.prepare(sql).run(...args); return {}; } }),
  batch: async (l) => { for (const s of l) await s.run(); return []; } };
const env = { INBOX_DB: D1, ARCHIVE_READ: "t", SESSION_SECRET: "synthetic", ACCOUNTS: { get: async () => null, put: async () => {}, delete: async () => {} } };
let kept = new Map(); const url = (k) => String(k.url || k);      // Cloudflare's cache for one location, with its time limits
globalThis.caches = { default: { match: async (k) => { const v = kept.get(url(k)); return v && v.until > clock ? v.r.clone() : undefined; },
  put: async (k, r) => { kept.set(url(k), { r: r.clone(), until: clock + 1000 * Number((/max-age=(\d+)/.exec(r.headers.get("Cache-Control") || "") || [0, 0])[1]) }); } } };

// ---- GitHub: commits in order { sha, t, files }, what it answers now, and its branch address, a copy up to 5 minutes old
let commits = [], api = "up", raw = "up", behind = 0, asked = 0, free = 0;
const SHA = (n) => createHash("sha1").update("c" + n).digest("hex"), at = (t) => { for (let i = commits.length; i--;) if (commits[i].t <= t) return commits[i]; return null; };
globalThis.fetch = async (u, o) => {
  u = url(u);
  if (/commits\/live$/.test(u)) {
    asked++; const s = api === "flaky" ? (rnd() < 0.6 ? "refuses" : "up") : api;
    if (s === "gone") throw new Error("network"); if (s !== "up") return new Response("rate limited", { status: 403 });
    const c = at(clock - behind) || commits[0]; if (o && o.headers["If-None-Match"] === '"' + c.sha + '"') { free++; return new Response(null, { status: 304 }); }
    return new Response(c.sha);
  }
  const m = /clubfm-archive\/([^/]+)\/data\/([\w-]+)\.json/.exec(u); if (!m) return new Response("", { status: 404 });
  if (raw === "gone") throw new Error("network"); if (raw !== "up") return new Response("", { status: 503 });
  const c = m[1] === "live" ? at(clock - rnd() * 300e3) : commits.find((x) => x.sha === m[1]), f = c && c.files[m[2]];
  return f ? new Response(JSON.stringify(f)) : new Response("", { status: 404 });
};

// ---- the market
const ID = "ab".repeat(8), REG = "cd".repeat(32); let seq = 0;
const upload = async (rows, id = ID) => {                                  // a scanner's signed post, through the server's own door
  const m = { v: 3, id, seq: ++seq, k: 0, n: 1, reg: REG, nm: "Synth", z: deflateSync(JSON.stringify([{ src: "watcher-shop", rows }])).toString("base64") };
  m.sig = createHmac("sha256", Buffer.from(REG, "hex")).update(`${m.id}|${m.seq}|${m.k}|${m.n}|${m.z}`).digest("hex");
  if (await F.fastPut(env, JSON.stringify(m)) !== rows.length) throw new Error("upload refused");
};
let ip = 0, extra = false, raws = 0; const lived = (l) => { raws += l.length; return l; };
const names = (t) => { extra = extra || /"(f|g|y|came|read|known)":/.test(t); return [...t.matchAll(/"s":"(S\d+)"/g)].map((m) => m[1]); };
const page = async (path) => (await W.fetch(new Request("https://api.maplefm.gg" + path, { headers: { "User-Agent": "Mozilla/5.0", "CF-Connecting-IP": "192.0.2." + (++ip % 250) } }), env, { waitUntil() {}, passThroughOnException() {} })).text();
// what a visitor can read: the fast feed, and (all) the raw download with the archive's scans
const look = async (w, all) => { const q = w === "Zenith" ? "?world=zenith" : ""; return new Set(names(await page("/data/fast" + q)).concat(all ? lived(names(await page("/data/live" + q))) : [])); };
const restart = (cache) => { I.holdForget(); F.fastForget(); if (cache) kept = new Map(); };
await look("Windia");                                             // makes its own tables

// Plays `mins` minutes. on(minute) sets what fails; stamp(at, n) can write a wrong date on a build; pump(minute) false: no build
async function play(w, mins, { on = () => {}, stamp = (t) => t, pump = () => true, report = true } = {}) {
  clock += 6 * 3600e3; restart(true); db.exec("DELETE FROM fast"); commits = []; api = raw = "up"; behind = 0;
  const z = w === "Zenith", L = new Map(), builds = [], early = [], t0 = clock; let typ = 100000, n = 0, made = null, slow = 0, out = 0, prev = new Set(), blinks = 0;
  const row = (o) => Object.assign({ s: o.s, i: "Steel Plate", p: o.p, q: 1, t: o.t2 || o.t, r: "FM5", c: 2 }, z ? { w } : {});
  const files = () => ({ ["summary" + (z ? "-zenith" : "")]: made && { at: made.said, world: z ? "Zenith" : undefined, rows: [{ item: "Steel Plate", typ: made.typ }], held: made.held },
    ["inbox" + (z ? "-zenith" : "")]: [{ at: new Date(clock).toISOString(), src: "watcher-shop", who: "Synth", inbox: "aaaa", day: "d", rows: [...L.values()].filter((l) => l.came < clock).slice(-240).map((l) => row(l)), u: nowS() }],
    ["discord_dealfeed" + (z ? "_zenith" : "")]: [...L.values()].filter((l) => l.sent && l.sent <= clock).map((l) => ({ t: l.t, item: "Steel Plate", s: l.s, p: l.p, q: 1, start: l.t, sent: Math.floor(l.sent / 1000) })).concat(report ? { asof: nowS(), run: "1", gaps: [], board: builds.length ? builds[builds.length - 1].said : 0 } : []) });
  const push = () => commits.push({ sha: SHA(++n + "|" + w + t0), t: clock, files: files() });
  const key = (l) => H.holdKey(l.s, "Steel Plate", l.p), notes = (typ, was) => { const rec = H.holdPosts(files().discord_dealfeed || files().discord_dealfeed_zenith, nowS()), o = {};      // what the board's build writes down
    for (const l of L.values()) if (clock - l.came < 1800e3) { const v = H.holdNote(was[key(l)], rec.posts[key(l)], H.holdBits({ typ }, l.p), l.t, 1, rec); if (v) o[key(l)] = v; } return o; };
  const judge = (t) => { let b = null; for (const x of builds) if (x.t <= t) b = x; return b; };           // the newest prices saved by then
  let next = clock, save = null;
  for (let s = 0; s < mins * 60; s += 15, clock += 11e3) {
    const min = s / 60; on(min);
    if (clock >= next) { next = clock + 420e3; if (pump(min)) { typ = Math.round(Math.min(400000, Math.max(40000, typ * (0.75 + rnd() * 0.65)))); save = { typ, held: notes(typ, made ? made.held : {}), at: clock, said: stamp(clock, builds.length), t: clock + 45e3 }; } }
    if (save && clock >= save.t) { made = save; builds.push(save); save = null; push(); } else if (made && s % 60 === 0) push();
    await I.holdRule(env, w); clock += 4e3;                        // another visitor a moment before: GitHub's answer is already 4 seconds old
    if (!builds.length) continue;
    const rows = [], u = Math.round(typ * (0.6 + rnd() * 0.6)), l = { s: "S" + L.size, p: u, t: nowS() - Math.floor(rnd() * 10), came: clock, n: L.size };
    L.set(l.s, l); rows.push(l);
    // the shops of the last 50 minutes are scanned again every few minutes; members are sent what the newest prices call a deal
    for (const o of L.values()) if (o !== l && clock - o.came < 3000e3 && (s / 15 + o.n) % 16 === 0) { o.t2 = nowS(); rows.push(o); }
    const b = judge(l.came); l.deal = l.p < b.typ * 0.8;
    // the posting job looks once a minute, with the prices it has just made; Discord sometimes takes a post only later
    for (const o of L.values()) if (!o.sent && clock > o.came && clock - o.came < 700e3 && (s + o.n * 15) % 60 === 0 && o.p <= (save || made).typ * 0.75 && rnd() < 0.7) o.sent = clock;
    await upload(rows.map(row));
    const all = s % 180 === 0, seen = await look(w, all);
    for (const o of L.values()) {
      const end = o.sent ? o.sent + 600e3 : o.t * 1000 + 900e3, on = seen.has(o.s), could = [save, ...builds].filter((x) => x && x.t > o.came && x.at < o.came + 1500e3).map((x) => o.p < x.typ * 0.8), kept = o.deal && !(o.freed = o.freed || !o.sent && !could.every(Boolean));
      if (could.some(Boolean) || o.p < judge(clock).typ * 0.8) o.later = true;                     // not an ordinary listing
      if (on && !o.seen) { o.seen = clock; if (!o.deal && !o.later) slow = Math.max(slow, clock - o.came); }
      if (on && kept && clock < end - 1000) early.push([o.s, Math.round((clock - o.came) / 1000), +min.toFixed(1)]);
      if (!all && !on && prev.has(o.s) && !o.deal && !o.later && nowS() - (o.t2 || o.t) < 1200) blinks++;
      if (!on && !o.seen && !o.deal && !o.later) out = Math.max(out, clock - o.came);
    }
    if (!all) prev = seen;
  }
  const hidden = Math.round(Math.max(...[...L.values()].map((l) => (l.seen || clock) - l.came)) / 1000);      // deals too
  const fair = [...L.values()].filter((l) => !l.deal && !l.later && l.came < clock - 60e3);
  return { early, hidden, all: L.size, deals: L.size - fair.length, slow: Math.round(slow / 1000), out: Math.round(out / 1000), blinks, after: (m) => Math.max(0, ...fair.filter((l) => l.came >= t0 + m * 60e3).map((l) => ((l.seen || clock) - l.came) / 1000)) };
}
const ONLY = process.env.ONLY, num = [];
for (const w of ["Windia", "Zenith"]) {
  const run = async (name, mins, o, more) => {
    if (ONLY && !(name.includes(ONLY) && w === "Windia")) return;
    const r = await play(w, mins, o); num.push([w, name, r.all, r.early.length, r.slow, r.out]);
    ok(`${w}: ${name}: no protected deal is shown early`, r.early.length === 0 && r.all > 100 && r.deals > 20, [r.early.length, r.early.slice(0, 3), r.all, r.deals]);
    ok(`${w}: ${name}: no ordinary listing waits longer than 25 minutes`, Math.max(r.slow, r.out) <= 1500 + 240 + 30, [r.slow, r.out]);
    ok(`${w}: ${name}: nothing at all, deals too, stays hidden longer than 25 minutes`, r.hidden <= 1500 + 30, r.hidden);
    if (more) more(r);
  };
  const between = (a, b, x, y) => (m) => { [api, raw] = m >= a && m < b ? [x, y] : ["up", "up"]; };
  await run("everything works", 90, {}, (r) => { ok(`${w}: everything works: an ordinary listing is public within 30 seconds, and stays`, r.slow <= 30 && !r.blinks, [r.slow, r.blinks]); });
  await run("GitHub is down altogether for 60 minutes", 150, { on: between(40, 100, "gone", "gone") }, (r) => ok(`${w}: after an outage: back to normal within 30 seconds`, r.after(101) <= 30, r.after(101)));
  await run("short failures, again and again", 120, { on: (m) => { api = m % 9 < 3 ? "refuses" : "flaky"; raw = m % 13 < 1 ? "refuses" : "up"; } });
  await run("GitHub won't name the newest version for 60 minutes while new prices keep coming", 150, { on: between(40, 100, "refuses", "up") }, (r) => {
    ok(`${w}: new prices during an outage are used: an ordinary listing waits 15 minutes at most`, Math.max(r.slow, r.out) <= 900, [r.slow, r.out]);
    ok(`${w}: reconnecting: back to normal within 30 seconds`, r.after(101) <= 30, r.after(101)); });
  await run("new copies of the server all through an outage, with nothing kept", 150, { on: (m) => { between(40, 110, "refuses", "up")(m); if (m >= 40 && m % 3 === 0) restart(true); } });
  await run("new copies of the server while GitHub is down altogether", 150, { on: (m) => { between(40, 110, "gone", "gone")(m); if (m >= 40 && m % 4 === 0) restart(m % 8 === 0); } });
  await run("GitHub won't name it for 8 of every 12 minutes", 300, { on: (m) => { api = m % 12 < 8 ? "refuses" : "up"; } });
  await run("GitHub names an older version for a minute, now and then", 200, { on: (m) => { behind = m % 5 < 1 ? 240e3 : 0; } });
  await run("the posting job has stopped reporting", 300, { report: false });
  await run("only the price files can't be read", 120, { on: between(40, 80, "up", "refuses") });
  await run("the prices stop coming for 2 hours", 200, { pump: (m) => m < 30 || m > 150 }, (r) => {
    ok(`${w}: prices over half an hour old prove nothing: a new listing waits`, r.slow > 900, r.slow);
    ok(`${w}: when the prices come again: back to normal within 30 seconds`, r.after(162) <= 30, r.after(162)); });
  await run("a build dated 5 days ahead, one dated yesterday and one without a date", 150, { stamp: (t, n) => (n === 5 ? t + 5 * 864e5 : n === 9 ? t - 864e5 : n === 13 ? 0 : t) }, (r) => ok(`${w}: after a wrong date: back to normal with the next right one`, r.after(115) <= 30, r.after(115)));
}
// a listing nobody has written down yet: no new prices for an hour, and it is scanned again every minute
{ restart(true); db.exec("DELETE FROM fast"); api = raw = "up"; behind = 0; clock += 6 * 3600e3; const t0 = clock, x = (a) => ({ SLOTS: 5, UP: 0, ATT: a });
  commits = [{ sha: SHA("stats"), t: t0, files: { summary: { at: t0, rows: [{ item: "Work Gloves", typ: 1000, hl: [[3000, 5, 0, { ATT: 4 }], [3000, 5, 0, { ATT: 6 }]] }], held: {} }, discord_dealfeed: [{ asof: Math.floor(t0 / 1000) + 9e3, run: "1", gaps: [] }] } }];
  const shown = {}, all = [1, 2, 3, 4, 5, 6, 9, 10, 11, 12, 13].map((n) => "S" + n), row = (s, p, st, o) => Object.assign({ s, i: "Work Gloves", p, q: 1, t: nowS(), r: "FM5", c: 2 }, st ? { x: st } : {}, o ? { _o: o } : {});
  for (let m = 1; m <= 60; m++) { clock = t0 + m * 60e3;
    await upload([row("S1", 700), row("S2", 2000, m < 20 ? null : x(4)), row("S3", 2000, m < 20 ? x(2) : x(4)), row("S4", 2000, m % 2 ? x(4) : null)]);
    await upload([row("S5", 2000, m >= 5 ? x(4) : null)]); await upload([row("S5", 2000), row("S6", 700, x(2))], "ef".repeat(8)); if (m >= 12) await upload([row("S6", 700, x(4))]);
    await upload([row("S9", 2000, x(2)), row("S9", 2000, x(4), 1), row("S10", 2000, x(m < 2 ? 4 : m < 4 ? 2 : 3)), row("S11", 2000, x(2)), row("S12", 2000, x(4)), ...(m >= 10 ? [row("S12", 2000, x(6), 1)] : [])]);
    await upload([...(m >= 10 ? [row("S11", 2000, x(4))] : []), row("S13", 2000, m % 2 ? x(2) : null), row("S13", 2000, m < 3 ? x(4) : x(3), 1)], "ef".repeat(8));
    await I.holdRule(env, "Windia"); const v = await look("Windia"); for (const k of all) (shown[k] = shown[k] || []).push(v.has(k) ? 1 : 0); }
  const on = (k, m) => shown[k][m - 1], first = (k, from) => shown[k].indexOf(1, from - 1) + 1;
  ok("a deal scanned every minute is public 15 minutes after it first came, not after its last scan", !on("S1", 1) && !on("S1", 15) && first("S1", 1) === 16, first("S1", 1));
  ok("its stats are read later and make it a deal: 15 minutes from then", on("S2", 19) && !on("S2", 20) && !on("S2", 34) && first("S2", 20) === 35, first("S2", 20));
  ok("read again with other stats that make it a deal: the same", on("S3", 19) && !on("S3", 20) && !on("S3", 34) && first("S3", 20) === 35, first("S3", 20));
  ok("stats read only every other time: hidden for 15 minutes, then public for good", shown.S4.join("") === "0".repeat(15) + "1".repeat(45), shown.S4.join(""));
  ok("one scanner reads its stats, another only sees it: hidden for both, 15 minutes from the reading", shown.S5.join("") === "1".repeat(4) + "0".repeat(15) + "1".repeat(41), shown.S5.join(""));
  ok("a deal at its item's price already: other stats from another scanner don't lengthen it", shown.S6.join("") === "0".repeat(15) + "1".repeat(45), shown.S6.join(""));
  const is = (n, k, a, b) => ok(n, shown[k].join("") === "1".repeat(a) + "0".repeat(15) + "1".repeat(45 - a), shown[k].join(""));
  is("two copies at one price, one a deal by its stats: both hidden for 15 minutes", "S9", 0);
  is("read once as a deal, then twice otherwise: hidden for 15 minutes all the same", "S10", 0);
  is("another scanner finds the second copy, a deal, later: 15 minutes from then", "S11", 9);
  is("the second copy is a deal too: it doesn't lengthen the first one's time", "S12", 0);
  is("two copies, one read now and then and one read differently: once 15 minutes", "S13", 0); }
// a copy whose stats are read in another way every minute. And no new prices for 90 minutes: nobody can be sure of them from
// minute 30, so a listing that comes after that waits 25 minutes, and stats read after that wait start a protection of their own
{ restart(true); db.exec("DELETE FROM fast"); clock += 6 * 3600e3; const t0 = clock, x = (a, n) => ({ SLOTS: 5, UP: 0, ATT: a, ...(n ? { ACC: n } : {}) }), shown = {}, ks = [20, 21, 22, 23, 24, 25, 26].map((n) => "S" + n);
  commits = [{ sha: SHA("many"), t: t0, files: { summary: { at: t0, rows: [{ item: "Work Gloves", typ: 1000, hl: [[3000, 5, 0, { ATT: 4 }]] }], held: {} }, discord_dealfeed: [{ asof: Math.floor(t0 / 1000) + 9e4, run: "1", gaps: [] }] } }];
  const row = (s, st) => ({ s, i: "Work Gloves", p: 2000, q: 1, t: nowS(), r: "FM5", c: 2, x: st });
  for (let m = 1; m <= 95; m++) { clock = t0 + m * 60e3 - 50e3;
    for (let i = 0; i < 4; i++) { clock += 10e3; await upload([row("S26", m === 1 && i === 1 ? x(4) : x(2, Math.min(m, 20) * 4 + i))]); }      // 80 readings in 20 minutes
    clock = t0 + m * 60e3;
    for (let i = 0; i < 2; i++) { clock += 5e3; const n = m * 2 + i; if (m <= 60) await upload([row("S20", n === 60 ? x(4) : x(2, n)), row("S21", n === 3 ? x(4) : x(2, n)), row("S22", x(4, n))]); }      // 120 readings each
    if (m >= 35) await upload([row("S23", x(m < 65 ? 2 : 4)), row("S24", x(m < 50 ? 2 : 4)), row("S25", x(2))]);
    await I.holdRule(env, "Windia"); const v = await look("Windia"); for (const k of ks) (shown[k] = shown[k] || []).push(v.has(k) ? 1 : 0); }
  const is = (n, k, from, a, b) => ok(n, shown[k].slice(from - 1, 60 + (from > 30 ? 35 : 0)).join("") === shown[k].slice(from - 1, 60 + (from > 30 ? 35 : 0)).map((_, i) => (i + from >= a && i + from < b ? 0 : 1)).join(""), shown[k].join(""));
  is("the 60th way its stats were read makes it a deal: 15 minutes from then", "S20", 1, 30, 45);
  is("the second one did, and a hundred others follow: 15 minutes, once", "S21", 1, 1, 16);
  is("the second of 80 readings in 20 minutes: 15 minutes all the same", "S26", 1, 1, 16);
  is("every one of them does: 15 minutes, once", "S22", 1, 1, 16);
  is("old prices: a listing waits 25 minutes, and stats read later that make it a deal hide it again, 15 minutes", "S23", 65, 65, 80);
  is("old prices: stats read during those 25 minutes don't make them longer", "S24", 35, 35, 60);
  is("old prices: an ordinary listing waits 25 minutes", "S25", 35, 35, 60); }
// the same while prices are made every 8 minutes, by a build that saw no stats and wrote nothing down. One that failed left
// the archive newer than its prices, and there a scan without stats
{ restart(true); db.exec("DELETE FROM fast"); clock += 6 * 3600e3; const t0 = clock, x = { SLOTS: 5, UP: 0, ATT: 4 }, shown = [], down = []; commits = [];
  const row = (s, st) => Object.assign({ s, i: "Work Gloves", p: 2000, q: 1, t: nowS(), r: "FM5", c: 2 }, st ? { x } : {}), plain = () => Object.assign(row("S9", 1), { x: { SLOTS: 5, UP: 0, ATT: 2 } });
  const files = (at, rows) => ({ summary: { at, rows: [{ item: "Work Gloves", typ: 1000, hl: [[3000, 5, 0, { ATT: 4 }]] }], held: {} }, discord_dealfeed: [{ asof: Math.floor(t0 / 1000) + 9e3, run: "1", gaps: [] }], inbox: rows.length ? [{ at: new Date(clock).toISOString(), src: "watcher-shop", who: "Synth", inbox: "aaaa", day: "d", rows, u: nowS() }] : [] });
  let made = t0; for (let m = 0; m <= 50; m++) { clock = t0 + m * 60e3;
    if (m) { await upload([row("S7", m % 2), row("S8", m < 3), plain(), Object.assign(row("S9", 1), { _o: 1 })]); await upload([row("S8")], "ef".repeat(8)); }
    if (m % 8 === 0) { if (m !== 8) made = clock; commits.push({ sha: SHA("w" + m), t: clock, files: files(made, m ? [row("S7"), row("S8"), plain()] : []) }); clock += 5e3; }
    if (m) { await I.holdRule(env, "Windia"); const v = await look("Windia"), a = await look("Windia", true); shown.push(v.has("S7") ? 1 : 0); down.push(a.has("S7") || a.has("S8") || a.has("S9") ? 1 : 0); } }
  const right = "0".repeat(15) + "1".repeat(35);
  ok("the build never saw its stats: still 15 minutes, once", shown.join("") === right, shown.join(""));
  ok("nor does the raw download show it earlier, or keep it longer", down.join("") === right, down.join("")); }
// what streams show of Zenith comes with Windia's raw download: judged by Zenith's prices too, and Windia's own stream reads as before
{ restart(true); db.exec("DELETE FROM fast"); clock += 6 * 3600e3; const t0 = clock, shown = {}; commits = [];
  const row = (s, p) => ({ s, i: "Steel Plate", p, q: 1, t: Math.floor(t0 / 1000) }), at = new Date(t0).toISOString(), doc = (by, rows) => ({ at, src: "stream-shop", by, rows });
  const files = (old) => ({ summary: { at: clock, rows: [{ item: "Steel Plate", typ: 500 }], held: {} }, "summary-zenith": { at: clock, world: "Zenith", rows: [{ item: "Steel Plate", typ: 1000 }], held: { [H.holdKey("S35", "Steel Plate", 500)]: [Math.floor(t0 / 1000), 5, 1] } },
    streams: [doc("made-up-z", [row("S30", 500), row("S34", 990)]), doc("made-up-w", [row("S31", 500), row("S33", 500), row("S35", 500), row("S36", 300)]), doc("made-up-q", [row("S32", 500)])], inbox: [],
    "stream-worlds": { v: 2, at: new Date(t0 - (old ? 13 : 1) * 3600e3).toISOString(), windia: ["made-up-w"], zenith: ["made-up-z"] }, discord_dealfeed: [{ asof: nowS(), run: "1", gaps: [] }],
    discord_dealfeed_zenith: [{ asof: nowS(), run: "1", gaps: [] }].concat(clock >= t0 + 600e3 ? [{ t: Math.floor(t0 / 1000) + 600, item: "Steel Plate", s: "S35", p: 500, q: 1, start: Math.floor(t0 / 1000), sent: Math.floor(t0 / 1000) + 600 }] : []) });
  for (let m = 0; m <= 26; m++) { clock = t0 + m * 60e3 + 5e3; commits.push({ sha: SHA("st" + m), t: clock, files: files() }); clock += 10e3;
    if (m < 20) await upload([Object.assign(row("S33", 500), { t: nowS(), r: "FM5", c: 2, w: "Zenith" })]);
    const v = new Set(names(await page("/data/live"))); for (const n of [30, 31, 32, 33, 34, 35, 36]) (shown["S" + n] = shown["S" + n] || []).push(v.has("S" + n) ? 1 : 0); }
  const is = (n, k, hid) => ok(n, shown[k].join("") === "0".repeat(hid) + "1".repeat(27 - hid), shown[k].join(""));
  is("a Zenith deal a stream shows: not in the raw download for 15 minutes", "S30", 15); is("a stream nobody can place: the same", "S32", 15);
  is("a Windia stream's listing that is a deal only by Zenith's prices: there at once", "S31", 0); is("an ordinary Zenith listing: there at once", "S34", 0);
  is("a Windia stream shows a listing that Zenith's scanners know as a deal: 15 minutes", "S33", 15); is("and one that Zenith's members were sent at minute 10: until minute 20", "S35", 20);
  is("a Windia deal in a Windia stream: 15 minutes, as before", "S36", 15);
  const bare = {}; restart(true); db.exec("DELETE FROM fast"); commits = [];      // Zenith's prices can't be read
  for (let m = 0; m <= 26; m++) { clock = t0 + m * 60e3 + 5e3; const f = files(); delete f["summary-zenith"]; commits.push({ sha: SHA("nz" + m), t: clock, files: f }); clock += 10e3;
    const v = new Set(names(await page("/data/live"))); for (const n of [31, 35]) (bare["S" + n] = bare["S" + n] || []).push(v.has("S" + n) ? 1 : 0); }
  const b = bare.S35.join(""); ok("without Zenith's prices: what its members were sent at minute 10 is not out before minute 20, nor hidden past 25", b.indexOf("1") >= 20 && b.indexOf("1") <= 25 && !/10/.test(b), b);
  ok("and a Windia stream's other listings wait 25 minutes at most", bare.S31.indexOf(1) <= 25 && !/10/.test(bare.S31.join("")), bare.S31.join(""));
  restart(true); clock = t0 + 60e3; commits = [{ sha: SHA("old list"), t: t0, files: files(true) }]; ok("a list of channels from yesterday counts for nothing", !names(await page("/data/live")).includes("S31")); }
// a listing's own link and a Sold mark ask the same rule
{ const now = nowS(), t = H.holdSure(H.holdTable({ at: clock - 600e3, rows: [{ item: "Steel Plate", typ: 100 }] }), null, clock - 60e3, clock), rec = H.holdPosts([{ asof: now }], now), row = (ago) => ({ s: "S", i: "Steel Plate", p: 99, q: 1, t: now - ago });
  ok("a link to a listing from before the last answer opens, a newer one waits and is asked again in a minute", !H.isHeld(row(90), t, rec, now) && H.isHeld(row(30), t, rec, now) && H.heldUntil(row(30), t, rec, now) === now + 60);
  const x = { SLOTS: 5 }, seen = (at, x) => ({ at: new Date(at).toISOString(), rows: [{ s: "S", i: "Steel Plate", p: 99, q: 1, t: Math.floor(at / 1000), x }] }), got = H.listings([seen(clock - 60e3, x), seen(clock - 300e3, x), seen(clock - 200e3, { SLOTS: 4 })], now).get(H.holdKey("S", "Steel Plate", 99));
  ok("scans in any order: each reading counts from the first one that showed it", Math.round((clock - got.came) / 6e4) === 5 && [...got.stats.values()].map((v) => Math.round((clock - v.at) / 1e3)).join() === "300,200", [...got.stats.values()]);
  ok("a Sold mark the same", !H.markHeld("S|Steel Plate|99", clock - 90e3, [{ table: t, posts: rec }], clock) && H.markHeld("S|Steel Plate|99", clock - 30e3, [{ table: t, posts: rec }], clock));
  ok("a copy that sold is public at once", !H.isHeld(Object.assign({ so: true }, row(30)), t, rec, now)); }
ok("the raw download was really looked at", raws > 500, raws);
ok("when a listing first came is for the server only: visitors' data doesn't carry it", !extra);
if (!ONLY) ok("asking GitHub again with the version we have is free of its allowance", free > asked / 4, [free, asked]);
if (process.env.NUMBERS) for (const x of num) console.log(x.join(" | "));
if (process.env.FAULTS) for (const [n, file, old, now, only, want] of [
  ["listings wait for nothing", "hold.js", "return at > table.sure;", "return false;", "won't name", "no protected deal is shown early"],
  ["they wait for good", "hold.js", "nowS * 1000 - from >= MAX_S * 1000 && ", "false && ", "down altogether for 60", "waits longer than 25 minutes"],
  ["the wait begins again with every scan", "fast.js", "value: row.f || x.posted", "value: x.posted", "down altogether for 60", "waits longer than 25 minutes"],
  ["GitHub's old answer counts as new", "index.js", "return last && at - last.at < 300e3 ? last : null;", "return last && at - last.at < 300e3 ? { sha: last.sha, at } : null;", "short failures", "no protected deal is shown early"],
  ["a date in the future believed", "hold.js", "table.at <= nowMs + 60e3 ? Math.min(table.at, nowMs) : 0", "true ? table.at : 0", "5 days ahead", "no protected deal is shown early"],
  ["back to older prices", "index.js", "const older = was && dated(was.table) > t.at,", "const older = false,", "names an older", "no protected deal is shown early"],
  ["the clock runs from the newest scan", "hold.js", "if (table && since) t =", "if (false) t =", "stop coming", "nothing at all, deals too"],
  ["a copy is judged by its own stats only", "hold.js", "[r.x ? r : null, ...", "r.x ? [r] : [null, ...", "nothing else", "two copies at one price"],
  ["the second copy starts the clock again", "hold.js", "filter((v) => (holdBits(e, u, v.x) & more) === more)", "filter((v) => JSON.stringify(v.x) === JSON.stringify(r.x))", "nothing else", "doesn't lengthen the first"],
  ["a scan without stats says it is no deal", "hold.js", "[r.x ? r : null, ...[...looks.stats.values()].map((v) => v.x)]", "[r.x ? r : null]", "nothing else", "another only sees it"],
  ["the newest of very many readings is dropped", "fast.js", "THEN json_remove(${had}, '$[1]')", "THEN json_remove(${had}, '$[#-1]')", "nothing else", "60th way"],
  ["a reading makes room while it still counts", "fast.js", "AND json_extract(${had}, '$[1][0]') <= excluded.posted - ${MAX_S * 1000} ", "", "nothing else", "80 readings"],
  ["old prices: stats read later don't count", "hold.js", "&& !(table && h && h.start * 1000 >= from + MAX_S * 1000)) return false;", ") return false;", "nothing else", "hide it again"],
  ["stream reads judged by Windia's prices only", "index.js", "/^streams/.test(FILES[i])", "false", "nothing else", "a Zenith deal a stream shows"],
  ["a Windia stream's rows never asked of Zenith", "hold.js", "doc.rows.filter((r) => r && known(r))", "[]", "nothing else", "scanners know as a deal"],
  ["without Zenith's prices a Windia stream is not asked of Zenith", "hold.js", "const all = table && windia", "const all = windia", "nothing else", "without Zenith's prices"],
  ["the stats of an earlier look are forgotten", "fast.js", "THEN ${had}\n", "THEN '[]'\n", "nothing else", "every other time"],
  ["the raw download judges each document by itself", "index.js", "if (hp) hp.looks =", "if (hp) hp.none =", "nothing else", "nor does the raw"],
  ["the clock starts again once prices were made", "hold.js", "if (table && since) t =", "if (table && since > table.at - 600e3) t =", "nothing else", "never saw"],
  ["old prices never doubted", "hold.js", "Math.min(named, made + STALE_MS)", "named", "stop coming", "prove nothing"],
  ["prices read again only once a minute", "index.js", "|| (ref && ref !== c.ref) ", "", "stopped reporting", "no protected deal is shown early"]]) {
  const d = mkdtempSync(join(tmpdir(), "newest-")); cpSync(SRC, d, { recursive: true }); const f = join(d, file), s = readFileSync(f, "utf8");
  writeFileSync(f, s.replace(old, now)); const r = spawnSync("node", ["--experimental-sqlite", fileURLToPath(import.meta.url)], { env: { ...process.env, WORKER_SRC: d, ONLY: only, FAULTS: "" }, encoding: "utf8", maxBuffer: 1e8 }); rmSync(d, { recursive: true });
  const fails = r.stdout.split("\n").filter((x) => x.startsWith("FAIL"));
  ok("planted: " + n + " is caught", s.split(old).length === 2 && r.status === 1 && /failed\s*$/.test(r.stdout) && fails.some((x) => x.includes(want)), fails.slice(0, 4).concat(r.stderr.slice(-200)));
}
console.log(bad ? bad + " failed" : "all passed"); process.exit(bad ? 1 : 0);

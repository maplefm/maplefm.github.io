// The fast lane's read (data/fast.json) reads only the rows it can still serve, with an index on posted, and gives
// the same documents as the old read of the whole hour (Dec 8 2026: 7 billion rows read in two days). Checked on a
// real SQLite table against the old code, over a simulated two hours of posts, pulls and polls.
// Run: node --experimental-sqlite tests/fast-lane-reads.mjs
import { DatabaseSync } from "node:sqlite";
import { fastDocs, fastForget } from "../worker/src/fast.js";
const log = []; const ok = (n, c, note) => log.push((c ? "ok   " : "FAIL ") + n + (note ? " | " + note : ""));
const db = new DatabaseSync(":memory:"); let read = 0;
const D1 = { prepare: (sql) => { const st = { args: [], bind: (...a) => { st.args = a; return st; },
  all: async () => { const rows = db.prepare(sql).all(...st.args); read += scanned(sql, st.args); return { results: rows }; },
  first: async () => db.prepare(sql).get(...st.args) || null, run: async () => { db.prepare(sql).run(...st.args); return {}; } }; return st; },
  batch: async (list) => { for (const s of list) await s.run(); return []; } };
// rows SQLite walks for a read of fast: all of them without the index, the matching range with it
const hasIx = () => !!db.prepare("SELECT 1 FROM sqlite_master WHERE name = 'fast_posted'").get();
function scanned(sql, args) { if (!/FROM fast WHERE posted > \?/.test(sql)) return 0; return hasIx() ? db.prepare("SELECT COUNT(*) n FROM fast WHERE posted > ?").get(args[0]).n : db.prepare("SELECT COUNT(*) n FROM fast").get().n; }
const env = { INBOX_DB: D1 };
// the read as it was before this change
const KEEP_S = 20 * 60, SHOW_S = 60 * 60;
const ETF = new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York", year: "numeric", month: "2-digit", day: "2-digit" });
async function oldDocs(world, nowMs) {
  const zen = world === "Zenith", p2 = db.prepare("SELECT v FROM fastmeta WHERE k = 'pull2'").get(), cut = p2 ? p2.v : 0;
  const rows = db.prepare("SELECT h, posted, row, nm FROM fast WHERE posted > ? ORDER BY posted").all(nowMs - SHOW_S * 1000);
  const by = {}, day = ETF.format(new Date(nowMs)); let ver = 0;
  for (const x of rows) { const row = JSON.parse(x.row); if (zen !== (row.w === "Zenith")) continue;
    const chat = !!row.chat, key = x.h + (chat ? "c" : "");
    const d = by[key] || (by[key] = Object.assign({ at: "", src: chat ? "watcher-chat" : "watcher-shop", who: x.nm || "Guest-" + x.h.slice(0, 4), inbox: "fast-" + x.h.slice(0, 4) + (chat ? "c" : ""), day, fast: 1, rows: [], _m: 0 }, zen ? { world: "Zenith" } : {}));
    d._m = Math.max(d._m, x.posted); ver = Math.max(ver, x.posted);
    if (x.posted <= cut) continue; if (nowMs / 1000 - row.t > KEEP_S) continue; delete row.chat; d.rows.push(row); }
  return { docs: Object.values(by).map((d) => { d.at = new Date(d._m).toISOString(); d.u = Math.floor(d._m / 1000); delete d._m; return d; }), ver: ver > cut ? ver : 0 };
}
// a clock the Worker code reads
const realNow = Date.now; let clock = 1796700000000; Date.now = () => clock;
let seed = 7; const rnd = () => (seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648;
await fastDocs(env);                                                   // makes the tables and the index
ok("the table has an index on posted", hasIx());
const scanners = ["aaaa000000000001", "bbbb000000000002", "cccc000000000003", "dddd000000000004", "eeee000000000005"];
const ins = db.prepare("INSERT OR REPLACE INTO fast (h, k, posted, row, nm) VALUES (?, ?, ?, ?, ?)");
let n = 0, diffs = 0, polls = 0, firstDiff = "", maxRead = 0;
for (let step = 0; step < 2400; step++) {                              // two hours, 3 seconds a step
  clock += 3000;
  // scanners come and go: each posts in bursts, one only in the first half hour, one only in Zenith
  scanners.forEach((h, si) => {
    if (si === 3 && step > 600) return; if (rnd() > (si === 4 ? 0.1 : 0.35)) return;
    for (let q = 0; q < 1 + Math.floor(rnd() * 6); q++) { n++; const row = { s: "S" + Math.floor(rnd() * 40), i: "Item " + Math.floor(rnd() * 60), p: 1000 + n, q: 1, t: Math.floor(clock / 1000) - Math.floor(rnd() * 1300) + 100 };
      if (si === 2) row.w = "Zenith"; if (rnd() < 0.1) row.chat = 1;
      ins.run(h, JSON.stringify([row.w ? "Z" : "", row.chat ? "c" : "", row.s, row.i, row.p]), clock - Math.floor(rnd() * 900), JSON.stringify(row), si === 1 ? "" : "Scan" + si); }
  });
  if (step % 60 === 0) db.prepare("DELETE FROM fast WHERE posted < ?").run(clock - 2 * SHOW_S * 1000);
  if (step % 80 === 40) { const p1 = db.prepare("SELECT v FROM fastmeta WHERE k = 'pull1'").get(); db.prepare("INSERT OR REPLACE INTO fastmeta (k, v) VALUES ('pull2', ?)").run(p1 ? p1.v : 0); db.prepare("INSERT OR REPLACE INTO fastmeta (k, v) VALUES ('pull1', ?)").run(clock); }
  if (step < 1200) continue;                                           // compare once the table holds a full hour
  for (const w of [undefined, "Zenith"]) {
    const r0 = read, a = await fastDocs(env, w), b = await oldDocs(w, clock); polls++; maxRead = Math.max(maxRead, read - r0);
    const norm = (o) => JSON.stringify({ ver: o.ver, docs: o.docs.slice().sort((x, y) => x.inbox < y.inbox ? -1 : 1) });
    if (norm(a) !== norm(b)) { diffs++; if (!firstDiff) firstDiff = "step " + step + " " + (w || "Windia") + ": new " + norm(a).slice(0, 300) + " | old " + norm(b).slice(0, 300); }
  }
}
const total = db.prepare("SELECT COUNT(*) n FROM fast").get().n, hour = db.prepare("SELECT COUNT(*) n FROM fast WHERE posted > ?").get(clock - SHOW_S * 1000).n;
ok("same documents as the old read on every poll", diffs === 0, diffs + " of " + polls + " polls differ" + (firstDiff ? " | " + firstDiff : ""));
ok("it did serve rows (the comparison isn't of empty lists)", (await oldDocs(undefined, clock)).docs.some((d) => d.rows.length > 0));
const per = read / polls;
ok("rows read per poll are a small part of the hour", per < hour / 4, Math.round(per) + " a poll on average, the hour holds " + hour + ", the table " + total);
// a scanner gone quiet for over an hour drops out, also from the kept list
clock += 61 * 60 * 1000; const late = await fastDocs(env), lateOld = await oldDocs(undefined, clock);
ok("an hour of silence: no documents, as before", late.docs.length === 0 && lateOld.docs.length === 0, JSON.stringify(late).slice(0, 200));
fastForget(); Date.now = realNow;
console.log(log.join("\n")); process.exit(log.some((l) => l.startsWith("FAIL")) ? 1 : 0);

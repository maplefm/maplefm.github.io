// The members' head start is judged by the newest prices, also when GitHub doesn't answer (Dec 22 2026). The server reads
// its prices at the archive's newest commit. When GitHub didn't name that commit, it read the branch's own address, which
// can be a copy up to 5 minutes old, and went back from newer prices to older ones: a listing just under the line reached
// visitors at once, and members were told of it 11 minutes later. Made-up listings only.
// Run: node --experimental-sqlite tests/hold-newest.mjs            WORKER_SRC=<dir> checks another copy of worker/src
import { DatabaseSync } from "node:sqlite";
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { tmpdir } from "node:os";
import { fileURLToPath, pathToFileURL } from "node:url";
import { join, resolve } from "node:path";
const SRC = resolve(process.env.WORKER_SRC || fileURLToPath(new URL("../worker/src", import.meta.url)));
const I = await import(pathToFileURL(join(SRC, "index.js")).href), W = I.default;
let bad = 0; const ok = (n, c, x) => { console.log((c ? "ok   " : "FAIL ") + n + (c ? "" : " | " + JSON.stringify(x))); if (!c) bad++; };

let clock = 1796700000000; Date.now = () => clock; const nowS = () => Math.floor(clock / 1000);
const db = new DatabaseSync(":memory:");
const D1 = { prepare: (sql) => { const st = { args: [], bind: (...a) => { st.args = a; return st; }, all: async () => ({ results: db.prepare(sql).all(...st.args) }), first: async () => db.prepare(sql).get(...st.args) || null,
  run: async () => { db.prepare(sql).run(...st.args); return {}; } }; return st; }, batch: async (l) => { for (const s of l) await s.run(); return []; } };
const env = { INBOX_DB: D1, ARCHIVE_READ: "t", SESSION_SECRET: "synthetic", ACCOUNTS: { get: async () => null, put: async () => {}, delete: async () => {} } };
// Cloudflare's cache for one location, with its time limits
let kept = new Map(); const url = (k) => String(k.url || k);
globalThis.caches = { default: { match: async (k) => { const v = kept.get(url(k)); return v && v.until > clock ? v.r.clone() : undefined; },
  put: async (k, r) => { kept.set(url(k), { r: r.clone(), until: clock + 1000 * Number((/max-age=(\d+)/.exec(r.headers.get("Cache-Control") || "") || [0, 0])[1]) }); } } };
// GitHub: what each commit holds, the commit it names (null: it refuses), and the commit the branch's own address still shows
const SHA = (n) => String(n).repeat(40); let commits = {}, names = null, branch = SHA(1);
globalThis.fetch = async (u) => {
  u = url(u); if (/commits\/live$/.test(u)) return names ? new Response(names) : new Response("rate limited", { status: 403 });
  const m = /clubfm-archive\/([^/]+)\/data\/([\w-]+)\.json/.exec(u), c = m && commits[m[1] === "live" ? branch : m[1]];
  return c && c[m[2]] !== undefined ? new Response(JSON.stringify(c[m[2]])) : new Response("", { status: 404 });
};
const z = (w) => (w === "Zenith" ? "-zenith" : "");
const build = (typ) => Object.fromEntries(["Windia", "Zenith"].flatMap((w) => [["summary" + z(w), { at: clock, world: w === "Zenith" ? w : undefined, rows: [{ item: "Steel Plate", typ }] }], ["discord_dealfeed" + z(w).replace("-", "_"), [{ asof: nowS(), run: "1", gaps: [] }]]]));
const scan = (w) => { db.exec("DELETE FROM fast"); [["NearLine", 1999], ["Fair", 2600]].forEach(([s, p]) => db.prepare("INSERT INTO fast (h, k, posted, row, nm) VALUES (?, ?, ?, ?, ?)").run("a1b2000000000001", s, clock, JSON.stringify(Object.assign({ s, i: "Steel Plate", p, q: 1, t: nowS() - 20, r: "FM5", c: 2 }, w === "Zenith" ? { w } : {})), "Synth")); };
const look = async (w) => { const r = await W.fetch(new Request("https://api.maplefm.gg/data/fast" + (w === "Zenith" ? "?world=zenith" : ""), { headers: { "User-Agent": "Mozilla/5.0", "CF-Connecting-IP": "192.0.2.1" } }), env, { waitUntil() {}, passThroughOnException() {} }), t = await r.text(); return ["NearLine", "Fair"].filter((s) => t.includes('"' + s + '"')).join(); };
await look("Windia");                                                      // makes its own table

for (const w of ["Windia", "Zenith"]) {
  // 2,000 was typical, then 2,500: 1,999 is an ordinary price by the old board and protected by the new one
  const start = () => { clock += 3600e3; kept = new Map(); I.holdForget(); commits = { [SHA(1)]: build(2000) }; clock += 420e3; commits[SHA(2)] = build(2500); names = SHA(2); branch = SHA(1); };
  start(); names = SHA(1); scan(w); ok(`${w}: by the older prices it is an ordinary listing (the setup works)`, await look(w) === "NearLine,Fair", await look(w));
  start(); scan(w); ok(`${w}: by the newest prices it is protected, and a fair one is public`, await look(w) === "Fair", await look(w));
  clock += 70e3; names = null; scan(w); let l = await look(w);
  ok(`${w}: GitHub refuses a minute later: still judged by the newest prices`, l === "Fair", l);
  clock += 70e3; kept = new Map(); scan(w); l = await look(w);
  ok(`${w}: nothing left in the location's cache either: the server doesn't go back to older prices`, l === "Fair", l);
  start(); scan(w); await look(w); clock += 70e3; names = null; I.holdForget(); scan(w); l = await look(w);
  ok(`${w}: a new copy of the server, with GitHub refusing: the last commit it named still counts`, l === "Fair", l);
  // and it never sticks: the branch's address catches up, and is used once the last named commit is 5 minutes old
  start(); names = SHA(1); scan(w); await look(w); names = null; clock += 310e3; branch = SHA(2); scan(w); l = await look(w);
  ok(`${w}: GitHub refuses for longer than 5 minutes: the newer prices are found without it`, l === "Fair", l);
}
if (!process.env.WORKER_SRC) for (const [n, old, now, want] of [
  ["the last named commit forgotten", "return last && Date.now() - at < 300e3 ? last : null;", "return null;", "a new copy of the server"],
  ["back to older prices", "c && c.table.at > t.at ? c.table : t", "t", "doesn't go back to older prices"],
  ["the last named commit kept for good", "Date.now() - at < 300e3", "true", "refuses for longer than 5 minutes"]]) {
  const d = mkdtempSync(join(tmpdir(), "newest-")); cpSync(SRC, d, { recursive: true }); const f = join(d, "index.js"), s = readFileSync(f, "utf8");
  let t = s.replace(old, now); if (n.includes("for good")) t = t.replace('"public, max-age=300" } }));\n  return sha;', '"public, max-age=30000" } }));\n  return sha;');
  writeFileSync(f, t); const r = spawnSync("node", ["--experimental-sqlite", fileURLToPath(import.meta.url)], { env: { ...process.env, WORKER_SRC: d }, encoding: "utf8" }); rmSync(d, { recursive: true });
  ok("planted: " + n + " is caught", s.includes(old) && r.status === 1 && /failed\s*$/.test(r.stdout) && r.stdout.split("\n").some((x) => x.startsWith("FAIL") && x.includes(want)), r.stdout.split("\n").filter((x) => x.startsWith("FAIL")).concat(r.stderr.slice(-200)));
}
console.log(bad ? bad + " failed" : "all passed"); process.exit(bad ? 1 : 0);

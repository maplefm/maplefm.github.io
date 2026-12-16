// The board status says which board it is for (prepared Dec 16 2026; not deployed until the owner says so).
// GET /data/snap-status used to carry only the time the upload landed. A page that fetched the board and the status
// side by side could not tell whether they were the same board, only guess from the two times. It now also carries
// "board": the board's own build stamp. Zenith only here: Windia's upload also rebuilds the shop pages, which this
// stand-in does not provide, and the line that writes the status is the same for both.
// Run: node tests/snap-status.mjs
import worker from "../worker/src/index.js";
const log = []; const ok = (n, c, note) => log.push((c ? "ok   " : "FAIL ") + n + (note !== undefined && c !== true ? " | " + String(note).slice(0, 300) : ""));
const KEY = "pull-" + "k".repeat(30), kv = new Map();
const ACCOUNTS = { async get(k, t) { const v = kv.get(k); if (v == null) return null; return t === "json" ? JSON.parse(typeof v === "string" ? v : new TextDecoder().decode(v)) : v; }, async put(k, v) { kv.set(k, v); }, async delete(k) { kv.delete(k); } };
const env = { INBOX_PULL_KEY: KEY, ACCOUNTS };
const call = async (method, path, body, key = KEY) => { const r = await worker.fetch(new Request("https://api.maplefm.gg" + path, { method, headers: { Authorization: "Bearer " + key, "Content-Type": "application/json" }, body }), env, { waitUntil() {}, passThroughOnException() {} }); const t = await r.text(); let j = null; try { j = JSON.parse(t); } catch (e) {} return { status: r.status, j }; };
const board = (at) => JSON.stringify({ v: 3, at, T: at, n: 1, cols: { i: [1], u: [100], t: [0] }, words: { i: ["Made Up Item"] }, kinds: { i: "w", u: "v", t: "t" }, D: { list: [], sales: [], active: [], pad: "x".repeat(1200) } });
let r = await call("POST", "/snap?w=zenith", board(1797400000000));
ok("a board upload is accepted", r.status === 200 && r.j && r.j.ok === true, JSON.stringify(r));
r = await call("GET", "/data/snap-status?w=zenith");
ok("the status names the board it is for, by the board's own build stamp", r.status === 200 && r.j.board === 1797400000000 && r.j.ok === true && r.j.at > 0 && r.j.bytes > 1000, JSON.stringify(r.j));
await call("POST", "/snap?w=zenith", board(1797400040000));
r = await call("GET", "/data/snap-status?w=zenith");
ok("a second board forty seconds later: the status names the second board", r.j.board === 1797400040000, JSON.stringify(r.j));
r = await call("POST", "/snap?w=zenith", board(1797400080000), "wrong-key");
const s = (await call("GET", "/data/snap-status?w=zenith")).j;
ok("a refused upload names no board, so no page can take it for one", r.status === 403 && s.error === "key" && s.board === undefined, JSON.stringify(s));
r = await call("POST", "/snap?w=zenith", "{ not a board " + "x".repeat(1200));
const s2 = (await call("GET", "/data/snap-status?w=zenith")).j;
ok("a malformed upload names no board either", r.status === 400 && s2.error === "bad" && s2.board === undefined, JSON.stringify(s2));
console.log(log.join("\n")); const f = log.filter((l) => l.startsWith("FAIL")).length; console.log((log.length - f) + " passed, " + f + " failed"); process.exit(f ? 1 : 0);

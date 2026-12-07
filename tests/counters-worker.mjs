// !price says who asked (Dec 7 2026: 8,794 answers were counted with a blank caller), and the count is written before
// the answer goes out, so it can't be cut off. Nothing leaves this process. Run: node tests/counters-worker.mjs
import fs from "fs"; import os from "os"; import path from "path"; import { fileURLToPath, pathToFileURL } from "url";
const src = path.join(path.dirname(fileURLToPath(import.meta.url)), "../worker/src"), dir = fs.mkdtempSync(path.join(os.tmpdir(), "wk-"));
for (const f of fs.readdirSync(src)) if (f.endsWith(".js")) fs.copyFileSync(path.join(src, f), path.join(dir, f));
fs.writeFileSync(path.join(dir, "package.json"), '{"type":"module"}');
globalThis.fetch = async () => new Response("{}", { status: 403 });
const W = await import(pathToFileURL(path.join(dir, "index.js")).href);
const rows = []; const st = (sql, a = []) => ({ bind: (...x) => st(sql, x), run: async () => { await new Promise((r) => setTimeout(r, 30)); if (/INTO hits/.test(sql)) rows.push(a); return { meta: {} }; }, all: async () => ({ results: [] }), first: async () => null });
const KV = { get: async () => null, put: async () => {}, delete: async () => {}, list: async () => ({ keys: [] }) };
const env = { SITE: "https://maplefm.gg", ACCOUNTS: KV, INBOX_DB: { prepare: (s) => st(s), batch: async () => [] }, SESSION_SECRET: "test" };
let bad = 0; const ok = (n, c, x) => { console.log((c ? "ok   " : "FAIL ") + n + (c ? "" : " | " + JSON.stringify(x))); if (!c) bad++; };
for (const [n, h, want] of [["Nightbot's channel", { "Nightbot-Channel": "name=SomeOne&displayName=SomeOne&provider=twitch" }, "someone"], ["Fossabot's channel", { "x-fossabot-channellogin": "Streamer2" }, "streamer2"],
  ["another bot's program name", { "User-Agent": "StreamElements Bot/1.0" }, "via:streamelements"], ["a browser", { "User-Agent": "Mozilla/5.0 (X11)" }, "via:browser"], ["no name at all", {}, "via:unknown"]]) {
  rows.length = 0; await W.default.fetch(new Request("https://api.maplefm.gg/chat/price?q=zzqqx", { headers: h }), env, { waitUntil: () => {} });
  ok(n + " is counted before the answer returns", rows.length === 1 && rows[0][1] === "!price" && rows[0][2] === want, rows);
}
process.exit(bad ? 1 : 0);

// The recovery test for the real Cloudflare (worker-backup/tools/cloud-test.mjs) also has to clean up after itself. Here it
// runs as it would there, against a stand-in for Cloudflare that behaves the same way in three points: stores are made and
// deleted by name, a bucket is only deleted when it is empty, and nothing opens any more once one of the stores a settings
// file names is gone. Nothing leaves this computer. Needs wrangler in NODE_PATH, like the test itself.
import { createRequire } from "node:module";
import { spawnSync } from "node:child_process";
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
const real = createRequire(join(process.env.NODE_PATH || process.cwd(), "x.js")).resolve("wrangler"), dir = mkdtempSync(join(tmpdir(), "cfm-cleanup-")), pkg = join(dir, "node_modules", "wrangler"), state = join(dir, "state.json");
let bad = 0; const ok = (w, x, s) => { console.log((x ? "ok   " : "FAIL ") + w + (x ? "" : "  saw: " + String(s).slice(0, 800))); if (!x) bad++; };
mkdirSync(join(pkg, "bin"), { recursive: true }); writeFileSync(state, JSON.stringify({ made: [], live: {}, files: [] }));
writeFileSync(join(pkg, "package.json"), JSON.stringify({ name: "wrangler", version: "0.0.0", main: "index.js", exports: { ".": "./index.js", "./package.json": "./package.json" } }));
writeFileSync(join(pkg, "bin", "wrangler.js"), `const fs = require("fs"), S = ${JSON.stringify(state)}, s = JSON.parse(fs.readFileSync(S)), a = process.argv.slice(2).filter((x) => x !== "-y");
const kind = { kv: "kv", d1: "d1", r2: "r2" }[a[0]], [verb, name] = a.slice(kind === "d1" ? 1 : 2), no = (m) => { console.error(m); process.exit(1); };
if (verb === "create") { s.live[kind] = name; s.made.push(kind); console.log(kind === "kv" ? 'id = "' + "a".repeat(32) + '"' : 'database_id = "' + "0".repeat(8) + "-0000-0000-0000-" + "0".repeat(12) + '"'); }
else if (verb === "delete") { if (s.live[kind] !== name) no("not found"); if (kind === "r2" && s.files.length) no("the bucket is not empty"); delete s.live[kind]; } else no("not known here: " + a.join(" "));
fs.writeFileSync(S, JSON.stringify(s));`);
writeFileSync(join(pkg, "index.js"), `const fs = require("fs"), real = require(${JSON.stringify(real)}), S = ${JSON.stringify(state)}, rd = () => JSON.parse(fs.readFileSync(S));
exports.getPlatformProxy = async (o) => {
  if (["kv", "d1", "r2"].some((k) => !rd().live[k])) throw new Error("a store in the settings file does not exist");
  const here = o.configPath + ".here.toml"; fs.writeFileSync(here, fs.readFileSync(o.configPath, "utf8").replace(/^remote = true$/gm, ""));
  const p = await real.getPlatformProxy({ ...o, configPath: here }), d = p.env.DATA, note = (f) => { const s = rd(); s.files = f(s.files); fs.writeFileSync(S, JSON.stringify(s)); };
  const DATA = { get: (...a) => d.get(...a), head: (...a) => d.head(...a), list: (...a) => d.list(...a), put: async (k, ...a) => { const r = await d.put(k, ...a); note((f) => [...new Set([...f, k])]); return r; }, delete: async (k) => { await d.delete(k); note((f) => f.filter((x) => ![].concat(k).includes(x))); } };
  return { env: { ACCOUNTS: p.env.ACCOUNTS, INBOX_DB: p.env.INBOX_DB, DATA }, dispose: () => p.dispose() };
};`);
// the 75 seconds the test gives Cloudflare to settle are not needed here
writeFileSync(join(dir, "nowait.cjs"), "const t = globalThis.setTimeout; globalThis.setTimeout = (f, ms, ...a) => t(f, ms === 75000 ? 0 : ms, ...a);");
try {
  const r = spawnSync(process.execPath, ["--experimental-sqlite", "--require", join(dir, "nowait.cjs"), fileURLToPath(new URL("../worker-backup/tools/cloud-test.mjs", import.meta.url))], { encoding: "utf8", env: { ...process.env, NODE_PATH: join(dir, "node_modules") }, timeout: 300000, maxBuffer: 1e8 }), s = JSON.parse(readFileSync(state)), said = (r.stdout || "") + (r.stderr || "");
  ok("a store, a database and a bucket of its own are made", s.made.join() === "kv,d1,r2", s.made.join() + "\n" + said);
  ok("the recovery test passes, its clean-up included", r.status === 0 && /\nall passed\s*$/.test(r.stdout), said.split("\n").filter((l) => !/^ok /.test(l)).join("\n"));
  ok("nothing is left: no store, no database, no bucket, no file", !Object.keys(s.live).length && !s.files.length, JSON.stringify(s));
} finally { rmSync(dir, { recursive: true, force: true }); }
console.log(bad ? bad + " failed" : "all passed"); process.exit(bad ? 1 : 0);

// Isolated recovery test on the real Cloudflare, with made-up accounts (Dec 22 2026). It never opens a real store: it makes
// one empty accounts store, one empty database and one empty private bucket of its own, all named clubfm-recovery-test-<random>,
// stores a sealed made-up backup in that bucket, puts it back with the same command a real recovery uses, compares every
// record, and deletes the three again.
//   npm i --no-save wrangler@4   npx wrangler login   then   node --experimental-sqlite worker-backup/tools/cloud-test.mjs
//   --local      the same steps against wrangler's own stores on this computer: no sign-in, nothing created
//   --keep       don't delete the test stores afterwards (their names are printed)
// With more than one Cloudflare account on the sign-in, set CLOUDFLARE_ACCOUNT_ID first. Takes about 6 minutes: Cloudflare's
// key-value store can show an older answer for up to a minute, so the test waits before it compares.
import { createRequire } from "node:module";
import { spawnSync } from "node:child_process";
import { mkdtempSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { tick } from "../src/index.js";
import { makeRecoveryKey } from "../src/seal.js";
import { keyKind, TABLES } from "../src/kinds.js";
import { V1 } from "../src/copy.js";
import { fill, A, fakeEnv } from "../../tests/backup-fake.mjs";
const local = process.argv.includes("--local"), req = createRequire(join(process.env.NODE_PATH || process.cwd(), "x.js")), here = fileURLToPath(new URL("./", import.meta.url));
const dir = mkdtempSync(join(tmpdir(), "cfm-cloud-")), name = "clubfm-recovery-test-" + Math.random().toString(16).slice(2, 10), T = Math.floor(Date.now() / 1000); let bad = 0;
process.env.CLOUDFLARE_LOAD_DEV_VARS_FROM_DOT_ENV = "false"; process.env.WRANGLER_SEND_METRICS = "false";
const ok = (w, x, s) => { console.log((x ? "ok   " : "FAIL ") + w + (x || s === undefined ? "" : "  saw: " + JSON.stringify(s).slice(0, 500))); if (!x) bad++; return x; };
const node = (args, env = {}) => { const r = spawnSync(process.execPath, args, { encoding: "utf8", cwd: dir, env: { ...process.env, ...env }, timeout: 900000, maxBuffer: 1e8 }); return { code: r.status, out: (r.stdout || "") + (r.stderr || "") }; };
const wrangler = (...a) => node([join(dirname(req.resolve("wrangler/package.json")), "bin", "wrangler.js"), ...a]);
const settle = () => (local ? 0 : new Promise((r) => { console.log("     waiting 75 seconds for Cloudflare's stores to settle"); setTimeout(r, 75000); }));
let madeKv = false, madeDb = false, madeBucket = false, look = null;
let kvId = "", dbId = "";
try {
  // ---- a made-up backup, sealed to a key made for this test only. The backup Worker's own code makes it
  const owner = await makeRecoveryKey(), clock = { t: T }, f = fakeEnv(clock); await fill((k, v, o) => f.env.ACCOUNTS.put(k, v, o), async (s, ...a) => f.env.INBOX_DB.sq.prepare(s).run(...a), T, 40, [600, 9000]);
  const man = await tick(f.env, { pub: owner.pub, now: () => clock.t, log() {} }); if (!ok("a made-up backup of 40 accounts is sealed", man.state === "ok", man)) throw new Error("no backup to test with");
  // ---- empty stores of its own
  if (!local) {
    // an id is only taken from a create that worked: an error text may name somebody else's store
    let r = wrangler("kv", "namespace", "create", name); madeKv = r.code === 0; if (madeKv) kvId = (/\bid"?\s*[=:]\s*"([0-9a-f]{32})"/.exec(r.out) || [])[1] || ""; if (!ok("a test accounts store was made: " + name, madeKv && kvId)) throw new Error("the test store could not be made");
    r = wrangler("d1", "create", name); madeDb = r.code === 0; if (madeDb) dbId = (/\bdatabase_id"?\s*[=:]\s*"([0-9a-f-]{36})"/.exec(r.out) || [])[1] || ""; if (!ok("a test database was made", madeDb && dbId)) throw new Error("the test database could not be made");
    r = wrangler("r2", "bucket", "create", name); madeBucket = r.code === 0; if (!ok("a test bucket was made", madeBucket)) throw new Error("the test bucket could not be made");
  }
  const cfg = join(dir, "wrangler.toml"), key = join(dir, "key.txt"), store = join(dir, "state"), far = local ? "" : "remote = true\n"; writeFileSync(key, owner.key); writeFileSync(join(dir, "x.js"), "export default {}");
  writeFileSync(cfg, `name = "${name}"\nmain = "x.js"\ncompatibility_date = "2026-08-06"\n[[kv_namespaces]]\nbinding = "ACCOUNTS"\nid = "${kvId || "test"}"\n${far}[[d1_databases]]\nbinding = "INBOX_DB"\ndatabase_name = "${name}"\ndatabase_id = "${dbId || "test"}"\n${far}[[r2_buckets]]\nbinding = "DATA"\nbucket_name = "${local ? "on-this-computer" : name}"\n${far}`);
  const { getPlatformProxy } = req("wrangler"); look = async (fn) => { const p = await getPlatformProxy({ configPath: cfg, persist: { path: store } }); try { return await fn(p.env); } finally { await p.dispose(); } };
  const recover = (...a) => node([join(here, "recover.mjs"), ...a, "--key", key, "--config", cfg], { RECOVER_PERSIST: store, NODE_PATH: process.env.NODE_PATH || join(dirname(req.resolve("wrangler/package.json")), "..") });
  if (!ok("both start empty", await look(async (e) => { for (const [k, v] of f.env.DATA.b) if (k.startsWith(V1)) await e.DATA.put(k, v.u); return !(await e.ACCOUNTS.list()).keys.length && !(await e.INBOX_DB.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE '\\_cf%' ESCAPE '\\' AND name NOT LIKE 'sqlite%'").all()).results.length; }))) throw new Error("not empty, so not this test's own: nothing written");
  // ---- the recovery itself, with the command a person would use
  let r = recover("check"); ok("check: the backup opens and is whole", r.code === 0 && /all parts whole/.test(r.out), r);
  r = recover("all"); ok("all, without --apply: nothing is written", r.code === 0 && /nothing written/.test(r.out), r);
  const t1 = Date.now(); r = recover("all", "--apply"); ok("all --apply: everything put back in " + Math.round((Date.now() - t1) / 1000) + " s. " + ((/written: \d+/.exec(r.out) || [])[0] || ""), r.code === 0, r);
  await settle();
  const want = [...f.env.ACCOUNTS.m].filter(([k]) => keyKind(k)[1] === "copy"), rows = (q) => q.map((x) => JSON.stringify(x)).sort().join("\n");
  const diff = await look(async (e) => {
    const out = []; for (let i = 0; i < want.length; i += 5) await Promise.all(want.slice(i, i + 5).map(async ([k, v]) => { const g = await e.ACCOUNTS.getWithMetadata(k, { type: "arrayBuffer" }); if (!g.value || Buffer.compare(Buffer.from(g.value), Buffer.from(v.v)) || JSON.stringify(g.metadata ?? null) !== JSON.stringify(v.meta ?? null)) out.push(k.split(":")[0]); }));
    let n = 0, cursor; do { const l = await e.ACCOUNTS.list({ cursor }); n += l.keys.length; cursor = l.list_complete ? null : l.cursor; } while (cursor); if (n !== want.length) out.push("count " + n);
    for (const [t, kind] of TABLES) { if (kind !== "copy") continue; let a; try { a = f.env.INBOX_DB.sq.prepare(`SELECT * FROM ${t}${t === "settings_old" ? " WHERE at > " + (T - 26 * 3600) : ""}`).all(); } catch { continue; } const b = (await e.INBOX_DB.prepare(`SELECT * FROM ${t}`).all()).results; if (rows(a) !== rows(b)) out.push("table " + t); }
    return out; });
  ok("every record and table equals the made-up original (" + want.length + " records)", !diff.length, diff);
  // ---- one player: a newer save is there, one account goes back, and the restore is undone
  const id = A(6), newer = JSON.stringify({ settings: { "fm-trades": "[]" }, updated: T + 5 }); await look((e) => e.ACCOUNTS.put("settings:" + id, newer)); await settle();
  r = recover("one", id, "--apply"); const undo = (/--copy (\S+)/.exec(r.out) || [])[1]; await settle();
  ok("one player's list is put back", r.code === 0 && await look(async (e) => JSON.parse((await e.ACCOUNTS.get("settings:" + id, "json")).settings["fm-trades"]).length === 6), r);
  ok("what it replaced was kept", !!undo, r); if (undo) { r = recover("one", id, "--copy", undo, "--apply"); await settle(); ok("and can be put back: the restore is undone", r.code === 0 && await look(async (e) => (await e.ACCOUNTS.get("settings:" + id, "json")).settings["fm-trades"] === "[]"), r); }
} catch (e) { ok("the test ran to its end", false, e.message); }
finally {
  // deleted by the random name, which wrangler matches whole, never by an id
  if (madeKv || madeDb || madeBucket) {
    if (process.argv.includes("--keep")) console.log("kept: " + name);
    else { let r; const before = bad;
      // the bucket goes first. It has to be empty, and it can't be opened any more once one of the other two is gone.
      // The binding here can only be this test's own bucket
      if (madeBucket) { if (look) await look(async (e) => { for (;;) { const l = await e.DATA.list(); if (!l.objects.length) break; for (const o of l.objects) await e.DATA.delete(o.key); } }).catch((x) => ok("the test bucket is emptied", false, x.message)); r = wrangler("r2", "bucket", "delete", name); ok("the test bucket is deleted", r.code === 0, r); }
      r = madeKv ? wrangler("kv", "namespace", "delete", name, "-y") : { code: 0 }; ok("the test accounts store is deleted", r.code === 0, r); r = madeDb ? wrangler("d1", "delete", name, "-y") : { code: 0 }; ok("the test database is deleted", r.code === 0, r);
      if (bad > before) console.log("     to delete by hand: whatever is still named " + name + " (made-up records only)"); }
  }
  try { rmSync(dir, { recursive: true, force: true }); } catch {}
}
console.log(bad ? bad + " failed" : "all passed"); process.exit(bad ? 1 : 0);

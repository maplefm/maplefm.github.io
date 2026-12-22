// The owner's recovery page and the recovery command, tried for real with made-up accounts: the page in Chromium from a
// file, the command against wrangler's local stores. Offline.
//   npm i --no-save esbuild wrangler playwright   then   node --experimental-sqlite worker-backup/tools/recovery-check.mjs [picture folder]
import { createRequire } from "node:module";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { tick } from "../src/index.js";
import { V1 } from "../src/copy.js";
import { keyKind, tableKind } from "../src/kinds.js";
import { fill, A, fakeEnv } from "../../tests/backup-fake.mjs";
const req = createRequire(join(process.env.NODE_PATH || process.cwd(), "x.js")), here = fileURLToPath(new URL("./", import.meta.url)), dir = mkdtempSync(join(tmpdir(), "cfm-rec-")), T = Math.floor(Date.now() / 1000); let bad = 0;
const ok = (w, x, s) => { console.log((x ? "ok   " : "FAIL ") + w + (x ? "" : "  saw: " + JSON.stringify(s))); if (!x) bad++; };
// ---- the page
const page0 = join(dir, "key.html"); const b0 = spawnSync(process.execPath, [here + "recovery-page.mjs", page0], { encoding: "utf8" }); ok("the page builds", b0.status === 0, b0.stderr);
const br = await (globalThis.PW || req("playwright")).chromium.launch(), ctx = await br.newContext({ viewport: { width: 900, height: 1100 }, deviceScaleFactor: 2 }), p = await ctx.newPage(), asked = [], errs = [];
p.on("request", (r) => { if (!r.url().startsWith("file:")) asked.push(r.url()); }); p.on("pageerror", (e) => errs.push(e.message)); await p.goto("file://" + page0);
await p.click("#make"); await p.waitForSelector("#made:not([hidden])"); const key = await p.inputValue("#key"), pub = await p.inputValue("#pub");
ok("it makes a key, and holds the public one back until the key is saved", /^CFMKEY1-.{130}$/.test(key) && /^CFMPUB1-.{87}$/.test(pub) && await p.isHidden("#pubbox"));
await p.fill("#again", key.slice(0, -1)); ok("a key saved short is caught", /isn't the same/.test(await p.textContent("#match")) && await p.isHidden("#pubbox"));
if (process.argv[2]) await p.screenshot({ path: join(process.argv[2], "recovery-page-1.png"), fullPage: true });
await p.fill("#again", key.replace(/(.{40})/g, "$1\n")); ok("the whole key, even with line breaks from a print, is accepted", await p.isVisible("#pubbox"));
await p.click("#make"); ok("a second press doesn't throw the first key away", (await p.inputValue("#key")) === key);
const clock = { t: T }, f = fakeEnv(clock); await fill((k, v, o) => f.env.ACCOUNTS.put(k, v, o), async (s, ...a) => f.env.INBOX_DB.sq.prepare(s).run(...a), T, 40, [600, 9000, 9000, 9000]); const m = await tick(f.env, { pub, now: () => clock.t, log() {} });
const files = [...f.env.DATA.b].filter(([k]) => k.startsWith(V1)).map(([k, v]) => ({ name: k.split("/").pop(), mimeType: "application/octet-stream", buffer: Buffer.from(v.u) })), result = async () => { await p.click("#test"); await p.waitForSelector("#test:not([disabled])"); return p.innerText("#result"); };
await p.setInputFiles("#files", files.filter((x) => x.name === "manifest.json")); await p.fill("#tkey", key); let s = await result(); ok("manifest alone: the key is tested", /opens this backup/.test(s), s);
await p.setInputFiles("#files", files); s = await result(); ok("the whole backup: opens, complete, right totals", /complete/.test(s) && /Accounts: 40/.test(s) && !/9000000/.test(s), s); if (process.argv[2]) await p.screenshot({ path: join(process.argv[2], "recovery-page-2.png"), fullPage: true });
ok("  shown as good", await p.isVisible("#result.good"));
{ const g = fakeEnv(clock); await fill((k, v, o) => g.env.ACCOUNTS.put(k, v, o), async (s, ...a) => g.env.INBOX_DB.sq.prepare(s).run(...a), T, 12, []); g.env.ACCOUNTS.bad = new Set(["quests:" + A(1), "acct:" + A(2)]); g.env.INBOX_DB.sq.exec("CREATE TABLE newtable (a TEXT)"); await tick(g.env, { pub, now: () => clock.t, log() {} });
  await p.setInputFiles("#files", [...g.env.DATA.b].filter(([k]) => k.startsWith(V1)).map(([k, v]) => ({ name: k.split("/").pop(), mimeType: "application/octet-stream", buffer: Buffer.from(v.u) }))); s = await result();
  ok("a backup that lacks something: says INCOMPLETE and how much, not shown as good", /INCOMPLETE/.test(s) && /2 records, 1 whole tables/.test(s) && !/is complete/.test(s) && await p.isVisible("#result.bad"), s); if (process.argv[2]) await p.screenshot({ path: join(process.argv[2], "recovery-page-3.png"), fullPage: true }); }
await p.setInputFiles("#files", files.slice(0, -1).concat(files.at(-1).name === "manifest.json" ? [] : [])); s = await result(); ok("a file left out is said plainly", /missing|manifest/.test(s), s);
await p.fill("#tkey", "CFMKEY1-abc"); await p.setInputFiles("#files", files); s = await result(); ok("half a key is said plainly", /complete recovery key/.test(s), s);
ok("the page asked the network for nothing and had no errors", !asked.length && !errs.length, [asked, errs]);
ok("and is forbidden to", await p.evaluate(() => fetch("https://example.com/").then(() => false, () => true)));
await p.setViewportSize({ width: 360, height: 740 }); ok("it fits a phone", await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth)); await br.close();
// ---- the command
const cfg = join(dir, "wrangler.toml"), keyFile = join(dir, "key.txt"), store = join(dir, "state"); writeFileSync(keyFile, key + "\n"); writeFileSync(join(dir, "x.js"), "export default {}");
writeFileSync(cfg, 'name = "scratch"\nmain = "x.js"\ncompatibility_date = "2026-08-06"\n[[kv_namespaces]]\nbinding = "ACCOUNTS"\nid = "scratch"\n[[d1_databases]]\nbinding = "INBOX_DB"\ndatabase_name = "scratch"\ndatabase_id = "scratch"\n[[r2_buckets]]\nbinding = "DATA"\nbucket_name = "scratch"\n');
process.env.CLOUDFLARE_LOAD_DEV_VARS_FROM_DOT_ENV = "false"; process.env.WRANGLER_SEND_METRICS = "false";
const { getPlatformProxy } = req("wrangler"), look = async (fn) => { const x = await getPlatformProxy({ configPath: cfg, persist: { path: store } }); try { return await fn(x.env); } finally { await x.dispose(); } };
await look(async (e) => { for (const [k, v] of f.env.DATA.b) await e.DATA.put(k, v.u); });
const run = (...a) => { const r = spawnSync(process.execPath, [here + "recover.mjs", ...a, "--key", keyFile, "--config", cfg], { encoding: "utf8", env: { ...process.env, RECOVER_PERSIST: store }, timeout: 90000 }); return { code: r.status, out: r.stdout + r.stderr }; };
let r = run("check"); ok("check: opens and counts", r.code === 0 && /all parts whole/.test(r.out) && /acct:\s+40/.test(r.out) && !/9000000/.test(r.out), r);
r = run("one", A(6)); ok("one, without --apply: only counts", r.code === 0 && /nothing written/.test(r.out) && await look(async (e) => !(await e.ACCOUNTS.list()).keys.length), r);
r = run("all", "--apply"); ok("all --apply: everything back", r.code === 0 && await look(async (e) => (await e.ACCOUNTS.get("acct:" + A(40))) === f.env.ACCOUNTS.m.get("acct:" + A(40)).v), r);
const later = JSON.stringify({ settings: { "fm-trades": "[]" }, updated: T + 5 }), row = (e) => e.INBOX_DB.prepare("SELECT * FROM settings WHERE id = ?").bind(A(6)).first(), row0 = await look(async (e) => { await e.ACCOUNTS.put("settings:" + A(6), later); await e.INBOX_DB.prepare("UPDATE settings SET body = ?, updated = ? WHERE id = ?").bind('{"fm-trades":"[]"}', T + 5, A(6)).run(); return row(e); });
r = run("all", "--apply"); ok("all --apply over stores in use: refuses, the newer save stays", r.code === 1 && /already hold accounts/.test(r.out) && await look(async (e) => (await e.ACCOUNTS.get("settings:" + A(6))) === later && (await row(e)).updated === T + 5 && !(await e.DATA.list({ prefix: "accounts-backup/before/" })).objects.length), r);
r = run("one", A(6)); ok("one, over a newer save, without --apply: says what it would replace", r.code === 0 && /would replace: 2/.test(r.out), r);
r = run("one", A(6), "--apply"); const back = await look((e) => e.ACCOUNTS.get("settings:" + A(6), "json")), undo = (/--copy (\S+)/.exec(r.out) || [])[1];
ok("one --apply: that player's list is back as the newest save, nobody else's touched", r.code === 0 && JSON.parse(back.settings["fm-trades"]).length === 6 && back.updated > T + 5 - 60 && /written: \d\D/.test(r.out), [r, back.updated]);
ok("and the newer save it replaced is in the bucket, sealed", !!undo && await look(async (e) => { const l = (await e.DATA.list({ prefix: "accounts-backup/before/" + undo })).objects.map((o) => o.key); return l.length === 2 && !(await (await e.DATA.get(l[1])).text()).includes(A(6)); }), r);
r = run("one", A(6), "--copy", undo, "--apply"); ok("--copy with that id undoes it, in both places", r.code === 0 && await look(async (e) => { const k = await e.ACCOUNTS.get("settings:" + A(6), "json"), d = await row(e); return k.settings["fm-trades"] === "[]" && d.body === row0.body; }), r);
r = run("all", "--apply", "--over-live"); ok("with --over-live: kept first, then written", r.code === 0 && /kept first/.test(r.out) && await look(async (e) => JSON.parse((await e.ACCOUNTS.get("settings:" + A(6), "json")).settings["fm-trades"]).length === 6), r);
// a second backup, newer: one record holds more extra data than the store takes back, one could not be read when it was made
{ const c2 = { t: T + 7200 }, g = fakeEnv(c2); await fill((k, v, o) => g.env.ACCOUNTS.put(k, v, o), async (s, ...a) => g.env.INBOX_DB.sq.prepare(s).run(...a), T, 12, []); await g.env.ACCOUNTS.put("feed:toomuch", "x", { metadata: { x: "y".repeat(3000) } }); await g.env.ACCOUNTS.put("quests:" + A(9), "lost"); g.env.ACCOUNTS.bad = new Set(["quests:" + A(9)]); const m2 = await tick(g.env, { pub, now: () => c2.t, log() {} });
  await look(async (e) => { for (const [k, v] of g.env.DATA.b) if (k.includes(m2.id)) await e.DATA.put(k, v.u); });
  r = run("all", "--apply", "--over-live", "--copy", m2.id); ok("a record the store refuses: said, the command ends with an error, the rest is back", r.code === 1 && /refused by the store: 1\D/.test(r.out) && /Not everything is back/.test(r.out) && await look(async (e) => (await e.ACCOUNTS.get("acct:" + A(12))) === g.env.ACCOUNTS.m.get("acct:" + A(12)).v && !(await e.ACCOUNTS.get("feed:toomuch"))), r);
  r = run("check", "--copy", m2.id); ok("check: says the copy is incomplete, and by how much", r.code === 0 && /INCOMPLETE copy: 1 records and 0 whole tables/.test(r.out), r); r = run("one", A(9), "--copy", m2.id); ok("one: says what of this player the copy doesn't have", r.code === 0 && /NOT in this copy.*1 records of this player \(quests\)/.test(r.out), r); r = run("one", A(8), "--copy", m2.id); ok("  and says nothing of the kind for another player", r.code === 0 && !/NOT in this copy/.test(r.out), r); }
// the copy as it comes from the private archive: a folder on this computer, and a bucket that holds no copy at all
{ const folder = join(dir, "from-archive"), store2 = join(dir, "state2"), inside = join(folder, m.id); mkdirSync(folder);
  // packed by the job that carries it there, unpacked the way a person does it
  { const raw = join(dir, "raw"), zip = join(dir, m.id + ".ok.zip"); mkdirSync(raw); for (const x of files) writeFileSync(join(raw, x.name), x.buffer);
    const py = "import sys,os,zipfile;sys.path.insert(0,sys.argv[1]);import backupoutside as b;raw,cid,z,out=sys.argv[2:];open(z,'wb').write(b.pack(cid,{n:open(os.path.join(raw,n),'rb').read() for n in os.listdir(raw)}));zipfile.ZipFile(z).extractall(out)";
    const u = spawnSync("python3", ["-c", py, fileURLToPath(new URL("../../tools/", import.meta.url)), raw, m.id, zip, folder], { encoding: "utf8" }); ok("the file from the archive unpacks", u.status === 0, u.stderr); }
  const run2 = (...a) => { const r = spawnSync(process.execPath, [here + "recover.mjs", ...a, "--key", keyFile, "--config", cfg], { encoding: "utf8", env: { ...process.env, RECOVER_PERSIST: store2 }, timeout: 90000 }); return { code: r.status, out: r.stdout + r.stderr }; };
  r = run2("check"); ok("without --from and without a copy in the bucket: said", r.code === 1 && /no copy found/.test(r.out), r);
  r = run2("all", "--from", inside, "--apply"); const x = await getPlatformProxy({ configPath: cfg, persist: { path: store2 } }); ok("--from a folder: everything back from it, into new stores", r.code === 0 && (await x.env.ACCOUNTS.get("acct:" + A(40))) === f.env.ACCOUNTS.m.get("acct:" + A(40)).v && (await x.env.INBOX_DB.prepare("SELECT count(*) AS n FROM claims").first()).n === f.env.INBOX_DB.sq.prepare("SELECT count(*) AS n FROM claims").get().n, r);
  // every record and row the backup is meant to hold (kinds.js), compared one by one with what came back; raw bytes as bytes
  const diff = [], u8 = (v) => Buffer.from(typeof v === "string" ? new TextEncoder().encode(v) : v).toString("hex"), sorted = (l) => l.map((y) => JSON.stringify(y, (_, v) => (v instanceof ArrayBuffer || ArrayBuffer.isView(v) ? u8(v) : v))).sort(); let kv = 0, rows = 0;
  for (const [k, v] of f.env.ACCOUNTS.m) { if (keyKind(k)[1] !== "copy") continue; kv++; const back = await x.env.ACCOUNTS.get(k, "arrayBuffer"); if (!back || u8(back) !== u8(v.v)) diff.push(k.split(":")[0]); }
  for (const { name } of f.env.INBOX_DB.sq.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all()) { if (tableKind(name) !== "copy") continue; const q = `SELECT * FROM "${name}"`, a = sorted(f.env.INBOX_DB.sq.prepare(q + (name === "settings_old" ? " WHERE at >= " + (T - 26 * 3600) : "")).all())   /* older versions are in earlier copies (copy.js OLD_ROWS) */, b = await x.env.INBOX_DB.prepare(q).all().then((y) => sorted(y.results), () => []); rows += a.length; if (a.join() !== b.join()) { diff.push("table " + name); } }
  ok("  every record and row the backup covers is the same as before", !diff.length && kv > 150 && rows > 40, [[...new Set(diff)], kv, rows]); console.log("     " + kv + " records and " + rows + " rows compared"); await x.dispose();
  const p1 = join(inside, "part-0001"), b = readFileSync(p1); b[500] ^= 1; writeFileSync(p1, b); r = run2("check", "--from", inside); ok("  a damaged file in it: refused", r.code === 1 && /part damaged/.test(r.out), r);
  rmSync(p1); r = run2("check", "--from", inside); ok("  a missing one: refused", r.code === 1 && /part missing/.test(r.out), r); }
writeFileSync(keyFile, "CFMKEY1-wrong"); r = run("check"); ok("a wrong key: stops, writes nothing", r.code === 1 && /bad recovery key/.test(r.out), r);
rmSync(dir, { recursive: true, force: true }); console.log(bad ? bad + " failed" : "all passed"); process.exit(bad ? 1 : 0);

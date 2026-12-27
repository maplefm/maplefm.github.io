// The owner's recovery page and the recovery command, tried for real with made-up accounts: the page in Chromium from a
// file, the command against wrangler's local stores. Offline.
//   npm i --no-save esbuild wrangler playwright   then   node --experimental-sqlite worker-backup/tools/recovery-check.mjs [picture folder]
import { createRequire } from "node:module";
import { spawnSync } from "node:child_process";
import { mkdtempSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { tick } from "../src/index.js";
import { V1 } from "../src/copy.js";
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
ok("  the line it prints for the undo is whole", /--copy \S+ --over-newer/.test(r.out), r);
r = run("one", A(6), "--copy", undo, "--apply", "--over-newer"); ok("that line undoes it, in both places", r.code === 0 && await look(async (e) => { const k = await e.ACCOUNTS.get("settings:" + A(6), "json"), d = await row(e); return k.settings["fm-trades"] === "[]" && d.body === row0.body; }), r);
// since the copy: a claim was paid, a listing sold and a pay name corrected
const PAY = JSON.stringify({ pay: { ign: "Corrected" } }), P = [A(24), "L24"], since = async (e) => [(await e.INBOX_DB.prepare("SELECT status FROM claims WHERE acct = ?").bind(P[0]).first()).status, (await e.INBOX_DB.prepare("SELECT status FROM market_listings WHERE id = ?").bind(P[1]).first()).status, (await e.ACCOUNTS.get("acct:" + P[0])) === PAY, JSON.parse((await e.ACCOUNTS.get("settings:" + P[0], "json")).settings["fm-trades"]).length].join();
const paid = async (e) => { await e.INBOX_DB.prepare("UPDATE claims SET status = 'paid' WHERE acct = ?").bind(P[0]).run(); await e.INBOX_DB.prepare("UPDATE market_listings SET status = 'sold' WHERE id = ?").bind(P[1]).run(); await e.ACCOUNTS.put("acct:" + P[0], PAY); await e.ACCOUNTS.put("settings:" + P[0], later); return since(e); }; await look(paid);
r = run("one", P[0], "--apply"); let now = await look(since); ok("one --apply: the list is back, the paid claim, the sold listing and the corrected pay name stay, and it says so", r.code === 0 && now === "paid,sold,true,3" && /left as it is now.*acct 1.*claims 1.*market_listings 1|left as it is now.*acct 1.*market_listings 1/.test(r.out), [r, now]);
r = run("one", P[0], "--apply", "--everything"); const undo2 = (/--copy (\S+)/.exec(r.out) || [])[1]; now = await look(since); ok("--everything: the whole account goes back", r.code === 0 && now === "open,open,false,3", [r, now]);
r = run("one", P[0], "--copy", undo2, "--apply"); now = await look(since); ok("  its undo without --everything leaves pay and sales as they are", r.code === 0 && now === "open,open,false,3" && /left as it is now/.test(r.out), [r, now]);
r = run("one", P[0], "--copy", undo2, "--apply", "--everything"); now = await look(since); ok("  and with it, it brings the paid claim, the sale and the pay name back", r.code === 0 && now.startsWith("paid,sold,true"), [r, now]);
// a trade written down after the copy, and one that got its sale since: in both stores
{ const id = A(6), list = JSON.parse(JSON.parse(f.env.ACCOUNTS.m.get("settings:" + id).v).settings["fm-trades"]), more = JSON.stringify(list.map((x, i) => (i ? x : { ...x, sold: 5 })).concat({ id: "new1", i: "Work Gloves", q: 1, p: 7, t: T + 60 })), has = async (e) => [JSON.parse((await e.ACCOUNTS.get("settings:" + id, "json")).settings["fm-trades"]), JSON.parse(JSON.parse((await row(e)).body)["fm-trades"])].map((l) => l.some((x) => x.id === "new1") && l.some((x) => x.sold === 5)).join();
  const put = (l) => look(async (e) => { await e.ACCOUNTS.put("settings:" + id, JSON.stringify({ settings: { "fm-trades": l, "fm-night": "0" }, updated: T + 60 })); await e.INBOX_DB.prepare("UPDATE settings SET body = ?, updated = ? WHERE id = ?").bind(JSON.stringify({ "fm-trades": l, "fm-night": "0" }), T + 60, id).run(); });
  const kept = () => look(async (e) => (await e.DATA.list({ prefix: "accounts-backup/before/" })).objects.length), k0 = await kept(); await put(more);
  r = run("one", id); ok("trades newer than the copy: counted before anything is written", r.code === 0 && /not in it: 2 trades/.test(r.out), r);
  r = run("one", id, "--apply"); ok("  --apply refuses, both stores keep them", r.code === 1 && /the player has newer entries/.test(r.out) && await look(has) === "true,true" && await kept() === k0, r);
  r = run("one", id, "--apply", "--over-newer"); const u = (/--copy (\S+)/.exec(r.out) || [])[1]; ok("  --over-newer: kept, then replaced", r.code === 0 && await look(has) === "false,false" && !!u, r);
  r = run("one", id, "--apply", "--over-newer", "--copy", u); ok("  and its undo brings them back", r.code === 0 && await look(has) === "true,true", r);
  await put(JSON.stringify(list.slice(1).reverse().map((x) => Object.fromEntries(Object.entries(x).reverse())))); r = run("one", id, "--apply"); ok("a list that only lost entries, whatever its order: goes back without a question", r.code === 0 && !/not in it/.test(r.out), r); }
r = run("all", "--apply", "--over-live"); ok("with --over-live: kept first, then written", r.code === 0 && /kept first/.test(r.out) && await look(async (e) => JSON.parse((await e.ACCOUNTS.get("settings:" + A(6), "json")).settings["fm-trades"]).length === 6), r);
// a second backup, newer: one record holds more extra data than the store takes back, one could not be read when it was made
{ const c2 = { t: T + 7200 }, g = fakeEnv(c2); await fill((k, v, o) => g.env.ACCOUNTS.put(k, v, o), async (s, ...a) => g.env.INBOX_DB.sq.prepare(s).run(...a), T, 12, []); await g.env.ACCOUNTS.put("feed:toomuch", "x", { metadata: { x: "y".repeat(3000) } }); await g.env.ACCOUNTS.put("quests:" + A(9), "lost"); g.env.ACCOUNTS.bad = new Set(["quests:" + A(9)]); const m2 = await tick(g.env, { pub, now: () => c2.t, log() {} });
  await look(async (e) => { for (const [k, v] of g.env.DATA.b) if (k.includes(m2.id)) await e.DATA.put(k, v.u); });
  r = run("all", "--apply", "--over-live", "--copy", m2.id); ok("a record the store refuses: said, the command ends with an error, the rest is back", r.code === 1 && /refused by the store: 1\D/.test(r.out) && /Not everything is back/.test(r.out) && await look(async (e) => (await e.ACCOUNTS.get("acct:" + A(12))) === g.env.ACCOUNTS.m.get("acct:" + A(12)).v && !(await e.ACCOUNTS.get("feed:toomuch"))), r);
  r = run("check", "--copy", m2.id); ok("check: says the copy is incomplete, and by how much", r.code === 0 && /INCOMPLETE copy: 1 records and 0 whole tables/.test(r.out), r); r = run("one", A(9), "--copy", m2.id); ok("one: says what of this player the copy doesn't have", r.code === 0 && /NOT in this copy.*1 records of this player \(quests\)/.test(r.out), r); r = run("one", A(8), "--copy", m2.id); ok("  and says nothing of the kind for another player", r.code === 0 && !/NOT in this copy/.test(r.out), r); }
writeFileSync(keyFile, "CFMKEY1-wrong"); r = run("check"); ok("a wrong key: stops, writes nothing", r.code === 1 && /bad recovery key/.test(r.out), r);
rmSync(dir, { recursive: true, force: true }); console.log(bad ? bad + " failed" : "all passed"); process.exit(bad ? 1 : 0);

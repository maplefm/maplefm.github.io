// Full rehearsal in Cloudflare's own runtime (workerd, through Miniflare), offline, with made-up accounts (Dec 22 2026):
// the backup Worker runs on its timer, the stores are wiped, and everything is put back from the sealed copy with the
// recovery key. Then every record is compared, and the site server's own code opens the restored accounts.
//   npm i --no-save miniflare@4 esbuild   then   node worker-backup/tools/rehearse.mjs [accounts]
import { createRequire } from "node:module";
import { readFileSync, writeFileSync, mkdtempSync, rmSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { makeRecoveryKey } from "../src/seal.js";
import { openCopy, testKey, putBack } from "../src/open.js";
import { keyKind, TABLES } from "../src/kinds.js";
import { fill, A } from "../../tests/backup-fake.mjs";
const req = createRequire(join(process.env.NODE_PATH || process.cwd(), "x.js")), { Miniflare } = req("miniflare"), esbuild = req("esbuild");
const here = fileURLToPath(new URL("../", import.meta.url)), N = Number(process.argv[2]) || 100; let bad = 0;
const ok = (what, x, seen) => { console.log((x ? "ok   " : "FAIL ") + what + (x || seen === undefined ? "" : "  saw: " + JSON.stringify(seen).slice(0, 400))); if (!x) bad++; };
const owner = await makeRecoveryKey(), dir = mkdtempSync(join(tmpdir(), "cfm-rehearsal-"));
// the real Worker, only with the rehearsal's public key in place of the owner's
const code = (await esbuild.build({ entryPoints: [here + "src/index.js"], bundle: true, format: "esm", write: false, plugins: [{ name: "key", setup: (b) => b.onLoad({ filter: /src[\\/]key\.js$/ }, () => ({ contents: `export const RECOVERY_PUBLIC_KEY = "${owner.pub}";` })) }] })).outputFiles[0].text;
const mk = (name, script) => new Miniflare({ modules: true, script, compatibilityDate: "2026-08-06", kvNamespaces: ["ACCOUNTS"], r2Buckets: ["DATA"], d1Databases: ["INBOX_DB"], kvPersist: join(dir, name, "kv"), d1Persist: join(dir, name, "d1"), r2Persist: join(dir, "bucket") });
const binds = async (m) => ({ ACCOUNTS: await m.getKVNamespace("ACCOUNTS"), INBOX_DB: await m.getD1Database("INBOX_DB"), DATA: await m.getR2Bucket("DATA") });
const snapshot = async (e) => { const o = {}; let cursor; do { const l = await e.ACCOUNTS.list({ cursor }); const ks = l.keys.filter((k) => keyKind(k.name)[1] === "copy"); for (let i = 0; i < ks.length; i += 40) for (const [k, v] of await Promise.all(ks.slice(i, i + 40).map(async (k) => [k, Buffer.from(await e.ACCOUNTS.get(k.name, "arrayBuffer")).toString("base64")]))) o[k.name] = [v, k.expiration || 0, k.metadata || null]; cursor = l.list_complete ? null : l.cursor; } while (cursor);
  const have = (await e.INBOX_DB.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all()).results.map((x) => x.name); for (const t of have.filter((x) => TABLES.get(x) === "copy")) o["table " + t] = (await e.INBOX_DB.prepare(`SELECT * FROM ${t}${t === "settings_old" ? " WHERE at > " + (T - 26 * 3600) : ""} ORDER BY 1, 2`).all()).results; return o; };
const T = Math.floor(Date.now() / 1000), t0 = Date.now(), took = () => ((Date.now() - t0) / 1000).toFixed(1) + " s";
const home = mk("live", code), H = await binds(home);
const puts = [], sql = []; await fill((k, v, o) => { puts.push([k, v, o]); }, (s, ...a) => { sql.push(H.INBOX_DB.prepare(s).bind(...a)); }, T, N, [600, 9000, 9000, 9000]);
for (let i = 0; i < puts.length; i += 40) await Promise.all(puts.slice(i, i + 40).map((x) => H.ACCOUNTS.put(...x))); for (let i = 0; i < sql.length; i += 40) await H.INBOX_DB.batch(sql.slice(i, i + 40));
const was = await snapshot(H); console.log("made " + N + " accounts, " + Object.keys(was).length + " records and tables, " + took());
const w = await home.getWorker(), t1 = Date.now(); await w.scheduled({ cron: "41 * * * *" });
let last = null; for (let i = 0; i < 240 && !last; i++) { const o = await H.DATA.get("accounts-backup/status/last.json"); last = o && await o.json(); if (!last) await new Promise((r) => setTimeout(r, 250)); }
ok("the timer made a copy in Cloudflare's runtime, in " + ((Date.now() - t1) / 1000).toFixed(1) + " s", last && last.state === "ok" && last.last_copy.accounts === N, last);
ok("the Worker answers no request", (await home.dispatchFetch("http://x/accounts-backup")).status === 404);
const id = (await H.DATA.list({ prefix: "accounts-backup/v1/" })).objects.map((o) => o.key).find((k) => k.endsWith("manifest.json")).split("/")[2], m = await (await H.DATA.get(`accounts-backup/v1/${id}/manifest.json`)).json();
const get = async (p) => { const o = await H.DATA.get(`accounts-backup/v1/${id}/${p}`); return o && new Uint8Array(await o.arrayBuffer()); };
const sealed = m.parts.reduce((n, p) => n + p.bytes, 0); console.log("copy: " + m.records + " records in " + m.parts.length + " parts, " + (Object.values(m.kinds).reduce((n, k) => n + k.size, 0) / 1e6).toFixed(1) + " MB, " + (sealed / 1e6).toFixed(2) + " MB sealed");
await w.scheduled({ cron: "41 * * * *" }); let chk; for (let i = 0; i < 120 && !(chk && chk.state === "checked"); i++) { chk = await (await H.DATA.get("accounts-backup/status/last.json")).json(); await new Promise((r) => setTimeout(r, 100)); }
ok("the next hour re-reads the stored copy instead of making another", chk.state === "checked" && chk.copies === 1 && chk.last_check.damaged === 0, chk);
ok("the live stores are exactly as they were", JSON.stringify(await snapshot(H)) === JSON.stringify(was));

// ---- everything lost: a new, empty accounts store and database. Only the bucket and the recovery key are left.
const fresh = mk("new", "export default { fetch: async (r, env) => new Response(String(await env.DATA.put(new URL(r.url).pathname.slice(1), 'x', { onlyIf: new Headers({ 'If-None-Match': '*' }) }))) }"), F = await binds(fresh);
ok("a second write to a finished part is refused by the bucket itself", (await (await fresh.dispatchFetch(`http://x/accounts-backup/v1/${id}/part-0001`)).text()) === "null" && (await get("part-0001")).length === m.parts[0].bytes);
ok("the new stores start empty", !Object.keys(await snapshot(F)).length);
ok("the recovery key opens the copy", await testKey(m, owner.key));
const recs = await openCopy(m, get, owner.key), dry = await putBack(recs, F), t2 = Date.now(); ok("a dry run writes nothing", !Object.keys(await snapshot(F)).length && dry.would > 0);
const rep = await putBack(recs, F, { apply: true }), now = await snapshot(F);
ok("everything is put back in " + ((Date.now() - t2) / 1000).toFixed(1) + " s: " + rep.wrote + " written", rep.wrote > 0);
const diff = [...new Set([...Object.keys(was), ...Object.keys(now)])].filter((k) => JSON.stringify(was[k]) !== JSON.stringify(now[k])); ok("every record and table equals what was there before the loss", !diff.length, diff.slice(0, 5));
const again = await putBack(recs, F, { apply: true }); ok("putting it back a second time writes nothing", again.wrote === 0, again);

// ---- the site server's own code on the restored stores (settings.js: the saved-data update; absent before it is merged)
const sj = process.env.SETTINGS_JS || new URL("../../worker/src/settings.js", import.meta.url).pathname;
if (existsSync(sj)) { const S = await import(pathToFileURL(sj)), g = await S.readSettings(F, A(2)), k = await S.readSettings(F, A(8)); ok("the site's own code opens a restored account: 9,000 trades, and one that was only in the accounts store", JSON.parse(g.settings["fm-trades"]).length === 9000 && JSON.parse(k.settings["fm-trades"]).length === 1, [g.updated, k.updated]); }
else console.log("skip the site's own settings code is not in this checkout");
await home.dispose(); await fresh.dispose(); rmSync(dir, { recursive: true, force: true });
console.log((bad ? bad + " failed" : "all passed") + ", " + took()); process.exit(bad ? 1 : 0);

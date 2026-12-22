// The accounts backup's second home (tools/backupoutside.py), offline, with made-up accounts: the backup Worker's own code makes
// the copies, the site server's own /store hands them out, the job carries them to a stand-in for GitHub on this computer, and
// what arrives there is opened with a recovery key. Run: node --experimental-sqlite tests/backup-outside.mjs
import { createServer } from "node:http"; import { spawn } from "node:child_process"; import { createHash } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync } from "node:fs"; import { tmpdir } from "node:os"; import { join } from "node:path"; import { fileURLToPath } from "node:url";
import { fakeEnv, fill, A } from "./backup-fake.mjs";
import { tick } from "../worker-backup/src/index.js";
import { makeRecoveryKey } from "../worker-backup/src/seal.js";
import { openCopy } from "../worker-backup/src/open.js";
import { toDelete, makeId } from "../worker-backup/src/copy.js";
let bad = 0, n = 0; const ok = (what, x, seen) => { n++; if (!x) bad++; console.log((x ? "ok   " : "FAIL ") + what + (x || seen === undefined ? "" : "  saw: " + JSON.stringify(seen).slice(0, 400))); };
const wait = globalThis.setTimeout; globalThis.setTimeout = (f, ms, ...x) => wait(f, ms / 50, ...x);
const { default: site } = await import("../worker/src/index.js");
const root = fileURLToPath(new URL("..", import.meta.url)), job = process.env.OUTSIDE_PY || join(root, "tools", "backupoutside.py"), dir = mkdtempSync(join(tmpdir(), "outside-")), sha = (b) => createHash("sha256").update(b).digest("hex");
const PUMP = "p".repeat(40), GIT = "g".repeat(40), owner = await makeRecoveryKey(), NOW = Math.floor(Date.now() / 1000), clock = { t: NOW - 30 * 3600 };
const e = fakeEnv(clock); await fill((k, v, o) => e.env.ACCOUNTS.put(k, v, o), async (s, ...a) => e.env.INBOX_DB.sq.prepare(s).run(...a), NOW, 30, [600, 9000]);
const backup = () => tick(e.env, { pub: owner.pub, now: () => clock.t, log() {} });
// the site server sees the same bucket, through the one binding its /store uses
const B = e.env.DATA.b, siteEnv = { INBOX_PULL_KEY: PUMP, ACCOUNTS: { get: async () => null, put: async () => {}, delete: async () => {} }, DATA: { async get(k) { const o = B.get(k); return o ? { body: o.u, customMetadata: {} } : null; }, async put() { throw new Error("written"); }, async list({ prefix }) { return { truncated: false, objects: [...B].filter(([k]) => k.startsWith(prefix)).map(([key, o]) => ({ key, size: o.u.length, uploaded: new Date(clock.t * 1000) })) }; } } };
// ---- GitHub's stand-in: one private repository, its releases, and files kept at an address of their own
const G = { private: true, release: null, assets: [], next: 1, posts: 0, dels: 0, refuse: "", spoil: false, lose: false, half: false, tokenAtFile: 0, badAuth: 0 };
const srv = createServer(async (q, a) => {
  const body = []; for await (const c of q) body.push(c); const b = Buffer.concat(body), u = new URL(q.url, "http://127.0.0.1"), p = u.pathname, say = (s, j, h = {}) => { a.writeHead(s, { "Content-Type": "application/json", ...h }); a.end(j === undefined ? "" : JSON.stringify(j)); };
  if (p.startsWith("/store")) { const r = await site.fetch(new Request("https://api.maplefm.gg" + q.url, { method: q.method, headers: { Authorization: q.headers.authorization || "" } }), siteEnv); a.writeHead(r.status); return a.end(Buffer.from(await r.arrayBuffer())); }
  if (p.startsWith("/file/")) { if (q.headers.authorization) G.tokenAtFile++; const x = G.assets.find((y) => y.id === Number(p.slice(6))); a.writeHead(200); return a.end(x.b); }
  if (q.headers.authorization !== "Bearer " + GIT) { G.badAuth++; return say(401, {}); }
  if (G.refuse && G.refuse === q.method + (p.includes("assets") ? " assets" : "")) return say(403, {});
  const show = (x) => ({ id: x.id, name: x.name, size: x.b.length, state: x.state });
  if (p === "/" || p === "") return say(200, { private: G.private });
  if (p === "/releases/tags/account-backups") return G.release ? say(200, G.release) : say(404, {});
  if (p === "/releases" && q.method === "POST") { G.release = { id: 7, upload_url: `http://127.0.0.1:${srv.address().port}/upload/7/assets{?name,label}`, ...JSON.parse(b) }; return say(201, G.release); }
  if (p === "/releases/7/assets") { const i = Number(u.searchParams.get("page")) - 1; return say(200, G.assets.slice(i * 100, i * 100 + 100).map(show)); }
  if (p === "/upload/7/assets") { G.posts++; const name = u.searchParams.get("name"); if (G.assets.some((x) => x.name === name)) return say(422, {}); const x = { id: G.next++, name, b: G.spoil ? Buffer.concat([b.subarray(0, -1), Buffer.from([1])]) : b, state: G.half ? "starter" : "uploaded" }; G.assets.push(x); return G.lose || G.half ? say(502, {}) : say(201, show(x)); }
  const m = /^\/releases\/assets\/(\d+)$/.exec(p), x = m && G.assets.find((y) => y.id === Number(m[1])); if (!x) return say(404, {});
  if (q.method === "DELETE") { G.dels++; G.assets = G.assets.filter((y) => y !== x); a.writeHead(204); return a.end(); }
  a.writeHead(302, { Location: `http://127.0.0.1:${srv.address().port}/file/${x.id}` }); a.end();
});
await new Promise((r) => srv.listen(0, "127.0.0.1", r));
const run = (what, env = {}) => new Promise((done) => { const out = join(dir, "r.json"), c = spawn("python3", [job, what, ...(what === "check" ? [out] : [])], { env: { PATH: process.env.PATH, ACCOUNTS_OUTSIDE_ON: "1", OUTSIDE_TEST_PORT: String(srv.address().port), INBOX_PULL_KEY: PUMP, ARCHIVE_TOKEN: GIT, NO_PROXY: "*", no_proxy: "*", ...env } }); let log = ""; c.stdout.on("data", (d) => log += d); c.stderr.on("data", (d) => log += d); c.on("close", (code) => { let r = null; if (what === "check") try { r = JSON.parse(readFileSync(out)); rmSync(out); } catch {} done({ code, log, r }); }); });
const unzip = (b) => { const f = {}; for (let i = 0; b.readUInt32LE(i) === 0x04034b50;) { const size = b.readUInt32LE(i + 18), nl = b.readUInt16LE(i + 26), at = i + 30 + nl + b.readUInt16LE(i + 28); f[b.subarray(i + 30, i + 30 + nl).toString()] = b.subarray(at, at + size); i = at + size; } return f; };
const names = () => G.assets.map((x) => x.name);

// ---- the site server's side: what the job's key can reach
const m1 = await backup(), ask = (k, method = "GET", key = PUMP) => site.fetch(new Request("https://api.maplefm.gg/store/" + encodeURIComponent(k), { method, headers: { Authorization: "Bearer " + key, "X-Sha1": "0".repeat(40), "Content-Length": "0" } }), siteEnv).then((r) => r.status), V = "accounts-backup/v1/" + m1.id + "/";
ok("the server hands out a finished backup's two kinds of file", (await ask(V + "manifest.json")) === 200 && (await ask(V + "part-0001")) === 200);
ok("only with the key", (await ask(V + "manifest.json", "GET", "x".repeat(40))) === 403);
ok("and never takes one in", (await ask(V + "manifest.json", "PUT")) === 400 && (await ask(V + "part-0001", "PUT")) === 400);
await e.env.DATA.put("accounts-backup/before/" + m1.id + "/manifest.json", "x"); const others = ["accounts-backup/status/last.json", "accounts-backup/before/" + m1.id + "/manifest.json", "accounts-backup/accept/" + m1.id, V + "x", V + "part-1", V + "../../status/last.json", "accounts-backup/v1/x/manifest.json", V + "manifest.json/x", V + "part-0001\n", "other/a"], got = []; for (const k of others) got.push(await ask(k));
ok("nothing else in that folder can be read", got.every((s) => s === 400), got);

// ---- the job
let r = await run("copy", { ACCOUNTS_OUTSIDE_ON: "0" }); ok("switched off: asks nobody anything", r.code === 0 && !G.release && /not switched on/.test(r.log), r);
r = await run("check"); ok("nothing stored yet: the check says so", r.r && r.r.ok === false && /no account backup is stored/.test(r.r.detail), r);
G.private = false; r = await run("copy"); ok("a repository that isn't private: refuses, stores nothing", r.code === 1 && !G.posts && !G.release && /not a private/.test(r.log), r); G.private = true;
r = await run("copy"); ok("a complete backup is stored", r.code === 0 && names().length === 1 && names()[0] === m1.id + ".ok.zip", [r, names()]);
const f = unzip(G.assets[0].b), man = JSON.parse(f[m1.id + "/manifest.json"]), recs = await openCopy(man, async (p) => new Uint8Array(f[m1.id + "/" + p]), owner.key);
ok("what arrived opens with the recovery key, and every account is in it", recs.filter((x) => x.k && x.k.startsWith("acct:")).length === 30 && recs.length === m1.records);
ok("  and is byte for byte what Cloudflare holds", Object.keys(f).length === m1.parts.length + 1 && Object.entries(f).every(([k, b]) => sha(b) === sha(B.get("accounts-backup/v1/" + k).u)));
ok("  sealed: no name or id can be read in it", !/90000000000000\d{4}|Synth/.test(G.assets[0].b.toString("latin1")) && !/90000000000000\d{4}|Synth/.test(JSON.stringify(G.release) + r.log));
ok("the public log holds no keys, no counts", !r.log.includes(PUMP) && !r.log.includes(GIT) && !/\b30\b accounts|records/.test(r.log), r.log);
ok("the token stays with GitHub's own address, not the file's", G.tokenAtFile === 0 && G.badAuth === 0, [G.tokenAtFile, G.badAuth]);
r = await run("check"); ok("the check passes", r.r && r.r.ok === true, r);
r = await run("copy"); ok("the same backup again: not stored twice", r.code === 0 && G.posts === 1 && /already stored/.test(r.log), r);

// ---- things that go wrong
clock.t += 6 * 3600; const m2 = await backup(), P2 = "accounts-backup/v1/" + m2.id + "/part-0001", keep = B.get(P2).u; B.get(P2).u = keep.slice(); B.get(P2).u[99] ^= 1;
r = await run("copy"); ok("a damaged backup: refused, nothing stored, said", r.code === 1 && names().length === 1 && /damaged/.test(r.log), r);
const obj = B.get(P2); B.delete(P2); r = await run("copy"); ok("a missing part: refused", r.code === 1 && names().length === 1 && /missing/.test(r.log), r); B.set(P2, obj); obj.u = keep;
G.spoil = true; r = await run("copy"); ok("a copy changed on the way: noticed on reading back, removed", r.code === 1 && names().length === 1 && /not the same/.test(r.log), [r, names()]); G.spoil = false;
G.half = true; r = await run("copy"); ok("an upload that broke off: said", r.code === 1 && /did not arrive/.test(r.log), r); r = await run("check"); ok("  half a file never counts as a copy", G.assets.length === 2 && r.r.ok === true, r); G.half = false;
G.lose = true; r = await run("copy"); ok("  the next try clears it and stores; an answer lost on the way doesn't matter", r.code === 0 && names().length === 2 && G.assets.every((x) => x.state === "uploaded"), [r, names()]); G.lose = false;
r = await run("copy", { INBOX_PULL_KEY: "x".repeat(40) }); ok("the server's key refused: said, without the key", r.code === 1 && /could not be read \(status 403\)/.test(r.log) && !r.log.includes("xxxx"), r);
r = await run("check", { ARCHIVE_TOKEN: "x".repeat(40) }); ok("the archive's token refused: a failure, not silence", r.r && r.r.ok === false && /did not answer/.test(r.r.detail) && !r.log.includes("xxxx"), r);

// ---- an incomplete backup is stored as what it is, and never thins anything out
clock.t += 6 * 3600; e.env.ACCOUNTS.bad = new Set(["acct:" + A(3)]); const m3 = await backup(); for (let i = 0; i < 47; i++) G.assets.push({ id: G.next++, name: makeId(NOW - (i < 7 ? 15 + i : 33 + i) * 86400) + ".ok.zip", b: Buffer.from("x"), state: "uploaded" });
G.dels = 0; r = await run("copy"); ok("an incomplete backup: stored under that name, nothing thinned out", r.code === 0 && m3.state === "incomplete" && names().includes(m3.id + ".incomplete.zip") && G.dels === 0, [r, G.dels]);
{ const keepAll = G.assets; G.assets = keepAll.filter((x) => x.name.includes(".incomplete.")); r = await run("check"); ok("  it alone is not enough for the check", r.r.ok === false && /no complete/.test(r.r.detail), r); r = await run("copy"); ok("  and the newest complete one is stored next to it", names().includes(m2.id + ".ok.zip"), names()); G.assets = keepAll; }
e.env.ACCOUNTS.bad = null; clock.t += 6 * 3600; const m4 = await backup(), ids = [...names().map((x) => x.slice(0, 25)), m4.id], due = () => toDelete(ids, Math.floor(Date.now() / 1000)); G.dels = 0; r = await run("copy");
ok("after a complete one, old ones go, five a run at most", r.code === 0 && G.dels === 5 && due().length > 5, [G.dels, due().length]); for (let i = 0; i < 12; i++) { clock.t += 6 * 3600; ids.push((await backup()).id); await run("copy"); } const gone = due();
ok("  in the end exactly those the backup's own rule drops", gone.every((i) => !names().some((x) => x.startsWith(i))) && ids.filter((i) => !gone.includes(i)).every((i) => names().some((x) => x.startsWith(i))), names().length);
G.refuse = "DELETE assets"; r = await run("copy"); ok("a refused clean-up costs nothing", r.code === 0, r); G.refuse = "";
G.assets = [{ id: 1, name: makeId(NOW - 60 * 3600) + ".ok.zip", b: Buffer.from("x"), state: "uploaded" }]; r = await run("check"); ok("60 hours old: two missed days are reported", r.r.ok === false && /60 hours old/.test(r.r.detail), r);
srv.close(); rmSync(dir, { recursive: true, force: true });
console.log("\n" + n + " checks, " + bad + " failed"); process.exit(bad ? 1 : 0);

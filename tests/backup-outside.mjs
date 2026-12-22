// The accounts backup's second home (tools/backupoutside.py), offline, with made-up accounts: the backup Worker's own code makes
// the copies, the site server's own /store hands them out, the job carries them to a stand-in for GitHub on this computer, and
// what arrives there is opened with a recovery key. Run: node --experimental-sqlite tests/backup-outside.mjs
import { createServer } from "node:http"; import { spawn } from "node:child_process"; import { createHash } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync } from "node:fs"; import { tmpdir } from "node:os"; import { join } from "node:path"; import { fileURLToPath } from "node:url";
import { fakeEnv, fill, A } from "./backup-fake.mjs";
import { tick } from "../worker-backup/src/index.js";
import { makeRecoveryKey } from "../worker-backup/src/seal.js";
import { openCopy } from "../worker-backup/src/open.js";
import { toDelete, makeId, idTime } from "../worker-backup/src/copy.js";
let bad = 0, n = 0; const ok = (what, x, seen) => { n++; if (!x) bad++; console.log((x ? "ok   " : "FAIL ") + what + (x || seen === undefined ? "" : "  saw: " + JSON.stringify(seen).slice(0, 400))); };
const wait = globalThis.setTimeout; globalThis.setTimeout = (f, ms, ...x) => wait(f, ms / 50, ...x);
const { default: site } = await import("../worker/src/index.js");
const root = fileURLToPath(new URL("..", import.meta.url)), job = process.env.OUTSIDE_PY || join(root, "tools", "backupoutside.py"), dir = mkdtempSync(join(tmpdir(), "outside-")), sha = (b) => createHash("sha256").update(b).digest("hex");
const PUMP = "p".repeat(40), GIT = "g".repeat(40), owner = await makeRecoveryKey(), NOW = Math.floor(Date.now() / 1000), clock = { t: NOW - 30 * 3600 };
const e = fakeEnv(clock); await fill((k, v, o) => e.env.ACCOUNTS.put(k, v, o), async (s, ...a) => e.env.INBOX_DB.sq.prepare(s).run(...a), NOW, 30, [600, 9000]);
const backup = () => tick(e.env, { pub: owner.pub, now: () => clock.t, log() {} });
// the site server sees the same bucket, through the one binding its /store uses
const B = e.env.DATA.b, siteEnv = { INBOX_PULL_KEY: PUMP, ACCOUNTS: { get: async () => null, put: async () => {}, delete: async () => {} }, DATA: { async head(k) { return B.has(k) ? {} : null; }, async get(k) { const o = B.get(k); return o ? { body: o.u, customMetadata: {} } : null; }, async put() { throw new Error("written"); }, async list({ prefix }) { return { truncated: false, objects: [...B].filter(([k]) => k.startsWith(prefix)).map(([key, o]) => ({ key, size: o.u.length, uploaded: new Date(clock.t * 1000) })) }; } } };
// ---- GitHub's stand-in: one private repository, its releases, and files kept at an address of their own
const G = { private: true, release: null, assets: [], next: 1, posts: 0, dels: 0, refuse: "", spoil: false, lose: false, half: false, tokenAtFile: 0, badAuth: 0 };
const srv = createServer(async (q, a) => {
  const body = []; for await (const c of q) body.push(c); const b = Buffer.concat(body), u = new URL(q.url, "http://127.0.0.1"), p = u.pathname, say = (s, j, h = {}) => { a.writeHead(s, { "Content-Type": "application/json", ...h }); a.end(j === undefined ? "" : JSON.stringify(j)); };
  if (G.wide && /status%2Flast|before%2F|%2Fother$/.test(q.url)) { a.writeHead(G.wide); return a.end("x"); }
  if (p.startsWith("/store")) { const r = await site.fetch(new Request("https://api.maplefm.gg" + q.url, { method: q.method, headers: { Authorization: q.headers.authorization || "" } }), siteEnv); a.writeHead(r.status); return a.end(Buffer.from(await r.arrayBuffer())); }
  if (p.startsWith("/file/")) { if (q.headers.authorization) G.tokenAtFile++; const x = G.assets.find((y) => y.id === Number(p.slice(6))); a.writeHead(200); return a.end(x.b); }
  if (G.hang) return;
  if (q.headers.authorization !== "Bearer " + GIT) { G.badAuth++; return say(401, {}); }
  if (G.refuse && G.refuse === q.method + (p.includes("assets") ? " assets" : "")) return say(403, {});
  if (G.moved) return say(301, {}, { Location: `http://127.0.0.1:${srv.address().port}/elsewhere` });
  if (p === "/elsewhere") G.followed = true;
  const show = (x) => ({ id: x.id, name: x.name, size: x.b.length, state: x.state, label: x.label, ...(x.digest ? { digest: x.digest } : {}) });
  if (p === "/" || p === "") return say(200, { private: G.private });
  if (p === "/releases/tags/account-backups") return G.release ? say(200, G.release) : say(404, {});
  if (p === "/releases" && q.method === "POST") { G.release = { id: 7, upload_url: `http://127.0.0.1:${srv.address().port}/upload/7/assets{?name,label}`, ...JSON.parse(b) }; return say(201, G.release); }
  if (p === "/releases/7" && q.method === "PATCH") { if (G.noindex) return say(502, {}); G.release.body = JSON.parse(b).body; return say(200, G.release); }
  if (p === "/releases/7/assets") { const i = Number(u.searchParams.get("page")) - 1; return say(200, G.assets.slice(i * 100, i * 100 + 100).map(show)); }
  if (p === "/upload/7/assets") { G.posts++; const name = u.searchParams.get("name"); if (G.assets.some((x) => x.name === name)) return say(422, {}); const x = { id: G.next++, name, b: G.spoil ? Buffer.concat([b.subarray(0, -1), Buffer.from([1])]) : b, state: G.half ? "starter" : "uploaded" }; G.assets.push(x); return G.lose || G.half ? say(502, {}) : say(201, show(x)); }
  const m = /^\/releases\/assets\/(\d+)$/.exec(p), x = m && G.assets.find((y) => y.id === Number(m[1])); if (!x) return say(404, {});
  if (q.method === "DELETE") { G.dels++; G.assets = G.assets.filter((y) => y !== x); a.writeHead(204); return a.end(); }
  if (q.method === "PATCH") { if (G.nolabel || (G.nomark && /DAMAGED/.test(b))) return say(502, {}); x.label = JSON.parse(b).label; return say(200, show(x)); }
  if (G.deaf) return say(500, {}); if (x.unread) return say(404, {});
  a.writeHead(302, { Location: `http://127.0.0.1:${srv.address().port}/file/${x.id}` }); a.end();
});
await new Promise((r) => srv.listen(0, "127.0.0.1", r));
const run = (what, env = {}) => new Promise((done) => { const out = join(dir, "r.json"), c = spawn("python3", [job, what, ...(what === "check" ? [out] : [])], { env: { PATH: process.env.PATH, ACCOUNTS_OUTSIDE_ON: "1", OUTSIDE_TEST_PORT: String(srv.address().port), INBOX_PULL_KEY: PUMP, ARCHIVE_TOKEN: GIT, NO_PROXY: "*", no_proxy: "*", ...env } }); let log = ""; c.stdout.on("data", (d) => log += d); c.stderr.on("data", (d) => log += d); const stop = wait(() => c.kill("SIGKILL"), 20000); c.on("close", (code) => { clearTimeout(stop); let r = null; if (what === "check") try { r = JSON.parse(readFileSync(out)); rmSync(out); } catch {} done({ code, log, r }); }); });
const unzip = (b) => { const f = {}; for (let i = 0; b.readUInt32LE(i) === 0x04034b50;) { const size = b.readUInt32LE(i + 18), nl = b.readUInt16LE(i + 26), at = i + 30 + nl + b.readUInt16LE(i + 28); f[b.subarray(i + 30, i + 30 + nl).toString()] = b.subarray(at, at + size); i = at + size; } return f; };
const day = (ago) => new Date((NOW - ago * 86400) * 1000).toISOString().slice(0, 10), mark = (b, ago = 0) => `read back and compared ${day(ago)} ${b.length} ${sha(b)}`, X = Buffer.from("x"), SEEN = mark(X), reset = (l) => { G.assets = l; if (G.release) G.release.body = "words\n\n<!-- held " + JSON.stringify({ held: l.filter((x) => x.label).map((x) => x.name.slice(0, 25)), lost: {} }) + " -->"; }, names = () => G.assets.map((x) => x.name);

// ---- the site server's side: what the job's key can reach
const m1 = await backup(), ask = (k, method = "GET", key = PUMP) => site.fetch(new Request("https://api.maplefm.gg/store/" + encodeURIComponent(k), { method, headers: { Authorization: "Bearer " + key, "X-Sha1": "0".repeat(40), "Content-Length": "0" } }), siteEnv).then((r) => r.status), V = "accounts-backup/v1/" + m1.id + "/";
ok("the server hands out a finished backup's two kinds of file", (await ask(V + "manifest.json")) === 200 && (await ask(V + "part-0001")) === 200);
ok("only with the key", (await ask(V + "manifest.json", "GET", "x".repeat(40))) === 403);
ok("and never takes one in", (await ask(V + "manifest.json", "PUT")) === 400 && (await ask(V + "part-0001", "PUT")) === 400);
await e.env.DATA.put("accounts-backup/before/" + m1.id + "/manifest.json", "x"); const others = ["accounts-backup/status/last.json", "accounts-backup/before/" + m1.id + "/manifest.json", "accounts-backup/accept/" + m1.id, V + "x", V + "part-1", V + "../../status/last.json", "accounts-backup/v1/x/manifest.json", V + "manifest.json/x", V + "part-0001\n", "other/a"], got = []; for (const k of others) got.push(await ask(k));
ok("nothing else in that folder can be read", got.every((s) => s === 400), got);

const half = "accounts-backup/v1/" + makeId(NOW - 99999) + "/part-0001"; await e.env.DATA.put(half, "x"); ok("nor a part of a run that never finished", (await ask(half)) === 404); B.delete(half);

// ---- the job
let r = await run("copy", { ACCOUNTS_OUTSIDE_ON: "0" }); ok("switched off: asks nobody anything", r.code === 0 && !G.release && /not switched on/.test(r.log), r);
r = await run("check"); ok("nothing stored yet: the check says so", r.r && r.r.ok === false && /no account backup is stored/.test(r.r.detail), r);
G.private = false; r = await run("copy"); ok("a repository that isn't private: refuses, stores nothing", r.code === 1 && !G.posts && !G.release && /not a private/.test(r.log), r); G.private = true;
for (const [t, s, re] of [["hands out more than finished backups", 200, /more than finished backups/], ["gives no clear answer to that", 503, /could not be checked/], ["says \"not there\" where it should say \"not yours\"", 404, /could not be checked/]]) {
  G.wide = s; r = await run("copy"); ok("the server " + t + ": nothing is copied", r.code === 1 && !G.posts && !G.release && re.test(r.log), r); } G.wide = 0;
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
{ const a0 = G.assets; reset([]); G.deaf = true; r = await run("copy"); ok("stored, but it can't be read back: a failure", r.code === 1 && names().length === 1 && /could not be read back/.test(r.log), [r, names()]);
  let c = await run("check"); ok("  and until it is, it doesn't count as a copy", c.r.ok === false, c); r = await run("copy"); ok("  the next day it still doesn't", r.code === 1 && !/already stored/.test(r.log), r); G.deaf = false;
  r = await run("copy"); c = await run("check"); const p1 = G.posts; ok("  once it can be read, it is compared and counts", r.code === 0 && c.r.ok === true && names().length === 1, [r, c]);
  G.assets[0].label = undefined; r = await run("copy"); ok("  whole already: compared again, not sent again", r.code === 0 && G.posts === p1 && !!G.assets[0].label, r);
  G.assets[0].label = undefined; G.assets[0].b = Buffer.from("spoiled"); r = await run("copy"); ok("  spoiled there: replaced", r.code === 0 && G.posts === p1 + 1 && names().length === 1 && G.assets[0].b.length > 1000 && !!G.assets[0].label, [r, names()]);
  G.assets[0].label = undefined; G.nolabel = true; r = await run("copy"); ok("  can't be marked: a failure", r.code === 1 && /could not be marked/.test(r.log), r); G.nolabel = false; reset(a0); }
r = await run("copy", { INBOX_PULL_KEY: "x".repeat(40) }); ok("the server's key refused: said, without the key", r.code === 1 && /could not be read \(status 403\)/.test(r.log) && !r.log.includes("xxxx"), r);
r = await run("check", { ARCHIVE_TOKEN: "x".repeat(40) }); ok("the archive's token refused: a failure, not silence", r.r && r.r.ok === false && /did not answer/.test(r.r.detail) && !r.log.includes("xxxx"), r);

// ---- an incomplete backup is stored as what it is, and never thins anything out
clock.t += 6 * 3600; e.env.ACCOUNTS.bad = new Set(["acct:" + A(3)]); const m3 = await backup(); for (let i = 0; i < 47; i++) G.assets.push({ id: G.next++, name: makeId(NOW - (i < 7 ? 15 + i : 33 + i) * 86400) + ".ok.zip", b: Buffer.from("x"), state: "uploaded", label: SEEN });
G.dels = 0; r = await run("copy"); ok("an incomplete backup: stored under that name, nothing thinned out", r.code === 0 && m3.state === "incomplete" && names().includes(m3.id + ".incomplete.zip") && G.dels === 0, [r, G.dels]);
{ const keepAll = G.assets; reset(keepAll.filter((x) => x.name.includes(".incomplete."))); r = await run("check"); ok("  it alone is not enough for the check", r.r.ok === false && /no complete/.test(r.r.detail), r); r = await run("copy"); ok("  and the newest complete one is stored next to it", names().includes(m2.id + ".ok.zip"), names()); reset(keepAll); }
e.env.ACCOUNTS.bad = null; clock.t += 6 * 3600; const m4 = await backup(), ids = [...names().map((x) => x.slice(0, 25)), m4.id], due = () => toDelete(ids, Math.floor(Date.now() / 1000)); G.dels = 0; r = await run("copy");
ok("after a complete one, old ones go, five a run at most", r.code === 0 && G.dels === 5 && due().length > 5, [G.dels, due().length]); for (let i = 0; i < 12; i++) { clock.t += 6 * 3600; ids.push((await backup()).id); await run("copy"); } const gone = due();
ok("  in the end exactly those the backup's own rule drops", gone.every((i) => !names().some((x) => x.startsWith(i))) && ids.filter((i) => !gone.includes(i)).every((i) => names().some((x) => x.startsWith(i))), names().length);
G.moved = true; const p0 = G.posts; r = await run("copy"); ok("the archive was renamed and the name leads elsewhere: stops, stores nothing there", r.code === 1 && G.posts === p0 && !G.followed && /did not answer \(status 301\)/.test(r.log), r); G.moved = false;
G.refuse = "DELETE assets"; r = await run("copy"); ok("a refused clean-up costs nothing", r.code === 0, r); G.refuse = "";
const one = (h, x = {}) => ({ id: G.next++, name: makeId(NOW - h * 3600) + ".ok.zip", b: X, state: "uploaded", label: SEEN, ...x }), look = async (l) => { reset(l); return (await run("check")).r; };
r = await look([one(61)]); ok("61 hours old, one missed day at worst: quiet", r.ok === true, r); r = await look([one(65)]); ok("65 hours old: two missed days are reported", r.ok === false && /65 hours old/.test(r.detail), r);

// ---- stored well, and then something happens to it
r = await look([one(3), one(30, { b: Buffer.from("xy") })]); ok("a file of another size than was stored: doesn't count (alone)", (await look([one(3, { b: Buffer.from("xy") })])).ok === false);
r = await look([one(3, { digest: "sha256:" + "0".repeat(64) })]); ok("GitHub's own fingerprint of it changed: doesn't count", r.ok === false, r); r = await look([one(3, { digest: "sha256:" + sha(X) })]); ok("  the right one does", r.ok === true, r);
r = await look([one(-9000), one(3)]); ok("dated in the future: said", r.ok === false && /future/.test(r.detail), r);
r = await look([one(3), one(700, { label: mark(X, 22) })]); ok("not read again for 22 days: said", r.ok === false && /no longer read again/.test(r.detail), r);
G.private = false; r = await look([one(3)]); ok("the archive became public: said", r.ok === false && /not a private/.test(r.detail), r); G.private = true;
G.hang = true; { const t0 = Date.now(); r = await look([one(3)]); ok("GitHub takes the question and never answers: ends in time, marked as no answer", !!r && r.ok === false && r.busy === true && Date.now() - t0 < 9000, [r, Date.now() - t0]); } G.hang = false;
r = await run("check", { ARCHIVE_TOKEN: "x".repeat(40) }); ok("a refused token is an answer", r.r.ok === false && r.r.busy === false, r);
{ reset([]); B.clear(); clock.t = NOW - 20 * 3600; await backup(); await run("copy"); clock.t += 6 * 3600; await backup(); await run("copy"); clock.t += 6 * 3600; await backup(); r = await run("copy"); const three = names(), c0 = await run("check"); ok("three stored, all well", three.length === 3 && c0.r.ok === true && r.code === 0, [three, c0]);
  const mid = G.assets[1], good = mid.b; mid.b = Buffer.from(good); mid.b[good.length >> 1] ^= 1; r = await run("copy"); ok("one byte of an older one flips, same size: the daily run finds it and brings it back", r.code === 0 && /damaged since/.test(r.log) && /brought back/.test(r.log) && names().length === 3 && G.assets.some((x) => x.name === three[1] && x.b.equals(good)) && (await run("check")).r.ok === true, [r, names(), (await run("check")).r]);
  const last = G.assets.find((x) => x.name === three[2]), lb = last.b; last.b = Buffer.from(lb); last.b[lb.length - 30] ^= 1; r = await run("copy"); ok("  the newest one too", r.code === 0 && names().length === 3 && G.assets.find((x) => x.name === three[2]).b.equals(lb), [r, names()]);
  G.assets = G.assets.filter((x) => x.name !== three[0]); r = await run("check"); ok("an older one disappears: the check says so", r.r.ok === false && /1 stored .* damaged or gone/.test(r.r.detail), r); r = await run("copy"); ok("  the daily run brings it back from Cloudflare", r.code === 0 && names().length === 3 && (await run("check")).r.ok === true, [r, names()]);
  const V0 = "accounts-backup/v1/" + three[0].slice(0, 25), saved = [...B].filter(([k]) => k.startsWith(V0)); saved.forEach(([k]) => B.delete(k)); G.assets = G.assets.filter((x) => x.name !== three[0]);
  r = await run("copy"); let c = await run("check"); ok("  no longer at Cloudflare either: lost, said by both", r.code === 1 && /lost/.test(r.log) && c.r.ok === false && /lost for good/.test(c.r.detail), [r, c]);
  G.release.body = G.release.body.replace(/("lost": \{"[^"]+": )\d+/, (_, x) => x + (NOW - 4 * 86400)); c = await run("check"); r = await run("copy"); ok("  for three days, then it is quiet again", c.r.ok === true && r.code === 0 && !/"lost": \{"/.test(G.release.body), [c, r, G.release.body]);
  G.noindex = true; r = await run("copy"); ok("the list of what is stored can't be written: a failure", r.code === 1 && /list of stored copies could not be written/.test(r.log), r); G.noindex = false;
  G.deaf = true; r = await run("copy"); ok("nothing can be read again: a failure, and nothing is called damaged", r.code === 1 && /could not be read again/.test(r.log) && !G.assets.some((x) => x.label === "DAMAGED"), r); G.deaf = false;
  { const a = G.assets.find((x) => x.name === three[1]), g0 = a.b; a.b = Buffer.from(g0); a.b[g0.length >> 1] ^= 1; G.nomark = true; r = await run("copy"); ok("damaged, and GitHub refuses the mark: a failure, and it is brought back all the same", r.code === 1 && /could not be marked as damaged/.test(r.log) && G.assets.find((x) => x.name === three[1]).b.equals(g0), r); G.nomark = false; }
  { const a = G.assets.find((x) => x.name === three[2]); a.unread = true; r = await run("copy"); ok("listed, but its contents are not there: the daily run fails", r.code === 1 && /could not be read again/.test(r.log), r); a.unread = false; }
  { const b0 = G.release.body, a0 = G.assets; G.release.body = "words"; G.assets = a0.filter((x) => x.name !== three[1]); c = await run("check"); ok("the list is gone from the release's text: the check says so", c.r.ok === false && /list of .* is missing/.test(c.r.detail), c);
    r = await run("copy"); c = await run("check"); ok("  the daily run fails once and writes a new one", r.code === 1 && /list of what must be stored was missing/.test(r.log) && c.r.ok === true, [r, c]); G.release.body = b0; G.assets = a0; }
  reset([one(1), ...[...Array(9)].map((_, i) => one(24 * i + 200, { label: mark(X, 9) }))]); G.assets[0].b = Buffer.from("y"); r = await run("copy"); ok("the newest is read again every day, however many wait", /damaged since/.test(r.log), r);
  reset([...Array(20)].map((_, i) => one(24 * i + 200, { label: mark(X, 9) }))); await run("copy"); const fresh = G.assets.filter((x) => x.label.includes(day(0))).length; for (let i = 0; i < 4; i++) await run("copy"); ok("every stored one is read again within a week or so, a few a day", fresh > 5 && fresh < 11 && G.assets.every((x) => x.label.includes(day(0))), [fresh, G.assets.filter((x) => !x.label.includes(day(0))).length]); }
// 100 days, each week's first copy incomplete: what stays for an old week is a complete one
{ reset([]); const state = new Map(); for (let d = 100, w0 = null; d > 0; d--) { const t = NOW - d * 86400, w = Math.floor((t / 86400 + 3) / 7), i = makeId(t); state.set(i, w === w0 ? "ok" : "incomplete"); w0 = w; G.assets.push({ id: G.next++, name: i + "." + state.get(i) + ".zip", b: Buffer.from("x"), state: "uploaded", label: SEEN }); }
  for (let i = 0; i < 16; i++) { clock.t += 6 * 3600; await backup(); await run("copy"); } const wk = (x) => Math.floor((idTime(x.slice(0, 25)) / 86400 + 3) / 7), old = names().filter((x) => state.has(x.slice(0, 25)) && Date.parse(x.replace(/^(....)(..)(..)T.*/, "$1-$2-$3")) < (NOW - 33 * 86400) * 1000), all = [...state.keys()], want = all.filter((i) => !toDelete(all, NOW, (y) => state.get(y) === "ok").includes(i));
  ok("an old week is kept by a complete copy, though it began with an incomplete one", old.length >= 8 && old.length <= 11 && old.every((x) => /\.ok\.zip$/.test(x) || !all.some((i) => state.get(i) === "ok" && wk(i) === wk(x))) && old.filter((x) => /\.ok\.zip$/.test(x)).length >= 8 && want.filter((i) => old.some((x) => x.startsWith(i))).length === old.length, old); }
srv.close(); rmSync(dir, { recursive: true, force: true });
console.log("\n" + n + " checks, " + bad + " failed"); process.exit(bad ? 1 : 0);

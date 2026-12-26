// The sealed spare copy of INBOX_KEY (tools/keycopy/), offline, with made-up keys only.  Run: node tests/key-copy.mjs
import { createHmac, createCipheriv, randomBytes, createHash } from "node:crypto";
import { gzipSync } from "node:zlib";
import { generateKeyPairSync } from "node:crypto";
import { spawnSync } from "node:child_process";
import { readFileSync, writeFileSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { makeRecoveryKey, fingerprint } from "../worker-backup/src/seal.js";
import { RECOVERY_PUBLIC_KEY } from "../worker-backup/src/key.js";
import { sealKey, openSealed, openStored, sampleOpens, findKey, checkSealed } from "../tools/keycopy/keycopy.mjs";
import { run, bucket, repo, plain } from "../tools/keycopy/seal-job.mjs";
import { signingKey, recoveryKey, whichKeys, modulus } from "../tools/keycopy/owner-keys.mjs";
let bad = 0, n = 0; const ok = (what, x, seen) => { n++; if (x) return console.log("  ok " + what); bad++; console.log("FAIL " + what + (seen === undefined ? "" : "  saw: " + JSON.stringify(seen).slice(0, 200))); };
const throws = async (fn) => { try { await fn(); return ""; } catch (e) { return e.message; } }, td = new TextDecoder(), te = new TextEncoder();
const KEY = "made-up=Key:1/" + randomBytes(24).toString("base64"), OTHER = "made-up-other-" + randomBytes(12).toString("hex"), owner = await makeRecoveryKey(), stranger = await makeRecoveryKey();
const stored = (key, magic, label, aad, text) => { const iv = randomBytes(12), c = createCipheriv("aes-256-gcm", createHmac("sha256", key).update(label).digest(), iv); c.setAAD(Buffer.from(aad)); return new Uint8Array(Buffer.concat([Buffer.from(magic), iv, c.update(gzipSync(text)), c.final(), c.getAuthTag()])); };
const D = "2026-12-01", scan = (k = KEY) => stored(k, "CFMS1", "clubfm-sightings-v1", D, "head\nrow 1\n"), stream = (k = KEY) => stored(k, "CFMT1", "clubfm-stream-sightings-v1", D, "head\nrow 1\nrow 2\n");
const SK = `archive/sightings/${D}.v1-0123456789.jsonl.gz.enc`, TK = `archive/streams/${D}.v2-0123456789.jsonl.gz.enc`, raw = { name: "2026-12-11.part00.jsonl.gz.enc", blob: stored(KEY, "CFMP1", "clubfm-raw-posts-preserve-v1", "2026-12-11:0", "a\nb\n") };

// ---- opening stored copies
ok("a scan, a stream and a raw-post copy open with the key", (await openStored(KEY, SK, scan())).length === 2 && (await openStored(KEY, TK, stream())).length === 3 && (await sampleOpens(KEY, raw)) === 2);
ok("another key opens none", (await sampleOpens(OTHER, raw)) === 0 && (await throws(() => openStored(OTHER, SK, scan()))) === "does_not_open");
ok("a copy under another day's name does not open", (await throws(() => openStored(KEY, SK.replace("12-01", "12-02"), scan()))) === "does_not_open");
const cut = scan().slice(0, -3); ok("a cut copy does not open", (await throws(() => openStored(KEY, SK, cut))) === "does_not_open");

// ---- finding a key in a file somebody kept
for (const [what, text] of [["alone", KEY], ["with a line end", KEY + "\r\n"], ["after INBOX_KEY=", "A=1\nINBOX_KEY=" + KEY + "\nB=2"], ["after a colon, in quotes", `{\n "INBOX_KEY": "${KEY}",\n}`], ["in a sentence", "the key is " + KEY + " keep it"]]) ok("a kept key is found: " + what, (await findKey(text, raw)) === KEY);
ok("a file without it says no", (await findKey("INBOX_KEY=" + OTHER + "\nnotes " + KEY.slice(0, -1), raw)) === null);
const nl = { ...raw, blob: stored(KEY + "\n", "CFMP1", "clubfm-raw-posts-preserve-v1", "2026-12-11:0", "a\n") }; ok("a key stored in GitHub with a line end after it is still recognized", (await findKey(KEY, nl)) === KEY + "\n");

// ---- the sealed copy
const f = await sealKey(KEY, [owner.pub], { made: "2026-12-22T00:00:00Z" });
ok("the recovery key opens it and gives the exact key back", (await openSealed(f, owner.key)) === KEY && (await openSealed(await sealKey(KEY + "\n", [owner.pub], { made: "x" }), owner.key)) === KEY + "\n");
ok("another recovery key does not", (await throws(() => openSealed(f, stranger.key))) === "other_recovery_key" && (await throws(() => openSealed({ ...f, locks: [{ ...f.locks[0], to: stranger.pub && "0000000000000000" }] }, owner.key))) === "other_recovery_key");
const tam = structuredClone(f), ct = tam.locks[0].ct; tam.locks[0].ct = ct.slice(0, 50) + (ct[50] === "A" ? "B" : "A") + ct.slice(51); ok("one changed character: refused", (await throws(() => openSealed(tam, owner.key))) !== "");
ok("a cut file: refused", (await throws(() => checkSealed({ ...f, locks: [{ ...f.locks[0], ct: ct.slice(0, -8) }] }))) === "key_copy_damaged");
const hides = (text, key) => { const h = (a) => ["hex", "base64", "base64url"].map((e) => createHash(a).update(key).digest(e)); return ![key, key.slice(0, 10), key.slice(-10), Buffer.from(key).toString("base64").slice(0, 16), Buffer.from(key).toString("hex").slice(0, 20), ...["sha256", "sha1", "md5"].flatMap(h), ...["clubfm-sightings-v1", "clubfm-stream-sightings-v1", "clubfm-raw-posts-preserve-v1", "clubfm-sales-ledger-salt-v1"].flatMap((l) => ["hex", "base64", "base64url"].map((e) => createHmac("sha256", key).update(l).digest(e)))].some((x) => text.includes(x)); };
ok("the file holds no part, hash or derived value of the key", hides(JSON.stringify(f), KEY));
ok("nor its length", JSON.stringify(f).length === JSON.stringify(await sealKey("short1", [owner.pub], { made: "2026-12-22T00:00:00Z" })).length);

// ---- the job
const rig = (o = {}) => { const mk = (m) => ({ m, puts: 0, async get(k) { return m.get(k) || null; }, async put(k, u) { this.puts++; if (o.fail === k.split("/")[0]) throw new Error("secret text " + KEY); m.set(k, o.damage ? u.slice(0, -1) : u); } });
  const N = "2026-12-20", old = D, at = (dir, day) => `archive/${dir}/${day}.v1-0123456789.jsonl.gz.enc`, L = { sightings: ["CFMS1", "clubfm-sightings-v1"], streams: ["CFMT1", "clubfm-stream-sightings-v1"] };
  const files = []; for (const dir of ["sightings", "streams"]) { const ix = {}; for (const day of [N, "2026-12-10", old]) { const k = (o.keys || {})[dir + (day === N ? " new" : day === old ? " old" : "")] || o.stored || KEY; files.push([at(dir, day), stored(k, ...L[dir], day, "head\nrow 1\n")]); ix[day] = { key: at(dir, day), sha1: "x", bytes: 1 }; } files.push([`archive/${dir}/index.json`, te.encode(JSON.stringify(ix))]); }
  const store = mk(new Map(files)), archive = mk(new Map()), logs = []; if (o.gone) store.m.delete(at("sightings", N));
  return { store, archive, logs, go: () => run({ key: "key" in o ? o.key : KEY, pub: owner.pub, store, archive, now: 1798000000000, log: (x) => logs.push(x) }) }; };
let r = rig(); const before = new Map([...r.store.m].map(([k, v]) => [k, Buffer.from(v).toString("hex")])), res = await r.go().catch((e) => ({ err: e.message }));
ok("the job seals and stores", !res.err, res.err); if (res.err) process.exit(1);
const at = "archive/keys/" + res.name;
ok("it stores one new file in both places, the same bytes", r.store.puts === 1 && r.archive.puts === 1 && Buffer.compare(r.store.m.get(at), r.archive.m.get("keys/" + res.name)) === 0);
ok("nothing that was there changed", [...before].every(([k, v]) => Buffer.from(r.store.m.get(k)).toString("hex") === v) && r.store.m.size === before.size + 1);
const kept = JSON.parse(td.decode(r.store.m.get(at))); ok("the stored file opens with the owner's recovery key", (await openSealed(kept, owner.key)) === KEY);
ok("the log and the file name the days tried", r.logs.filter((x) => /opens the stored/.test(x)).length === 4 && kept.tested.join() === "scan copy 2026-12-20,scan copy 2026-12-01,stream copy 2026-12-20,stream copy 2026-12-01", kept.tested);
ok("only the owner's lock is in it, not the run's throwaway one", kept.locks.length === 1 && kept.locks[0].to === (await fingerprint(owner.pub)), kept.locks.length);
ok("the log and the stored file show nothing of the key", hides(r.logs.join("\n") + td.decode(r.store.m.get(at)), KEY));
const again = await throws(r.go); ok("a second run adds a file and replaces none", again === "" && r.store.m.size === before.size + 2 && r.archive.m.size === 2);
const stops = async (what, o, want) => { const x = rig(o), m = await throws(x.go); ok(what, m.includes(want) && x.store.puts + x.archive.puts === (o.puts || 0) && hides(m + x.logs.join(), KEY), [m, x.store.puts, x.archive.puts]); };
await stops("no key: stops, nothing stored", { key: "" }, "not set");
await stops("a key that doesn't open the stored scans is never sealed", { stored: OTHER }, "does not open the stored scan copy");
await stops("nor one that opens the old scans but not the newest", { keys: { "sightings new": OTHER } }, "scan copy of 2026-12-20");
await stops("nor one that opens the newest scans but not the oldest", { keys: { "sightings old": OTHER } }, "scan copy of 2026-12-01");
await stops("nor one that opens the scans but not the newest streams", { keys: { "streams new": OTHER } }, "stream copy of 2026-12-20");
await stops("no copy to test on: stops", { gone: true }, "missing");
await stops("a store that fails: stops, and its message is not passed on", { fail: "archive", puts: 1 }, "storing it in the private bucket failed");
await stops("a copy that doesn't read back whole: said", { damage: true, puts: 1 }, "did not read back whole");
ok("the real job locks to the same key as the backups, and to no other", (await fingerprint(RECOVERY_PUBLIC_KEY)) === "bd2fdb590a0107fe");
const src = readFileSync(new URL("../tools/keycopy/seal-job.mjs", import.meta.url), "utf8"); ok("the job never deletes, forces or lists other secrets", !/DELETE|force|PATCH/.test(src) && [...src.matchAll(/e\.([A-Z_]+)/g)].every((m) => ["INBOX_KEY", "INBOX_PULL_KEY", "ARCHIVE_TOKEN"].includes(m[1])));

// ---- the two real writers, against a made-up network
const calls = [], net = (answers) => async (url, o = {}) => { calls.push([o.method || "GET", url, o.body]); const a = answers.shift(); return new Response(a[1] === undefined ? null : typeof a[1] === "string" || a[1] instanceof Uint8Array ? a[1] : JSON.stringify(a[1]), { status: a[0] }); };
const b = bucket("t", net([[404], [200, "{}"]])); ok("the bucket: a missing file is missing, a stored one carries its hash", (await b.get("archive/keys/a.json")) === null && (await b.put("archive/keys/a.json", te.encode("x"))) === undefined && calls[1][1] === "https://api.maplefm.gg/store/archive/keys/a.json");
ok("the bucket: a refusal is a failure, never 'missing'", (await throws(() => bucket("t", net([[403]])).get("a"))) === "get");
calls.length = 0; await repo("t", net([[404], [201, { sha: "T" }], [201, { sha: "C" }], [201, {}]])).put("keys/a.json", te.encode("x"));
ok("the archive: the first file starts a branch of its own", calls.map((c) => c[0]).join() === "GET,POST,POST,POST" && JSON.parse(calls[3][2]).ref === "refs/heads/key-copy" && !calls.some((c) => /live|main/.test(c[1] + c[2])));
calls.length = 0; await repo("t", net([[200, {}], [201, {}]])).put("keys/b.json", te.encode("x")); ok("the archive: later files are added to that branch", calls[1][0] === "PUT" && JSON.parse(calls[1][2]).branch === "key-copy" && !JSON.parse(calls[1][2]).sha);

// ---- the whole program as GitHub starts it, against a made-up network: what it prints and what it sends
{
  const dir = mkdtempSync(join(tmpdir(), "kj-")), N = "2026-12-20", ix = {}, files = {}, TOKENS = ["made-up-pull-token-123", "made-up-archive-token-456"];
  for (const [d, m, l] of [["sightings", "CFMS1", "clubfm-sightings-v1"], ["streams", "CFMT1", "clubfm-stream-sightings-v1"]]) { ix[d] = {}; for (const day of [D, N]) { const k = `archive/${d}/${day}.v1-0123456789.jsonl.gz.enc`; ix[d][day] = { key: k, sha1: "x" }; files[k] = Buffer.from(stored(KEY, m, l, day, "a\n")).toString("base64"); } files[`archive/${d}/index.json`] = Buffer.from(JSON.stringify(ix[d])).toString("base64"); }
  writeFileSync(join(dir, "net.mjs"), `import { readFileSync, writeFileSync } from "node:fs"; const F = JSON.parse(readFileSync(process.env.FAKE + "/files.json")), sent = [], gh = {}; let ref = false;
globalThis.fetch = async (u, o = {}) => { const m = o.method || "GET", b = o.body === undefined ? null : typeof o.body === "string" ? o.body : Buffer.from(o.body).toString("utf8"); if (o.redirect !== "error") throw new Error("may be sent on"); sent.push([m, u, b]); writeFileSync(process.env.FAKE + "/sent.json", JSON.stringify(sent)); const R = (s, x) => new Response(x === undefined ? null : x, { status: s });
  if (process.env.BREAK) throw new Error("broken " + process.env.INBOX_KEY);
  if (u.startsWith("https://api.maplefm.gg/store/")) { const k = u.slice(29); if (m === "PUT") { F[k] = Buffer.from(o.body).toString("base64"); return R(200, "{}"); } return F[k] ? R(200, Buffer.from(F[k], "base64")) : R(404); }
  const p = u.replace("https://api.github.com/repos/maplefm/clubfm-archive/", ""); if (p === "git/ref/heads/key-copy") return ref ? R(200, "{}") : R(404);
  if (p === "git/trees") { const t = JSON.parse(b).tree[0]; gh[t.path] = t.content; return R(201, '{"sha":"T"}'); } if (p === "git/commits") return R(201, '{"sha":"C"}'); if (p === "git/refs") { ref = true; return R(201, "{}"); }
  const c = /^contents\\/(.*)\\?ref=key-copy$/.exec(p); return c && ref && gh[c[1]] ? R(200, gh[c[1]]) : R(404); };`);
  writeFileSync(join(dir, "files.json"), JSON.stringify(files));
  const start = (o = {}) => spawnSync(process.execPath, ["--import", join(dir, "net.mjs"), fileURLToPath(new URL("../tools/keycopy/seal-job.mjs", import.meta.url))], { env: { PATH: process.env.PATH, FAKE: dir, INBOX_KEY: KEY, INBOX_PULL_KEY: TOKENS[0], ARCHIVE_TOKEN: TOKENS[1], ...o }, encoding: "utf8" });
  const j = start(), out = j.stdout + j.stderr, sent = JSON.parse(readFileSync(join(dir, "sent.json"), "utf8")), clean = (t) => hides(t, KEY) && !TOKENS.some((x) => t.includes(x));
  ok("the whole program runs, and ends well", j.status === 0 && /^done\. /m.test(out) && (out.match(/opens the stored/g) || []).length === 4 && (out.match(/stored and read back/g) || []).length === 2, out);
  ok("nothing it prints holds a key, a token or a held-back line", clean(out) && !out.includes("held back"), "(not shown)");
  ok("no address may pass its request on to another (made-up network refuses otherwise)", sent.length >= 10, sent.length);
  ok("nothing it sends holds the key: addresses, bodies and all", hides(JSON.stringify(sent), KEY) && !TOKENS.some((x) => JSON.stringify(sent).includes(x)));
  const got = [sent.find((x) => x[0] === "PUT")[2], JSON.parse(sent.find((x) => x[1].endsWith("git/trees"))[2]).tree[0].content]; ok("both places got the same file, with one lock: the owner's", got[0] === got[1] && JSON.parse(got[0]).locks.map((l) => l.to).join() === "bd2fdb590a0107fe");
  ok("it writes one new file in each place and nothing else", sent.filter((x) => x[0] !== "GET").map((x) => x[0] + " " + x[1].replace(/inbox-key.*/, "")).join() === "PUT https://api.maplefm.gg/store/archive/keys/," + ["trees", "commits", "refs"].map((x) => "POST https://api.github.com/repos/maplefm/clubfm-archive/git/" + x).join());
  const w = start({ BREAK: "1" }), wo = w.stdout + w.stderr; ok("a network error that carries the key in its message: only fixed words", w.status === 1 && wo.trim() === "stopped: opening a stored scan copy failed", wo.length);
  rmSync(dir, { recursive: true, force: true });
}
ok("a line of any other shape is held back", plain("the key is " + KEY) === "(a line was held back)" && plain("INBOX_KEY opens the stored scan copy of 2026-12-20 " + KEY) === "(a line was held back)" && plain("INBOX_KEY opens the stored scan copy of 2026-12-20\n" + KEY) === "(a line was held back)");
const wf = readFileSync(new URL("../.github/workflows/key-copy.yml", import.meta.url), "utf8"), cond = (/^ {4}if: (.*)$/m.exec(wf) || [])[1] || "";
ok("the job starts by hand only, on main, by the owner, once, at the reviewed commit", ["github.ref == 'refs/heads/main'", "github.actor == github.repository_owner", "github.triggering_actor == github.repository_owner", "github.run_attempt == 1", "inputs.confirm == 'seal a spare copy'", "inputs.commit == github.sha"].every((x) => cond.includes(x)) && !cond.includes("||") && !/^ {2}(push|pull_request|schedule|workflow_run|workflow_call|repository_dispatch)/m.test(wf));
ok("it has no rights on this repository and runs nobody else's code", /^permissions: \{\}$/m.test(wf) && !/uses:/.test(wf) && !/upload|artifact/i.test(wf) && (wf.match(/secrets\.INBOX_KEY/g) || []).length === 1);

// ---- which of the owner's three keys is in a text (tools/keycopy/owner-keys.mjs)
const rsa = () => generateKeyPairSync("rsa", { modulusLength: 2048 }).privateKey, mine = rsa(), pem = (k, type, o = {}) => k.export({ type, format: "pem", ...o }), rn = mine.export({ format: "jwk" }).n;
ok("the signing key is known in both file kinds, also with its line ends lost", (await signingKey(pem(mine, "pkcs8"), rn)) === "right" && (await signingKey(pem(mine, "pkcs1"), rn)) === "right" && (await signingKey(pem(mine, "pkcs8").replace(/\n/g, ""), rn)) === "right");
ok("another signing key, a cut one, a locked one, none", [await signingKey(pem(rsa(), "pkcs8"), rn), await signingKey(pem(mine, "pkcs8").slice(0, 400), rn), await signingKey(pem(mine, "pkcs8", { cipher: "aes-256-cbc", passphrase: "x" }), rn), await signingKey("notes", rn)].join() === "other,part,locked,");
ok("the recovery key is known, also over two lines", (await recoveryKey("kept:\n" + owner.key.slice(0, 50) + "\r\n  " + owner.key.slice(50) + "\n", owner.pub)) === "right");
const typo = owner.key.slice(0, 20) + (owner.key[20] === "A" ? "B" : "A") + owner.key.slice(21); ok("another recovery key, one wrong character, a cut one, none", [await recoveryKey(stranger.key, owner.pub), await recoveryKey(typo, owner.pub), await recoveryKey(owner.key.slice(0, 60), owner.pub), await recoveryKey(owner.pub, owner.pub)].join() === "other,other,part,");
const three = await whichKeys("INBOX_KEY=" + KEY + "\n" + pem(mine, "pkcs8") + owner.key + "\n", { sample: raw, pub: owner.pub, n: rn }); ok("one file with all three", three.backup === "right" && three.signing === "right" && three.recovery === "right" && three.key === KEY);
{ // the public half the page uses is the one that accepts the release on the site today
  const v = JSON.parse(readFileSync(new URL("../download/version.json", import.meta.url), "utf8")), n2 = modulus(readFileSync(new URL("../download/source/launcher.py", import.meta.url), "utf8")), A = { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" };
  ok("the page's signing check is against the key of the published release", await crypto.subtle.verify(A, await crypto.subtle.importKey("jwk", { kty: "RSA", n: n2, e: "AQAB" }, A, false, ["verify"]), Buffer.from(v.sig, "hex"), te.encode(v.version + "|" + v.sha256 + "|" + JSON.stringify(v.pip || []))));
}
console.log(bad ? `${bad} of ${n} failed` : `all ${n} checks passed`); process.exit(bad ? 1 : 0);

// worker/src/dm.js: what the bot says became of a direct message is what Discord said (Dec 22 2026). No network.
// Run: node tests/dm.mjs            DM=<file> checks another copy
import fs from "node:fs"; import path from "node:path"; import { fileURLToPath, pathToFileURL } from "node:url"; import { spawnSync } from "node:child_process";
const SRC = path.join(path.dirname(fileURLToPath(import.meta.url)), "../worker/src/dm.js"), { dmSend } = await import(pathToFileURL(process.env.DM || SRC).href);
let fails = 0; const ok = (n, c, x) => { console.log((c ? "ok   " : "FAIL ") + n + (c ? "" : " | " + JSON.stringify(x))); if (!c) fails++; };
const M = { embeds: [{ title: "Made up" }] };
async function run(answers, opts, body, open) {
  const kv = {}, log = [], waits = []; let i = 0;
  const env = { DISCORD_BOT_TOKEN: "x", ACCOUNTS: { get: async (k) => kv[k] || null, put: async (k, v, o) => { kv[k] = v; kv.ttl = o.expirationTtl; } } };
  const say = (a) => { if (!a) throw new Error("no answer"); const [status, j, h] = a; return { status, headers: { get: (k) => (h || {})[k] || null }, json: async () => { if (!j) throw new Error("not json"); return j; } }; };
  globalThis.fetch = async (url, init) => { if (url.endsWith("/users/@me/channels")) { log.push("open"); return say(open === undefined ? [200, { id: "c1" }] : open); }
    log.push(init); return say(answers[Math.min(i++, answers.length - 1)]); };
  const go = () => dmSend(env, "1", body || M, Object.assign({ sleep: async (s) => { waits.push(s); } }, opts)); const r = await go();
  return { r, kv, waits, get sends() { return log.filter((x) => x !== "open"); }, get opens() { return log.filter((x) => x === "open").length; }, go };
}
const K = { key: "k1", rest: true }, yes = [200, { id: "m9" }]; let x;
x = await run([yes], K); ok("taken: sent, with the message's id", x.r.status === "sent" && x.r.id === "m9" && x.sends.length === 1, x.r);
const b1 = JSON.parse(x.sends[0].body); ok("under a nonce Discord checks, short enough", b1.enforce_nonce === true && b1.nonce.length <= 25 && b1.embeds.length === 1, b1);
x = await run([yes], { key: "k2" }); ok("another message, another nonce", JSON.parse(x.sends[0].body).nonce !== b1.nonce);
for (const [name, a] of [["no answer", null], ["Discord failing", [503, null]]]) {
  x = await run([a], K); ok(name + ": tried once more under the same nonce, then unclear", x.r.status === "unclear" && x.sends.length === 2 && x.sends[0].body === x.sends[1].body, [x.r, x.sends.length]);
  x = await run([a, yes], K); ok(name + ", then taken: sent", x.r.status === "sent", x.r);
  x = await run([a], {}); ok(name + ", no key: never tried twice", x.r.status === "unclear" && x.sends.length === 1, [x.r, x.sends.length]);
  x = await run([yes], K, M, a); ok(name + " before anything was sent: later", x.r.status === "later" && !x.sends.length, x.r);
}
x = await run([null, [429, { retry_after: 60 }]], K); ok("unclear, then limited: still unclear", x.r.status === "unclear", x.r);
x = await run([[429, { retry_after: 2 }], yes], K); ok("a short limit is waited for", x.r.status === "sent" && x.waits[0] === 2, [x.r, x.waits]);
x = await run([[429, { retry_after: 300, global: true }]], K); ok("a long one isn't: later, and it says the limit is on everything", x.r.status === "later" && x.r.limited && x.r.all && x.sends.length === 1 && !x.waits.length, x);
x = await run([[429, null, { "retry-after": "2" }], [429, { retry_after: 2 }]], K); ok("limited twice: later, for this person only", x.r.status === "later" && !x.r.all && x.sends.length === 2, x.r);
x = await run([[403, { code: 50007 }]], K); ok("takes no messages: closed, and left alone for a day", x.r.status === "closed" && x.kv["dm-off:1"] && x.kv.ttl === 86400, x.r);
await x.go(); ok("nobody knocks again", x.sends.length === 1 && x.opens === 1, x.sends.length);
x = await run([[403, { code: 50007 }]], { key: "k" }); await x.go(); ok("without rest, every message is tried", x.sends.length === 2 && !x.kv["dm-off:1"], x.sends.length);
x = await run([yes], K, M, [400, { code: 50033 }]); ok("no such person: closed", x.r.status === "closed" && !x.sends.length, x.r);
x = await run([[400, { code: 50006 }]], K); ok("a message Discord won't take: refused, and the person isn't marked closed", x.r.status === "refused" && !x.kv["dm-off:1"], x.r);
x = await run([[403, { code: 20026 }]], K); ok("the bot itself restricted: refused, nobody marked closed", x.r.status === "refused" && !x.kv["dm-off:1"], x.r);
const f = new FormData(); f.append("payload_json", "{}"); x = await run([null], K, f); ok("a picture is passed on as it is, and never tried twice", x.sends[0].body === f && !x.sends[0].headers["Content-Type"] && x.sends.length === 1 && x.r.status === "unclear", x.r);
if (!process.env.DM) {
  const src = fs.readFileSync(SRC, "utf8"), plant = (name, a, b, want) => {
    const p = path.join(path.dirname(SRC), "planted-dm-" + process.pid + ".mjs"), bad = src.replace(a, b); fs.writeFileSync(p, bad);
    try { const o = spawnSync(process.execPath, [fileURLToPath(import.meta.url)], { env: { ...process.env, DM: p }, encoding: "utf8" }).stdout; ok("planted: " + name, bad !== src && o.split("\n").some((l) => l.startsWith("FAIL") && l.includes(want)) && /FAILED\s*$/.test(o), o.slice(-300)); } finally { fs.unlinkSync(p); } };
  plant("any answer counts as sent", "r.code >= 200 && r.code < 300", "r.code >= 200", "refused");
  plant("no nonce", ", enforce_nonce: true", "", "under a nonce");
  plant("tried again with no nonce", "if (i || !safe)", "if (i)", "never tried twice");
  plant("one refused message closes the person", "CLOSED.includes(r.j.code) ||", "r.code < 500 ||", "isn't marked closed");
  plant("waits out a long limit", "out.wait > WAIT_MAX", "false", "a long one isn't");
}
console.log(fails ? "FAILED" : "all passed"); process.exit(fails ? 1 : 0);

// Members' bundle (/data/live) carries no scanner install tag (owner's Cycle 8 item 8, Dec 21 2026). The archive's
// inbox.json, inbox-zenith.json and the fast lane mark each document with "inbox": the first 4 hex of the hashed
// scanner id (the install tag), or "fast-" + that tag. The Worker passed those to everyone who loads raw listings, the
// partner's included. The board only needs a key that stays the same for the same scanner (it merges a scanner's newer
// copies by it and follows its renames); pay, ranks and Discord read the tag from the archive on the server.
// Now: archive documents get "m-" + 12 hex of an HMAC of the tag, fast-lane ones the public "pub-" key, and a board that
// kept a bundle with the old keys loads afresh instead of showing both copies. Made-up scanners only.
// Run: node --experimental-sqlite tests/member-inbox-keys.mjs
import { DatabaseSync } from "node:sqlite";
import { readFileSync } from "node:fs";
import * as W from "../worker/src/index.js";
const log = []; const ok = (n, c, note) => log.push((c ? "ok   " : "FAIL ") + n + (note ? " | " + note : ""));
const now = Date.now(), iso = (h) => new Date(now - h * 36e5).toISOString(), s = (h) => Math.floor((now - h * 36e5) / 1000);
const TAGS = ["a1b2", "c3d4", "e5f6"];
const docs = (tags) => [
  { at: iso(5), src: "watcher-shop", rows: [{ t: s(5), i: 'Odd "inbox":"a1b2" name', p: 1 }], who: "Partner", inbox: tags[0], day: "d1", u: s(4) },
  { at: iso(5), src: "watcher-chat", rows: [{ t: s(5), i: "B", p: 2, chat: 1 }], who: "Partner", inbox: tags[0] + "c", day: "d1", u: s(4) },
  { at: iso(3), src: "watcher-shop", rows: [{ t: s(3), i: "C", p: 3 }], who: "Guest-" + tags[1], inbox: tags[1], day: "d1", u: s(3) },
  { at: iso(2), src: "watcher-shop", rows: [{ t: s(2), i: "D", p: 4 }], who: "Someone", inbox: tags[2], day: "d2", u: s(2) },
  { at: iso(1), src: "stream-shop", rows: [{ t: s(1), i: "E", p: 5 }], by: "SynChannel" },
];
async function pipe(list, ...extra) {
  let out = ""; const dec = new TextDecoder();
  await W.pipeFile(new Response(JSON.stringify(list)), { write: async (b) => { out += dec.decode(b, { stream: true }); } }, new TextEncoder(), null, null, 0, ...extra);
  try { return JSON.parse(out); } catch (e) { BADJSON.push(e.message); return []; }
}
const BADJSON = [];
const masker = typeof W.inboxMasker === "function" ? W.inboxMasker : null;
ok("the Worker has a stand-in maker for bundle keys (inboxMasker)", !!masker);
const SECRET = "synthetic-test-secret";
const m1 = masker ? masker(SECRET) : null, m2 = masker ? masker(SECRET) : null;
const a = await pipe(docs(TAGS), m1), b = await pipe(docs(TAGS), m2);
const tagged = (list) => list.filter((d) => d.inbox && TAGS.some((t) => String(d.inbox).includes(t)));
ok("no served document keeps an install tag in its inbox key", tagged(a).length === 0, tagged(a).length + " of " + a.filter((d) => d.inbox).length);
ok("keys are m- plus 12 hex", a.filter((d) => d.inbox).every((d) => /^m-[0-9a-f]{12}$/.test(d.inbox)), a.map((d) => d.inbox).join(","));
ok("the same scanner has the same key on every call (newer copies still replace older ones)", JSON.stringify(a.map((d) => d.inbox)) === JSON.stringify(b.map((d) => d.inbox)));
ok("each scanner and kind keeps its own key (shop and chat differ, scanners differ)", new Set(a.filter((d) => d.inbox).map((d) => d.inbox)).size === 4);
ok("a row's own text is never touched, even one that looks like a key", !!a[0] && a[0].rows[0].i === 'Odd "inbox":"a1b2" name');
ok("only the key changes: everything else is as stored", JSON.stringify(a.map((d) => Object.assign({}, d, { inbox: d.inbox ? "x" : undefined }))) === JSON.stringify(docs(TAGS).map((d) => Object.assign({}, d, { inbox: d.inbox ? "x" : undefined }))));
const other = masker ? await pipe(docs(TAGS), masker("another-secret")) : [];
ok("the key depends on the Worker's secret (a 4-hex tag can't be looked up from its key)", other.length && other[0].inbox !== a[0].inbox);
const none = masker ? await pipe(docs(TAGS), masker("")) : [];
ok("with no secret bound the key is left out, never the tag", none.length && none.every((d) => !d.inbox || d.inbox === ""), none.map((d) => d.inbox).join(","));
const plain = await pipe(docs(TAGS));
ok("without the stand-in maker the file streams unchanged (pump and tests)", JSON.stringify(plain) === JSON.stringify(docs(TAGS)));
// the bundle route itself
const src = readFileSync(new URL("../worker/src/index.js", import.meta.url), "utf8");
const dl = src.slice(src.indexOf("async function dataLive("), src.indexOf("\n}\n", src.indexOf("async function dataLive(")));
ok("/data/live gives every archive file the stand-in keys", /pipeFile\(parts\[i\], w, enc, hp [^;]*, mk, after, ib\);/.test(dl) && /inboxMasker\(env\.SESSION_SECRET\)/.test(dl));
ok("/data/live's fast-lane documents use the public keys", /fastDocs\(env, WORLD_FILES\[world\] \? "Zenith" : undefined, \{ publicKeys: true, keepS: hp \? KEEP_PUB_S : 0 \}\)/.test(dl) && dl.split("fastDocs(").length === 2);
const cf = src.slice(src.indexOf("async function clubFast("), src.indexOf("export async function holdRule("));
ok("members' /data/fast?club=1 uses the public keys too", /fastDocs\(env, world, \{ publicKeys: true \}\)/.test(cf));
ok("the pump's /inbox/fast keeps the plain key (pay and Discord read it)", /async function inboxFast[\s\S]*?fastDocs\(env, w\)\)/.test(src));
// the board: a kept bundle with the old keys is dropped once the new keys arrive
const bsrc = readFileSync(new URL("../assets/board.js", import.meta.url), "utf8");
ok("the board loads afresh when the kept bundle's kind of key differs from the new copies' (both ways)", /function tagKeyed\(/.test(bsrc) && /tagKeyed\(b\) !== tagKeyed\(BUNDLE\)/.test(bsrc));
const tk = bsrc.match(/function tagKeyed\(bn\) \{[^\n]*\}/);
const tagKeyed = tk ? new Function(tk[0] + "; return tagKeyed;")() : () => null;
ok("old keys are recognised: tag, tag+c, fast-tag", tagKeyed({ "data/inbox.json": [{ inbox: "a1b2" }] }) && tagKeyed({ "data/inbox.json": [{ inbox: "a1b2c" }] }) && tagKeyed({ "data/fast.json": [{ inbox: "fast-a1b2" }] }));
ok("new keys and keyless documents are not", !tagKeyed({ "data/inbox.json": [{ inbox: "m-0123456789ab" }, { by: "x" }], "data/fast.json": [{ inbox: "pub-0123456789ab" }] }) && !tagKeyed(null));
ok("every served copy is valid JSON", BADJSON.length === 0, BADJSON[0]);
// the route itself, end to end, signed out (as any visitor), both worlds: no tag anywhere in the answer
{
  const db = new DatabaseSync(":memory:");
  const D1 = { prepare: (sql) => { const st = { args: [], bind: (...a) => { st.args = a; return st; },
    all: async () => ({ results: db.prepare(sql).all(...st.args) }), first: async () => db.prepare(sql).get(...st.args) || null,
    run: async () => { db.prepare(sql).run(...st.args); return { meta: {} }; } }; return st; }, batch: async (l) => { for (const x of l) await x.run(); return []; } };
  const kv = new Map(); const KV = { get: async (k, t) => { const v = kv.get(k); return v == null ? null : t === "json" ? JSON.parse(v) : v; }, put: async (k, v) => { kv.set(k, v); }, delete: async (k) => { kv.delete(k); }, list: async () => ({ keys: [] }) };
  globalThis.caches = { default: { match: async () => null, put: async () => {} } };
  const realFetch = globalThis.fetch;
  globalThis.fetch = async (u) => {
    u = String(u);
    if (u.includes("/commits/live")) return new Response("0123456789abcdef0123456789abcdef01234567");
    if (/clubfm-archive\/[^/]+\/data\/inbox(-zenith)?\.json$/.test(u)) return new Response(JSON.stringify(docs(TAGS)));
    return new Response("[]", { status: 404 });
  };
  const env = { INBOX_DB: D1, ACCOUNTS: KV, ARCHIVE_READ: "synthetic-read", SESSION_SECRET: SECRET };
  for (const world of ["", "zenith"]) {
    let body = "", st = 0;
    try {
      const r = await W.default.fetch(new Request("https://api.maplefm.gg/data/live" + (world ? "?world=" + world : ""), { headers: { "CF-Connecting-IP": "203.0.113." + (world ? 2 : 1) } }), env, { waitUntil: () => {} });
      st = r.status; body = await r.text();
    } catch (e) { body = "ERR " + e.message; }
    let j = null; try { j = JSON.parse(body); } catch (e) {}
    const f = j && (j["data/inbox" + (world ? "-zenith" : "") + ".json"] || []);
    ok("/data/live signed out (" + (world || "windia") + "): answers with the archive's documents", st === 200 && Array.isArray(f) && f.length === 5, st + " " + body.slice(0, 80));
    ok("/data/live signed out (" + (world || "windia") + "): no install tag in any key", !!f && f.length > 0 && f.every((d) => !d.inbox || /^m-[0-9a-f]{12}$/.test(d.inbox)) && !TAGS.some((t) => body.includes('"inbox":"' + t) || body.includes('"inbox":"fast-' + t)), f && f.map((d) => d.inbox).join(","));
  }
  globalThis.fetch = realFetch;
}
console.log(log.join("\n")); const bad = log.filter((l) => l.startsWith("FAIL")).length;
console.log(bad ? bad + " failed" : "all passed"); process.exit(bad ? 1 : 0);

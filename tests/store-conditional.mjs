// The /store routes honour a write condition (prepared Dec 15 2026; not deployed until the owner says so).
// The accounts backup moves its recovery pointer with If-Match, and creates its marker and every backup object with
// If-None-Match: *. Before this change the route ignored both headers and wrote regardless, which let an older run
// overwrite a newer run's pointer. The bucket here is a stand-in that follows R2's documented behaviour: put() with
// onlyIf returns null and stores nothing when the condition does not hold.
// Run: node tests/store-conditional.mjs
import worker from "../worker/src/index.js";
import { createHash } from "node:crypto";
// two Workers-only pieces the unchanged plain-write path uses; stood in here so that path can be run too
globalThis.FixedLengthStream = globalThis.FixedLengthStream || class extends TransformStream { constructor() { super(); } };
if (!globalThis.crypto.DigestStream) globalThis.crypto.DigestStream = class extends WritableStream { constructor() { const h = createHash("sha1"); let done; const p = new Promise((r) => (done = r)); super({ write(c) { h.update(c); }, close() { done(h.digest().buffer); } }); this.digest = p; } };
const log = []; const ok = (n, c, note) => log.push((c ? "ok   " : "FAIL ") + n + (note !== undefined && c !== true ? " | " + String(note).slice(0, 300) : ""));
const KEY = "pull-" + "k".repeat(30);
class FakeR2 {
  constructor() { this.m = new Map(); this.n = 0; this.puts = 0; this.deletes = 0; }
  async get(key) { const o = this.m.get(key); return o ? { body: o.buf, httpEtag: o.httpEtag, customMetadata: o.customMetadata, size: o.buf.byteLength } : null; }
  async put(key, value, opt = {}) {
    const cur = this.m.get(key), c = opt.onlyIf;
    if (c) { const im = c.get("If-Match"), inm = c.get("If-None-Match");
      if (inm === "*" && cur) return null;
      if (im !== null && (!cur || cur.httpEtag !== im)) return null; }
    const buf = value instanceof ArrayBuffer ? value : await new Response(value).arrayBuffer();
    const o = { buf, httpEtag: '"v' + (++this.n) + '"', customMetadata: opt.customMetadata || {}, size: buf.byteLength, uploaded: new Date(1797300000000 + this.n * 1000) };
    this.m.set(key, o); this.puts++; return o; }
  async delete(key) { this.deletes++; this.m.delete(key); }
  async list({ prefix }) { return { objects: [...this.m].filter(([k]) => k.startsWith(prefix)).map(([key, o]) => ({ key, size: o.size, uploaded: o.uploaded, customMetadata: o.customMetadata })), truncated: false }; }
}
const DATA = new FakeR2(), env = { INBOX_PULL_KEY: KEY, DATA };
const sha1 = (b) => createHash("sha1").update(b).digest("hex");
const call = async (method, path, body, headers = {}, key = KEY) => {
  const h = { Authorization: "Bearer " + key, ...headers }; let init = { method, headers: h };
  if (body !== undefined) { const b = Buffer.from(body); h["X-Sha1"] = h["X-Sha1"] || sha1(b); h["Content-Length"] = String(b.length); init.body = b; init.duplex = "half"; }
  const r = await worker.fetch(new Request("https://api.maplefm.gg" + path, init), env, { waitUntil() {}, passThroughOnException() {} });
  const t = await r.text(); let j = null; try { j = JSON.parse(t); } catch (e) {}
  return { status: r.status, text: t, j, cond: r.headers.get("X-Store-Conditional"), etag: r.headers.get("ETag") };
};
const K = "/store/archive/accounts-backup/LATEST.json";
let r = await call("GET", K); ok("a missing object: 404, and the answer says conditions are honoured", r.status === 404 && r.cond === "1", JSON.stringify(r));
r = await call("PUT", K, "one", { "If-None-Match": "*" }); const t1 = r.etag;
ok("create-only on a missing object: stored, with its tag", r.status === 200 && r.cond === "1" && !!t1 && r.j.etag === t1, JSON.stringify(r));
r = await call("PUT", K, "two", { "If-None-Match": "*" });
ok("create-only on an object that exists: 412, nothing stored", r.status === 412 && r.cond === "1" && Buffer.from(DATA.m.get("archive/accounts-backup/LATEST.json").buf).toString() === "one", JSON.stringify(r));
r = await call("GET", K); ok("a read gives the bytes and the tag a later write can name", r.status === 200 && r.text === "one" && r.etag === t1 && r.cond === "1", JSON.stringify(r));
r = await call("PUT", K, "stale", { "If-Match": '"not-it"' });
ok("a write naming the wrong tag: 412, nothing stored", r.status === 412 && Buffer.from(DATA.m.get("archive/accounts-backup/LATEST.json").buf).toString() === "one", JSON.stringify(r));
r = await call("PUT", K, "two", { "If-Match": t1 }); const t2 = r.etag;
ok("a write naming the current tag: stored, and the tag changes", r.status === 200 && t2 && t2 !== t1 && Buffer.from(DATA.m.get("archive/accounts-backup/LATEST.json").buf).toString() === "two", JSON.stringify(r));
r = await call("PUT", K, "three", { "If-Match": t1 });
ok("the old tag no longer works: the first of two writers wins, the second is refused", r.status === 412 && Buffer.from(DATA.m.get("archive/accounts-backup/LATEST.json").buf).toString() === "two", JSON.stringify(r));
// the reviewer's sequence, at the route: both read tag t2; the newer writes; the older's write is refused
const a = await call("GET", K), b = await call("GET", K);
const wb = await call("PUT", K, "newer", { "If-Match": b.etag }), wa = await call("PUT", K, "older", { "If-Match": a.etag });
ok("two writers that read the same tag: one 200, one 412, and the object is the first writer's", wb.status === 200 && wa.status === 412 && Buffer.from(DATA.m.get("archive/accounts-backup/LATEST.json").buf).toString() === "newer", wb.status + " " + wa.status);
const dels = DATA.deletes;
r = await call("PUT", K, "corrupt", { "If-Match": wb.etag, "X-Sha1": "0".repeat(40) });
ok("a conditional write whose checksum is wrong is refused BEFORE it is stored: the object is untouched and nothing is deleted", r.status === 422 && Buffer.from(DATA.m.get("archive/accounts-backup/LATEST.json").buf).toString() === "newer" && DATA.deletes === dels, JSON.stringify(r));
r = await call("PUT", K, "x", { "If-Match": wb.etag, "If-None-Match": "*" }); ok("both conditions at once: 400", r.status === 400, r.status);
r = await call("PUT", K, "x", { "If-None-Match": '"abc"' }); ok("If-None-Match with anything but *: 400, not silently ignored", r.status === 400, r.status);
r = await call("PUT", "/store/archive/accounts-backup/big", "y".repeat(1024 * 1024 + 1), { "If-None-Match": "*" }); ok("a conditional write over 1 MB: 413", r.status === 413 && !DATA.m.has("archive/accounts-backup/big"), r.status);
// unchanged behaviour for everything that exists today
r = await call("PUT", "/store/archive/data/inbox.json", "[]"); ok("a plain write with no condition behaves as before, and overwrites", r.status === 200 && r.j.ok === true && r.cond === "1", JSON.stringify(r));
r = await call("PUT", "/store/archive/data/inbox.json", "[1]"); ok("a second plain write replaces the first", r.status === 200 && Buffer.from(DATA.m.get("archive/data/inbox.json").buf).toString() === "[1]", r.status);
r = await call("PUT", "/store/archive/data/bad.json", "zz", { "X-Sha1": "0".repeat(40) }); ok("a plain write with a wrong checksum is still removed again, as before", r.status === 422 && !DATA.m.has("archive/data/bad.json"), r.status);
r = await call("GET", "/store?prefix=archive/"); ok("the listing is unchanged, and also says conditions are honoured", r.status === 200 && r.cond === "1" && r.j.files["archive/data/inbox.json"].sha1 === sha1(Buffer.from("[1]")) && !!r.j.files["archive/data/inbox.json"].at, JSON.stringify(r.j).slice(0, 200));
r = await call("PUT", K, "nope", { "If-Match": wb.etag }, "wrong-key-of-the-same-length-000000000"); ok("the wrong key: 403, nothing stored", r.status === 403 && Buffer.from(DATA.m.get("archive/accounts-backup/LATEST.json").buf).toString() === "newer", r.status);
r = await call("PUT", "/store/private/x", "y", { "If-None-Match": "*" }); ok("a key outside archive/ and public/: 400", r.status === 400, r.status);
console.log(log.join("\n")); const f = log.filter((l) => l.startsWith("FAIL")).length; console.log((log.length - f) + " passed, " + f + " failed"); process.exit(f ? 1 : 0);

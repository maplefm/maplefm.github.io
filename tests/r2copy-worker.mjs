// R2 copy, week 1 (Dec 1 2026): /store endpoints only answer the pump's key, keep each file's sha1, refuse a copy
// whose bytes don't match it, refuse bad keys, and list what's stored.
import crypto from "node:crypto";
let fails = 0; const ok = (n, c, x) => { console.log((c ? "ok   " : "FAIL ") + n + (c ? "" : " | " + JSON.stringify(x))); if (!c) fails++; };
// Workers-only APIs, stood in for node
globalThis.FixedLengthStream = class extends TransformStream { constructor() { super(); } };
crypto.webcrypto.DigestStream = globalThis.crypto.DigestStream = class extends WritableStream {
  constructor(alg) { const h = crypto.createHash(alg.replace("-", "").toLowerCase()); let done; const p = new Promise((r) => (done = r));
    super({ write(c) { h.update(c); }, close() { done(h.digest().buffer); } }); this.digest = p; }
};
const { default: worker } = await import("../worker/src/index.js");
const store = new Map();
const DATA = {
  async put(k, body, o) { const b = Buffer.from(await new Response(body).arrayBuffer()); store.set(k, { b, meta: o.customMetadata, at: new Date() }); return { size: b.length }; },
  async get(k) { const o = store.get(k); return o ? { body: o.b, customMetadata: o.meta } : null; },
  async delete(k) { store.delete(k); },
  async list({ prefix }) { return { truncated: false, objects: [...store].filter(([k]) => k.startsWith(prefix)).map(([key, o]) => ({ key, size: o.b.length, customMetadata: o.meta, uploaded: o.at })) }; },
};
const KEY = "p".repeat(40), kv = { get: async () => null, put: async () => {}, delete: async () => {} };
const env = { INBOX_PULL_KEY: KEY, DATA, ACCOUNTS: kv };
const sha = (b) => crypto.createHash("sha1").update(b).digest("hex");
const put = (k, body, h = {}, e = env) => worker.fetch(new Request("https://api.maplefm.gg/store/" + encodeURIComponent(k), { method: "PUT", body, headers: Object.assign({ Authorization: "Bearer " + KEY, "Content-Length": String(Buffer.byteLength(body)), "X-Sha1": sha(body) }, h) }), e);
const body = '{"a":1}';
let r = await put("archive/data/inbox.json", body);
ok("pump key writes a file", r.status === 200 && store.get("archive/data/inbox.json").meta.sha1 === sha(body), [r.status, await r.text()]);
r = await put("archive/data/x.json", body, { Authorization: "Bearer " + "q".repeat(40) });
ok("wrong key: refused, nothing stored", r.status === 403 && !store.has("archive/data/x.json"), r.status);
r = await put("archive/data/bad.json", body, { "X-Sha1": sha("other") });
ok("bytes that don't match the sha1: refused and removed", r.status === 422 && !store.has("archive/data/bad.json"), r.status);
r = await put("archive/../secret.json", body);
ok("a path climbing out: refused", r.status === 400, r.status);
r = await put("elsewhere/data/a.json", body);
ok("only archive/ and public/ keys", r.status === 400, r.status);
r = await put("archive/data/inbox_state/ids/abc.json", body);
ok("nested scanner files are fine", r.status === 200, r.status);
r = await worker.fetch(new Request("https://api.maplefm.gg/store?prefix=archive/", { headers: { Authorization: "Bearer " + KEY } }), env);
let j = await r.json();
ok("list shows both with their sha1", j.n === 2 && j.files["archive/data/inbox.json"].sha1 === sha(body), j);
r = await worker.fetch(new Request("https://api.maplefm.gg/store?prefix=archive/"), env);
ok("list without the key: refused", r.status === 403, r.status);
r = await worker.fetch(new Request("https://api.maplefm.gg/store/archive%2Fdata%2Finbox.json", { headers: { Authorization: "Bearer " + KEY } }), env);
ok("read back the same bytes", r.status === 200 && (await r.text()) === body, r.status);
r = await put("archive/data/y.json", body, {}, Object.assign({}, env, { DATA: undefined }));
ok("no bucket bound: 503", r.status === 503, r.status);
process.exit(fails ? 1 : 0);

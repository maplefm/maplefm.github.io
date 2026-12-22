// Sealing (Dec 22 2026). Every copy gets its own random key (AES-256-GCM). That key is locked to the owner's PUBLIC
// recovery key (ECDH P-256, HKDF-SHA256, AES-256-GCM), so nothing in Cloudflare or GitHub can open a copy again: only
// the recovery key can, and only the owner has it. The public half is not a secret. Runs the same in a Worker, a browser
// and Node (WebCrypto only, no library).
const te = new TextEncoder(), S = crypto.subtle;
export const b64 = (u) => { let s = ""; u = new Uint8Array(u); for (let i = 0; i < u.length; i += 8192) s += String.fromCharCode(...u.subarray(i, i + 8192)); return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, ""); };
export const unb64 = (s) => Uint8Array.from(atob(s.replace(/-/g, "+").replace(/_/g, "/")), (c) => c.charCodeAt(0));
export const sha256 = async (u) => [...new Uint8Array(await S.digest("SHA-256", u))].map((x) => x.toString(16).padStart(2, "0")).join("");
export const join = (...a) => { const o = new Uint8Array(a.reduce((n, x) => n + x.length, 0)); let i = 0; for (const x of a) { o.set(x, i); i += x.length; } return o; };
const EC = { name: "ECDH", namedCurve: "P-256" };

// ---- recovery key. Public: "CFMPUB1-" + the 65-byte point. Private: "CFMKEY1-" + 32-byte secret + the point.
export async function makeRecoveryKey() {
  const k = await S.generateKey(EC, true, ["deriveBits"]), j = await S.exportKey("jwk", k.privateKey);
  const pub = join(new Uint8Array([4]), unb64(j.x), unb64(j.y));
  return { pub: "CFMPUB1-" + b64(pub), key: "CFMKEY1-" + b64(join(unb64(j.d), pub)) };
}
function rawPub(s) {
  const m = /^CFMPUB1-([A-Za-z0-9_-]{87})$/.exec(String(s || "").trim()); if (!m) throw new Error("bad_public_key");
  return unb64(m[1]);
}
export const fingerprint = async (pub) => (await sha256(rawPub(pub))).slice(0, 16);
async function openPrivate(s) {
  const m = /^CFMKEY1-([A-Za-z0-9_-]{130})$/.exec(String(s || "").replace(/\s+/g, "")); if (!m) throw new Error("bad_recovery_key");
  const u = unb64(m[1]), pub = u.slice(32);
  const key = await S.importKey("jwk", { kty: "EC", crv: "P-256", d: b64(u.slice(0, 32)), x: b64(u.slice(33, 65)), y: b64(u.slice(65, 97)), ext: false }, EC, false, ["deriveBits"]).catch(() => { throw new Error("bad_recovery_key"); });
  return { key, pub: "CFMPUB1-" + b64(pub) };
}
export const pubOf = async (recoveryKey) => (await openPrivate(recoveryKey)).pub;
async function lockKey(priv, pubRaw, salt, id) {
  const bits = await S.deriveBits({ name: "ECDH", public: await S.importKey("raw", pubRaw, EC, false, []) }, priv, 256);
  return S.deriveKey({ name: "HKDF", hash: "SHA-256", salt, info: te.encode("clubfm-accounts-backup-v1|" + id) }, await S.importKey("raw", bits, "HKDF", false, ["deriveKey"]), { name: "AES-GCM", length: 256 }, false, ["encrypt", "decrypt"]);
}
export async function lockTo(pub, id, dataKey) {
  const to = rawPub(pub), e = await S.generateKey(EC, true, ["deriveBits"]), epk = new Uint8Array(await S.exportKey("raw", e.publicKey)), iv = crypto.getRandomValues(new Uint8Array(12));
  const k = await lockKey(e.privateKey, to, join(epk, to), id);
  return { to: await fingerprint(pub), epk: b64(epk), iv: b64(iv), ct: b64(await S.encrypt({ name: "AES-GCM", iv }, k, dataKey)) };
}
export async function unlock(recoveryKey, id, locks) {
  const p = await openPrivate(recoveryKey), to = rawPub(p.pub), mark = await fingerprint(p.pub), l = locks.find((x) => x.to === mark);
  if (!l) throw new Error("other_recovery_key");
  const epk = unb64(l.epk), k = await lockKey(p.key, epk, join(epk, to), id);
  return new Uint8Array(await S.decrypt({ name: "AES-GCM", iv: unb64(l.iv) }, k, unb64(l.ct)).catch(() => { throw new Error("other_recovery_key"); }));
}

// ---- one part: gzip, then seal. The part's place (backup id and name) is bound in, so parts can't be swapped or mixed.
const pipe = async (u, t) => new Uint8Array(await new Response(new Blob([u]).stream().pipeThrough(t)).arrayBuffer());
const aes = (k) => S.importKey("raw", k, "AES-GCM", false, ["encrypt", "decrypt"]);
export async function sealPart(dataKey, id, name, bytes) {
  const iv = crypto.getRandomValues(new Uint8Array(12)), z = await pipe(bytes, new CompressionStream("gzip"));
  return join(te.encode("CFMA1"), iv, new Uint8Array(await S.encrypt({ name: "AES-GCM", iv, additionalData: te.encode(id + "|" + name) }, await aes(dataKey), z)));
}
export async function openPart(dataKey, id, name, blob) {
  if (new TextDecoder().decode(blob.subarray(0, 5)) !== "CFMA1") throw new Error("not_a_part");
  const z = await S.decrypt({ name: "AES-GCM", iv: blob.subarray(5, 17), additionalData: te.encode(id + "|" + name) }, await aes(dataKey), blob.subarray(17)).catch(() => { throw new Error("does_not_open"); });
  return pipe(new Uint8Array(z), new DecompressionStream("gzip"));
}

// Which of the owner's three keys is in a text somebody kept? Each one is PROVEN, never guessed from its looks:
//   backup    INBOX_KEY            opens a real stored copy
//   signing   release_private.pem  signs something the public key in download/source/launcher.py accepts
//   recovery  CFMKEY1-...          opens something locked to the public key in worker-backup/src/key.js
// Runs the same in Node and in a browser. Nothing here shows, stores or sends a key.
import { lockTo, unlock, unb64, b64 } from "../../worker-backup/src/seal.js";
import { findKey } from "./keycopy.mjs";
const S = crypto.subtle, RSA = { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" };
const eq = (a, b) => a.length === b.length && a.every((x, i) => x === b[i]);

// -> null (no such key in it), "right", "other" (a whole key, but not ours), "part" (cut off)
export async function recoveryKey(text, pub) {
  const t = text.replace(/\s+/g, ""); let r = null;
  for (const m of t.matchAll(/CFMKEY1-([A-Za-z0-9_-]*)/g)) {
    if (m[1].length < 130) { r = r || "part"; continue; }
    const probe = crypto.getRandomValues(new Uint8Array(32)), lock = await lockTo(pub, "key-check", probe);
    if (await unlock(m[0].slice(0, 138), "key-check", [lock]).then((x) => eq(x, probe), () => false)) return "right";
    r = "other";
  }
  return r;
}

const der = (tag, u) => { const n = u.length, l = n < 128 ? [n] : n < 256 ? [129, n] : [130, n >> 8, n & 255]; return Uint8Array.from([tag, ...l, ...u]); };
const wrap = (pkcs1) => der(0x30, [2, 1, 0, ...unb64("MA0GCSqGSIb3DQEBAQUA"), ...der(4, pkcs1)]);   // an "RSA PRIVATE KEY" in the envelope browsers read
// -> null, "right", "other", "locked" (needs a password, can't be tried here), "part"
export async function signingKey(text, n) {
  const pub = await S.importKey("jwk", { kty: "RSA", n, e: "AQAB", alg: "RS256", ext: true }, RSA, false, ["verify"]); let r = null;
  for (const m of text.matchAll(/-----BEGIN (RSA |ENCRYPTED |OPENSSH )?PRIVATE KEY-----([\s\S]*?)(-----END|$)/g)) {
    if (m[1] === "ENCRYPTED " || m[1] === "OPENSSH " || /ENCRYPTED/.test(m[2])) { r = r || "locked"; continue; }
    if (!m[3]) { r = r || "part"; continue; }
    try {
      const u = unb64(m[2].replace(/\s+/g, "").replace(/=+$/, "")), k = await S.importKey("pkcs8", m[1] ? wrap(u) : u, RSA, false, ["sign"]), probe = crypto.getRandomValues(new Uint8Array(32));
      if (await S.verify(RSA, pub, await S.sign(RSA, k, probe), probe)) return "right";
      r = "other";
    } catch (e) { r = r || "part"; }
  }
  return r;
}

export async function whichKeys(text, { sample, pub, n }) {
  const key = await findKey(text, sample);
  return { backup: key === null ? null : "right", signing: await signingKey(text, n), recovery: await recoveryKey(text, pub), key };
}
export const modulus = (launcher) => { const m = /RELEASE_KEY_N = int\("([0-9a-f]{512})", 16\)/.exec(launcher); if (!m) throw new Error("the release key was not found in launcher.py"); return b64(Uint8Array.from(m[1].match(/../g), (x) => parseInt(x, 16))); };

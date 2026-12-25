// A sealed spare copy of INBOX_KEY (Dec 22 2026). INBOX_KEY is a GitHub secret nobody can read back, and it locks the scan,
// stream and raw-post copies. This file can
//   - tell whether a key is the right one, by opening a real stored copy with it (sampleOpens),
//   - lock the key to the owner's PUBLIC recovery key (sealKey), so only the owner's recovery key opens it again (openSealed),
//   - open a stored copy with nothing but the key: no GitHub, no Worker (openStored).
// The locking is worker-backup/src/seal.js, the same as the account backups use. Runs the same in Node and in a browser.
import { lockTo, unlock, fingerprint, sha256, unb64, b64 } from "../../worker-backup/src/seal.js";
const te = new TextEncoder(), td = new TextDecoder(), S = crypto.subtle;
export const FORMAT = "clubfm-key-copy", VERSION = 1, NAME = "INBOX_KEY", SIZE = 2048;
const bad = (why) => { throw new Error(why); };

// what each stored file starts with, the label its key is derived with, and what its name says (tools/scanvault.py,
// tools/streamvault.py, and the one-time copy of Dec 19 2026 in the archive's raw-posts/)
const KINDS = {
  CFMS1: ["clubfm-sightings-v1", (n) => (/(\d{4}-\d{2}-\d{2})(?:\.v\d+-[0-9a-f]{10})?\.jsonl\.gz\.enc$/.exec(n) || [])[1]],
  CFMT1: ["clubfm-stream-sightings-v1", (n) => (/(\d{4}-\d{2}-\d{2})(?:\.v\d+-[0-9a-f]{10})?\.jsonl\.gz\.enc$/.exec(n) || [])[1]],
  CFMP1: ["clubfm-raw-posts-preserve-v1", (n) => { const m = /(\d{4}-\d{2}-\d{2})\.part(\d+)\.jsonl\.gz\.enc$/.exec(n); return m && m[1] + ":" + Number(m[2]); }],
};
const gunzip = async (u) => new Uint8Array(await new Response(new Blob([u]).stream().pipeThrough(new DecompressionStream("gzip"))).arrayBuffer());

// one stored copy -> its text lines, or an Error: not_a_copy, name_unknown, does_not_open, damaged
export async function openStored(key, name, blob) {
  const kind = KINDS[td.decode(blob.subarray(0, 5))] || bad("not_a_copy"), aad = kind[1](name) || bad("name_unknown");
  const mac = await S.sign("HMAC", await S.importKey("raw", te.encode(key), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]), te.encode(kind[0]));
  const aes = await S.importKey("raw", mac, "AES-GCM", false, ["decrypt"]);
  const z = await S.decrypt({ name: "AES-GCM", iv: blob.subarray(5, 17), additionalData: te.encode(aad) }, aes, blob.subarray(17)).catch(() => bad("does_not_open"));
  const lines = td.decode(await gunzip(new Uint8Array(z)).catch(() => bad("damaged"))).split("\n");
  if (lines.pop() !== "" || !lines.length) bad("damaged");
  return lines;
}
export const sampleOpens = (key, s) => (key ? openStored(key, s.name, s.blob) : Promise.reject(new Error("does_not_open"))).then((l) => l.length, (e) => { if (e.message === "does_not_open") return 0; throw e; });

// every piece of a text that could be the key: the whole of it, each line, what follows = or :, each word, without quotes
export function candidates(text) {
  const out = new Set(), add = (x) => { for (const y of [x, x.trim(), x.trim().replace(/^["'`]+|["'`,;]+$/g, "")]) if (y.length >= 6 && y.length <= 1000) { out.add(y); out.add(y + "\n"); out.add(y + "\r\n"); } };
  add(text);
  for (const l of text.split(/\r?\n/)) { add(l); for (const m of l.matchAll(/[=:]/g)) add(l.slice(m.index + 1)); for (const w of l.split(/\s+/)) add(w); if (out.size > 6000) break; }
  return [...out];
}
export async function findKey(text, sample) { for (const c of candidates(text)) if (await sampleOpens(c, sample)) return c; return null; }

// ---- the sealed copy. It carries no hash of the key and hides its length: every copy is locked at the same size.
export async function sealKey(key, pubs, { made, tested = [] }) {
  if (typeof key !== "string" || key.length < 6) bad("no_key");
  const body = te.encode(JSON.stringify({ name: NAME, key })); if (body.length > SIZE) bad("key_too_long");
  const full = new Uint8Array(SIZE).fill(32); full.set(body);
  const id = NAME + "|" + made + "|" + b64(crypto.getRandomValues(new Uint8Array(9)));
  return { format: FORMAT, version: VERSION, id, name: NAME, made, tested, locks: await Promise.all(pubs.map((p) => lockTo(p, id, full))) };
}
export function checkSealed(f) {
  if (!f || f.format !== FORMAT) bad("not_a_key_copy");
  if (f.version !== VERSION) bad("other_version");
  if (f.name !== NAME || typeof f.id !== "string" || !Array.isArray(f.locks) || !f.locks.length) bad("key_copy_damaged");
  for (const l of f.locks) if (!/^[0-9a-f]{16}$/.test(l.to) || unb64(l.epk).length !== 65 || unb64(l.iv).length !== 12 || unb64(l.ct).length !== SIZE + 16) bad("key_copy_damaged");
  return f;
}
export async function openSealed(f, recoveryKey) {
  checkSealed(f);
  const j = JSON.parse(td.decode(await unlock(recoveryKey, f.id, f.locks)));
  return j.name === NAME && typeof j.key === "string" ? j.key : bad("key_copy_damaged");
}
export { fingerprint, sha256 };

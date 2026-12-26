// One run, by hand (.github/workflows/key-copy.yml): makes the sealed spare copy of INBOX_KEY. It changes nothing that
// exists: no secret, no backup, no stored file. In this order, and it stops at the first thing that isn't right:
//   1. INBOX_KEY opens the newest and the oldest stored scan copy, and the same for streams, read from the store. A wrong
//      key, or one that opens only part of the history, is never sealed.
//   2. The key is locked to the owner's public recovery key (worker-backup/src/key.js) and, in memory only, to a throwaway
//      key made for this run. The throwaway one opens it again and the result must be the same key.
//   3. The sealed file, with the owner's lock alone, is stored under a new name in the private bucket and on the private
//      archive's own branch "key-copy", then read back from both and compared.
// Log lines are fixed words, file names and sizes. Errors show a fixed word, never a message that could carry a value. The
// program prints only lines that have one of the shapes in LINES; any other line is replaced by a fixed one.
import { pathToFileURL } from "node:url";
import { createHash } from "node:crypto";
import { RECOVERY_PUBLIC_KEY } from "../../worker-backup/src/key.js";
import { makeRecoveryKey } from "../../worker-backup/src/seal.js";
import { sealKey, openSealed, sampleOpens, checkSealed, fingerprint, sha256 } from "./keycopy.mjs";
const API = "https://api.maplefm.gg/store/", GH = "https://api.github.com/repos/maplefm/clubfm-archive/", BRANCH = "key-copy", te = new TextEncoder(), td = new TextDecoder();
export class Stop extends Error {}
const DAY = "\\d{4}-\\d{2}-\\d{2}", WHAT = "(scan|stream) copy", PLACE = "the private (bucket|archive)", LINES = [
  `INBOX_KEY opens the stored ${WHAT} of ${DAY}`, "sealed to the recovery key with fingerprint [0-9a-f]{16}, \\d{1,5} bytes", `stored and read back: ${PLACE}, (archive/)?keys/inbox-key\\.${DAY}-[0-9a-f]{10}\\.json`, "done\\. It counts only once the owner has opened it with the recovery key\\.",
  "stopped: (INBOX_KEY is not set|a needed secret is not set|unexpected error|the sealed copy does not give the key back: nothing was stored|the owner's lock is missing: nothing was stored|sealing failed)", `stopped: (opening a stored ${WHAT}|storing it in ${PLACE}) failed`, `stopped: no ${WHAT} to test the key on`,
  `stopped: the ${WHAT} of ${DAY} is missing: nothing was sealed`, `stopped: INBOX_KEY does not open the stored ${WHAT} of ${DAY}: nothing was sealed`, `stopped: a file with this name is already in ${PLACE}: left as it is`, `stopped: the copy in ${PLACE} did not read back whole`].map((x) => new RegExp("^" + x + "$"));
export const plain = (line) => (LINES.some((r) => r.test(line)) ? line : "(a line was held back)");
const same = (a, b) => a.length === b.length && a.every((x, i) => x === b[i]);

export async function run({ key, pub, store, archive, now, log }) {
  if (!key) throw new Stop("INBOX_KEY is not set");
  const step = async (what, fn) => { try { return await fn(); } catch (e) { throw e instanceof Stop ? e : new Stop(what + " failed"); } };
  const tested = [];
  for (const [what, dir] of [["scan copy", "archive/sightings/"], ["stream copy", "archive/streams/"]]) await step("opening a stored " + what, async () => {
    const ix = JSON.parse(td.decode((await store.get(dir + "index.json")) || te.encode("{}")));
    const days = Object.entries(ix).filter(([, e]) => e && e.sha1 && e.key).sort((a, b) => (a[0] < b[0] ? -1 : 1)); if (!days.length) throw new Stop("no " + what + " to test the key on");
    for (const [day, e] of days.length > 1 ? [days.at(-1), days[0]] : days) {
      const blob = await store.get(e.key); if (!blob) throw new Stop("the " + what + " of " + day + " is missing: nothing was sealed");
      if (!(await sampleOpens(key, { name: e.key, blob }))) throw new Stop("INBOX_KEY does not open the stored " + what + " of " + day + ": nothing was sealed");
      tested.push(what + " " + day); log("INBOX_KEY opens the stored " + what + " of " + day);
    }
  });
  const made = new Date(now).toISOString().slice(0, 19) + "Z", to = await fingerprint(pub);
  const file = await step("sealing", async () => {
    const probe = await makeRecoveryKey(), f = await sealKey(key, [pub, probe.pub], { made, tested });
    if ((await openSealed(f, probe.key)) !== key) throw new Stop("the sealed copy does not give the key back: nothing was stored");
    f.locks = f.locks.filter((l) => l.to === to); if (f.locks.length !== 1) throw new Stop("the owner's lock is missing: nothing was stored");
    return checkSealed(f);
  });
  const body = te.encode(JSON.stringify(file, null, 1) + "\n"), name = "inbox-key." + made.slice(0, 10) + "-" + (await sha256(body)).slice(0, 10) + ".json";
  log("sealed to the recovery key with fingerprint " + to + ", " + body.length + " bytes");
  for (const [where, s, path] of [["the private bucket", store, "archive/keys/" + name], ["the private archive", archive, "keys/" + name]]) await step("storing it in " + where, async () => {
    if (await s.get(path)) throw new Stop("a file with this name is already in " + where + ": left as it is");
    await s.put(path, body); const back = await s.get(path);
    if (!back || !same(back, body)) throw new Stop("the copy in " + where + " did not read back whole");
    log("stored and read back: " + where + ", " + path);
  });
  return { name, file };
}

export const bucket = (token, f = fetch) => ({
  async get(k) { const r = await f(API + k.split("/").map(encodeURIComponent).join("/"), { redirect: "error", headers: { Authorization: "Bearer " + token, "User-Agent": "clubfm-key-copy" } }); if (r.status === 404) return null; if (!r.ok) throw new Error("get"); return new Uint8Array(await r.arrayBuffer()); },
  async put(k, u) { const r = await f(API + k.split("/").map(encodeURIComponent).join("/"), { redirect: "error", method: "PUT", body: u, headers: { Authorization: "Bearer " + token, "User-Agent": "clubfm-key-copy", "X-Sha1": createHash("sha1").update(u).digest("hex"), "Content-Length": String(u.length), "Content-Type": "application/octet-stream" } }); if (!r.ok) throw new Error("put"); },
});
// the archive through GitHub's own file API, on a branch of its own: the pump's branch is never touched
export const repo = (token, f = fetch) => {
  const call = async (path, o = {}) => { const r = await f(GH + path, { ...o, redirect: "error", headers: { Authorization: "Bearer " + token, Accept: "application/vnd.github+json", "User-Agent": "clubfm-key-copy", ...(o.headers || {}) } }); if (r.status === 404) return null; if (!r.ok) throw new Error("github"); return r; };
  const post = async (path, body, method = "POST") => { const r = await call(path, { method, body: JSON.stringify(body) }); if (!r) throw new Error("github"); return r.json(); };
  return {
    async get(p) { const r = await call("contents/" + p + "?ref=" + BRANCH, { headers: { Accept: "application/vnd.github.raw" } }); return r && new Uint8Array(await r.arrayBuffer()); },
    async put(p, u) {
      const ref = await call("git/ref/heads/" + BRANCH), message = "Sealed spare key copy", who = { name: "maplefm", email: "maplefm@users.noreply.github.com" };
      if (ref) return void (await post("contents/" + p, { message, branch: BRANCH, content: Buffer.from(u).toString("base64"), committer: who, author: who }, "PUT"));
      const tree = await post("git/trees", { tree: [{ path: p, mode: "100644", type: "blob", content: td.decode(u) }] });
      const c = await post("git/commits", { message, tree: tree.sha, parents: [], author: who, committer: who });
      await post("git/refs", { ref: "refs/heads/" + BRANCH, sha: c.sha });
    },
  };
};

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const e = process.env;
  try {
    if (!e.INBOX_PULL_KEY || !e.ARCHIVE_TOKEN) throw new Stop("a needed secret is not set");
    await run({ key: e.INBOX_KEY, pub: RECOVERY_PUBLIC_KEY, store: bucket(e.INBOX_PULL_KEY), archive: repo(e.ARCHIVE_TOKEN), now: Date.now(), log: (x) => console.log(plain(x)) });
    console.log(plain("done. It counts only once the owner has opened it with the recovery key."));
  } catch (x) { console.log(plain("stopped: " + (x instanceof Stop ? x.message : "unexpected error"))); process.exitCode = 1; }
}

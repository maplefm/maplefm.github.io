"""Copy the pump's archive data into Cloudflare R2 (week 1 of the move, Dec 1 2026).

Plan: project doc claude/cloudflare-move-plan-2026-12-01.md. GitHub stays the real copy; nothing reads R2 yet. Each pump
pass, after the archive commit:

  python3 tools/r2copy.py <archive repo root> [status file]

1. Lists what R2 already holds (GET https://api.maplefm.gg/store, the pump's INBOX_PULL_KEY), with each object's sha1.
2. Hashes every file under data/ (pictures under data/miss/ left out) and uploads the ones R2 lacks or holds a
   different copy of (PUT /store/archive/<path>; the Worker checks the sha1 as the bytes arrive).
3. Writes the comparison to the status file (default data/r2-status.json, private in the archive): files, how many
   match, how many were uploaded or failed, and any file still different after the pass. That is the nightly compare.

Never deletes anything in R2. Gives up quietly (exit 0) when the key or the Worker isn't there, so a pump pass never
fails because of the copy.
"""
import hashlib, json, os, sys, time, urllib.request, urllib.parse
from concurrent.futures import ThreadPoolExecutor

API = os.environ.get("R2COPY_API", "https://api.maplefm.gg")
KEY = os.environ.get("INBOX_PULL_KEY", "")
SKIP_DIRS = ("data/miss/",)
LEDGER = "data/ledger/"     # sales ledger: only finished days (<day>.jsonl.gz) go to R2; open-day pass segments, the
                            # upload checkpoint and set-aside passes change every pass and stay in the archive alone (R2 is never
                            # pruned, so copying every segment would keep ~18 MB a day there for good)
MAX_BYTES = 90 * 1024 * 1024          # the Worker takes up to 100 MB a request
BUDGET_S = float(os.environ.get("R2COPY_BUDGET", "240"))


def sha1(path):
    h = hashlib.sha1()
    with open(path, "rb") as f:
        for chunk in iter(lambda: f.read(1 << 20), b""): h.update(chunk)
    return h.hexdigest()


def local_files(root):
    out = {}
    base = os.path.join(root, "data")
    for d, _, files in os.walk(base):
        for f in files:
            full = os.path.join(d, f)
            rel = os.path.relpath(full, root).replace(os.sep, "/")
            if rel.startswith(SKIP_DIRS) or f.endswith((".tmp", ".lock")): continue
            if rel.startswith(LEDGER) and not f.endswith(".jsonl.gz"): continue
            out[rel] = full
    return out


def call(method, path, data=None, headers=None, timeout=60):
    h = {"Authorization": "Bearer " + KEY, "User-Agent": "clubfm-pump"}
    h.update(headers or {})
    req = urllib.request.Request(API + path, data=data, method=method, headers=h)
    with urllib.request.urlopen(req, timeout=timeout) as r: return r.status, r.read()


def remote_list():
    st, body = call("GET", "/store?prefix=" + urllib.parse.quote("archive/"), timeout=60)
    return json.loads(body)["files"]


def upload(rel, full, digest):
    size = os.path.getsize(full)
    if size > MAX_BYTES: return rel, "too big"
    with open(full, "rb") as f: body = f.read()
    try:
        st, _ = call("PUT", "/store/" + urllib.parse.quote("archive/" + rel), data=body,
                     headers={"X-Sha1": digest, "Content-Type": "application/octet-stream", "Content-Length": str(size)},
                     timeout=max(60, size / 2e6))
        return rel, "ok" if st == 200 else "status %d" % st
    except Exception as e:
        return rel, str(e)[:120]


def main(root, status_path=None):
    if not KEY: print("r2copy: no key, skipped"); return 0
    t0 = time.time()
    try: remote = remote_list()
    except Exception as e: print("r2copy: list failed:", str(e)[:200]); return 0
    files = local_files(root)
    want, same = [], 0
    for rel, full in sorted(files.items()):
        d = sha1(full)
        r = remote.get("archive/" + rel)
        if r and r.get("sha1") == d: same += 1
        else: want.append((rel, full, d))
    # small files first, so one huge file can't hold the rest back past the time budget
    want.sort(key=lambda x: os.path.getsize(x[1]))
    done, failed, left = [], [], []
    with ThreadPoolExecutor(4) as ex:
        futs = []
        for rel, full, d in want:
            if time.time() - t0 > BUDGET_S: left.append(rel); continue
            futs.append(ex.submit(upload, rel, full, d))
        for f in futs:
            rel, res = f.result()
            (done if res == "ok" else failed).append(rel if res == "ok" else [rel, res])
    status = {"at": int(time.time()), "files": len(files), "same": same, "uploaded": len(done),
              "failed": failed[:50], "not_yet": left[:50], "still_different": len(failed) + len(left),
              "bytes": sum(os.path.getsize(f) for f in files.values()), "seconds": round(time.time() - t0, 1)}
    if status_path:
        tmp = status_path + ".tmp"
        with open(tmp, "w") as fh: json.dump(status, fh, separators=(",", ":"))
        os.replace(tmp, status_path)
    print("r2copy: %d files, %d same, %d uploaded, %d failed, %d left, %.0fs" %
          (len(files), same, len(done), len(failed), len(left), time.time() - t0))
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1] if len(sys.argv) > 1 else ".", sys.argv[2] if len(sys.argv) > 2 else None))

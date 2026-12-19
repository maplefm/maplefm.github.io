"""Copy the Scan vault's day files (R2, archive/scans/) into the private archive, branch claude/project-thread-h1hksf,
folder vault-mirror/, so recovery work can read them without the pump key. Read-only on R2 (GET only). Each file is
checked against the vault's own index (sha1, and the row count in its first line) before it is committed. The log
prints days, counts and sizes only."""
import os, sys, json, gzip, hashlib, time, urllib.request, urllib.parse, subprocess
API = "https://api.maplefm.gg/store/"
H = {"Authorization": "Bearer " + (os.environ.get("INBOX_PULL_KEY") or ""), "User-Agent": "clubfm-vault-mirror"}
REPO = sys.argv[1]


def get(key):
    for k in range(4):
        try:
            with urllib.request.urlopen(urllib.request.Request(API + urllib.parse.quote(key), headers=H), timeout=180) as r: return r.read()
        except Exception as e:
            print("get try", k + 1, "failed:", type(e).__name__); time.sleep(5 * (k + 1))
    raise RuntimeError("get failed")


def main():
    idx_raw = get("archive/scans/index.json"); idx = json.loads(idx_raw)
    os.makedirs(REPO + "/vault-mirror", exist_ok=True)
    open(REPO + "/vault-mirror/index.json", "wb").write(idx_raw)
    bad, rows, sold, size = [], 0, 0, 0
    for day in sorted(idx):
        body = get("archive/scans/%s.jsonl.gz" % day)
        ok = hashlib.sha1(body).hexdigest() == idx[day].get("sha1")
        try:
            lines = gzip.decompress(body).splitlines(); head = json.loads(lines[0])
            ok = ok and head.get("rows") == idx[day].get("rows") == len(lines) - 1
        except Exception: ok = False
        if not ok: bad.append(day); print(day, "MISMATCH, not stored"); continue
        open(REPO + "/vault-mirror/%s.jsonl.gz" % day, "wb").write(body)
        rows += idx[day]["rows"]; sold += idx[day].get("sold", 0); size += len(body)
        print(day, "listings", idx[day]["rows"], "sold", idx[day].get("sold"), "bytes", len(body), "sha1 ok")
    print("TOTAL days", len(idx) - len(bad), "of", len(idx), "listings", rows, "sold", sold, "bytes", size, "mismatches", len(bad))
    sys.exit(1 if bad else 0)


if __name__ == "__main__":
    try: main()
    except SystemExit: raise
    except Exception as e: print("stopped:", type(e).__name__); sys.exit(1)

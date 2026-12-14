"""Keep every listing the scanners send, for good (owner's OK, Dec 7 2026).

The board only carries the part of a busy scanner's day it needs (tools/inbox.py trim_day) and the Worker drops posts
after 15 days. This saves each finished UTC day whole, every scanner and both worlds, to Cloudflare R2:

  archive/scans/<day>.jsonl.gz   first line: {"day","rows","sold"}; then one listing a line, as tools/inbox.py keeps it,
                                 plus "h" (the scanner's tag) and "src"
  archive/scans/index.json       day -> rows, sold, bytes, sha1, at

  python3 tools/scanvault.py ARCHIVE_DIR      (ARCHIVE_DIR: the private archive checkout, for pinned keys and blocks)

1. Reads every post with after=1, not 0: a pull from 0 tells the Worker a pump pass has started.
2. A day is written when it is new or has more rows than the stored copy (late uploads), never with fewer: the oldest
   day's posts are already partly gone.
3. Each file is read back and its rows counted before the index lists it. Any failure exits 1, so the watchdog says so.
"""
import gzip, hashlib, json, os, sys, time, datetime, urllib.error, urllib.parse, urllib.request
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import inbox, statefile

API = "https://api.maplefm.gg"
PRE = "archive/scans/"


def call(method, path, data=None, headers=None):
    h = {"Authorization": "Bearer " + os.environ.get("INBOX_PULL_KEY", ""), "User-Agent": "clubfm-scanvault"}
    h.update(headers or {})
    with urllib.request.urlopen(urllib.request.Request(API + path, data=data, method=method, headers=h), timeout=180) as r: return r.read()


def get_file(key):
    try: return call("GET", "/store/" + urllib.parse.quote(key))
    except urllib.error.HTTPError as e:
        if e.code == 404: return None
        raise                                   # an index that can't be read must never look like an empty one


def put_file(key, body):
    call("PUT", "/store/" + urllib.parse.quote(key), body, {"X-Sha1": hashlib.sha1(body).hexdigest(), "Content-Length": str(len(body)), "Content-Type": "application/octet-stream"})


def pull(after):
    for k in range(4):
        try: return json.loads(call("GET", "/inbox/pull?after=%d" % (after or 1)))
        except Exception:
            if k == 3: raise
            time.sleep(5)


def days_of(rows, known, block):
    """Every listing in the posts, uncut, by UTC day. known: the live state, for each scanner's pinned key."""
    inbox.MAX_ROWS_DOC = inbox.HARD_ROWS_DOC = 10 ** 8
    inbox.KEEP_DAYS = 16
    keys = {h: dict({k: me[k] for k in ("nm", "key") if me.get(k)}, h=1, docs={}) for h, me in (known.get("ids") or {}).items()}
    for me in keys.values(): me.setdefault("nm", "")
    st = inbox.merge({"slots0_cleaned": 1, "ids": keys}, rows, block)
    out = {}
    for h, me in st["ids"].items():
        for key, doc in me["docs"].items():
            day, src = key.split("|", 1)
            for k in sorted(doc["rows"]): out.setdefault(day, []).append(dict(doc["rows"][k], h=h[:4], src=src))
    return out


def pack(day, rows):
    dump = lambda o: json.dumps(o, separators=(",", ":"), ensure_ascii=False, sort_keys=True)
    head = {"day": day, "rows": len(rows), "sold": sum(bool(r.get("so")) for r in rows)}
    return head, gzip.compress(("\n".join([dump(head)] + [dump(r) for r in rows]) + "\n").encode("utf-8"), 9, mtime=0)


def save(days, get=get_file, put=put_file, today=None):
    today = today or datetime.datetime.now(datetime.timezone.utc).date().isoformat()
    raw = get(PRE + "index.json"); index = json.loads(raw) if raw else {}
    for day in sorted(days):
        if day >= today or len(days[day]) <= (index.get(day) or {}).get("rows", 0): continue
        head, body = pack(day, days[day]); key = PRE + day + ".jsonl.gz"
        put(key, body)
        back = get(key)
        if back != body or gzip.decompress(back).count(b"\n") != head["rows"] + 1: raise SystemExit("scan vault: %s did not read back whole" % day)
        index[day] = {"rows": head["rows"], "sold": head["sold"], "bytes": len(body), "sha1": hashlib.sha1(body).hexdigest(), "at": int(time.time())}
        put(PRE + "index.json", json.dumps(index, separators=(",", ":"), sort_keys=True).encode())
        print("saved %s: %d listings, %d sold, %.1f MB" % (day, head["rows"], head["sold"], len(body) / 1e6), flush=True)
    return index


def main():
    arch = os.path.join(sys.argv[1], "data")
    rows = inbox.fetch_worker_rows(pull)
    if inbox.PULL.get("capped") or not rows: raise SystemExit("scan vault: the pull was not whole: %s" % inbox.PULL)
    block = set(json.load(open(os.path.join(arch, "inbox_block.json"))))
    idx = save(days_of(rows, statefile.load(os.path.join(arch, "inbox_state.json")), block))
    print("scan vault: %d days, %d listings, %.1f MB in all" % (len(idx), sum(d["rows"] for d in idx.values()), sum(d["bytes"] for d in idx.values()) / 1e6))
    status(idx, os.environ.get("VAULT_STATUS"))


def status(idx, path):
    """Dec 14 2026: the newest saved day, its rows and checksum, for the outside heartbeat to verify (tools/heartbeat.py).
    Written only after every day was saved and read back. Counts and a checksum only: no listing leaves the vault."""
    if not path or not idx: return None
    day = max(idx); d = idx[day]
    st = {"day": day, "rows": d["rows"], "sha": d["sha1"], "at": d["at"], "days": len(idx)}
    os.makedirs(os.path.dirname(path) or ".", exist_ok=True)
    json.dump(st, open(path, "w")); return st


if __name__ == "__main__":
    main()

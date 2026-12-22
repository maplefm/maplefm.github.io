"""The linked-scanner list for the pump: scanner tag -> the name its account shows (the Worker's /public/links).

    python3 tools/linksfetch.py OUT.json CACHE.json [PUBLISHED.json ...]

Only the pump may read the list, with its key (INBOX_PULL_KEY, Dec 22 2026). A good answer (HTTP 200, a JSON object)
is written to OUT and kept in CACHE (the pump keeps it in the job's /tmp, never committed). When the server refuses, fails, times out or sends something
else, OUT gets the last good list from CACHE, so linked scanners keep their names and Earn keeps its people. With no
good list at all (a refusal on a job's first pass), OUT gets the names the last pass published (PUBLISHED: the
scanner copies, data/inbox*.json, tag -> who), so the board and Discord deal posts keep the names they already show
and nothing new is kept; the exit code is 2 and the pump skips the steps that need the real list (ranks, credits)
for that pass. A redirect is a failure too: the key is never sent to another address. An empty answer while the cache has entries is treated as a failure, so one bad answer never unlinks
everyone. The server today ignores the key it doesn't ask for yet, so this can go live before the server change.
Prints counts only: the list holds names, and job logs are public."""
import json, os, sys, urllib.error, urllib.request

URL = os.environ.get("LINKS_URL") or "https://api.maplefm.gg/public/links"

def good(d): return isinstance(d, dict) and all(isinstance(k, str) and isinstance(v, str) for k, v in d.items())

def load(p):
    try:
        d = json.load(open(p, encoding="utf-8"))
        return d if good(d) else None
    except Exception:
        return None

class NoRedirect(urllib.request.HTTPRedirectHandler):
    """A redirect is a failure: the key also opens the private inbox, so it is never sent anywhere else
    (as tools/backupoutside.py does)."""
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        raise urllib.error.HTTPError(req.full_url, code, "redirect refused", headers, fp)

OPEN = urllib.request.build_opener(NoRedirect)

def fetch():
    key = os.environ.get("INBOX_PULL_KEY") or ""
    req = urllib.request.Request(URL, headers={"User-Agent": "clubfm-pump", **({"Authorization": "Bearer " + key} if key else {})})
    try:
        with OPEN.open(req, timeout=20) as r:
            if r.status != 200: return None, "status %d" % r.status
            d = json.loads(r.read().decode("utf-8"))
            return (d, "ok") if good(d) else (None, "not a list")
    except urllib.error.HTTPError as e:
        return None, "status %d" % e.code
    except Exception as e:
        return None, type(e).__name__

def main():
    out, cache = sys.argv[1], sys.argv[2]
    d, why = fetch()
    old = load(cache)
    if d is not None and not d and old:
        d, why = None, "empty"
    if d is not None:
        json.dump(d, open(out, "w", encoding="utf-8"), separators=(",", ":"), sort_keys=True)
        if d != old:
            os.makedirs(os.path.dirname(cache) or ".", exist_ok=True)
            json.dump(d, open(cache, "w", encoding="utf-8"), separators=(",", ":"), sort_keys=True)
        print("links:", len(d), "entries")
        return 0
    if old is not None:
        json.dump(old, open(out, "w", encoding="utf-8"), separators=(",", ":"), sort_keys=True)
        print("links: refused or failed (%s); kept the last good list, %d entries" % (why, len(old)))
        return 0
    shown = published(sys.argv[3:])
    json.dump(shown, open(out, "w", encoding="utf-8"), separators=(",", ":"), sort_keys=True)
    print("links: refused or failed (%s) and no good list kept; %d names kept as last shown; ranks and credits wait for the next pass" % (why, len(shown)))
    return 2

def published(paths):
    """tag -> the name the last pass published for that scanner (already public); never cached, never the real list."""
    shown = {}
    for p in paths:
        try: docs = json.load(open(p, encoding="utf-8"))
        except Exception: continue
        for d in docs if isinstance(docs, list) else []:
            if isinstance(d, dict) and isinstance(d.get("inbox"), str) and isinstance(d.get("who"), str) and d["who"]:
                shown.setdefault(d["inbox"][:4], d["who"])
    return shown

if __name__ == "__main__":
    sys.exit(main())

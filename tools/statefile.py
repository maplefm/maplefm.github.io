"""The inbox's lasting state, kept as one small file per scanner instead of one big file.

GitHub refuses any file over 100 MB. data/inbox_state.json reached 94.7 MB on Nov 30 2026, growing about 10 MB a
day, so the next day or two of scanning would have stopped every price update. The same state now lives in a folder:

  data/inbox_state/meta.json         everything but the scanners ("pull" counts and the like)
  data/inbox_state/ids/<id>.json     one scanner each (its hashed id, docs and rows)

A scanner whose file passes BIG is kept as one file per day and kind (Dec 7 2026: the partner's file reached 93.8 MB,
growing 9.5 MB a day; MAX_ROWS_ID in tools/inbox.py only trims the published copy, never this state):

  data/inbox_state/ids/<id>.json     everything but the docs, plus "parts": the doc names in its folder
  data/inbox_state/parts/<id>/*.json one doc each (a day of rows, capped by tools/inbox.py MAX_ROWS_DOC)

Files whose contents did not change are not rewritten, so a pass only commits what moved.

  load(path) and save(path, state) take the old path (data/inbox_state.json). load reads the folder when it is there,
  else the old single file, so the first pass after this change moves the state over with nothing lost.
"""
import json, os, re, shutil

BIG = 40 * 1000 * 1000          # bytes; GitHub refuses a file over 100 MB
SAFE = re.compile(r"^[A-Za-z0-9_-]{1,80}$")


def folder(path):
    return path[:-5] if path.endswith(".json") else path + ".d"


def exists(path):
    return os.path.isdir(os.path.join(folder(path), "ids")) or os.path.exists(path)


def load(path, default=None):
    """The whole state as one dict, from the folder or the old file. Raises when a file is there but can't be read:
    starting from empty would throw away every scanner's history."""
    d = folder(path)
    if os.path.isdir(os.path.join(d, "ids")):
        state = {}
        mp = os.path.join(d, "meta.json")
        if os.path.exists(mp): state = json.load(open(mp, encoding="utf-8"))
        ids = {}
        for f in sorted(os.listdir(os.path.join(d, "ids"))):
            if not f.endswith(".json"): continue
            one = json.load(open(os.path.join(d, "ids", f), encoding="utf-8"))
            me = one["me"]
            if "parts" in one:                              # a part that is missing or broken stops the run too
                me["docs"] = {}
                for key in one["parts"]:
                    part = json.load(open(os.path.join(d, "parts", f[:-5], pname(key)), encoding="utf-8"))
                    if part["key"] != key: raise ValueError("inbox state part " + key + " holds " + str(part["key"]))
                    me["docs"][key] = part["doc"]
            ids[one["sid"]] = me
        state["ids"] = ids
        return state
    if os.path.exists(path): return json.load(open(path, encoding="utf-8"))
    return {"ids": {}} if default is None else default


def _body(obj):
    return json.dumps(obj, separators=(",", ":"), ensure_ascii=False, sort_keys=True)


def _write(p, obj, body=None):
    body = _body(obj) if body is None else body
    if os.path.exists(p):
        try:
            if open(p, encoding="utf-8").read() == body: return False
        except Exception: pass
    tmp = p + ".tmp"
    with open(tmp, "w", encoding="utf-8") as fh: fh.write(body)
    os.replace(tmp, p)
    return True


def fname(sid):
    """a file name for a scanner id: the id itself when it is plain, else a stable hash of it"""
    if SAFE.match(sid): return sid + ".json"
    import hashlib
    return "h" + hashlib.sha256(sid.encode()).hexdigest()[:32] + ".json"


def pname(key):
    """a part's file name: 2026-12-07|watcher-shop -> 2026-12-07_watcher-shop.json"""
    return fname(key.replace("|", "_"))


def save(path, state):
    """Write the state as the folder; scanners no longer in it lose their file; the old single file is removed."""
    d = folder(path); os.makedirs(os.path.join(d, "ids"), exist_ok=True)
    meta = {k: v for k, v in state.items() if k != "ids"}
    changed = int(_write(os.path.join(d, "meta.json"), meta))
    keep = set()
    for sid, me in (state.get("ids") or {}).items():
        f = fname(sid); keep.add(f)
        one = {"sid": sid, "me": me}; body = _body(one); pd = os.path.join(d, "parts", f[:-5])
        if len(body.encode("utf-8")) > BIG and me.get("docs"):
            os.makedirs(pd, exist_ok=True); names = set()
            for key, doc in me["docs"].items():
                names.add(pname(key)); changed += int(_write(os.path.join(pd, pname(key)), {"key": key, "doc": doc}))
            one = {"sid": sid, "me": {k: v for k, v in me.items() if k != "docs"}, "parts": sorted(me["docs"])}
            changed += int(_write(os.path.join(d, "ids", f), one))
            for x in os.listdir(pd):
                if x not in names: os.remove(os.path.join(pd, x)); changed += 1
            continue
        changed += int(_write(os.path.join(d, "ids", f), one, body))
        if os.path.isdir(pd): shutil.rmtree(pd); changed += 1
    for f in os.listdir(os.path.join(d, "ids")):
        if f.endswith(".json") and f not in keep:
            os.remove(os.path.join(d, "ids", f)); changed += 1
            shutil.rmtree(os.path.join(d, "parts", f[:-5]), ignore_errors=True)
    if os.path.exists(path): os.remove(path)
    return changed

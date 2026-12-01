"""The inbox's lasting state, kept as one small file per scanner instead of one big file.

GitHub refuses any file over 100 MB. data/inbox_state.json reached 94.7 MB on Nov 30 2026, growing about 10 MB a
day, so the next day or two of scanning would have stopped every price update. The same state now lives in a folder:

  data/inbox_state/meta.json         everything but the scanners ("pull" counts and the like)
  data/inbox_state/ids/<id>.json     one scanner each (its hashed id, docs and rows)

Each scanner's rows are capped (tools/inbox.py MAX_ROWS_ID), so no one file can reach the limit. Files whose contents
did not change are not rewritten, so a pass only commits the scanners who sent something.

  load(path) and save(path, state) take the old path (data/inbox_state.json). load reads the folder when it is there,
  else the old single file, so the first pass after this change moves the state over with nothing lost.
"""
import json, os, re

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
            ids[one["sid"]] = one["me"]
        state["ids"] = ids
        return state
    if os.path.exists(path): return json.load(open(path, encoding="utf-8"))
    return {"ids": {}} if default is None else default


def _write(p, obj):
    body = json.dumps(obj, separators=(",", ":"), ensure_ascii=False, sort_keys=True)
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


def save(path, state):
    """Write the state as the folder; scanners no longer in it lose their file; the old single file is removed."""
    d = folder(path); os.makedirs(os.path.join(d, "ids"), exist_ok=True)
    meta = {k: v for k, v in state.items() if k != "ids"}
    changed = int(_write(os.path.join(d, "meta.json"), meta))
    keep = set()
    for sid, me in (state.get("ids") or {}).items():
        f = fname(sid); keep.add(f)
        changed += int(_write(os.path.join(d, "ids", f), {"sid": sid, "me": me}))
    for f in os.listdir(os.path.join(d, "ids")):
        if f.endswith(".json") and f not in keep: os.remove(os.path.join(d, "ids", f)); changed += 1
    if os.path.exists(path): os.remove(path)
    return changed

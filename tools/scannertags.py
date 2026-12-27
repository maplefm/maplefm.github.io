"""One lasting tag for each scanner.

A scanner goes by a tag of four letters in names, credits, ranks and scanner health: the first 4 letters of its hashed id,
or, where that tag is in use, a free one made from the rest of the id. data/inbox_state/tags.json (private, next to the
state) keeps which hashed id has which tag, also after a scanner's scans have left the inbox. "" is a tag in use whose
scanner isn't in the list."""
import hashlib, json, os, re, time

HEX = re.compile(r"^[0-9a-f]{4}$")
WAIT = "none"       # no tag yet
A_DAY = 200         # new tags a day; a usual day has a few


def path(statep):
    return os.path.join(statep[:-5] if statep.endswith(".json") else statep + ".d", "tags.json")


def candidates(h):
    """The tags a hashed id can get, best first: its own letters four at a time, then letters of a new hash."""
    for i in (0, 4, 8, 12): yield h[i:i + 4]
    for n in range(100000): yield hashlib.sha256(("tag:%s:%d" % (h, n)).encode()).hexdigest()[:4]


def load(statep):
    """tag -> hashed id, or None when the list was never started. Raises when it is there but isn't a whole list, as the
    state does."""
    p = path(statep)
    if not os.path.exists(p): return None
    book = json.load(open(p, encoding="utf-8"))["ids"]
    bad = [t for t, h in book.items() if not HEX.match(t) or not (h == "" or re.fullmatch(r"[0-9a-f]{16}", h))]
    if bad or not book: raise ValueError("scanner tags: not a whole list")
    return book


def used(credits_path):
    """Every tag with credits or a balance in the credits file."""
    out = set()
    try: c = json.load(open(credits_path, encoding="utf-8"))
    except FileNotFoundError: return out
    for r in [r for w in c.get("weeks") or [] for r in w.get("rows") or []] + list(c.get("balances") or []):
        out |= {str(x)[-4:] for x in list(r.get("watchers") or []) + [r.get("tag") or ""]}
    return {t for t in out if HEX.match(t)}


def give(book, ids, left=None, first=()):
    """Every scanner in the state gets its tag: new ones in the order they came. One that isn't its first 4 letters is
    noted with the scanner ("tag"). Returns (how many are new, how many wait).
    left: how many new ones may still get one today, and only a scanner with a listing that was accepted. The others wait
    (WAIT): nothing of theirs is published, and they get a tag on a later pass. first: tags of linked scanners, who don't
    stand behind the rest. None: no limit, for making the list."""
    has = {h: t for t, h in book.items() if h}; new = wait = 0; todo = []
    for h, me in ids.items():
        if h in has: _note(h, me, has[h])
        else: todo.append((h, me))
    if first: todo.sort(key=lambda x: _free(book, x[0]) not in first)
    for h, me in todo:
        listed = left is None or any(d.get("rows") for d in (me.get("docs") or {}).values())
        t = _free(book, h) if listed and (left is None or new < left) else None
        if t: book[t] = h; new += 1
        else: wait += listed
        _note(h, me, t or WAIT)
    return new, wait


def _free(book, h):
    return next((c for c in candidates(h) if c not in book), None) if len(book) < 65536 else None


def _note(h, me, t):
    if t != h[:4]: me["tag"] = t
    else: me.pop("tag", None)


def of(h, me):
    """The tag of a scanner in the state."""
    return (me or {}).get("tag") or h[:4]


def day_left(state, now):
    """How many new tags are left today (UTC). state["tags"]: {"day", "new", "wait"}."""
    day = time.strftime("%Y-%m-%d", time.gmtime(now)); x = state.get("tags")
    if not isinstance(x, dict) or x.get("day") != day: x = state["tags"] = {"day": day, "new": 0, "wait": 0}
    return max(0, A_DAY - x["new"])


def save(statep, book):
    p = path(statep); os.makedirs(os.path.dirname(p), exist_ok=True); body = json.dumps({"ids": book}, indent=0, sort_keys=True)
    with open(p + ".tmp", "w", encoding="utf-8") as f: f.write(body)
    os.replace(p + ".tmp", p)

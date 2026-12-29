"""Turn the anonymous price inbox (a Google Form whose answers land in a Sheet) into data/inbox.json for the site.

  python tools/inbox.py OUT.json [BLOCK.json] [STATE.json]

Watchers without a token post their new and changed listings, compressed, split into parts when big (older
watchers post whole snapshots; both work). STATE.json is the lasting copy: every upload is folded into it, so the
sheet can be cleared once rows are in. OUT.json is the site's copy, one document per watcher, day and kind.
"""
import sys, os, time, io, csv, json, re, zlib, base64, datetime, urllib.request, hmac, hashlib
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import statefile
import scannertags
import scanstages
try: from salesledger import hook as sales_ledger   # inactive unless SALES_LEDGER_DIR and SALES_LEDGER_SALT are set
except Exception as _e:                              # a broken ledger never stops the pump (counts-only log line)
    sales_ledger = None
    if os.environ.get("SALES_LEDGER_DIR"): print("sales ledger: OFF, could not load (%s)" % type(_e).__name__)

SHEET = "1zRYcSOQPakMtCUQ8dtZX_BcKxVm7YIBbmuEmsi0SG3Q"
GID = "19216923"
CSV_URL = f"https://docs.google.com/spreadsheets/d/{SHEET}/export?format=csv&gid={GID}"
CREW = {"maya", "jack", "matt", "jimmy", "streams", "guest"}
# the names the site takes as the owner's partner feed (board.js sure() and OFF_LADDER_WHO, accuracy.py, health.py,
# sourcewatch.py): nobody else scans under them (Dec 20 2026, P8). The partner's install is found by a fingerprint of
# its hashed id, sha256("clubfm-show-as:" + id), never by its tag: this file is public. Same table as worker/src/names.js.
FEED_NAMES = {"partner", "violetscanner"}
SHOW_AS = {"c68cd4de8b5f0b8bc6d689d3fa0dd29aa76f7dba0a0e7180437bc78d50935b32": "Partner"}
KEEP_DAYS = 14
HV_KEYS = {"rest", "brief", "panel", "nopanel", "busy", "shots", "read", "unread", "matched", "nomatch", "got", "nostats", "cut"}
MAX_ROWS_DOC = 40000          # a full-time scanner reads over 20,000 shop rows a day (Zik, laclac); leave room
HARD_ROWS_DOC = 600000        # while a day is being read, before trim_day picks what stays
KEEP_EACH = (8, 8)            # of every item, this many newest open and newest sold copies always stay
# once a day that went over is past (older than yesterday), open listings in it are mostly gone from the game: it keeps
# its sales and one open copy of each item. Dec 7 2026: without this the boards grew 18% (Windia) and 58% (Zenith)
OLD_ROWS_DOC, OLD_EACH = 16000, (1, 4)
KEEP_BOTH = 2000              # sold rows another scanner reported sold too, kept on top of a day's limit: at most this many
MAX_ROWS_ID = 200000         # per scanner across the kept days; at 80,000 a full-time scanner lost its oldest days within 4 days
# names for watchers whose config.json has none, keyed by the hashed id (hid), never the id itself
NAMES = {"85eefd149a011f8f": "Yinisera"}
# watcher tag (first 4 of the hashed id) -> the in-game name of the Discord account that linked it, from the Worker's
# /public/links. A linked watcher shows under that name whatever it read off the screen.
LINKS = {}
# The published state never holds a watcher's real id or key. Ids are stored hashed, and the signing key a
# watcher registers is stored masked with INBOX_KEY, a repository secret the pump has and the public branch doesn't.
INBOX_KEY = os.environ.get("INBOX_KEY") or ""


def hid(sid):
    return hashlib.sha256(("fm-inbox:" + sid).encode()).hexdigest()[:16]


def mask(key_hex, sid):
    """key xor sha256(INBOX_KEY:sid): recoverable only with the secret"""
    pad = hashlib.sha256((INBOX_KEY + ":" + sid).encode()).digest()
    return bytes(a ^ b for a, b in zip(bytes.fromhex(key_hex), pad)).hex()


def sig_ok(key_hex, m):
    want = hmac.new(bytes.fromhex(key_hex), ("%s|%s|%s|%s|%s" % (m["id"], m["seq"], m["k"], m["n"], m["z"])).encode(), "sha256").hexdigest()
    return hmac.compare_digest(want, str(m.get("sig") or ""))


WORKER_INBOX = "https://api.maplefm.gg/inbox/pull"


# Nov 29 2026: the pull stopped at 50 pages (100,000 posts), oldest first. The Worker keeps 15 days, and once the
# partner's feed (about 2,500 posts an hour) took the store past 100,000, every post after 22:35 UTC was never read:
# the board, sales and the coverage map went quiet while he kept scanning. Now it reads to the end (up to 1,000,000
# posts) and records how far it got, so health.py flags it if it ever stops short again.
PULL_PAGES = 500
PULL = {}
# Dec 22 2026: every pass read all 15 days again (679,000 posts, 340 pages, 2 to 3 minutes of a 6 minute pass), so a new
# listing waited that long before anything looked at it. With INBOX_INCREMENTAL=1 a pass reads only the posts from
# OVERLAP seconds before the newest one the last pass read (parts of one upload can arrive apart), and everything again
# every FULL_EVERY seconds. The stored rows already hold every older post, and reading a post twice changes nothing.
# Where to read from ("next") is part of the stored state, so a pass whose save was lost is read again by the next one.
# Anything unclear (nothing stored, a pull that stopped short, a one-time rebuild still to do) reads everything.
# An upload still missing a part has its posts' ids kept in the stored state ("late") and is read again each time, however
# far reading has moved on, so a part that comes hours later still completes it. Ids only: a post carries its scanner's
# key, which never goes into the archive. There are about two such uploads at a time; past LATE_MAX posts, everything is read.
# Off: take INBOX_INCREMENTAL out of pump.yml.
OVERLAP, FULL_EVERY, LATE_MAX = 3600, 3 * 3600, 20
PULL_IDS = []      # the id of each post fetch_worker_rows gave back, in the same order
LATE = []          # payloads(): which of its rows belong to uploads still missing a part
STG = scanstages.Notes()   # what became of every upload this pass read, by tool and world (tools/scanstages.py)
STG.skip = hid(scanstages.TEST_ID)     # what happens to posts under the made-up scanner is nobody's lost upload


def pull_after(state, now):
    """The post id to read from, or 0 for a full read."""
    p = state.get("pull") or {}
    if os.environ.get("INBOX_INCREMENTAL") != "1" or not state.get("ids") or p.get("capped"): return 0
    if state.get("need_full") or len(state.get("late") or []) > LATE_MAX or not state.get("sales_first") or not 0 <= now - (p.get("full_at") or 0) < FULL_EVERY: return 0
    return int(p.get("next") or 0)


def post_t(x):
    """A post's time in epoch seconds; the Worker sends it as an ISO string."""
    try: return int(datetime.datetime.fromisoformat(str(x[0]).replace("Z", "+00:00")).timestamp())
    except Exception: return 0


def fetch_worker_rows(get=None, start=0, late=()):
    """Posts from the Worker's inbox (watchers from 2026.10.23.3 on), read with INBOX_PULL_KEY. start: only the posts
    after this id (see pull_after), and late: the ids of older ones to read again."""
    key = os.environ.get("INBOX_PULL_KEY") or ""
    if not key and get is None: return []
    def fetch(after):
        req = urllib.request.Request(WORKER_INBOX + "?after=%d" % after, headers={"User-Agent": "maplefm-inbox", "Authorization": "Bearer " + key})
        with urllib.request.urlopen(req, timeout=60) as r:
            return json.load(r)
    get = get or fetch
    out, ids, after, pages, capped = [], [], start, 0, True
    # the Worker takes a read from 0 as the start of a pass (it retires fast lane rows and drops posts over 15 days old
    # by it), so a short read still opens with that one page; its rows are old ones the state already holds
    old, want = [], {i for i in late if 0 < i <= start}
    if start: get(0)
    while start and want:
        j = min(want); page = get(j - 1).get("rows") or []; hit = [x for x in page if x[2] in want]
        old += hit; want -= {x[2] for x in hit} | {j}           # one the Worker no longer has is let go
    for _ in range(PULL_PAGES):
        j = get(after); pages += 1
        rows = j.get("rows") or []
        out += [[x[0], x[1]] for x in rows]; ids += [x[2] if len(x) > 2 else 0 for x in rows]      # no id: "next" stays 0, a full read
        after = j.get("last") or after
        if len(rows) < 2000: capped = False; break
    ts = [post_t(x) for x in out]; newest = max(ts, default=0)
    PULL.clear(); PULL.update({"at": int(time.time()), "pages": pages, "posts": len(out), "capped": capped, "newest": newest,
                               "next": max((i for i, t in zip(ids, ts) if t <= newest - OVERLAP), default=start), "full": not start})
    PULL_IDS[:] = [x[2] for x in old] + ids; out = [[x[0], x[1]] for x in old] + out
    if capped: print("worker inbox: stopped at %d pages; newer posts were not read" % pages)
    return out


def fetch_rows(start=0, late=()):
    rows = []
    try: rows += fetch_worker_rows(start=start, late=late)
    except Exception as e: print("worker inbox:", e)
    # the old Google Sheet inbox is private now; watchers older than 2026.10.23.3 must update to be read
    return rows


def shown_as(sid):
    """The name the partner feed's scans are filed under, whatever it sent; None for every other scanner."""
    return SHOW_AS.get(hashlib.sha256(("clubfm-show-as:" + str(sid)).encode()).hexdigest())


def clean_name(nm, sid, linked=False, tag=None):
    if not linked and shown_as(sid):
        return shown_as(sid)
    nm = re.sub(r"[^A-Za-z0-9 _.\-]", "", str(nm or "")).strip()[:16]
    if not nm:
        return "Guest-" + (tag or sid[:4])
    if nm.lower() in FEED_NAMES or (nm.lower() in CREW and not linked):     # a linked name was checked by the accounts service
        nm = nm + "-" + (tag or sid[:4])
    return nm


def s_(v, n):
    return isinstance(v, str) and 0 < len(v) <= n


def i_(v, lo, hi):
    return isinstance(v, int) and not isinstance(v, bool) and lo <= v <= hi


def why_bad(r):
    """Which required field failed, for the drop count: s, i, p or q, with the kind of bad value (no values kept)."""
    if not isinstance(r, dict): return "not a row"
    out = []
    for k, ok in (("s", s_(r.get("s"), 24)), ("i", s_(r.get("i"), 64)), ("p", i_(r.get("p"), 1, 10**11)), ("q", i_(r.get("q", 1), 1, 32767))):
        if ok: continue
        v = r.get(k)
        kind = "missing" if v is None else "empty" if v == "" else "long" if isinstance(v, str) else "float" if isinstance(v, float) else "zero" if v == 0 else "range" if isinstance(v, int) else type(v).__name__
        out.append(k + " " + kind)
    return ", ".join(out) or "?"


def clean_row(r, now):
    if not isinstance(r, dict):
        return None
    if not (s_(r.get("s"), 24) and s_(r.get("i"), 64) and i_(r.get("p"), 1, 10**11) and i_(r.get("q", 1), 1, 32767)):
        return None
    w = r.get("w")
    if w and w != "Windia" and w not in WORLDS:
        return None                                        # a world the site doesn't keep yet: never mixed into Windia
    o = {"s": r["s"], "i": r["i"], "p": r["p"], "q": r.get("q", 1)}
    if i_(r.get("t"), now - 86400 * (KEEP_DAYS + 1), now + 86400):
        o["t"] = min(r["t"], now)                           # a row cannot be newer than the moment it arrived
    if r.get("so") is True:
        o["so"] = True
    if r.get("k") == "b":
        o["k"] = "b"
    if r.get("ns") == 1:
        o["ns"] = 1                                        # a chat post whose sender's name wasn't sure
    if r.get("mg") in ("sm", "m", "im"):
        o["mg"] = r["mg"]                                  # a megaphone post: sm smega, m megaphone, im item megaphone
    if s_(r.get("r"), 40):
        o["r"] = r["r"]
    if i_(r.get("c"), 1, 40):
        o["c"] = r["c"]
    if isinstance(r.get("x"), dict) and len(r["x"]) <= 30 and all(
            s_(k, 12) and (i_(v, -9999, 99999) or s_(v, 40)) for k, v in r["x"].items()):
        o["x"] = r["x"]
    if isinstance(r.get("xt"), list) and len(r["xt"]) <= 30 and all(s_(v, 80) for v in r["xt"]):
        o["xt"] = r["xt"]
    if s_(r.get("xj"), 40):
        o["xj"] = r["xj"]
    if s_(r.get("xn"), 64):
        o["xn"] = r["xn"]
    if r.get("w") in WORLDS:
        o["w"] = r["w"]
    if s_(r.get("sh"), 60):
        o["sh"] = r["sh"]                                  # the shop's title (partner feed store_name)
    if i_(r.get("sx"), -100000, 100000) and i_(r.get("sy"), -100000, 100000):
        o["sx"], o["sy"] = r["sx"], r["sy"]                # where the shop stands in the room (map x, y)
    return o


def ident(r):
    """A listing is the same listing when seller, item, price, bundle size and side match; _o tells apart
    identical listings in one shop."""
    return json.dumps([r.get("s"), r.get("i"), r.get("p"), r.get("q", 1), r.get("k", ""), r.get("_o", 0)] + ([r["w"]] if r.get("w") else []))


FMROOM = re.compile(r"^FM\d{1,2}$")
# Worlds other than Windia (Zenith opened Nov 18 2026 with its own economy). A watcher set to one tags its rows "w";
# those rows go to their own file, data/inbox-<world>.json, so no Windia price, deal, bot or post ever sees them.
WORLDS = ("Zenith",)
DROPS = {}   # why uploads or rows were dropped this run, folded into the state per day (merge)
def drop(why, n=1): DROPS[why] = DROPS.get(why, 0) + n
WRONGW = [0]   # untagged rows left out of Windia as another world's shop (see publish)
AGAIN = {}     # world -> the sold sightings of listings that are for sale again, which publish leaves out: only what a
               # sale is made of, for data/relisted.json. Only credits read it: the site shows the newer sighting
RESENT = [0]   # sold rows left out of the last publish as resends of a sale already published (see publish)


# Posts from /inbox/simple made before Nov 28 2026 (ver "simple.1") stored the partner's per-item price as if it were
# the whole stack's: "12 at 1.9M each" became 12 for 1.9M, 158K each. Read back, those rows get price x quantity, as
# the Worker writes them from "simple.2" on. Throwing stars and bullets are priced per set, so theirs stay. Stats sent
# at 0 are dropped, as the Worker does from "simple.2" on.
SET_ITEMS = {"hwabi throwing stars", "icicle", "ilbi throwing stars", "kumbi throwing stars", "mokbi throwing stars", "snowball",
             "steely throwing knives", "subi throwing stars", "tobi throwing stars", "wolbi throwing stars", "wooden top"}


def simple1_fix(docs):
    n = 0
    for d in docs:
        for r in (d.get("rows") or []) if isinstance(d, dict) else []:
            if isinstance(r, dict) and isinstance(r.get("x"), dict):   # stats at 0 aren't on the game's popup: dropped
                r["x"] = {k: v for k, v in r["x"].items() if v != 0 or k in ("SLOTS", "UP")}
                if not r["x"]: del r["x"]
            if isinstance(r, dict) and isinstance(r.get("p"), int) and isinstance(r.get("q"), int) and r["q"] > 1 \
                    and str(r.get("i") or "").lower() not in SET_ITEMS and r["p"] * r["q"] <= 10**11:
                r["p"] *= r["q"]; n += 1
    return n


def blank_slots(r):
    """True for stats that say nothing: only upgrade slots and upgrades, both 0, and no exact-read mark. The partner's
    tool sends these when it didn't read the popup; kept, they read as "every slot used, every scroll failed" and
    price the copy as a ruined one."""
    x = r.get("x") if isinstance(r, dict) else None
    if not isinstance(x, dict) or x.get("_ok") or x.get("_ex"): return False
    keys = [k for k in x if not str(k).startswith("_")]
    return bool(keys) and set(keys) <= {"SLOTS", "UP"} and all(x[k] == 0 for k in keys)


def slots_fix(docs):
    n = 0
    for d in docs if isinstance(docs, list) else []:
        for r in (d.get("rows") or []) if isinstance(d, dict) else []:
            if blank_slots(r): del r["x"]; n += 1
    return n


# Rows taken back on the owner's word: (install tag, from, to in unix seconds, why). Empty since Dec 19 2026.
# Its one entry was the owner's call of Nov 28 2026: the partner's posts from 20:19 to 20:45 UTC, when his tool mixed
# up Windia and Zenith (shops seen in Windia for weeks came labelled Zenith, and the other way round). That window is
# past every limit here (posts 15 days, rows KEEP_DAYS), so the entry did nothing and only put his install tag in a
# public file. Anyone replaying archived days (the scan vault keeps Nov 28 uncut) must leave out the partner's rows
# from 1795897140 to 1795898700.
PURGE = []

SIMPLE1_FIXED = [0]
SIMPLE1_SIDS = set()


def clock_fix(me, moved, up, docs, seq, arr):
    """A scanner stamps its reads and its uploads (seq) with its own PC's clock; the server stamps the arrival. Nothing arrives
    before it is sent, so an upload stamped over 30 minutes after its arrival comes from a clock that runs ahead. Its times
    are moved back, so a read keeps its real age and none is newer than its arrival. Returns the seconds moved, 0 when left alone.

    Times are only ever moved back, never forward. An upload stamped long before it arrived is either from a clock that runs
    behind or an old one sent again, and those can't be told apart: its reads keep the times they came with, so an old read
    never looks fresh. A clock that runs behind makes its reads look older than they are, which is the safe side.

    How far ahead: the most this scanner's uploads have shown, measured again after two days ("clk"). One held up on its way shows less, and
    moving it by less would make its reads too new. An upload read before is moved by the same seconds again (`moved`), so
    reading it twice, or somebody sending it again later, changes nothing.
    Left alone when a read is later than the upload that carries it: then the two times don't come from one clock."""
    off = moved[up][1] if up in moved else seq / 1000 - arr
    if not arr or off <= 1800: return 0
    ats = []
    for d in docs:
        try: ats.append(datetime.datetime.fromisoformat(str(d.get("at"))))
        except Exception: pass
    if not ats or any(a.tzinfo is None for a in ats) or max(a.timestamp() for a in ats) > seq / 1000 + 60: return 0
    if up not in moved:
        c = me.get("clk") or [0, 0]
        if off > c[0] or abs(arr - c[1]) > 2 * 86400: c = me["clk"] = [int(off) + 1, arr]
        off = c[0]
    for d in docs:
        try: d["at"] = (datetime.datetime.fromisoformat(str(d.get("at"))) - datetime.timedelta(seconds=off)).isoformat(timespec="seconds")
        except Exception: continue
        for r in d.get("rows") or []:
            if isinstance(r, dict) and isinstance(r.get("t"), int) and not isinstance(r["t"], bool): r["t"] = r["t"] - off
    return off


def payloads(rows, block, now):
    """Complete uploads from the sheet, oldest first: [(sid, name, v, docs, reg, ver, arrival, upload id)]

    Which posts make an upload. A post is one part (k of n) of a scanner's upload (id, seq). Until Dec 2026 the parts
    were kept under (id, seq) alone, so when two different uploads shared it, the later post replaced the earlier one
    before anything read it. It happens: the Worker stamps a partner post with seq = Date.now(), and two posts handled
    in the same millisecond share it (Dec 4-19 2026: 819 rows, 258 of them sold, lost that way). Now:
    - posts are grouped by (id, seq) (the first post's signing key decides, as before: a post with another is skipped),
      then by n: uploads with a different number of parts are different uploads;
    - each part number k keeps every DIFFERENT text it was sent with, each with the first post that carried it; an
      exact resend of a part (same text) adds nothing, so a resent upload is still read once, at its first arrival;
    - when every k has one text (every ordinary upload) the upload is those parts, read exactly as before;
    - when some k has two or more texts, two uploads share the key: every combination of one text per k is tried (in
      arrival order; past 256 combinations only the i-th text of every k together) and each one that is a whole
      upload is kept: it must decode (base64, then zlib, whose Adler-32 checksum fails on parts of two different
      uploads spliced together, with nothing left over) as JSON. So the parts of two uploads are never mixed, two
      different complete uploads are both read, and one that is still missing a part is left for a later pass
      while the complete one is read now; the same bytes found twice are one upload;
    - an upload is "incomplete" (counted, as before) when some k of its (id, seq, n) has no post at all.
    Each upload takes its name, version, key and arrival from the earliest post among its own parts, and is ordered by
    seq, then by that post. Its id for the sales ledger is seq and the CRC-32 of its bytes, so two uploads that share
    a key have different ids and a resend has the same one."""
    groups = {}; LATE.clear(); STG.clear()
    for i, row in enumerate(rows):
        if len(row) < 2:
            continue
        try:
            m = json.loads(row[1])
        except Exception:
            continue
        if not isinstance(m, dict) or m.get("v") not in (1, 2, 3):
            continue
        sid, seq, k, n, z = m.get("id"), m.get("seq"), m.get("k"), m.get("n"), m.get("z")
        if not (isinstance(sid, str) and re.fullmatch(r"[0-9a-f]{16}", sid)) or (hid(sid) in block or sid in block) and sid != scanstages.TEST_ID:
            continue
        try: arr = int(datetime.datetime.fromisoformat(str(row[0]).replace("Z", "+00:00")).timestamp())   # when the server received it
        except Exception: arr = 0
        tool = scanstages.tool(m, bool(shown_as(sid))); up = scanstages.upload_id(sid, seq)
        if not (i_(seq, 0, scanstages.SEQ_MAX) and i_(n, 1, 8) and i_(k, 0, n - 1) and isinstance(z, str)):
            STG.bad(up, hid(sid), arr, tool, "form"); continue
        reg = m.get("reg") if m.get("v") == 3 else None
        if m.get("v") == 3:
            if not (isinstance(reg, str) and re.fullmatch(r"[0-9a-f]{64}", reg)) or not sig_ok(reg, m):
                if sid != scanstages.TEST_ID: drop("bad signature")
                STG.bad(up, hid(sid), arr, tool, "signature"); continue   # a v3 post that doesn't verify against its own key is junk
        g = groups.setdefault((sid, seq), {"reg": reg, "n": {}})
        if g["reg"] != reg:
            STG.bad(up, hid(sid), arr, tool, "key"); continue
        g["n"].setdefault(n, {}).setdefault(k, {}).setdefault(z, {
            "i": i, "nm": m.get("nm") or m.get("ign"), "v": m.get("v"), "reg": reg, "raw_ver": str(m.get("ver") or ""), "arr": arr, "tool": tool,
            "ver": str(m.get("ver") or "")[:24] if re.fullmatch(r"[0-9.]{4,24}", str(m.get("ver") or "")) else ""})

    def combos(cands):
        total = 1
        for c in cands: total *= len(c)
        if total > 256:
            for x in range(max(len(c) for c in cands)): yield [c[min(x, len(c) - 1)] for c in cands]
            return
        idx = [0] * len(cands)
        while True:
            yield [c[j] for c, j in zip(cands, idx)]
            d = len(idx) - 1
            while d >= 0 and idx[d] == len(cands[d]) - 1: idx[d] = 0; d -= 1
            if d < 0: return
            idx[d] += 1

    found = []
    for (sid, seq), g in groups.items():
        for n, ks in g["n"].items():
            if len(ks) != n:
                LATE.extend(meta["i"] for texts in ks.values() for meta in texts.values())
                if sid != scanstages.TEST_ID: drop("incomplete upload")
                p = min((meta for texts in ks.values() for meta in texts.values()), key=lambda meta: meta["i"])
                STG.bad(scanstages.upload_id(sid, seq), hid(sid), p["arr"], p["tool"], "incomplete"); continue
            cands = [list(ks[k].items()) for k in range(n)]
            shared = any(len(c) > 1 for c in cands)     # two uploads under one key: only whole ones count
            seen = set()
            for pick in combos(cands):
                try:
                    blob = base64.b64decode("".join(z for z, _ in pick))
                    if shared:
                        d = zlib.decompressobj(); raw = d.decompress(blob, 8_000_001)
                        if not d.eof or d.unused_data or d.unconsumed_tail: continue
                    else:
                        raw = zlib.decompress(blob, bufsize=1 << 20)
                    if len(raw) > 8_000_000:
                        continue
                    docs = json.loads(raw)
                except Exception:
                    continue
                if blob in seen: continue
                seen.add(blob)
                p = min((meta for _, meta in pick), key=lambda meta: meta["i"])
                if isinstance(docs, list): found.append((seq, p["i"], sid, p, docs, blob))
            if not seen:
                p = min((meta for c in cands for _, meta in c), key=lambda meta: meta["i"])
                STG.bad(scanstages.upload_id(sid, seq), hid(sid), p["arr"], p["tool"], "unreadable")
    out = []
    for seq, _, sid, p, docs, blob in sorted(found, key=lambda x: (x[0], x[1])):
        docs = [dict(d, rows=d["rows"] if isinstance(d.get("rows"), list) else [{}] if d.get("rows") else []) for d in docs if isinstance(d, dict)]
        # the upload's id for the sales ledger (tools/salesledger/hook.py): its seq and a CRC-32 of its bytes
        uid = seq << 32 | zlib.crc32(blob)
        up = scanstages.upload_id(sid, seq); STG.up[(sid, uid)] = (up, p["tool"])
        # a test scan (tools/scantest.py) goes through all of the above like a player's, and stops here: no price, count,
        # name or list ever holds it, nor what somebody else posts under the made-up scanner
        if sid == scanstages.TEST_ID:
            STG.test(docs, p, lambda r: clean_row(r, now)); continue
        if p.get("raw_ver") == "simple.1": SIMPLE1_FIXED[0] += simple1_fix(docs); SIMPLE1_SIDS.add(sid)
        if str(p.get("raw_ver") or "").startswith("simple."): slots_fix(docs)
        out.append((sid, p["nm"], p["v"], docs, p["reg"], p["ver"], p.get("arr") or 0, uid))
    return out


def listing(r):
    """The listing a row speaks of, whoever read it: seller, item, price, bundle size and world."""
    return (str(r.get("s") or "").lower(), str(r.get("i") or "").lower(), r.get("p"), r.get("q") or 1, r.get("w") or "")


def sold_elsewhere(ids):
    """day -> {listing: the scanners who reported it sold}, from shop days that were never over the limit (so one busy
    feed never makes another busy feed keep everything)."""
    out = {}
    for h, me in ids.items():
        for key, doc in me["docs"].items():
            day, src = key.split("|", 1)
            if src != "watcher-shop" or key in (me.get("trim") or {}) or len(doc["rows"]) > MAX_ROWS_DOC: continue
            for r in doc["rows"].values():
                if (r.get("so") or r.get("st")) and r.get("k") != "b": out.setdefault(day, {}).setdefault(listing(r), set()).add(h)
    return out


def sold_time(r, got):
    """When a scanner saw this row sold: its own time, but no more than half an hour before the pump had it (credits.py)."""
    return max(int(r.get("t") or 0), int(got) - 1800)


def near(both, h, key):
    """The listings another scanner than h reported sold on a shop day's date, the day before or the day after."""
    day, src = key.split("|", 1); got = set()
    if src != "watcher-shop" or not both: return got
    d = datetime.date.fromisoformat(day)
    for n in (-1, 0, 1):
        got |= {k for k, who in both.get((d + datetime.timedelta(days=n)).isoformat(), {}).items() if who - {h}}
    return got


def trim_day(rows, cap=None, each=None, sales_first=False, both=()):
    """A scanner's day, cut to cap rows: the newest few of every item (open and sold apart, each world apart), then
    whatever was seen last (sales_first: every sale before any more open listings). Until Dec 7 2026 the first 40,000 rows of the UTC day stayed and the rest were dropped: the
    partner sends 200,000 to 280,000 a day, so nothing he found between about 9 PM and 7 PM Eastern was ever stored.
    both: listings another scanner reported sold; their sold rows (st: seen sold, then listed again) stay as well, on top
    of cap (the newest KEEP_BOTH)."""
    cap = MAX_ROWS_DOC if cap is None else cap; each = KEEP_EACH if each is None else each
    if len(rows) <= cap: return rows
    seen, order = {}, []
    for k, r in sorted(rows.items(), key=lambda kv: (-int(kv[1].get("t") or 0), kv[0])):
        so = bool(r.get("so")); g = (r.get("i"), r.get("w") or "", so); n = seen[g] = seen.get(g, 0) + 1
        order.append((n if n <= each[so] else max(each) + (1 if so or not sales_first else 2), len(order), k))
    order.sort()
    more = sorted((o[1], o[2]) for o in order[cap:] if both and (rows[o[2]].get("so") or rows[o[2]].get("st")) and listing(rows[o[2]]) in both)[:KEEP_BOTH]
    return {k: rows[k] for k in [o[2] for o in order[:cap]] + [k for _, k in more]}


def merge(state, rows, block=()):
    """Fold new uploads into the lasting copy. Uploads only add or refresh listings, so the same upload
    read twice changes nothing, and sheet rows can be cleared once they are in."""
    now = int(datetime.datetime.now(datetime.timezone.utc).timestamp())
    cutoff = (datetime.date.today() - datetime.timedelta(days=KEEP_DAYS)).isoformat()
    closed = (datetime.datetime.now(datetime.timezone.utc).date() - datetime.timedelta(days=1)).isoformat()
    ids = state.setdefault("ids", {})
    # older states were keyed by the raw id; move them under the hashed id once
    for sid in [k for k in ids if not ids[k].get("h")]:
        me = ids.pop(sid); me["h"] = 1; ids[hid(sid)] = me
    for h in ids:
        if not ids[h].get("nm") and h in NAMES:
            ids[h]["nm"] = NAMES[h]
    got = payloads(rows, block, now)
    try: ledger = sales_ledger.from_env(now) if sales_ledger else None   # None (does nothing) unless the job sets
    except Exception: ledger = None       # SALES_LEDGER_DIR and SALES_LEDGER_SALT; it catches its own errors after this
    # once: stored rows with blank slot stats (see blank_slots) lose them; new posts are cleaned as they're read
    if not state.get("slots0_cleaned"):
        n = 0
        for h in ids:
            for doc in ids[h].get("docs", {}).values():
                for r in (doc.get("rows") or {}).values():
                    if blank_slots(r): del r["x"]; n += 1
        state["slots0_cleaned"] = int(now); print("blank slot stats dropped from", n, "stored rows")
    # once per sender: the rows stored from its "simple.1" posts carry the wrong price, so its stored rows are dropped
    # and rebuilt from its posts, which the Worker keeps 15 days (longer than the 14 days of rows kept here). The fetch
    # returns every post or none, so this only runs when all of them are in hand.
    redo = state.setdefault("simple1_rebuilt", [])
    for sid in sorted(SIMPLE1_SIDS):
        h = hid(sid)
        if PULL.get("full") is False:                    # a short read doesn't hold all its posts: the next pass reads everything
            if h not in redo and h in ids: state["need_full"] = 1
            continue
        if h not in redo and h in ids:
            print("rebuilding", h[:4], "from its posts:", sum(len(d.get("rows") or {}) for d in ids[h].get("docs", {}).values()), "stored rows dropped")
            ids[h]["docs"] = {}
            redo.append(h)
    # once: past days cut on Dec 7 2026 before sales came first are read again from their posts, which the Worker still
    # has; only when this pull brought everything
    if not state.get("sales_first") and got and PULL.get("posts") and not PULL.get("capped") and PULL.get("full") is not False:
        for me in ids.values(): me.pop("trim", None)
        state["sales_first"] = int(now)
    moved = (state.get("stages") or {}).get("moved") or {}
    before = {}   # (scanner, day copy) -> {row key: the row as it stood before this pass}, for rows this pass rewrote
    for sid, nm, v, docs, reg, ver, arr, *up in got:
        h, up = hid(sid), (up[0] if up else None)
        sup, tool = STG.up.get((sid, up)) or ("", ""); kept, news, cut = 0, {}, False
        me = ids.setdefault(h, {"nm": "", "docs": {}, "h": 1})
        # the first key a watcher registers is pinned; a post under this id with another key, or with none once
        # a key is pinned, is someone else and is dropped. Without INBOX_KEY nothing can be pinned or checked.
        if INBOX_KEY:
            if reg:
                if me.get("key") and not hmac.compare_digest(me["key"], mask(reg, sid)):
                    drop("key changed: " + h[:4]); STG.bad(sup, hid(sid), arr, tool, "key", docs); continue
                if not me.get("key"):
                    me["key"] = mask(reg, sid)
            elif me.get("key"):
                drop("no key: " + h[:4]); STG.bad(sup, hid(sid), arr, tool, "key", docs); continue
        if tool: me["tool"] = tool
        sent = (up or 0) >> 32                          # the upload's number: the PC's clock when it was sent, in ms
        off = clock_fix(me, moved, sup, docs, sent, arr) if sup else 0
        if off: STG.moved[sup] = [arr if sup not in moved else moved[sup][0], off]
        if ver:                                         # the watcher version it runs, and when we last heard from it
            me["ver"] = ver; me["vt"] = now
        if nm:                                          # an empty name never wipes the one we already know
            me["nm"] = str(nm)[:16]
        if not me["nm"] and h in NAMES:
            me["nm"] = NAMES[h]
        for d in docs[:20]:
            if not isinstance(d, dict) or d.get("src") not in ("watcher-shop", "watcher-chat"):
                continue
            at = str(d.get("at", ""))
            try:
                t = datetime.datetime.fromisoformat(at)
            except Exception:
                continue
            if at[:10] < cutoff and arr and at[:10] >= (datetime.date.fromtimestamp(arr) - datetime.timedelta(days=KEEP_DAYS)).isoformat():
                cut = True; continue                    # in date when it came, past its days now: aged out, not a failed upload
            if at[:10] < cutoff or t.timestamp() > now + 86400:
                STG.bad(sup, hid(sid), arr, tool, "clock" if arr and abs(sent / 1000 - arr) > 86400 else "date", docs); continue
            key = at[:10] + "|" + d["src"]
            # a day already cut to size and over: its posts were all read while it was open (two days of slack for late ones)
            tr = (me.get("trim") or {}).get(key)
            if tr and at[:10] < closed and arr and arr <= tr["at"]: cut = True; continue
            doc = me["docs"].setdefault(key, {"at": at, "rows": {}})
            if at > doc["at"]:
                doc["at"] = at
            # hover counts for the day (watcher 2026.10.28+): cumulative, so keep the larger of each
            if isinstance(d.get("hv"), dict):
                hvd = doc.setdefault("hv", {})
                for k, n in list(d["hv"].items())[:16]:
                    if k in HV_KEYS and isinstance(n, int) and 0 <= n <= 1000000: hvd[k] = max(hvd.get(k, 0), n)
            occ = {}
            for r in (d.get("rows") or [])[:MAX_ROWS_DOC]:
                c = clean_row(r, now)
                if not c:
                    drop("bad row: " + h[:4] + " (" + why_bad(r) + ")"); continue
                kept += 1
                if not c.get("so"): news[c.get("w") or "Windia"] = max(news.get(c.get("w") or "Windia", 0), c.get("t") or 0)
                if v in (2, 3) and i_(r.get("_o"), 0, 999):   # the watcher numbers identical listings in a shop
                    c["_o"] = r["_o"]
                else:                                   # old whole-snapshot uploads: number repeats in order
                    k0 = json.dumps([c.get("s"), c.get("i"), c.get("p"), c.get("q", 1), c.get("k", "")])
                    c["_o"] = occ.get(k0, 0); occ[k0] = c["_o"] + 1
                ik = ident(c)
                old = doc["rows"].get(ik)
                if old is None and len(doc["rows"]) >= HARD_ROWS_DOC:
                    drop("day cap: " + h[:4])
                    if ledger: ledger.see(h, arr, dict(c, fs=now, **({"ss": now} if c.get("so") else {})), now, up)
                    continue
                # when the pump first saw this listing, and first saw it sold: a claimed time earlier than that is
                # a watcher's word, and credits trust the pump's clock over it
                c["fs"] = (old or {}).get("fs") or now
                if c.get("so"):
                    c["ss"] = (old or {}).get("ss") or now
                # a sender rebuilt from its posts (simple1_rebuilt): its rows were stored again at rebuild time, so first
                # seen is the post's own arrival at the server, never later (scanner health read them as an hour late)
                if arr and h in redo:
                    c["fs"] = min(c["fs"], arr)
                    if c.get("so"): c["ss"] = min(c["ss"], arr)
                elif old and old.get("ss"):
                    c["ss"] = old["ss"]
                if ledger: ledger.see(h, arr, c, now, up)   # every sale reaches the ledger before trim_day can cut the day
                if old is None or c.get("t", 0) >= old.get("t", 0):
                    if old and not c.get("so"):     # sold before, for sale again: st keeps when it was seen sold
                        sold = sold_time(old, old.get("ss") or 0) if old.get("so") else old.get("st")
                        if sold: c["st"] = sold
                    if old != c: before.setdefault((h, key), {}).setdefault(ik, old)
                    doc["rows"][ik] = c
                elif c.get("so") and not old.get("so") and not old.get("st"):   # the older, sold sighting came second
                    before.setdefault((h, key), {}).setdefault(ik, old)
                    doc["rows"][ik] = dict(old, st=sold_time(c, min(c["ss"], arr or c["ss"])))
        if kept: me["kept"] = 1; STG.good(sup, arr, tool, news)
        elif not cut and any(isinstance(d, dict) and d.get("rows") for d in docs): STG.bad(sup, hid(sid), arr, tool, "rows", docs)
    # rows taken back on the owner's word (scanner tag, from, to: unix seconds of the scan). The posts stay in the
    # Worker's inbox for 15 days, so this is a hold, not a loss.
    for tag, t0, t1, why in PURGE:
        n = 0
        for h in ids:
            if h[:4] != tag: continue
            for doc in ids[h].get("docs", {}).values():
                for k in [k for k, r in doc["rows"].items() if t0 <= int(r.get("t") or 0) <= t1]:
                    del doc["rows"][k]; n += 1
        if n: print("taken back:", n, "rows,", why)
    # each scanner's day cut to MAX_ROWS_DOC; "trim" keeps how many were sent, for scanner health
    both = sold_elsewhere(ids)
    for h, me in ids.items():
        for key, doc in me["docs"].items():
            n = len(doc["rows"])
            # only a day that went over is cut again once it's past; an ordinary scanner's days stay whole
            old = key[:10] < closed and (n > MAX_ROWS_DOC or key in (me.get("trim") or {}))
            doc.pop("top", None)
            size, each = (OLD_ROWS_DOC, OLD_EACH) if old else (MAX_ROWS_DOC, KEEP_EACH)
            if n <= size: continue
            doc["rows"] = trim_day(doc["rows"], size, each, old, near(both, h, key))
            # how many stayed on top of the limit, by world ("" is Windia): publish doesn't count them against MAX_ROWS_ID
            for x in list(doc["rows"].values())[size:]:
                top = doc.setdefault("top", {}); top[x.get("w") or ""] = top.get(x.get("w") or "", 0) + 1
            was = (me.setdefault("trim", {}).get(key) or {}).get("sent", 0)
            me["trim"][key] = {"at": now, "sent": max(n, was)}
        for key in [k for k in me.get("trim", {}) if k not in me["docs"] or k[:10] < cutoff]: del me["trim"][key]
    # u: when this day's copy last changed, late rows included. Judged on how the pass ends, not on each write: every
    # pass rereads 15 days of posts, and two posts with the same listing at the same second but a different detail
    # rewrote it back and forth, so days from two weeks ago counted as new on every pass and "only what's new"
    # (/data/live?after=) sent nearly the whole history and ran the Worker out (Dec 8 2026).
    for (h, key), rows0 in before.items():
        doc = ids[h]["docs"].get(key)
        if doc and any(doc["rows"].get(k) != r for k, r in rows0.items()): doc["u"] = now
    scanstages.fold(state, STG, now)
    # drops by day, kept for the daily scanner health check
    if DROPS:
        dd = state.setdefault("drops", {}).setdefault(datetime.date.today().isoformat(), {})
        for k, n in DROPS.items(): dd[k] = dd.get(k, 0) + n
        DROPS.clear()
    for day in [d for d in state.get("drops", {}) if d < cutoff]: del state["drops"][day]
    if ledger: ledger.finish(now)
    # forget old days and blocked watchers
    for sid in list(ids):
        if sid in block:
            del ids[sid]; continue
        for key in [k for k in ids[sid]["docs"] if k[:10] < cutoff]:
            del ids[sid]["docs"][key]
        if not ids[sid]["docs"]:
            del ids[sid]
    return state


def publish(state, world=None):
    """The site's copy: one document per watcher, day and kind, with the watcher's name as who. world=None gives
    Windia's rows (no "w"), world="Zenith" gives only that world's rows."""
    names, taken = {}, {}
    # linked names are taken from the start, whatever order the scanners come in
    theirs = {clean_name(v, k, True).lower() for k, v in LINKS.items()}
    tag = {sid: scannertags.of(sid, me) for sid, me in state.get("ids", {}).items()}
    state = dict(state, ids={sid: me for sid, me in state.get("ids", {}).items() if tag[sid] != scannertags.WAIT})
    for sid in sorted(state.get("ids", {})):
        linked = LINKS.get(tag[sid])
        nm = clean_name(linked or state["ids"][sid].get("nm"), sid, bool(linked), tag[sid])
        # two scanners can share a name only when both are linked to the same Discord account (FM Watcher and the
        # browser scanner, or two PCs); any other clash gets the scanner's tag, so nobody shows under someone else's name
        owner = "link:" + linked.lower() if linked else sid
        if (nm.lower() in taken and taken[nm.lower()] != owner) or (not linked and nm.lower() in theirs):
            nm = nm[:11] + "-" + tag[sid]
        taken.setdefault(nm.lower(), owner)
        names[sid] = nm
    # A shop with no room read gets one only when a scanner (itself included) placed the same seller on the same channel within
    # 6 hours in exactly one room. Marked ri (room inferred), so the site says "likely". Worked out each run from the
    # stored rows, never written back, so it can be switched off or changed without touching the data.
    seen = {}
    for sid, me in state.get("ids", {}).items():
        for key, doc in me["docs"].items():
            if not key.endswith("|watcher-shop"): continue
            for r in doc["rows"].values():
                if r.get("w") == world and FMROOM.match(str(r.get("r") or "")) and r.get("c") and not r.get("ri"):
                    seen.setdefault((str(r.get("s", "")).lower(), r["c"]), []).append((r.get("t", 0), r["r"], sid))
    def infer(r, sid):
        if FMROOM.match(str(r.get("r") or "")) or not r.get("c") or r.get("ri"): return r
        rooms = {rm for t, rm, s2 in seen.get((str(r.get("s", "")).lower(), r["c"]), ()) if abs(t - r.get("t", 0)) <= 6 * 3600}
        if len(rooms) == 1: r["r"] = rooms.pop(); r["ri"] = 1
        return r
    # A sold slot stays in a shop until its owner collects the mesos, so a scanner who passes the shop again sends the
    # same sale again. A watcher remembers what it sent; the partner's feed (and any sender) may not, and a resend that
    # lands on a later day file is a second row. Within one day the copies already share a key (ident). Across days, a
    # sold row is the same sale as one this sender already has when seller, item, price, bundle, side, stats, world
    # and slot order all match and the earlier copy was last seen no more than 24 hours before this one was first
    # seen. Chained, so a slot seen sold for three days is one sale. Only the first copy is published. Worked out each
    # run, never written back (owner approved, Nov 28 2026).
    resent = set()
    for sid, me in state.get("ids", {}).items():
        last = {}
        for key in sorted(me["docs"]):
            if not key.endswith("|watcher-shop"): continue
            for k in sorted(me["docs"][key]["rows"]):
                r = me["docs"][key]["rows"][k]
                if not r.get("so"): continue
                sk = json.dumps([str(r.get("s", "")).lower(), r.get("i"), r.get("p"), r.get("q", 1), r.get("k", ""),
                                 r.get("_o", 0), r.get("w") or "", r.get("x")], sort_keys=True)
                t0, t1 = int(r.get("fs") or r.get("t") or 0), int(r.get("t") or 0)
                prev = last.get(sk)
                if prev is not None and prev[0] != key and 0 <= t0 - prev[1] <= 86400:
                    resent.add((sid, key, k))
                    last[sk] = (prev[0], max(prev[1], t1))
                else:
                    last[sk] = (key, t1)
    RESENT[0] = len(resent)
    # A world label can drop (Nov 29 2026: the partner's Zenith rows came untagged from 04:26 UTC, so Zenith shops
    # showed on Windia's board). A shop a scanner read tagged Zenith within the last day, sent again by the same scanner
    # with no tag, is that world's shop with its label lost: left out of Windia. Not moved to Zenith either, since a
    # missing price is better than a wrong one. Matched by seller and shop title, or seller, channel, room, item and
    # price when the title wasn't read. Worked out each run, never written back.
    def shopk(r):
        sh = str(r.get("sh") or "").strip().lower()
        return (str(r.get("s", "")).lower(), "t:" + sh) if sh else (str(r.get("s", "")).lower(), "c:%s|%s|%s|%s" % (r.get("c"), r.get("r"), r.get("i"), r.get("p")))
    other = {}
    if world is None:
        for sid, me in state.get("ids", {}).items():
            for key, doc in me["docs"].items():
                if not key.endswith("|watcher-shop"): continue
                for r in doc["rows"].values():
                    if r.get("w") in WORLDS:
                        t = int(r.get("t") or 0); k2 = (sid,) + shopk(r)
                        other.setdefault(k2, []).append(t)
    def lost_label(sid, r):
        ts = other.get((sid,) + shopk(r))
        return bool(ts) and any(abs(int(r.get("t") or 0) - t) <= 86400 for t in ts)
    wrongw = 0
    out, again = [], []
    for sid, me in state.get("ids", {}).items():
        total = 0
        for key in sorted(me["docs"], reverse=True):
            day, src = key.split("|", 1)
            doc = me["docs"][key]
            rows, sold = [], []
            for k in sorted(doc["rows"]):              # a fixed order, so an unchanged copy writes the same file
                if doc["rows"][k].get("w") != world or (sid, key, k) in resent: continue
                if other and src == "watcher-shop" and lost_label(sid, doc["rows"][k]): wrongw += 1; continue
                r = dict(doc["rows"][k]); r.pop("_o", None)
                if r.get("st"): sold.append(dict({f: r[f] for f in ("s", "i", "p", "q", "k", "w") if f in r}, t=r.pop("st"), so=True))
                rows.append(infer(r, sid) if src == "watcher-shop" else r)
            if not rows and (world or doc["rows"]): continue   # every row was another world's
            total += max(0, len(rows) - (doc.get("top") or {}).get(world or "", 0))
            if total > MAX_ROWS_ID:
                break
            o = {"at": doc["at"], "src": src, "rows": rows, "who": names[sid], "inbox": tag[sid], "day": day}
            if doc.get("u"): o["u"] = doc["u"]
            if me.get("ver"): o["ver"] = me["ver"]
            if doc.get("hv"): o["hv"] = doc["hv"]
            out.append(o)
            if sold: again.append({"at": doc["at"], "src": src, "rows": sold, "who": names[sid], "inbox": tag[sid], "day": day})
    if world is None: WRONGW[0] = wrongw
    AGAIN[world] = again
    out.sort(key=lambda d: (d["at"], d["who"], d["src"]))
    return out


def build(rows, block=()):
    """Everything from scratch, from sheet rows alone."""
    return publish(merge({"ids": {}}, rows, block))


def main():
    out = sys.argv[1]
    block = set()
    if len(sys.argv) > 2 and os.path.exists(sys.argv[2]):
        try:
            block = set(json.load(open(sys.argv[2])))
        except Exception:
            pass
    statep = sys.argv[3] if len(sys.argv) > 3 else None
    if len(sys.argv) > 4 and os.path.exists(sys.argv[4]):
        try:
            for k, v in (json.load(open(sys.argv[4])) or {}).items():
                if isinstance(v, str) and v and not str(k).startswith("stream:"): LINKS[str(k)[:4]] = v
        except Exception:
            pass
    state = {"ids": {}}
    # one file per scanner (tools/statefile.py, Dec 1 2026: the single file reached 95 of GitHub's 100 MB). A state
    # that is there but can't be read stops the run: starting from empty would throw away every scanner's history
    if statep and statefile.exists(statep):
        state = statefile.load(statep)
    now = int(time.time())
    if statep:                                              # the test scans really sent (tools/scantest.py); no other counts
        try: STG.sent = {str(x["n"]) for x in json.load(open(os.path.join(os.path.dirname(statep), "scan-test.json"), encoding="utf-8"))}
        except Exception: STG.sent = set()
    start = pull_after(state, now)
    rows = fetch_rows(start, state.get("late") or []) if start else fetch_rows()
    if PULL.get("full"): state.pop("need_full", None)
    had = {h[:4] for h in state.get("ids", {})}             # its scanners before this pass
    state = merge(state, rows, block)
    if statep:                                              # each scanner's tag (tools/scannertags.py)
        book = scannertags.load(statep)
        if book is None: book = dict.fromkeys(scannertags.used(os.path.join(os.path.dirname(statep), "credits.json")) - had, "")
        new, wait = scannertags.give(book, state["ids"], scannertags.day_left(state, now), LINKS)
        state["tags"]["new"] += new; state["tags"]["wait"] = wait
        if new: scannertags.save(statep, book)
        if wait: print("scanners waiting for a tag:", wait)
    if PULL:
        # posts and pages stay the last full read's: scanner health warns by them before the Worker's store outgrows the pull
        was = state.get("pull") or {}
        rec = dict(PULL, full_at=now if PULL["full"] else was.get("full_at") or 0)
        if not PULL["full"]: rec.update(posts=was.get("posts") or 0, pages=was.get("pages") or 0, new=PULL["posts"], newest=PULL["newest"] or was.get("newest") or 0)
        state["pull"] = rec
        if len(PULL_IDS) == len(rows): state["late"] = sorted({PULL_IDS[i] for i in LATE} - {0})
        print("worker inbox:", "read everything" if PULL["full"] else "read what's new,", PULL["posts"], "posts")
    if statep:
        statefile.save(statep, state)
    docs = publish(state)
    json.dump(docs, open(out, "w", encoding="utf-8"), separators=(",", ":"), ensure_ascii=False)
    for w in WORLDS:                                       # data/inbox-zenith.json, written even when empty
        wd = publish(state, w)
        json.dump(wd, open(out.replace(".json", "-" + w.lower() + ".json"), "w", encoding="utf-8"), separators=(",", ":"), ensure_ascii=False)
        if wd: print(w + ":", len(wd), "documents,", sum(len(d["rows"]) for d in wd), "rows")
    both = [d for w in (None,) + WORLDS for d in AGAIN[w]]
    json.dump(both, open(os.path.join(os.path.dirname(out), "relisted.json"), "w", encoding="utf-8"), separators=(",", ":"), ensure_ascii=False)
    print("sold, then for sale again:", sum(len(d["rows"]) for d in both))
    print(len(docs), "documents,", sum(len(d["rows"]) for d in docs), "rows, from", len(state.get("ids", {})), "watchers")
    print("resent sold slots left out:", RESENT[0])
    print("untagged rows from another world's shops left out of Windia:", WRONGW[0])
    if SIMPLE1_FIXED[0]: print("simple.1 rows given price x quantity:", SIMPLE1_FIXED[0])


if __name__ == "__main__":
    main()

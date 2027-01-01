"""What became of every scan upload, by tool and world: kept, or thrown away and why (Dec 23 2026).

tools/inbox.py reads the uploads the server stored. Every upload ends in one of two places in the private state
("stages"), once each however often it is read again:
  last    per tool and world: when the newest kept upload arrived, and the newest open listing it held
  lost    an upload nothing was kept from: when, which tool, one of REASONS, 1 when the scanner has had scans kept before
          (0: a new one, or junk somebody posted), and its world ("" when it can't be read). Forgotten after KEEP_LOST, or when
          a later read keeps it (a missing part that arrived)
  moved   uploads whose PC clock ran ahead, kept with their times put right: when, and by how many seconds (inbox.py clock_fix)
  test    the made-up scans of tools/scantest.py, as they came out: which world, when. Never a price, count or name. Only the
          numbers really sent (scan-test.json, private) are kept
No scanner id, name or seller is written here. tools/scanwatch.py turns this into alarms."""
import datetime, hashlib, os

TEST_ID = "0" * 16                 # the made-up scanner; on the block list too, so the server and older readers skip it
SEQ_MAX = 4102444800000            # an upload number is the PC's clock in ms; past the year 2100 it is junk
TOOLS = ("main", "watcher", "browser", "tool")
REASONS = {"form": "not a readable upload", "signature": "its signature didn't match", "key": "sent with another key than before",
           "incomplete": "a part never arrived", "unreadable": "could not be unpacked", "date": "its dates are outside the kept 14 days",
           "clock": "dates outside the kept 14 days, stamped over a day away from when it arrived: a wrong PC clock, or an old upload",
           "rows": "none of its rows could be used"}
KEEP_LOST, KEEP_TEST, MAX_LOST, INCOMPLETE_AFTER = 15 * 86400, 86400, 2000, 3600       # the server keeps uploads for 15 days


def tool(m, main=False):
    """main: the main feed. watcher: FM Watcher. browser: the browser scanner. tool: another program on the simple inbox."""
    if main: return "main"
    if str(m.get("ver") or "").startswith("simple."): return "tool"
    return "browser" if m.get("via") == "b" else "watcher"


def world(docs):
    """The one world an upload's rows name, "" when they name two or none can be read."""
    ws = {str(r.get("w") or "Windia") for d in docs if isinstance(d, dict) for r in d.get("rows") or [] if isinstance(r, dict)}
    return ws.pop() if len(ws) == 1 and ws <= {"Windia", "Zenith"} else ""


def running(now, path=os.path.join(os.path.dirname(os.path.abspath(__file__)), "scanwatch.on")):
    """Is the scan check switched on at this moment? tools/scanwatch.on holds "<start> <end>" (UTC, 2027-01-02T17:00Z): it runs
    between the two and ends by itself. Anything else in it, or no file: off."""
    try:
        a, b = (datetime.datetime.strptime(x, "%Y-%m-%dT%H:%MZ").replace(tzinfo=datetime.timezone.utc).timestamp() for x in open(path, encoding="utf-8").read().split())
        return a <= now < b
    except Exception: return False


def upload_id(sid, seq):
    return hashlib.sha256(("clubfm-upload:%s|%s" % (sid, seq)).encode("utf-8", "replace")).hexdigest()[:12]


class Notes:
    """One pass of inbox.py."""
    # sent: the numbers of the test scans really sent. skip: the made-up scanner's hashed id, whose posts are nobody's loss
    def __init__(self): self.sent, self.skip = set(), None; self.clear()

    def clear(self): self.lost, self.kept, self.moved, self.up, self.tests = {}, {}, {}, {}, []

    def bad(self, up, scanner, arr, tool, why, docs=()):
        """scanner: its hashed id, to look up in fold(); never written. docs: what it held, when that could be read."""
        if up and tool and scanner != self.skip: self.lost.setdefault(up, (int(arr or 0), tool, why, scanner, world(docs)))

    def good(self, up, arr, tool, news):
        if tool: self.kept[up] = (int(arr or 0), tool, dict(news))

    def test(self, docs, p, clean):
        for d in docs:
            for r in d.get("rows") or []:
                c = clean(r) or {}; s = str(c.get("s") or "").split("-")       # seller "test-<number>"
                if len(s) == 2 and s[0] == "test" and s[1] in self.sent: self.tests.append((s[1], p["tool"], c.get("w") or "Windia", int(p.get("arr") or 0)))


def fold(state, notes, now):
    """Adds a pass to the state."""
    ids = state.get("ids") or {}
    st = state.setdefault("stages", {}); last, lost = st.setdefault("last", {}), st.setdefault("lost", {})
    st.setdefault("since", int(now))
    for up, (arr, tl, news) in notes.kept.items():
        lost.pop(up, None)
        for w, rt in news.items():
            e = last.setdefault(tl + "|" + w, {"arr": 0, "row": 0}); e["arr"] = max(e["arr"], arr); e["row"] = max(e["row"], min(rt, now))
    for up, (arr, tl, why, h, w) in notes.lost.items():
        # the parts of one upload arrive apart: it counts as lost once an hour has passed
        if up in notes.kept or now - arr > KEEP_LOST or (why == "incomplete" and now - arr < INCOMPLETE_AFTER): continue
        me = ids.get(h) or {}; lost[up] = [arr, tl, why, 1 if me.get("kept") or me.get("docs") else 0, w]
    # known scanners first, so no amount of junk from strangers pushes a player's lost upload out
    st["lost"] = dict(sorted(((k, v) for k, v in lost.items() if now - v[0] <= KEEP_LOST), key=lambda kv: (-kv[1][3], -kv[1][0]))[:MAX_LOST])
    mv = st.setdefault("moved", {}); mv.update(notes.moved)
    st["moved"] = dict(sorted(((k, v) for k, v in mv.items() if now - v[0] <= KEEP_LOST), key=lambda kv: -kv[1][0])[:MAX_LOST])
    ts = st.setdefault("test", {})
    for n, tl, w, arr in notes.tests: ts[n] = [tl, w, arr]
    st["test"] = dict(sorted(((k, v) for k, v in ts.items() if now - v[2] <= KEEP_TEST), key=lambda kv: -kv[1][2])[:200])
    st["at"] = int(now)

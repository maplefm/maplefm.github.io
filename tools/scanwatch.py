"""Is every step of scanning working, for each tool and each world?

The main feed has its own alarm ("Windia listings", "Zenith listings"). This follows every other source through its
steps and names each one that fails:

  unsent    no test scan (tools/scantest.py) went out for TEST_OLD, or none was ever sent: nothing proves the way is open
  door      two test scans in a row were refused, or the server didn't answer (a failed one is sent again at the next pass)
  arrive    the server took a test scan, but it never came out of the stored uploads
  swap      a test scan came out in the other world, or as the other tool
  world     a scanner's shops filed under one world belong to the other
  lost      players' uploads were stored and then nothing was kept from them: LOST_N in a day from one tool, from scanners that
            had scans kept before. Fewer is written down only
  new       the same from scanners that never had a scan kept, only uploads that are whole and correctly signed. It can
            be a false alarm, but a first-time player whose scans all fail looks just the same
  file      a kept upload isn't in its world's list of scans (one put in the other world on purpose doesn't count)
  board     scans are in, but the world's prices don't count them (45 minutes on, stream reads 105), also while newer ones
            keep coming. Main scans, players' scans and stream reads are each judged by the newest row of their own kind that
            the prices count ("src" in the private summary), so one kind can't stand in for another
  public    the prices were built, but the public copy is older
  placed    stream reads can't be given a world, because the list of worlds is old
  refused   the server couldn't store players' uploads. Those it turns away as junk are written down only
  credit    the scanning credits aren't being worked out

"Nobody is scanning" is not a fault: it is written down (quiet), never an alarm. A step counts as failing only when it did on
two reports in a row (about 30 minutes apart). It is over only when it is seen working again: a step that can't be judged now
(no scans to judge by, a file that can't be read, the pump stopped) stays, marked "held". Uploads that failed and then none at
all is no proof either: that needs an upload that was kept after the last one that failed. "ended" is what recovered, and when.

  python3 tools/scanwatch.py ARCHIVE_DATA OUT.json      reads the pump's own private files, writes counts and times only

  python3 tools/scanwatch.py --off OUT.json             switched off: says so in the report, once, so nobody waits for it

Private: OUT stays in the archive, and nothing public is written. "lines" is what the owner is told, one line per world and
source; the server reads it and sends the messages (worker/src/scanalert.js). It runs only while tools/scanwatch.on is on
main (.github/workflows/pump.yml), and only between the two times in that file (scanstages.running)."""
import datetime, json, os, sys, time
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import scanstages, statefile

WORLDS = ("Windia", "Zenith")
LINES, REST = {"watcher": "FM Watcher scans", "browser": "browser scans", "streams": "stream reads", "players": "player prices"}, "Scan uploads"
STEPS = ("unsent", "door", "arrive", "swap", "world", "lost", "new", "file", "board", "public", "placed", "refused", "credit")
TEST_WAIT, TEST_OLD = 2400, 3 * 3600       # a pass takes about 6 minutes; the pump's restart about 10
BOARD_WAIT, STREAM_WAIT, PUBLIC_WAIT, FILE_WAIT = 2700, 6300, 2700, 3600     # Zenith's prices wait up to 90 minutes for stream reads
WHOLE = ("date", "clock", "rows")          # the reasons an upload that was whole and correctly signed can fail for
LOST_N, REFUSED_N, CREDIT_OLD, PLACED_OLD, LEFT_N = 3, 3, 4 * 3600, 10 * 3600, 5
KEEP_HELD, KEEP_ENDED = 15 * 86400, 7 * 86400      # after 15 days nothing it was about is still on file: given up, "seen" false
SELLERS, SHARE = 5, 10                     # as tools/streamworld.py: 5 or more sellers of the other world, 10 times this one's


def load(p, default=None):
    try: return json.load(open(p, encoding="utf-8"))
    except Exception: return default


def when(x):
    try: return datetime.datetime.fromisoformat(str(x).replace("Z", "+00:00")).timestamp()
    except Exception: return 0


def newest(docs, now, keep=lambda d: True, ago=-600):
    """The newest open listing's time, among those read at least `ago` seconds back."""
    return max((r["t"] for d in docs or [] if isinstance(d, dict) and keep(d) for r in d.get("rows") or []
                if isinstance(r, dict) and isinstance(r.get("t"), int) and not r.get("so") and r["t"] <= now - ago), default=0)


def tests(stages, sent, now, found, fine):
    """The test scans: did the server take the newest, and did each one it took come out, in its own world?"""
    seen, unsent = stages.get("test") or {}, []
    for t in ("watcher", "browser"):
        for w in WORLDS:
            mine = sorted((x for x in sent if x.get("tool") == t and x.get("world") == w), key=lambda x: x["t"])
            if not mine or now - mine[-1]["t"] > TEST_OLD: unsent.append([w, t, "unsent"]); continue
            if mine[-1]["code"] == 200: fine(w, t, "door")
            elif len(mine) > 1 and mine[-2]["code"] != 200: found(w, t, "door")
            due = [x for x in mine if x["code"] == 200 and now - x["t"] > TEST_WAIT]
            if not due: continue
            got = seen.get(due[-1]["n"])
            (fine if got else found)(w, t, "arrive")
            if got: (fine if got[1] == w and got[0] == t else found)(w, t, "swap")
    (found if unsent else fine)("", "players", "unsent")      # one program sends them all, so it is one fault, not four
    return unsent


def left_out(rows, others, counted, due):
    """How many of the last hour's due rows of one kind the prices should show and don't: not those another kind of source read
    later (the prices then show that one), told apart by shop and price."""
    later = {}
    for r in others: k = (str(r.get("s") or "").lower(), r.get("p")); later[k] = max(later.get(k, 0), r.get("t") or 0)
    return len({(k, r.get("i")) for r in rows if max(counted, due - 3600) < r["t"] <= due for k in [(str(r.get("s") or "").lower(), r.get("p"))] if later.get(k, 0) <= r["t"]})


def report(files, now, prev=None):
    """files: the parsed private files by name. Returns the report; prev is the last one."""
    st, hits, well, more = files.get("stages") or {}, set(), set(), {}
    def found(w, t, step, **kw): hits.add((w, t, step)); more[(w, t, step)] = kw       # kw: what its end has to be judged by
    def fine(w, t, step): well.add((w, t, step))        # seen working: only this ends a failure (found wins when both are said)
    prev = prev if isinstance(prev, dict) else {}; fresh = now - prev.get("at", 0) < 3 * 3600
    was = {tuple(x["id"]): x for x in prev.get("steps") or [] if isinstance(x, dict) and (x.get("sure") or fresh)}
    unsent = tests(st, files.get("sent") or [], now, found, fine); blind = {line(w, t) for w, t, _ in unsent}
    # the players' uploads nothing was kept from, last 24 hours; "" when their world can't be read. days: all that is on file,
    # so a player who asks about last week can be told whether any upload failed then
    lost, strangers, days, failed = {}, {}, {}, {}
    last = st.get("last") or {}
    kept = lambda t, w: max((e.get("arr") or 0 for k, e in last.items() if k.split("|")[0] == t and (not w or k == t + "|" + w)), default=0)
    for arr, t, why, known, w in (st.get("lost") or {}).values():
        if t not in ("watcher", "browser"): continue
        k = "%s|%s|%s|%s" % (t, w or "?", why, "known" if known else "new"); d = days.setdefault(time.strftime("%Y-%m-%d", time.gmtime(arr)), {}); d[k] = d.get(k, 0) + 1
        step = "lost" if known else "new" if why in WHOLE else None
        if step: failed[(w, t, step)] = max(failed.get((w, t, step), 0), arr)       # the newest that failed
        if now - arr < 86400: x = (lost if known else strangers).setdefault(t, {}).setdefault(w, {}); x[why] = x.get(why, 0) + 1
    for t in ("watcher", "browser") if isinstance(files.get("stages"), dict) else ():      # not readable: neither failing nor fine
        many = sum(n for x in lost.get(t, {}).values() for n in x.values()) >= LOST_N
        new = {w: sum(n for why, n in x.items() if why in WHOLE) for w, x in strangers.get(t, {}).items()}
        for w in ("",) + WORLDS:
            for step, bad in (("lost", many and w in lost[t]), ("new", sum(new.values()) >= LOST_N and new.get(w))):
                newest_failed = max(failed.get((w, t, step), 0), (was.get((w, t, step)) or {}).get("failed") or 0)
                if bad: found(w, t, step, failed=newest_failed)
                elif kept(t, w) > newest_failed: fine(w, t, step)      # silence after a failure proves nothing
    tags = files.get("tags") or {}; main = lambda d: d.get("who") == "Partner"       # the main feed, told as the board tells it (tools/snapshot.py "src")
    docs = {w: files.get(w) for w in WORLDS}
    sellers = {w: {str(r.get("s") or "").lower() for d in docs[w] or [] if main(d) for r in d.get("rows") or []} for w in WORLDS}
    out = {}
    streams, chan = files.get("streams") or [], (files.get("stream-worlds") or {}).get("channels") or {}
    for w in WORLDS:
        o = out[w] = {}; top = 0
        for t in ("main", "watcher", "browser", "tool"):
            e = last.get(t + "|" + w) or {}
            infile = newest(docs[w], now, lambda d: tags.get(d.get("inbox")) == t)
            o[t] = {"arrived": e.get("arr") or None, "newest_kept": e.get("row") or None, "newest_in_file": infile or None}
            row, (put, own) = e.get("row"), (files.get("refiled") or {}).get(t + "|" + w) or (0, 0)
            if row and put >= row: row = own           # the newest one is in the other world's list on purpose: judged by the next
            if isinstance(docs[w], list) and row:
                if row - infile <= FILE_WAIT: fine(w, t, "file")
                elif now - (e.get("arr") or 0) < 86400: found(w, t, "file")
            top = max(top, infile)
        here = lambda d: (chan.get(d.get("by")) or {}).get("world") == w
        s = newest(streams, now, here)
        o["streams"] = {"newest_read": s or None}
        # the prices: do they count the newest scan of each kind that had its 45 minutes? Newer ones may still be on their way
        b = files.get("summary-" + w) or {}; at, seen = (b.get("at") or 0) / 1000, ((b.get("kpi") or {}).get("last") or 0) / 1000
        src = b.get("src") if isinstance(b.get("src"), dict) else None
        o["board"] = {"built": int(at) or None, "newest_counted": int(seen) or None, "by_kind": {k: int((v or 0) / 1000) or None for k, v in src.items()} if src else None}
        kind = lambda d: "main" if main(d) else "players"
        ours = [r for d in streams if here(d) for r in d.get("rows") or [] if isinstance(r, dict) and isinstance(r.get("t"), int)]
        kinds = {"streams": ours, "main": [], "players": []}
        for d in docs[w] or []: kinds[kind(d)] += [r for r in d.get("rows") or [] if isinstance(r, dict) and isinstance(r.get("t"), int)]
        verdict = {}      # by kind: True counted, False left out, None can't be told
        for k, rs in kinds.items():
            open_ = [r for r in rs if not r.get("so")]
            x, due = (max((r["t"] for r in open_ if r["t"] <= now - ago), default=0) for ago in (-600, STREAM_WAIT if k == "streams" else BOARD_WAIT))
            if not x: continue
            own, old = ((src or {}).get(k) or 0) / 1000, now - due >= 7 * 86400
            if due and due - seen > 600 and not old: verdict[k] = False      # not even the newest of all kinds is that new
            elif src is None: verdict[k] = None
            elif x - own <= 600: verdict[k] = True
            else: verdict[k] = False if due and due - own > 600 and not old and left_out(open_, [r for j, q in kinds.items() if j != k for r in q], own, due) >= LEFT_N else None
        for t, ks in (("streams", ("streams",)), ("players", ("main", "players"))):
            bad = [k for k in ks if verdict.get(k) is False]; before = (was.get((w, t, "board")) or {}).get("kinds") or []
            if bad: found(w, t, "board", kinds=sorted({*bad, *before}))
            elif any(k in verdict for k in ks) and all(verdict.get(k) for k in ks if k in verdict or k in before): fine(w, t, "board")
            if src is None and any(k in verdict for k in ks): blind.add(line(w, t))      # no word on what the prices count
        p = ((files.get("public-" + w) or {}).get("at") or 0) / 1000
        o["public"] = {"built": int(p) or None}
        if at: (found if at - p > PUBLIC_WAIT else fine)(w, "players", "public")
        # a scanner whose shops are filed under this world while its sellers are the other one's
        other = [x for x in WORLDS if x != w][0]
        for d in docs[w] or []:
            t = tags.get(d.get("inbox"))
            if t not in ("watcher", "browser") or now - when(d.get("at")) > 2 * 86400: continue
            who = {str(r.get("s") or "").lower() for r in d.get("rows") or []}
            theirs, ours = len(who & (sellers[other] - sellers[w])), len(who & (sellers[w] - sellers[other]))
            if theirs >= SELLERS and theirs >= SHARE * ours: found(w, t, "world")
            elif ours >= SELLERS: fine(w, t, "world")
    sw = files.get("stream-worlds") or {}
    if streams:
        for w in WORLDS: (found if now - when(sw.get("at")) > PLACED_OLD else fine)(w, "streams", "placed")
    day = [time.strftime("%Y-%m-%d", time.gmtime(now - k * 86400)) for k in (0, 1)]
    no = {}
    for k in day:
        for why, n in ((files.get("rejects") or {}).get(k) or {}).items():
            if not str(why).startswith("simple"): no[str(why)[:40]] = no.get(str(why)[:40], 0) + int(n)
    if isinstance(files.get("rejects"), dict):
        # fine once an upload was stored after the last day with a refusal, and after the last report that saw it fail
        stored, x = max((e.get("arr") or 0 for e in last.values()), default=0), was.get(("", "players", "refused"))
        failed = lambda o: sum(int(n) for why, n in (o or {}).items() if str(why).startswith("not stored"))       # counted by tool
        turned = [k for k in day if failed(files["rejects"].get(k))]
        clear = when((turned[0] if turned else day[1]) + "T00:00:00+00:00") + (86400 if turned else 0)
        if failed(no) >= REFUSED_N: found("", "players", "refused")
        elif stored > max(clear, x["last"] if x else 0): fine("", "players", "refused")
    cr = when((files.get("credits") or {}).get("generated"))
    (found if now - cr > CREDIT_OLD else fine)("", "players", "credit")
    # failing twice in a row makes it real; "since" is when it was first seen, "last" when it was last seen failing
    steps = [{"id": list(h), "since": (was.get(h) or {}).get("since") or int(now), "last": int(now), "sure": h in was, **more[h]} for h in sorted(hits)]
    ended = [x for x in prev.get("ended") or [] if now - x["until"] < KEEP_ENDED]
    for h, x in sorted(was.items()):
        if h in hits or not x.get("sure"): continue
        if h in well or now - x.get("last", now) >= KEEP_HELD: ended.append({"id": list(h), "name": line(*h[:2]), "since": x["since"], "until": int(now), "seen": h in well})
        else: steps.append(dict(x, held=True))
    lines = said(steps, blind, hits, well)
    quiet = {w: {t: (round((now - out[w][t]["arrived"]) / 3600, 1) if out[w][t]["arrived"] else None) for t in ("watcher", "browser")} for w in WORLDS}
    return {"at": int(now), "steps": steps, "ended": ended[-100:], "lines": lines, "worlds": out, "lost": lost, "lost_from_strangers": strangers, "lost_days": days, "refused": no,
            "moved_clocks": sum(now - v[0] < 86400 for v in (st.get("moved") or {}).values()), "quiet_hours": quiet, "testing": bool(files.get("sent")),
            "note": "counts and times only; quiet is not a fault"}


def line(w, t):
    return w + " " + LINES.get(t, LINES["players"]) if w else REST


def said(steps, blind=(), hits=(), well=()):
    """What the owner is told: [{"name", "state", "why", "held", "fine"}], one line per world and source, with the steps that fail,
    those that failed and can't be judged now, and those seen working now. state: "bad" a step fails, "ok" none does, "unknown" it
    can't be told now: a failed step can't be judged any more, or nothing says how the line is (blind: no test scan went out, or the prices don't say what they count). A failure the owner knows
    of ends on "fine" alone, never because a step is missing here: the last report may have been lost."""
    names = [w + " " + n for w in WORLDS for n in LINES.values()] + [REST]
    bad, held, fine = {n: set() for n in names}, {n: set() for n in names}, {n: set() for n in names}
    for x in steps:
        if x["sure"]: (held if x.get("held") else bad)[line(*x["id"][:2])].add(x["id"][2])
    for w, t, step in well: fine[line(w, t)].add(step)
    for w, t, step in hits: fine[line(w, t)].discard(step)       # a line can stand for more than one source: all have to work
    return [{"name": n, "state": "bad" if bad[n] else "unknown" if held[n] or n in blind else "ok",
             "why": sorted(bad[n]), "held": sorted(held[n] - bad[n]), "fine": sorted(fine[n] - bad[n] - held[n])} for n in names]


def refiled(ids, tags):
    """{"tool|world": (newest listing the pump leaves out of that world's list on purpose, newest of the others)}. A scan can lose
    its world's name on the way: the pump keeps it out of Windia's list when the same scanner read the same shop in the other
    world within a day (tools/inbox.py publish). That is no scan gone missing. Told here from the kept rows by that same rule and
    nothing wider, so one the pump leaves out for any other reason still counts as missing."""
    out = {}
    for h, me in ids.items():
        rows = [r for k, doc in (me.get("docs") or {}).items() if k.endswith("|watcher-shop") for r in doc["rows"].values() if isinstance(r.get("t"), int)]
        def keys(r):         # exactly the pump's own match (tools/inbox.py publish, shopk)
            shop, title = str(r.get("s") or "").lower(), str(r.get("sh") or "").strip().lower()
            return [(shop, "t:" + title)] if title else [(shop, "c:%s|%s|%s|%s" % (r.get("c"), r.get("r"), r.get("i"), r.get("p")))]
        other = {}
        for r in rows:
            if r.get("w"):
                for k in keys(r): other.setdefault(k, []).append(r["t"])
        for r in rows:
            if r.get("so"): continue
            at = "%s|%s" % (tags.get(me.get("tag") or h[:4]), r.get("w") or "Windia"); x = out.setdefault(at, [0, 0])
            put = not r.get("w") and any(abs(r["t"] - t) <= 86400 for k in keys(r) for t in other.get(k, ()))
            x[0 if put else 1] = max(x[0 if put else 1], r["t"])
    return out


def read(d):
    meta = statefile.load(os.path.join(d, "inbox_state.json"), {})
    f = {"stages": meta.get("stages"), "tags": {me.get("tag") or h[:4]: me.get("tool") or ("watcher" if me.get("ver") else "main") for h, me in (meta.get("ids") or {}).items()}}
    f["refiled"] = refiled(meta.get("ids") or {}, f["tags"])
    for k, n in (("sent", "scan-test"), ("Windia", "inbox"), ("Zenith", "inbox-zenith"), ("streams", "streams"), ("stream-worlds", "stream-worlds"), ("credits", "credits"),
                 ("summary-Windia", "summary"), ("summary-Zenith", "summary-zenith"), ("public-Windia", "summary-public"), ("public-Zenith", "summary-zenith-public")):
        f[k] = load(os.path.join(d, n + ".json"))
    f["rejects"] = (load(os.path.join(d, "turned-away.json")) or {}).get("days")     # a private file of its own; none yet: that step says nothing
    return f


def main(a, now=None):
    now = now or time.time()
    if a[0] == "--off":
        was = load(a[1])
        if was and not was.get("off"): json.dump({"at": int(now), "off": True}, open(a[1], "w", encoding="utf-8")); print("scan watch: off")
        return None
    r = report(read(a[0]), now, load(a[1]))
    json.dump(r, open(a[1] + ".tmp", "w", encoding="utf-8"), separators=(",", ":")); os.replace(a[1] + ".tmp", a[1])
    print("scan watch: done")       # no counts: job logs are public, the report isn't
    return r


if __name__ == "__main__":
    try: main(sys.argv[1:]) if sys.argv[1] == "--off" or scanstages.running(time.time()) else print("scan watch: off")     # over: the last report stays
    except Exception as e: print("scan watch: could not run (%s)" % type(e).__name__)

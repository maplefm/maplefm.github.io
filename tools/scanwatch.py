"""Is every step of scanning working, for each tool and each world? (Dec 23 2026)

The main feed has its own alarm (watchdog "Windia listings", "Zenith listings"). This follows every other source through its
steps and names each one that fails:

  door      a test scan (tools/scantest.py) was refused, or the server didn't answer
  arrive    the server took a test scan, but it never came out of the stored uploads
  world     a test scan came out in the other world, or a scanner's shops sold as one world's belong to the other
  lost      players' uploads were stored and then nothing was kept from them: LOST_N in a day from one tool, from scanners that
            had scans kept before. Fewer, or a scanner never seen before (anyone can post junk), is written down only: a fault
            of ours that hits everybody stops the test scans too
  file      a kept upload isn't in its world's list of scans
  board     scans are in, but the world's prices don't count them (45 minutes on)
  public    the prices were built, but the public copy is older
  placed    stream reads can't be given a world, because the list of worlds is old
  refused   the server couldn't store players' uploads. Those it turns away as junk are written down only
  credit    the scanning credits aren't being worked out

"Nobody is scanning" is not a fault: it is written down (quiet), never an alarm. A step counts as failing only when it did on
two reports in a row (about 30 minutes apart).

  python3 tools/scanwatch.py ARCHIVE_DATA OUT.json      reads the pump's own private files, writes counts and times only

Private: OUT stays in the archive. tools/archivewatch.py passes on the names of failing steps, nothing else."""
import datetime, json, os, sys, time
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import scanstages, statefile

WORLDS = ("Windia", "Zenith")
STEPS = ("door", "arrive", "world", "lost", "file", "board", "public", "placed", "refused", "credit")
TEST_WAIT, TEST_OLD = 2400, 3 * 3600       # a pass takes about 6 minutes; the pump's restart about 10
BOARD_WAIT, PUBLIC_WAIT, FILE_WAIT = 2700, 2700, 3600
LOST_N, REFUSED_N, CREDIT_OLD, PLACED_OLD = 3, 3, 4 * 3600, 10 * 3600
SELLERS, SHARE = 5, 10                     # as tools/streamworld.py: 5 or more sellers of the other world, 10 times this one's


def load(p, default=None):
    try: return json.load(open(p, encoding="utf-8"))
    except Exception: return default


def when(x):
    try: return datetime.datetime.fromisoformat(str(x).replace("Z", "+00:00")).timestamp()
    except Exception: return 0


def newest(docs, now, keep=lambda d: True):
    return max((r["t"] for d in docs or [] if isinstance(d, dict) and keep(d) for r in d.get("rows") or []
                if isinstance(r, dict) and isinstance(r.get("t"), int) and not r.get("so") and r["t"] <= now + 600), default=0)


def tests(stages, sent, now, found):
    """The test scans: did the server take the newest, and did each one it took come out, in its own world?"""
    seen = stages.get("test") or {}
    for t in ("watcher", "browser"):
        for w in WORLDS:
            mine = sorted((x for x in sent if x.get("tool") == t and x.get("world") == w), key=lambda x: x["t"])
            if not mine: continue
            if mine[-1]["code"] != 200 or now - mine[-1]["t"] > TEST_OLD: found(w, t, "door")
            due = [x for x in mine if x["code"] == 200 and now - x["t"] > TEST_WAIT]
            if not due: continue
            got = seen.get(due[-1]["n"])
            if not got: found(w, t, "arrive")
            elif got[1] != w or got[0] != t: found(w, t, "world")


def report(files, now, prev=None):
    """files: the parsed private files by name. Returns the report; prev is the last one."""
    st, hits = files.get("stages") or {}, []
    def found(w, t, step): hits.append((w, t, step))
    tests(st, files.get("sent") or [], now, found)
    # the players' uploads nothing was kept from, last 24 hours. Their world isn't known, so both worlds' line says it
    lost, strangers = {}, {}
    for arr, t, why, known in (st.get("lost") or {}).values():
        if now - arr < 86400 and t in ("watcher", "browser"):
            x = (lost if known else strangers).setdefault(t, {}); x[why] = x.get(why, 0) + 1
    for t, why in lost.items():
        if sum(why.values()) >= LOST_N: found("", t, "lost")
    tags, last = files.get("tags") or {}, st.get("last") or {}
    docs = {w: files.get(w) for w in WORLDS}
    sellers = {w: {str(r.get("s") or "").lower() for d in docs[w] or [] if tags.get(d.get("inbox")) == "main" for r in d.get("rows") or []} for w in WORLDS}
    out = {}
    streams, chan = files.get("streams") or [], (files.get("stream-worlds") or {}).get("channels") or {}
    for w in WORLDS:
        o = out[w] = {}; top = 0
        for t in ("main", "watcher", "browser", "tool"):
            e = last.get(t + "|" + w) or {}
            infile = newest(docs[w], now, lambda d: tags.get(d.get("inbox")) == t)
            o[t] = {"arrived": e.get("arr") or None, "newest_kept": e.get("row") or None, "newest_in_file": infile or None}
            if isinstance(docs[w], list) and (e.get("row") or 0) - infile > FILE_WAIT and now - (e.get("arr") or 0) < 86400: found(w, t, "file")
            top = max(top, infile)
        s = newest(streams, now, lambda d: (chan.get(d.get("by")) or {}).get("world") == w)
        o["streams"] = {"newest_read": s or None}
        # the prices: do they count the newest scan of either kind?
        b = files.get("summary-" + w) or {}; at, seen = (b.get("at") or 0) / 1000, ((b.get("kpi") or {}).get("last") or 0) / 1000
        o["board"] = {"built": int(at) or None, "newest_counted": int(seen) or None}
        for t, x in (("streams", s), ("players", top)):
            if x and now - x > BOARD_WAIT and x - seen > 600 and now - x < 7 * 86400: found(w, t, "board")
        p = ((files.get("public-" + w) or {}).get("at") or 0) / 1000
        o["public"] = {"built": int(p) or None}
        if at and at - p > PUBLIC_WAIT: found(w, "players", "public")
        # a scanner whose shops are filed under this world while its sellers are the other one's
        other = [x for x in WORLDS if x != w][0]
        for d in docs[w] or []:
            t = tags.get(d.get("inbox"))
            if t not in ("watcher", "browser") or now - when(d.get("at")) > 2 * 86400: continue
            who = {str(r.get("s") or "").lower() for r in d.get("rows") or []}
            theirs, ours = len(who & (sellers[other] - sellers[w])), len(who & (sellers[w] - sellers[other]))
            if theirs >= SELLERS and theirs >= SHARE * ours: found(w, t, "world")
    sw = files.get("stream-worlds") or {}
    if streams and now - when(sw.get("at")) > PLACED_OLD:
        for w in WORLDS: found(w, "streams", "placed")
    day = [time.strftime("%Y-%m-%d", time.gmtime(now - k * 86400)) for k in (0, 1)]
    no = {}
    for k in day:
        for why, n in ((files.get("rejects") or {}).get(k) or {}).items():
            if not str(why).startswith("simple"): no[str(why)[:40]] = no.get(str(why)[:40], 0) + int(n)
    if no.get("not stored", 0) >= REFUSED_N: found("", "players", "refused")
    cr = when((files.get("credits") or {}).get("generated"))
    if now - cr > CREDIT_OLD: found("", "players", "credit")
    # failing twice in a row makes it real; "since" is when it was first seen
    was = {tuple(x["id"]): x for x in (prev or {}).get("steps") or [] if isinstance(x, dict) and now - (prev or {}).get("at", 0) < 3 * 3600}
    steps = [{"id": list(h), "since": (was.get(h) or {}).get("since") or int(now), "sure": h in was} for h in sorted(set(hits))]
    quiet = {w: {t: (round((now - out[w][t]["arrived"]) / 3600, 1) if out[w][t]["arrived"] else None) for t in ("watcher", "browser")} for w in WORLDS}
    return {"at": int(now), "steps": steps, "worlds": out, "lost": lost, "lost_from_strangers": strangers, "refused": no,
            "moved_clocks": sum(now - v < 86400 for v in (st.get("moved") or {}).values()), "quiet_hours": quiet, "testing": bool(files.get("sent")),
            "note": "counts and times only; quiet is not a fault"}


def read(d):
    meta = statefile.load(os.path.join(d, "inbox_state.json"), {})
    f = {"stages": meta.get("stages"), "tags": {h[:4]: me.get("tool") or ("watcher" if me.get("ver") else "main") for h, me in (meta.get("ids") or {}).items()}}
    for k, n in (("sent", "scan-test"), ("Windia", "inbox"), ("Zenith", "inbox-zenith"), ("streams", "streams"), ("stream-worlds", "stream-worlds"), ("credits", "credits"),
                 ("summary-Windia", "summary"), ("summary-Zenith", "summary-zenith"), ("public-Windia", "summary-public"), ("public-Zenith", "summary-zenith-public")):
        f[k] = load(os.path.join(d, n + ".json"))
    f["rejects"] = (load(os.path.join(d, "health.json")) or {}).get("rejects")
    return f


def main(a, now=None):
    now = now or time.time()
    r = report(read(a[0]), now, load(a[1]))
    json.dump(r, open(a[1] + ".tmp", "w", encoding="utf-8"), separators=(",", ":")); os.replace(a[1] + ".tmp", a[1])
    print("scan watch: %d steps failing" % sum(x["sure"] for x in r["steps"]))
    return r


if __name__ == "__main__": main(sys.argv[1:])

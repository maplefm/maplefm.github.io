"""Scanner health, per scanner over the last 24 hours and 7 days, so a watcher that stops reading rooms, falls behind
or runs an old version gets noticed in hours, not days.

  python3 tools/health.py DATA_DIR OUT.json [VERSION_JSON]

Reads DATA_DIR/inbox.json (the published uploads; each row's fs is when the pump first saw it) and
DATA_DIR/inbox_state.json (watcher versions and why uploads or rows were dropped), plus the Worker's rejected-upload
counts (/inbox/rejects with INBOX_PULL_KEY). Writes OUT.json:
  {"at", "bars", "scanners": {name: {...}}, "drops", "rejects", "flags": [plain sentences]}
Two files (Dec 18 2026, payout privacy):
  OUT.json                 public (the pump copies it to the live branch): counts and plain flags only. No scanner name,
                           tag, per-scanner figure, or advice about paying anyone.
  health-detail.json       private, next to OUT.json in the archive (or HEALTH_DETAIL): everything above, per scanner,
                           with named flags. The Worker and the admin page read it with the archive token.
The watchdog turns the public flags into an admin alert; the named detail reaches the owner through the Worker.
"""
import collections, json, os, re, sys, time, urllib.request
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__))); import quietlog; quietlog.install()   # public job logs: no exception messages

BARS = {"unread": 0.50,      # equipment rows with no stats read; over half means the scanner isn't hovering (Nov 30 2026)
        "min_eq": 20,        # only judge a scanner's equipment reads with this many equipment rows in 24 hours
        "room": 0.80,        # healthy scanners place 91 to 100% of shops in a room; under 80% means the room reader is failing
        "late": 0.02,        # rows reaching the pump over an hour after the scan; normal is under 1%
        "behind": 2,         # releases behind the current watcher
        "min_rows": 300}     # only judge a scanner with this many shop rows in the last 24 hours
FM = re.compile(r"^FM\d+$")
# Shops also go up outside the Free Market (on Nov 6 a scanner read about 240 shops in Kerning City Construction Site on
# four channels). The watcher only sends a map name the game has, so a known map is a working room read, not a miss.
try: MAPS = set(json.load(open(os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "scan", "py", "maps.json"), encoding="utf-8")))
except Exception: MAPS = set()
def placed_room(r):
    r = str(r or "")
    return bool(FM.match(r)) or r == "FM Entrance" or r in MAPS


def load(p, d):
    try: return json.load(open(p, encoding="utf-8"))
    except Exception: return d


# Equipment with slots is what a stats read prices (the same test as tools/hunt.py): a full read has the slots and at
# least one stat; an equipment row without one can't be priced by its stats and can't be told from a misread.
def equips(root):
    db = load(os.path.join(root, "data", "itemdb.json"), {})
    kinds = db.get("kinds") or []
    out = set()
    for x in db.get("items") or []:
        k = kinds[x[5]] if len(x) > 5 and isinstance(x[5], int) and x[5] < len(kinds) else ""
        st = x[7] if len(x) > 7 and isinstance(x[7], dict) else {}
        if str(k).startswith("Equip:") and (st.get("SLOTS") or 0) > 0: out.add(x[0])
    return out


def full_read(x):
    return isinstance(x, dict) and "SLOTS" in x and any(isinstance(v, (int, float)) and k not in ("SLOTS", "UP") and not k.startswith("_") for k, v in x.items())


def rejects():
    key = os.environ.get("INBOX_PULL_KEY") or ""
    if not key: return {}
    try:
        req = urllib.request.Request("https://api.maplefm.gg/inbox/rejects", headers={"Authorization": "Bearer " + key, "User-Agent": "clubfm-pump"})
        return json.load(urllib.request.urlopen(req, timeout=20))
    except Exception:
        return {}


def double_scans(state, now, links_path="/tmp/links.json"):
    """One person running two scanners at once (FM Watcher and the browser, or two PCs) gets paid twice on anything
    counted per scanner. Two signs, last 24 hours:
    1. two scanner ids of the same person (linked to one Discord account, or using one name) reading shops in the
       same 10 minutes, on 3 or more separate 10-minute spans;
    2. any two scanners reading the same sellers on the same channel within 10 minutes, 5 or more times (different
       people never did in a week of data: they spread over channels)."""
    links = load(links_path, {}) if os.path.exists(links_path) else {}
    links = {str(k)[:4]: str(v) for k, v in (links or {}).items() if isinstance(v, str) and not str(k).startswith("stream:")}
    since = now - 86400
    spans, seen, names = {}, {}, {}
    for h, me in (state.get("ids") or {}).items():
        tag = h[:4]; nm = me.get("nm") or tag
        names[tag] = nm
        person = (links.get(tag) or nm).lower()
        for key, doc in (me.get("docs") or {}).items():
            if not key.endswith("|watcher-shop"): continue
            for r in (doc.get("rows") or {}).values():
                t = r.get("t") or 0
                if t < since: continue
                spans.setdefault(person, {}).setdefault(tag, set()).add(int(t // 600))
                if r.get("c"): seen.setdefault((str(r.get("s", "")).lower(), r["c"]), []).append((t, tag))
    out = []
    for person, by in spans.items():
        tags = sorted(by)
        for i in range(len(tags)):
            for j in range(i + 1, len(tags)):
                both = by[tags[i]] & by[tags[j]]
                if len(both) >= 3:
                    out.append(("two-at-once", f"{names[tags[i]]}: two scanners ({tags[i]} and {tags[j]}) read shops at the same time in {len(both)} ten-minute spans today. One person running two scanners at once counts twice on anything counted per scanner."))
    pair = {}
    for (seller, ch), hits in seen.items():
        hits.sort()
        for i, (t, a) in enumerate(hits):
            for t2, b in hits[i + 1:]:
                if t2 - t > 600: break
                if a != b: k = tuple(sorted((a, b))); pair.setdefault(k, set()).add((seller, ch))
    for (a, b), shops in pair.items():
        if len(shops) >= 5 and (links.get(a) or names.get(a, a)).lower() != (links.get(b) or names.get(b, b)).lower():
            out.append(("same-shops", f"{names.get(a, a)} ({a}) and {names.get(b, b)} ({b}) read the same {len(shops)} shops on the same channels within minutes today. That looks like one person on two scanners: check before paying either."))
    return out


def big_files(data, bar=80e6):
    """Files nearing GitHub's 100 MB limit, which would stop every price update (Dec 7 2026: one reached 93.8 MB unseen)."""
    out = []
    for d, _, files in os.walk(data):
        for f in files:
            p = os.path.join(d, f); n = os.path.getsize(p)
            if n > bar: out.append(f"Data file {os.path.relpath(p, data)} is {n / 1e6:.0f} MB; GitHub refuses files over 100 MB, which would stop price updates")
    return out


def _same_person(root, data_dir=None):
    """pay.json same_person: the private pay settings when the pump runs in the archive (tools/payconfig.py), else the
    pay.json under root (the public one until the migration; tests pass their own)."""
    try:
        sys.path.insert(0, os.path.dirname(os.path.abspath(__file__))); import payconfig
        return payconfig.load(data_dir, os.path.join(root, "data", "pay.json")).get("same_person") or {}
    except Exception:
        return (load(os.path.join(root, "data", "pay.json"), {}) or {}).get("same_person") or {}


def one_name(root, links_path="/tmp/links.json", data_dir=None):
    """who -> the one name a person is listed under (Dec 10 2026). A person with two installs came through as two
    scanners here ("a scanner-b1b1" and "a scanner"), so the check-up listed them twice while the ranks and pay showed one.
    The same two sources the ranks and pay use: a scanner linked to a Discord account takes that account's name, and
    pay.json same_person covers installs that aren't linked. Anything else keeps its own name."""
    links = load(links_path, {}) if os.path.exists(links_path) else {}
    same = {str(k)[:4]: str(v) for k, v in (_same_person(root, data_dir) or {}).items() if isinstance(v, str) and v}
    same.update({str(k)[:4]: str(v) for k, v in (links or {}).items() if isinstance(v, str) and v and not str(k).startswith("stream:")})
    def name(who):
        base, _, tag = str(who).rpartition("-")
        return same[tag] if base and re.fullmatch(r"[0-9a-f]{4}", tag) and same.get(tag) else who
    return name


# what each kind of flag says in public: how many, never who (Dec 18 2026)
PUBLIC_SAYS = {
    "same-shops": "{n} pair(s) of scanners read the same shops on the same channels within minutes today (possibly one person on two scanners)",
    "two-at-once": "{n} scanner owner(s) ran two scanners at the same time today",
    "unread-stats": "{n} scanner(s) sent over half their equipment rows with no stats read in the last 24 hours",
    "room-read": "{n} scanner(s) placed under 80% of shops in a room in the last 24 hours",
    "late-rows": "{n} scanner(s) had over 2% of rows reach the pump over an hour late this week",
    "old-release": "{n} scanner(s) are 2 or more FM Watcher releases behind",
    "worker-rejects": "The server turned away 20 or more uploads today",
}
NAMED_KINDS = {"same-shops", "two-at-once", "unread-stats", "room-read", "late-rows", "old-release", "worker-rejects"}


def public_view(d):
    """The public health record: counts and plain flags only (Dec 18 2026). Flags that are about a particular scanner
    become one counted line per kind; flags about the system (the scan inbox, a big data file, the stream server) keep
    their own words, which name no scanner."""
    S = d.get("scanners") or {}
    rows24 = sum((s.get("rows24") or 0) for s in S.values())
    top = max([(s.get("rows24") or 0) for s in S.values()] or [0])
    by = collections.Counter(d.get("flag_kinds") or [])
    flags = []
    for k, t in zip(d.get("flag_kinds") or [], d.get("flags") or []):
        if k not in NAMED_KINDS: flags.append(t)
    for k in sorted(by):
        if k in NAMED_KINDS: flags.append(PUBLIC_SAYS[k].format(n=by[k]) + ". Details on the admin page.")
    st = d.get("stream") or None
    return {"at": d.get("at"), "bars": d.get("bars"), "current": d.get("current"),
            "summary": {"scanners": len(S), "active24": sum(1 for s in S.values() if (s.get("rows24") or 0) > 0), "rows24": rows24,
                        "top_source_share24": round(top / rows24, 3) if rows24 else None,
                        "behind": sum(1 for s in S.values() if s.get("behind") is not None and s["behind"] >= (d.get("bars") or {}).get("behind", 2))},
            "stream": {k: st.get(k) for k in ("age_h", "service", "watching", "live_classic", "shops_last_hour")} if st else None,
            "unread": {k: (d.get("unread") or {}).get(k) for k in ("eq24", "equnread24", "rate24")},
            "drops": {day: sum((o or {}).values()) for day, o in (d.get("drops") or {}).items()},
            "rejects": {day: sum((o or {}).values()) for day, o in (d.get("rejects") or {}).items()},
            "flags": flags, "flag_kinds": dict(by), "detail": "private"}


def main():
    data, out = sys.argv[1], sys.argv[2]
    cur = (load(sys.argv[3], {}) if len(sys.argv) > 3 else {}) or {}
    hist = [h.get("version") for h in cur.get("history", [])] or [cur.get("version")]
    docs = load(os.path.join(data, "inbox.json"), [])
    try:
        sys.path.insert(0, os.path.dirname(os.path.abspath(__file__))); import statefile
        state = statefile.load(os.path.join(data, "inbox_state.json"))
    except Exception: state = {}
    now = time.time(); day, week = now - 86400, now - 7 * 86400
    EQ = equips(os.path.join(os.path.dirname(os.path.abspath(__file__)), ".."))
    S, TOOLS = {}, {}
    name = one_name(os.path.join(os.path.dirname(os.path.abspath(__file__)), ".."), data_dir=data)
    for d in docs:
        who = name(d.get("who") or "?")
        s = S.setdefault(who, {"rows24": 0, "room24": 0, "ch24": 0, "rows7": 0, "room7": 0, "late7": 0, "lag": [], "chat24": 0, "last": 0, "ver": d.get("ver") or "",
                               "eq24": 0, "equnread24": 0, "equnread_items": {}})
        if d.get("ver"): s["ver"] = d["ver"]
        for r in d.get("rows") or []:
            t = r.get("t") or 0
            if t < week: continue
            s["last"] = max(s["last"], t)
            if d.get("src") == "watcher-chat":
                if t >= day: s["chat24"] += 1
                continue
            placed = placed_room(r.get("r")) and bool(r.get("c"))
            s["rows7"] += 1; s["room7"] += placed
            lag = (r.get("fs") or t) - t
            if lag > 3600: s["late7"] += 1
            if t >= day and r.get("i") in EQ and r.get("k") != "b":
                tool = ("FM Watcher " + d["ver"]) if d.get("ver") else ("partner tool" if who == "Partner" else str(d.get("src") or "?")); tt = TOOLS.setdefault(tool, {"eq24": 0, "equnread24": 0})
                s["eq24"] += 1; tt["eq24"] += 1
                if not full_read(r.get("x")):
                    s["equnread24"] += 1; tt["equnread24"] += 1
                    s["equnread_items"][r["i"]] = s["equnread_items"].get(r["i"], 0) + 1
            if t >= day:
                s["rows24"] += 1; s["room24"] += placed; s["ch24"] += bool(r.get("c"))
                if 0 <= lag < 86400: s["lag"].append(lag)
    flags, kinds = [], []
    def add(kind, text): flags.append(text); kinds.append(kind)
    for k, t in double_scans(state, now): add(k, t)
    # the pump's pull from the Worker stopped before the newest posts (Nov 29 2026: it did for 3 hours unnoticed)
    pull = state.get("pull") or {}
    if pull.get("capped"): add("inbox-pull", f"Scan inbox: the pull stopped at {pull.get('pages')} pages ({pull.get('posts')} posts); the newest scans are not being read")
    # the pull reads at most 1,000,000 posts (tools/inbox.py PULL_PAGES x 2,000): say so well before it gets there
    elif (pull.get("posts") or 0) > 900000: add("inbox-pull", f"Scan inbox: {pull['posts']:,} posts waiting in the Worker; the pump stops reading at 1,000,000")
    for t in big_files(data): add("big-file", t)
    for who, s in S.items():
        lag = sorted(s.pop("lag"))
        s["lag_median_min"] = round(lag[len(lag) // 2] / 60, 1) if lag else None
        s["room_rate24"] = round(s["room24"] / s["rows24"], 3) if s["rows24"] else None
        s["room_rate7"] = round(s["room7"] / s["rows7"], 3) if s["rows7"] else None
        s["late_share7"] = round(s["late7"] / s["rows7"], 3) if s["rows7"] else None
        s["behind"] = hist.index(s["ver"]) if s["ver"] in hist else None
        s["unread_rate24"] = round(s["equnread24"] / s["eq24"], 3) if s["eq24"] else None
        top = sorted(s["equnread_items"].items(), key=lambda kv: -kv[1])
        s["equnread_items"] = dict(top[:8])
        if s["eq24"] >= BARS["min_eq"] and s["unread_rate24"] > BARS["unread"]:
            add("unread-stats", f"{who}: {round(s['unread_rate24'] * 100)}% of equipment rows came in with no stats read in the last 24 hours "
                         f"({s['equnread24']} of {s['eq24']}). Most: " + ", ".join(f"{k} {v}" for k, v in top[:4]))
        if s["rows24"] >= BARS["min_rows"]:
            if s["room_rate24"] < BARS["room"]:
                add("room-read", f"{who}: {round(s['room_rate24'] * 100)}% of shops placed in a room in the last 24 hours ({s['rows24']} shop rows)")
            if s["late_share7"] and s["late_share7"] > BARS["late"]:
                add("late-rows", f"{who}: {round(s['late_share7'] * 100, 1)}% of rows reached us over an hour late this week")
            if s["behind"] is not None and s["behind"] >= BARS["behind"]:
                add("old-release", f"{who}: watcher {s['ver']}, {s['behind']} releases behind")
    drops = state.get("drops") or {}
    rej = rejects()
    # Only today's (UTC) count: the Worker keeps 15 days, so the newest day with rejects can be days old and would
    # keep the flag up after the cause is fixed (Dec 5's 20 all came before the partner limit went up).
    today = time.strftime("%Y-%m-%d", time.gmtime())
    for d, o in sorted(rej.items())[-1:]:
        if d != today: continue
        n = sum(o.values())
        if n >= 20: add("worker-rejects", f"Worker turned away {n} uploads on {d}: " + ", ".join(f"{k} {v}" for k, v in o.items()))
    # The cloud stream reader (download/stream on the Hetzner server) reports in hourly to stream-status.json.
    # A report over 3 hours old, or a service that isn't running, means it stopped reading streams.
    ss = load(os.path.join(data, "stream-status.json"), None)
    stream = None
    if ss:
        try:
            import datetime
            sage = (now - datetime.datetime.fromisoformat(ss["at"]).timestamp()) / 3600
        except Exception:
            sage = 99
        stream = {"age_h": round(sage, 1), "service": ss.get("service"), "watching": len(ss.get("watching") or []),
                  "live_classic": len(ss.get("live_classic") or []), "shops_last_hour": ss.get("shops_last_hour")}
        if sage > 3: add("stream", f"Stream server: last report {sage:.0f} hours ago")
        elif ss.get("service") != "active": add("stream", f"Stream server: reader is {ss.get('service')}")
    for t in TOOLS.values(): t["unread_rate24"] = round(t["equnread24"] / t["eq24"], 3) if t["eq24"] else None
    eq_all = sum(t["eq24"] for t in TOOLS.values()); un_all = sum(t["equnread24"] for t in TOOLS.values())
    unread = {"eq24": eq_all, "equnread24": un_all, "rate24": round(un_all / eq_all, 3) if eq_all else None, "tools": TOOLS}
    detail = {"at": int(now * 1000), "bars": BARS, "current": cur.get("version"), "scanners": S, "stream": stream, "unread": unread,
              "drops": dict(sorted(drops.items())[-7:]), "rejects": rej, "flags": flags, "flag_kinds": kinds}
    dpath = os.environ.get("HEALTH_DETAIL") or os.path.join(os.path.dirname(os.path.abspath(out)), "health-detail.json")
    json.dump(detail, open(dpath, "w", encoding="utf-8"), indent=1, ensure_ascii=False)
    json.dump(public_view(detail), open(out, "w", encoding="utf-8"), indent=1, ensure_ascii=False)
    # job logs of this public repository are public: counts and kinds only, never the named sentences
    print("scanner health:", len(S), "scanners,", len(flags), "flags", dict(collections.Counter(kinds)))


if __name__ == "__main__":
    main()

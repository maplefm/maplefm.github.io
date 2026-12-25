"""Keep a lasting ledger of what every scanner has caught, so ranks and tiers never drop when old prices age out.
  python tools/ranks.py DATA_DIR OUT.json
Per scanner and per day (Eastern): sales caught, shops opened, rows read. A day already in the ledger keeps the
bigger of the old and new counts, so a file that has trimmed its old days never lowers anyone.
"""
import sys, os, re, json, datetime
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__))); import quietlog, hold; quietlog.install()   # public job logs: no exception messages
try:
    from zoneinfo import ZoneInfo
    ET = ZoneInfo("America/New_York")     # Eastern with daylight time: a day starts at local midnight all year
except Exception:
    ET = datetime.timezone(datetime.timedelta(hours=-5))
FILES = {"watcher.json": "Maya", "watcher-2.json": "Jack", "watcher-3.json": "Matt", "watcher-4.json": "Jimmy",
         "streams.json": None, "streams-vods.json": None, "inbox.json": None, "inbox-zenith.json": None}
OWNH = {"a4959daa", "bd22ad91", "6d3b4a44", "5b5738ce", "7528a716"}   # club members' own shops, as fingerprints

def own(name):
    x = 0x811c9dc5
    for c in ("clubfm:" + name.lower()).encode():
        x ^= c; x = (x * 0x01000193) & 0xffffffff
    return format(x, "08x") in OWNH

STREAMS = set()
# scanners the owner pays outside Club FM (data/pay.json): never on the ladder, in tiers or rank-up posts
try: _PAY = json.load(open(os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "data", "pay.json"), encoding="utf-8"))
except Exception: _PAY = {}
OFF_TAGS = {str(t)[:4] for t in _PAY.get("unpaid_tags") or []}
OFF_NAMES = {str(n) for n in _PAY.get("off_ladder_names") or []}
# scanner tag -> the ladder name its scans count under (Dec 1 2026, the owner: the Partner's sales go on Maya; still never paid)
RANK_AS = {str(k)[:4]: str(v) for k, v in (_PAY.get("rank_as") or {}).items()}
OLDOWN = "2e55a9a5"   # the owner's old scanner name, as a fingerprint; its days fold into Maya

def fp(name):
    x = 0x811c9dc5
    for c in ("clubfm:" + name.lower()).encode():
        x ^= c; x = (x * 0x01000193) & 0xffffffff
    return format(x, "08x")

OWNER = {}   # scanner tag -> its account or in-game name now (main fills it from links.json and inbox_state.json)

def fold(who):
    """"Name-tag" whose scanner id is now Name itself is the same player: the game name is read off their screen, and
    two scanners reading the same character name are one person's two PCs. Counted once under Name. Before Dec 1 2026
    the ledger folded the old days but each run's tally added "Name-tag" back, so meisvanni showed twice on the ranks
    with the same Nov 21 to 29 days."""
    base, _, tag = who.rpartition("-")
    if base and OWNER.get(tag, "").lower() == base.lower(): FOLDED[who] = base; return base
    return who

FOLDED = {}   # "Name-tag" -> Name folded this run; written to the ledger so the board folds today's live scans the same way
# the name a RANK_AS scanner's scans are filed under -> its ladder name; the board counts today's live scans by it. Keyed by
# name, never by install tag: ranks.json is public (Dec 20 2026, P8)
AS_NAMES = {}

def tally(data_dir):
    out = {}
    for f, name in FILES.items():
        try: docs = json.load(open(os.path.join(data_dir, f), encoding="utf-8"))
        except Exception: continue
        if not isinstance(docs, list): continue
        docs = hold.public_docs(docs, data_dir, "Zenith" if "zenith" in f else "")      # the totals are public: a listing counts once it is
        for d in docs:
            tag = str(d.get("inbox") or "")[:4]
            if not name and tag in RANK_AS:
                who = RANK_AS[tag]
                if d.get("who"): AS_NAMES[str(d["who"])[:24]] = who
            elif not name and (tag in OFF_TAGS or str(d.get("who") or "") in OFF_NAMES): continue
            else: who = name or d.get("by") or d.get("who") or "Guest"
            who = fold(str(who)[:24])
            if fp(who) == OLDOWN: who = "Maya"
            if f.startswith("streams"): STREAMS.add(who)
            try: st = datetime.datetime.fromisoformat(d["at"]).timestamp()
            except Exception: continue
            chat = "chat" in str(d.get("src", ""))
            for r in d.get("rows") or []:
                if own(str(r.get("s", ""))): continue
                t = r.get("t") or st
                day = datetime.datetime.fromtimestamp(t, ET).date().isoformat()
                c = out.setdefault(who, {}).setdefault(day, {"s": 0, "r": 0, "h": set()})
                c["r"] += 1
                if r.get("so") and r.get("k") != "b": c["s"] += 1
                if not chat: c["h"].add(str(r.get("s")) + "|" + d["at"])
    return out

def retz(led_who, scans):
    """Once, when days moved from a fixed UTC-4 to real Eastern time (Nov 28 2026): a day still fully in the files is
    counted again from scratch, so the hour that moved between two days isn't kept in both by bigger-of. Each
    scanner's earliest day in the files may be cut short by trimming, so it keeps bigger-of."""
    for who, days in scans.items():
        w = led_who.setdefault(who, {})
        for day in sorted(days)[1:]:
            c = days[day]; w[day] = [c["s"], len(c["h"]), c["r"]]

def main():
    data_dir, outp = sys.argv[1], sys.argv[2]
    try: led = json.load(open(outp, encoding="utf-8"))
    except Exception: led = {"who": {}}
    before = json.dumps(led.get("who"), sort_keys=True)
    for k in [k for k in led.get("who", {}) if fp(k) == OLDOWN]:
        m = led["who"].setdefault("Maya", {})
        for day, v in led["who"].pop(k).items():
            m[day] = [max(a, b) for a, b in zip(m.get(day, [0, 0, 0]), v)]   # the same scans logged under both names
    # a linked scanner used to show as "Name-tag" when its account already had another scanner under Name;
    # links.json (scanner tag -> account name) folds those days into Name, the same scans counted once
    links = {}
    if len(sys.argv) > 3:
        try: links = {str(k)[:4]: v for k, v in json.load(open(sys.argv[3])).items() if isinstance(v, str) and not str(k).startswith("stream:")}
        except Exception: links = {}
    for k in list(led.get("who", {})):
        base, _, tag = k.rpartition("-")
        if base and links.get(tag, "").lower() == base.lower():
            m = led["who"].setdefault(links[tag], {})
            for day, v in led["who"].pop(k).items():
                m[day] = [max(a, b) for a, b in zip(m.get(day, [0, 0, 0]), v)]
    # "Name-tag" rows: a scanner id that published under a name another scanner had first. Its days belong to whoever
    # that scanner id is now (its current name in the inbox), and the same days logged under the bare name during the
    # clash are the same scans, so they come off the bare name (Yint showed Zik's PC's first day twice, as Yint and as
    # Yint-3a3a, plus Yint-85ee for Yint's own days)
    try:
        sys.path.insert(0, os.path.dirname(os.path.abspath(__file__))); import statefile
        ids = statefile.load(os.path.join(data_dir, "inbox_state.json")).get("ids") or {}
    except Exception: ids = {}
    owner = {h[:4]: (links.get(h[:4]) or v.get("nm") or "") for h, v in ids.items()}
    OWNER.update(owner)
    for k in list(led.get("who", {})):
        base, _, tag = k.rpartition("-")
        if not base or tag not in owner or not owner[tag]: continue
        to = owner[tag]
        days = led["who"].pop(k)
        b = led["who"].get(base) or {}
        if to.lower() != base.lower():
            for day, v in days.items():
                if b.get(day) == v: del b[day]
            if base in led["who"] and not led["who"][base]: del led["who"][base]
        m = led["who"].setdefault(to, {})
        for day, v in days.items():
            m[day] = [max(x, y) for x, y in zip(m.get(day, [0, 0, 0]), v)]
    scans = tally(data_dir)
    if led.get("tz") != "America/New_York":
        retz(led["who"], scans); led["tz"] = "America/New_York"
    for who, days in scans.items():
        w = led["who"].setdefault(who, {})
        for day, c in days.items():
            new = [c["s"], len(c["h"]), c["r"]]
            old = w.get(day, [0, 0, 0])
            w[day] = [max(a, b) for a, b in zip(old, new)]
    for k in [k for k in led["who"] if k in OFF_NAMES]: del led["who"][k]
    led["stream"] = sorted(set(led.get("stream", [])) | STREAMS)
    # the board adds today's scans to the ledger itself: it folds the same names and counts the same tags under their ladder name
    # names from earlier runs stay, so a quiet spell doesn't drop one; a ledger from before Dec 20 2026 was keyed by tag
    keep = {k: v for k, v in (led.get("as") or {}).items() if not re.fullmatch(r"[0-9a-f]{4}", str(k))}
    led["fold"] = dict(sorted(FOLDED.items())); led["as"] = dict(sorted({**keep, **AS_NAMES}.items()))
    if json.dumps(led["who"], sort_keys=True) == before:
        print("no change"); return
    led["updated"] = datetime.datetime.now(datetime.timezone.utc).isoformat(timespec="seconds")
    json.dump(led, open(outp, "w", encoding="utf-8"), separators=(",", ":"), sort_keys=True)
    print(len(led["who"]), "scanners")   # counts only: job logs are public (the ladder itself is the ranks page)

if __name__ == "__main__":
    main()

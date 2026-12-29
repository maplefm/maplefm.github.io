"""Keep a lasting ledger of what every scanner has caught, so ranks and tiers never drop when old prices age out.
  python tools/ranks.py DATA_DIR OUT.json
Per scanner and per day (Eastern): sales caught, shops opened, rows read. A day already in the ledger keeps the
bigger of the old and new counts, so a file that has trimmed its old days never lowers anyone.
One scanner, one row: a scanner whose name changed (corrected, linked or typed anew) takes its days along (renamed),
and two spellings of one name are one row (spelled). The names each scanner went by stay in DATA_DIR/ranks-names.json.
"""
import sys, os, re, json, datetime
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__))); import quietlog, hold, credits; quietlog.install()   # public job logs: no exception messages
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

OLD_NAMES = credits.ALIAS   # an older name of the same scanner, from before its names were kept
SPELL = {}    # a name in small letters -> the one spelling its row has
WORLD = {}    # ladder name -> the worlds its scans of this run come from (scanners only, a stream has none)
FILED = {}    # install tag -> [the name its scans are filed under this run, the days they cover]

def spelled(who):
    """One row for one name, however it is written: the spelling with a capital, else the one seen first."""
    who = OLD_NAMES.get(who.lower(), who); k = who.lower(); cur = SPELL.get(k)
    if cur is None or (who[:1].isupper() and not cur[:1].isupper()): SPELL[k] = who
    return SPELL[k]

def bigger(led_who, to, day, v):
    d = led_who.setdefault(to, {}); d[day] = [max(a, b) for a, b in zip(d.get(day, [0, 0, 0]), v)]

def one_spelling(led_who):
    """The feeds changed how they write a name (Quillan, quillan), and the days still in the files were then counted under
    both. The same scans: the bigger count of each day stays, never the sum."""
    for who in list(led_who): spelled(who)
    for who in [w for w in led_who if spelled(w) != w]:
        for day, v in led_who.pop(who).items(): bigger(led_who, spelled(who), day, v)

def one_look(scans):
    """Both spellings of a name in the files of one run: different looks, so they add up."""
    for who in [w for w in scans if spelled(w) != w]:
        for day, c in scans.pop(who).items():
            to = scans.setdefault(spelled(who), {}).setdefault(day, {"s": 0, "r": 0, "h": set()})
            to["s"] += c["s"]; to["r"] += c["r"]; to["h"] |= c["h"]

def renamed(led_who, past, kept, links={}):
    """A scanner that shows under a new name brings the days it already had. inbox.py files all its days in the files
    under the name it has now, so those days stood in the ledger twice: once under each name. Only days this scanner
    itself still has in the files move, and never from a name someone else uses or used: another scanner, an account, a
    stream. A scanner that shows under the same new name is the same player's second computer, not someone else."""
    for tag, (now, days) in sorted(FILED.items()):
        other = lambda t: t != tag and FILED.get(t, [""])[0].lower() != now.lower()
        for old in past.get(tag) or []:
            k = old.lower()
            if k == now.lower() or k in kept: continue
            if any(t != tag and n.lower() == k for t, (n, _) in FILED.items()): continue
            if any(other(t) and str(n).lower() == k for t, n in list(OWNER.items()) + list(links.items())): continue
            if any(other(t) and k in (n.lower() for n in ns) for t, ns in past.items()): continue   # two scanners showed it: whose days are they?
            row = next((w for w in led_who if w.lower() == k), None)
            if not row: continue
            for day in [d for d in led_who[row] if d in days]: bigger(led_who, now, day, led_who[row].pop(day))
            if not led_who[row]: del led_who[row]

def names_file(data_dir): return os.path.join(data_dir, "ranks-names.json")

def past_names(data_dir):
    """Install tag -> the names it went by. Private: it stays in the archive, ranks.json never holds a tag."""
    try: j = json.load(open(names_file(data_dir), encoding="utf-8"))
    except Exception: return {}
    return {str(t): [str(n) for n in ns if isinstance(n, str)] for t, ns in j.items() if isinstance(ns, list)} if isinstance(j, dict) else {}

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
            who = spelled(who); mine = None
            if f.startswith("streams"): STREAMS.add(who)
            elif not name and tag and tag not in RANK_AS: mine = FILED.setdefault(tag, [who, set()]); mine[0] = who; WORLD.setdefault(who, set()).add("zenith" if "zenith" in f else "windia")
            try: st = datetime.datetime.fromisoformat(d["at"]).timestamp()
            except Exception: continue
            chat = "chat" in str(d.get("src", ""))
            for r in d.get("rows") or []:
                if own(str(r.get("s", ""))): continue
                t = r.get("t") or st
                day = datetime.datetime.fromtimestamp(t, ET).date().isoformat()
                if mine: mine[1].add(day)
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
    owner = {t: (links.get(t) or v.get("nm") or "") for t, v in ((v.get("tag") or h[:4], v) for h, v in ids.items()) if t != "none"}      # "none": tools/scannertags.py, WAIT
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
    one_spelling(led["who"])
    scans = tally(data_dir)
    one_spelling(led["who"])                   # a scan of this run can bring the spelling with a capital
    one_look(scans)
    past = past_names(data_dir)
    streams = {str(n).lower() for n in set(led.get("stream", [])) | STREAMS}
    renamed(led["who"], past, streams | {str(n).lower() for n in list(FILES.values()) + list(RANK_AS.values()) if n}, links)
    if led.get("tz") != "America/New_York":
        retz(led["who"], scans); led["tz"] = "America/New_York"
    for who, days in scans.items():
        w = led["who"].setdefault(who, {})
        for day, c in days.items():
            new = [c["s"], len(c["h"]), c["r"]]
            old = w.get(day, [0, 0, 0])
            w[day] = [max(a, b) for a, b in zip(old, new)]
    for k in [k for k in led["who"] if k in OFF_NAMES]: del led["who"][k]
    led["stream"] = sorted({spelled(str(n)) for n in set(led.get("stream", [])) | STREAMS})
    # which world a name's character is in, for its picture: written only when it isn't Windia, kept through a quiet spell
    seen = {spelled(n): ("both" if len(w) > 1 else min(w)) for n, w in WORLD.items()}
    led["world"] = {n: w for n, w in sorted({**(led.get("world") or {}), **seen}.items()) if w != "windia" and n in led["who"]}
    now = {t: past.get(t, []) + ([n] if n not in past.get(t, []) else []) for t, (n, _) in FILED.items()}
    if {**past, **now} != past:
        json.dump({**past, **now}, open(names_file(data_dir), "w", encoding="utf-8"), separators=(",", ":"), sort_keys=True)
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

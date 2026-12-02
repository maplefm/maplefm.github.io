"""Apply quest facts confirmed in game (tools/quests_seen.json) to an item guide.

  python3 tools/questseen.py <itemguide.json>      rewrites the file in place
  apply(guide) -> number of quests changed          used by tools/itemguide.py before it writes

A confirmed field replaces the value from the game files and leaves the quest's 'unconfirmed' list, and the quest
gets 'seen': {fields, date}. An entry whose id and name don't both match is skipped and named, never applied to the
wrong quest. Running it twice changes nothing the second time.
"""
import json, os, sys

HERE = os.path.dirname(os.path.abspath(__file__))
FIELDS = {"exp", "meso", "fame", "get", "need", "kill", "lv"}


def load():
    try: return json.load(open(os.path.join(HERE, "quests_seen.json"), encoding="utf-8")).get("quests") or {}
    except Exception as e:
        print("quests_seen.json unreadable:", e); return {}


def hidden():
    try: return json.load(open(os.path.join(HERE, "quests_seen.json"), encoding="utf-8")).get("hidden") or {}
    except Exception: return {}


def apply(guide, seen=None, hide=None):
    hide = (hidden() if seen is None else {}) if hide is None else hide
    seen = load() if seen is None else seen
    # game-system quests no player sees leave the guide (id and name must both match)
    qs = guide.get("quests") or []
    keep = [q for q in qs if hide.get(str(q.get("id"))) != q.get("n")]
    dropped = len(qs) - len(keep)
    if dropped: guide["quests"] = keep
    by_id = {str(q.get("id")): q for q in guide.get("quests") or []}
    changed = 0
    for qid, s in seen.items():
        q = by_id.get(str(qid))
        if not q or q.get("n") != s.get("n"):
            print("quests_seen: no quest %s named %r, skipped" % (qid, s.get("n"))); continue
        flds = [f for f in s.get("fields") or [] if f in FIELDS and f in s]
        before = json.dumps(q, sort_keys=True)
        for f in flds: q[f] = s[f]
        unc = [f for f in q.get("unconfirmed") or [] if f not in flds]
        if unc: q["unconfirmed"] = unc
        else: q.pop("unconfirmed", None)
        q["seen"] = {"fields": flds, "date": s.get("seen")}
        if json.dumps(q, sort_keys=True) != before: changed += 1
    return changed + dropped


if __name__ == "__main__":
    p = sys.argv[1]
    g = json.load(open(p, encoding="utf-8"))
    n = apply(g)
    json.dump(g, open(p, "w", encoding="utf-8"), ensure_ascii=False, separators=(",", ":"))
    print("quests_seen: %d quests changed" % n)

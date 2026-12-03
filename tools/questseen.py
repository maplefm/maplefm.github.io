"""Apply quest facts confirmed in game (tools/quests_seen.json) to an item guide.

  python3 tools/questseen.py <itemguide.json>      rewrites the file in place
  apply(guide) -> number of quests changed          used by tools/itemguide.py before it writes

A confirmed field replaces the value from the game files and leaves the quest's 'unconfirmed' list, and the quest
gets 'seen': {fields, date}. An entry whose id and name don't both match is skipped and named, never applied to the
wrong quest. Running it twice changes nothing the second time.
"""
import json, os, sys

HERE = os.path.dirname(os.path.abspath(__file__))
FIELDS = {"exp", "meso", "fame", "get", "need", "kill", "lv", "start"}


def load():
    try: return json.load(open(os.path.join(HERE, "quests_seen.json"), encoding="utf-8")).get("quests") or {}
    except Exception as e:
        print("quests_seen.json unreadable:", e); return {}


def reported():
    try: return json.load(open(os.path.join(HERE, "quests_seen.json"), encoding="utf-8")).get("reported") or {}
    except Exception: return {}


def town_fixes():
    try: return json.load(open(os.path.join(HERE, "quest_town_fix.json"), encoding="utf-8")).get("fixes") or {}
    except Exception: return {}


def apply_towns(guide, fixes=None):
    """Put the right start town on quests whose giver shares a name with another NPC (tools/quest_town_fix.json)."""
    fixes = town_fixes() if fixes is None else fixes; n = 0
    by = {str(q.get("id")): q for q in guide.get("quests") or []}
    for qid, f in fixes.items():
        q = by.get(qid)
        if not q or q.get("n") != f.get("n"): print("quest_town_fix: skipped", qid, f.get("n")); continue
        if q.get("town") != f["town"]: q["town"] = f["town"]; n += 1
    return n


def sourced_drops():
    try: return json.load(open(os.path.join(HERE, "drops_sourced.json"), encoding="utf-8")).get("drops") or {}
    except Exception: return {}


def apply_reported(guide, rep=None):
    """Facts read on named public sites where the game files have nothing: the value is shown, the field stays in
    'unconfirmed', and the quest gets 'reported': {fields, src}. Never over a field confirmed in game."""
    rep = reported() if rep is None else rep
    by_id = {str(q.get("id")): q for q in guide.get("quests") or []}
    changed = 0
    for qid, s in rep.items():
        q = by_id.get(str(qid))
        if not q or q.get("n") != s.get("n"):
            print("quests reported: no quest %s named %r, skipped" % (qid, s.get("n"))); continue
        seen = set((q.get("seen") or {}).get("fields") or [])
        flds = [f for f in s.get("fields") or [] if f in FIELDS and f in s and f not in seen]
        before = json.dumps(q, sort_keys=True)
        for f in flds: q[f] = s[f]
        if flds: q["reported"] = {"fields": flds, "src": list(s.get("src") or [])}
        else: q.pop("reported", None)
        if json.dumps(q, sort_keys=True) != before: changed += 1
    return changed


def apply_drops(guide, drops=None):
    """Drops listed by named public sites (tools/drops_sourced.json), added to the last good guide when the full
    build can't run. The item is found by its game id; the monster's map and id come from its other drops in the
    guide. A drop already there is left alone."""
    drops = sourced_drops() if drops is None else drops
    items = guide.get("items") or {}; ids = guide.get("ids") or {}
    by_id = {str(v): k for k, v in ids.items()} if isinstance(ids, dict) else {}
    added = 0
    for mob, m in drops.items():
        row0 = next((r for v in items.values() for r in v.get("d", []) if r and r[0].lower() == mob.lower()), None)
        for gid, nm in m.get("d") or []:
            name = by_id.get(str(gid)) or (nm if nm in items else None)
            if not name: print("drops sourced: item %s (%s) not in the guide, skipped" % (gid, nm)); continue
            rows = items.setdefault(name, {}).setdefault("d", [])
            if any(r and r[0].lower() == mob.lower() for r in rows): continue
            rows.append([row0[0] if row0 else mob, (row0[1] if row0 else 0) or m.get("lv", 0), None, 0, row0[4] if row0 else "", 0, row0[6] if row0 and len(row0) > 6 else None])
            added += 1
    return added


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
    print("quests reported: %d quests changed" % apply_reported(g))
    print("drops sourced: %d added" % apply_drops(g))
    print("start towns fixed: %d" % apply_towns(g))
    json.dump(g, open(p, "w", encoding="utf-8"), ensure_ascii=False, separators=(",", ":"))
    print("quests_seen: %d quests changed" % n)

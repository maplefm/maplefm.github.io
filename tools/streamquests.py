"""Quest needs read off public streams (download/stream/questread.py), brought to the site.

  python3 tools/streamquests.py public <archive stream-quests.json> <public stream-quests.json>
      the copy the site may show: channel names are replaced by how many channels agree
  python3 tools/streamquests.py apply <itemguide.json> <public stream-quests.json> [review.json]
      rewrites the guide in place; apply(guide, report) -> (confirmed, corrected, review list)

The rule (the owner's, Dec 3 2026): a stream fact goes live on two streams, or on one stream that agrees with the
game files. So:
  1. A read that lists exactly what the guide lists confirms the quest's needs ('need' and 'kill' leave
     'unconfirmed', and the quest is marked seen on a stream). One channel is enough.
  2. A read from two or more channels that names the same things as the guide with a different count corrects the
     count.
  3. Anything else (other names, fewer lines, one channel that disagrees) changes nothing and goes on a review list.
A field the owner confirmed in game (tools/quests_seen.json) is never touched.
"""
import json, sys

BY = "read on a stream"


def public(report):
    out = {"at": report.get("at", 0), "quests": {}}
    for qid, e in (report.get("quests") or {}).items():
        reads = []
        for r in (e.get("reads") or {}).values():
            reads.append({"need": r.get("need") or [], "kill": r.get("kill") or [], "channels": len(r.get("ch") or []), "last": r.get("last", 0)})
        if reads: out["quests"][str(qid)] = {"n": e.get("n"), "reads": sorted(reads, key=lambda r: (-r["channels"], -r["last"]))}
    return out


def _pairs(rows):
    return sorted([str(r[0]), int(r[1])] for r in rows or [])


def apply(guide, report):
    by_id = {str(q.get("id")): q for q in guide.get("quests") or []}
    confirmed = corrected = 0; review = []
    for qid, e in sorted((report.get("quests") or {}).items()):
        q = by_id.get(str(qid))
        if not q or q.get("n") != e.get("n"):
            continue
        seen = q.get("seen") or {}
        locked = set(seen.get("fields") or []) - set(seen.get("stream") or [])   # confirmed in game by a person
        g_need, g_kill = _pairs(q.get("need")), _pairs(q.get("kill"))
        took = None
        for r in e.get("reads") or []:
            need, kill, ch = _pairs(r.get("need")), _pairs(r.get("kill")), int(r.get("channels") or 0)
            if ch < 1: continue
            if need == g_need and kill == g_kill:
                took = ("same", need, kill); break
            same_names = [n[0] for n in need] == [n[0] for n in g_need] and [k[0] for k in kill] == [k[0] for k in g_kill]
            # a count that is the guide's count with a digit stuck on the front (41 for 1) is a misread slash, not a fact
            glued = any(str(b[1]) != str(a_[1]) and str(b[1]).endswith(str(a_[1])) for a_, b in zip(g_need + g_kill, need + kill)) if same_names else False
            if same_names and ch >= 2 and not glued and not ({"need", "kill"} & locked):
                took = ("fix", need, kill); break
            review.append({"id": q["id"], "n": q["n"], "guide": {"need": g_need, "kill": g_kill}, "stream": {"need": need, "kill": kill}, "channels": ch,
                           "why": "looks like a misread slash" if same_names and glued else "same things, another count, one channel so far" if same_names else "fewer lines than the guide" if all(n in g_need for n in need) and all(k in g_kill for k in kill) else "names differ"})
        if not took:
            continue
        before = json.dumps(q, sort_keys=True)
        kind, need, kill = took
        if kind == "fix":
            cnt = dict((n[0], n[1]) for n in need)
            q["need"] = [[n[0], cnt[str(n[0])]] + list(n[2:]) for n in q.get("need") or []]
            cnt = dict((k[0], k[1]) for k in kill)
            q["kill"] = [[k[0], cnt[str(k[0])]] + list(k[2:]) for k in q.get("kill") or []]
        flds = [f for f in ("need", "kill") if f not in locked and (q.get(f) or f in (q.get("unconfirmed") or []))]
        if flds:
            unc = [f for f in q.get("unconfirmed") or [] if f not in flds]
            if unc: q["unconfirmed"] = unc
            else: q.pop("unconfirmed", None)
            s = dict(seen)
            s["fields"] = [f for f in (seen.get("fields") or []) if f not in flds] + flds
            s["stream"] = flds
            s.setdefault("by", BY)
            q["seen"] = s
        if json.dumps(q, sort_keys=True) != before:
            if kind == "fix": corrected += 1
            else: confirmed += 1
    return confirmed, corrected, review


if __name__ == "__main__":
    if sys.argv[1] == "public":
        try: rep = json.load(open(sys.argv[2], encoding="utf-8"))
        except Exception as e: print("stream quests: nothing to copy:", e); sys.exit(0)
        json.dump(public(rep), open(sys.argv[3], "w", encoding="utf-8"), ensure_ascii=False, separators=(",", ":"))
        print("stream quests: %d quests copied" % len(rep.get("quests") or {}))
    elif sys.argv[1] == "apply":
        g = json.load(open(sys.argv[2], encoding="utf-8"))
        try: rep = json.load(open(sys.argv[3], encoding="utf-8"))
        except Exception as e: print("stream quests: no report, nothing applied:", e); sys.exit(0)
        c, f, rv = apply(g, rep)
        json.dump(g, open(sys.argv[2], "w", encoding="utf-8"), ensure_ascii=False, separators=(",", ":"))
        if len(sys.argv) > 4: json.dump({"at": rep.get("at", 0), "review": rv}, open(sys.argv[4], "w", encoding="utf-8"), ensure_ascii=False, indent=1)
        print("stream quests: %d confirmed, %d counts corrected, %d for review" % (c, f, len(rv)))

"""A quest's earlier names, kept with it, so a new name never costs a player a Quest Log record or a link.

The Quest Log keeps each player's done and in-progress marks by quest name, and a quest's page address comes from its
name. A quest can change name between two guides: most often when one read from the game files alone (tools/questgame.py,
while the wiki is down) comes back from the full build spelled the wiki's way. This compares the new guide with the one
on the site, by quest id, and keeps every earlier name the quest had in "was". The Quest Log carries a mark made under
an earlier name over to the current one, and the quest pages keep the earlier address as a forwarding page
(tools/worldpages.py).

python3 tools/questnames.py NEW_GUIDE PUBLISHED_GUIDE   (rewrites NEW_GUIDE in place; never fails the run)
"""
import json, sys


def apply(new, prev):
    """sets q["was"] on each quest of new whose id had other names in prev (its name then, and its own "was");
    returns how many quests changed"""
    before = {q.get("id"): q for q in (prev or {}).get("quests") or [] if q.get("id") is not None}
    names = {q.get("n") for q in new.get("quests") or []}
    n = 0
    for q in new.get("quests") or []:
        p = before.get(q.get("id"))
        if not p: continue
        was = list(p.get("was") or [])
        if p.get("n") and p["n"] not in was: was.append(p["n"])
        # never the current name, and never a name another quest has now: a mark under that name is that quest's
        was = [w for w in was if w != q.get("n") and w not in names]
        if was != (q.get("was") or []):
            if was: q["was"] = was
            else: q.pop("was", None)
            n += 1
    return n


if __name__ == "__main__":
    try:
        g = json.load(open(sys.argv[1], encoding="utf-8"))
        try: prev = json.load(open(sys.argv[2], encoding="utf-8"))
        except Exception: prev = {}
        k = apply(g, prev)
        json.dump(g, open(sys.argv[1], "w", encoding="utf-8"), ensure_ascii=False, separators=(",", ":"))
        print("quests with an earlier name kept: %d changed" % k)
    except Exception as e:
        print("quest names not compared:", e)

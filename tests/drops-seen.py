"""tools/drops_seen.json (drops a Club FM player saw in game): every entry names a real monster and the game's own
item id and name, and tools/itemguide.py reads it before the MeowDB-era reports."""
import json, os, sys
R = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
seen = json.load(open(os.path.join(R, "tools/drops_seen.json"), encoding="utf-8"))
db = json.load(open(os.path.join(R, "data/itemdb.json"), encoding="utf-8"))
names = {}
for r in db.get("items") or db.get("rows") or []:
    if isinstance(r, dict): names[str(r.get("id"))] = r.get("name") or r.get("n")
    elif isinstance(r, list): names[str(r[1])] = r[0]
mj = json.load(open(os.path.join(R, "data/mobs.json"), encoding="utf-8"))
mobs = {k.lower() for k in mj}
bad = []
for mob, m in seen.items():
    if mobs and mob.lower() not in mobs: bad.append(f"{mob}: no such monster")
    for gid, nm in m["d"]:
        if names and names.get(gid) not in (None, nm): bad.append(f"{mob}: {gid} is {names.get(gid)}, not {nm}")
        if names and gid not in names: bad.append(f"{mob}: item {gid} not in itemdb")
        if not any(s[0] == nm for s in m.get("seen") or []): bad.append(f"{mob}: {nm} has no who/when")
src = open(os.path.join(R, "tools/itemguide.py"), encoding="utf-8").read()
if '("drops_seen.json", "drops_sourced.json", "drops_reported.json")' not in src: bad.append("itemguide.py does not read drops_seen.json first")
print("checked", sum(len(m["d"]) for m in seen.values()), "seen drops; item names", len(names), "monsters", len(mobs))
if bad: print("\n".join(bad)); sys.exit(1)
print("ok")

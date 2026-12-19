"""maplestory.io Classic World adapter: raw API responses -> normalized dataset (gamedb.dataset/1).

Offline by design. Fetching is a separate, tiny step (fetch_plan() lists the requests; a GitHub job would run them
with the same limits as tools/gamefiles.py) so that parsing can be tested on saved responses and a fetch failure can
never look like an empty game.

Normalized dataset directory:
  manifest.json   {"schema": "gamedb.dataset/1", "provider", "dataset", "fetched_at", "complete", "counts", "requests",
                   "errors", "unsupported": {field: count}}
  records.jsonl   one entity per line: {"id", "type", "game_id", "name", "f": {attr: value}, "e": [[edge, dst, props]]}

Field names read here are the ones Club FM's existing builders already parse from maplestory.io (tools/itemdb.py,
tools/world.py, tools/skilldata.py), so the adapter adds no new assumptions about the provider. Anything else the
provider sends is counted under "unsupported" so a silent structure change is visible.

  python3 extract_io.py RAW_DIR OUT_DIR --dataset io:MCW-1.2 [--fetched-at ISO]
  python3 extract_io.py --from-db gamedb.sqlite OUT_DIR --dataset io:MCW-1.2     (baseline from the real database)
"""
import argparse, json, os, sqlite3, sys
from collections import Counter

JOBS = {"Warrior": "Warrior", "Magician": "Magician", "Bowman": "Bowman", "Thief": "Thief", "Pirate": "Pirate"}
ITEM_KNOWN = {"id", "name", "desc", "typeInfo", "requiredJobs", "requiredLevel", "isCash", "requiredGender"}
MOB_META = {"level": "lv", "maxHP": "hp", "exp": "exp", "physicalDamage": "atk", "magicDamage": "matk", "accuracy": "acc",
            "evasion": "eva", "physicalDefense": "wdef", "magicDefense": "mdef", "minimumPushDamage": "kb", "isBoss": "boss",
            "isUndead": "undead", "elementalAttributes": "elem"}
MOB_KNOWN = set(MOB_META) | {"maxMP", "speed", "mobType", "isBodyAttack", "summonType", "linksToOtherMob", "revivesMonster",
                             "isAutoAggro", "noFlip", "fs", "pushed", "mp", "flySpeed", "chaseSpeed", "isFirstAttack", "firstAttack"}
MAP_KNOWN = {"id", "name", "streetName", "portals", "mobs", "npcs", "miniMap", "vrBounds", "mobRate", "isTown", "returnMap",
             "backgroundMusic", "footholds", "ladderRopes", "isSwim", "fieldLimit", "timeLimit", "decHP", "isPersonalShop"}
NPC_PRICE = {"price"}   # /item/{id}: metaInfo.price is the NPC sell price itemdb.py reads


def fetch_plan(version, list_only=False):
    """the requests a fetch job makes, in order (the job applies MAX_REQUESTS, TRIES and back-off like gamefiles.py)"""
    base = f"https://maplestory.io/api/MCW/{version}"
    plan = [f"{base}/item", f"{base}/mob", f"{base}/map", f"{base}/npc", f"{base}/quest"]
    if not list_only: plan.append(f"{base}/mob/{{id}} for every mob; {base}/map/{{id}} for every map; {base}/item/{{id}} for non-cash items")
    return plan


def _load(raw, name):
    p = os.path.join(raw, name)
    if not os.path.exists(p): return None
    return json.load(open(p, encoding="utf-8"))


def from_raw(raw, dataset, fetched_at):
    recs, errors, unsupported = [], [], Counter()
    items = _load(raw, "item.json")
    if not isinstance(items, list): errors.append("item list missing or not a list")
    for it in items if isinstance(items, list) else []:
        if not isinstance(it, dict): errors.append("item list entry is not an object"); continue
        unsupported.update(k for k in it if k not in ITEM_KNOWN)
        name = (it.get("name") or "").strip()
        if not name or not it.get("id"): continue
        ti = it.get("typeInfo") or {}
        f = {"name": name, "category": f"{ti.get('overallCategory') or ''}:{ti.get('subCategory') or ''}",
             "req_level": it.get("requiredLevel") or 0, "cash": bool(it.get("isCash")),
             "req_jobs": [JOBS[j] for j in it.get("requiredJobs") or [] if j in JOBS] or ["any"]}
        d = _load(raw, f"item-{it['id']}.json")
        if isinstance(d, dict):
            mi = d.get("metaInfo") or {}
            if mi.get("price"): f["npc_sell_price"] = mi["price"]
            if d.get("description", {}).get("description"): f["description"] = d["description"]["description"]
        recs.append({"id": f"item:{it['id']}", "type": "item", "game_id": it["id"], "name": name, "f": f, "e": []})
    mobs = _load(raw, "mob.json")
    if not isinstance(mobs, list): errors.append("mob list missing or not a list")
    for m in mobs if isinstance(mobs, list) else []:
        if not isinstance(m, dict): errors.append("mob list entry is not an object"); continue
        if not m.get("id") or m["id"] >= 9000000: continue
        d = _load(raw, f"mob-{m['id']}.json")
        if not isinstance(d, dict) or not isinstance(d.get("meta"), dict):
            errors.append(f"mob {m['id']} detail missing"); continue
        meta = d["meta"]
        unsupported.update(k for k in meta if k not in MOB_KNOWN)
        f = {"name": d.get("name") or m.get("name")}
        for k, a in MOB_META.items():
            if k in meta: f[a] = meta[k]
        recs.append({"id": f"mob:{m['id']}", "type": "mob", "game_id": m["id"], "name": f["name"], "f": f, "e": []})
    maps = _load(raw, "map.json")
    if not isinstance(maps, list): errors.append("map list missing or not a list")
    for mp in maps if isinstance(maps, list) else []:
        if not isinstance(mp, dict): errors.append("map list entry is not an object"); continue
        if not mp.get("id"): continue
        d = _load(raw, f"map-{mp['id']}.json")
        if not isinstance(d, dict):
            errors.append(f"map {mp['id']} detail missing"); continue
        unsupported.update(k for k in d if k not in MAP_KNOWN)
        vr = d.get("vrBounds") or {}
        f = {"name": d.get("name") or mp.get("name"), "minimap": bool(d.get("miniMap"))}
        if vr.get("width"): f["size_px"] = [vr.get("width"), vr.get("height")]
        if d.get("mobRate") is not None: f["mob_rate"] = d["mobRate"]
        e = []
        for x in d.get("mobs") or []:
            if isinstance(x, dict) and x.get("id") and not x.get("hidden"): e.append(["spawn_point", f"mob:{x['id']}", {"x": x.get("x"), "y": x.get("y")}])
        # portals: Club FM reads them from the wiki today (tools/world.py), so the adapter does not guess io's portal fields
        recs.append({"id": f"map:{mp['id']}", "type": "map", "game_id": mp["id"], "name": f["name"], "f": f, "e": e})
    counts = Counter(r["type"] for r in recs)
    return {"schema": "gamedb.dataset/1", "provider": "maplestory.io", "dataset": dataset, "fetched_at": fetched_at,
            "complete": not errors, "counts": dict(counts), "errors": errors[:50], "n_errors": len(errors),
            "unsupported": dict(unsupported)}, recs


IO_SOURCES = ("io-mcw", "world-derived")


def from_db(dbpath, dataset):
    """the game-data part of the real database as a dataset: what maplestory.io gave Club FM (baseline for diffs)"""
    c = sqlite3.connect(dbpath)
    recs = {}
    for e, t, g, n in c.execute("SELECT entity_id, type, game_id, name FROM entity WHERE type IN ('item','mob','map','skill','quest') AND game_id IS NOT NULL"):
        recs[e] = {"id": e, "type": t, "game_id": g, "name": n, "f": {}, "e": []}
    # the newest value each attribute had FROM THE GAME DATA, even where a later patch note now supersedes it
    for e, a, v, s in c.execute("SELECT entity_id, attr, value_json, source_id FROM fact WHERE status IN ('current','superseded') ORDER BY fact_id"):
        if e in recs and s in IO_SOURCES: recs[e]["f"][a] = None if v is None else json.loads(v)
    recs = {k: r for k, r in recs.items() if r["f"]}          # only what the game data itself gave
    for r in recs.values(): r["f"].setdefault("name", r["name"])
    for t, s, d, p in c.execute("SELECT type, src, dst, props_json FROM relation WHERE status='current' AND source_id='io-mcw' ORDER BY rel_id"):
        if s in recs: recs[s]["e"].append([t, d, json.loads(p) if p else {}])
    recs = [r for r in recs.values() if r["f"]]
    counts = Counter(r["type"] for r in recs)
    fetched = c.execute("SELECT v FROM build_info WHERE k='built_at'").fetchone()
    return {"schema": "gamedb.dataset/1", "provider": "maplestory.io", "dataset": dataset, "fetched_at": json.loads(fetched[0]) if fetched else None,
            "complete": True, "counts": dict(counts), "errors": [], "n_errors": 0, "unsupported": {},
            "note": "Built from the canonical database's maplestory.io facts (the real approved data)."}, recs


def write(out, manifest, recs):
    os.makedirs(out, exist_ok=True)
    recs = sorted(recs, key=lambda r: r["id"])
    with open(os.path.join(out, "records.jsonl"), "w", encoding="utf-8") as f:
        for r in recs: f.write(json.dumps(r, ensure_ascii=False, sort_keys=True) + "\n")
    json.dump(manifest, open(os.path.join(out, "manifest.json"), "w"), indent=1, sort_keys=True)


def read(d):
    man = json.load(open(os.path.join(d, "manifest.json"), encoding="utf-8"))
    recs = [json.loads(l) for l in open(os.path.join(d, "records.jsonl"), encoding="utf-8") if l.strip()]
    return man, recs


if __name__ == "__main__":
    ap = argparse.ArgumentParser()
    ap.add_argument("src"); ap.add_argument("out")
    ap.add_argument("--dataset", required=True); ap.add_argument("--fetched-at", default=None)
    ap.add_argument("--from-db", action="store_true")
    a = ap.parse_args()
    man, recs = from_db(a.src, a.dataset) if a.from_db else from_raw(a.src, a.dataset, a.fetched_at)
    write(a.out, man, recs)
    print(json.dumps({k: man[k] for k in ("dataset", "complete", "counts", "n_errors", "unsupported")}))
    sys.exit(0 if man["complete"] else 3)

"""Coverage of the canonical database by entity type: how many values are known and at what confidence, and how
many links come from each approval class. Machine-readable (coverage.json) for the review and for thread 04's audit.
  python3 coverage.py out/gamedb.sqlite > out/coverage.json"""
import json, sqlite3, sys
from collections import defaultdict

KEY = {"item": ["name", "category", "req_level", "npc_sell_price", "base_stats"], "mob": ["lv", "hp", "exp", "wdef", "mdef", "acc", "eva", "meso_drop"],
       "map": ["name", "map_type", "mob_rate", "size_px", "recommended_level"], "skill": ["name", "max_level", "lv.d", "lv.m"],
       "quest": ["req_level", "reward_exp", "reward_meso"], "class": ["name"], "npc": [], "recipe": [], "region": []}


def main(db):
    c = sqlite3.connect(db)
    out = {"schema": "gamedb.coverage/1", "by_type": {}, "edges": {}}
    for t, keys in KEY.items():
        ents = [e for e, in c.execute("SELECT entity_id FROM entity WHERE type=? AND status!='removed'", (t,))]
        row = {"records": len(ents), "with_game_id": c.execute("SELECT COUNT(*) FROM entity WHERE type=? AND game_id IS NOT NULL", (t,)).fetchone()[0],
               "attributes": {}}
        for k in keys:
            d = defaultdict(int)
            for conf, n in c.execute("SELECT cf.confidence, COUNT(DISTINCT e.entity_id) FROM entity e JOIN current_fact cf ON cf.entity_id=e.entity_id "
                                     "AND cf.attr=? WHERE e.type=? GROUP BY cf.confidence", (k, t)):
                d[conf] += n
            have = sum(v for kk, v in d.items() if kk != "UNKNOWN")
            row["attributes"][k] = {"known": have, "missing_or_unknown": len(ents) - have, "by_confidence": dict(d)}
        out["by_type"][t] = row
    for t, appr, conf, n in c.execute("SELECT r.type, s.approval, r.confidence, COUNT(*) FROM relation r JOIN source s USING(source_id) "
                                      "WHERE r.status='current' GROUP BY 1,2,3"):
        out["edges"].setdefault(t, []).append({"approval": appr, "confidence": conf, "count": n})
    drops = c.execute("SELECT COUNT(*), SUM(json_extract(props_json,'$.rate_pct') IS NOT NULL) FROM relation WHERE type='drops' AND status='current'").fetchone()
    out["drops"] = {"edges": drops[0], "with_measured_rate": drops[1]}
    out["sources"] = [dict(zip(("id", "approval", "lineage_root", "registry_id"), r)) for r in c.execute("SELECT source_id, approval, lineage_root, registry_id FROM source")]
    out["conflicts_open"] = c.execute("SELECT COUNT(*) FROM conflict WHERE status='open'").fetchone()[0]
    out["newest_patch_read"] = json.loads(c.execute("SELECT v FROM build_info WHERE k='newest_patch'").fetchone()[0])
    out["newest_patch_known"] = json.loads(c.execute("SELECT v FROM build_info WHERE k='newest_known_patch'").fetchone()[0])
    return out


if __name__ == "__main__":
    print(json.dumps(main(sys.argv[1]), indent=1, sort_keys=True))

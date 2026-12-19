#!/usr/bin/env python3
"""Site/engine slice of the equipment-stat registry. Keeps exactly what classify() and resolve() read plus the labels a
page shows; drops build notes (ceiling basis text, sources, conflicts detail, natural_roll, which classify() recomputes).
Never reads the private registry: give it the PUBLIC file. Usage:
    python3 tools/gamedata/equip_registry_slim.py equip-registry.public.json equip-registry.slim.json"""
import hashlib, json, sys

ITEM_KEYS = ("id", "name", "category", "weapon", "cash", "req_level", "classes", "base", "slots", "scrollable_stats",
             "valued_by_class", "base_status", "own_price_lines", "name_shared_with")
CAT_KEYS = ("weapon", "scroll_lines", "scrollable_stats", "priced_stats_table", "scroll_table_status")
PRIVATE_ONLY = ("req_stats", "requirement_differences_private", "client_values")


def slim(reg, src_bytes=b""):
    if reg.get("public_variant") is not True:
        raise SystemExit("refusing: give the PUBLIC registry (public_variant true), never the private one")
    items = {}
    for k, it in reg["items"].items():
        if not it.get("id"):
            raise SystemExit("refusing: item %r has no game id (key %s); rebuild with equip_registry.py, which lists such items in no_game_id_left_out" % (it.get("name"), k))
        o = {f: it[f] for f in ITEM_KEYS if f in it}
        o["ceiling_for_flagging_only"] = {s: {"value": c.get("value")} for s, c in it.get("ceiling_for_flagging_only", {}).items()}
        for f in PRIVATE_ONLY:
            assert f not in it, "private field %s in a public registry" % f
        items[k] = o
    return {"schema": reg["schema"], "slim": True, "classifier_version": CLASSIFIER_VERSION,
            "source": {"generated_at": reg.get("generated_at"), "game_version": reg.get("game_version"),
                       "sha256": hashlib.sha256(src_bytes).hexdigest() if src_bytes else None},
            "rules": dict(reg.get("rules") or {}, **CURRENT_RULES), "stat_names": reg.get("stat_names"), "ambiguous_names": reg.get("ambiguous_names", {}),
            "no_game_id_left_out": reg.get("no_game_id_left_out", []),
            "categories": {c: {f: v[f] for f in CAT_KEYS if f in v} for c, v in reg["categories"].items()},
            "items": items}


import os
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from equip_registry import CLASSIFIER_VERSION  # noqa: E402
import re as _re
_src = open(os.path.join(os.path.dirname(os.path.abspath(__file__)), "equip_registry.py")).read()
CURRENT_RULES = {k: v for k, v in _re.findall(r'^\s+"(missing_line_is_zero_only_when|exact_vs_stat_only)": "(.*)",$', _src, _re.M)}

if __name__ == "__main__":
    src, out = sys.argv[1], sys.argv[2]
    b = open(src, "rb").read()
    s = slim(json.loads(b), b)
    with open(out, "w") as fh:
        json.dump(s, fh, separators=(",", ":"), sort_keys=True)
    print("%s: %d items, %d bytes" % (out, len(s["items"]), os.path.getsize(out)))

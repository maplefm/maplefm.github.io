"""Public-safe copy of thread 04's equip-rolls.json for the prototype: what EquipRoll.split needs and which stats a
card shows. Private research fields (clean_sold_median_by_value, observed copy counts, sources) are left out.
  python3 slim.py /mnt/project-files/dev-cycle-8/04/equipment-overhaul/equip-rolls.json rolls-slim.json"""
import json, sys
src, out = sys.argv[1], sys.argv[2]
d = json.load(open(src))
items = d["items"]; vals = items.values() if isinstance(items, dict) else items
keep = {}
for x in vals:
    keep[str(x["id"])] = {k: x.get(k) for k in ("id", "name", "category", "req_level", "classes", "slots", "base", "base_status", "scroll_lines", "better")}
    keep[str(x["id"])]["origin"] = {k: v for k, v in (x.get("origin") or {}).items()}
    keep[str(x["id"])]["rolls"] = {k: dict({f: r.get(f) for f in ("band", "natural_min", "natural_max", "exceptional_value", "scrollable")}, rarity=r.get("rarity")) for k, r in (x.get("rolls") or {}).items()}
    p = x.get("primary") or {}
    keep[str(x["id"])]["primary"] = {"headline": p.get("headline") or [], "also": p.get("also") or []}
json.dump({"schema": "rolls-slim/1", "from": d.get("schema"), "built": d.get("built"), "items": keep}, open(out, "w"), separators=(",", ":"))
s = open(out).read(); assert "median" not in s and "clean_sold" not in s and "sales" not in s
print(len(keep), "items", len(s), "bytes")

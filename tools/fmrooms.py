#!/usr/bin/env python3
"""Free Market rooms as line drawings, for the item card's shop map (owner's pick, Nov 28 2026).

   python3 tools/fmrooms.py data/fmrooms.json

Each room (Free Market <1> to <24>, map ids 910000001 on) from the game files on maplestory.io: its bounds (from the
minimap's centre and size), the platforms (footholds) as line segments, the ladders and ropes, and the portals. A shop's
spot (x, y as a scanner sends it) is in the same map coordinates, so the card draws the room and puts the dot there.
Run again only if the rooms change in a patch.
"""
import json, sys, urllib.request

API = "https://maplestory.io/api/GMS/83/map/"
out = {"source": "maplestory.io GMS 83 map data", "rooms": {}}
for n in range(1, 25):
    mid = 910000000 + n
    try:
        d = json.load(urllib.request.urlopen(urllib.request.Request(API + str(mid), headers={"User-Agent": "maplefm fmrooms"}), timeout=30))
    except Exception as e:
        print(mid, "not found", e); continue
    if not str(d.get("name") or "").startswith("Free Market"): print(mid, "not a Free Market room:", d.get("name")); continue
    mm = d.get("miniMap") or {}
    if not mm.get("width"): print(mid, "no bounds"); continue
    x0, y0 = -mm["centerX"], -mm["centerY"]
    fh = d.get("footholds") or {}
    segs = [[f["x1"], f["y1"], f["x2"], f["y2"]] for f in (fh.values() if isinstance(fh, dict) else fh) if f and f.get("x1") != f.get("x2")]   # floors only, not walls
    lad = [[r["x"], r["y1"], r["y2"]] for r in (d.get("ladderRopes") or []) if r]
    por = [[p["x"], p["y"]] for p in (d.get("portals") or []) if p and p.get("type") not in (0,) and p.get("toMap") not in (999999999,)]
    out["rooms"][str(n)] = {"id": mid, "b": [x0, y0, mm["width"], mm["height"]], "f": segs, "l": lad, "p": por}
    print(mid, d.get("name"), len(segs), "floors")
json.dump(out, open(sys.argv[1], "w"), separators=(",", ":"))
print("rooms:", len(out["rooms"]))

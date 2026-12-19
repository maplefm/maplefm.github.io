#!/usr/bin/env python3
"""Prints the Python classifier's answers for the shared case list as JSON, so tests/equip-registry.cjs can require
the JavaScript classifier to give the same answers. Usage: python3 tests/equip_registry_cases.py <registry> <cases.json>"""
import json, os, sys
sys.path.insert(0, os.path.dirname(os.environ["PY_REG"]) if os.environ.get("PY_REG") else
                os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "tools", "gamedata"))
import equip_registry as E
reg = json.load(open(sys.argv[1])); cases = json.load(open(sys.argv[2]))
out = []
for c in cases:
    if "name" in c:
        out.append(E.resolve(reg, c["name"], c["obs"])); continue
    rec = reg["items"][str(c["id"])]
    out.append(E.classify(rec, reg["categories"][rec["category"]], c["obs"]))
print(json.dumps(out))

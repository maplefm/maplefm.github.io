"""Synthetic public exact-stat copies (equipprice.public/2) for the card checks in tests/finding-j/card-scenarios.cjs.
Each one is made by the real engine and public.py from made-up rows (made-up sellers), with thread 04's registry, the
same data/equip-registry.json the site loads. Rerun after any change to the engine or public.py:

  python3 tests/finding-j/make_fixtures.py --registry-code PATH/TO/tools/gamedata/equip_registry.py
"""
import argparse, json, os, sys
HERE = os.path.dirname(os.path.abspath(__file__))
REPO = os.path.abspath(os.path.join(HERE, "..", ".."))
sys.path.insert(0, os.path.join(REPO, "tools", "equipprice")); sys.path.insert(0, HERE)
import engine, public  # noqa: E402
from make_case import NOW, H, DB, glove, reviewer_rows  # noqa: E402


def scen():
    n = iter(range(10_000))
    s = lambda: f"synth-{next(n)}"
    yield "reviewer", reviewer_rows()
    yield "one-version", [glove(p, 2, s(), h) for p, h in ((40_000_000, 28), (41_000_000, 18), (42_000_000, 8))]
    yield "secondary-stat", [glove(20_000_000 + i, 0, s(), 10 + i) for i in range(3)] + [glove(30_000_000 + i, 0, s(), 10 + i, crit=2) for i in range(3)]
    yield "slots-unread", [glove(20_000_000 + i, 0, s(), 10 + i) for i in range(3)] + \
        [dict(glove(40_000_000 + i, 0, s(), 10 + i), x={"WDEF": 6, "CRIT": 1, "ATT": 9}) for i in range(3)]
    yield "history-only", [glove(70_000_000, 1, s(), 24 * 20, up=4, att=13)] + reviewer_rows()
    yield "high-att", [glove(p, 0, s(), 5 + j, up=5, att=a) for j, (a, p) in enumerate([(16, 300_000_000), (16, 310_000_000), (16, 320_000_000), (20, 900_000_000)])]


if __name__ == "__main__":
    ap = argparse.ArgumentParser(); ap.add_argument("--registry-code", required=True)
    ap.add_argument("--registry", default=os.path.join(REPO, "data", "equip-registry.json"))
    a = ap.parse_args()
    reg = engine.Registry(a.registry, a.registry_code)
    for name, rows in scen():
        doc = public.public_build(rows, DB, "Windia", NOW, registry=reg)
        with open(os.path.join(HERE, "fixtures", name + ".json"), "w") as f: json.dump(doc, f, indent=1, sort_keys=True); f.write("\n")
        print(name, [(ln["label"], ln["exact"], ln["estimate"]) for ln in doc["items"]["Work Gloves"]["lines"]])
    # an item the registry can't name (two items share the name, like Blue Moon): inside a registry build it is priced on
    # the engine's own keys, so sales whose slots were not read belong to no exact line at all. Made by hiding the
    # glove's name from the registry for this one build.
    reg.by_name.pop("Work Gloves", None); reg.ambiguous.add("Work Gloves")
    for name, rows in [("unnamed-item-unread", [glove(20_000_000 + i, 0, f"synth-nr-{i}", 10 + i) for i in range(3)] +
                        [dict(glove(40_000_000 + i, 0, f"synth-nr-{i + 3}", 10 + i), x={"WDEF": 6, "CRIT": 1, "ATT": 9}) for i in range(3)])]:
        doc = public.public_build(rows, DB, "Windia", NOW, registry=reg)
        with open(os.path.join(HERE, "fixtures", name + ".json"), "w") as f: json.dump(doc, f, indent=1, sort_keys=True); f.write("\n")
        print(name, [(ln["label"], ln["exact"], ln["estimate"]) for ln in doc["items"]["Work Gloves"]["lines"]])

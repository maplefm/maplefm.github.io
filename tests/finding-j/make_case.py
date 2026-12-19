"""Finding J synthetic case (reviewer, Cycle 6 review): six sold 9 ATT Work Gloves from six made-up sellers.
Group A: 0 slots left at 19M, 20M, 21M. Group B: 2 slots left at 40M, 41M, 42M. Writes the engine's private output and
the public copy that tools/equipprice/public.py makes from it. Synthetic data only.

  python3 tests/finding-j/make_case.py OUTDIR [--registry slim.json --registry-code equip_registry.py]
"""
import argparse, json, os, sys
HERE = os.path.dirname(os.path.abspath(__file__))
REPO = os.path.abspath(os.path.join(HERE, "..", ".."))
sys.path.insert(0, os.path.join(REPO, "tools", "equipprice"))
import engine, public  # noqa: E402

NOW = 1_800_000_000
H = 3600
DB = {"Work Gloves": {"id": 1082000, "kind": "Glove", "base": {"WDEF": 6, "CRIT": 1, "SLOTS": 5}}}


def glove(p, slots, seller, hours_ago, up=3, att=9, so=True, crit=1, extra=None, read=True):
    x = {"WDEF": 6, "CRIT": crit, "ATT": att, "SLOTS": slots, "UP": up}
    if extra: x.update(extra)
    t = NOW - hours_ago * H
    return {"i": "Work Gloves", "p": p, "q": 1, "so": so, "t": t, "fs": t - H, "s": seller, "x": x if read else None}


def reviewer_rows():
    return [glove(19_000_000, 0, "synth-a1", 30), glove(20_000_000, 0, "synth-a2", 20), glove(21_000_000, 0, "synth-a3", 10),
            glove(40_000_000, 2, "synth-b1", 28), glove(41_000_000, 2, "synth-b2", 18), glove(42_000_000, 2, "synth-b3", 8)]


if __name__ == "__main__":
    ap = argparse.ArgumentParser()
    ap.add_argument("out"); ap.add_argument("--registry"); ap.add_argument("--registry-code")
    a = ap.parse_args()
    os.makedirs(a.out, exist_ok=True)
    reg = engine.Registry(a.registry, a.registry_code) if a.registry else None
    rows = reviewer_rows()
    priv = engine.build(rows, DB, "Windia", NOW, registry=reg)
    # without the registry only as an offline test: its output carries rv null, which the card never uses
    pub = public.public_build(rows, DB, "Windia", NOW, registry=reg, test_only_without_registry=reg is None)
    json.dump(priv, open(os.path.join(a.out, "private.json"), "w"), indent=1, sort_keys=True)
    json.dump(pub, open(os.path.join(a.out, "public.json"), "w"), indent=1, sort_keys=True)
    it = priv["items"]["Work Gloves"]
    print("private exact lines:")
    for ln in it.get("lines", []):
        print("  ", ln.get("label"), "|", ln.get("comparison"), "|", ln.get("basis"), ln.get("estimate"))
    v9 = [v for v in it["stats"]["ATT"]["values"] if v["value"] == 9][0]
    print("private 9 ATT stat row:", v9["basis"], v9["estimate"], "sale_lines", v9.get("sale_lines"), "|", v9.get("comparison"))
    pi = pub["items"]["Work Gloves"]
    print("public schema:", pub["schema"], "| item keys:", sorted(pi))
    print("public 9 ATT row:", json.dumps([v for v in pi["stats"]["ATT"] if v["value"] == 9][0], sort_keys=True))

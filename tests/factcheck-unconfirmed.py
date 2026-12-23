"""tools/factcheck.py: a reward value carried as 'unconfirmed' (the game files hold 0 because a script gives it) is
listed as unconfirmed only while the game files still say 0. Once they hold a value of their own, ours is a
difference again. Offline, synthetic quest, stand-in sources."""
import json, os, sys, tempfile, types
R = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, os.path.join(R, "tools"))
wa = types.ModuleType("wikiapi"); wa.login = lambda *a, **k: (_ for _ in ()).throw(RuntimeError("down")); sys.modules["wikiapi"] = wa
import factcheck as F
bad = []
d = tempfile.mkdtemp()
G, W = os.path.join(d, "guide.json"), os.path.join(d, "world.json")
q = {"id": 90001, "n": "Synthetic Test Quest", "lv": 30, "need": [], "kill": [], "exp": 3150, "meso": 0, "fame": 0, "pre": [], "get": [], "rep": 0,
     "unconfirmed": ["exp"]}
json.dump({"quests": [q], "items": {}}, open(G, "w")); json.dump({"mobs": {}, "maps": {}}, open(W, "w"))


def run(exp):
    def get(url, *a, **k):
        u = str(url)
        if u.rstrip("/").endswith("/quest"): return [{"id": 90001, "name": q["n"]}]
        if u.endswith("/quest/90001"):
            return {"id": 90001, "name": q["n"], "requirementToStart": {"levelMinimum": 30}, "requirementToComplete": {},
                    "rewardOnComplete": {"exp": exp}, "rewardOnStart": {}}
        return None
    F.get = get; F.cargo = lambda *a, **k: None; F.FAILED[:] = []
    out = os.path.join(d, "out-%d.json" % exp); sys.argv = ["factcheck", G, W, out]
    try: F.main()
    except SystemExit: pass
    r = json.load(open(out))
    pick = lambda k: [(x["ours"], x["source"]) for x in r[k] if x["id"] == 90001 and x["field"] == "exp"]
    return pick("diff"), pick("unconfirmed")


cases = {0: ([], [(3150, 0)]), 3150: ([], []), 4000: ([(3150, 4000)], [])}
for exp, want in cases.items():
    got = run(exp)
    if got != want: bad.append("game file %d: got diff/unconfirmed %s, want %s" % (exp, got, want))
print("\n".join(bad) or "ok: unconfirmed only while the game files say 0 (0, 3,150, 4,000)")
sys.exit(1 if bad else 0)

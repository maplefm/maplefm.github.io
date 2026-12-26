"""tools/factcheck.py: a reward value carried as 'unconfirmed' (the game files hold 0 because a script gives it) is
listed as unconfirmed only while the game files still say 0. Once they hold a value of their own, ours is a
difference again. Offline, synthetic quest, stand-in sources."""
import json, os, sys, tempfile, types, urllib.request
R = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, os.path.join(R, "tools"))
wa = types.ModuleType("wikiapi"); wa.login = lambda *a, **k: (_ for _ in ()).throw(RuntimeError("down")); sys.modules["wikiapi"] = wa
os.environ.setdefault("MCW_VERSION", "3.1")   # no lookup of the newest game data version
# Dec 26 2026: the fact check asks the wiki one light question first. This test let it out, and on a day the wiki didn't
# answer every test run waited three minutes for it. The wiki is down here by itself, and nothing at all goes out
ASKED = []
def nothing_out(r, *a, **k): ASKED.append(getattr(r, "full_url", r)); raise OSError("this test asks nobody")
urllib.request.urlopen = nothing_out
import factcheck as F
def wiki_down(*a, **k): F.DOWN[F.WIKI_HOST] = 2; return "down, by itself"
F.wiki_probe = wiki_down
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
if ASKED: bad.append("asked the network: %s" % sorted(set(str(u).split("?")[0] for u in ASKED)))
print("\n".join(bad) or "ok: unconfirmed only while the game files say 0 (0, 3,150, 4,000)")
sys.exit(1 if bad else 0)

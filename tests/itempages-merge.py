"""The daily item pages pass the site's page checks before they merge (Dec 18 2026). Runs the Item pages build step
from the workflow file in a sandbox with fake git, gh and python3 (tests/wfshim.py): no network, no tokens. The page
checks themselves (tests/static-price.py and the rest) are tested on real pages by the Smoke test; this tests that a
failing check stops the merge.   python3 tests/itempages-merge.py [path/to/itempages.yml]"""
import json, os, sys
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import wfshim

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
WF = os.path.abspath(sys.argv[1]) if len(sys.argv) > 1 else os.path.join(ROOT, ".github", "workflows", "itempages.yml")
EX = {"github.token": "x", "github.repository": "example/site", "github.repository_owner": "example"}


def build(plan, pages=600, zenith=True, world=True, two_ways=False):
    d = wfshim.sandbox()
    live = d + "/tmp/live/data"; os.makedirs(live)
    json.dump({"rows": [{"item": "Synthetic Item"}]}, open(live + "/summary-public.json", "w"))
    json.dump({"items": {}}, open(live + "/itemguide.json", "w"))
    json.dump({"items": [1] * 6000, "kinds": {"1": "etc"}}, open(live + "/itemdb.json", "w"))
    if zenith: json.dump({"rows": [{"item": "Synthetic Item"}]}, open(live + "/summary-zenith-public.json", "w"))
    if world: json.dump({"maps": []}, open(live + "/world.json", "w"))
    pub = d + "/pub"; os.makedirs(pub + "/item"); os.makedirs(pub + "/monster")
    for i in range(pages): open(f"{pub}/item/{i}.html", "w").close()
    open(pub + "/monster/m.html", "w").write("Drops 1800 to 2,200 mesos" if two_ways else "Drops 1,800 to 2,200 mesos")
    script = wfshim.expand(wfshim.step(WF, "build", None), EX)
    # "diff:2": the og-image commit sees nothing new, the page commit sees changes, so the run goes on to the PR
    return wfshim.run(script, "diff:2\n" + plan, sandbox_dir=d)


merged = lambda log: any(l.startswith("gh api -X PUT") and "/merge" in l for l in log)
pushed = lambda log: any(l.startswith("git push") and "item-pages-" in l for l in log)
ran = lambda log, name: any(l.startswith("python3 tests/" + name) for l in log)


def t_all_pass():
    rc, out, log, _ = build("")
    assert rc == 0, f"exit {rc}: {out[-300:]}"
    assert ran(log, "static-price.py") and ran(log, "worldhub.py") and ran(log, "sitefacts.py"), "a check did not run"
    assert pushed(log) and merged(log), "good pages were not merged"

def t_stops(kind, label):
    rc, out, log, _ = build(kind + ":all\n")
    assert rc != 0, f"{label} failed but the run succeeded"
    assert not pushed(log), f"{label} failed but the branch was pushed"
    assert not merged(log), f"{label} failed but the pages merged"

def t_few_pages():
    rc, out, log, _ = build("", pages=120)
    assert rc != 0 and not merged(log), "120 item pages merged"
    assert "500 or fewer item pages" in out, "no reason given"

def t_two_ways():
    rc, out, log, _ = build("", two_ways=True)
    assert rc != 0 and not merged(log), "a meso drop that reads two ways merged"

def t_no_zenith():
    rc, out, log, _ = build("", zenith=False)
    assert rc == 0 and merged(log), f"no Zenith copy stopped the Windia pages (exit {rc})"
    assert not ran(log, "worldhub.py"), "Zenith check ran without a Zenith copy"

def t_no_world():
    rc, out, log, _ = build("", world=False)
    assert rc == 0 and merged(log), f"no world.json stopped the pages (exit {rc})"
    assert not ran(log, "sitefacts.py"), "sitefacts ran without world.json"

def t_checks_before_push():
    rc, out, log, _ = build("")
    checks = [i for i, l in enumerate(log) if l.startswith("python3 tests/")]
    pushes = [i for i, l in enumerate(log) if l.startswith("git push")]
    assert checks, "no page check ran"
    assert pushes and max(checks) < min(pushes), "a check ran after the push"


TESTS = [("good-pages-merge", t_all_pass),
         ("static-price-failure-stops-merge", lambda: t_stops("py_static-price", "static-price")),
         ("worldhub-failure-stops-merge", lambda: t_stops("py_worldhub", "worldhub")),
         ("sitefacts-failure-stops-merge", lambda: t_stops("py_sitefacts", "sitefacts")),
         ("too-few-item-pages-stops-merge", t_few_pages), ("meso-drop-two-ways-stops-merge", t_two_ways),
         ("no-zenith-copy-still-merges-windia", t_no_zenith), ("no-world-json-still-merges", t_no_world),
         ("checks-run-before-anything-is-pushed", t_checks_before_push)]
fails = 0
for name, f in TESTS:
    try:
        f(); print("ok   " + name)
    except AssertionError as e:
        print(f"FAIL {name}: {e}"); fails += 1
    except Exception as e:
        print(f"CRASH {name}: {type(e).__name__}: {e}"); fails += 1
sys.exit(1 if fails else 0)

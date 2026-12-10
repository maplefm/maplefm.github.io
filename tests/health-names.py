"""The scanner health check lists a person once (Dec 10 2026): two installs of one person are one name, from the
linked Discord account or pay.json same_person, the same as the ranks and pay.   python3 tests/health-names.py"""
import json, os, sys, tempfile
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, os.path.join(ROOT, "tools"))
import health
root = tempfile.mkdtemp(); os.makedirs(os.path.join(root, "data"))
json.dump({"same_person": {"f357": "smurp", "0802": "smurp"}}, open(os.path.join(root, "data", "pay.json"), "w"))
links = os.path.join(root, "links.json"); json.dump({"068b": "smurp", "aaaa": "Linked", "stream:x": "y"}, open(links, "w"))
n = health.one_name(root, links)
want = {"smurp-f357": "smurp", "smurp-0802": "smurp", "smurp-068b": "smurp", "smurp": "smurp", "Other-aaaa": "Linked",
        "Lone-bbbb": "Lone-bbbb", "Partner": "Partner", "well-done": "well-done", "stream:x": "stream:x"}
bad = {k: n(k) for k, v in want.items() if n(k) != v}
print("FAIL " + str(bad) if bad else "ok   one person, one name in the health check")
sys.exit(1 if bad else 0)

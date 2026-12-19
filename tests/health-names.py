"""The scanner health check lists a person once (Dec 10 2026): two installs of one person are one name, from the
linked Discord account or pay.json same_person, the same as the ranks and pay.   python3 tests/health-names.py"""
import json, os, sys, tempfile
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, os.path.join(ROOT, "tools"))
import health
root = tempfile.mkdtemp(); os.makedirs(os.path.join(root, "data"))
json.dump({"same_person": {"c3d4": "pebblo", "e5f6": "pebblo"}}, open(os.path.join(root, "data", "pay.json"), "w"))
links = os.path.join(root, "links.json"); json.dump({"d9e0": "pebblo", "aaaa": "Linked", "stream:x": "y"}, open(links, "w"))
n = health.one_name(root, links)
want = {"pebblo-c3d4": "pebblo", "pebblo-e5f6": "pebblo", "pebblo-d9e0": "pebblo", "pebblo": "pebblo", "Other-aaaa": "Linked",
        "Lone-bbbb": "Lone-bbbb", "Partner": "Partner", "well-done": "well-done", "stream:x": "stream:x"}
bad = {k: n(k) for k, v in want.items() if n(k) != v}
print("FAIL " + str(bad) if bad else "ok   one person, one name in the health check")
sys.exit(1 if bad else 0)

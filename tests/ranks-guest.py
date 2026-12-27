"""Rank posts cheer people, not unlinked scanners: a Guest-1a2b name never gets a tier-up or top-10 post (Dec 5 2026)."""
import json, os, sys, tempfile
sys.path.insert(0, os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), "tools"))
import discord as dc
tmp = tempfile.mkdtemp(); rp, sp = os.path.join(tmp, "r.json"), os.path.join(tmp, "s.json")
sent = []; dc.post = lambda kind, content=None, embeds=None, **k: sent.append(json.dumps(embeds)) or True
dc.photo_of = lambda *a: ""
def run(who): json.dump({"who": who}, open(rp, "w")); dc.job_ranks(rp, sp)
run({"Guest-9e9e": {"d1": [5, 0, 5]}, "Brann": {"d1": [5, 0, 5]}, "Top": {"d1": [900, 0, 900]}})
run({"Guest-9e9e": {"d1": [60, 0, 60]}, "Brann": {"d1": [60, 0, 60]}, "Top": {"d1": [900, 0, 900]}})
ok = len(sent) == 1 and "Brann" in sent[0] and "Guest" not in sent[0]
print(("ok   " if ok else "FAIL ") + "a linked scanner's tier-up posts, a Guest's doesn't", "" if ok else sent)
sys.exit(0 if ok else 1)

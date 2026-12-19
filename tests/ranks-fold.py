"""One player, one rank row (Dec 1 2026: quillan and quillan-a1b2 showed the same Nov 21 to 29 scans twice)."""
import os, sys
sys.path.insert(0, os.path.join(os.path.dirname(__file__), "..", "tools"))
sys.argv = ["ranks.py"]
import ranks
ranks.OWNER.update({"a1b2": "quillan", "f0f0": "Brann"})
assert ranks.fold("quillan-a1b2") == "quillan"        # same game name: the same player's second PC
assert ranks.fold("Orvex-f0f0") == "Orvex-f0f0"            # a tag whose scanner is someone else now stays apart here
assert ranks.fold("Some-Name") == "Some-Name"            # a hyphen in a real name is left alone
assert ranks.fold("quillan") == "quillan"
print("ranks fold ok")

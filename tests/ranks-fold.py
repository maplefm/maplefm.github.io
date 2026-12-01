"""One player, one rank row (Dec 1 2026: meisvanni and meisvanni-551f showed the same Nov 21 to 29 scans twice)."""
import os, sys
sys.path.insert(0, os.path.join(os.path.dirname(__file__), "..", "tools"))
sys.argv = ["ranks.py"]
import ranks
ranks.OWNER.update({"551f": "meisvanni", "3a3a": "Zik"})
assert ranks.fold("meisvanni-551f") == "meisvanni"        # same game name: the same player's second PC
assert ranks.fold("Yint-3a3a") == "Yint-3a3a"            # a tag whose scanner is someone else now stays apart here
assert ranks.fold("Some-Name") == "Some-Name"            # a hyphen in a real name is left alone
assert ranks.fold("meisvanni") == "meisvanni"
print("ranks fold ok")

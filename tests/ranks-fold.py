"""One player, one rank row (Dec 1 2026: corvel and corvel-c1c1 showed the same Nov 21 to 29 scans twice)."""
import os, sys
sys.path.insert(0, os.path.join(os.path.dirname(__file__), "..", "tools"))
sys.argv = ["ranks.py"]
import ranks
ranks.OWNER.update({"c1c1": "corvel", "3a3a": "Gilden"})
assert ranks.fold("corvel-c1c1") == "corvel"        # same game name: the same player's second PC
assert ranks.fold("Farrow-3a3a") == "Farrow-3a3a"            # a tag whose scanner is someone else now stays apart here
assert ranks.fold("Some-Name") == "Some-Name"            # a hyphen in a real name is left alone
assert ranks.fold("corvel") == "corvel"
print("ranks fold ok")

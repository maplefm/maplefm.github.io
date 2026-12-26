"""Quest pages: which maps a quest giver stands on (tools/worldpages.giver_maps). Synthetic maps and NPCs only.
Two NPCs can share a name; the giver's bracket picks its own map, by map name or by region, and drops the namesake's."""
import os, sys
sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "tools"))
from worldpages import giver_maps, respawn_list

M = {"Town A": {"region": "Town A"}, "Shop in Town A": {"region": "Town A"}, "Town B": {"region": "Town B"},
     "Field C": {"region": "Island C"}, "Field D": {"region": "Island C"}}
# matched by map name: only the bracket's map, the namesake's map in Town A is left out
assert giver_maps(["Town A", "Town B"], "Board (Town B)", "Town A", M) == ["Town B"]
assert giver_maps(["Town B", "Town A"], "Board (Town A)", "Town B", M) == ["Town A"]
# matched by region: the bracket names the region, not a map
assert giver_maps(["Shop in Town A", "Field C"], "Sam (Island C)", "Shop in Town A", M) == ["Field C"]
# every map in the named region stays
assert giver_maps(["Field C", "Town B", "Field D"], "Guide (Island C)", None, M) == ["Field C", "Field D"]
# a bracket that names no map and no region drops nothing: the quest's start town comes first
assert giver_maps(["Town A", "Town B"], "Malady (Holiday)", "Town B", M) == ["Town B", "Town A"]
# no bracket: every map, start town first; one map or none stays as it is
assert giver_maps(["Town A", "Town B", "Field C"], "Alex", "Field C", M) == ["Field C", "Town A", "Town B"]
assert giver_maps(["Town A"], "Board (Town B)", "Town B", M) == ["Town A"] and giver_maps([], "X", None, M) == []
print("giver maps ok")

# respawn timers: 60 s and over are slow, under 60 s are listed apart
m = {"respawn": {"Boss": 3600, "Guard": 60, "Box": 6, "Spike <1>": 1}}
assert respawn_list(m, 60) == "Boss every 3600 s, Guard every 60 s"
assert respawn_list(m, 0, 60) == "Box every 6 s, Spike &lt;1&gt; every 1 s"
assert respawn_list({}, 60) == ""
print("respawn timers ok")

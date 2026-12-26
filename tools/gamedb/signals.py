"""Version signals for the patch pipeline (stage 1, detect). INACTIVE: nothing schedules this; it only reads files.

Four independent signals say that a new game version may exist. None of them is game data; they decide whether a
run waits, which data to expect, and when a patch can be called fully verified.

  notes        Nexon patch notes (gamepatch.json, from the approved news feed): a version is ANNOUNCED
  datasets     a provider published a data set (gamefiles.json for maplestory.io; manifest dates for the client dumps)
  install      the owner's own install changed (maplefm.install-diff.v1 events from maplefm_install_inventory.py
               'detect', exit code 10). Read-only on the owner's PC; the JSON files are copied to a private folder.
               Says WHEN the client changed and WHICH data categories changed, never the values.
  (launcher)   Nexon launcher manifest on Nexon's download CDN: assessed, not used (see AUTOMATION.md).

install-diff events are validated before use: wrong schema, missing time or unknown shape is ignored with a warning,
never treated as "no patch". Paths from the owner's PC stay in the private run record and never reach a public file.
"""
import glob, json, os

INSTALL_SCHEMA = "maplefm.install-diff.v1"
# client data category -> database entity types whose values that category carries
CATEGORY_TYPES = {"Packs": {"mob", "skill"}, "Mob": {"mob"}, "Skill": {"skill"}, "String": {"item", "mob", "map", "npc", "skill", "quest"},
                  "Item": {"item"}, "Character": {"item"}, "Map": {"map"}, "Quest": {"quest"}, "Npc": {"npc"},
                  "Etc": {"exp-table", "recipe"}, "Reactor": set()}


def read_install_diffs(folder):
    """valid install-diff reports in a folder, oldest first, and warnings for anything ignored"""
    out, warn = [], []
    if not folder or not os.path.isdir(folder): return out, warn
    for p in sorted(glob.glob(os.path.join(folder, "*.json"))):
        try:
            d = json.load(open(p, encoding="utf-8"))
        except (OSError, ValueError) as e:
            warn.append(f"{os.path.basename(p)}: unreadable ({type(e).__name__})"); continue
        if not isinstance(d, dict) or d.get("schema") != INSTALL_SCHEMA:
            continue                                               # other files in the folder (snapshots) are not reports
        to = (d.get("to") or {}).get("taken_utc")
        if not to or not isinstance(d.get("categories_changed"), dict) or not isinstance(d.get("patch_detected"), bool):
            warn.append(f"{os.path.basename(p)}: install-diff without time, categories or patch flag; ignored"); continue
        out.append({"file": os.path.basename(p), "at": to, "patch": d["patch_detected"],
                    "categories": sorted(d["categories_changed"]), "actions": d.get("research_actions") or [],
                    "version_signals": sorted((d.get("version_signal_changes") or {}).keys())})
    out.sort(key=lambda x: x["at"])
    return out, warn


def expected_types(categories):
    t = set()
    for c in categories: t |= CATEGORY_TYPES.get(c, set())
    return t


def client_state(installs, newest_data_date):
    """'client-patched-awaiting-data' when the newest client patch is newer than the newest published data set"""
    patches = [x for x in installs if x["patch"]]
    if not patches: return None, []
    last = patches[-1]
    since = [x for x in patches if not newest_data_date or x["at"][:10] > newest_data_date]
    if since and (not newest_data_date or last["at"][:10] > newest_data_date):
        return "client-patched-awaiting-data", since
    return "client-patch-covered", since


def reconcile(installs_since, changed_types):
    """after a data set is applied: which data categories the client changed that the data set did not change yet.
    A non-empty list keeps the patch 'partially verified' until a later data set (or another source) covers it."""
    cats = sorted({c for x in installs_since for c in x["categories"]})
    want = expected_types(cats)
    return {"client_categories": cats, "expected_types": sorted(want), "changed_types": sorted(changed_types),
            "not_yet_seen": sorted(want - set(changed_types)),
            "status": "verified" if not (want - set(changed_types)) else "partially-verified"}

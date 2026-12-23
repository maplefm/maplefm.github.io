"""After the weekly fact check: which parts were checked, which could not be, and since when, in plain words.

  python3 tools/factstatus.py NEW.json PREVIOUS.json --skills checked|differs|unchecked [--why TEXT]

NEW.json is tools/factcheck.py's output, with "parts" for the game files and the wiki. PREVIOUS.json is the published
copy from the run before (missing or unreadable is fine). This adds the skill and weapon numbers as a third part and,
for each part, "since" (the first run in a row that could not check it) and "last" (the last run that did), then sets
"verified" (every part checked) and writes NEW.json back.

A part that could not be checked is never a pass: the watchdog's "Weekly fact check" reads "parts" and stays failing,
naming each part and since when, until a run checks it again. It changes once when an outage starts and once when it
ends, so a long outage is one alert, not one a week. This file only reports: it always exits 0, and the job's own
result (differences found) is unchanged. Standard library only.
"""
import sys, os, json, time, argparse, datetime

SKILLS = "Skill and weapon numbers against the game files"


def day(t):
    return datetime.datetime.fromtimestamp(int(t), datetime.timezone.utc).strftime("%b %-d") if t else "never on record"


def lines(parts):
    out = []
    for p in parts.values():
        if p["checked"]: out.append("Checked: " + p["name"] + ".")
        else: out.append("NOT CHECKED: %s since %s, last checked %s. %s." % (p["name"], day(p["since"]), day(p.get("last")), p["why"][:1].upper() + p["why"][1:]))
    return out


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("new"); ap.add_argument("prev")
    ap.add_argument("--skills", choices=["checked", "differs", "unchecked"], required=True)
    ap.add_argument("--why", default="maplestory.io could not be reached")
    a = ap.parse_args()
    new = json.load(open(a.new, encoding="utf-8"))
    try: prev = json.load(open(a.prev, encoding="utf-8"))
    except (OSError, ValueError): prev = {}
    now = int(new.get("at") or time.time())
    parts = dict(new.get("parts") or {})
    parts["skills"] = {"name": SKILLS, "checked": a.skills != "unchecked", "why": "" if a.skills != "unchecked" else a.why}
    old = prev.get("parts") if isinstance(prev.get("parts"), dict) else {}
    for k, p in parts.items():
        o = old.get(k) or {}
        if p["checked"]:
            p["since"], p["last"] = None, now
        else:
            # the outage began at the first run in a row that couldn't check this part; a copy from before parts were
            # recorded says nothing about it, so the outage counts from this run
            p["since"] = o.get("since") if (o and not o.get("checked") and o.get("since")) else now
            p["last"] = o.get("last")
    new["parts"] = parts
    new["verified"] = all(p["checked"] for p in parts.values())
    json.dump(new, open(a.new, "w", encoding="utf-8"), ensure_ascii=False, indent=1)
    txt = lines(parts)
    for x in txt: print(x)
    for p in parts.values():
        if not p["checked"]: print("::warning title=Not checked::" + p["name"] + " since " + day(p["since"]) + ": " + p["why"])
    if os.environ.get("GITHUB_STEP_SUMMARY"):
        with open(os.environ["GITHUB_STEP_SUMMARY"], "a", encoding="utf-8") as f:
            f.write("## Weekly fact check: " + ("every part checked" if new["verified"] else "NOT everything was checked") + "\n\n" + "\n".join("- " + x for x in txt) + "\n")
    return 0


if __name__ == "__main__":
    sys.exit(main())

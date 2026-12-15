"""Small public status records for jobs whose own records are private or missing (Dec 15 2026).

Each record holds only what is needed to tell whether the job did its work: when it ran, what it concluded, and counts.
Never message text, names, addresses, ids of Discord messages, or anything from the private repository beyond those.

  python3 tools/jobstatus.py note STATE.json OUT.json       the daily site note, from its private state
  python3 tools/jobstatus.py recap FOLDER OUT.json          the weekly recap, from the files it just built
"""
import os, re, sys, json, time, datetime

NOTE_STATUS = ("delivered", "skipped", "collected", "held", "undetermined", "failed", "uncertain", "unsaved")
def _iso(t): return datetime.datetime.fromtimestamp(t, datetime.timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")
def _time(s): return s if isinstance(s, str) and re.fullmatch(r"\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ", s) else None
def _day(s): return s if isinstance(s, str) and re.fullmatch(r"\d{4}-\d\d-\d\d", s) else None


def note(state, now=None):
    """the daily note's public status: its last runs by kind, and how many changes wait or are held. Counts only."""
    now = time.time() if now is None else now
    runs = [r for r in (state.get("runs") or []) if isinstance(r, dict) and r.get("status") in NOTE_STATUS and _time(r.get("finished"))]
    def last(kind):
        rs = [r for r in runs if r.get("job") == kind]
        if not rs: return None
        r = rs[-1]
        return {"finished": r["finished"], "status": r["status"], "day": _day(str(r.get("slot") or "")[:10]), "attempt": r.get("attempt") if isinstance(r.get("attempt"), int) else None, "needs_a_person": bool(r.get("intervention"))}
    held = state.get("held") if isinstance(state.get("held"), dict) else {}
    delivered = [r for r in runs if r.get("job") == "site-updates" and r.get("status") == "delivered"]
    return {"checked": _iso(now), "runs_on_record": len(runs), "collect": last("site-updates-collect"), "note": last("site-updates"),
            "last_delivered": {"finished": delivered[-1]["finished"], "day": _day(str(delivered[-1].get("slot") or "")[:10])} if delivered else None,
            "waiting": len(state.get("pending") or []) if isinstance(state.get("pending"), list) else 0,
            "held": len(held.get("changes") or []) if isinstance(held.get("changes"), list) else 0}


def recap(folder, now=None):
    """the weekly recap's public status: when it was built and how many files it holds"""
    now = time.time() if now is None else now
    files = []
    for d, _, fs in os.walk(folder):
        files += [os.path.join(d, f) for f in fs if not f.endswith("status.json")]
    weeks = sorted({m.group(0) for f in files for m in re.finditer(r"\d{4}-\d\d-\d\d", os.path.relpath(f, folder))})
    return {"built": _iso(now), "files": len(files), "newest_week": weeks[-1] if weeks else None, "bytes": sum(os.path.getsize(f) for f in files)}


if __name__ == "__main__":
    a = sys.argv[1:]
    if len(a) != 3 or a[0] not in ("note", "recap"): print(__doc__); sys.exit(4)
    out = note(json.load(open(a[1], encoding="utf-8"))) if a[0] == "note" else recap(a[1])
    tmp = a[2] + ".tmp"; json.dump(out, open(tmp, "w", encoding="utf-8"), indent=1); os.replace(tmp, a[2])
    print("job status:", a[0], json.dumps(out)[:200])

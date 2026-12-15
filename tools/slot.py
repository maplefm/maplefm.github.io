"""Execution slots for a scheduled job (Dec 15 2026). Pilot: the item list only.

A slot is one intended run: for the item list, the 4:17 AM Eastern build of a given Eastern date, named
"itemdb:2026-12-15". The name is durable: it is written into the job's status file on the data branch when the work
is done, so anything that starts the job later for the same slot (the pump again, or GitHub's own schedule arriving
many hours late) can see the work is done and stop without doing it twice.

How a run is told apart:
  pump             started by the pump's job starter, which passes the slot name
  github-schedule  started by GitHub's own schedule; the slot is worked out from the clock
  manual           started by hand with no slot: always builds, never fills or blocks a slot
  push             started by a change to the builder: always builds, never fills or blocks a slot

  python3 tools/slot.py decide JOB EVENT "SLOT_INPUT" STATUS.json        prints: build|skip <slot or -> <trigger> <why>
  python3 tools/slot.py record JOB STATUS.json RESULT SLOT TRIGGER [ITEMS] [CHANGED]
        RESULT is built, unchanged, skipped-duplicate or failed. Run id, attempt and commit come from GitHub's env.
"""
import os, re, sys, json, time, datetime
from zoneinfo import ZoneInfo

ET = ZoneInfo("America/New_York")
# job: (Eastern hour, minute) of the intended daily start
DAILY = {"itemdb": (4, 17)}
KEEP_RUNS, KEEP_SLOTS = 80, 45
RESULTS = ("built", "unchanged", "skipped-duplicate", "failed")


def _iso(t): return datetime.datetime.fromtimestamp(t, datetime.timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


def slot_start(job, day):
    """the intended start of that Eastern date's slot, as an aware Eastern time (right across clock changes)"""
    h, m = DAILY[job]
    return datetime.datetime(day.year, day.month, day.day, h, m, tzinfo=ET)


def slot_for(job, now=None):
    """the newest slot whose intended start has passed: (name, start as UTC seconds)"""
    now = time.time() if now is None else now
    local = datetime.datetime.fromtimestamp(now, ET)
    day = local.date()
    if slot_start(job, day).timestamp() > now: day -= datetime.timedelta(days=1)
    return f"{job}:{day.isoformat()}", slot_start(job, day).timestamp()


def valid_slot(job, name, now=None):
    """a slot name someone handed in is used only if it is this job's, well formed, and today's or yesterday's slot"""
    now = time.time() if now is None else now
    if not isinstance(name, str) or not re.fullmatch(re.escape(job) + r":\d{4}-\d\d-\d\d", name): return False
    cur, _ = slot_for(job, now)
    prev = f"{job}:{(datetime.date.fromisoformat(cur.split(':')[1]) - datetime.timedelta(days=1)).isoformat()}"
    return name in (cur, prev)


def load(path):
    try:
        d = json.load(open(path, encoding="utf-8"))
        return d if isinstance(d, dict) else {}
    except Exception:
        return {}


def done(status, slot):
    s = (status.get("slots") or {}).get(slot) if isinstance(status.get("slots"), dict) else None
    return bool(isinstance(s, dict) and s.get("result") in ("built", "unchanged"))


def decide(job, event, slot_input, status, now=None):
    """(action, slot or None, trigger, why). A slot already done is never done again; everything else builds."""
    now = time.time() if now is None else now
    if event == "push": return "build", None, "push", "the builder or its data changed"
    if event == "schedule":
        slot, _ = slot_for(job, now)
        if done(status, slot): return "skip", slot, "github-schedule", "this slot's work is already done"
        return "build", slot, "github-schedule", "the slot is not done yet"
    if event == "workflow_dispatch":
        s = (slot_input or "").strip()
        if not s: return "build", None, "manual", "started by hand"
        if not valid_slot(job, s, now): return "build", None, "manual", "the slot name given is not a current slot, so this counts as a run by hand"
        if done(status, s): return "skip", s, "pump", "this slot's work is already done"
        return "build", s, "pump", "the slot is not done yet"
    return "build", None, "manual", "an unexpected kind of start, treated as a run by hand"


def record(job, status, result, slot, trigger, items=None, changed=None, now=None, env=None):
    """the status with this run added. A slot is marked done only by a build that succeeded for it."""
    now = time.time() if now is None else now
    env = os.environ if env is None else env
    if result not in RESULTS: raise ValueError("unknown result")
    st = status if isinstance(status, dict) and status.get("job") == job else {"job": job}
    runs = [r for r in (st.get("runs") or []) if isinstance(r, dict)]
    slots = dict(st.get("slots")) if isinstance(st.get("slots"), dict) else {}
    rid = re.sub(r"[^0-9]", "", str(env.get("GITHUB_RUN_ID") or "")) or None
    att = re.sub(r"[^0-9]", "", str(env.get("GITHUB_RUN_ATTEMPT") or "")) or "1"
    entry = {"run": f"{rid}.{att}" if rid else None, "slot": slot or None, "trigger": trigger, "finished": _iso(now), "result": result,
             "commit": (str(env.get("GITHUB_SHA") or "")[:10] or None)}
    if isinstance(items, int): entry["items"] = items
    if changed is not None: entry["changed"] = bool(changed)
    runs.append(entry)
    if slot and result in ("built", "unchanged") and not done(st, slot):
        slots[slot] = {"result": result, "finished": entry["finished"], "trigger": trigger, "run": entry["run"]}
    keep = sorted(slots)[-KEEP_SLOTS:]
    out = {"job": job, "updated": entry["finished"], "runs": runs[-KEEP_RUNS:], "slots": {k: slots[k] for k in keep},
           "duplicates_stopped": int(st.get("duplicates_stopped") or 0) + (1 if result == "skipped-duplicate" else 0)}
    good = [r for r in out["runs"] if r.get("result") in ("built", "unchanged")]
    if good: out["last_good"] = good[-1]
    elif isinstance(st.get("last_good"), dict): out["last_good"] = st["last_good"]
    return out


def plan(job, now, status, runs, readable=True, max_tries=3, window_h=20):
    """What the pump's job starter should do for this job right now: ("start", slot) or ("wait", why).
    runs: the workflow's recent runs as dicts with createdAt (ISO), status, conclusion, event."""
    if not readable: return "wait", "the status file could not be read, so nothing is started blind"
    slot, start = slot_for(job, now)
    if now - start > window_h * 3600: return "wait", "the slot's window has closed; the next slot is the recovery"
    if done(status, slot): return "wait", "done"
    since = []
    for r in runs or []:
        try: t = datetime.datetime.fromisoformat(str(r.get("createdAt")).replace("Z", "+00:00")).timestamp()
        except Exception: continue
        if t >= start - 60: since.append(r)
    if any(r.get("status") in ("queued", "in_progress", "waiting", "requested", "pending") for r in since): return "wait", "a run is already on its way"
    tried = sum(1 for r in since if r.get("event") == "workflow_dispatch" and r.get("conclusion") in ("failure", "cancelled", "timed_out", "startup_failure"))
    if tried >= max_tries: return "wait", f"{tried} tries failed for this slot; left for a person"
    return "start", slot


if __name__ == "__main__":
    a = sys.argv[1:]
    if len(a) >= 5 and a[0] == "decide":
        act, slot, trig, why = decide(a[1], a[2], a[3], load(a[4]))
        print(act, slot or "-", trig, why)
    elif len(a) >= 6 and a[0] == "record":
        items = int(a[6]) if len(a) > 6 and a[6].isdigit() else None
        changed = (a[7] == "1") if len(a) > 7 else None
        st = record(a[1], load(a[2]), a[3], None if a[4] == "-" else a[4], a[5], items, changed)
        tmp = a[2] + ".tmp"; json.dump(st, open(tmp, "w", encoding="utf-8"), indent=1); os.replace(tmp, a[2])
        print("slot record:", a[3], a[4], a[5])
    else:
        print(__doc__); sys.exit(4)

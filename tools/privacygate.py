"""Privacy gate for the pump's public copy (Dec 18 2026). Run just before the pump stages the live branch:
  python3 tools/privacygate.py <PUBLIC_MAIN_CHECKOUT> <ARCHIVE_DATA_DIR> <STAGED_PUBLIC_DATA_DIR>

It arms itself, so it does nothing until the payout privacy work is live, and it never needs a switch:
  - main: armed the first time the public main checkout has no person keys in data/pay.json and no
    data/payouts.json. Once armed, pay data back on main (a revert, a stray commit) raises an alarm. The gate can't
    take it off main; branch protection with the site checks is what stops it reaching main.
  - health: armed the first time the archive holds health-detail.json (tools/health.py's private detail). Once
    armed, a public health.json that names scanners (the old format, from an undone code change) is never published:
    the last published copy is kept instead.
  - always: a private file (payout record, pay settings, health detail, credits) is never published.
Its state is the archive's data/privacy-gate.json. It prints counts only. Exit 1 when it kept something back or
raised an alarm, so the pump can mark the run with an error without stopping prices."""
import json, os, subprocess, sys, time

PERSON_KEYS = ("direct_pay", "same_person", "rank_as", "unpaid_tags", "off_ladder_names")
NEVER = ("payouts.json", "pay-people.json", "health-detail.json", "credits.json", "credits_ledger.json", "privacy-gate.json")


def load(p, d):
    try: return json.load(open(p, encoding="utf-8"))
    except Exception: return d


def main_state(main):
    pay = load(os.path.join(main, "data", "pay.json"), {}) or {}
    keys = [k for k in PERSON_KEYS if pay.get(k)] + (["rollover.hold"] if (pay.get("rollover") or {}).get("hold") else [])
    return keys, os.path.isfile(os.path.join(main, "data", "payouts.json"))


def names_scanners(h):
    return bool(isinstance(h, dict) and (h.get("scanners") or any("paying" in str(f) for f in h.get("flags") or [])))


def run(main, arch, staged, now=None):
    now = int(now or time.time())
    sp = os.path.join(arch, "privacy-gate.json"); st = load(sp, {}) or {}
    alarms, kept = [], []
    keys, po = main_state(main)
    if not keys and not po and not st.get("main_armed"): st["main_armed"] = now
    if st.get("main_armed") and (keys or po):
        alarms.append("pay data is back in the public repository: %d person key(s), payout record %s" % (len(keys), "present" if po else "absent"))
    if os.path.isfile(os.path.join(arch, "health-detail.json")) and not st.get("health_armed"): st["health_armed"] = now
    for f in NEVER:
        p = os.path.join(staged, f)
        if os.path.exists(p): os.remove(p); kept.append(f)
    hp = os.path.join(staged, "health.json")
    if st.get("health_armed") and os.path.isfile(hp) and names_scanners(load(hp, {})):
        r = subprocess.run(["git", "checkout", "HEAD", "--", "health.json"], cwd=staged, capture_output=True)
        if r.returncode != 0 or names_scanners(load(hp, {})): os.remove(hp)   # never the named file, even with no older copy
        kept.append("health.json (named scanners; kept the last published copy)")
    st["last"] = {"at": now, "alarms": len(alarms), "kept_back": len(kept)}
    if alarms or kept: st["last_alarm_at"] = now
    json.dump(st, open(sp, "w", encoding="utf-8"), indent=1)
    for a in alarms: print("privacy gate ALARM:", a)
    for k in kept: print("privacy gate kept back:", k)
    print("privacy gate: main %s, health %s, %d alarm(s), %d file(s) kept back" % (
        "armed" if st.get("main_armed") else "not armed yet", "armed" if st.get("health_armed") else "not armed yet", len(alarms), len(kept)))
    return 1 if alarms or kept else 0


if __name__ == "__main__":
    sys.exit(run(*sys.argv[1:4]))

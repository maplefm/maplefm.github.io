"""Do the credits add up? Runs in the price job right after tools/credits.py and writes one small private record.

  python3 tools/creditcheck.py CREDITS.json LEDGER.json OUT.json

Two things, every half hour or so:
  1. The sums: each row against its days, each week against its rows, pay against its weekly most, each all-time bar against the ledger.
  2. Nothing once earned goes away: a day that is two days over must not fall more than MAX credits below the most it had.
     A recount moves a few credits up and down. After TAKE_D days the lower count is taken as the new one.
OUT holds days and credits, no name, and stays in the private archive. The public log gets one fixed line, the public
health file only learns "fine" or "needs a look" (tools/archivewatch.py, tools/aftercheck.py). It changes no credit."""
import datetime, json, sys, time

MAX, KEEP_D, TAKE_D = 20, 16, 3


def sums(c, ledger):
    bad, cred = set(), ledger["cred"]
    for w in c["weeks"]:
        m, rows = w["math"], w["rows"]
        if abs(sum(r["credits"] for r in rows if not r["owner"]) - m["total_credits"]) > .06 * len(rows) + .1: bad.add("a week is not the sum of its rows")
        if abs(sum(r["pays"] for r in rows) - m["paying"]) > .02: bad.add("a week's pay is not the sum of its rows")
        for r in rows:
            if abs(sum(r["days"].values()) - r["credits"]) > .3: bad.add("a row is not the sum of its days")
            if r["credits"] < 0 or r["pays"] < 0: bad.add("a row is below zero")
            if m["weekly_cap"] and r["pays"] > m["weekly_cap"] + .01: bad.add("a row is paid more than the weekly most")
    for b in c["balances"]:
        if abs(b["bar"] - sum((cred.get(b["person"]) or {}).values())) > .3: bad.add("an all-time bar is not the ledger's sum")
        if abs(b["owed"] - max(0, b["earned"] - b["paid"])) > .011: bad.add("a balance is not earned less paid")
    if len(c["balances"]) != len(cred): bad.add("the ledger and the balances list different people")
    return sorted(bad)


def falls(ledger, kept, today, now):
    """({day: credits missing}, {day: [the most it had, when it was last there]})"""
    lo, hi = (today - datetime.timedelta(days=KEEP_D)).isoformat(), (today - datetime.timedelta(days=2)).isoformat(); day = {}
    for d in ledger["cred"].values():
        for k, v in d.items():
            if lo <= k <= hi: day[k] = day.get(k, 0) + v
    out, keep = {}, {}
    for k in sorted(set(day) | {k for k in kept if lo <= k <= hi}):
        v, (most, seen) = round(day.get(k, 0), 2), kept.get(k, [0, 0])
        if v >= most - .5 or now - seen > TAKE_D * 86400: keep[k] = [max(v, most) if v >= most - .5 else v, int(now)]
        else: keep[k] = [most, seen]; out[k] = round(most - v, 2)
    return out, keep


def check(c, ledger, old, now):
    at = datetime.datetime.fromisoformat(c["generated"]); why = sums(c, ledger)
    lost, keep = falls(ledger, old.get("days") or {}, at.date(), now)
    if sum(lost.values()) > MAX: why.append("%.1f credits of earlier days are gone: %s" % (sum(lost.values()), ", ".join("%s %.1f" % x for x in lost.items())))
    return {"at": int(at.timestamp()), "ok": not why, "why": why, "days": keep}


def main(credits, ledger, out):
    try: old = json.load(open(out))
    except Exception: old = {}
    try: new = check(json.load(open(credits)), json.load(open(ledger)), old, time.time())
    except Exception as e: new = {"at": int(time.time()), "ok": False, "why": ["could not be worked out: " + type(e).__name__], "days": old.get("days") or {}}
    json.dump(new, open(out, "w"), separators=(",", ":"), sort_keys=True)
    print("credit check: done")


if __name__ == "__main__": main(*sys.argv[1:4])

"""The scanner health check's same-shops pair flag (Dec 20 2026): lockstep, feeds and pay, with made-up installs only.
The bar is unchanged (5 shops, same channel, within 10 minutes, last 24 hours); what changed is what the flag says, and
that plain overlap with a feed that is not a person (the Partner feed) is not flagged.   python3 tests/pair-overlap.py"""
import json, os, sys, tempfile
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, os.path.join(ROOT, "tools"))
import health

NOW = 1_000_000
NOLINKS = os.path.join(tempfile.mkdtemp(), "links.json"); json.dump({}, open(NOLINKS, "w"))
NOPAY = {"rows": []}


def inst(nm, reads):
    return {"nm": nm, "docs": {"2026-01-01|watcher-shop": {"rows": {str(i): {"s": s, "c": c, "t": t} for i, (s, c, t) in enumerate(reads)}}}}


def state(**ids):
    return {"ids": {k + "000000000000": v for k, v in ids.items()}}


route = [(f"Seller{i}", 5, NOW - 3000 + 20 * i) for i in range(7)]
tight = [(f"Seller{i}", 5, NOW - 3000 + 2 * i) for i in range(7)]


def shift(rs, d, rev=False):
    rs = [(s, c, t + d) for s, c, t in rs]
    if rev:
        ts = sorted((t for _, _, t in rs), reverse=True); rs = [(s, c, t) for (s, c, _), t in zip(rs, ts)]
    return rs


def run(st, credits=NOPAY, links=NOLINKS):
    return [f for f in health.double_scans(st, NOW, links_path=links, credits=credits) if "read the same" in f]


fails = []
def check(name, ok):
    print(("ok   " if ok else "FAIL ") + name)
    if not ok: fails.append(name)


r = run(state(aaaa=inst("", route), bbbb=inst("", shift(route, 3))))
check("two guests in lockstep: flagged, lockstep, no pay at stake",
      len(r) == 1 and "in lockstep" in r[0] and "no pay is at stake" in r[0] and "check before paying" not in r[0])
r = run(state(aaaa=inst("", route), bbbb=inst("", shift(route, 240, rev=True))))
check("two installs minutes apart, other order: still flagged, not lockstep", len(r) == 1 and "two people" in r[0])
r = run(state(aaaa=inst("", route), bbbb=inst("", shift(route, 300))))
check("same order but 5 minutes apart: not lockstep", len(r) == 1 and "two people" in r[0])
r = run(state(aaaa=inst("", tight), bbbb=inst("", shift(tight, 1, rev=True))))
check("seconds apart but opposite order: not lockstep", len(r) == 1 and "two people" in r[0])
check("plain overlap with the Partner feed: not flagged",
      run(state(aaaa=inst("", route), cccc=inst("Partner", shift(route, 240, rev=True)))) == [])
r = run(state(aaaa=inst("", route), cccc=inst("Partner", shift(route, 2))))
check("lockstep with the Partner feed: still flagged", len(r) == 1 and "in lockstep" in r[0])
r = run(state(aaaa=inst("", route), bbbb=inst("", shift(route, 2))), credits={"rows": [{"tag": "bbbb", "setup": True}]})
check("one install set up to earn: says check before paying", len(r) == 1 and "check before paying" in r[0] and "Set up to earn: bbbb" in r[0])
r = run(state(aaaa=inst("", route), bbbb=inst("", shift(route, 2))), credits={"rows": [{"tag": "aaaa", "pays": 1}]})
check("one install with payouts: says check before paying", len(r) == 1 and "check before paying" in r[0])
links = os.path.join(tempfile.mkdtemp(), "links.json"); json.dump({"aaaa": "Someone"}, open(links, "w"))
r = run(state(aaaa=inst("", route), bbbb=inst("", shift(route, 2))), links=links)
check("one install linked to Discord: says check before paying", len(r) == 1 and "check before paying" in r[0])
r = health.double_scans(state(aaaa=inst("", route), bbbb=inst("", shift(route, 2))), NOW, links_path=NOLINKS)
check("no credits file: keeps the pay warning", len(r) == 1 and "check before paying" in r[0])
check("4 shared shops stay under the bar", run(state(aaaa=inst("", route[:4]), bbbb=inst("", shift(route[:4], 2)))) == [])
check("older than 24 hours: not flagged", run(state(aaaa=inst("", shift(route, -90000)), bbbb=inst("", shift(route, -89998)))) == [])
check("different channels: not paired", run(state(aaaa=inst("", route), bbbb=inst("", [(s, 6, t + 2) for s, c, t in route]))) == [])
check("one install re-reading its own shops: not a pair", run(state(aaaa=inst("", route + shift(route, 5)))) == [])
print(f"{14 - len(fails)}/14 pair-overlap checks passed")
sys.exit(1 if fails else 0)

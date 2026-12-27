"""Pay stays unlocked once the all-time bar first reaches 500 (owner, Dec 24 2026): a recount that lowers the bar
never locks it again, a re-link keeps it, a split-off key doesn't take it, the owner's undo puts the bar back, and
nothing below 500 is unlocked on a first pass. Made-up scanners only; real credits.py, pay.json and item list.
Run: python3 tests/earn-unlock-kept.py [path/to/credits.py]   (exit 1 on any failure)"""
import json, time, datetime, os, subprocess, sys, tempfile, zoneinfo
R = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..")
CR = sys.argv[1] if len(sys.argv) > 1 else os.path.join(R, "tools", "credits.py")
fails = 0
def ok(n, c, x=""):
    global fails
    print(("ok   " if c else "FAIL ") + n + ("" if c else " | " + str(x)[:300])); fails += 0 if c else 1
db = json.load(open(os.path.join(R, "data", "itemdb.json"))); K = db["kinds"]
eq = [r[0] for r in db["items"] if isinstance(r[5], int) and str(K[r[5]]).startswith("Equip:") and len(r) > 7 and isinstance(r[7], dict) and (r[7].get("SLOTS") or 0) > 0][:15]
TODAY = datetime.datetime.now(datetime.timezone(datetime.timedelta(hours=-5))).date().isoformat()
def week_start():
    """when the running pay week began: weeks[0] holds only reads since then, so the made-up ones never lie before it"""
    n = datetime.datetime.now(zoneinfo.ZoneInfo("America/New_York")); return int((n - datetime.timedelta(days=n.weekday())).replace(hour=0, minute=0, second=0, microsecond=0).timestamp())
def run(scanners, ledger=None, links=None):
    """scanners: [(name, inbox id, shops a day)]; returns (credits.json, ledger after the pass)"""
    d = tempfile.mkdtemp(); now, week = int(time.time()), week_start(); docs = []
    for who, inbox, per_day in scanners:
        for k in range(1, 4):
            t = max(week, now - k * 86400)
            docs.append({"at": datetime.datetime.fromtimestamp(t, datetime.timezone.utc).isoformat(), "src": "watcher-shop", "who": who, "inbox": inbox,
                         "rows": [{"s": "%s%d_%d" % (inbox[:2], k, s), "i": i, "p": 50000 + s, "q": 1, "t": max(week, t - 9), "r": "FM1", "c": 1, "x": {"SLOTS": 7, "UP": 0, "WDEF": 5}} for s in range(per_day) for i in eq]})
    json.dump(docs, open(d + "/inbox.json", "w")); json.dump(ledger or {}, open(d + "/led.json", "w")); json.dump(links or {}, open(d + "/links.json", "w"))
    json.dump({"tags": {inbox[:4]: 1 for _, inbox, _ in scanners}}, open(d + "/earn.json", "w")); json.dump({}, open(d + "/none.json", "w"))
    p = subprocess.run([sys.executable, CR, d, d + "/out.json", os.path.join(R, "data", "pay.json"), os.path.join(R, "data", "itemdb.json"), d + "/links.json", d + "/led.json", d + "/none.json", d + "/none.json"],
                       env=dict(os.environ, EARNERS_JSON=d + "/earn.json", PYTHONPATH=os.path.join(R, "tools")), capture_output=True, text=True)
    if p.returncode: print(p.stderr[-600:]); return None, None
    return json.load(open(d + "/out.json")), json.load(open(d + "/led.json"))
def U(l, p): return ((l or {}).get("unlocked") or {}).get(p)
def row(o, person): return next((r for r in o["weeks"][0]["rows"] if r["person"] == person), None)
def bal(o, person): return next((b for b in o["balances"] if b["person"] == person), None)

o1, l1 = run([("Guest-abcd", "abcd1111", 12), ("Guest-bcde", "bcde2222", 4)])
ok("credits.py runs", o1 is not None)
if o1:
    a, b = row(o1, "guest-abcd"), row(o1, "guest-bcde")
    ok("at 500 or more: unlocked, and the ledger keeps the day and the install", a["bar"] >= 500 and a["unlocked"] and U(l1, "guest-abcd") == {"at": TODAY, "w": ["abcd"]}, (a["bar"], l1.get("unlocked")))
    ok("under 500: locked and not kept", b["bar"] < 500 and not b["unlocked"] and U(l1, "guest-bcde") is None, (b["bar"], l1.get("unlocked")))
    ok("unlocked by the bar today: not marked as a kept unlock", not a.get("unlock_kept") and not bal(o1, "guest-abcd").get("unlock_kept"), a)

    # a recount lowers the bar under 500: pay stays unlocked, the credits are the recount's
    o2, l2 = run([("Guest-abcd", "abcd1111", 5)], l1)
    f2, _ = run([("Guest-abcd", "abcd1111", 5)])
    a2, fa = row(o2, "guest-abcd"), row(f2, "guest-abcd")
    ok("recounted under 500 after reaching it: still unlocked (weekly row and balance)", a2["bar"] < 500 and a2["unlocked"] and bal(o2, "guest-abcd")["unlocked"], (a2["bar"], a2["unlocked"]))
    ok("... marked as kept, with the day it was reached", a2.get("unlock_kept") == TODAY and bal(o2, "guest-abcd").get("unlock_kept") == TODAY, (a2.get("unlock_kept"), bal(o2, "guest-abcd").get("unlock_kept")))
    ok("... credits and bar are exactly the recount's (a kept unlock adds nothing)", a2["credits"] == fa["credits"] and a2["bar"] == fa["bar"] and bal(o2, "guest-abcd")["earned"] == bal(f2, "guest-abcd")["earned"], (a2["credits"], fa["credits"]))
    ok("... and the week pays what those credits earn (the same count without the kept unlock pays 0)", a2["pays"] > 0 and fa["pays"] == 0, (a2["pays"], fa["pays"]))
    ok("first pass on an empty ledger: nobody under 500 is unlocked", not fa["unlocked"] and not (row(f2, "guest-abcd") or {}).get("unlock_kept"), fa)
    ok("the kept day is never moved on a later pass", (U(l2, "guest-abcd") or {}).get("at") == TODAY, l2.get("unlocked"))
    led_old = json.loads(json.dumps(l1)); led_old["unlocked"] = {"guest-abcd": {"at": "2026-12-01", "w": ["abcd"]}}
    o3, l3 = run([("Guest-abcd", "abcd1111", 12)], led_old)
    ok("... also when the bar is over 500 again", (U(l3, "guest-abcd") or {}).get("at") == "2026-12-01", l3.get("unlocked"))

    # a re-link: the kept install and another one become one person under a new key
    lk = {"abcd": "Linked One", "cdef": "Linked One"}
    o4, l4 = run([("Guest-abcd", "abcd1111", 4), ("Guest-cdef", "cdef3333", 1)], l1, lk)
    m = row(o4, "linked one")
    ok("re-linked: the new person holds every kept install, so pay stays unlocked", m and m["bar"] < 500 and m["unlocked"] and m.get("unlock_kept") == TODAY, m and (m["bar"], m["unlocked"], m.get("unlock_kept")))
    ok("... the ledger adds the new person with the first day and both installs, and keeps the old key", U(l4, "linked one") == {"at": TODAY, "w": ["abcd", "cdef"], "from": ["guest-abcd"]} and U(l4, "guest-abcd") is not None, l4.get("unlocked"))
    # a split: a kept person of two installs comes apart; neither part had its own 500
    ls = {"unlocked": {"linked one": {"at": "2026-12-01", "w": ["abcd", "cdef"]}}}
    o5, l5 = run([("Guest-abcd", "abcd1111", 5), ("Guest-cdef", "cdef3333", 1)], ls)
    ok("split off with only some of the installs: locked", not row(o5, "guest-abcd")["unlocked"] and not row(o5, "guest-cdef")["unlocked"], [(r["person"], r["unlocked"]) for r in o5["weeks"][0]["rows"]])
    ok("... and the kept entry stays in the ledger for the owner", U(l5, "linked one") == ls["unlocked"]["linked one"] and set(l5.get("unlocked") or {}) == {"linked one"}, l5.get("unlocked"))
    # the owner's undo
    lr = json.loads(json.dumps(l1)); lr["unlock_revoked"] = ["guest-abcd"]
    o6, l6 = run([("Guest-abcd", "abcd1111", 5)], lr)
    ok("undone by the owner, under 500: locked again, pays 0", not row(o6, "guest-abcd")["unlocked"] and row(o6, "guest-abcd")["pays"] == 0 and not bal(o6, "guest-abcd")["unlocked"], row(o6, "guest-abcd"))
    ok("... the undo stays in the ledger", l6.get("unlock_revoked") == ["guest-abcd"], l6.get("unlock_revoked"))
    lr2 = {"unlock_revoked": ["guest-abcd"]}
    o7, l7 = run([("Guest-abcd", "abcd1111", 12)], lr2)
    ok("undone, but at 500 or more by the count: unlocked by the count, never kept", row(o7, "guest-abcd")["unlocked"] and "guest-abcd" not in (l7.get("unlocked") or {}), (row(o7, "guest-abcd")["unlocked"], l7.get("unlocked")))
    lr3 = {"unlocked": {"linked one": {"at": "2026-12-01", "w": ["abcd", "cdef"]}}, "unlock_revoked": ["linked one"]}
    o8, _ = run([("Guest-abcd", "abcd1111", 4), ("Guest-cdef", "cdef3333", 1)], lr3, lk)
    ok("an undone person stays undone under the same key", not row(o8, "linked one")["unlocked"], row(o8, "linked one"))
    lr4 = {"unlocked": {"guest-abcd": {"at": "2026-12-01", "w": ["abcd"]}}, "unlock_revoked": ["guest-abcd"]}
    o9, _ = run([("Guest-abcd", "abcd1111", 4), ("Guest-cdef", "cdef3333", 1)], lr4, lk)
    ok("an undone person doesn't come back through a re-link under a new key", not row(o9, "linked one")["unlocked"], row(o9, "linked one"))
    # undone by the old key's name after the re-link has already been stored (02's case A)
    la = json.loads(json.dumps(l4)); la["unlock_revoked"] = ["guest-abcd"]
    oa, la2 = run([("Guest-abcd", "abcd1111", 4), ("Guest-cdef", "cdef3333", 1)], la, lk)
    ok("undone by the old key after a re-link was stored: the new person is locked too", not row(oa, "linked one")["unlocked"] and row(oa, "linked one")["pays"] == 0, row(oa, "linked one"))
    lb = json.loads(json.dumps(l4)); lb["unlock_revoked"] = ["linked one"]
    ob, _ = run([("Guest-abcd", "abcd1111", 4), ("Guest-cdef", "cdef3333", 1)], lb, lk)
    ok("... and by the new name too", not row(ob, "linked one")["unlocked"], row(ob, "linked one"))
    ok("the ledger's other records are untouched", l2.get("cred") and l2.get("days") is not None and set(l1) <= set(l2) | {"updated"}, sorted(l2))
print(fails, "failed"); sys.exit(1 if fails else 0)

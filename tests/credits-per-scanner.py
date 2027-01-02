# What each scanner earned itself, by day: kept beside the other counts, which stay the same. Made-up scanners.
import sys, os, datetime
sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "tools")); import credits as C
now = datetime.datetime(2027, 2, 10, 12, 0, tzinfo=C.ET); d = lambda n: (now.date() - datetime.timedelta(days=n)).isoformat()
cut = (now - datetime.timedelta(days=12)).timestamp(); bad = 0
def ok(n, c, m=""):
    global bad; print("ok  " if c else "FAIL", n, "" if c else m); bad += not c
led = {"own_from": d(40), "own": {"aaaa": {d(30): 100, d(5): 999}, "gone": {d(20): 7}}}
def run(own, l): C.keep_own(own, l, cut); return l["own"]
out = run({"aaaa": {d(0): 1.5, d(5): 2}}, led)
ok("a day the inbox still holds is counted again, older days stay", out["aaaa"] == {d(0): 1.5, d(5): 2, d(30): 100}, out)
ok("a scanner that stopped keeps its days", out["gone"] == {d(20): 7}, out)
ok("a second run gives the same", run({"aaaa": {d(0): 1.5, d(5): 2}}, led) == out, led)
led2 = {}; out2 = run({"aaaa": {d(13): 30, d(12): 4}}, led2)
ok("the first run starts with the first whole day", out2 == {"aaaa": {d(12): 4}} and led2["own_from"] == d(12), led2)
# two scanners of one account stay apart, and add up to what the account earned
C.TAGS.clear(); C.TAGS.update({"Guest-aaaa": "aaaa", "Guest-bbbb": "bbbb"}); C.LINKS.clear(); C.LINKS.update({"aaaa": "Mapleton", "bbbb": "Mapleton"}); C.HOVERS.clear(); C.HOVERS_REAL.clear()
t = int(now.timestamp()) - 3600; own = {}
kept = [(t, "Guest-aaaa", "S1", 10 ** 6, ["x"], True, [], 1), (t, "Guest-aaaa", "S2", 10 ** 6, [], True, [], 0), (t, "Guest-bbbb", "S3", 10 ** 6, ["x"], True, [], 0)]
rows = C.tally(kept, {}, 0, t + 9, {}, own); s = {k: round(sum(v.values()), 2) for k, v in own.items()}
ok("two scanners of one account stay apart and add up", s == {"aaaa": 1 + C.COLD_BONUS + C.SELF_RATE, "bbbb": 1} and abs(sum(s.values()) - sum(r["credits"] for r in rows)) < .051, (s, rows))
own = {}; C.TAGS["Guest-cccc"] = "cccc"; C.LINKS["cccc"] = "Otherton"
rows = C.tally([(t, "Guest-aaaa", "S1", 10 ** 6, {"Guest-cccc"}, True, ["otherton"], 0)], {}, 0, t + 9, {}, own)
ok("confirming someone else's sale counts for the scanner that saw it", {k: sum(v.values()) for k, v in own.items()} == {"aaaa": 1, "cccc": C.WITNESS_RATE}, own)
rows = C.tally(kept, {}, 0, t + 9, {})
ok("not asked for: the count is the same", C.tally(kept, {}, 0, t + 9, {}) == rows)
print("%d FAILED" % bad if bad else "all passed"); sys.exit(1 if bad else 0)

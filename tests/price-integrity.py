"""Price integrity check (tools/priceintegrity.py, Dec 19 2026): every check fires on a planted problem and stays quiet
on a clean update, and a real bargain is never put up for review for being cheap. Made-up items, shops and senders.
Run: python3 tests/price-integrity.py"""
import copy, json, os, subprocess, sys, tempfile
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, os.path.join(ROOT, "tools"))
import priceintegrity as PI

fails = 0
def ok(n, c, x=""):
    global fails
    print(("ok   " if c else "FAIL ") + n + ("" if c else " | " + str(x)[:300]))
    if not c: fails += 1

NOW = 1_800_000_000_000                       # ms
T = NOW / 1000                                # s
D = 86_400_000
def row(item, typ, **k):
    r = {"item": item, "typ": typ, "lo": typ * 0.9, "hi": typ * 1.1, "kind": "sale", "conf": "watched", "cat": "Etc", "salesN": 12, "n": 12,
         "daily": [[NOW // D * D - j * D, typ] for j in range(7, -1, -1)]}
    r.update(k); return r
def summary(rows, at=NOW - 5 * 60000): return {"world": "Testland", "at": at, "rows": rows}
BASE = [row("Glimmer Shard", 10000), row("Toad Cap", 500), row("Wisp Tonic", 2000, v2={"stacks": [[1, 2000, 2000, 5], [100, 1950, 1950, 4]]}),
        row("Quarrel Bolts", 2, v2={"stacks": [[1, 2, 2, 5], [1000, 2, 2, 4]]}), row("Bronze Visor", 80000, cat="Equips")]
def shop(sender, rows): return {"who": sender, "src": "watcher-shop", "rows": rows}
def L(s, i, p, q=1, t=T - 1800, so=False): return {"s": s, "i": i, "p": p, "q": q, "t": t, "so": so}
INBOX = [shop("sender-a", [L("Shop%d" % k, "Glimmer Shard", 10000 + k, t=T - 3600 * (k % 20) - 60) for k in range(600)]),
         shop("sender-b", [L("Bshop%d" % k, "Toad Cap", 500, t=T - 1800 - 60 * k) for k in range(100)])]
def run(**k):
    a = dict(summary=summary(copy.deepcopy(BASE)), prev=summary(copy.deepcopy(BASE), at=NOW - 50 * 60000), public=summary(copy.deepcopy(BASE)),
             inbox=copy.deepcopy(INBOX), other=[], accuracy={"target": 0.99, "sources": {"x": {"accuracy": 0.999}}}, now=NOW)
    a.update(k); return PI.check(**a)
def st(R, name): return R.checks.get(name, {}).get("status")
def held(R, check): return [q["item"] for q in R.quarantine if q["check"] == check]

# 0. a clean update: nothing suspect, nothing held (source concentration is a standing warning on a 2-sender inbox: no)
R = run()
ok("a clean update: no check above ok, nothing held", R.status() == "ok" and not R.quarantine, {k: v["status"] for k, v in R.checks.items() if v["status"] != "ok"})

# 1. the update itself
R = run(summary=summary([]))
ok("no priced items: the update is an error", st(R, "update_usable") == "error" and R.status() == "error")
R = run(summary=summary(copy.deepcopy(BASE), at=NOW - 60 * 60000))
ok("a build an hour old: the update is an error (stale)", st(R, "update_usable") == "error")

# 2. impossible prices
for bad, why in ((0, "zero"), (-5, "negative"), (float("nan"), "not a number"), (None, "missing")):
    rows = copy.deepcopy(BASE); rows[0]["typ"] = bad
    R = run(summary=summary(rows))
    ok("typical %s: held as impossible" % why, st(R, "impossible_price") == "suspect" and held(R, "impossible_price") == ["Glimmer Shard"])
rows = copy.deepcopy(BASE); rows[1]["lo"] = 900
R = run(summary=summary(rows))
ok("a range that doesn't hold its own middle: held", held(R, "impossible_price") == ["Toad Cap"])

# 2b. a lone placeholder ask (QA-010)
def ask(item, typ, n=1, cat="Equips"): return row(item, typ, lo=typ, hi=typ, kind="ask", basis="ask", conf="lead", salesN=0, n=n, cat=cat)
R = run(summary=summary(copy.deepcopy(BASE) + [ask("Dim Swim Cap", 1111111111)]))
ok("one ask at 1,111,111,111 with no sales: held as a placeholder", held(R, "lone_placeholder_ask") == ["Dim Swim Cap"] and st(R, "lone_placeholder_ask") == "suspect")
R = run(summary=summary(copy.deepcopy(BASE) + [ask("Dim Swim Cap", 99999999, n=3)]))
ok("three asks at 99,999,999: held", held(R, "lone_placeholder_ask") == ["Dim Swim Cap"])
R = run(summary=summary(copy.deepcopy(BASE) + [ask("Dim Swim Cap", 1500000000, n=2)]))
ok("two asks at 1.5 billion: held", held(R, "lone_placeholder_ask") == ["Dim Swim Cap"])
R = run(summary=summary(copy.deepcopy(BASE) + [ask("Chaos Scrap", 2222222, cat="Scrolls")]))
ok("a 7-digit repeated price (2,222,222, a real scroll price) is not a placeholder: not held", held(R, "lone_placeholder_ask") == [])
R = run(summary=summary(copy.deepcopy(BASE) + [ask("Dim Swim Cap", 1111111111, n=4)]))
ok("four or more asks agreeing on it: not held (more than one seller's joke)", held(R, "lone_placeholder_ask") == [])
R = run(summary=summary(copy.deepcopy(BASE) + [row("Dim Swim Cap", 1111111111, salesN=3, n=3)]))
ok("a price with real sales behind it: not held", held(R, "lone_placeholder_ask") == [])

# 3. stack price each
rows = copy.deepcopy(BASE); rows[2]["v2"] = {"stacks": [[1, 2000, 2000, 5], [100, 20, 20, 4]]}
R = run(summary=summary(rows))
ok("a bundle priced as one each (100 for 2,000 read as 20 each): held", held(R, "stack_unit_price") == ["Wisp Tonic"])
rows[2]["v2"]["bundle"] = True
R = run(summary=summary(rows))
ok("the same once the board fixed it (v2.bundle): not held", not held(R, "stack_unit_price"))
ok("arrows at 2 each in 1,000s: not held", "Quarrel Bolts" not in held(run(), "stack_unit_price"))

# 4. jumps
rows = copy.deepcopy(BASE); rows[0]["typ"] = 50000; rows[0]["lo"] = 45000; rows[0]["hi"] = 55000
R = run(summary=summary(rows))
ok("typical 5x up with no mark: held", held(R, "unexplained_jump") == ["Glimmer Shard"])
rows[0]["check"] = True
ok("the same, marked by the board (check): not held", not held(run(summary=summary(rows)), "unexplained_jump"))
rows[0]["check"] = False; rows[0]["v2"] = {"odd": True}
ok("the same, marked odd by the board: not held", not held(run(summary=summary(rows)), "unexplained_jump"))
rows = copy.deepcopy(BASE); rows[1].update(typ=4000, lo=4000, hi=4000, conf="lead")
R = run(summary=summary(rows))
ok("a thin item (a lead) jumping 8x: a warning, not held", st(R, "thin_item_jump") == "warn" and not held(R, "unexplained_jump"))
rows = copy.deepcopy(BASE); rows[0]["typ"] = 30000; rows[0]["hi"] = 33000; rows[0]["lo"] = 27000
ok("3x: under the bar, not held", not held(run(summary=summary(rows)), "unexplained_jump"))

# 5. history
rows = copy.deepcopy(BASE); rows[0]["daily"][3][1] = 15000
ok("a past day's middle sale rewritten: warned", st(run(summary=summary(rows)), "history_changed") == "warn")
rows = copy.deepcopy(BASE); rows[0]["daily"][-1][1] = 15000; rows[0]["daily"][-2][1] = 15000; rows[0]["daily"][0][1] = 1
ok("today, yesterday and the day leaving the window may change: no warning", st(run(summary=summary(rows)), "history_changed") == "ok")

# 6. missing items
rows = copy.deepcopy(BASE)[1:]
ok("a busy item gone from the board: warned", st(run(summary=summary(rows)), "missing_items") == "warn")

# 7. public copy
pub = summary(copy.deepcopy(BASE)); pub["rows"][0]["typ"] = 12345
ok("the public typical differs from the board: warned", st(run(public=pub), "public_matches_board") == "warn")
pub = summary(copy.deepcopy(BASE) + [row("Ghost Item", 5)])
ok("the public copy has an item the board lacks: warned", st(run(public=pub), "public_matches_board") == "warn")

# 8-10. raw rows
one = [shop("sender-a", [L("Shop%d" % k, "Glimmer Shard", 10000, t=T - 3600 * (k % 20) - 60) for k in range(600)])]
ok("one sender with every row: concentration warned", st(run(inbox=one), "source_concentration") == "warn")
quiet = [shop("sender-a", [L("Shop%d" % k, "Glimmer Shard", 10000, t=T - 3 * 3600 - 3600 * (k % 18)) for k in range(600)]), shop("sender-b", [L("B", "Toad Cap", 500, t=T - 5 * 3600)])]
ok("600 rows in the day, none in the last two hours: volume warned", st(run(inbox=quiet), "listing_volume") == "warn")
burst = [shop("sender-a", [L("Shop%d" % k, "Glimmer Shard", 10000, t=T - 1800) for k in range(20000)]), shop("sender-b", [L("B", "Toad Cap", 500, t=T - 7200)])]
ok("a burst of 20,000 rows in one hour: not a warning (senders deliver in bursts)", st(run(inbox=burst), "listing_volume") == "ok")
dup = INBOX + [shop("sender-c", [L("Shop%d" % k, "Glimmer Shard", 10000, so=True, t=T - 600) for k in range(50)]), shop("sender-d", [L("Shop%d" % k, "Glimmer Shard", 10000, so=True, t=T - 600) for k in range(50)])]
one_s = INBOX + [shop("sender-c", [L("Shop%d" % k, "Glimmer Shard", 10000, so=True, t=T - 600) for k in range(50)])]
ok("50 sales from one sender: no duplicates", st(run(inbox=one_s), "duplicate_sales") == "ok" and run(inbox=one_s).checks["duplicate_sales"]["count"] == 0)
ok("the same 50 sales sent by two senders: warned", st(run(inbox=dup), "duplicate_sales") == "warn" and run(inbox=dup).checks["duplicate_sales"]["count"] == 50)

# 11. low prices: misread patterns held, bargains kept
def lows(rows):
    R = run(inbox=INBOX + [shop("sender-c", rows)]); return R, held(R, "low_price_misread")
R, h = lows([L("Cheapo", "Glimmer Shard", 1000)])
ok("a dropped zero (1,000 for a 10,000 item): held", h == ["Glimmer Shard"] and "dropped zero" in R.quarantine[0]["why"])
R, h = lows([L("Cheapo", "Toad Cap", 5, q=5)])
ok("the quantity read as the price (5 for 5): held", h == ["Toad Cap"])
R, h = lows([L("Cheapo", "Glimmer Shard", 9990, q=100)])
ok("a bundle of 100 priced as one (9,990 for 100): held", h == ["Glimmer Shard"])
R, h = lows([L("Cheapo", "Glimmer Shard", 700), L("Cheapo", "Glimmer Shard", 10000, t=T - 1500)])
ok("the same shop lists it at the usual price within the hour: held", h == ["Glimmer Shard"])
R, h = lows([L("Lucky", "Glimmer Shard", 700)])
ok("a real bargain (700 for 10,000, no misread pattern): kept, not held", h == [] and "1 low prices with none" in R.checks["low_price_misread"]["note"])
R, h = lows([L("Lucky", "Bronze Visor", 8000)])
ok("a cheap equip (a tenth of the plain typical: a worse roll, or a misread) is never judged against it: not held", h == [])
R, h = lows([L("Fair", "Glimmer Shard", 6000)])
ok("60% of typical is not low: not held, not counted", h == [] and "0 low prices with none" in R.checks["low_price_misread"]["note"])

# 12. worlds
other = [shop("sender-z", [L("Shop3", "Toad Cap", 400, t=T - 3600 * 3 - 60)])]
ok("a seller in both worlds in the same hour: suspect", st(run(other=other), "world_assignment") == "suspect")
other = [shop("sender-z", [L("Shop3", "Toad Cap", 400, t=T - 3600 * 9)])]
ok("the same name in the other world at another hour: ok", st(run(other=other), "world_assignment") == "ok")

# 13. accuracy report
ok("a source under its accuracy target: warned", st(run(accuracy={"target": 0.99, "sources": {"x": {"accuracy": 0.97}}}), "source_accuracy") == "warn")

# the command line: writes the report, prints counts only, exits 1 only on an unusable update
d = tempfile.mkdtemp()
for n, v in (("s.json", summary(copy.deepcopy(BASE))), ("i.json", INBOX + [shop("sender-c", [L("Cheapo", "Glimmer Shard", 1000)])])): json.dump(v, open(os.path.join(d, n), "w"))
r = subprocess.run([sys.executable, os.path.join(ROOT, "tools", "priceintegrity.py"), "--summary", os.path.join(d, "s.json"), "--inbox", os.path.join(d, "i.json"),
                    "--now", str(NOW), "--out", os.path.join(d, "o.json")], capture_output=True, text=True)
out = json.load(open(os.path.join(d, "o.json")))
ok("the command writes the report and exits 0 on a usable update", r.returncode == 0 and out["status"] == "suspect" and out["quarantine"][0]["item"] == "Glimmer Shard", r.stderr[-300:])
ok("its log line is counts only (no shop, sender or item name)", r.stdout.strip().startswith("price integrity:") and not any(w in r.stdout for w in ("Cheapo", "sender", "Glimmer")), r.stdout)
ok("the report names items only, never a shop or sender", "Cheapo" not in json.dumps(out) and "sender-" not in json.dumps(out))
json.dump(summary([]), open(os.path.join(d, "e.json"), "w"))
r = subprocess.run([sys.executable, os.path.join(ROOT, "tools", "priceintegrity.py"), "--summary", os.path.join(d, "e.json"), "--now", str(NOW)], capture_output=True, text=True)
ok("an unusable update exits 1", r.returncode == 1)
sys.exit(1 if fails else 0)

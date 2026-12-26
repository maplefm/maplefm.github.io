"""The private full-day comparison (tools/fullday.py) on a made-up ledger: it counts what it should, and the job log
gets one fixed line and nothing else, whatever happens.

    python3 tests/fullday-private.py           the checks
    python3 tests/fullday-private.py faults    each planted fault must make a check fail (a crash doesn't count)

All data here is invented: item names, prices, sellers and scanners are made up for the test."""
import datetime, gzip, json, os, re, shutil, subprocess, sys, tempfile

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
ET = datetime.timezone(datetime.timedelta(hours=-5))
NAMES = ["Zz Test Elixir", "Zz Test Elixir Renamed", "Zz Test Stars", "Zz Test Sword", "Qq Unlisted Thing"]
PRICES = [7340001, 7340002, 7340003, 912345678]


def t(day, hour, minute=0):
    return int(datetime.datetime(2026, 12, day, hour, minute, tzinfo=ET).timestamp())


def build(base):
    """a made-up store: Windia, Dec 1-14 2026 (window ends Dec 14 when "now" is Dec 15, noon Eastern)"""
    led = os.path.join(base, "ledger"); items = os.path.join(base, "itemdb.json"); store = os.path.join(base, "store.json")
    json.dump({"items": [[NAMES[0], 2000901, 0, 0, 0], [NAMES[1], 2000901, 0, 0, 0], [NAMES[2], 2070901, 0, 0, 0],
                         [NAMES[3], 1302901, 0, 0, 0]]}, open(items, "w"))
    days = {}
    def obs(day, k, name, p, q, sk, sold, opens=()):
        days.setdefault(day, []).append({"r": "obs", "id": k, "w": "Windia", "i": name, "p": p, "q": q, "u": p // max(q, 1),
                                         "x": None, "sk": sk, "s": [list(x) for x in sold], "o": list(opens)})
    # Dec 10, every hour seen (adequate): 3 sales of the stackable item, q 1 (unknown) twice and q 5 once; the
    # stars (a set, never "unknown"); the sword (one); a name not in the list
    for h in range(24): obs("2026-12-10", 900 + h, "Zz Filler", 1, 1, "s0", (), [t(10, h, 5)])
    obs("2026-12-10", 1, NAMES[0], PRICES[0], 1, "sellerA", [(t(10, 9), "scanX")])
    obs("2026-12-10", 2, NAMES[0], PRICES[1], 1, "sellerB", [(t(10, 10), "scanX")])
    obs("2026-12-10", 3, NAMES[0], 5 * 1000, 5, "sellerC", [(t(10, 11), "scanX")])
    obs("2026-12-10", 4, NAMES[2], PRICES[2], 1, "sellerD", [(t(10, 12), "scanX")])
    obs("2026-12-10", 5, NAMES[3], PRICES[3], 1, "sellerE", [(t(10, 13), "scanX")])
    obs("2026-12-10", 6, NAMES[4], 999, 1, "sellerF", [(t(10, 14), "scanX")])
    # one sale read twice: the same seller, item, price and stats under the old and the new name, ten minutes apart
    # (two listing keys in the ledger) -> counted once
    obs("2026-12-10", 7, NAMES[0], 4444, 1, "sellerG", [(t(10, 15), "scanX")])
    obs("2026-12-10", 8, NAMES[1], 4444, 1, "sellerG", [(t(10, 15, 10), "scanY")])
    # the same seller selling the same thing again two hours later is a second sale, not a repeat
    obs("2026-12-10", 9, NAMES[0], 4444, 1, "sellerG", [(t(10, 17, 30), "scanX")])
    # the same seller, item, price and name seen by another scanner only, five minutes later: two copies or one read
    # two ways -> kept as a sale, marked as a possible repeat
    obs("2026-12-10", 14, NAMES[3], PRICES[3], 1, "sellerE", [(t(10, 13, 5), "scanY")])
    # Dec 11, seen only 1 PM to 4 PM: inadequate, listed apart, gaps written down
    obs("2026-12-11", 10, NAMES[3], 2000, 1, "sellerH", [(t(11, 13), "scanX"), (t(11, 16), "scanX")])
    # a late sighting of a Dec 11 sale lands in Dec 12's file: still Dec 11's sale
    obs("2026-12-12", 11, NAMES[3], 3000, 1, "sellerI", [(t(11, 14), "scanX")])
    # a sale retracted
    obs("2026-12-12", 12, NAMES[3], 3100, 1, "sellerJ", [(t(12, 9), "scanX")])
    sys.path.insert(0, os.path.join(ROOT, "tools", "salesledger")); import ledger as L
    days.setdefault("2026-12-13", []).append({"r": "retract", "e": L.event_id(12, t(12, 9)), "why": "test"})
    # Dec 30: outside the window
    obs("2026-12-30", 13, NAMES[3], 1, 1, "sellerK", [(int(datetime.datetime(2026, 12, 30, 9, tzinfo=ET).timestamp()), "scanX")])
    wdir = os.path.join(led, "Windia")
    for day, recs in days.items():
        os.makedirs(os.path.join(wdir, day[:7]), exist_ok=True)
        with gzip.open(os.path.join(wdir, day[:7], day + ".jsonl.gz"), "wt") as f:
            for r in recs: f.write(json.dumps(r) + "\n")
    json.dump({}, open(os.path.join(wdir, "index.json"), "w"))
    os.makedirs(os.path.join(led, "uploads"))            # a work folder, not a world
    json.dump({"tot": {"2026-12-10": {"sales": 4, "volume": 100}}}, open(store, "w"))
    return led, items, store


NOW = str(int(datetime.datetime(2026, 12, 15, 12, tzinfo=ET).timestamp()))
FIXED = {"full-day comparison: written privately", "full-day comparison: trial over, nothing written"}


def run(tool, args, env=None):
    p = subprocess.run([sys.executable, tool] + args, capture_output=True, text=True, env=env)
    return p.returncode, p.stdout, p.stderr


def checks(tool):
    res = []
    def ok(c, what): res.append((bool(c), what))
    base = tempfile.mkdtemp()
    try:
        led, items, store = build(base); out = os.path.join(base, "out")
        code, so, se = run(tool, [led, items, store, out, "--now", NOW])
        ok(code == 0 and so.strip() in FIXED and so.count("\n") == 1 and se == "", "a run prints one fixed line, nothing on errors")
        log = so + se
        ok(not re.search(r"\d", log), "the log holds no number")
        ok(not any(n.lower() in log.lower() for n in NAMES + ["seller", "scan"]), "the log holds no item, seller or scanner")
        f = os.path.join(out, "fullday-2026-12-14.json")
        ok(os.path.isfile(f), "the result is written to the private folder, named by its newest day")
        try: j = json.load(open(f))
        except Exception: j = {"worlds": {}}
        W = j["worlds"].get("Windia", {}); D = W.get("days", {})
        ok(list(j["worlds"]) == ["Windia"], "only world stores are read (a work folder is skipped)")
        ok(j.get("window") == ["2026-12-01", "2026-12-14"], "the window is the 14 closed Eastern days")
        d10 = D.get("2026-12-10", {})
        ok(d10.get("sales") == 9, "Dec 10: 10 listings sold, one sale read under two names counts once (9)")
        ok(d10.get("merged") == 1, "Dec 10: the renamed repeat is written down as merged")
        ok(d10.get("possible_repeats") == 1, "Dec 10: a same-name lookalike from another scanner is kept and marked")
        ok(d10.get("unknown_qty") == 4, "Dec 10: stackable sales read as 1 are unknown quantity (the set and the 5 are not)")
        ok(d10.get("unmapped") == 1, "Dec 10: a name not in the item list is counted apart")
        ok(d10.get("volume") == PRICES[0] + PRICES[1] + 5000 + PRICES[2] + PRICES[3] * 2 + 999 + 4444 * 2, "Dec 10: volume adds the kept sales once")
        ok(d10.get("adequate") is True and d10.get("coverage", {}).get("gaps") == [], "Dec 10: every hour seen is adequate")
        ok(d10.get("report", {}).get("sales") == 4 and d10["report"].get("ratio_sales") == 2.25, "Dec 10: the report's figure and the ratio")
        d11 = D.get("2026-12-11", {})
        ok(d11.get("sales") == 2, "Dec 11: a late sighting in the next day's file still counts for its day")
        ok(d11.get("adequate") is False and "2026-12-11" in W.get("inadequate_days", []), "Dec 11: a day seen in 3 hours is inadequate and listed apart")
        ok(d11.get("coverage", {}).get("gaps") == [[0, 12], [15, 15], [17, 23]], "Dec 11: the hours without sightings are written down")
        ok(D.get("2026-12-12", {}).get("sales") == 0, "Dec 12: a retracted sale is not counted")
        ok(all(r.get("ledger_reader_agrees") for r in D.values()), "every day agrees with the ledger's own reader")
        wk = W.get("week", {}).get("2026-12-07", {}); mo = W.get("month", {}).get("2026-12", {})
        ok(wk.get("sales") == 11 and wk.get("possible_repeats") == 1 and wk.get("reconciled") is True and wk.get("days") == 7, "the week adds up its days and is counted again")
        ok(mo.get("sales") == 11 and mo.get("reconciled") is True and mo.get("days") == 14, "the month adds up its days and is counted again")
        ok("2026-12-30" not in D, "days outside the window are left out")
        st = json.load(open(os.path.join(out, "status.json")))
        ok(st.get("ok") is True, "status.json says the run worked")
        # a failure: the log gets only the kind of error, the detail goes to the private status file
        code, so, se = run(tool, [led, os.path.join(base, "no-such-" + NAMES[0] + ".json"), store, out, "--now", NOW])
        log = so + se
        ok(code == 0 and so.strip() == "full-day comparison: not written (FileNotFoundError)" and se == "", "a failure prints one fixed line with the kind of error only")
        ok(NAMES[0].lower() not in log.lower() and "no-such" not in log, "a failure's detail stays out of the log")
        st = json.load(open(os.path.join(out, "status.json")))
        ok(st.get("ok") is False and st.get("error") == "FileNotFoundError", "a failure is written to the private status file")
        # the trial runs 14 Eastern days from its first written day (Dec 15 here), then writes nothing more
        at = lambda d: str(int(datetime.datetime(2026, 12, 15, 12, tzinfo=ET).timestamp() + d * 86400))
        def start_of(d):
            try: return json.load(open(os.path.join(d, "start.json"))).get("start")
            except (OSError, ValueError): return None
        ok(start_of(out) == "2026-12-15", "the first written day is kept as the trial's start")
        code, so, se = run(tool, [led, items, store, out, "--now", at(13)])
        ok(so.strip() == "full-day comparison: written privately" and os.path.exists(os.path.join(out, "fullday-2026-12-27.json")), "day 14 of the trial still writes")
        ok(start_of(out) == "2026-12-15", "a later run keeps the start")
        n_before = sorted(os.listdir(out))
        code, so, se = run(tool, [led, items, store, out, "--now", at(14)])
        ok(so.strip() == "full-day comparison: trial over, nothing written" and not [n for n in os.listdir(out) if n.startswith("fullday-") and n not in n_before],
           "day 15 writes no comparison")
        # a trial that goes live later starts on its own first day, whatever the date
        out2 = os.path.join(base, "out2")
        code, so, se = run(tool, [led, items, store, out2, "--now", at(30)])
        ok(so.strip() == "full-day comparison: written privately" and start_of(out2) == "2027-01-14",
           "a trial first run on Jan 14 starts on Jan 14")
        # a lost start.json does not start the two weeks again: the oldest comparison written says when it began
        if os.path.exists(os.path.join(out, "start.json")): os.remove(os.path.join(out, "start.json"))
        code, so, se = run(tool, [led, items, store, out, "--now", at(13)])
        ok(so.strip() == "full-day comparison: written privately", "with start.json lost, day 14 still writes (the start is not taken a day early)")
        open(os.path.join(out, "start.json"), "w").write("{not json")
        code, so, se = run(tool, [led, items, store, out, "--now", at(13)])
        ok(so.strip() == "full-day comparison: written privately", "a damaged start.json falls back to the oldest comparison: day 14 still writes")
        code, so, se = run(tool, [led, items, store, out, "--now", at(14)])
        ok(so.strip() == "full-day comparison: trial over, nothing written", "a damaged start.json still ends the trial on day 15")
        os.remove(os.path.join(out, "start.json"))
        code, so, se = run(tool, [led, items, store, out, "--now", at(20)])
        ok(so.strip() == "full-day comparison: trial over, nothing written" and not os.path.exists(os.path.join(out, "start.json")),
           "with start.json lost, the oldest comparison still ends the trial")
        # never started by Jan 31 (the Eastern offset holds in winter only): it never starts
        out3 = os.path.join(base, "out3")
        code, so, se = run(tool, [led, items, store, out3, "--now", str(int(datetime.datetime(2027, 2, 1, 12, tzinfo=ET).timestamp()))])
        ok(so.strip() == "full-day comparison: trial over, nothing written" and not [n for n in os.listdir(out3) if n.startswith("fullday-")],
           "a trial not started by Jan 31 never starts")
        # the workflow step: output filtered to the fixed line, errors dropped, the result committed to the private archive
        wf = open(os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(tool))), ".github", "workflows", "report.yml")).read()
        line = [l for l in wf.splitlines() if "fullday.py" in l and not l.strip().startswith("#")]
        ok(len(line) == 1 and "2>/dev/null" in line[0] and "grep -xE" in line[0] and "|| echo" in line[0], "report.yml runs it once, drops errors and lets only the fixed line through")
        ok(line and re.search(r"fullday\.py data/ledger \S+ data/report-store\.json data/fullday ", line[0]), "report.yml reads the archive's ledger and writes into the archive's data folder")
        ok("upload-artifact" not in wf and "GITHUB_STEP_SUMMARY" not in wf, "report.yml uploads no artifact and writes no job summary")
    finally:
        shutil.rmtree(base, ignore_errors=True)
    return res


FAULTS = [
    ("prints a count", 'print("full-day comparison: " + ("trial over, nothing written" if "skipped" in res else "written privately"))',
     'print("full-day comparison: written privately", len(res.get("worlds", {})))'),
    ("prints the error's detail", 'print("full-day comparison: not written (%s)" % type(e).__name__)',
     'print("full-day comparison: not written (%s)" % e)'),
    ("work output reaches the log", "with contextlib.redirect_stdout(sink), contextlib.redirect_stderr(sink):",
     "with contextlib.nullcontext():\n            print(sorted(load_items(a.itemdb)))"),
    ("no merging", "if twin is not None:", "if False:"),
    ("lookalikes merged", 'twin = next((x for x in near if x["i"] != e["i"]), None)', 'twin = next((x for x in near if x["i"] != e["i"] or not (x["src"] & e["src"])), None)'),
    ("lookalikes not marked", 'e["repeat"] = any(', 'e["repeat"] = False and any('),
    ("trial never ends", 'if today > end:', 'if False:'),
    ("trial one day long too many", 'timedelta(days=TRIAL_DAYS - 1)', 'timedelta(days=TRIAL_DAYS)'),
    ("start never kept", 'if not os.path.exists(os.path.join(a.out, "start.json")):', 'if False:'),
    ("lost start a day early", 'return (datetime.date.fromisoformat(days[0]) + datetime.timedelta(days=1)).isoformat() if days else None', 'return days[0] if days else None'),
    ("damaged start crashes", 'except (OSError, ValueError, KeyError, TypeError): pass', 'except OSError: pass'),
    ("lost start restarts", 'return (datetime.date.fromisoformat(days[0]) + datetime.timedelta(days=1)).isoformat() if days else None', 'return None'),
    ("starts any time", 'if today > LAST_START:', 'if False:'),
    ("sets counted as unknown", 'if i // 10000 in (207, 233): return "set"', 'pass'),
    ("days by UTC", 'return datetime.datetime.fromtimestamp(t, ET).date().isoformat()', 'return datetime.datetime.utcfromtimestamp(t).date().isoformat()'),
    ("retractions ignored", 'if e in gone: continue', 'pass'),
    ("loose adequacy", 'MIN_HOURS, MAX_GAP_H = 22, 2', 'MIN_HOURS, MAX_GAP_H = 2, 22'),
    ("week sums a day twice", 'sums[keyf(k)]["days"] += 1;', 'sums[keyf(k)].update({"sales": 1}); sums[keyf(k)]["days"] += 1;'),
]
WF_FAULTS = [
    ("errors reach the log", "data/fullday 2>/dev/null ", "data/fullday "),
    ("artifact uploaded", "      # Dec 22 2026: a Discord post", "      - uses: actions/upload-artifact@v4\n        with: {name: x, path: /tmp/arch/data/fullday}\n      # Dec 22 2026: a Discord post"),
]


def main():
    tool = os.path.join(ROOT, "tools", "fullday.py")
    if sys.argv[1:] == ["faults"]:
        src = open(tool).read(); wf = open(os.path.join(ROOT, ".github", "workflows", "report.yml")).read(); bad = 0
        for name, a, b in FAULTS + WF_FAULTS:
            d = tempfile.mkdtemp()
            try:
                os.makedirs(os.path.join(d, "tools")); os.makedirs(os.path.join(d, ".github", "workflows"))
                os.symlink(os.path.join(ROOT, "tools", "salesledger"), os.path.join(d, "tools", "salesledger"))
                s, w = src, wf
                if (name, a, b) in FAULTS: assert s.count(a) == 1, name; s = s.replace(a, b)
                else: assert w.count(a) == 1, name; w = w.replace(a, b)
                open(os.path.join(d, "tools", "fullday.py"), "w").write(s)
                open(os.path.join(d, ".github", "workflows", "report.yml"), "w").write(w)
                try: r = checks(os.path.join(d, "tools", "fullday.py")); caught = [w_ for c, w_ in r if not c]
                except Exception as e: caught = None; print("CRASH  %s (%s)" % (name, type(e).__name__)); bad += 1; continue
                print(("CAUGHT " if caught else "MISSED ") + name + (" -> " + caught[0] if caught else ""))
                bad += not caught
            finally: shutil.rmtree(d, ignore_errors=True)
        print("%d of %d planted faults caught" % (len(FAULTS) + len(WF_FAULTS) - bad, len(FAULTS) + len(WF_FAULTS)))
        return 1 if bad else 0
    r = checks(tool)
    for c, w in r: print(("ok   " if c else "FAIL ") + w)
    print("%d of %d checks pass" % (sum(c for c, _ in r), len(r)))
    return 0 if all(c for c, _ in r) else 1


if __name__ == "__main__":
    sys.exit(main())

"""Planted faults for the resale prediction monitor: copies tools/ to a temp folder, changes one line of
tools/resalewatch.py at a time, and runs tests/resalewatch.py against the copy (RESALEWATCH_DIR). A fault counts as
caught only when the check named for it fails and nothing crashes (a traceback is not a catch). The unchanged copy must
pass first. Faults name the file they change (tools/resalewatch.py unless another is given)."""
import os, re, shutil, subprocess, sys, tempfile
HERE = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SRCS = {f: open(os.path.join(HERE, "tools", f)).read() for f in ("resalewatch.py", "resaledeals.py")}
SUITE = "tests/resalewatch.py"

# (what the fault does, the line as it is, the line with the fault, a check that must fail because of it[, file in tools/])
W = "resalewatch.py"; DL = "resaledeals.py"
FAULTS = [
    # outcomes and units
    ("sales from before the seal count as outcomes (hindsight)",
     '        if at < e["fs"] <= end: by.setdefault(e["i"], []).append(e)',
     '        if e["fs"] <= end: by.setdefault(e["i"], []).append(e)',
     "only sales after the seal and inside each window count (2 in 24h, 3 in 72h)"),
    ("a file is scored before the ledger has caught up (late sales read as unsold)",
     '            gap = "ledger off" if thru is None else "ledger processed only up to %s" % _stamp(thru) if thru < end + cfg["grace_h"] * 3600 \\',
     '            gap = "ledger off" if thru is None else "ledger processed only up to %s" % _stamp(thru) if False \\',
     "ledger not yet past the window plus grace: pending, not scored as unsold"),
    ("a file the ledger never caught up on is silently skipped",
     '                if now < end + cfg["max_wait_days"] * 86400: st["pending"] += 1; continue',
     '                st["pending"] += 1; continue',
     "ledger still behind after max_wait_days: recorded as missing with the reason, never as unsold"),
    ("the ledger's off switch is ignored",
     '        if os.path.exists(os.path.join(ledger_root, "OFF")): return None',
     '        pass',
     "the ledger's off switch means no outcomes, so nothing is scored"),
    ("a checkpoint past the window is trusted without the world's days",
     '                else ledger_days(ledger_root, world, doc["at"], end)',
     '                else None',
     "checkpoint past the window but no world folder: pending, then missing, never scored as unsold"),
    ("an indexed day with no sold sightings is trusted",
     '        if not (e.get("sold") or 0) > 0: return "ledger has no sold sightings for %s %s" % (world, day)',
     '        if day not in days: return "ledger has no sold sightings for %s %s" % (world, day)',
     "checkpoint past the window but days indexed with no sold sightings: pending, then missing, never scored as unsold"),
    ("Stars priced per star instead of per stack",
     '    if cat == "Stars": return float(sale["p"]), False',
     '    if cat == "Stars" and False: return float(sale["p"]), False',
     "Stars are priced per stack, as the board does"),
    ("an unread quantity is not counted",
     '    if not q: return float(sale["p"]), True          # quantity not read: counted, priced as one',
     '    if not q: return float(sale["p"]), False',
     "an outcome with no quantity read is counted (1)"),
    # predictions
    ("ask-priced rows get a resale price",
     '    if row.get("kind") != "sale": return None, "ask-priced"',
     '    if row.get("kind") not in ("sale", "ask"): return None, "ask-priced"',
     "ask-priced rows get no resale price, with the reason"),
    ("equipment counts as liquid in the variable method",
     '        liquid = (L.get("equip", True) or not row.get("equip")) and (row.get("salesN") or 0) >= L["salesN_min"] and typ < L["typ_max"]',
     '        liquid = (row.get("salesN") or 0) >= L["salesN_min"] and typ < L["typ_max"]',
     "equipment gets 15% from the variable method"),
    # storage, one authoritative record (owner's Dec 21 directive, section 8)
    ("an existing file is written over",
     '        if key in listing: raise FileExistsError(key)',
     '        pass',
     "an existing file is never written over"),
    ("a back-dated seal is accepted",
     '    if later: raise ValueError("a sealed file of a later day exists: %s %s" % (world, max(later)))',
     '    pass',
     "a back-dated seal (a day before the latest sealed) is refused"),
    ("a summary of the other world is sealed",
     '    if summary.get("world") not in (None, world): raise ValueError("summary is for %s, not %s" % (summary.get("world"), world))',
     '    pass',
     "a Zenith summary is never sealed as Windia"),
    ("a run that lost the claim writes anyway (the reviewer's overlapping runs)",
     '    if not store.claims.claim(name, {"key": key, "sha256": _sha(doc)}): return None',
     '    store.claims.claim(name, {"key": key, "sha256": _sha(doc)})',
     "two runs that listed before either wrote: the claim refuses the second, ONE file, ONE authoritative record"),
    ("a file beside the claimed one becomes the record",
     '        elif rec is not None: out["dups"].append(k)',
     '        elif rec is not None: out["key"], out["doc"] = k, d',
     "a file written around the claim never counts and is flagged (a new flag: the QA watch lists it)"),
    ("a second score of one file counts too",
     '        out[d] = s_',
     '        out[d] = dict(s_, rows=(s_.get("rows") or []) + [r for x in others for r in (store.read(x).get("rows") or [])])',
     "a second score written around the claim: counted once, flagged"),
    ("a second score of one file is not flagged",
     '        if others: flags.append(("duplicate-score", world, "%s %s" % (label, d), "%d more score(s) of one file; only the claimed one counts" % len(others)))',
     '        if others: pass',
     "a second score written around the claim: counted once, flagged"),
    ("a claim naming a file of another day is trusted",
     '    if ck not in keys: out["invalid"].append((ck, "the claimed file is missing from this world\'s files of the day")); return out',
     '    pass',
     "a claim that names another day's file never counts (no day scored twice) and is flagged"),
    ("another world's file counts",
     '    if d.get("schema") != SCHEMAS[kind] or d.get("world") != world: return None, "not a %s file of %s" % (kind, world)',
     '    pass',
     "a Zenith file placed under Windia never counts for Windia, and is flagged"),
    ("a cut-short write is not noticed",
     '            if store.read(key) == want: return key',
     '            return key',
     "a cut-short write is caught at once by the read-back"),
    ("GitHub's 'ref already exists' is read as holding the claim",
     '            return self.get(name) == json.loads(_canon(rec))',
     '            return True',
     "GitHub claims: a second run's claim of the same day is refused (ref exists)"),
    ("files beside the claimed one are not flagged",
     '            flags.append(("duplicate-run", world, "%s %s" % (label, d), "%d more file(s) for this day beside the claimed one; never counted%s"',
     '            (("duplicate-run", world, "%s %s" % (label, d), "%d more file(s) for this day beside the claimed one; never counted%s"',
     "a file written around the claim never counts and is flagged (a new flag: the QA watch lists it)"),
    ("no chain link is written",
     '           "prev": {"key": prev_key, "sha256": _sha(prev_doc)} if prev_doc is not None else None, "rows": rows}',
     '           "prev": None, "rows": rows}',
     "the next file links to the one before (hash chain)"),
    ("check does not compare the chain",
     '                    problems.append("chain %s %s %s" % (kind, world, d))',
     '                    pass',
     "a rewritten prediction breaks its name and the next link"),
    ("the resale store uses the inbox sightings key",
     '    m.MAGIC, m.KEY_LABEL = b"CFMR1", b"clubfm-resale-v1"',
     '    m.MAGIC, m.KEY_LABEL = b"CFMR1", b"clubfm-sightings-v1"',
     "resale files have their own key: the inbox sightings key cannot open them"),
    # flags
    ("a missing score is not flagged",
     '                flags.append(("unscored", world, "predictions " + day, s.get("why") or "")); continue',
     '                continue',
     "a missing score is a flag"),
    ("overestimate needs every day bad, not 3 of 7",
     '            if len(bad) >= O["days"]:',
     '            if len(bad) >= O["of_days"]:',
     "overestimate on 3 of the last 7 days: flagged"),
    ("an open incident alerts again every night",
     '        f = before.get((k, w, subj))',
     '        f = None',
     "the next night: the same incidents stay listed with their first-seen date, no new alert"),
    ("a missed seal day is not flagged",
     '                if day not in auth: flags.append(("not-sealed", world, day, ""))',
     '                pass',
     "a day with no sealed file is flagged (only that day)"),
    ("new flags do not fail the step",
     '        if new: print("new flags: %d (report only: nothing was changed)" % len(new)); return 1',
     '        if new: print("new flags: %d (report only: nothing was changed)" % len(new)); return 0',
     "a night with a new flag exits 1 (the existing QA outcome watch lists it)"),
    ("drift counts only items that sold (unsold item-days vanish from the rate)",
     '        hb = "hit_%dh_of_all" % D["metric_h"]',
     '        hb = "hit_72h_of_sold"',
     "deal-eligible items that stop selling: drift (an item-day with no later sale is a miss)"),
    ("drift is measured on every item, not the deal-eligible non-equipment population",
     '                pop = (r["b"] in D["basis"]) and (D.get("equip", True) or not r["eq"])',
     '                pop = True',
     "items outside the deal-eligible population never move the drift rate"),
    ("outage days count toward drift",
     '        days = [d for d in alldays if d not in excl]',
     '        days = list(alldays)',
     "outage days are listed apart and left out of the rolling rate: no drift from them"),
    ("an outage day is never recognised",
     '        if len(prev) >= E["outage_min_days"] and sold[d] < E["outage_ratio"] * statistics.median(prev): out.setdefault(d, "outage")',
     '        pass',
     "a day with sold sightings under half the week's median is an outage day"),
    # deals (thread 07's FINAL-SPEC-v1)
    ("a deal's R is not recomputed from its sealed inputs",
     '                        if RD.resale(mid, d) != R: raise ValueError("a sealed deal\'s resale price does not follow from its inputs: " + key)',
     '                        pass',
     "a sealed R that does not follow from its sealed inputs is refused"),
    ("a deal day is scored before the vault holds its 72 hours",
     '            vdays = [RD._nx(day, j) for j in range(0, (end - RD._t(day) + RD.DAY - 1) // RD.DAY)]',
     '            vdays = [day]',
     "scoring waits for every vault day of the 72 hours"),
    ("a deal day the vault does not hold yet is passed over instead of waiting",
     '                if n == 0 and len(todo) == cfg["deals"]["catch_up_days"]:   # about to leave the catch-up window: the',
     '                if True:   # about to leave the catch-up window: the',
     "a day the vault does not hold yet waits (the next night seals it)"),
    ("buy posts count as deals", '        if w not in ("Windia", "Zenith") or r.get("k") == "b": continue',
     '        if w not in ("Windia", "Zenith"): continue',
     "the item's first NEW listing of the day (a listing carried over from the day before is not new)", DL),
    ("a listing carried over from the day before counts as new",
     '        if it not in rows or not (T0 <= e["first"] < T1) or _nx(day, -1) in e["days"]: continue   # new that day only',
     '        if it not in rows or not (T0 <= e["last"] < T1): continue   # new that day only',
     "the item's first NEW listing of the day (a listing carried over from the day before is not new)", DL),
    ("asks under the buy price count as competing asks",
     '                and x["last"] >= t0 - cfg["near_s"] and x["u"] >= a]',
     '                and x["last"] >= t0 - cfg["near_s"]]',
     "competing ask = other sellers open at the first sighting, at or above the buy price", DL),
    ("safe-withhold shows a price without evidence",
     '        if c is None and r is None and method == "safe-withhold": return None',
     '        pass',
     "no competing ask and under 3 recent sellers: safe-withhold withholds (no number); safe skips the missing terms", DL),
    ("Stars deals priced per star", '        u = float(p) if cats.get(i.lower()) == "Stars" else p / qn',
     '        u = p / qn',
     "Stars are priced per stack", DL),
    ("the deal's own seller counts in its outcome",
     '    after = [s for s in sales if t0 < s["t"] <= t0 + cfg["after_h"] * H and s["s"] != d["s"]]',
     '    after = [s for s in sales if t0 < s["t"] <= t0 + cfg["after_h"] * H]',
     "outcomes: other sellers' sales within 72 h of the first sighting only", DL),
    ("the outcome middle is not one vote per seller",
     '    votes = one_vote(after)',
     '    votes = sorted(s["u"] for s in after)',
     "the middle is one vote per seller: five cheap sales by one seller count once", DL),
    ("a reading flag on one pass makes one sold copy two listings and two sales",
     '        st = {a: b for a, b in sorted(x.items()) if not str(a).startswith("_")} if isinstance(x, dict) else None',
     '        st = {a: b for a, b in sorted(x.items())} if isinstance(x, dict) else None',
     "one sold copy seen by two scanners, re-read, the next day and with or without a reading flag: one listing, one sale, at its first sold sighting", DL),
    ("over-high uses > instead of 07's >=",
     '                        "over_high": (int(R * 10 >= mid * 11) if shown and mid else None),      # R >= 1.10 x middle, exactly',
     '                        "over_high": (int(R * 10 > mid * 11) if shown and mid else None),      # R >= 1.10 x middle, exactly',
     "over-high is R at or above 1.10 x the middle (07's spec: >=)", DL),
    ("too few deals still alert (no 'not enough data')",
     '        if s["deals"] < A["min_deals"]: continue',
     '        pass',
     "Windia 280 deals (under 300): reported as not enough data, never as fine and never flagged", DL),
]


def main():
    tmp = tempfile.mkdtemp(prefix="resalefaults-")
    try:
        tools = os.path.join(tmp, "tools")
        shutil.copytree(os.path.join(HERE, "tools"), tools, ignore=shutil.ignore_patterns("fonts", "__pycache__", "*.ttf", "*.woff*"))
        env = dict(os.environ, RESALEWATCH_DIR=tools, PYTHONDONTWRITEBYTECODE="1")
        run = lambda: subprocess.run([sys.executable, os.path.join(HERE, SUITE)], capture_output=True, text=True, env=env, cwd=HERE, timeout=600)
        p = run()
        base_ok = p.returncode == 0 and "FAIL" not in p.stdout and "Traceback" not in p.stdout + p.stderr
        print("baseline (no fault): %s" % ("passes" if base_ok else "FAILS, so no fault result means anything"))
        if not base_ok: print((p.stdout + p.stderr)[-2000:]); return 1
        caught = 0
        only = {int(x) for x in sys.argv[1:]}
        for i, (what, before, after, must, *f) in enumerate(FAULTS, 1):
            if only and i not in only: continue
            fn = f[0] if f else W
            SRC, path = SRCS[fn], os.path.join(tools, fn)
            n = SRC.count(before + "\n")
            if n != 1:
                print("%2d. %s: NOT PLANTED (line found %d times)" % (i, what, n)); continue
            open(path, "w").write(SRC.replace(before + "\n", after + "\n"))
            p = run(); out = p.stdout + p.stderr
            crashed = "Traceback" in out
            hit = ("FAIL " + must) in out
            fails = sorted(set(re.findall(r"^  FAIL (.+)$", out, re.M)))
            ok = hit and not crashed and p.returncode != 0
            caught += ok
            print("%2d. %s: %s" % (i, what, "caught" if ok else "NOT CAUGHT" + (" (crashed)" if crashed else "")))
            print("      expected to fail: %s" % must)
            print("      failed: %d check(s): %s" % (len(fails), "; ".join(fails)[:500]))
            if crashed and only: print(out[out.index("Traceback"):][:1500])
            open(path, "w").write(SRC)
        print("planted faults caught for the right reason: %d of %d" % (caught, len(FAULTS)))
        return 0 if caught == len(only or FAULTS) else 1
    finally:
        shutil.rmtree(tmp, ignore_errors=True)


if __name__ == "__main__":
    sys.exit(main())

"""The sales ledger against the scan vault's sightings copy: before the ledger may influence any price, every sold
sighting the vault kept for a finished day must be in the ledger, and the ledger must hold nothing the vault never saw.

    python3 tools/salesledger/compare.py LEDGER_DIR [--days N] [--json OUT] [--status OUT]

Reads only: the ledger's day files and checkpoint (LEDGER_DIR, e.g. the archive's data/ledger) and the encrypted
sightings copies in R2 (needs INBOX_KEY; the ledger's seller salt is derived from it as the pump does). Writes nothing
to either. Prints counts only (public job log): no names, shops, items or prices.

Exit status (Finding L, Development Cycle 8: a comparison that could not be done is never a success):
  0  reconciled: every world and day of the window agrees, is explained, or has only sightings still in flight
  1  discrepancy: a sighting on one side only, a day missing from either side, a day empty on both, a stopped ledger
  2  not compared: the backup index, a backup copy or the ledger could not be read, or the window holds no day

The window is the calendar: the N finished UTC days before today, from the ledger's first complete day on (set in
compare-exceptions.json). It is never taken from what either side happens to hold, so a day that vanishes from the
backup, the ledger or both is reported, not skipped.

What is compared, per world and UTC day (the day of the scanner's observation time):
  sold sightings  one listing (world, seller hash, item, price, bundle, side, exact stats) seen sold at one time.
                  The vault side applies the pump's own row cleaning (inbox.clean_row) and skips the rows it rejects,
                  so both sides speak of the same rows. Shop slot order (_o) is left out on both sides.
  vault only      sold sightings the vault holds and the ledger lacks
  ledger only     sold sightings the ledger holds and the vault lacks
Each is a discrepancy, both directions alike, unless it is still in flight:
  vault only, pending   it reached the backup after the ledger's last committed pass (the ledger has not read it
                        yet). Only while that pass is recent (LEDGER_STALE_HOURS): a stopped ledger is a discrepancy.
  ledger only, pending  the ledger read it so late that its backup copy may be one not saved yet: after the end of
                        the newest saved day less AHEAD_HOURS. A late upload lands in a later copy, and so does a
                        scanner whose clock is ahead of UTC (its upload's own local date, up to UTC+14). Never on the
                        oldest day of the window: a sighting still in flight when its day leaves the window is reported
                        as a discrepancy.
Backup copies are filed by the upload's own local date, the ledger by UTC: a scanner behind UTC (down to UTC-12) puts
the first hours of a UTC day into the copy of the day before. So for each day the copy of the day before and every
copy from the day on are read, and a sighting uploaded days late is found in whichever copy holds it.
A world and day listed in compare-exceptions.json with these exact counts is "explained" (any other count is not).
"""
import collections, datetime, gzip, json, os, sys, time

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.join(HERE, ".."))
sys.path.insert(0, HERE)
import ledger as L                                   # noqa: E402

WORLDS = ("Windia", "Zenith")
EXCEPTIONS = os.path.join(HERE, "compare-exceptions.json")
LEDGER_STALE_HOURS = 6        # the pump feeds the ledger every few minutes; a gap this long means it stopped
AHEAD_HOURS = 14              # the farthest clock ahead of UTC: its upload's local date is the next UTC day from 10:00 on
SCHEMA = "ledger-compare/2"
OK_STATES = ("reconciled", "pending", "explained")
EXIT = {"reconciled": 0, "discrepancy": 1, "not_compared": 2}


class NotCompared(Exception):
    """an input could not be read: the comparison was not done"""


def _ok_t(t):
    return isinstance(t, int) and not isinstance(t, bool) and t > 0


def _skey(world, sk, i, p, q, k, x, t):
    return json.dumps([world, sk, i, p, q or 1, k or "", L._stats(x), t], sort_keys=True, separators=(",", ":"))


def _keep_min(d, k, v):
    d[k] = min(d[k], v) if k in d else v


def vault_sold(recs, salt, now, clean):
    """({(world, day): {sold sighting key: first arrival, 0 if unknown}}, rows the pump rejects) of one sightings copy"""
    out, skipped = {}, 0
    for x in recs:
        r = x.get("r") or {}
        if "bad" in x or not r.get("so"): continue
        c = clean(dict(r), now)
        if not c or not c.get("i"): skipped += 1; continue
        arr = x.get("arr") if _ok_t(x.get("arr")) else 0
        t = c.get("t") if _ok_t(c.get("t")) else (arr or None)
        if t is None or t > now + 300: skipped += 1; continue
        world = c.get("w") if c.get("w") in WORLDS else "Windia"
        sk = L._norm(c.get("s"))
        sk = L._h(salt, "s", sk) if sk else None
        key = _skey(world, sk, c["i"], c.get("p"), c.get("q", 1), c.get("k"), c.get("x"), t)
        _keep_min(out.setdefault((world, L._day(t)), {}), key, arr)
    return out, skipped


def _ledger_files(wdir, day):
    """(pass time or 0, lines) of a day's closed file and its open segments (a segment's name starts with its pass time)"""
    md = os.path.join(wdir, day[:7])
    gz = os.path.join(md, day + ".jsonl.gz")
    if os.path.exists(gz):
        with gzip.open(gz, "rt") as f: yield 0, f.read().splitlines()
    dd = os.path.join(md, day)
    if os.path.isdir(dd):
        for fn in sorted(os.listdir(dd)):
            if not fn.endswith(".jsonl"): continue
            head = fn.split("-", 1)[0]
            with open(os.path.join(dd, fn)) as f: yield (int(head) if head.isdigit() else 0), f.read().splitlines()


def ledger_sold(root, world, days):
    """({day: {sold sighting key: earliest pass time that wrote it, 0 if only in a closed file}}, days on disk).
    Late sightings land in a later day's file: every file is read. Raises NotCompared when a file cannot be read."""
    d, out = os.path.join(root, world), {}
    if not os.path.isdir(d): return out, set()
    have = set(L._days(d))
    for day in sorted(have):
        try:
            for pt, lines in _ledger_files(d, day):
                for line in lines:
                    if not line.strip(): continue
                    rec = json.loads(line)
                    if rec.get("r") != "obs" or not rec.get("s"): continue
                    for t, _src in rec["s"]:
                        td = L._day(t)
                        if td in days:
                            key = _skey(world, rec.get("sk"), rec.get("i"), rec.get("p"), rec.get("q"), rec.get("k"), rec.get("x"), t)
                            _keep_min(out.setdefault(td, {}), key, pt)
        except (OSError, ValueError, EOFError, TypeError) as e:
            raise NotCompared("ledger %s %s unreadable (%s)" % (world, day, type(e).__name__))
    return out, have


def listings(keys):
    return len({k.rsplit(",", 1)[0] for k in keys})


def _prev_day(day):
    return (datetime.date.fromisoformat(day) - datetime.timedelta(days=1)).isoformat()


def _bounds(day):
    d = datetime.datetime.fromisoformat(day).replace(tzinfo=datetime.timezone.utc)
    return int(d.timestamp()), int(d.timestamp()) + 86400


def window(now, n, start):
    """(the N finished UTC days before today from the ledger's first complete day on, the ones before it)"""
    today = datetime.datetime.fromtimestamp(now, datetime.timezone.utc).date()
    days = [(today - datetime.timedelta(days=b)).isoformat() for b in range(n, 0, -1)]
    return [d for d in days if not start or d >= start], [d for d in days if start and d < start]


def load_exceptions(path=EXCEPTIONS):
    if not os.path.exists(path): return {"ledger_start": None, "explained": []}
    with open(path) as f: ex = json.load(f)
    return {"ledger_start": ex.get("ledger_start"), "explained": ex.get("explained") or []}


def compare(root, vault, salt, now, clean, days, have_backup=None, checkpoint_t=None, explained=()):
    """vault: {day: records of its current sightings copy} for the days the backup holds from the day before the
    window's first day on; have_backup: days with a current backup copy (default: vault's keys); checkpoint_t: the ledger's last committed
    pass. Returns rows of counts with a state, one per world and day of days (both worlds always)."""
    days = sorted(days)
    have_backup = set(vault) if have_backup is None else set(have_backup)
    vs, skipped = {}, {}
    for d, recs in vault.items():
        vs[d], skipped[d] = vault_sold(recs, salt, now, clean)
    covered_to = _bounds(max(have_backup))[1] if have_backup else 0     # arrivals up to the end of the newest saved day
    late_from = covered_to - AHEAD_HOURS * 3600 if covered_to else 0      # read from here on: its copy may not be saved yet
    fresh = _ok_t(checkpoint_t) and now - checkpoint_t <= LEDGER_STALE_HOURS * 3600
    ex = {(e.get("world"), e.get("day")): e for e in explained}
    rows = []
    for w in WORLDS:
        led, ldays = ledger_sold(root, w, set(days))
        ev = L.read(root, w) if os.path.isdir(os.path.join(root, w)) else []
        for day in days:
            v = {}
            for d in vs:
                if d >= _prev_day(day):
                    for k, a in vs[d].get((w, day), {}).items(): _keep_min(v, k, a)
            g = led.get(day, {})
            vo = [k for k in v if k not in g]
            lo_ = [k for k in g if k not in v]
            lo, hi = _bounds(day)
            day_ev = [e for e in ev if lo <= e["fs"] < hi]
            row = {"world": w, "day": day, "vault_sold_sightings": len(v), "ledger_sold_sightings": len(g),
                   "both": len(v) - len(vo), "vault_only": len(vo), "ledger_only": len(lo_),
                   "vault_only_pending": sum(1 for k in vo if fresh and v[k] > checkpoint_t),
                   "ledger_only_pending": sum(1 for k in lo_ if day != days[0] and late_from and g[k] >= late_from),
                   "vault_sold_listings": listings(v), "ledger_sold_listings": listings(g),
                   "ledger_sales_best": len(day_ev), "ledger_sales_min": sum(e["basis"] != "gap>24h" for e in day_ev),
                   "vault_rows_pump_rejects": skipped.get(day, 0),
                   "backup_day": day in have_backup, "ledger_day": day in ldays}
            row["state"], row["why"] = _judge(row, ex.get((w, day)), fresh, checkpoint_t, now)
            rows.append(row)
    return rows


def _judge(r, ex, fresh, checkpoint_t, now):
    if ex is not None:
        if (r["vault_only"], r["ledger_only"]) == (ex.get("vault_only", 0), ex.get("ledger_only", 0)) \
                and r["backup_day"] == ex.get("backup_day", True) and r["ledger_day"] == ex.get("ledger_day", True):
            return "explained", ex.get("why") or "explained"
        return "discrepancy", "counts differ from the explained exception (%s backup only / %s ledger only)" % (
            ex.get("vault_only", 0), ex.get("ledger_only", 0))
    if not r["backup_day"] and not r["ledger_day"]: return "discrepancy", "the day is missing from both the backup and the ledger"
    if not r["backup_day"]: return "discrepancy", "the backup has no copy of this day"
    if not r["ledger_day"]: return "discrepancy", "the ledger has no file for this day"
    if r["vault_sold_sightings"] == 0 and r["ledger_sold_sightings"] == 0:
        return "discrepancy", "no sold sighting on either side (unexpectedly empty)"
    vo = r["vault_only"] - r["vault_only_pending"]
    lo = r["ledger_only"] - r["ledger_only_pending"]
    if vo or lo:
        why = []
        if vo: why.append("%d sold sighting(s) in the backup only" % vo)
        if lo: why.append("%d in the ledger only" % lo)
        if vo and not fresh:
            why.append("ledger last committed %s" % ("never" if not _ok_t(checkpoint_t) else "%.1f h ago" % ((now - checkpoint_t) / 3600)))
        return "discrepancy", "; ".join(why)
    if r["vault_only_pending"] or r["ledger_only_pending"]:
        return "pending", "%d not yet read by the ledger, %d not yet in a saved backup day" % (r["vault_only_pending"], r["ledger_only_pending"])
    return "reconciled", ""


def overall(rows, problems):
    if problems or not rows: return "not_compared"
    return "reconciled" if all(r["state"] in OK_STATES for r in rows) else "discrepancy"


def run(root, n, now, salt, clean, get_file, current, open_copy, index_key, exceptions):
    """the whole comparison: (result, rows, problems, window, days before the ledger). Never raises for bad inputs."""
    rows, problems = [], []
    days, before = window(now, n, exceptions.get("ledger_start"))
    if not days: return "not_compared", rows, ["the window holds no finished day from the ledger's start"], days, before
    if not os.path.isdir(root): return "not_compared", rows, ["the ledger folder is missing"], days, before
    if not any(os.path.isdir(os.path.join(root, w)) for w in WORLDS):
        return "not_compared", rows, ["the ledger folder holds no world"], days, before
    try:
        raw = get_file(index_key)
    except Exception as e:
        return "not_compared", rows, ["the backup index could not be fetched (%s)" % type(e).__name__], days, before
    if raw is None: return "not_compared", rows, ["the backup index is missing"], days, before
    try:
        index = json.loads(raw)
        if not isinstance(index, dict): raise ValueError("not an object")
    except ValueError:
        return "not_compared", rows, ["the backup index is unreadable"], days, before
    today = L._day(now)
    vault = {}
    for d in sorted(x for x in index if isinstance(x, str) and x[:1].isdigit() and _prev_day(days[0]) <= x < today):
        cur = current(d, index.get(d))
        if not cur: continue
        try:
            blob = get_file(cur["key"])
            if blob is None: raise NotCompared("missing object")
            vault[d] = open_copy(d, blob, cur)[1]
        except Exception as e:
            problems.append("the backup copy of %s is unreadable (%s)" % (d, type(e).__name__))
    cp_t = None
    try:
        with open(os.path.join(root, "checkpoint.json")) as f: cp_t = json.load(f).get("t")
    except (OSError, ValueError, AttributeError):
        pass
    try:
        rows = compare(root, vault, salt, now, clean, days, set(vault), cp_t, exceptions.get("explained") or ())
    except NotCompared as e:
        problems.append(str(e))
    except Exception as e:
        problems.append("the comparison failed (%s)" % type(e).__name__)
    return overall(rows, problems), rows, problems, days, before


def report(result, rows, problems, days, before, start):
    """the job log lines (counts only) and a one-line summary"""
    lines = ["%s: not judged, before the ledger's first complete day (%s)" % (d, start) for d in before]
    for r in rows:
        lines.append(("%(world)s %(day)s: %(state)s. vault %(vault_sold_sightings)d sold sightings (%(vault_sold_listings)d "
                      "listings), ledger %(ledger_sold_sightings)d (%(ledger_sold_listings)d listings); both %(both)d, vault "
                      "only %(vault_only)d (%(vault_only_pending)d pending), ledger only %(ledger_only)d "
                      "(%(ledger_only_pending)d pending); ledger sales %(ledger_sales_best)d best / %(ledger_sales_min)d min" % r)
                     + (" [%s]" % r["why"] if r["why"] else ""))
    lines += ["NOT COMPARED: " + p for p in problems]
    bad = [r for r in rows if r["state"] not in OK_STATES]
    span = "%s to %s" % (days[0], days[-1]) if days else "no day"
    by = collections.Counter(r["state"] for r in rows)
    ok_parts = ["%d agree" % by["reconciled"]] + ["%d %s" % (by[k], k) for k in ("pending", "explained") if by[k]]
    summary = {"reconciled": "%s of %d world-days (%s)" % (", ".join(ok_parts), len(rows), span),
               "discrepancy": "%d of %d world-days disagree (%s): %s" % (len(bad), len(rows), span, "; ".join(
                   "%s %s %s" % (r["world"], r["day"], r["why"]) for r in bad)),
               "not_compared": "the comparison was not done (%s): %s" % (span, "; ".join(problems))}[result][:500]
    lines.append("ledger vs vault: %s: %s" % (result.upper().replace("_", " "), summary))
    return lines, summary


def main(argv=None):
    argv = list(sys.argv[1:] if argv is None else argv)
    if not argv: raise SystemExit(__doc__)
    root, n, out, status = argv[0], 3, None, None
    if "--days" in argv: n = int(argv[argv.index("--days") + 1])
    if "--json" in argv: out = argv[argv.index("--json") + 1]
    if "--status" in argv: status = argv[argv.index("--status") + 1]
    now = int(time.time())
    problems, rows, days, before, exceptions = [], [], [], [], {"ledger_start": None, "explained": []}
    try:
        exceptions = load_exceptions()
    except (OSError, ValueError):
        problems.append("compare-exceptions.json is unreadable")
    try:
        import scanvault, inbox
        from salesledger import hook
        salt = hook.derived_salt()
        if not salt: problems.append("INBOX_KEY is not set (the ledger's seller salt is derived from it)")
    except Exception as e:
        problems.append("the comparison tools could not load (%s)" % type(e).__name__)
    if problems:
        result = "not_compared"
    else:
        result, rows, more, days, before = run(root, n, now, salt, inbox.clean_row, scanvault.get_file, scanvault._current,
                                               scanvault.open_sightings, scanvault.PRE_SIGHT + "index.json", exceptions)
        problems += more
    lines, summary = report(result, rows, problems, days, before, exceptions.get("ledger_start"))
    for line in lines: print(line)
    if os.environ.get("GITHUB_ACTIONS") == "true":   # an annotation the watchdog reads (counts only)
        print("::%s title=Ledger vs backup::%s" % ("notice" if result == "reconciled" else "error", summary))
    if out:
        with open(out, "w") as f: json.dump(rows, f, indent=1)
    if status:
        with open(status, "w") as f:
            json.dump({"schema": SCHEMA, "at": now, "result": result, "exit": EXIT[result], "window": days,
                       "before_ledger": before, "problems": problems, "rows": rows}, f, indent=1)
    return EXIT[result]


if __name__ == "__main__":
    sys.exit(main())

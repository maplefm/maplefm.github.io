"""The sales ledger against the scan vault's sightings copy (Development Cycle 7, Stage B): before the ledger may
influence any price, every sold sighting the vault kept for a finished day should be in the ledger, and the ledger
should hold nothing the vault never saw.

    python3 tools/salesledger/compare.py LEDGER_DIR [--days N] [--json OUT]

Reads only: the ledger's day files (LEDGER_DIR, e.g. the archive's data/ledger) and the encrypted sightings copies in
R2 (needs INBOX_KEY; the ledger's seller salt is derived from it as the pump does). Writes nothing to either. Prints
counts only (public job log): no names, shops, items or prices.

What is compared, per world and UTC day (the day of the scanner's observation time):
  sold sightings  one listing (world, seller hash, item, price, bundle, side, exact stats) seen sold at one time.
                  The vault side applies the pump's own row cleaning (inbox.clean_row) and skips the rows it rejects,
                  so both sides speak of the same rows. Shop slot order (_o) is left out on both sides: old watchers
                  number repeats per post, which the vault copy cannot replay.
  sold listings   the distinct listings among them.
  ledger sales    sale events (best / min) whose first sold sighting falls on the day, from ledger.read().
  vault only      sold sightings the vault holds and the ledger lacks: the number that must be 0 (or explained)
  ledger only     sold sightings the ledger holds and the vault lacks (a vault outage day, or a day before sightings)
Only days both sides cover are judged: from the ledger's first day, finished days the vault has a current copy of.
"""
import datetime, json, os, sys, time, types

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.join(HERE, ".."))
sys.path.insert(0, HERE)
import ledger as L                                   # noqa: E402

WORLDS = ("Windia", "Zenith")


def _ok_t(t):
    return isinstance(t, int) and not isinstance(t, bool) and t > 0


def _skey(world, sk, i, p, q, k, x, t):
    return json.dumps([world, sk, i, p, q or 1, k or "", L._stats(x), t], sort_keys=True, separators=(",", ":"))


def vault_sold(recs, salt, now, clean):
    """{(world, day): set(sold sighting key)} of one sightings copy's sold rows that the pump would accept"""
    out, skipped = {}, 0
    for x in recs:
        r = x.get("r") or {}
        if "bad" in x or not r.get("so"): continue
        c = clean(dict(r), now)
        if not c or not c.get("i"): skipped += 1; continue
        t = c.get("t") if _ok_t(c.get("t")) else (x.get("arr") if _ok_t(x.get("arr")) else None)
        if t is None or t > now + 300: skipped += 1; continue
        world = c.get("w") if c.get("w") in WORLDS else "Windia"
        sk = L._norm(c.get("s"))
        sk = L._h(salt, "s", sk) if sk else None
        out.setdefault((world, L._day(t)), set()).add(_skey(world, sk, c["i"], c.get("p"), c.get("q", 1), c.get("k"), c.get("x"), t))
    return out, skipped


def ledger_sold(root, world, days):
    """{day: set(sold sighting key)} from the ledger's day files (late sightings land in a later file: all files read)"""
    d, out = os.path.join(root, world), {}
    if not os.path.isdir(d): return out
    for day in L._days(d):
        for line in L._day_lines(d, day):
            rec = json.loads(line)
            if rec.get("r") != "obs" or not rec.get("s"): continue
            for t, _src in rec["s"]:
                td = L._day(t)
                if td in days:
                    out.setdefault(td, set()).add(_skey(world, rec.get("sk"), rec.get("i"), rec.get("p"), rec.get("q"), rec.get("k"), rec.get("x"), t))
    return out


def ledger_days(root):
    days = set()
    for w in WORLDS:
        if os.path.isdir(os.path.join(root, w)): days |= set(L._days(os.path.join(root, w)))
    return days


def listings(keys):
    return len({k.rsplit(",", 1)[0] for k in keys})


def compare(root, vault, salt, now, clean, days):
    """vault: {day: records of its current sightings copy}. Returns rows of counts, one per (world, day)."""
    rows, vs, skipped = [], {}, {}
    for d, recs in vault.items():
        vs[d], skipped[d] = vault_sold(recs, salt, now, clean)
    for w in WORLDS:
        led = ledger_sold(root, w, set(days))
        ev = L.read(root, w)
        for day in sorted(days):
            # a vault copy holds the rows posted on its day; a sighting observed near midnight can sit in the next copy
            v = set().union(*(vs[d].get((w, day), set()) for d in (day, L._next_day(day)) if d in vs))
            g = led.get(day, set())
            lo, hi = _bounds(day)
            day_ev = [e for e in ev if lo <= e["fs"] < hi]
            rows.append({"world": w, "day": day, "vault_sold_sightings": len(v), "ledger_sold_sightings": len(g),
                         "both": len(v & g), "vault_only": len(v - g), "ledger_only": len(g - v),
                         "vault_sold_listings": listings(v), "ledger_sold_listings": listings(g),
                         "ledger_sales_best": len(day_ev), "ledger_sales_min": sum(e["basis"] != "gap>24h" for e in day_ev),
                         "vault_rows_pump_rejects": skipped.get(day, 0)})
    return rows


def _bounds(day):
    d = datetime.datetime.fromisoformat(day).replace(tzinfo=datetime.timezone.utc)
    return int(d.timestamp()), int(d.timestamp()) + 86400


def main(argv=None):
    argv = list(sys.argv[1:] if argv is None else argv)
    if not argv: raise SystemExit(__doc__)
    root, n, out = argv[0], 3, None
    if "--days" in argv: n = int(argv[argv.index("--days") + 1])
    if "--json" in argv: out = argv[argv.index("--json") + 1]
    import scanvault, inbox
    from salesledger import hook
    salt = hook.derived_salt()
    if not salt: raise SystemExit("compare: INBOX_KEY is not set (the ledger's seller salt is derived from it)")
    now = int(time.time())
    have = ledger_days(root)
    if not have: print("ledger vs vault: the ledger holds no days yet"); return 0
    raw = scanvault.get_file(scanvault.PRE_SIGHT + "index.json")
    index = json.loads(raw) if raw else {}
    today = L._day(now)
    days = sorted(d for d, e in index.items() if e.get("sha1") and d >= min(have) and d < today)[-n:]
    if not days: print("ledger vs vault: no finished day both hold yet (ledger from %s)" % min(have)); return 0
    vault = {}
    for d in set(days) | {L._next_day(d) for d in days}:
        cur = scanvault._current(d, index.get(d))
        if not cur: vault[d] = []; continue
        vault[d] = scanvault.open_sightings(d, scanvault.get_file(cur["key"]), cur)[1]
    rows = compare(root, vault, salt, now, inbox.clean_row, days)
    for r in rows:
        print("%(world)s %(day)s: vault %(vault_sold_sightings)d sold sightings (%(vault_sold_listings)d listings), ledger "
              "%(ledger_sold_sightings)d (%(ledger_sold_listings)d listings); both %(both)d, vault only %(vault_only)d, "
              "ledger only %(ledger_only)d; ledger sales %(ledger_sales_best)d best / %(ledger_sales_min)d min" % r)
    gap = sum(r["vault_only"] for r in rows)
    print("ledger vs vault: %d day(s), %d sold sighting(s) in the vault but not the ledger" % (len(days), gap))
    if out:
        with open(out, "w") as f: json.dump(rows, f, indent=1)
    return 1 if gap else 0


if __name__ == "__main__":
    sys.exit(main())

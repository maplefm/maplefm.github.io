"""Windia-only exact-stat values for the board: the summary rows' "ex" field (Development Cycle 8, owner R6/R17).

INACTIVE. Nothing in the pump calls this, and tools/vault.py does not publish "ex": the release is the owner's yes
(Stage D) after PR 979, findings L and M and the checks named in the release candidate's PR.

    python3 tools/equipprice/exbuild.py --ledger DIR --itemdb data/itemdb.json --registry data/equip-registry.json \
        --registry-code tools/gamedata/equip_registry.py [--summary IN.json --out OUT.json] [--ex-out EX.json]
        [--require-reconciled STATUS.json] [--world Windia]

What it does:
  1. Reads the sales ledger's Windia sale events of the last 14 days (ledger.read, count "min": an event that may be
     one long resend or two sales is left out, never counted twice). Only sales: asks, cheapest asks, sellers and
     anything inside the members' head start never enter (public.py's rules).
  2. Prices them with the exact-stat engine and thread 04's registry, and makes the public copy (equipprice.public/2).
  3. Gives each item two fields of its own, because a summary row's "ex" travels without its file:
       w   "Windia" (the only world this builds; the card ignores "ex" with any other w)
       at  the build time, Unix seconds (the card ignores "ex" older than 6 hours: thread 01's card rule)
  4. Either puts it on the summary rows of those items as rows[i].ex (rows of other items, and every other field, are
     left exactly as they were), or (--file-out, the form PR 979's card reads first) writes one separate file:
       {"sv": 2, "w": "Windia", "at": <build time>, "rv": "<registry classifier_version>", "items": {"<item>": <item>}}
     published beside summary-public.json as live/data/equip-ex-windia.json. The card fetches it on the first Windia
     equipment card only; a missing, stale (> 6 h), wrong-world or broken file means today's table for every item.

Windia only: Zenith keeps its existing pricing method. build_ex refuses any world but Windia, and attach() leaves a
summary of any other world untouched.

Safe fallback: safe_attach() returns the summary unchanged (and says why, counts only) when anything fails: the ledger,
the registry, the engine, a reconciliation that is not "reconciled" or is older than RECONCILED_MAX_AGE_H. The board then
shows today's prices, because a row without "ex" is today's row. safe_write_file() writes nothing on any failure (an
earlier file, if any, is left as it was and goes stale after 6 hours on the card), and replaces the file in one step
(a temporary file, then a rename), so a half-written file is never published.
"""
import argparse, copy, json, os, sys, time

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
sys.path.insert(0, os.path.join(HERE, ".."))
import engine, public                                 # noqa: E402

WORLD = "Windia"
RECONCILED_MAX_AGE_H = 36          # the ledger-vs-backup check runs nightly (GitHub can start it hours late)


class NotBuilt(Exception):
    """the exact-stat values were not built; the summary stays as it is"""


def check_reconciled(status_path, now, max_age_h=RECONCILED_MAX_AGE_H):
    """the ledger feeding the values must match the backup: the latest ledger-vs-backup status (compare.py --status)
    must say reconciled and be recent. Raises NotBuilt otherwise."""
    try:
        with open(status_path) as f: st = json.load(f)
    except (OSError, ValueError) as e:
        raise NotBuilt("no readable ledger-vs-backup status (%s)" % type(e).__name__)
    if st.get("schema") != "ledger-compare/2": raise NotBuilt("ledger-vs-backup status of an unknown schema")
    if st.get("result") != "reconciled": raise NotBuilt("ledger and backup are not reconciled (%s)" % st.get("result"))
    at = st.get("at")
    if not isinstance(at, int) or now - at > max_age_h * 3600: raise NotBuilt("the ledger-vs-backup status is older than %d h" % max_age_h)
    if not any(r.get("world") == WORLD for r in st.get("rows") or []): raise NotBuilt("the status has no Windia day")
    return st


def build_ex(ledger_root, itemdb, registry, now, world=WORLD, window_d=engine.WINDOW_D):
    """{item name: ex} for Windia, and the public document it came from"""
    if world != WORLD: raise ValueError("exact-stat values are released for Windia only (owner decision R6/R17)")
    if registry is None: raise NotBuilt("the registry is required (its version keys are the card's)")
    import importlib
    L = importlib.import_module("salesledger.ledger")
    if not os.path.isdir(os.path.join(ledger_root, world)): raise NotBuilt("the ledger has no Windia folder")
    rows = L.read(ledger_root, world, since=now - window_d * 86400, count="min")
    doc = public.public_build(rows, itemdb, world, now, window_d, registry)
    ex = {name: dict(it, w=world, at=int(now)) for name, it in doc["items"].items()}
    return ex, doc


def attach(summary, ex, world=WORLD):
    """a copy of the summary with rows[i].ex set for the items in ex; any other world: an unchanged copy"""
    out = copy.deepcopy(summary)
    if world != WORLD or not isinstance(out, dict): return out
    for r in out.get("rows") or []:
        if isinstance(r, dict) and r.get("item") in ex: r["ex"] = ex[r["item"]]
    return out


def safe_attach(summary, make_ex, world=WORLD, log=print):
    """attach(summary, make_ex()) or, if anything fails, the summary unchanged. make_ex: () -> {item: ex}"""
    if world != WORLD:
        return summary
    try:
        ex = make_ex()
        out = attach(summary, ex, world)
        n = sum(1 for r in out.get("rows") or [] if isinstance(r, dict) and "ex" in r)
        log("exact-stat values: %d Windia items priced, %d summary rows carry them" % (len(ex), n))
        return out
    except Exception as e:                                # NotBuilt, the ledger, the registry, the engine: all the same
        why = str(e) if isinstance(e, NotBuilt) else type(e).__name__
        log("exact-stat values: not built (%s); the board keeps today's prices" % why)
        return summary


FILE_SV = 2


def ex_file(ex, now, rv, world=WORLD):
    """the separate file PR 979's card reads: header (sv, w, at, rv) and the items"""
    if world != WORLD: raise ValueError("the separate exact-stat file is Windia only (owner decision R6/R17)")
    if not rv: raise NotBuilt("no registry version to stamp the file with")
    return {"sv": FILE_SV, "w": world, "at": int(now), "rv": rv, "items": ex}


def safe_write_file(path, make_file, world=WORLD, log=print):
    """write make_file() to path in one step, or nothing at all if anything fails. True when written."""
    if world != WORLD:
        return False
    tmp = path + ".tmp"
    try:
        doc = make_file()
        with open(tmp, "w") as f: json.dump(doc, f, separators=(",", ":"))
        os.replace(tmp, path)
        log("exact-stat values: %d Windia items written to the separate file" % len(doc["items"]))
        return True
    except Exception as e:
        try: os.remove(tmp)
        except OSError: pass
        why = str(e) if isinstance(e, NotBuilt) else type(e).__name__
        log("exact-stat values: file not written (%s); the board keeps today's prices" % why)
        return False


def main(argv=None):
    ap = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    ap.add_argument("--ledger", required=True)
    ap.add_argument("--itemdb", required=True)
    ap.add_argument("--registry", required=True)
    ap.add_argument("--registry-code", required=True)
    ap.add_argument("--world", default=WORLD)
    ap.add_argument("--summary"); ap.add_argument("--out"); ap.add_argument("--ex-out"); ap.add_argument("--file-out")
    ap.add_argument("--require-reconciled")
    ap.add_argument("--now", type=int)
    a = ap.parse_args(argv)
    now = a.now or int(time.time())

    built = {}

    def make():
        if a.require_reconciled: check_reconciled(a.require_reconciled, now)
        reg = engine.Registry(a.registry, a.registry_code)
        ex, _ = build_ex(a.ledger, engine.load_itemdb(a.itemdb), reg, now, a.world)
        built["rv"] = reg.version
        if a.ex_out:
            with open(a.ex_out, "w") as f: json.dump(ex, f, separators=(",", ":"))
        return ex

    if a.file_out:
        return 0 if safe_write_file(a.file_out, lambda: ex_file(make(), now, built.get("rv"), a.world), a.world) else 1

    if a.summary:
        with open(a.summary) as f: summary = json.load(f)
        out = safe_attach(summary, make, a.world)
        with open(a.out or a.summary, "w") as f: json.dump(out, f, separators=(",", ":"))
        return 0
    try:
        make(); return 0
    except Exception as e:
        print("exact-stat values: not built (%s)" % (e if isinstance(e, (NotBuilt, ValueError)) else type(e).__name__))
        return 1


if __name__ == "__main__":
    sys.exit(main())

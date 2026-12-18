"""Pay settings in two parts (Dec 18 2026, payout privacy):

1. data/pay.json in this public repository: rules only (rates, caps, budget, dates, crew and Ko-fi settings). Nothing in
   it names or points at a person or a scanner.
2. pay-people.json in the private archive's data folder: everything about particular people or scanners (who is paid
   by hand, which scanner tags are one person, which tags are never paid, the rollover hold list).

load(data_dir) returns one dict shaped like the old single pay.json, so callers keep reading the same keys.
Where the private file is found, in this order:
  1. the PAY_PEOPLE environment variable, if set;
  2. <data_dir>/pay-people.json (the pump runs in the archive checkout, so its data folder is the private one);
  3. data/pay-people.json under the current directory.
A pay-people.json is never read from this repository's own data folder: that folder is public.
Until the private file exists (before the migration), the old person fields in data/pay.json are used unchanged.
"""
import json, os

HERE = os.path.dirname(os.path.abspath(__file__))
PUBLIC_DATA = os.path.realpath(os.path.join(HERE, "..", "data"))
PUBLIC_PAY = os.path.join(PUBLIC_DATA, "pay.json")
# keys that name or point at a person or a scanner; they belong only in the private file
PERSON_KEYS = ("direct_pay", "same_person", "rank_as", "unpaid_tags", "off_ladder_names")
PRIVATE_NAME = "pay-people.json"


def _load(path, default):
    try:
        with open(path, encoding="utf-8") as f:
            return json.load(f)
    except Exception:
        return default


def private_path(data_dir=None):
    """The private file to read, or None. Never a path inside this public repository's data folder."""
    cands = []
    if os.environ.get("PAY_PEOPLE"): cands.append(os.environ["PAY_PEOPLE"])
    if data_dir: cands.append(os.path.join(data_dir, PRIVATE_NAME))
    cands.append(os.path.join(os.getcwd(), "data", PRIVATE_NAME))
    for p in cands:
        rp = os.path.realpath(p)
        if os.path.dirname(rp) == PUBLIC_DATA: continue
        if os.path.isfile(rp): return rp
    return None


def load(data_dir=None, public_path=None):
    pay = _load(public_path or PUBLIC_PAY, {}) or {}
    pp = private_path(data_dir)
    if not pp:
        pay["_people_source"] = "public-legacy" if any(k in pay for k in PERSON_KEYS) else "none"
        return pay
    priv = _load(pp, {}) or {}
    for k in PERSON_KEYS:
        if k in priv: pay[k] = priv[k]
    if "rollover_hold" in priv:
        ro = dict(pay.get("rollover") or {}); ro["hold"] = list(priv["rollover_hold"] or []); pay["rollover"] = ro
    pay["_people_source"] = "private"
    return pay


def payouts_path(data_dir=None):
    """Where the payout record is: the private archive's data/payouts.json; the public copy only before the migration."""
    cands = []
    if os.environ.get("PAYOUTS_JSON"): cands.append(os.environ["PAYOUTS_JSON"])
    if data_dir: cands.append(os.path.join(data_dir, "payouts.json"))
    for p in cands:
        rp = os.path.realpath(p)
        if os.path.dirname(rp) == PUBLIC_DATA: continue
        if os.path.isfile(rp): return rp
    # once the archive holds the private pay settings the migration has run: the old public copy is stale from then on
    # and is never read again, even while it is still in the repository (a missing private record stops credits.py)
    if data_dir and private_path(data_dir): return None
    legacy = os.path.join(PUBLIC_DATA, "payouts.json")
    return legacy if os.path.isfile(legacy) else None


def split(pay):
    """(public rules, private people) from one old-style pay.json, for the migration (tools/paymigrate.py)."""
    pub = {k: v for k, v in pay.items() if k not in PERSON_KEYS and not k.startswith("_")}
    priv = {k: pay[k] for k in PERSON_KEYS if k in pay}
    ro = dict(pub.get("rollover") or {})
    if "hold" in ro:
        priv["rollover_hold"] = ro.pop("hold")
        pub["rollover"] = ro
    return pub, priv

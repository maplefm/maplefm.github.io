"""One-time move of person-level pay data out of the public repository (Dec 18 2026, payout privacy).

  python3 tools/paymigrate.py <PUBLIC_REPO_DIR> <ARCHIVE_DATA_DIR> [--apply]

Reads <PUBLIC_REPO_DIR>/data/pay.json and <PUBLIC_REPO_DIR>/data/payouts.json and, with --apply:
  1. writes <ARCHIVE_DATA_DIR>/pay-people.json: the person fields of pay.json (tools/payconfig.py PERSON_KEYS, and the
     rollover hold list as "rollover_hold");
  2. writes <ARCHIVE_DATA_DIR>/payouts.json: the payout record (refuses if one is already there and differs);
  3. rewrites <PUBLIC_REPO_DIR>/data/pay.json with rules only, and deletes <PUBLIC_REPO_DIR>/data/payouts.json.
Without --apply it only checks and prints counts. It never prints a name or an amount.

Running it on the real files is a production data change: the owner's approval for that step first, and the order in
the migration plan (server reads the private files before the public ones go). Git history keeps the old public copies.
"""
import json, os, sys
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__))); import quietlog; quietlog.install()   # public job logs: no exception messages
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__))); import payconfig


def main(argv):
    if len(argv) < 3: sys.exit(__doc__)
    pub_dir, arch, apply = argv[1], argv[2], "--apply" in argv
    if os.path.realpath(arch) == os.path.realpath(os.path.join(pub_dir, "data")):
        sys.exit("refused: the archive data folder can't be the public repository's data folder")
    pay_p, po_p = os.path.join(pub_dir, "data", "pay.json"), os.path.join(pub_dir, "data", "payouts.json")
    pay = json.load(open(pay_p, encoding="utf-8"))
    pub, priv = payconfig.split(pay)
    po = json.load(open(po_p, encoding="utf-8")) if os.path.exists(po_p) else None
    print("pay.json: %d rule keys stay public, %d person keys move private" % (len(pub), len(priv)))
    print("payouts.json: %s" % ("absent" if po is None else "%d people, %d records move private" % (len(po), sum(len(v) for v in po.values()))))
    a_pp, a_po = os.path.join(arch, payconfig.PRIVATE_NAME), os.path.join(arch, "payouts.json")
    if po is not None and os.path.exists(a_po) and json.load(open(a_po, encoding="utf-8")) != po:
        sys.exit("refused: the archive already has a different payouts.json; merge by hand")
    if not apply:
        print("dry run: nothing written"); return 0
    os.makedirs(arch, exist_ok=True)
    old = json.load(open(a_pp, encoding="utf-8")) if os.path.exists(a_pp) else {}
    old.update(priv)
    json.dump(old, open(a_pp, "w", encoding="utf-8"), indent=1, ensure_ascii=False)
    if po is not None: json.dump(po, open(a_po, "w", encoding="utf-8"), indent=1, ensure_ascii=False)
    # the merged view must be the same as before, so payday and the ranks see no change
    before = {k: v for k, v in pay.items() if not k.startswith("_")}
    json.dump(pub, open(pay_p, "w", encoding="utf-8"), indent=1, ensure_ascii=False)
    after = payconfig.load(arch, pay_p); after = {k: v for k, v in after.items() if not k.startswith("_")}
    if after != before:
        json.dump(before, open(pay_p, "w", encoding="utf-8"), indent=1, ensure_ascii=False)
        sys.exit("refused: the merged settings differ from the original; public pay.json put back")
    if po is not None: os.remove(po_p)
    print("applied: merged settings identical to the original")
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv))

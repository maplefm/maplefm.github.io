"""Payday for people paid by hand (pay.json direct_pay): record what each is owed as paid, outside PayPal.
   python3 tools/markpaid.py <credits.json> <ARCHIVE_DATA_DIR> [YYYY-MM-DD]
   -> adds {"date", "amount", "via": "direct"} to <ARCHIVE_DATA_DIR>/payouts.json

Dec 18 2026 (payout privacy): the payout record lives only in the private archive's data folder. This tool refuses to
write it into this public repository, and prints counts, never a name or an amount.
This is a record of the owner's own step; it is run only by the owner or on his say for that payday."""
import json, sys, os, datetime
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__))); import quietlog; quietlog.install()   # public job logs: no exception messages
HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE); import payconfig

if len(sys.argv) < 3:
    sys.exit("usage: markpaid.py <credits.json> <ARCHIVE_DATA_DIR> [YYYY-MM-DD]")
data_dir = sys.argv[2]
if os.path.realpath(data_dir) == payconfig.PUBLIC_DATA:
    sys.exit("refused: the payout record never goes into the public repository's data folder")
pay = payconfig.load(data_dir)
direct = {str(x).lower() for x in pay.get("direct_pay") or []}
bal = json.load(open(sys.argv[1])).get("balances") or []
day = sys.argv[3] if len(sys.argv) > 3 else datetime.date.today().isoformat()
path = os.path.join(data_dir, "payouts.json")
po = json.load(open(path)) if os.path.exists(path) else {}
n = 0
for b in bal:
    if str(b.get("name", "")).lower() in direct and float(b.get("owed") or 0) > 0:
        po.setdefault(b["name"], []).append({"date": day, "amount": round(float(b["owed"]), 2), "via": "direct"})
        n += 1
json.dump(po, open(path, "w"), indent=1)
print("marked", n, "payout(s) as paid by hand")

"""Finding G (independent review): one synthetic scanner, four pump passes, the real tools/inbox.py driving the hook.

  pass 1: sale A arrives at T
  pass 2: a distinct sale B arrives at T (same second as A, another upload)
  pass 3: an unseen sale C arrives at T-1 (a delayed upload)
  pass 4: sale D arrives at T+1
Each pass reads everything the Worker still holds (as the pump does). Expected: A, B, C and D recorded once each.
Synthetic data only (made-up scanner id, made-up sellers); prints counts and letters, never row contents.

  python3 tools/salesledger/tests/findingG_repro.py
"""
import base64, contextlib, datetime, io, json, os, shutil, sys, tempfile, time, zlib
HERE = os.path.dirname(os.path.abspath(__file__))
TOOLS = os.path.dirname(os.path.dirname(HERE))
sys.path.insert(0, TOOLS)

SID = "0123456789abcdef"                       # synthetic scanner install id
NOW = int(time.time())
T = NOW - 3600                                 # arrival second of A and B


def iso(t): return datetime.datetime.fromtimestamp(t, datetime.timezone.utc).isoformat().replace("+00:00", "Z")


def post(letter, arr, seq):
    """one single-part v2 upload holding one sold row of a made-up seller"""
    t = arr - 60
    docs = [{"src": "watcher-shop", "at": iso(t).replace("Z", "+00:00"),
             "rows": [{"s": "SynthSeller" + letter, "i": "Work Gloves", "p": 1_000_000 + ord(letter), "q": 1, "t": t, "so": True, "_o": 0}]}]
    z = base64.b64encode(zlib.compress(json.dumps(docs).encode())).decode()
    return [iso(arr), json.dumps({"v": 2, "id": SID, "seq": seq, "k": 0, "n": 1, "z": z})]


def main():
    root = tempfile.mkdtemp(prefix="findingG-")
    os.environ["SALES_LEDGER_DIR"], os.environ["SALES_LEDGER_SALT"] = root, "synthetic-salt"
    os.environ.pop("SALES_LEDGER_CACHE", None)
    import inbox
    from salesledger import ledger
    inbox.INBOX_KEY = ""
    A, B, C, D = post("A", T, T * 1000 + 1), post("B", T, T * 1000 + 2), post("C", T - 1, (T - 1) * 1000 + 5), post("D", T + 1, (T + 1) * 1000)
    held, state, lines = [], {"ids": {}, "slots0_cleaned": 1}, []
    for n, (new, what) in enumerate([(A, "A at T"), (B, "B at T"), (C, "C at T-1"), (D, "D at T+1")], 1):
        held.append(new)
        buf = io.StringIO()
        with contextlib.redirect_stdout(buf):
            state = inbox.merge(state, list(held), set())
        log = [l for l in buf.getvalue().splitlines() if l.startswith("sales ledger")]
        got = sorted(e["p"] - 1_000_000 for e in ledger.read(root, "Windia"))
        lines.append("pass %d (Worker holds %d uploads, new: %s): hook says %r; ledger holds sales %s" % (
            n, len(held), what, log[-1] if log else None, "".join(chr(c) for c in got) or "-"))
    got = "".join(chr(e["p"] - 1_000_000) for e in sorted(ledger.read(root, "Windia"), key=lambda e: e["p"]))
    print("\n".join(lines))
    print("recorded:", got or "-", "| expected: ABCD |", "OK" if got == "ABCD" else "FINDING G REPRODUCED: missing " + "".join(c for c in "ABCD" if c not in got))
    shutil.rmtree(root)
    return 0 if got == "ABCD" else 1


if __name__ == "__main__":
    sys.exit(main())

"""A made-up scan through the site's real front door, each hour, for every tool and world.

Days can pass with no player scanning, so silence can't tell "nobody scanned" from "scans don't arrive". This sends what FM
Watcher sends (same address, form, signing and packing, in two parts) once per tool and world, and tools/inbox.py looks for
it among the stored uploads. One that doesn't come out again, or comes out in the wrong world, is an alarm in
tools/scanwatch.py, whoever is or isn't scanning.

It can never become a price: its scanner is scanstages.TEST_ID, which inbox.py stops before anything is kept and the server's
block list names too; it is sent in two parts, which the server's fast lane never takes; and the item is not one the game has.

  python3 tools/scantest.py RECORD.json [VERSION.json]     sends when SCAN_TEST=1, between the two times in
                                                         tools/scanwatch.on, and when the last one is EVERY old

RECORD.json (private archive): the last tests sent: number, tool, world, when, and the server's answer. Always exits 0."""
import base64, hashlib, hmac, json, os, secrets, sys, time, urllib.error, urllib.parse, urllib.request, zlib
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from scanstages import TEST_ID, running

URL, FIELD, EVERY, AGAIN, KEEP = "https://api.maplefm.gg/inbox", "m", 3300, 240, 86400
WORLDS, TOOLS = ("Windia", "Zenith"), ("watcher", "browser")


def upload(number, world, version, now):
    """The two form bodies of one test scan."""
    r = {"s": "test-" + number, "i": "Club FM test item", "p": 1, "q": 1, "r": "FM1", "c": 1, "t": int(now), "_o": 0}
    if world != "Windia": r["w"] = world
    at = time.strftime("%Y-%m-%dT%H:%M:%S+00:00", time.gmtime(now))
    z = base64.b64encode(zlib.compress(json.dumps([{"at": at, "src": "watcher-shop", "rows": [r]}], separators=(",", ":")).encode(), 9)).decode()
    key, seq, cut = secrets.token_hex(32), int(now * 1000), len(z) // 2
    out = []
    for k, part in enumerate((z[:cut], z[cut:])):
        sig = hmac.new(bytes.fromhex(key), ("%s|%s|%s|%s|%s" % (TEST_ID, seq, k, 2, part)).encode(), "sha256").hexdigest()
        m = {"v": 3, "id": TEST_ID, "nm": "", "ign": "", "ver": version, "fp": [0, 0], "seq": seq, "k": k, "n": 2, "z": part, "sig": sig, "reg": key}
        out.append(urllib.parse.urlencode({FIELD: json.dumps(m, separators=(",", ":"))}).encode())
    return out


def post(url, body, version):
    """The server's status code, 0 when it can't be reached."""
    try:
        with urllib.request.urlopen(urllib.request.Request(url, data=body, headers={"User-Agent": "fm-watcher/" + version}), timeout=15) as r:
            return r.status if json.loads(r.read().decode()).get("ok") is True else -1
    except urllib.error.HTTPError as e: return e.code
    except Exception: return 0


def wait(mine):
    """How long after its newest test one tool and world is due again: an hour, but the next pass when that one failed, so one
    that was lost on its way isn't taken for a closed door. After three failures in a row it is hourly again."""
    failed = 0
    for x in sorted(mine, key=lambda x: -x["t"]):
        if x["code"] == 200: break
        failed += 1
    return AGAIN if failed in (1, 2) else EVERY


def run(record, version, now=None, send=post, url=URL):
    now = now or time.time()
    sent = [x for x in record if isinstance(x, dict) and now - x.get("t", 0) < KEEP]
    for i, (t, w) in enumerate((t, w) for t in TOOLS for w in WORLDS):
        mine = [x for x in sent if x.get("tool") == t and x.get("world") == w]
        if mine and now - max(x["t"] for x in mine) < wait(mine): continue
        number, code = secrets.token_hex(8), 0          # read back by scanner and upload number, so each needs a number of its own
        for body in upload(number, w, version, now + i / 100):
            code = send(url + ("?via=browser" if t == "browser" else ""), body, version)
            if code != 200: break
        sent.append({"n": number, "tool": t, "world": w, "t": int(now), "code": code})
    return sent


def main(a):
    if os.environ.get("SCAN_TEST") != "1": return print("scan test: off")
    try: rec = json.load(open(a[0], encoding="utf-8"))
    except Exception: rec = []
    try: ver = str(json.load(open(a[1], encoding="utf-8"))["version"])
    except Exception: ver = "0"
    out = run(rec if isinstance(rec, list) else [], ver)
    json.dump(out, open(a[0] + ".tmp", "w", encoding="utf-8"), separators=(",", ":")); os.replace(a[0] + ".tmp", a[0])
    print("scan test: done")        # no counts: job logs are public, the record isn't


if __name__ == "__main__":
    try: main(sys.argv[1:]) if running(time.time()) else print("scan test: off")
    except Exception as e: print("scan test: could not run (%s)" % type(e).__name__)

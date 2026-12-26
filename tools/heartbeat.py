"""Signals to a monitor outside GitHub, Cloudflare and Discord (Healthchecks.io, free plan; owner's yes Dec 22 2026).

A signal says "this was done, saved and checked", never "this started". When signals stop, the monitor e-mails the owner by
itself, so it also works when everything here is down. Three answers per check:
  good      the result is there, fresh and right: success is sent
  bad       it was checked and is wrong: a failure is sent, the e-mail goes out at once
  unknown   it could not be checked: NOTHING is sent. Going quiet is the alarm; an unknown is never called fine

  python3 tools/heartbeat.py watchdog data/watchdog.json PUBLISHED.json     after the watchdog: itself and the groups in GROUPS
  python3 tools/heartbeat.py pump PUBLIC_DATA ARCHIVE_DATA SAVED(0|1)       after a price update: prices and scans, per world
  python3 tools/heartbeat.py vault SAVE_RESULT STREAMS_RESULT NEWEST_DAY    after the nightly scan backup

HC_PING_KEY is the monitoring project's ping key. Without it nothing is sent, and the log says so. It goes to hc-ping.com
only and is never printed. The checks themselves are made by tools/heartbeat_setup.py. Always exits 0: watching must never
break what it watches."""
import datetime, json, os, re, sys, time, urllib.error, urllib.request

HOST = "https://hc-ping.com"
# the watchdog's own checks (their exact names) behind each outside check. One that is missing makes the group unknown.
GROUPS = {
    "site": ["Price board", "Item page", "Price data", "Server-built board", "!price (api.maplefm.gg)", "Board on a phone", "Board on a desktop"],
    "jobs": ["Jobs still failing", "Jobs on schedule"],
    "account-backups": ["Accounts backup"],
    "archive": ["Private archive"],
    "discord": ["Discord feeds"],
}
# every outside check: how often a signal is due, and how much longer before the e-mail (seconds). Longest gaps seen: board
# 15 min (Dec 15 to 22), watchdog 4.6 h. The groups wait longer than the watchdog, so its stopping is one e-mail, not six.
H = 3600
CHECKS = {
    "watchdog": (H, 5 * H, "The hourly health check ran and its result is online"),
    "prices-windia": (H // 4, 3 * H // 4, "Windia prices are online and under 30 minutes old"),
    "prices-zenith": (H // 4, 3 * H // 4, "Zenith prices are online and under 2 hours old"),
    "scans-windia": (H, 2 * H, "The main scan feed sent Windia shops in the last 3 hours"),
    "scans-zenith": (H, 2 * H, "The main scan feed sent Zenith shops in the last 3 hours"),
    "site": (H, 12 * H, "The board, item pages, !price and the server's board work in a real browser"),
    "jobs": (H, 12 * H, "The daily and weekly jobs ran on time and none keeps failing"),
    "account-backups": (H, 12 * H, "The newest copy of players' accounts is recent and intact"),
    "archive": (H, 12 * H, "The private archive takes saves and its access key is good for 30 days or more"),
    "discord": (H, 12 * H, "Discord feeds and roles report no error"),
    "vault": (24 * H, 14 * H, "Last night's copy of every scan and stream was saved and read back"),
}
# the scan feed: from Nov 28 to Dec 22 it was silent for over 3 hours 9 times in Windia and 10 in Zenith, and each of those
# lasted 4 to 73 hours: real stops, no nightly pause. The owner's DM (watchdog, "Zenith listings") comes after 2 hours
# Zenith's prices are only worked out again when Zenith shops come in, or about every 90 minutes: over 30 minutes is normal there
MIN_ROWS, PRICE_MIN, SCAN_MIN = 100, {"windia": 30, "zenith": 120}, 180
# what each job may spend on a monitor that doesn't answer: (tries, seconds each). The pump asks again 10 minutes later anyway
PATIENCE = {"pump": (1, 4)}


def load(p): return json.load(open(p, encoding="utf-8"))


def watchdog(mine, published, now):
    """{check: (True | False | None, note)} from this run's status file and the copy the site now serves"""
    try: w = load(mine); at = w["at"]; seen = {c["name"]: c for c in w["checks"]}
    except Exception: return {}
    if not -300 < now - at < 1200: return {}                       # not this run's file: says nothing about now
    try: pub = load(published)["at"]
    except Exception: return {}                                     # can't tell whether a later run has already reported
    if pub > at: return {}
    out = {"watchdog": (now - pub < 5400, "%d checks, online copy %d minutes old" % (len(seen), (now - pub) / 60))}
    for g, names in GROUPS.items():
        bad = [n for n in names if n in seen and seen[n].get("ok") is not True]
        if bad: out[g] = (False, "; ".join("%s: %s" % (n, str(seen[n].get("detail"))[:200]) for n in bad))
        elif any(n not in seen for n in names): out[g] = (None, "not checked: " + ", ".join(n for n in names if n not in seen))
        else: out[g] = (True, "%d of %d fine" % (len(names), len(names)))
    # green while part of it could not be read (tools/archivewatch.py) is not yet a proof
    if out["archive"][0] and not now - (w.get("archive_read") or 0) < 1200: out["archive"] = (None, "not fully read this time")
    return out


def pump(public, archive, saved, now):
    out = {}
    try: src = load(os.path.join(archive, "source-watch.json")); src = src if -300 < now - src["at"] < 5400 else None
    except Exception: src = None
    for world, name in (("windia", "summary-public.json"), ("zenith", "summary-zenith-public.json")):
        try:
            s = load(os.path.join(public, name)); age = (now - s["at"] / 1000) / 60; rows = len(s["rows"])
            good = saved and rows >= MIN_ROWS and -5 < age <= PRICE_MIN[world]
            out["prices-" + world] = (good, "%d items, %d minutes old%s" % (rows, age, "" if saved else ", not saved online"))
        except Exception: out["prices-" + world] = (False, "the price file can't be read")
        try: last = src["worlds"][world.capitalize()]["partner_last_min"]
        except Exception: out["scans-" + world] = (None, "no fresh report on the scan feeds"); continue
        last = None if last is None else last + (now - src["at"]) / 60
        out["scans-" + world] = (last is not None and last <= SCAN_MIN, "newest shop %s" % ("over a week ago" if last is None else "%d minutes ago" % last))
    return out


def vault(save, streams, day, now):
    """both jobs of the night ended well (each reads back what it wrote) and the newest day saved is yesterday's"""
    if "cancelled" in (save, streams) or "skipped" in (save, streams): return {"vault": (None, "did not run to the end")}
    want = [str(datetime.datetime.fromtimestamp(now - d * 86400, datetime.timezone.utc).date()) for d in (0, 1)]
    good = save == streams == "success" and day in want
    return {"vault": (good, "scans %s, streams %s, newest day saved: %s" % (save, streams, day if re.fullmatch(r"[\d-]{10}", day) else "none"))}


def send(results, key, host=HOST, say=print, sleep=time.sleep, tries=3, wait=8):
    """Sends each result. Returns {check: "sent" | "quiet" | "refused" | "undelivered" | "off"}. Never raises, never says the key."""
    did = {}
    for check, (good, note) in results.items():
        what = "good" if good else "unknown, nothing sent" if good is None else "BAD"
        if good is None: did[check] = "quiet"
        elif not key: did[check] = "off"
        elif not re.fullmatch(r"[A-Za-z0-9_-]{16,64}", key): did[check] = "refused"
        else:
            did[check] = "undelivered"
            for i in range(tries):
                try:
                    req = urllib.request.Request("%s/%s/clubfm-%s%s" % (host, key, check, "" if good else "/fail"), data=note.encode()[:2000], headers={"User-Agent": "clubfm-heartbeat"})
                    with urllib.request.urlopen(req, timeout=wait) as r:
                        # only the exact answer OK means taken: it says 200 "OK (not found)" and "OK (rate limited)" too
                        did[check] = "sent" if r.read(200).strip() == b"OK" else "refused"
                    break
                except urllib.error.HTTPError as e:
                    if e.code < 500 and e.code != 429: did[check] = "refused"; break
                except Exception: pass
                if i + 1 < tries: sleep(2 * (i + 1))
        say("heartbeat %s: %s | %s | %s" % (check, what, note, {"off": "not switched on (no HC_PING_KEY)"}.get(did[check], did[check])))
    return did


def main(a, now=None, **kw):
    now = now or time.time()
    try:
        r = {"watchdog": lambda: watchdog(a[1], a[2], now), "pump": lambda: pump(a[1], a[2], a[3] == "1", now), "vault": lambda: vault(a[1], a[2], a[3], now)}[a[0]]()
        if not r: print("heartbeat: could not verify anything, nothing sent")
        return send(r, os.environ.get("HC_PING_KEY", "").strip(), **dict(zip(("tries", "wait"), PATIENCE.get(a[0], (3, 8)))), **kw)
    except Exception as e: print("heartbeat: could not run (%s), nothing sent" % type(e).__name__)


if __name__ == "__main__": main(sys.argv[1:])

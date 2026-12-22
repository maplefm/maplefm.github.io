"""Is the accounts backup alive? (Dec 22 2026.) Runs on GitHub, apart from the Worker that makes the copies.

It lists file NAMES, sizes and times under accounts-backup/ in the private bucket, through the site server's /store list
(the pump's key, already in GitHub). It only lists: the names say how each run went (worker-backup/src/index.js), so nothing
about an account is ever fetched. That key can read a finished, sealed copy (tools/backupoutside.py), but never replace one.

  python3 tools/backupwatch.py OUT.json     writes {"ok", "detail"} for tools/watchdog.py; no counts of accounts, no names
  python3 tools/backupwatch.py --ready LAST.json [HOURS]     may a release that needs a fresh complete backup go ahead?
      LAST.json is accounts-backup/status/last.json from the bucket. Ends with 0 only for a complete copy under HOURS (6) old

Off until the backup is switched on: watchdog.yml sets ACCOUNTS_BACKUP_ON to "1" then. From that moment silence is a
failure too: no copy, no answer and a missing result all read as failed, never as fine."""
import calendar, json, os, sys, time, urllib.parse, urllib.request

LIST = "https://api.maplefm.gg/store?prefix=" + urllib.parse.quote("accounts-backup/")
V1, ST = "accounts-backup/v1/", "accounts-backup/status/"
LATE_H = 8          # a copy is due every 6 hours and a failed one is tried again each hour


def when(x):
    return calendar.timegm(time.strptime(str(x)[:19], "%Y-%m-%dT%H:%M:%S"))


def verdict(files, now):
    """files: {name: {"size", "at"}} as the server lists them. Returns (ok, detail)."""
    copies = {k[len(V1):-len("/manifest.json")]: when(f["at"]) for k, f in files.items() if k.startswith(V1) and k.endswith("/manifest.json")}
    marks = {k[len(ST):]: when(f["at"]) for k, f in files.items() if k.startswith(ST)}
    failed = sorted(k for k, t in marks.items() if ".failed-" in k and now - t < LATE_H * 3600)
    why = (" (last try: " + failed[-1].split(".failed-")[1][:30].replace("_", " ") + ")") if failed else ""
    if not copies: return False, "no account backup has been made" + why
    newest = max(copies); hours = (now - copies[newest]) / 3600
    if hours > LATE_H: return False, "the newest account backup is %d hours old" % hours + why
    if not any(k.startswith(V1 + newest + "/part-") and f.get("size") for k, f in files.items()): return False, "the newest account backup has no contents"
    bad = {k[:-len(".damaged")] for k, t in marks.items() if k.endswith(".damaged") and now - t < 26 * 3600}
    if bad & set(copies): return False, "%d stored account backups are damaged" % len(bad & set(copies))
    if min(copies.values()) < now - 6 * 3600 and now - marks.get("checked", 0) > LATE_H * 3600: return False, "stored account backups are not being re-read"
    lacks = next((k.rsplit(".left-", 1)[1].split("-") for k in marks if k.startswith(newest + ".left-")), None)
    lacks = " (%s records, %s whole tables)" % tuple(lacks) if lacks and len(lacks) == 2 and all(x.isdigit() for x in lacks) else ""
    if newest + ".review" in marks: return False, "the newest account backup is much smaller than the one before, a person needs to look" + (", and it leaves something out" + lacks if lacks else "")
    if newest + ".incomplete" in marks: return False, "account backups are made, but leave something out" + lacks + ": a new kind of record, or records that can't be read"
    if lacks or newest + ".ok" not in marks: return False, "the newest account backup has no result"
    return True, "newest account backup %d hours old, stored copies re-read" % hours


def last_good(files):
    """When the newest copy that went well was made. Without one, when the backup first left any mark of a run, whatever it says. None: never."""
    good = [k[len(ST):-len(".ok")] for k in files if k.startswith(ST) and k.endswith(".ok")]
    if good: return calendar.timegm(time.strptime(max(good)[:16], "%Y%m%dT%H%M%SZ"))
    return min([when(f["at"]) for k, f in files.items() if k.startswith(ST) and any(x in k for x in (".failed-", ".incomplete", ".review"))], default=None)


def ready(last, now, hours=6):
    """Returns (yes, why). For a release that has to have a complete backup right before it. An incomplete copy is never enough."""
    c = (last or {}).get("last_copy") or {}
    left, age = c.get("left_out") or {}, (now - c.get("at", 0)) / 3600
    if not c: return False, "there is no backup"
    if c.get("state") != "ok" or c.get("complete") is False or c.get("unread") or left.get("records") or left.get("tables"): return False, "the newest backup is not complete (%s)" % c.get("state")
    if not 0 <= age <= hours: return False, "the newest complete backup is %.1f hours old, %g is the limit" % (age, hours)
    if last.get("state") not in ("ok", "checked"): return False, "the last run ended with: %s" % last.get("state")
    if (last.get("last_check") or {}).get("damaged"): return False, "a stored backup is damaged"
    return True, "complete backup, %.1f hours old, %s accounts, %s records" % (age, c.get("accounts"), c.get("records"))


def fetch():
    r = urllib.request.Request(LIST, headers={"Authorization": "Bearer " + os.environ.get("INBOX_PULL_KEY", ""), "User-Agent": "clubfm-watchdog"})
    with urllib.request.urlopen(r, timeout=60) as x: return json.loads(x.read())["files"]


def main(out, fetch=fetch, sleep=time.sleep):
    if os.environ.get("ACCOUNTS_BACKUP_ON") != "1":
        print("the accounts backup is not switched on"); return
    good = None
    for i in range(3):
        try: files = fetch(); ok, detail = verdict(files, time.time()); good = last_good(files); break
        except Exception as e:                        # the error's kind only: its text could hold an address
            ok, detail = False, "the list of account backups could not be read (%s)" % type(e).__name__
            if i < 2: sleep(20)
    json.dump({"ok": ok, "detail": detail, "at": int(time.time()), "good": good}, open(out, "w")); print(("ok: " if ok else "PROBLEM: ") + detail)


if __name__ == "__main__":
    if sys.argv[1] != "--ready": main(sys.argv[1]); sys.exit()
    yes, why = ready(json.load(open(sys.argv[2], encoding="utf-8")), time.time(), float(sys.argv[3]) if len(sys.argv) > 3 else 6)
    print(("READY: " if yes else "NOT READY: ") + why); sys.exit(0 if yes else 1)

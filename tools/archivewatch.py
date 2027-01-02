"""Is the private archive still being saved, and will its access token keep working? (Dec 22 2026, owner's request.)

Every price update reads and saves the private archive with one GitHub token (ARCHIVE_TOKEN). If that token ends, is
revoked or loses its rights, or the archive stops taking saves, price updates stop. This asks GitHub, with that token, for
facts about the token and the archive only:

  access     does GitHub accept the token, and may it save?
  end date   GitHub names a token's end date in every answer to a token that has one. Red from 30 days before.
             No date reported means no end date: such a token can still be revoked, so everything else here stays on.
  fresh      when the pump last saved the board's summary (every 3 to 9 minutes) and the second copy's report (every 1 to 2 h)

GitHub not answering, or too busy for us (its rate limits answer 403 as well as 429), says nothing about the token: that
part is "missed", not failed. tools/watchdog.py turns red once something was missed for 6 hours on end.

It also passes on, from the pump's private scan report (tools/sourcewatch.py), how long each world's main scan feed has been
silent: one number per world, nothing else. The watchdog's "Windia listings" and "Zenith listings" read it.
And for tools/aftercheck.py: the day each nightly Discord post was last sent for, and whether the price job's own private
check (tools/creditcheck.py) was fine. A day, a time and yes or no, never what the check found.

  python3 tools/archivewatch.py OUT.json     writes {"at", "ok", "detail", "missed", "scans", "posts", "private"} for tools/watchdog.py

The token is sent to api.github.com only. It is never printed or written, nor is anything GitHub answers beyond the times
and yes/no facts above: watchdog.json and the job log are public. It changes nothing."""
import base64, calendar, json, os, re, sys, time, urllib.error, urllib.request

ARCHIVE = "https://api.github.com/repos/maplefm/clubfm-archive"
WARN_DAYS, SAVE_H, COPY_H = 30, 2, 5


def when(x):
    """GitHub's times: 2026-12-22T06:10:24Z in answers, "2027-11-24 05:00:00 UTC" or with an offset in the end-date header."""
    m = re.match(r"(\d{4}-\d\d-\d\d)[T ](\d\d:\d\d:\d\d)", str(x))
    return calendar.timegm(time.strptime(m.group(1) + " " + m.group(2), "%Y-%m-%d %H:%M:%S"))


def ago(s):
    return "%d min ago" % (s / 60) if s < 7200 else "%d hours ago" % (s / 3600)


def verdict(ask, now, missed=None):
    """ask(path) -> (status, body, end-date header or None). Status 0: no answer. Returns (ok, detail); what could not be
    read goes into the list `missed`."""
    missed = [] if missed is None else missed
    st, repo, ends = ask("")
    if st == 401: return False, "GitHub refuses the archive token: it ended, or was revoked. Price updates stop until it is replaced"
    if st in (403, 404): return False, "the archive token can no longer open the archive (status %d)" % st
    if 300 <= st < 400: return False, "the archive is no longer at its address (moved or renamed), so nothing here can be checked"
    if st != 200 or not isinstance(repo, dict): missed.append("archive"); return True, "GitHub did not answer about the archive, checked again next run"
    bad, good = [], []
    if (repo.get("permissions") or {}).get("push") is not True: bad.append("the archive token can no longer save to the archive")
    if ends:
        try: days = int((when(ends) - now) // 86400)
        except Exception: bad.append("the archive token has an end date that could not be read")
        else: (bad if days < WARN_DAYS else good).append("the archive token ends in %d days" % days)
    else: good.append("the token has no end date")
    for path, name, limit in (("data/summary.json", "last save", SAVE_H), ("data/r2-status.json", "last second copy", COPY_H)):
        st, c, _ = ask("/commits?sha=live&per_page=1&path=" + path)
        if st != 200: missed.append(name); good.append(name + " not read this time"); continue
        try: age = now - when(c[0]["commit"]["committer"]["date"])
        except Exception: bad.append("no " + name + " found in the archive"); continue
        (bad if age > limit * 3600 else good).append(name + " " + ago(age))
    if bad: return False, "; ".join(bad)
    return True, ", ".join(good)


def silence(ask, missed):
    """{"at": when the scan report was made, "min": {world: minutes without a new row then, None = none for a week}}, or None
    when GitHub didn't answer. A report that is missing or can't be read is {"at": 0}: the watchdog calls that a failure."""
    st, c, _ = ask("/contents/data/source-watch.json?ref=live")
    if st not in (200, 404): missed.append("scan report"); return None
    try:
        r = json.loads(base64.b64decode(c["content"]))
        return {"at": int(r["at"]), "min": {w: None if x["partner_last_min"] is None else int(x["partner_last_min"]) for w, x in r["worlds"].items() if "partner_last_min" in x}}
    except Exception: return {"at": 0, "min": {}}


POSTS = {"Market Close post": ("discord_report", "report_day"), "price of the day": ("discord_potd", "day"),
         "Windia's nightly post": ("discord_wrap", "wrap_day"), "Zenith's nightly post": ("discord_wrap_zenith", "wrap_day")}


def outcomes(ask, missed):
    """({post: the day it was last sent for, "" = no day there, None = not read}, {"at", "ok"} of the private check, at 0 = no such file, or None)"""
    def file(name):
        st, c, _ = ask("/contents/data/%s.json?ref=live" % name)
        if st not in (200, 404): return None
        try: return json.loads(base64.b64decode(c["content"]))
        except Exception: return {}
    posts = {}
    for name, (f, key) in POSTS.items():
        r = file(f); d = None if r is None else str(r.get(key) or "") if isinstance(r, dict) else ""
        posts[name] = d if d is None or re.fullmatch(r"\d{4}-\d\d-\d\d", d) else ""
    r = file("private-check")
    try: private = None if r is None else {"at": int(r["at"]), "ok": r["ok"] is True}
    except Exception: private = {"at": 0, "ok": False}
    if None in posts.values() or private is None: missed.append("nightly records")
    return posts, private


def busy(e):
    """A 403 that is GitHub's rate limit, not a refusal: no calls left, asked to wait, or said in words."""
    if e.code != 403: return False
    if e.headers.get("x-ratelimit-remaining") == "0" or e.headers.get("retry-after"): return True
    try: return "rate limit" in e.read(4000).decode("utf-8", "replace").lower()
    except Exception: return False


def asker(token):
    class Stay(urllib.request.HTTPRedirectHandler):      # the token must not follow a redirect to another host
        def redirect_request(self, *a, **k): return None
    op = urllib.request.build_opener(Stay)

    def ask(path):
        req = urllib.request.Request(ARCHIVE + path, headers={"Authorization": "Bearer " + token, "Accept": "application/vnd.github+json", "User-Agent": "clubfm-watchdog"})
        for i in range(3):
            try:
                r = op.open(req, timeout=20)
                return r.status, json.loads(r.read().decode()), r.headers.get("github-authentication-token-expiration")
            except urllib.error.HTTPError as e:
                if e.code < 500 and e.code != 429 and not busy(e): return e.code, None, None
            except Exception: pass
            time.sleep(3 * (i + 1))
        return 0, None, None
    return ask


def main(out):
    token = os.environ.get("ARCHIVE_TOKEN", "")
    missed, scans, posts, private = [], None, {}, None
    ok, detail = verdict(asker(token), time.time(), missed) if token else (False, "the archive token is not set")
    if token: scans = silence(asker(token), missed); posts, private = outcomes(asker(token), missed)
    json.dump({"at": int(time.time()), "ok": ok, "detail": detail, "missed": missed, "scans": scans, "posts": posts, "private": private}, open(out, "w"))
    print("Private archive:", "ok" if ok else "BAD", "|", detail)


if __name__ == "__main__": main(sys.argv[1])

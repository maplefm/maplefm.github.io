"""Club FM watchdog: checks the public site, the price API and the data pipeline every 15 minutes, repairs what can
repair itself, and writes data/watchdog.json on the live branch. The Worker reads that file and DMs the admins when
something breaks or comes back.

Repairs it can make on its own:
1. A scheduled workflow that failed in the last 3 hours gets its failed jobs re-run, once.
2. The live pump gets restarted when the price data has gone stale and no pump is running.
3. Item pages get rebuilt when an item page or the sitemap is missing.
Anything else is reported for the daily check-up to fix by hand."""
import calendar, json, os, re, sys, time, urllib.request, urllib.error

REPO = os.environ.get("GITHUB_REPOSITORY", "maplefm/maplefm.github.io")
TOKEN = os.environ.get("GITHUB_TOKEN", "")
SITE = "https://maplefm.gg"
UA = {"User-Agent": "clubfm-watchdog", "Cache-Control": "no-cache"}
OUT = sys.argv[1] if len(sys.argv) > 1 else "data/watchdog.json"
NOW = time.time()



# A run that was cancelled or skipped never ran to the end, so it says nothing about the job. The checks of a job's latest
# run look past it: a waiting start replaced by a newer one ends "cancelled", and taken as the latest it hid a failure
# just before it until the next success.
NOT_A_RESULT = ("cancelled", "skipped")


def with_result(runs):
    """the runs that ran to a result (or are still running), in the order given"""
    return [r for r in runs if r.get("conclusion") not in NOT_A_RESULT]


NAMED_CHECKS = {"Scanner health"}   # their detail can name scanners (from tools/health.py): fine in the owner's view, not in a public job log


def log_detail(c):
    """What the public job log shows for one check. Checks whose detail can name a scanner show a count only."""
    if c.get("name") in NAMED_CHECKS and not c.get("ok") and not str(c.get("detail") or "").startswith("health check last ran"):
        n = len([x for x in str(c.get("detail") or "").split("; ") if x])
        return "%d flag%s (detail withheld: job logs are public)" % (n, "" if n == 1 else "s")
    return str(c.get("detail") or "")

def get(url, timeout=25):
    t = time.time()
    try:
        r = urllib.request.urlopen(urllib.request.Request(url, headers=UA), timeout=timeout)
        return r.status, r.read().decode("utf-8", "replace"), int((time.time() - t) * 1000)
    except urllib.error.HTTPError as e:
        return e.code, "", int((time.time() - t) * 1000)
    except Exception as e:
        return 0, str(e)[:120], int((time.time() - t) * 1000)


def ask(get, url, good, wait=time.sleep):
    """A data file of ours on GitHub's file host, for a verdict about the file and not about the host: that host refuses
    one read now and then and answers the next one (seen three times on Dec 24 and 25 2026). Asked up to three times over
    40 seconds, each time past the host's memory. good(body): what the caller needs, or an exception.
    Returns (what good gave or None, status of the last answer, ms, tries)."""
    total = 0
    for n, pause in enumerate((0, 10, 30), 1):
        if pause: wait(pause)
        st, body, ms = get(url + ("&n=%d" % n if n > 1 else "")); total += ms or 0
        if st == 200:
            try: return good(body), st, total, n
            except Exception: pass
    return None, st, total, n


def gh(path, method="GET", body=None):
    req = urllib.request.Request("https://api.github.com/repos/" + REPO + path, method=method,
                                 data=json.dumps(body).encode() if body is not None else None,
                                 headers={"Authorization": "Bearer " + TOKEN, "Accept": "application/vnd.github+json", "User-Agent": "clubfm-watchdog"})
    try:
        r = urllib.request.urlopen(req, timeout=25)
        txt = r.read().decode()
        return r.status, json.loads(txt) if txt.strip() else {}
    except urllib.error.HTTPError as e:
        return e.code, {}
    except Exception:
        return 0, {}


LEDGER_JOB_SINCE = "2026-12-21T00:00:00Z"   # the "Ledger vs backup" job (PR for finding L) runs in every scan vault run from then on


def ledger_vs_backup(gh, last=None):
    """Finding L (Cycle 8): the scan vault's "Ledger vs backup" job is continue-on-error (a ledger problem never turns
    the backup red), so its own result is read here: (ok, detail). Its failed step names what went wrong: "Ledger and
    backup disagree" or "Comparison not done". A run with no such job, or a job that was skipped or cancelled, is not a
    pass. When GitHub doesn't answer, the last known result is kept (last: the previous status's check), never a pass."""
    def unknown():
        return (bool(last.get("ok")), (last.get("detail") or "") + " (GitHub didn't answer; last known)") if last else (False, "GitHub didn't answer; not read yet")
    # main only: a scan vault dispatched on a working branch is that branch's test, not the backup (Dec 22 2026)
    s, rr = gh("/actions/workflows/scanvault.yml/runs?branch=main&per_page=10&exclude_pull_requests=true")
    if s != 200: return unknown()
    done = [r for r in (rr.get("workflow_runs") or []) if r.get("status") == "completed" and r.get("event") != "pull_request"
            and r.get("head_branch", "main") == "main"]
    if not done: return False, "no finished scan vault run"
    for run in done[:5]:
        s, jj = gh(f"/actions/runs/{run['id']}/jobs?per_page=20")
        if s != 200: return unknown()
        jobs = jj.get("jobs") or []
        save = next((j for j in jobs if j.get("name") == "save"), None)
        # a resale rehearsal run (resale_rehearsal input) skips the save on purpose and so the comparison: not a backup run
        if save is not None and save.get("conclusion") == "skipped": continue
        break
    else:
        return False, "the last %d scan vault runs on main were rehearsals; no backup run to read" % len(done[:5])
    when = str(run.get("created_at") or "")[:16].replace("T", " ") + " UTC"
    job = next((j for j in jobs if j.get("name") == "Ledger vs backup"), None)
    if job is None:
        if str(run.get("created_at") or "") < LEDGER_JOB_SINCE:    # runs from before the job existed (no alert on rollout)
            return True, f"no comparison yet: the scan vault run of {when} predates the comparison job"
        return False, f"the scan vault run of {when} did not compare the ledger with the backup"
    if job.get("conclusion") == "success": return True, f"agree (scan vault run of {when})"
    failed = [st.get("name") for st in (job.get("steps") or []) if st.get("conclusion") == "failure"]
    what = "; ".join(failed) if failed else f"comparison {job.get('conclusion') or job.get('status')}"
    return False, f"{what} (scan vault run of {when}; counts in that run's annotation)"


def backup_reminder(path="/tmp/accounts_backup.json", now=None):
    """A second line while the backup stays broken: its name changes once a day. The server sends a message only for a name
    that wasn't failing before, so one message a night ago would otherwise be the last word on it."""
    try: r = json.load(open(path)); days = int(((now or NOW) - r["good"]) // 86400)
    except Exception: return None
    return f"Accounts backup, day {days + 1}" if not r.get("ok") and days >= 1 else None


def accounts_backup(path="/tmp/accounts_backup.json", on=None, now=None):
    """The accounts backup, as tools/backupwatch.py found it a moment ago. None while it is switched off. Switched on, a
    missing or old result is a failure: silence is never read as fine."""
    if (os.environ.get("ACCOUNTS_BACKUP_ON") if on is None else on) != "1": return None
    try:
        r = json.load(open(path))
        if (now or NOW) - r["at"] > 3600: return False, "the check of the account backups did not run"
        return r["ok"] is True, str(r["detail"])
    except Exception: return False, "the check of the account backups did not run"


def private_archive(read=0, path="/tmp/private_archive.json", now=None, hours=6):
    """The private archive and its access token, as tools/archivewatch.py found them a moment ago. Silence is a failure.
    read: when everything could last be read (archive_read in the last status file). Unreadable once is GitHub being busy,
    for 6 hours it is a check that no longer checks. Returns (ok, detail, the new read time)."""
    now = now or NOW; read = read or now
    try:
        r = json.load(open(path))
        if now - r["at"] > 3600: return False, "the check of the private archive did not run", read
        if not r["missed"]: read = now
        if r["ok"] is True and now - read > hours * 3600:
            return False, "not fully checked for %d hours, GitHub does not answer: %s" % ((now - read) / 3600, r["detail"]), read
        return r["ok"] is True, str(r["detail"]), read
    except Exception: return False, "the check of the private archive did not run", read


def world_listings(world, pumping, path="/tmp/private_archive.json", now=None, hours=2):
    """Is this world still getting listings? "Fresh prices" can't tell: Windia alone keeps it green. On Dec 22 2026 Zenith
    stopped at 5:58 AM Eastern and nothing said so. 2 hours: from Nov 28 to Dec 22 that would have told 9 stops in Windia and
    10 in Zenith, each of 4 hours or more, and no ordinary quiet spell. Only the main feed counts: a few rows from streams don't
    make a world covered. The time is the scan report's own, made every half hour.
    pumping: prices are being built. When they are not, "Fresh prices" is the alarm and an old report here is not a second one."""
    now = now or NOW
    try:
        r = json.load(open(path)); s = r["scans"]
        if now - r["at"] > 3600: return False, "the check of the scan feeds did not run"
        if s is None: return True, "not read this time"          # for how long is watched by "Private archive"
        if now - s["at"] > 3 * 3600: return (True, "not known while prices are stopped") if not pumping else (False, "the scan report is missing or over 3 hours old")
        if world not in s["min"]: return False, "the stored scans could not be read"
        m = s["min"][world]
        if m is None or m >= hours * 60: return False, "the main scan feed has sent no %s shops for %s. Check that the scanners are on and signed in to %s" % (world, "over a week" if m is None else "%d hours" % (m / 60), world)
        return True, "the main scan feed's newest shop was %d min old at the last report" % m
    except Exception: return False, "the check of the scan feeds did not run"


def factcheck_parts(get, base="https://raw.githubusercontent.com/maplefm/maplefm.github.io/live/data/"):
    """The weekly fact check's parts (tools/factstatus.py): (ok, detail), or None when the file can't be read or is from
    before parts were recorded (unknown, never a pass or a failure). A part its source kept it from checking fails
    until a run checks it again; the detail names each such part and since when, and stays the same through an outage,
    so it is one alert when the outage starts, not one a week."""
    parts, st, ms, _ = ask(get, base + "factcheck.json?t=" + str(int(time.time())), lambda b: json.loads(b).get("parts"))
    if not isinstance(parts, dict) or not parts: return None
    day = lambda t: time.strftime("%b %d", time.gmtime(int(t))).replace(" 0", " ") if t else "never on record"
    bad = [p for p in parts.values() if isinstance(p, dict) and not p.get("checked")]
    if not bad: return True, "every part checked (%d)" % len(parts), ms
    return False, "not checked: " + "; ".join("%s since %s (%s)" % (str(p.get("name") or "a part").lower(), day(p.get("since")), p.get("why") or "no reason given") for p in bad)[:400], ms


def price_data(get, now, pumping, base="https://raw.githubusercontent.com/maplefm/maplefm.github.io/live/data/", wait=time.sleep):
    """Each world's public price file: readable, 100 items or more, and not left behind by the other world's. Both are
    rebuilt every pass (longest gap Dec 21 to 22: 28 minutes). pumping: scans are being taken in ("Fresh prices" is green).
    Both old while pumping: the board isn't being built, and only this can see it. Both old and not pumping: "Fresh prices"
    is the alarm, so it isn't told twice. A file counts as unreadable after three tries (ask). Returns (ok, detail, ms)."""
    bad, said, ages, total = [], [], {}, 0
    for world, name in (("Windia", "summary-public.json"), ("Zenith", "summary-zenith-public.json")):
        got, st, ms, tries = ask(get, base + name + "?t=" + str(int(now)), lambda b: (lambda d: (len(d["rows"]), d["at"] / 1000))(json.loads(b)), wait); total += ms
        if not got: bad.append("%s prices can't be read (status %s, %d tries)" % (world, st, tries)); continue
        n, ages[world] = got[0], (now - got[1]) / 60
        if n < 100: bad.append("%s has only %d items" % (world, n))
        said.append("%s %d items, %.0f min old" % (world, n, ages[world]) + (" (read on try %d)" % tries if tries > 1 else ""))
    if pumping or (ages and min(ages.values()) < 45): bad += ["%s prices are %.0f min old" % (w, a) for w, a in ages.items() if a > 60]
    return not bad, "; ".join(bad or said), total


# A trouble is told once, when it begins. In the last days of 2026 the item pages were not rebuilt for five days: told on the
# first day, then silence. So a trouble that is still there after a day gets a check of its own, and so does one after a week.
# The Worker tells each new name once (wdWorth in worker/src/index.js), so a trouble brings two more messages at most.
OPEN_STEPS = ((7, "A week later still broken, "), (1, "A day later still broken, "))   # "A " sorts first, so the message starts with it
OPEN_GRACE = 21600   # back within this time = the same trouble (a job that is running again isn't late for an hour or two)
OPEN_HOURS = (8, 21)    # Eastern: a new step waits for the day
# scanner flags are for the player who scans, the backup has a reminder of its own, a refused post stays listed for a day anyway,
# and a first failure is only for 3 hours (a job that keeps failing is in the two checks below)
OPEN_NOT = {"Scanner health", "Accounts backup", "Scheduled jobs"}


def open_now(checks):
    """{what is broken: what its check says}. Jobs one by one: one that fails for weeks must not hide the next."""
    out = {}
    for c in checks:
        n, d = c["name"], str(c.get("detail") or "")
        if c["ok"] or n in OPEN_NOT or n.startswith(("Discord feeds: ", "Accounts backup")): continue
        if n == "Jobs still failing":
            for j in d.split(", "): out[j + " job"] = "Its last run failed"
        elif n == "Jobs on schedule":
            for j, t in re.findall(r"(?:late: |; )(.+?) \((last success [^)]*)\)", d): out.setdefault(j + " job", t)
        else: out[n] = d
    return out


def still_open(checks, kept, now, hour=None):
    """(names and details of the extra checks, what to keep for the next run). kept: {what: {since, seen, step}}"""
    if hour is None:
        import datetime, zoneinfo
        hour = datetime.datetime.fromtimestamp(now, zoneinfo.ZoneInfo("America/New_York")).hour
    red, extra, keep = open_now(checks), [], {}
    for k, v in (kept if isinstance(kept, dict) else {}).items():
        try: v = {"since": int(v["since"]), "seen": int(v["seen"]), "step": int(v.get("step") or 0), "told": int(v.get("told") or 0)}
        except (KeyError, TypeError, ValueError, OverflowError): continue
        if k not in red: v["told"] = v["step"]   # its line goes at once, and doesn't come back when the trouble does: every return would be a new message
        if k in red or now - v["seen"] <= OPEN_GRACE: keep[k] = v
    for k, d in red.items():
        v = keep.setdefault(k, {"since": int(now), "seen": int(now), "step": 0, "told": 0}); v["seen"] = int(now)
        due = next((n for n, _ in OPEN_STEPS if now - v["since"] >= n * 86400), 0)
        if due > v["step"] and OPEN_HOURS[0] <= hour < OPEN_HOURS[1]: v["step"] = due
        for n, words in OPEN_STEPS:
            if v["step"] == n and v["told"] < n:
                days = int((now - v["since"]) / 86400)
                extra.append((words + k.replace(":", ""), "%d day%s, and nothing repaired it by itself. Somebody has to look.%s" % (days, "" if days == 1 else "s", " " + d if k.endswith(" job") else "")))   # any other check says itself what is wrong, right below; the message ends after 1,000 characters
    return extra, keep


checks, repairs = [], []


def check(name, ok, detail="", ms=None, fix=None):
    checks.append({"name": name, "ok": bool(ok), "detail": detail, "ms": ms, "fix": fix})
    return ok


# 1. Pages people land on: right status and the words that prove the page rendered
PAGES = [
    ("Price board", "/", "Club FM"),
    ("For streamers", "/streamers.html", "Pick your chat bot"),
    ("How it works", "/how-it-works.html", "About Club FM"),
    ("Quest log", "/quests.html", "Quest"),
    ("Earn by scanning", "/contribute.html", "Earn by"),
    ("Maps and training", "/map.html", "Maps and Training"),
    ("Player market", "/market.html", "Player market"),
    ("Shops", "/shop.html", "Shops"),
    ("Training guide", "/training/", "training guide"),
    ("Quest page", "/quest/pios-collecting-recycled-goods/", "Pio"),
    ("Training level page", "/training/level-30-40/", "level 30 to 40"),
    ("Map page", "/map/sleepywood/", "Sleepywood"),
    ("Weekly recap", "/recap/", "This week on the"),
    ("Item list", "/items/", "Work Gloves"),
    ("Item page", "/item/work-gloves/", "Work Gloves"),
    ("Sitemap", "/sitemap.xml", "<urlset"),
    ("Partner link", "/niru/", "niru"),
]
def _who(url):
    """Which host answered a failing page: GitHub Pages (server: GitHub.com) or something in front of it. Evidence only."""
    try:
        urllib.request.urlopen(urllib.request.Request(url, headers=UA, method="HEAD"), timeout=15)
        return ""
    except urllib.error.HTTPError as e:
        h = e.headers or {}
        return ", ".join(x for x in (("server " + h.get("server")) if h.get("server") else "", ("edge " + h.get("x-served-by")) if h.get("x-served-by") else "") if x)
    except Exception as e:
        return str(e)[:60]


for name, path, must in PAGES:
    st, body, ms = get(SITE + path)
    ok = st == 200 and must in body
    detail = "loads" if ok else f"status {st}" + ("" if st != 200 else f", missing '{must}'")
    if not ok:
        # Diagnose before anyone has to (quest page incident, Dec 20 2026): ask again after a short wait, from a
        # cache-busted address too, and say whether it cleared. The check stays red either way: a page that failed
        # for a visitor is still reported; this only tells the reader whether it is a host blip or a lasting fault.
        time.sleep(8)
        st2, body2, _ = get(SITE + path)
        st3, body3, _ = get(SITE + path + ("&" if "?" in path else "?") + "wdcb=" + str(int(time.time())))
        ok2, ok3 = st2 == 200 and must in body2, st3 == 200 and must in body3
        who = _who(SITE + path) if not ok2 else ""
        if ok2 and ok3: detail += "; loaded on both retries 8 s later: a short host blip, nothing in the site to fix"
        else: detail += f"; still failing 8 s later (retry status {st2}, cache-busted status {st3}{', ' + who if who else ''})"
    check(name, ok, detail, ms,
          "itempages" if not ok and path in ("/items/", "/item/work-gloves/", "/sitemap.xml") else None)

# 1b. What search engines need (search audit, Nov 29 2026): robots.txt points at the sitemap and blocks nothing it
# shouldn't, the sitemap lists the site, and a page of each kind answers 200, isn't noindex and names itself as canonical.
# One check, so a single change that hides the site from Google turns it red the same quarter hour.
import re as _re
def _seo():
    bad = []
    st, rb, _ = get(SITE + "/robots.txt")
    if st != 200: bad.append(f"robots.txt status {st}")
    else:
        if "Sitemap: https://maplefm.gg/sitemap.xml" not in rb: bad.append("robots.txt lost its Sitemap line")
        if _re.search(r"(?im)^\s*Disallow:\s*/\s*$", rb): bad.append("robots.txt blocks the whole site")
    st, sm, _ = get(SITE + "/sitemap.xml")
    locs = _re.findall(r"<loc>([^<]+)</loc>", sm) if st == 200 else []
    if len(locs) < 1500: bad.append(f"sitemap lists {len(locs)} pages (status {st})")
    pick = ["https://maplefm.gg/"]
    for k in ("/item/", "/map/", "/quest/", "/monster/", "/training/", "/items/"):
        u = next((l for l in locs if k in l and l.count("/") >= 4), None)
        if u: pick.append(u)
    for u in pick:
        st, b, _ = get(u)
        if st != 200: bad.append(f"{u} status {st}"); continue
        rob = _re.search(r'<meta name="robots" content="([^"]*)"', b)
        can = _re.search(r'<link rel="canonical" href="([^"]*)"', b)
        if rob and "noindex" in rob.group(1): bad.append(f"{u} is noindex")
        if not can or can.group(1) != u: bad.append(f"{u} canonical {can.group(1) if can else 'missing'}")
    return bad, len(locs), len(pick)
try:
    _bad, _n, _k = _seo()
    check("Search basics", not _bad, (f"robots.txt, sitemap ({_n} pages) and {_k} sample pages ok") if not _bad else "; ".join(_bad)[:300])
except Exception as e:
    check("Search basics", False, f"check couldn't run: {e}"[:200])

# 2. The !price answer on both addresses chat bots use
for name, base in (("!price (api.maplefm.gg)", "https://api.maplefm.gg"),):
    st, body, ms = get(base + "/chat/price?q=work%20gloves")
    ok = st == 200 and body.startswith("Work Gloves:")
    check(name, ok, body[:90] if ok else f"status {st} {body[:60]}", ms)

# 2b. The server-built board first visits load: uploaded by the pump within the last half hour
st, body, ms = get("https://api.maplefm.gg/data/snap-status?w=windia")
try:
    sj = json.loads(body); sage = (NOW * 1000 - sj.get("at", 0)) / 60000
    ok = bool(sj.get("ok")) and sage < 60
    check("Server-built board", ok, f"uploaded {sage:.0f} min ago" if ok else f"last upload {sage:.0f} min ago, {sj.get('error') or 'not ok'}", ms, None if ok else "pump")
except Exception:
    check("Server-built board", False, f"no status (status {st})", ms)

# 2b2. Discord feeds by world: both worlds' channels set up, the hourly world role sync ran clean, no feed post failing lately
st, body, ms = get("https://api.maplefm.gg/data/feed-status")
try:
    fj = json.loads(body); sy = fj.get("sync") or {}; sage = (NOW - (sy.get("at") or 0)) / 60
    errs = [f"{k} failed {((NOW - e['t']) / 60):.0f} min ago (status {e.get('status')})" for k, e in (("deal feed", fj.get("dealFeedErr")), ("Zenith feed", fj.get("zenithErr"))) if e and NOW - (e.get("t") or 0) < 2 * 3600]
    bad = ([] if fj.get("worlds") else ["world channels not set up"]) + ([] if sage < 150 else [f"world role sync last ran {sage:.0f} min ago"]) + ([f"world role sync: {sy.get('failed')} failed"] if sy.get("failed") else []) + ([f"world role sync: {sy['error']}"] if sy.get("error") else []) + errs
    check("Discord feeds", st == 200 and not bad, f"both worlds set up, role sync {sage:.0f} min ago, no feed errors" if st == 200 and not bad else "; ".join(bad) or f"status {st}", ms)
except Exception:
    check("Discord feeds", False, f"no answer (status {st})", ms)

# 2c. The player market: listings answer, and the #selling sync has run in the last half hour
st, body, ms = get("https://api.maplefm.gg/market/stats")
try:
    mj = json.loads(body); sy = mj.get("sync") or {}; mage = (NOW - sy.get("at", 0)) / 60
    err = (sy.get("out") or {}).get("error")
    ok = st == 200 and mage < 30 and not err
    check("Player market", ok, f"{mj.get('open', 0)} open listings, #selling synced {mage:.0f} min ago" if ok else (f"#selling sync: {err}" if err else f"#selling last synced {mage:.0f} min ago"), ms)
except Exception:
    check("Player market", False, f"no answer (status {st})", ms)

# 2d. Real visitors: crashes (a phone browser closing the page) and script errors reported by the board itself in the
# last 15 minutes. Two different visitors crashing, or three hitting the same script error, is an outage.
# Cycle 8 (finding N): the board tells a confirmed crash (the same tab came back to a visit that died: phone, desktop)
# from an unconfirmed one (another tab found it: a crash, or a tab closed while the page was busy, which Chromium
# can't tell the page; key "<dev>-unconfirmed"). Confirmed crashes keep the two-visitor rule; unconfirmed ones are
# always shown and turn the check red at three, so a pattern of them is never missed.
st, body, ms = get("https://api.maplefm.gg/public/beacons?m=15")
try:
    bj = json.loads(body); cr = bj.get("crash") or {}; bo = bj.get("boot") or {}; ers = bj.get("errs") or []
    unc = {k: v for k, v in cr.items() if k.endswith("-unconfirmed")}; con = {k: v for k, v in cr.items() if k not in unc}
    ncr = sum(con.values()); nun = sum(unc.values()); top = ers[0] if ers else None
    ok = ncr < 2 and nun < 3 and not (top and top.get("u", 0) >= 3)
    det = f"{sum(bo.values())} visits, {ncr} crashed" + (f" ({', '.join(f'{v} {k}' for k, v in con.items())})" if ncr else "") + (f"; {nun} unconfirmed ({', '.join(f'{v} {k[:-12]}' for k, v in unc.items())}: a crash or a tab closed while busy)" if nun else "") + (f"; script error on {top['u']} {top['dev']}: {top['msg']}" if top and top.get("u", 0) >= 3 else "")
    check("Visitors' browsers", ok, det, ms)
except Exception:
    check("Visitors' browsers", True, f"no beacon counts (status {st})", ms)

# 2e. The board in a real browser, as an iPhone and as a desktop: it loads, an item card opens, search answers, no
# script errors, and the phone stays small (the Nov 2 crash: phones pulled the whole listing history)
try:
    from playwright.sync_api import sync_playwright
    PW = True
except Exception:
    PW = False
if not PW:
    check("Board in a browser", False, "the browser checks couldn't start (Playwright missing on the runner)")
if PW:
    def browse(pw, phone):
        # the phone is Safari's own engine (WebKit), the one that crashed on Nov 2; the desktop is Chrome's
        # desktop: the runner's own Chrome, the same one the pump's snapshot uses
        def chrome():
            try: return pw.chromium.launch(channel="chrome", args=["--enable-precise-memory-info"])
            except Exception: return pw.chromium.launch(args=["--enable-precise-memory-info"])
        # a phone check that falls back to Chrome hasn't tested Safari's engine, so it fails instead of passing
        try: b = pw.webkit.launch() if phone else chrome()
        except Exception as e: return ["WebKit didn't start: " + str(e).split("\n")[0][:80]], "not run"
        ctx = b.new_context(**pw.devices["iPhone 13"]) if phone else b.new_context(viewport={"width": 1440, "height": 900})
        # automated checks stay off classicrank.com's keyless API (Nov 19 2026): the pictures are answered here instead
        ctx.route(re.compile(r"classicrank\.com"), lambda r: r.fulfill(status=200, content_type="application/json", body='{"data":[]}'))
        pg = ctx.new_page(); errs = []; live = [0]; full = [0]
        # a failed load from another site (the character pictures from classicrank.com) is caught by the board and
        # only costs a picture, so it isn't a board error; anything from our own pages still is
        def perr(e):
            m = str(e)
            if re.search(r"https?:/+|/[a-z0-9.-]+\.[a-z]{2,}/", m) and not re.search(r"maplefm\.gg|localhost", m): return
            # WebKit also reports a blocked or dropped fetch as a page error even when the board catches it (Nov 27 2026:
            # one api.maplefm.gg/public/supporters hiccup, "due to access control checks"). That is a network blip the
            # board already survives, and the API checks above catch a real API outage, so it isn't a board error
            if re.search(r"due to access control checks|Fetch API cannot load|^TypeError: Load failed", m): return
            errs.append(m[:120])
        pg.on("pageerror", perr)
        pulls = [0]
        def sent(rq):
            # the board's listings come from the server-built board (/data/snap) when it is fresh, else /data/live
            if "/data/snap" in rq.url and "snap-status" not in rq.url: pulls[0] += 1
            if "/data/live" in rq.url and "live.sig" not in rq.url:
                pulls[0] += 1
                if "after=" not in rq.url: full[0] += 1
        def done(rq):
            try:
                if "/data/live" in rq.url and "live.sig" not in rq.url: live[0] += (rq.sizes() or {}).get("responseBodySize", 0)
            except Exception: pass
        pg.on("request", sent)
        pg.on("requestfinished", done)
        t0 = time.time(); bad = []
        try:
            pg.goto(SITE + "/#item=Work%20Gloves", wait_until="domcontentloaded", timeout=45000)
            pg.wait_for_function("() => document.body.innerText.indexOf('Work Gloves') > -1 && !!document.querySelector('#rows tr, .li')", timeout=60000)
            pg.wait_for_timeout(30000)          # the live listings and the full history (desktop) arrive after the first paint
            if not phone:
                pg.keyboard.press("Escape")
            pg.fill("#q", "ilbi"); pg.wait_for_timeout(1500)
            if "Ilbi" not in pg.inner_text("body"): bad.append("search found nothing for ilbi")
            heap = pg.evaluate("() => performance.memory ? Math.round(performance.memory.usedJSHeapSize / 1e6) : 0")
        except Exception as e:
            bad.append("didn't load: " + str(e).split("\n")[0][:90]); heap = 0
        b.close()
        if errs: bad.append("script error: " + errs[0])
        if phone and full[0]: bad.append("phone pulled the full listing history")
        if not pulls[0]: bad.append("the board never asked for listings")    # a check that saw nothing is not a pass
        if heap > (350 if phone else 900): bad.append(f"memory {heap} MB")
        return bad, f"{time.time() - t0:.0f}s, {heap} MB, {pulls[0]} listing pulls, {live[0] / 1e6:.1f} MB, {full[0]} full"
    try:
        with sync_playwright() as pw:
            for nm, phone in (("Board on a phone", True), ("Board on a desktop", False)):
                bad, info = browse(pw, phone)
                check(nm, not bad, ("; ".join(bad) + " (" + info + ")") if bad else "loads, card and search work (" + info + ")")
    except Exception as e:
        check("Board in a browser", False, "browser check didn't run: " + str(e)[:100])

# 3. Fresh prices: the live pump signs the data every few minutes
signed, st, ms, _ = ask(get, "https://raw.githubusercontent.com/maplefm/maplefm.github.io/live/data/live.sig?t=" + str(int(NOW)), lambda b: json.loads(b)["at"] + 0)
age = (NOW * 1000 - signed) / 60000 if signed is not None else None
fresh = age is not None and age < 45
check("Fresh prices", fresh, f"updated {age:.0f} min ago" if age is not None else f"no signature (status {st})", ms, None if fresh else "pump")

check("Price data", *price_data(get, NOW, fresh))

# 3b. Scanners: the pump's hourly health check (tools/health.py): a watcher that stops reading rooms, falls behind or
# runs an old release
st, body, ms = get("https://raw.githubusercontent.com/maplefm/maplefm.github.io/live/data/health.json?t=" + str(int(NOW)))
try:
    hj = json.loads(body); hf = hj.get("flags") or []; hage = (NOW * 1000 - hj.get("at", 0)) / 3600000
    check("Scanner health", not hf and hage < 6, "all scanners within the bars" if not hf and hage < 6 else ("; ".join(hf)[:300] if hf else f"health check last ran {hage:.0f} h ago"), ms)
    # and its comparison of the Mega Deals posted with the ones on the site's list (tools/dealcheck.py; what is wrong, no counts: those are in the private archive)
    if isinstance(hj.get("deals"), dict):
        df = hj["deals"].get("flags") or []
        check("Mega Deals list", not df, "; ".join(df)[:300] if df else "every posted deal is on the site's list", ms)
except Exception:
    check("Scanner health", True, "no health file yet", ms)

# 4. Workflows: failed scheduled jobs get one automatic re-run; the pump gets restarted when prices go stale
if TOKEN:
    st, runs = gh("/actions/runs?per_page=60")
    runs = runs.get("workflow_runs", []) if isinstance(runs, dict) else []
    recent = [r for r in runs if NOW - calendar.timegm(time.strptime(r["created_at"], "%Y-%m-%dT%H:%M:%SZ")) < 3 * 3600]
    latest = {}
    for r in with_result(runs):
        # pull request runs test a branch, not the live site; the item pages bot merges its PR before its run starts
        if r.get("event") == "pull_request":
            continue
        latest.setdefault(r["name"], r)
    bad = [r for r in latest.values() if r.get("conclusion") in ("failure", "timed_out", "startup_failure") and r in recent]
    for r in bad:
        if r.get("run_attempt", 1) == 1 and r["name"] != "Watchdog":
            s, _ = gh(f"/actions/runs/{r['id']}/rerun-failed-jobs", "POST")
            repairs.append({"what": f"re-ran failed job: {r['name']}", "ok": s in (201, 204)})
    check("Scheduled jobs", not bad, "all passing" if not bad else "failed: " + ", ".join(sorted({r["name"] for r in bad})))

    # 4b. Every scheduled job, one by one: still failing (until its next success, not just for 3 hours) or stopped
    # running. Hours = the longest a healthy job goes between successful runs. GitHub throttles the frequent crons
    # (maintenance every 30 min, icons hourly, covmap every 2h) to one run every 4 to 11 hours, so those get 12.
    # Daily crons start up to 9 hours late (Speed watch: 14:23 cron, ran 19:02 then 23:37 the next day = 28.5 h), so 34.
    EVERY = {"covmap.yml": 12, "icons.yml": 12, "itemdb.yml": 34, "itemguide.yml": 34, "itempages.yml": 34, "world.yml": 34,
             "maintenance.yml": 12, "news.yml": 34, "report.yml": 34, "seo.yml": 8 * 24 + 4, "weekly.yml": 8 * 24 + 4,
             "weeklyrecap.yml": 8 * 24 + 4, "speedwatch.yml": 34, "factcheck.yml": 8 * 24 + 4, "sitecheck.yml": 34,
             "partners.yml": 8 * 24 + 4, "scanvault.yml": 34}
    late, failing_now, unread = [], [], []
    for wf, hrs in EVERY.items():
        s2, rr = gh(f"/actions/workflows/{wf}/runs?per_page=8&exclude_pull_requests=true")
        if s2 not in (200, 404):
            s2, rr = gh(f"/actions/workflows/{wf}/runs?per_page=8&exclude_pull_requests=true")    # one retry
        if s2 == 404:
            continue    # not added yet
        if s2 != 200:
            # GitHub's API timed out or errored: unknown, not late (Nov 24 03:28 every lookup timed out and all 13 jobs
            # read as "last success never" while they had all run fine)
            unread.append(wf)
            continue
        rr = [r for r in (rr.get("workflow_runs") or []) if r.get("event") != "pull_request"] if isinstance(rr, dict) else []
        done = [r for r in with_result(rr) if r.get("status") == "completed"]
        if done and done[0].get("conclusion") in ("failure", "timed_out", "startup_failure"):
            failing_now.append(done[0]["name"])
        ok_runs = [r for r in done if r.get("conclusion") == "success"]
        last = calendar.timegm(time.strptime(ok_runs[0]["updated_at"], "%Y-%m-%dT%H:%M:%SZ")) if ok_runs else 0
        busy = any(r.get("status") in ("queued", "in_progress", "waiting", "pending") for r in rr)
        if NOW - last > hrs * 3600 and not busy:    # a run underway is on schedule, not late
            late.append(f"{(rr[0]['name'] if rr else wf)} (last success {'never' if not last else str(int((NOW - last) / 3600)) + 'h ago'})")
    check("Jobs still failing", not failing_now, "none" if not failing_now else ", ".join(sorted(set(failing_now))))
    check("Jobs on schedule", not late, ("all ran on time" if not late else "late: " + "; ".join(late))
          + (f" (GitHub didn't answer for {len(unread)} jobs, checked next run)" if unread else ""))

    # 4c. The sales ledger against the backup (Finding L, Cycle 8): read from its own job, not the run's colour
    try:
        _last = next((c for c in json.load(open(OUT)).get("checks", []) if c.get("name") == "Ledger vs backup"), None)
    except Exception:
        _last = None
    _ok, _detail = ledger_vs_backup(gh, _last)
    check("Ledger vs backup", _ok, _detail)

    def running(wf_name):
        return any(r["name"] == wf_name and r["status"] in ("queued", "in_progress", "waiting", "pending") for r in runs)

    def dispatch(file, why):
        s, _ = gh(f"/actions/workflows/{file}/dispatches", "POST", {"ref": "main"})
        repairs.append({"what": why, "ok": s == 204})

    if not fresh and not running("Live pump"):
        dispatch("pump.yml", "restarted the live pump (prices were stale)")
    if any(c["fix"] == "itempages" and not c["ok"] for c in checks) and not running("Item pages"):
        dispatch("itempages.yml", "rebuilt the item pages")

# 4c2. The accounts backup (Dec 22 2026): its own small step lists the backup's file names with the pump's key
_ab = accounts_backup()
if _ab: check("Accounts backup", *_ab)
if _ab and not _ab[0] and backup_reminder(): check(backup_reminder(), False, "still no complete account backup. What to do: worker-backup/RECOVERY.md, part A")

# 4c3. The private archive and its token (Dec 22 2026): price updates stop without them
try: _read = json.load(open(OUT)).get("archive_read")
except Exception: _read = 0
_ok, _detail, archive_read = private_archive(_read)
check("Private archive", _ok, _detail)
# 4c4. Each world's listings by itself (Dec 22 2026)
for _w in ("Windia", "Zenith"): check(_w + " listings", *world_listings(_w, fresh))
# 4c5. The weekly fact check's sources (Dec 23 2026): a part it couldn't check is not a pass
_fp = factcheck_parts(get)
if _fp: check("Weekly fact check", *_fp)

# 4d. QA outcome watch (Cycle 8, tools/qawatch.py), REPORT ONLY: report-only steps that failed inside a green run, and
# QA schedules that stopped starting. Kept under "qa", never in "failing", so it sends no DM and repairs nothing.
try:
    old = json.load(open(OUT))
except Exception:
    old = {}
qa, qa_loud = old.get("qa") or [], []
if TOKEN:
    try:
        sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
        import qawatch
        qa, qa_loud = qawatch.run(lambda path: gh(path), NOW, old.get("qa"), get=get)
    except ImportError:
        pass    # not copied next to this file (older workflow): nothing to watch
    except Exception as e:
        qa, qa_loud = [{"key": "qawatch", "name": "QA outcome watch", "ok": None, "detail": "could not run: " + type(e).__name__}], []

# 4e. Discord posts that didn't go out (tools/postwatch.py): read from every start of a job, kept 30 days, and in the next
# morning summary also when a second start or a later run ended green
posts, posts_new = old.get("posts") or {}, 0
if TOKEN:
    try:
        import postwatch
        posts, posts_new, _quiet = postwatch.run(lambda path: gh(path), posts, NOW)
        _name, _ok, _detail = postwatch.check(posts, NOW)
        check(_name, _ok, _detail + (" (GitHub didn't answer for %d jobs, asked again next time)" % len(_quiet) if _quiet else ""))
    except ImportError:
        pass    # not copied next to this file (older workflow)
    except Exception as e:
        print("failed posts: could not look, " + type(e).__name__)

# 4e2. What used to be looked at by hand a day after a release (tools/aftercheck.py, Jan 2027)
after = old.get("after") if isinstance(old.get("after"), dict) else {}
try:
    sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
    import aftercheck
except ImportError:
    aftercheck = None    # not copied next to this file (older workflow)
def side(path):
    try: r = json.load(open(path)); return r if NOW - r["at"] < 3600 else {}
    except Exception: return {}
def part(name, run):
    """One part that stops never takes the others, or this job, with it. A part that returns None has no verdict this time."""
    try: r = run()
    except Exception as e: r = (False, "the check itself stopped: " + type(e).__name__)
    if r: check(name, *r)
if aftercheck:
    down = sum(not c["ok"] for c in checks if c["name"] in [p[0] for p in PAGES]) > 2      # said already; asking on would take this job past its 14 minutes
    def _same(again=True):
        if down: return None
        main, moved = aftercheck.main_reader()
        urls = re.findall(r"<loc>([^<]+)</loc>", (main("sitemap.xml") or b"").decode("utf-8", "replace"))
        r = aftercheck.same_site(aftercheck.live_reader(SITE, int(NOW)), main, aftercheck.ALWAYS + aftercheck.picks(urls, NOW), moved, time.time())
        if r[0] or not again: return r
        # main was read when this job began: a release since then makes the site newer than that copy, not older
        aftercheck.subprocess.run(["git", "fetch", "-q", "origin", "main"], timeout=60)
        return _same(False)
    def _fill():
        if not PW or down: return None    # "Board in a browser" and the page checks say so
        with sync_playwright() as pw:
            try: b = pw.chromium.launch(channel="chrome")
            except Exception: b = pw.chromium.launch()
            bad = aftercheck.browser_pages(b, SITE); b.close()
        return not bad, "; ".join(bad) or "%d pages fill, no script error" % len(aftercheck.BROWSER)
    def _count():
        r = aftercheck.item_count(next(c["detail"] for c in checks if c["name"] == "Price data"), after.get("items"), NOW); after["items"] = r[2]; return r[:2]
    def _posts():
        day = ask(get, "https://raw.githubusercontent.com/maplefm/maplefm.github.io/live/data/report.json?t=" + str(int(NOW)), lambda b: str(json.loads(b)["day"]))[0]
        return aftercheck.reports(day, side("/tmp/private_archive.json").get("posts"), NOW)
    def _private():
        r = aftercheck.private_record(side("/tmp/private_archive.json").get("private"), side("/tmp/private_jobs.json") or None, after.get("private"), NOW); after["private"] = r[2]; return r[:2]
    part("Newest site version", _same)
    part("Pages in a browser", _fill)
    if TOKEN: part("Item pages rebuilt", lambda: aftercheck.pages_built(gh, NOW))
    part("Item count", _count)
    part("Reports and posts", _posts)
    part("Private record", _private)

# 4f. What has been broken for a day or a week (Jan 2027)
still, still_kept = still_open(checks, old.get("open"), NOW)
for _name, _detail in still: check(_name, False, _detail)

# 5. Status, plus a short incident history so the Worker and the daily check-up can see what happened
failing = sorted(c["name"] for c in checks if not c["ok"])
hist = old.get("history", [])
if failing != old.get("failing", []) or repairs:
    hist.append({"at": int(NOW), "failing": failing, "repairs": repairs})
beat = old.get("beat", 0)
# Dec 15 2026: the status is published about once an hour even when nothing changed (it was every 6 hours). Without it
# nobody outside this job could tell "ran and found nothing new" from "did not run" for up to 6 hours.
changed = failing != old.get("failing", []) or bool(repairs) or bool(qa_loud) or bool(posts_new) or (bool(posts) and not old.get("posts")) or NOW - beat > 55 * 60
out = {"at": int(NOW), "ok": not failing, "failing": failing, "checks": checks, "repairs": repairs, "history": hist[-60:],
       "beat": int(NOW) if changed else beat, "qa": qa, "posts": posts, "archive_read": int(archive_read), "open": still_kept, "after": after}
json.dump(out, open(OUT, "w"), indent=1, ensure_ascii=False)
if changed:
    open("/tmp/wd_changed", "w").write("1")
print(("OK" if not failing else "FAILING: " + ", ".join(failing)) + (" | repairs: " + "; ".join(r["what"] for r in repairs) if repairs else ""))
for c in checks:
    print(("  ok  " if c["ok"] else "  BAD ") + c["name"] + ": " + log_detail(c))
for q in qa:    # report only: printed when new, changed or back, so the log is not the same note every 15 minutes
    if q.get("key") in qa_loud:
        print(("  qa ok  " if q.get("ok") else "  qa ??  " if q.get("ok") is None else "  QA (report only) ") + q.get("name", "") + ": " + str(q.get("detail") or ""))

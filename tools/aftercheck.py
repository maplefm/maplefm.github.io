"""What used to be looked at by hand a day after a release (Jan 2 2027). Part of the watchdog (tools/watchdog.py), so a
failure reaches the owner as one private message, like every other check. Nothing here repairs, posts or changes anything.

  Newest site version   the pages visitors get are the ones on main: a fixed few, and others in turn, compared byte for byte
  Pages in a browser    Zenith's board, market close, market, shops, ranks, earn, training and quests really fill, without a script error
  Item pages rebuilt    the daily build reached the site, not only "the job ran"
  Item count            neither world's price list lost a fifth of its items within a day
  Reports and posts     yesterday's market close is on the site, and the nightly Discord posts were sent, in both worlds
  Private record        our own private checks. This file and the log are public, so only how many need a look is said here

  LOOK_KEY=... python3 tools/aftercheck.py jobs OUT.json     how the timed jobs of our private repository ended (counts only)
Tests, no network: python3 tests/aftercheck.py
"""
import calendar, datetime, json, os, re, subprocess, sys, time, urllib.error, urllib.request
from zoneinfo import ZoneInfo

ET = ZoneInfo("America/New_York")
ALWAYS = ["index.html", "assets/board.min.js", "report.html", "market.html", "shop.html", "contribute.html", "map.html",
          "quests.html", "how-it-works.html", "terms.html", "recap/index.html", "items/index.html"]
TURNS = 8                 # pages from the sitemap, others every hour
ON_ITS_WAY = 40 * 60      # a release takes a few minutes, the host may keep the old copy for 10 more
BUILT_H = 40              # daily, and GitHub starts a daily job up to 9 hours late
REPORT_HOUR = 7           # Eastern. From Dec 21 to Jan 1 the last nightly post was out by 2:24 AM


def file_of(url):
    p = re.sub(r"^https?://[^/]+/", "", url)
    return p + "index.html" if not p or p.endswith("/") else p


def picks(urls, now, n=TURNS):
    """other pages every hour, spread over the whole list, the same for everyone who asks within that hour"""
    if not urls: return []
    step, at = max(1, len(urls) // n), int(now // 3600)
    return [file_of(urls[(i * step + at * 7) % len(urls)]) for i in range(min(n, len(urls)))]


def same_site(live, main, files, moved, now):
    """live(file) -> bytes, or None when the page didn't answer. main(file) -> bytes, None when main has no such file.
    moved: when main last changed. Just after a release a difference is the release on its way."""
    other, silent, read = [], 0, 0
    for f in dict.fromkeys(files):
        want = main(f)
        if want is None: continue       # left the site since the sitemap was made
        got = live(f)
        if got is None:
            silent += 1
            if silent > 3 and silent > read: break      # the site doesn't answer: the page check has said so, and this job has 14 minutes
            continue
        read += 1
        if got != want: other.append("/" + re.sub(r"index\.html$", "", f))
    if read < 5 or silent > read: return False, "only %d pages could be compared, %d didn't answer" % (read, silent)
    if not other: return True, "%d pages are the newest version" % read
    if now - moved < ON_ITS_WAY: return True, "a release of %d min ago is on its way" % max(0, (now - moved) / 60)
    return False, "%d of %d pages are still an older version, %d min after the last release: %s" % (len(other), read, (now - moved) / 60, ", ".join(other[:4]))


def pages_built(gh, now, hours=BUILT_H):
    """None when GitHub didn't answer: unknown, no verdict"""
    s, c = gh("/commits?sha=main&per_page=1&path=items/index.html")
    if s != 200: return None
    try: age = (now - calendar.timegm(time.strptime(c[0]["commit"]["committer"]["date"], "%Y-%m-%dT%H:%M:%SZ"))) / 3600
    except Exception: return False, "no build of the item pages found"
    return age <= hours, "last rebuilt %d hours ago" % age


def item_count(detail, kept, now):
    """detail: what "Price data" just read ("Windia 1951 items, 6 min old; Zenith 1374 items, ..."), so nothing is loaded twice.
    kept: {world: [[when, items], ...]} of the last day. Returns (ok, detail, kept)"""
    kept = {w: [x for x in v if 0 <= now - x[0] <= 86400][-48:] for w, v in (kept or {}).items()}
    bad, said = [], []
    for w, n in re.findall(r"(Windia|Zenith) (\d+) items", detail):
        n = int(n); most = max([x[1] for x in kept.get(w) or []] or [n]); said.append("%s %d" % (w, n))
        if n < .8 * most: bad.append("%s lists %d items, a day ago it was %d" % (w, n, most))
        kept.setdefault(w, []).append([int(now), n])
    return not bad, "; ".join(bad) or ", ".join(said) or "not read this time", kept


POSTS = ("Market Close post", "price of the day", "Windia's nightly post", "Zenith's nightly post")     # as in tools/archivewatch.py


def reports(day, posts, now, hour=REPORT_HOUR):
    """day: the newest day of the market close on the site (None: not read). posts: {name: day it was last sent for, None: not read},
    from the archive. From 7 AM Eastern on everything must be there for yesterday, before that for the day before."""
    et = datetime.datetime.fromtimestamp(now, ET); want = et.date() - datetime.timedelta(days=1 if et.hour >= hour else 2)
    bad, unread, n = [], 0, 0; posts = posts or dict.fromkeys(POSTS)
    for name, d, due in [("market close page", day, want)] + [(k, v, want + datetime.timedelta(days=k == "price of the day")) for k, v in sorted(posts.items())]:
        if d is None: unread += 1; continue
        n += 1
        if str(d) < due.isoformat(): bad.append("%s (last for %s)" % (name, d or "no day"))
    if bad: return False, "missing for %s: %s" % (want.strftime("%b %-d"), ", ".join(bad))
    return True, "%d of %d are there for %s" % (n, n + unread, want.strftime("%b %-d")) + (", the others were not read this time" if unread else "")


JOBS_N = 3      # timed jobs of our private repository when this was written


def private_record(record, jobs, kept, now):
    """record: {"at", "ok"} from the archive (at 0: no such file; None: not read). jobs: {"at", "bad", "of"} from jobs() below,
    {"at", "nokey"} without the key, None when nobody answered. kept: {"since": first look, "seen": the record was there once,
    "jobs": [the most timed jobs there were, when there were that many, when they were last read]}. Returns (ok, detail, kept).
    Everything here is public: it never says what is wrong, nor which of them could be read. So without the key it says nothing at all."""
    kept = dict(kept or {}); kept.setdefault("since", int(now)); bad = 0
    if record is not None:
        if record.get("at"): kept["seen"] = 1
        if record.get("at") or kept.get("seen") or now - kept["since"] > 12 * 3600:      # new: its first one comes with the next price job
            bad += not (record.get("ok") is True and now - record["at"] < 6 * 3600)
    most, full, read = kept.get("jobs") or [JOBS_N, int(now), int(now)]
    if jobs and now - jobs.get("at", 0) <= 3600:
        read = int(now)
        if jobs.get("nokey"): full, bad = read, 0       # the public job log shows an empty key, and then a red one could only be the record
        else:
            if jobs["of"] >= most or now - full > 7 * 86400: most, full = jobs["of"], read       # a week later the lower number is the normal one
            bad += jobs["bad"] + most - jobs["of"]      # a job that stopped long ago is no longer among the newest runs
    elif now - read > 6 * 3600: bad += 1                # a key that is turned away reads nothing
    kept["jobs"] = [most, full, read]
    if bad: return False, "%d of our %d private checks need%s a look. Which one stands in the private records only" % (bad, most + 1, "s" if bad == 1 else ""), kept
    return True, "our private checks are fine, as far as they could be read", kept


JOB_H = 40      # hours one of our private repository's timed jobs may go without a good end (GitHub starts them up to 11 hours late)


def jobs(ask, now):
    """ask() -> (status, that repository's newest runs). Every job that was started by its timer among them counts, whatever it
    is called. None when nothing could be read: then nothing is claimed"""
    st, r = ask()
    if st != 200: return None
    runs, by = (r or {}).get("workflow_runs") or [], {}
    for x in runs: by.setdefault(x.get("workflow_id"), []).append(x)
    bad = of = 0
    for v in by.values():
        if not any(x.get("event") == "schedule" for x in v): continue
        of += 1; done = [x for x in v if x.get("status") == "completed" and x.get("conclusion") not in ("cancelled", "skipped")]
        try: bad += done[0]["conclusion"] != "success" or now - calendar.timegm(time.strptime(done[0]["updated_at"], "%Y-%m-%dT%H:%M:%SZ")) > JOB_H * 3600
        except Exception: bad += 1
    return {"at": int(now), "bad": int(bad), "of": of} if of else None


# a page, and what must be on it once it has filled
BROWSER = [
    ("Zenith's board", "/?w=zenith", "() => window.fmD && fmD() && fmD().snap && fmD().list.length > 500 && !!document.querySelector('#rows tr, .li') && [...document.querySelectorAll('[aria-pressed=true]')].some(e => e.innerText.trim() === 'Zenith')"),
    ("market close", "/report.html", "() => !!document.querySelector('#body .stats') && /\\d/.test(document.querySelector('#body').innerText)"),
    ("player market", "/market.html", "() => (t => t.length > 60 && !/didn.t load/.test(t))(document.querySelector('#view').innerText.trim())"),
    ("shops", "/shop.html", "() => document.querySelector('#view').innerText.trim().length > 20"),
    ("ranks", "/ranks/", "() => /\\d/.test(document.querySelector('#k-players').innerText) && document.querySelectorAll('#list > *').length > 0"),
    ("earn", "/contribute.html", "() => document.querySelector('#loaderr').hidden && document.querySelector('#hstart').textContent.trim().length > 1"),
    ("training", "/map.html", "() => document.querySelector('#v-train, #routes') && document.body.innerText.length > 1500"),
    ("quests", "/quests.html", "() => document.querySelectorAll('#qs > *').length > 5"),
]


def own_error(m):
    """a script error of ours: not a picture of another site, not a dropped request the page survives (as in watchdog.py)"""
    if re.search(r"https?:/+|/[a-z0-9.-]+\.[a-z]{2,}/", m) and not re.search(r"maplefm\.gg|localhost", m): return False
    return not re.search(r"due to access control checks|Fetch API cannot load|^TypeError: (Load failed|Failed to fetch)|ResizeObserver|Transition was ", m)


def browser_pages(browser, site, pages=BROWSER, wait=20000):
    """[what is wrong]. Signed out, and only reads: nothing is sent, no visit is counted. A page that fails is opened once more.
    After two bad pages the others are left: a page fills in 2 to 4 seconds, and waiting for all of them would end this job unsaved."""
    bad = []
    for n, (name, path, filled) in enumerate(pages):
        if len(bad) > 1: bad.append("%d pages not opened after that" % (len(pages) - n)); break
        for again in (0, 1):
            ctx = browser.new_context(viewport={"width": 1366, "height": 860}, service_workers="block"); errs = []; why = ""
            ctx.route(re.compile(r"classicrank\.com"), lambda r: r.fulfill(status=200, content_type="application/json", body='{"data":[]}'))
            ctx.route(re.compile(r"maplefm\.gg/"), lambda r: r.continue_() if r.request.method in ("GET", "HEAD", "OPTIONS") and not re.search(r"/(hit|ev|ref)(\?|$)", r.request.url) else r.abort())
            pg = ctx.new_page(); pg.on("pageerror", lambda e: errs.append(str(e).split("\n")[0][:100]) if own_error(str(e)) else None)
            try:
                pg.goto(site + path, wait_until="domcontentloaded", timeout=wait)
                pg.wait_for_function(filled, timeout=wait); pg.wait_for_timeout(1500)
            except Exception: why = "didn't fill"
            if errs: why = "script error: " + errs[0]
            ctx.close()
            if not why: break
        if why: bad.append(name + " " + why)
    return bad


def main_reader(ref="FETCH_HEAD"):
    """(main(file), when main last changed), from the checkout the watchdog runs in"""
    git = lambda *a: subprocess.run(("git",) + a, capture_output=True, timeout=60)
    sha, _, when = git("log", "-1", "--format=%H %ct", ref).stdout.decode().strip().partition(" ")
    def main(f):
        r = git("show", sha + ":" + f)
        return r.stdout if r.returncode == 0 else None
    return main, int(when)


def live_reader(site, now):
    def live(f):
        for n in (1, 2):
            try: return urllib.request.urlopen(urllib.request.Request(site + "/" + re.sub(r"(^|/)index\.html$", r"\1", f) + "?wdcb=%d-%d" % (now, n), headers={"User-Agent": "clubfm-watchdog", "Cache-Control": "no-cache"}), timeout=12).read()
            except Exception: time.sleep(3)
    return live


def asker(key):
    class Stay(urllib.request.HTTPRedirectHandler):      # the key must not follow a redirect to another host
        def redirect_request(self, *a, **k): return None
    op = urllib.request.build_opener(Stay)
    def ask():
        q = urllib.request.Request("https://api.github.com/repos/maplefm/private-checks/actions/runs?branch=main&per_page=100",
                                   headers={"Authorization": "Bearer " + key, "Accept": "application/vnd.github+json", "User-Agent": "clubfm-watchdog"})
        try:
            with op.open(q, timeout=20) as r: return r.status, json.loads(r.read().decode())
        except urllib.error.HTTPError as e: return e.code, None
        except Exception: return 0, None
    return ask


if __name__ == "__main__" and sys.argv[1:2] == ["jobs"]:
    _key = os.environ.get("LOOK_KEY", "").strip()
    _r = jobs(asker(_key), time.time()) if _key else {"at": int(time.time()), "nokey": 1}
    if _r: json.dump(_r, open(sys.argv[2], "w"))
    print("private jobs: done")      # the log is public

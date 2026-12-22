"""A second home for the accounts backup, outside Cloudflare (Dec 22 2026, owner's decision CF-007: built and tested only).

The accounts and all their backups lie in one Cloudflare account. If that account were lost, closed or taken over, both
would be gone. Once a day this takes the newest finished backup, still sealed, and puts it in the private archive on GitHub,
as one file of the release "account-backups". Neither GitHub nor this job can open it: only the owner's recovery key can.

  python3 tools/backupoutside.py copy            fetch, compare with the backup's own list, store, read back, thin out
  python3 tools/backupoutside.py check OUT.json  is there a fresh one? writes {"ok", "detail"} for tools/watchdog.py

Release files, not files in git: they can be thinned out (git keeps everything for good) and don't make the archive bigger.
Kept: every one for 31 days, then one of each week for 26 weeks (its first complete one, if any), never fewer than 8. Nothing is thinned out unless a
complete backup has just been stored and read back. How to use one: worker-backup/RECOVERY.md, part F.
Every day the newest stored one and the 6 not read for longest are read again. One that is damaged or gone is fetched from
Cloudflare again while it still lies there. The release's text lists what must be there, so a file that disappears is noticed.

Does nothing until ACCOUNTS_OUTSIDE_ON is "1". The job's log is public: it gets times, sizes and states, no names, no counts."""
import hashlib, io, json, os, re, sys, time, urllib.error, urllib.parse, urllib.request, zipfile
import calendar

STORE = "https://api.maplefm.gg"
REPO = "https://api.github.com/repos/maplefm/clubfm-archive"
PAUSE, CHECK_S = 5, 40
if os.environ.get("OUTSIDE_TEST_PORT", "").isdigit():       # the rehearsal: made-up servers on this computer, nowhere else
    STORE = REPO = "http://127.0.0.1:" + os.environ["OUTSIDE_TEST_PORT"]
    PAUSE, CHECK_S = 0.02, 3
TAG, V1, ST = "account-backups", "accounts-backup/v1/", "accounts-backup/status/"
ID, PART = r"\d{8}T\d{6}Z-[0-9a-f]{8}", re.compile(r"part-\d{4}\Z")
DAY = 86400
SEEN = "read back and compared"  # then the day, the size and the sha256: "read back and compared 2026-12-22 903524 ab12..."
LABEL = re.compile(SEEN + r" (\d{4}-\d\d-\d\d) (\d+) ([0-9a-f]{64})")
LATE_H = 62                     # one a day, up to 7 hours late, of a backup up to 6 hours old: one missed day is quiet, two never
AGAIN, UNREAD_DAYS, LOST_DAYS = 6, 21, 3
PATIENCE, UNTIL = 120, [None]   # seconds for one answer; the check has a time by which it ends (a hanging GitHub must not take the watchdog along)
MOST = 200 * 1024 * 1024        # a backup is about 1 MB: something this big is not one


class Stop(Exception): pass
class Busy(Stop): pass          # no answer: says nothing about the copies


class Stay(urllib.request.HTTPRedirectHandler):             # a key must not follow a redirect to another host
    def redirect_request(self, *a, **k): return None


OPEN = urllib.request.build_opener(Stay)


def web(method, url, token=None, body=None, kind=None, accept=None, tries=3, sleep=time.sleep):
    """(status, bytes, headers). Status 0: no answer. Only reading is tried again; a write whose answer was lost is looked up."""
    h = {"User-Agent": "clubfm-backup"}
    if token: h["Authorization"] = "Bearer " + token
    if kind: h["Content-Type"] = kind
    if accept: h["Accept"] = accept
    for i in range(tries if method == "GET" else 1):
        left = UNTIL[0] - time.time() if UNTIL[0] else PATIENCE
        if left < 1: break
        try:
            with OPEN.open(urllib.request.Request(url, data=body, headers=h, method=method), timeout=min(left, PATIENCE)) as r:
                b = r.read(MOST + 1)
                if len(b) > MOST: raise Stop("an answer was far too big")
                return r.status, b, r.headers
        except urllib.error.HTTPError as e:
            if e.code < 500 and e.code != 429: return e.code, b"", e.headers
        except Stop: raise
        except Exception: pass
        if method == "GET": sleep(PAUSE * (i + 1))
    return 0, b"", {}


def made(cid): return calendar.timegm(time.strptime(cid[:16], "%Y%m%dT%H%M%SZ"))


# ---- the backup, from the site's private bucket
def fetch(cid, get):
    """One backup's files, compared with its own list. get(key) -> bytes or None."""
    raw = get(V1 + cid + "/manifest.json")
    try:
        m = json.loads(raw); parts = m["parts"]
        if m["format"] != "clubfm-accounts-backup" or m["id"] != cid or m["state"] not in ("ok", "incomplete", "review") or not parts: raise ValueError
        if [p["name"] for p in parts] != ["part-%04d" % (i + 1) for i in range(len(parts))]: raise ValueError
    except (ValueError, KeyError, TypeError): raise Stop("the backup's list could not be read") from None
    files = {"manifest.json": raw}
    for p in parts:
        b = get(V1 + cid + "/" + p["name"])
        if b is None: raise Stop("a part of the backup is missing")
        if len(b) != p["bytes"] or hashlib.sha256(b).hexdigest() != p["sha256"]: raise Stop("a part of the backup is damaged")
        files[p["name"]] = b
    return m["state"], files


def pack(cid, files):
    """One zip, the same bytes every time. Not compressed: the parts already are."""
    out = io.BytesIO()
    with zipfile.ZipFile(out, "w", zipfile.ZIP_STORED) as z:
        for n in sorted(files): z.writestr(zipfile.ZipInfo(cid + "/" + n, (2026, 1, 1, 0, 0, 0)), files[n])
    return out.getvalue()


def wanted(names):
    """The newest finished backup, and the newest complete one when that is another."""
    ids = sorted(m.group(1) for m in (re.fullmatch(V1 + "(" + ID + r")/manifest\.json", n) for n in names) if m)
    if not ids: raise Stop("there is no backup to copy")
    whole = [i for i in ids if ST + i + ".ok" in names]
    return list(dict.fromkeys(whole[-1:] + ids[-1:]))


def narrow(names, ask):
    """The reading key must reach finished backups and nothing beside them: asked for three things it must not get.
    ask(key) -> status. Nothing is copied while the site's server hands out more than it should."""
    cid = max((m.group(1) for m in (re.fullmatch(V1 + "(" + ID + r")/manifest\.json", n) for n in names) if m), default="20260101T000000Z-00000000")
    for k in (ST + "last.json", "accounts-backup/before/" + cid + "/manifest.json", V1 + cid + "/other"):
        st = ask(k)
        if st == 200: raise Stop("the reading key can reach more than finished backups")
        if st != 400: raise Stop("what the reading key can reach could not be checked (status %d)" % st)


# ---- the private archive's release
def asset_name(cid, state): return cid + "." + state + ".zip"


def stored(assets):
    """{backup id: file} of what is there whole. Only a file that was read back and compared carries the label, with its size
    and sha256 at that time. GitHub's own size and fingerprint must still be the same."""
    out = {}
    for a in assets:
        m = LABEL.fullmatch(a.get("label") or "")
        if not m or not re.fullmatch(ID + r"\.(ok|incomplete|review)\.zip", a.get("name", "")) or a.get("state") != "uploaded": continue
        if a.get("size") != int(m.group(2)) or a.get("digest") not in (None, "sha256:" + m.group(3)): continue
        out[a["name"][:25]] = a
    return out


def read_on(a): return LABEL.fullmatch(a["label"]).group(1)


class Archive:
    def __init__(self, token, sleep=time.sleep): self.t, self.sleep, self.id, self.up = token, sleep, None, None

    def ask(self, method, path, body=None):
        st, b, _ = web(method, REPO + path, self.t, None if body is None else json.dumps(body).encode(), "application/json" if body is not None else None, "application/vnd.github+json", sleep=self.sleep)
        try: return st, json.loads(b) if b else None
        except ValueError: return st, None

    def find(self, make):
        st, r = self.ask("GET", "/releases/tags/" + TAG)
        if st == 404 and make:
            st, repo = self.ask("GET", "")
            if st != 200 or repo.get("private") is not True: raise Stop("the archive is not a private repository, or could not be read")
            st, r = self.ask("POST", "/releases", {"tag_name": TAG, "name": "Account backups", "make_latest": "false", "body": "Sealed copies of the accounts backup. Only the owner's recovery key opens them. How: worker-backup/RECOVERY.md in the site's repository, part F."})
            if st != 201: st, r = self.ask("GET", "/releases/tags/" + TAG)      # made, but the answer was lost
        if st == 404: return False
        if st == 0: raise Busy("the private archive did not answer (status 0)")
        if st not in (200, 201) or not r: raise Stop("the private archive did not answer (status %d)" % st)
        self.id, self.up, self.body = r["id"], r["upload_url"].split("{")[0], r.get("body") or ""
        host = urllib.parse.urlsplit(self.up).netloc
        if host not in ("uploads.github.com", urllib.parse.urlsplit(REPO).netloc): raise Stop("the archive named an unknown upload address")
        return True

    def index(self):
        """What must be there, and what was lost lately, from the release's text. None: no list there."""
        m = re.search(r"<!-- held (\{.*\}) -->", self.body)
        try: j = json.loads(m.group(1)); return list(j["held"]), dict(j["lost"])
        except (AttributeError, ValueError, KeyError, TypeError): return None

    def write_index(self, held, lost):
        line = "<!-- held " + json.dumps({"held": sorted(held), "lost": lost}, sort_keys=True) + " -->"
        body = re.sub(r"\s*<!-- held .* -->", "", self.body) + "\n\n" + line
        if self.ask("PATCH", "/releases/%d" % self.id, {"body": body})[0] != 200: raise Stop("the list of stored copies could not be written")
        self.body = body

    def private(self):
        st, repo = self.ask("GET", "")
        if st == 0: raise Busy("the private archive did not answer (status 0)")
        if st != 200 or repo.get("private") is not True: raise Stop("the archive is not a private repository, or could not be read")

    def assets(self):
        out = []
        for page in range(1, 11):
            st, r = self.ask("GET", "/releases/%d/assets?per_page=100&page=%d" % (self.id, page))
            if st != 200: raise (Stop if st else Busy)("the list of stored copies could not be read (status %d)" % st)
            out += r
            if len(r) < 100: return out
        raise Stop("far too many stored copies")

    def read(self, a):
        st, b, h = web("GET", REPO + "/releases/assets/%d" % a["id"], self.t, accept="application/octet-stream", sleep=self.sleep)
        if st in (301, 302, 307, 308): st, b, _ = web("GET", h["Location"], sleep=self.sleep)      # the file's own address, without the token
        return b if st == 200 else None

    def drop(self, a): return self.ask("DELETE", "/releases/assets/%d" % a["id"])[0] == 204

    def put(self, name, blob):
        old = next((a for a in self.assets() if a["name"] == name), None)      # from an earlier try that ended half-way
        if old and old.get("state") == "uploaded" and self.read(old) == blob: return self.seen(old, blob)
        if old: self.drop(old)
        web("POST", self.up + "?name=" + urllib.parse.quote(name), self.t, blob, "application/zip", "application/vnd.github+json", sleep=self.sleep)
        a = next((a for a in self.assets() if a["name"] == name and a.get("state") == "uploaded"), None)      # what is there counts, not the answer
        if not a: raise Stop("the copy did not arrive in the archive")
        back = self.read(a)
        if back != blob:
            if back is not None: self.drop(a)
            raise Stop("the stored copy is not the same as what was sent" if back is not None else "the stored copy could not be read back")
        self.seen(a, blob)

    def seen(self, a, blob):
        label = "%s %s %d %s" % (SEEN, time.strftime("%Y-%m-%d", time.gmtime()), len(blob), hashlib.sha256(blob).hexdigest())
        if self.ask("PATCH", "/releases/assets/%d" % a["id"], {"name": a["name"], "label": label})[0] != 200: raise Stop("the stored copy could not be marked as compared")

    def again(self, a):
        """A stored copy, read once more. True: the same as when it was stored. False: not. None: no answer. "unmarked": it is
        not the same, and it still carries the label of a good one."""
        b = self.read(a)
        if b is None: return None
        if hashlib.sha256(b).hexdigest() != LABEL.fullmatch(a["label"]).group(3):
            return False if self.ask("PATCH", "/releases/assets/%d" % a["id"], {"name": a["name"], "label": "DAMAGED"})[0] == 200 else "unmarked"
        self.seen(a, b); return True


def too_old(have, now):
    """Same rule as the backup itself (worker-backup/src/copy.js toDelete)."""
    ids, week, out = sorted(have), {}, []
    good, of = (lambda i: have[i]["name"].endswith(".ok.zip")), (lambda i: (made(i) // DAY + 3) // 7)
    for i in ids:
        k = week.get(of(i))
        if k is None or (not good(k) and good(i)): week[of(i)] = i
    for i in ids:
        at = made(i)
        if now - at > 31 * DAY and not (week[of(i)] == i and now - at <= 26 * 7 * DAY): out.append(i)
    keep = set(ids[-8:])
    return [i for i in out if i not in keep]


def copy(names, get, arch, now, log=print):
    arch.find(True); arch.private(); have, fresh_whole, bad, rotten = stored(arch.assets()), False, [], []
    index = arch.index(); held, lost = index or ([], {})
    if have and index is None: bad.append("the list of what must be stored was missing, a lost copy may have gone unnoticed")
    lost = {i: t for i, t in lost.items() if now - t < LOST_DAYS * DAY and i not in have}
    # read again: the newest, and those not read for longest
    for i in list(dict.fromkeys(sorted(have)[-1:] + sorted(have, key=lambda i: (read_on(have[i]), i))[:AGAIN])):
        same = arch.again(have[i])
        if same is None: bad.append("a stored copy could not be read again")
        if same == "unmarked": bad.append("a damaged copy could not be marked as damaged"); rotten.append(i)
        if same in (False, "unmarked"): log("damaged since it was stored: " + i[:16]); have.pop(i)
    for cid in wanted(names):
        if cid in have: log("already stored: " + cid[:16]); continue
        state, files = fetch(cid, get); blob = pack(cid, files)
        arch.put(asset_name(cid, state), blob); log("stored and read back: %s, %s, %d KB" % (cid[:16], state, len(blob) // 1024))
        fresh_whole = fresh_whole or state == "ok"
    # damaged or gone since the last run: fetched again while Cloudflare still has it, five a run at most
    have = stored(arch.assets()); gone = [i for i in held if i not in have or i in rotten]
    for i in gone[:5]:
        if V1 + i + "/manifest.json" in names:
            state, files = fetch(i, get); arch.put(asset_name(i, state), pack(i, files)); log("brought back: " + i[:16])
        else: lost[i] = int(now); log("lost, and no longer at Cloudflare: " + i[:16]); bad.append("a stored copy was lost")
    have = stored(arch.assets())
    out = too_old(have, now)[:5] if fresh_whole else []            # at most 5 a run: a wrong clock can't empty the archive
    arch.write_index((set(have) | set(gone[5:])) - set(out), lost)  # before anything goes, so what is thinned out isn't missed
    for i in out:
        if arch.drop(have[i]): log("thinned out: " + i[:16])
    if bad: raise Stop(bad[0])


def check(arch, now):
    if not arch.find(False): return False, "no account backup is stored outside Cloudflare"
    arch.private(); have = stored(arch.assets()); whole = [i for i in have if have[i]["name"].endswith(".ok.zip")]; index = arch.index()
    if not have: return False, "no account backup is stored outside Cloudflare"
    if not whole: return False, "no complete account backup is stored outside Cloudflare"
    if made(max(have)) > now + 3600: return False, "an account backup outside Cloudflare is dated in the future"
    if index is None: return False, "the list of the account backups that must be stored outside Cloudflare is missing"
    held, lost = index
    h, gone = (now - made(max(whole))) / 3600, sum(i not in have for i in held)
    if h > LATE_H: return False, "the newest complete account backup outside Cloudflare is %d hours old" % h
    if gone: return False, "%d stored account backups outside Cloudflare are damaged or gone; the next daily run tries to bring them back" % gone
    if any(now - t < LOST_DAYS * DAY for t in lost.values()): return False, "%d stored account backups outside Cloudflare were lost for good. The newest one is fine" % len(lost)
    if now - min(calendar.timegm(time.strptime(read_on(a), "%Y-%m-%d")) for a in have.values()) > UNREAD_DAYS * DAY: return False, "stored account backups outside Cloudflare are no longer read again"
    return True, "newest account backup outside Cloudflare %d hours old" % h


def main(a):
    if os.environ.get("ACCOUNTS_OUTSIDE_ON") != "1": print("the copy outside Cloudflare is not switched on"); return 0
    arch, busy = Archive(os.environ.get("ARCHIVE_TOKEN", "")), False
    if a[:1] == ["check"]: UNTIL[0] = time.time() + CHECK_S
    try:
        if a[:1] == ["copy"]:
            key = os.environ.get("INBOX_PULL_KEY", "")
            st, b, _ = web("GET", STORE + "/store?prefix=" + urllib.parse.quote("accounts-backup/", safe=""), key)
            if st != 200: raise Stop("the list of account backups could not be read (status %d)" % st)
            def get(k):
                st, b, _ = web("GET", STORE + "/store/" + urllib.parse.quote(k, safe=""), key)
                if st not in (200, 404): raise Stop("a backup file could not be read (status %d)" % st)
                return b if st == 200 else None
            names = json.loads(b)["files"]
            narrow(names, lambda k: web("GET", STORE + "/store/" + urllib.parse.quote(k, safe=""), key)[0])
            copy(names, get, arch, time.time()); return 0
        ok, detail = check(arch, time.time())
    except Stop as e: ok, detail, busy = False, str(e), isinstance(e, Busy)
    except Exception as e: ok, detail = False, "the copy outside Cloudflare could not be looked at (%s)" % type(e).__name__      # never the error's words
    if a[:1] == ["check"]: json.dump({"ok": ok, "detail": detail, "busy": busy, "at": int(time.time())}, open(a[1], "w"))
    print(("ok: " if ok else "PROBLEM: ") + detail); return 0 if ok or a[:1] == ["check"] else 1


if __name__ == "__main__": sys.exit(main(sys.argv[1:]))

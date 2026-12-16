#!/usr/bin/env python3
"""Publication regression tests for tools/sitebuild.py. Everything planted here is made up.
  python3 tests/sitebuild.py            the rules against this repository, and planted files against the rules
  SITE=<built _site> python3 tests/sitebuild.py    also checks every link, the sitemap and the canonical addresses in a built folder"""
import os, re, sys, json, copy, errno, shutil, tempfile, threading, subprocess
R = os.path.dirname(os.path.dirname(os.path.abspath(__file__))); sys.path.insert(0, os.path.join(R, "tools"))
import sitebuild as S
P = F = 0
def ok(name, cond, detail=""):
    global P, F
    if cond: P += 1; print("ok  ", name)
    else: F += 1; print("FAIL", name, "|", str(detail)[:300])


M = S.load_manifest()
RAW = json.load(open(os.path.join(R, "site-publish.json")))
real = S.tracked(R)
cls, bad = S.classify(real, M)
pub = sorted(f for f, (k, _) in cls.items() if k == "public"); internal = sorted(f for f, (k, _) in cls.items() if k == "internal")
ok("every tracked file is classified: none falls through", not bad, bad[:3])
ok("nothing under tests, tools, worker or the workflows folder is public", not any(f.startswith(("tests/", "tools/", "worker/", ".github/")) for f in pub))
ok("no recorded test data is public", not any("fixtures/" in f or f.endswith(".gz") for f in pub))
ok("the test pack exists in the repository and is internal", any(f.startswith("tests/fixtures/") for f in internal))
ok("the site's essentials are public", all(x in pub for x in ("index.html", "404.html", "CNAME", ".nojekyll", "robots.txt", "sitemap.xml", "assets/board.min.js", "assets/board.min.css", "data/itemdb.json", "download/FMWatcher.zip", "builds/discord.json")))
ok("no Markdown, workflow, server setting or node test file is public", not any(f.endswith((".md", ".yml", ".toml", ".cjs", ".mjs")) for f in pub))
ok("Python is public only where the scanner's own published source is", all(f.startswith(("download/source/", "download/stream/", "scan/")) for f in pub if f.endswith(".py")), [f for f in pub if f.endswith(".py") and not f.startswith(("download/", "scan/"))][:3])
by_name = [f for f in pub if cls[f][1] == "approved by name"]; by_family = [f for f in pub if cls[f][1] != "approved by name"]
ok(f"every public file is approved by its exact name ({len(by_name)}) or belongs to a checked generated family ({len(by_family)})", len(by_name) == len(M["exact"] & set(pub)) and len(by_name) + len(by_family) == len(pub))
ok("no public pattern is broader than one generated family: every family pattern is anchored and names one folder and one file shape",
   all(g["pattern"].startswith("^") and g["pattern"].endswith("$") and re.match(r"^\^(item|c|quest|map|monster|recap|i)/", g["pattern"]) and ".*" not in g["pattern"] and ".+" not in g["pattern"] for g in RAW["public_generated"]), [g["pattern"] for g in RAW["public_generated"]])
ok("every approved name still exists in the repository", not (M["exact"] - {f for f, _ in real}), sorted(M["exact"] - {f for f, _ in real})[:5])

BASE = ["index.html", "404.html", "CNAME", ".nojekyll", "robots.txt", "sitemap.xml", "assets/board.min.js"]
PAGE = '<!doctype html><title>made up</title><link rel="canonical" href="https://maplefm.gg/%s/%s/"><p>made up</p>'
PNG = b"\x89PNG\r\n\x1a\n" + b"made-up"
def repo(extra=None, base=BASE):
    d = tempfile.mkdtemp(prefix="sb"); root = os.path.join(d, "repo"); os.makedirs(root)
    for f in base: os.makedirs(os.path.dirname(os.path.join(root, f)) or root, exist_ok=True); shutil.copyfile(os.path.join(R, f), os.path.join(root, f))
    for f, body in (extra or {}).items():
        p = os.path.join(root, f); os.makedirs(os.path.dirname(p) or root, exist_ok=True)
        if body is None: os.symlink("/etc/hostname", p)
        else: open(p, "wb").write(body if isinstance(body, bytes) else body.encode())
    return d, root
def plant(extra, manifest=None, base=BASE, modes=None, out=None):
    """Build from a throwaway copy of a few real files plus planted ones. Returns (summary or None, error text, out dir)."""
    d, root = repo(extra, base); out = out or os.path.join(d, "out", "_site"); mp = None
    if manifest is not None: mp = os.path.join(d, "inventory.json"); open(mp, "w").write(manifest if isinstance(manifest, str) else json.dumps(manifest))
    files = [(f, (modes or {}).get(f, "100644")) for f in base + list(extra)]
    try: s = S.build(out, root=root, files=files, manifest_path=mp); err = ""
    except S.BuildError as e: s, err = None, str(e)
    return s, err, out
def built_files(out): return sorted(os.path.relpath(os.path.join(a, n), out).replace(os.sep, "/") for a, _, ns in os.walk(out) for n in ns) if os.path.isdir(out) else []
def beside(out): return sorted(n for n in os.listdir(os.path.dirname(out)) if n != os.path.basename(out)) if os.path.isdir(os.path.dirname(out)) else []

SECRET = "PLANTED-SYNTHETIC-MARKER-7f3a"
s, err, out = plant({"tests/fixtures/made-up/answers.json.gz": SECRET, "tests/made-up-test.cjs": SECRET})
ok("a synthetic test fixture is classified internal and does not enter the build", s is not None and not any("fixtures" in f or "tests" in f for f in built_files(out)), err or built_files(out))
ok("and its contents are nowhere in the built folder", s is not None and not any(SECRET in open(os.path.join(out, f), errors="ignore").read() for f in built_files(out)))

# ---- the reviewer's four files (Stage 6): each was published by the Stage 5 patterns
for f in ("internal-notes.html", "assets/staging/players.json", "assets/market-sample.json", "admin/demo.html"):
    c1, b1 = S.classify(BASE + [f], M)
    s, err, out = plant({f: SECRET})
    ok(f"reviewer's case {f}: unclassified, the build stops, nothing is published", f not in c1 and any(x[0] == f for x in b1) and s is None and not built_files(out) and "not classified" in err, (err[:160], built_files(out)[:3]))
s, err, out = plant({"internal-notes.html": SECRET, "assets/staging/players.json": SECRET, "assets/market-sample.json": SECRET, "admin/demo.html": SECRET})
ok("all four together: the build stops and names each one", s is None and all(n in err for n in ("internal-notes.html", "assets/staging/players.json", "assets/market-sample.json", "admin/demo.html")) and not built_files(out), err[:300])

# ---- unexpected files of every shape: none is published without approval
CASES = [
 ("a synthetic private development document at the top level", {"PRIVATE-NOTES-made-up.md": SECRET}),
 ("a private document inside a public folder", {"assets/internal-notes.md": SECRET}),
 ("a text file inside the pages folder", {"item/todo.txt": SECRET}),
 ("a review package dropped at the top level", {"Club-FM-made-up-review.zip": SECRET}),
 ("a new top-level folder nobody classified", {"scratch/page.html": "<p>x</p>"}),
 ("a backup file", {"data/itemdb.json.bak": SECRET}),
 ("a temporary file", {"assets/board.min.js.tmp": SECRET}),
 ("a hidden environment file", {".env": "KEY=" + SECRET}),
 ("a hidden file inside a public folder", {"assets/.secrets.json": SECRET}),
 ("a debugging dump", {"debug.log": SECRET}),
 ("a key file", {"assets/server.pem": SECRET}),
 ("a script inside the pages folder", {"quest/helper.py": SECRET}),
 ("a symbolic link posing as a page", {"item/linked.html": None}),
 ("a new root page nobody approved", {"notes.html": SECRET}),
 ("a new root page with an innocent name", {"pricing.html": SECRET}),
 ("a new script in the assets folder", {"assets/new-feature.js": SECRET}),
 ("a new data file the pages do not load", {"data/players.json": SECRET}),
 ("a new picture in the assets folder", {"assets/screenshot.png": PNG}),
 ("a new admin page", {"admin/tools/index.html": SECRET}),
 ("a new guide page, a kind that used to be approved by pattern", {"guides/new-guide.html": "<p>made up</p>"}),
 ("a new room map, a kind that used to be approved by pattern", {"data/fmmini/99.png": PNG}),
 ("a development folder inside assets", {"assets/dev/board.js": SECRET}),
 ("a draft inside the guides folder", {"guides/drafts/index.html": SECRET}),
 ("a source map", {"assets/board.min.js.map": SECRET}),
 ("an archive inside downloads", {"download/old-release.tar": SECRET}),
 ("a database dump", {"data/accounts.sql": SECRET}),
 ("a spreadsheet export", {"data/payouts.csv": SECRET}),
 ("an editor's leftover copy", {"index.html~": SECRET}),
 ("a second copy of the home page", {"index.html.old": SECRET}),
 ("a file deep inside a folder of approved files", {"assets/a/b/c/d/e/notes.json": SECRET}),
 ("a page hidden under an item page's folder", {"item/blue-snail-shell/notes.html": SECRET}),
 ("a second file beside a generated page", {"item/blue-snail-shell/data.json": SECRET}),
 ("a generated-looking page one folder too deep", {"item/a/b/index.html": PAGE % ("item", "a/b")}),
 ("a generated-looking page with capital letters", {"item/Blue-Snail/index.html": PAGE % ("item", "Blue-Snail")}),
 ("a generated-looking page whose folder has a space", {"item/blue snail/index.html": PAGE % ("item", "blue snail")}),
 ("a generated-looking page that does not name its own address", {"item/blue-snail-shell/index.html": "<p>private notes " + SECRET + "</p>"}),
 ("a generated-looking page that names another page's address", {"item/blue-snail-shell/index.html": PAGE % ("item", "something-else")}),
 ("an icon that is not a picture", {"i/123456.png": SECRET}),
 ("an icon with letters in its name", {"i/notes.png": PNG}),
 ("an icon with another file type", {"i/123456.json": SECRET}),
 ("the home page's name in capitals", {"INDEX.HTML": SECRET}),
 ("an approved script's name with one capital letter", {"assets/Board.min.js": SECRET}),
 ("an approved name with a trailing dot", {"index.html.": SECRET}),
 ("an approved name with a space", {"index .html": SECRET}),
]
for name, files in CASES:
    s, err, out = plant(files)
    ok(f"{name}: the build stops and publishes nothing", s is None and not built_files(out) and not beside(out) or (s is None and beside(out) == ["_site.lock"] and not built_files(out)), (err[:200], built_files(out)[:3], beside(out)))
c2, b2 = S.classify(["../outside.html", "assets/../../x.html", "/etc/passwd", "assets\\board.js", "./index.html", "assets//x.js", "assets/"], M)
ok("file names that climb out of the repository or are not plain paths are all refused", len(b2) == 7 and not c2, b2)
c3, b3 = S.classify(BASE + ["assets/Board.min.js"], M)
ok("two paths that differ only by capital letters stop the build", any("capital letters" in w for _, w in b3), b3)
s, err, out = plant({"item/blue-snail-shell/index.html": PAGE % ("item", "blue-snail-shell"), "i/123456.png": PNG, "recap/2027-01-03/index.html": PAGE % ("recap", "2027-01-03"), "c/blue-snail-shell/index.html": PAGE % ("item", "blue-snail-shell")})
ok("new files a job makes (an item page, its card, an icon, a weekly recap) are published without an inventory change, because each passes its family's check",
   s is not None and all(f in built_files(out) for f in ("item/blue-snail-shell/index.html", "i/123456.png", "recap/2027-01-03/index.html", "c/blue-snail-shell/index.html")), err)
# links: a tracked symbolic link, a link on disk the file list calls regular, a linked folder, a submodule
s, err, out = plant({}, modes={"index.html": "120000"})
ok("an approved name that git records as a symbolic link stops the build", s is None and "link" in err and not built_files(out), err)
s, err, out = plant({}, modes={"assets/board.min.js": "160000"})
ok("an approved name that git records as a submodule stops the build", s is None and not built_files(out), err)
d, root = repo(); os.remove(os.path.join(root, "index.html")); os.symlink("/etc/hostname", os.path.join(root, "index.html"))
try: S.build(os.path.join(d, "out", "_site"), root=root, files=BASE); r = ""
except S.BuildError as e: r = str(e)
ok("an approved name that is a symbolic link on disk stops the build before anything is written", "not a regular file" in r and not os.path.exists(os.path.join(d, "out", "_site")), r)
d, root = repo(); other = os.path.join(d, "elsewhere"); os.makedirs(other); shutil.move(os.path.join(root, "assets"), os.path.join(other, "assets")); os.symlink(os.path.join(other, "assets"), os.path.join(root, "assets"))
try: S.build(os.path.join(d, "out", "_site"), root=root, files=BASE); r = ""
except S.BuildError as e: r = str(e)
ok("an approved file reached through a linked folder stops the build", "not a regular file inside the repository" in r, r)

# ---- the second lock and malformed inventories
def inv(**change):
    j = copy.deepcopy(RAW); j.update(change); return j
s, err, out = plant({"tests/fixtures/made-up/answers.json.gz": SECRET}, manifest=inv(public_exact=RAW["public_exact"] + ["tests/fixtures/made-up/answers.json.gz"]))
ok("an inventory that approves recorded test data by name: the second lock refuses the inventory itself", s is None and "recorded test data" in err and not built_files(out), err)
def loads(m):
    d = tempfile.mkdtemp(prefix="sbi"); mp = os.path.join(d, "i.json"); json.dump(m, open(mp, "w"))
    try: S.load_manifest(mp); return ""
    except S.BuildError as e: return str(e)
ok("the inventory itself is refused when it approves, by name, a file the second lock forbids (before any file is classified)",
   "recorded test data" in loads(inv(public_exact=RAW["public_exact"] + ["tests/fixtures/x/a.json"])) and "never serves" in loads(inv(public_exact=RAW["public_exact"] + ["notes.md"])) and "hidden file" in loads(inv(public_exact=RAW["public_exact"] + [".hidden-page.html"])) and loads(RAW) == "")
s, err, out = plant({"assets/staging/players.json": SECRET}, manifest=inv(public_exact=RAW["public_exact"] + ["assets/staging/players.json"]))
ok("an inventory that approves a file in a staging folder by name is refused", s is None and "staging" in err and not built_files(out), err)
s, err, out = plant({"tests/x.html": PAGE % ("item", "x")}, manifest=inv(public_generated=RAW["public_generated"] + [{"name": "a mistake", "pattern": "^tests/([a-z]+)\\.html$", "verify": "canonical", "canonical": "/item/{1}/"}]))
ok("a mistaken generated family that reaches into the tests folder: the second lock stops the build", s is None and "development or operations folder" in err and not built_files(out), err)
BADINV = [
 ("an inventory that is not JSON", "{ this is not json"),
 ("an empty inventory file", ""),
 ("an inventory that is a list", "[]"),
 ("a Stage 5 rules file used as the inventory", json.dumps({"rules": [["^assets/", "public", "x"]], "never_public": []})),
 ("an inventory with the wrong version", inv(version=1)),
 ("an inventory with no list of approved names", {k: v for k, v in RAW.items() if k != "public_exact"}),
 ("an inventory with no second lock", {k: v for k, v in RAW.items() if k != "never_public"}),
 ("an inventory whose approved names are not a list", inv(public_exact="index.html")),
 ("an inventory that approves a path climbing out of the repository", inv(public_exact=RAW["public_exact"] + ["../outside.html"])),
 ("an inventory that approves an absolute path", inv(public_exact=RAW["public_exact"] + ["/etc/passwd"])),
 ("an inventory that approves a whole folder", inv(public_exact=RAW["public_exact"] + ["assets/"])),
 ("an inventory that lists a name twice", inv(public_exact=RAW["public_exact"] + ["index.html"])),
 ("an inventory with two names differing only by capitals", inv(public_exact=RAW["public_exact"] + ["Index.html"])),
 ("an inventory whose names include a number", inv(public_exact=RAW["public_exact"] + [7])),
 ("an inventory with a generated pattern that is not anchored", inv(public_generated=[{"name": "x", "pattern": "item/.*", "verify": "png"}])),
 ("an inventory with a generated family that has no check", inv(public_generated=[{"name": "x", "pattern": "^item/(.*)$"}])),
 ("an inventory with a generated family whose check is unknown", inv(public_generated=[{"name": "x", "pattern": "^item/(.*)$", "verify": "none"}])),
 ("an inventory with a page family that names no address", inv(public_generated=[{"name": "x", "pattern": "^item/(.*)$", "verify": "canonical"}])),
 ("an inventory with a pattern that is not a valid pattern", inv(internal=[["^tests/(", "x"]])),
 ("an inventory whose internal list is malformed", inv(internal=["^tests/"])),
 ("an inventory with no required files list", {k: v for k, v in RAW.items() if k != "required"}),
]
for name, m in BADINV:
    try: s, err, out = plant({}, manifest=m); crashed = ""
    except Exception as e: s, err, out, crashed = "crashed", repr(e), "/nonexistent/x", repr(e)
    ok(f"{name}: the build stops with a plain reason and publishes nothing", s is None and not crashed and not built_files(out), (err[:160], crashed))
s, err, out = plant({}, manifest=inv(public_exact=[]))
ok("an inventory that approves nothing publishes nothing, and says what is unclassified", s is None and "not classified" in err and not built_files(out), err[:200])
s, err, out = plant({}, manifest=inv(internal=[]), base=BASE)
ok("with no internal patterns a real build of approved files still works", s is not None, err)
try: S.build(R); refused = False
except S.BuildError: refused = True
ok("the builder refuses to write into the repository itself", refused)

# ---- replacing an earlier build: a failed build never destroys the previous verified output
def snapshot(d): return S.tree(d) if os.path.isdir(d) else None
def first():
    s, err, out = plant({}); assert s is not None, err
    return out, snapshot(out)
def again(out, files=None, base=BASE, extra=None, manifest=None):
    d, root = repo(extra, base); mp = None
    if manifest is not None: mp = os.path.join(d, "inv.json"); open(mp, "w").write(manifest if isinstance(manifest, str) else json.dumps(manifest))
    try: return S.build(out, root=root, files=files if files is not None else base + list(extra or {}), manifest_path=mp), ""
    except S.BuildError as e: return None, str(e)
def stages(out): return [n for n in beside(out) if ".stage-" in n]
out, before = first()
ok("a first build leaves a site, its record and nothing else but the lock", sorted(beside(out)) == ["_site.lock", "_site.sitebuild.json"] and S.ours(out), beside(out))
s, err = again(out, base=[f for f in BASE if f != "index.html"])
ok("a replacement missing the home page fails, and the previous site is still there byte for byte", s is None and "index.html" in err and snapshot(out) == before and not stages(out), (err, beside(out)))
copies = [0]
def counting(x, y): copies[0] += 1; return shutil.copyfile(x, y)
S.copyfile = counting
try: s, err = again(out, base=[f for f in BASE if f != "index.html"])
finally: S.copyfile = shutil.copyfile
ok("and a build that would have no home page stops before it copies a single file", s is None and copies[0] == 0, (err, copies))
s, err = again(out, base=[f for f in BASE if f != "CNAME"])
ok("a replacement missing the custom domain file fails, and the previous site is untouched", s is None and "CNAME" in err and snapshot(out) == before and not stages(out), err)
s, err = again(out, manifest="{ not json")
ok("a replacement with an unreadable inventory fails, and the previous site is untouched", s is None and snapshot(out) == before and not stages(out), err)
s, err = again(out, extra={"internal-notes.html": SECRET})
ok("a replacement holding an unclassified file fails, and the previous site is untouched", s is None and snapshot(out) == before and not stages(out), err)
def failing_copy(code, after=3):
    n = [0]
    def cp(a, b):
        n[0] += 1
        if n[0] > after: raise OSError(code, os.strerror(code))
        return shutil.copyfile(a, b)
    return cp
for label, code in (("a file copy fails part way", errno.EIO), ("the disk fills up part way", errno.ENOSPC), ("permission is refused part way", errno.EACCES)):
    S.copyfile = failing_copy(code)
    try: s, err = again(out)
    finally: S.copyfile = shutil.copyfile
    ok(f"{label}: the build fails, the half-built staging folder is removed, and the previous site is untouched", s is None and "left as it was" in err and snapshot(out) == before and not stages(out), (err, beside(out)))
def at(stage, fn):
    def cp(st, **kw):
        if st == stage: fn(**kw)
    return cp
def corrupt(site, **kw): open(os.path.join(site, "robots.txt"), "a").write("tampered")
def extra_file(site, **kw): open(os.path.join(site, "surprise.html"), "w").write(SECRET)
def extra_link(site, **kw): os.symlink("/etc/hostname", os.path.join(site, "linked.txt"))
def drop(site, **kw): os.remove(os.path.join(site, "404.html"))
def boom(**kw): raise RuntimeError("made-up failure")
for label, fn, want in (("a built file that does not match its source (failed integrity check)", corrupt, "does not match its source"),
                        ("an unexpected extra file in the built folder", extra_file, "exactly the planned files"),
                        ("a link that appears in the built folder", extra_link, "not a regular file"),
                        ("a planned file missing from the built folder", drop, "exactly the planned files")):
    S.checkpoint = at("before_verify", fn)
    try: s, err = again(out)
    finally: S.checkpoint = lambda *a, **k: None
    ok(f"{label}: verification fails, and the previous site is untouched", s is None and want in err and snapshot(out) == before and not stages(out), (err, beside(out)))
S.checkpoint = at("before_promotion", boom)
try:
    try: again(out); r = "no failure"
    except RuntimeError: r = "failed"
finally: S.checkpoint = lambda *a, **k: None
ok("a failure just before the new site is put in place: the previous site is untouched and the staging folder is removed", r == "failed" and snapshot(out) == before and not stages(out), (r, beside(out)))
S.checkpoint = at("mid_promotion", boom)
try:
    try: again(out); r = "no failure"
    except RuntimeError: r = "failed"
finally: S.checkpoint = lambda *a, **k: None
ok("a failure between moving the old site aside and moving the new one in: the old site is moved back, untouched", r == "failed" and snapshot(out) == before and not stages(out) and not os.path.exists(out + ".previous"), (r, beside(out)))
def killed(out, extra=None, at_stage="mid_promotion"):
    """A real hard stop: a separate process that exits at once at the given point, with no cleanup of any kind."""
    d, root = repo(extra)
    code = ("import os, sys, json; sys.path.insert(0, %r); import sitebuild as S\n"
            "S.checkpoint = lambda st, **kw: os._exit(9) if st == %r else None\n"
            "S.build(%r, root=%r, files=json.loads(%r))\n") % (os.path.join(R, "tools"), at_stage, out, root, json.dumps(BASE + list(extra or {})))
    return subprocess.run([sys.executable, "-c", code], capture_output=True, text=True).returncode
rc = killed(out, {"item/blue-snail-shell/index.html": PAGE % ("item", "blue-snail-shell")})
gone = not os.path.exists(out); kept = snapshot(out + ".previous") == before
ok("the process is killed between the two moves: no site is in place, but the previous one is intact beside it", rc == 9 and gone and kept, (rc, beside(out)))
ok("recover puts the previous site back, byte for byte", S.recover(out) == "the earlier site was put back in place" and snapshot(out) == before and S.recover(out) == "nothing to recover", beside(out))
rc = killed(out)
s, err = again(out, extra={"item/blue-snail-shell/index.html": PAGE % ("item", "blue-snail-shell")})
ok("after such a kill, the next build first puts the previous site back and then replaces it properly", rc == 9 and s is not None and s["recovered"].startswith("the earlier site was put back") and "item/blue-snail-shell/index.html" in built_files(out) and snapshot(out + ".previous") == before, (err, beside(out)))
ok("the staging folders the killed builds left are reported, never removed by another build", s is not None and len(s["leftover_staging_folders"]) == 2 and all(os.path.isdir(os.path.join(os.path.dirname(out), n)) for n in s["leftover_staging_folders"]), s and s["leftover_staging_folders"])
rc = killed(out, at_stage="before_verify")
ok("the process is killed while still copying: the site in place is untouched", rc == 9 and "item/blue-snail-shell/index.html" in built_files(out) and S.ours(out), (rc, beside(out)))
rc = killed(out, at_stage="before_promotion")
ok("the process is killed just before the replacement: the site in place is untouched", rc == 9 and "item/blue-snail-shell/index.html" in built_files(out) and S.ours(out), (rc, beside(out)))
s2, err = again(out)
ok("a good replacement keeps exactly one earlier generation beside it, and both are provably this tool's", s2 is not None and S.ours(out) and S.ours(out + ".previous") and snapshot(out) == before and not [n for n in beside(out) if ".old-" in n or ".unverified-" in n], (err, beside(out)))
# an earlier generation that was changed by someone else is never removed
open(os.path.join(out + ".previous", "someone-elses-file.txt"), "w").write("not ours")
s3, err = again(out)
kept = [n for n in beside(out) if ".unverified-" in n]
ok("an earlier generation that no longer matches its record is not removed: it is set aside under a name that says so", s3 is not None and len(kept) == 1 and os.path.isfile(os.path.join(os.path.dirname(out), kept[0], "someone-elses-file.txt")), (err, beside(out)))
# two builds at once
out, before = first(); hold = threading.Event(); go = threading.Event(); res = {}
def slow(st, **kw):
    if st == "before_verify" and threading.current_thread().name == "first": hold.set(); go.wait(20)
S.checkpoint = slow
def run(name):
    try: res[name] = again(out, extra={"item/blue-snail-shell/index.html": PAGE % ("item", "blue-snail-shell")} if name == "first" else None)
    except Exception as e: res[name] = (None, repr(e))
t1 = threading.Thread(target=run, args=("first",), name="first"); t1.start(); hold.wait(20)
run("second"); mid = snapshot(out); go.set(); t1.join(30); S.checkpoint = lambda *a, **k: None
ok("two builds at once: the second is refused and changes nothing while the first is working", res["second"][0] is None and "another build" in res["second"][1] and mid == before, res["second"])
ok("and the first finishes normally", res["first"][0] is not None and "item/blue-snail-shell/index.html" in built_files(out) and not stages(out), res["first"][1])
# the wrong folder
d = tempfile.mkdtemp(prefix="sbx"); mine = os.path.join(d, "my-documents"); os.makedirs(os.path.join(mine, "taxes")); open(os.path.join(mine, "taxes", "2026.txt"), "w").write("not a website")
shot = snapshot(mine); s, err, _ = plant({}, out=mine)
ok("pointed at an unrelated folder that already holds files: the build refuses and the folder is untouched", s is None and "did not make it" in err and snapshot(mine) == shot and not [n for n in os.listdir(d) if n != "my-documents"], (err, os.listdir(d)))
site_like = os.path.join(d, "looks-like-a-site"); os.makedirs(site_like); open(os.path.join(site_like, "index.html"), "w").write("someone else's site"); open(site_like + ".sitebuild.json", "w").write(json.dumps({"made_by": "sitebuild", "files": {"index.html": "0" * 64}}))
shot = snapshot(site_like); s, err, _ = plant({}, out=site_like)
ok("a folder with a build record that does not match its contents is not treated as this tool's", s is None and snapshot(site_like) == shot, err)
empty = os.path.join(d, "empty"); os.makedirs(empty); s, err, _ = plant({}, out=empty)
ok("an existing empty folder may be used", s is not None and built_files(empty), err)
f = os.path.join(d, "a-file"); open(f, "w").write("x"); s, err, _ = plant({}, out=f)
ok("pointed at a file: refused, and the file is untouched", s is None and open(f).read() == "x", err)
ln = os.path.join(d, "a-link"); os.symlink(mine, ln); s, err, _ = plant({}, out=ln)
ok("pointed at a link to another folder: refused, and the folder behind it is untouched", s is None and snapshot(mine) is not None and os.path.isfile(os.path.join(mine, "taxes", "2026.txt")), err)
for label, target in (("the home folder", os.path.expanduser("~")), ("the top of the disk", "/"), ("a folder that contains the repository", os.path.dirname(R))):
    try: S.build(target); r = "built"
    except S.BuildError as e: r = str(e)
    ok(f"pointed at {label}: refused", "must not be" in r, r)
tok_dir = os.path.join(d, "x.stage-foreign"); os.makedirs(tok_dir); open(os.path.join(tok_dir, "keep.txt"), "w").write("x")
ok("the removal helper refuses a staging-like folder without this build's token, and a site folder without a matching record", S.remove_ours(tok_dir, "abc") is False and S.remove_ours(mine) is False and os.path.isfile(os.path.join(tok_dir, "keep.txt")) and os.path.isdir(mine))
src = open(os.path.join(R, "tools", "sitebuild.py")).read()
ok("the builder has exactly one recursive removal, inside the helper that demands proof", src.count("rmtree(") == 1 and "def remove_ours" in src and src.index("def remove_ours") < src.index("shutil.rmtree(d)") < src.index("def guard_destination"), src.count("rmtree("))

# ---- approving a new public file is a deliberate, small step
d = tempfile.mkdtemp(prefix="sba"); root = os.path.join(d, "repo"); os.makedirs(os.path.join(root, "assets")); inv_path = os.path.join(d, "inv.json"); json.dump(RAW, open(inv_path, "w"))
def git(*a): return subprocess.run(["git", "-C", root, "-c", "user.name=t", "-c", "user.email=t@t"] + list(a), capture_output=True, text=True)
git("init", "-q"); open(os.path.join(root, "pricing.html"), "w").write("<p>made up</p>"); open(os.path.join(root, "assets", "notes.md"), "w").write("x"); os.makedirs(os.path.join(root, "tests")); open(os.path.join(root, "tests", "t.html"), "w").write("x"); os.symlink("/etc/hostname", os.path.join(root, "linked.html")); git("add", "-A")
ok("approve adds a tracked hand-made file to the inventory by its exact name", S.approve(["pricing.html"], inv_path, root) == ["pricing.html"] and "pricing.html" in json.load(open(inv_path))["public_exact"] and S.load_manifest(inv_path))
def refused(p):
    try: S.approve([p], inv_path, root); return ""
    except S.BuildError as e: return str(e)
ok("approve refuses a file type the site never serves", "never serves" in refused("assets/notes.md"), refused("assets/notes.md"))
ok("approve refuses a file in an internal folder", refused("tests/t.html") != "", refused("tests/t.html"))
ok("approve refuses a link", "link" in refused("linked.html"), refused("linked.html"))
ok("approve refuses a file that is not tracked", "not a tracked file" in refused("ghost.html"), refused("ghost.html"))
ok("approve refuses a path outside the repository", "plain relative path" in refused("../x.html"), refused("../x.html"))
ok("approve refuses a name that differs from an approved one only by capitals", "capital letters" in refused("Index.html") or "not a tracked file" in refused("Index.html"), refused("Index.html"))

SITE = os.environ.get("SITE")
if SITE:
    have = set(built_files(SITE))
    ok("the built folder holds exactly the public files and nothing else", sorted(have) == pub, (len(have), len(pub)))
    def exists(path, root_set):
        path = path.split("#")[0].split("?")[0]
        if path.endswith("/") or path == "": return (path + "index.html").lstrip("/") in root_set
        p = path.lstrip("/"); return p in root_set or (p + "/index.html") in root_set or (p + ".html") in root_set
    allrepo = set(real)
    href = re.compile(r'''(?:href|src)=["']([^"'#?][^"']*)["']''')
    missing_new, missing_both, checked, pages = {}, {}, 0, 0
    for f in sorted(have):
        if not f.endswith(".html"): continue
        pages += 1; t = open(os.path.join(SITE, f), encoding="utf-8", errors="ignore").read()
        for m in href.finditer(t):
            u = m.group(1)
            if re.match(r"^(https?:|//|mailto:|tel:|data:|javascript:|blob:)", u):
                mm = re.match(r"^https?://maplefm\.gg(/.*)?$", u)
                if not mm: continue
                u = mm.group(1) or "/"
            if "${" in u or "{{" in u or "'+" in u or "+'" in u: continue
            tgt = os.path.normpath(os.path.join("/" + os.path.dirname(f), u) if not u.startswith("/") else u).replace(os.sep, "/")
            if u.endswith("/") and not tgt.endswith("/"): tgt += "/"
            checked += 1
            if exists(tgt, have): continue
            (missing_both if not exists(tgt, allrepo) else missing_new)[tgt] = f
    print(f"     links and assets checked: {checked} in {pages} pages; missing only in the isolated build: {len(missing_new)}; already missing on today's site: {len(missing_both)}")
    ok("no link or asset on any page is missing in the isolated build that exists on today's site", not missing_new, sorted(missing_new.items())[:5])
    json.dump({"pages": pages, "links_checked": checked, "missing_only_in_isolated_build": sorted(missing_new), "already_missing_on_todays_site": sorted(missing_both)[:200], "already_missing_count": len(missing_both)}, open(os.path.join(os.path.dirname(os.path.abspath(SITE)), "link-check.json"), "w"), indent=1)
    sm = re.findall(r"<loc>https://maplefm\.gg(/[^<]*)</loc>", open(os.path.join(SITE, "sitemap.xml")).read())
    ok(f"every address in the sitemap ({len(sm)}) exists in the built folder", sm and all(exists(u, have) for u in sm), [u for u in sm if not exists(u, have)][:5])
    canon = 0; badc = []
    for f in sorted(have):
        if not f.endswith(".html"): continue
        m = re.search(r'<link rel="canonical" href="https://maplefm\.gg(/[^"]*)"', open(os.path.join(SITE, f), encoding="utf-8", errors="ignore").read(200000))
        if m:
            canon += 1
            if not exists(m.group(1), have): badc.append((f, m.group(1)))
    ok(f"every canonical address ({canon}) points at a page that is in the built folder", canon > 1000 and not badc, badc[:5])
    ok("the custom domain file says maplefm.gg", open(os.path.join(SITE, "CNAME")).read().strip() == "maplefm.gg")
    rb = open(os.path.join(SITE, "robots.txt")).read()
    ok("robots.txt still points at the sitemap", "Sitemap: https://maplefm.gg/sitemap.xml" in rb, rb[:200])
print(f"{P} passed, {F} failed"); sys.exit(1 if F else 0)

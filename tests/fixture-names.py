"""No real scanner in public code (Dec 19 2026). Smoke logs are public, and so is every tracked file: a fixture or a
line of code that uses a real scanner's name or install tag puts that person next to credits, pay or "same person"
flags in public. Tests use made-up scanners (pebblo, quillan, Brann, ...) instead.

The real names are never written here. They are read at run time from what is already public: the ranks ladder
(live branch data/ranks.json) and, while they are still on main, data/pay.json and data/payouts.json. A private list
can be added with FIXTURE_NAMES=/path/to/list (one name per line), for a local run.
Output is counts per file only; a matched name is never printed.

Three checks:
  1. tests/: no test file may hold more real names or tags than on the base, and a new test file holds none (Dec 25
     2026: a scanner who joined the ladder under an ordinary English word failed every pull request, though no test
     had changed). The count still in tests/ is printed beside it.
  2. every other tracked text file outside data/: no file may hold more than it does on the base (the pull request's
     target, or the commit before on a push to main). Old mentions are listed by count, new ones fail. A ratchet
     against the same name list on both sides, so a new scanner joining the ladder never fails an unrelated change.
  3. --path DIR: every file under DIR, none at all (a review package, downloaded logs or diagnostics before they go out).
Run: python3 tests/fixture-names.py          (exit 1 on a hit, or if the list or the base could not be read)
     python3 tests/fixture-names.py --path DIR
     FIXTURE_BASE=<commit> python3 tests/fixture-names.py   (compare with another base)
"""
import json, os, re, subprocess, sys, urllib.request

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
LIVE = "https://raw.githubusercontent.com/maplefm/maplefm.github.io/live/data/ranks.json"
# public crew names (assets/board.js CREW, the owner's own), "Guest" (every unlinked scanner's placeholder) and
# ladder names that are ordinary words in test code. No install tag is allowed (Dec 19 2026: the partner's left the
# site's code, so it left this list too)
ALLOW = {"maya", "partner", "jack", "matt", "jimmy", "guest", "click", "placements", "give"}
TAG = re.compile(r"^[0-9a-f]{4}$")
fails = 0


def ok(n, c, note=""):
    global fails
    print(("ok   " if c else "FAIL ") + n + (" | " + note if note else ""))
    if not c:
        fails += 1


def split(n):
    """'Name-1a2b' -> ('Name', '1a2b'); 'Name' -> ('Name', None)."""
    m = re.match(r"^(.+)-([0-9a-f]{4})$", n)
    return (m.group(1), m.group(2)) if m else (n, None)


def ranks_names():
    try:
        r = subprocess.run(["git", "-C", ROOT, "show", "origin/live:data/ranks.json"], capture_output=True, text=True, timeout=60)
        d = json.loads(r.stdout) if r.returncode == 0 and r.stdout.strip() else None
    except Exception:
        d = None
    if d is None:
        try:
            with urllib.request.urlopen(LIVE, timeout=60) as f:
                d = json.loads(f.read().decode())
        except Exception:
            return None
    out = set()
    for k in (d.get("who") or {}):
        out.update(x for x in split(k) if x)
    for part in ("fold", "as"):
        for k, v in (d.get(part) or {}).items():
            out.update(x for x in split(str(k)) + split(str(v)) if x)
    for s in d.get("stream") or []:
        if isinstance(s, str):
            out.add(s)
    return out


def pay_names():
    out = set()
    p = os.path.join(ROOT, "data", "pay.json")
    if os.path.isfile(p):
        d = json.load(open(p))
        for field in ("same_person", "rank_as"):
            for k, v in (d.get(field) or {}).items():
                out.update([str(k), str(v)])
        for field in ("unpaid_tags", "direct_pay", "owner_tags"):
            v = d.get(field)
            out.update(str(x) for x in (v if isinstance(v, list) else []))
        out.update(str(x) for x in ((d.get("rollover") or {}).get("hold") or []))
    p = os.path.join(ROOT, "data", "payouts.json")
    if os.path.isfile(p):
        d = json.load(open(p))
        if isinstance(d, dict):
            out.update(k for k in d if not k.startswith("_"))
    return out


def private_names():
    p = os.environ.get("FIXTURE_NAMES")
    return {l.strip() for l in open(p) if l.strip()} if p and os.path.isfile(p) else set()


PIC_VERSION = re.compile(r"\.(?:png|jpe?g|gif|webp|svg)\?v=$")
PRICE_ATTR = re.compile(r"\sdata-(?:p|v|typ)=\"$")


def scan_names(files, names, tags):
    """{file: {name or tag: hits}}: a whole word that is a real name (case-insensitive, 3+ letters) or a real install
    tag (exact), also as the start of a longer id ('1a2babcd' is install 1a2b). Two exceptions, and only these: a
    picture's version code, exactly 8 lower-case hex characters after ".png?v=" (or .jpg, .jpeg, .gif, .webp, .svg) that
    end at a quote, "&", "#" or the end of the text, is a cache code made from the picture's contents, not an id (Dec 26 2026: one began with a
    real tag by chance and stopped the item pages); and a price on a built page: four digits that are the whole value of data-p, data-v or data-typ in an .html file (Jan 1 2027:
    an item's price was by chance the four digits of a tag and stopped the item pages). Kept in memory only, never printed."""
    low = {n.lower() for n in names if len(n) >= 3 and n.lower() not in ALLOW}
    out = {}
    for f in files:
        try:
            s = open(f, encoding="utf-8").read()
        except (UnicodeDecodeError, OSError):
            continue
        c = {}
        for w in re.findall(r"[A-Za-z0-9_]+", s):
            if w.lower() in low:
                c[w.lower()] = c.get(w.lower(), 0) + 1
        for m in re.finditer(r"(?<![0-9A-Za-z])([0-9a-f]{4})(?![0-9])", s):
            w = m.group(1)
            pic_code = PIC_VERSION.search(s[max(0, m.start() - 8):m.start()]) and re.match(r"[0-9a-f]{8}(?=[\"'&#]|$)", s[m.start():])
            price = f.endswith(".html") and w.isdigit() and s[m.end():m.end() + 1] == '"' and PRICE_ATTR.search(s[max(0, m.start() - 12):m.start()])
            if w in tags and not pic_code and not price:
                c["#" + w] = c.get("#" + w, 0) + 1
        if c:
            out[f] = c
    return out


def scan(files, names, tags):
    """{file: hits}, the totals of scan_names."""
    return {f: sum(c.values()) for f, c in scan_names(files, names, tags).items()}


# the scanner itself, on made-up names first: a check that cannot find a planted name proves nothing
import tempfile
d = tempfile.mkdtemp()
open(os.path.join(d, "a.py"), "w").write('rows = [{"who": "Zorblax-9c9c", "credits": 12}]  # ZORBLAX again\n')
open(os.path.join(d, "b.mjs"), "w").write('const hid = "9c9cabcd"; // install 9c9c\n')
open(os.path.join(d, "c.py"), "w").write('ok("pebblo has 3 credits")  # made-up scanner\n')
h = scan([os.path.join(d, x) for x in ("a.py", "b.mjs", "c.py")], {"Zorblax"}, {"9c9c"})
ok("the scan finds a planted name and tag, in any case, and passes made-up ones", h == {os.path.join(d, "a.py"): 3, os.path.join(d, "b.mjs"): 2}, str(sorted(h.values())))
# a picture's 8-character version code that begins with a (made-up) tag is not counted; the same tag anywhere else on the
# page, or inside a ?v= of any other shape, still is
open(os.path.join(d, "v.html"), "w").write('<meta property="og:image" content="https://maplefm.gg/og/x.png?v=9c9cabcd">'
                                           '<img src="/i/y.webp?v=9c9c0f3e" alt="">\n')
open(os.path.join(d, "w.html"), "w").write('<a href="/earn.html?id=9c9cabcd">9c9cabcd</a>\n')
open(os.path.join(d, "x.html"), "w").write('<img src="/i/a.png?v=9c9cabc"><img src="/i/b.png?v=9c9cabcde"><img src="/i/c.png?v=9c9cABCD">'
                                           '<img src="/i/d.png?v=9c9cabcdx"><img src="/i/f.png?v=9c9cabcd."><script src="/a.js?v=9c9cabcd"></script><a href="/p?v=9c9cabcd">x</a>'
                                           '<img src="/i/e.png?w=2&v=9c9cabcd">\n')
h = scan([os.path.join(d, x) for x in ("v.html", "w.html", "x.html")], {"Zorblax"}, {"9c9c"})
ok("only a picture's 8-hex ?v= code is passed: the tag as a bare id, in a link, or in a ?v= of any other shape still counts",
   h == {os.path.join(d, "w.html"): 2, os.path.join(d, "x.html"): 8}, str(sorted(h.values())))

# a price on a built page that is by chance the four digits of a (made-up) tag is not counted; the same digits as a name's
# tag, an id, in text, in another attribute, as part of a longer value or in code still are
open(os.path.join(d, "p.html"), "w").write('<li data-n="red potion" data-p="9191" data-v="9191"><tr data-typ="9191">\n')
open(os.path.join(d, "q.html"), "w").write('<b data-who="9191" data-p="9191abcd" data-v="Zed-9191" data-px="9191" xdata-p="9191">9191</b><a href="?id=9191">x</a>\n')
open(os.path.join(d, "q.js"), "w").write('el.innerHTML = \'<li data-p="9191">\'; var T = { "9191": 1 };\n')
h = scan([os.path.join(d, x) for x in ("p.html", "q.html", "q.js")], {"Zorblax"}, {"9191"})
ok("only a built page's price of four digits is passed: the same digits as an id, in text, in code or in any other attribute still count",
   h == {os.path.join(d, "q.html"): 7, os.path.join(d, "q.js"): 2}, str(sorted(h.values())))


def ratchet(base, new, files, words, tags):
    """[(file, base hits, new hits)] for every file in which any one real name or tag stands more often than on the
    base (Dec 25 2026, 02's F1: per file only, swapping an ordinary-word name for another real name kept the total and
    passed). Second value: {file: total hits} on the new side."""
    hb = scan_names([os.path.join(base, f) for f in files if os.path.isfile(os.path.join(base, f))], words, tags)
    hn = scan_names([os.path.join(new, f) for f in files], words, tags)
    hb = {os.path.relpath(k, base): v for k, v in hb.items()}
    hn = {os.path.relpath(k, new): v for k, v in hn.items()}
    up = sorted((f, sum(hb.get(f, {}).values()), sum(c.values())) for f, c in hn.items()
                if any(k > hb.get(f, {}).get(w, 0) for w, k in c.items()))
    return up, {f: sum(c.values()) for f, c in hn.items()}


# the ratchet on made-up files: same count passes, one more fails, a new file with a tag fails, fewer passes, and a
# tag table like the one that left assets/board.js on Dec 19 2026 (P7) is caught if it comes back
b, n = tempfile.mkdtemp(), tempfile.mkdtemp()
for root, body in ((b, {"x.js": "// Zorblax read it\n", "y.py": "a = 1\n", "z.js": "// zorblax, zorblax\n", "board.js": "var CREW = [];\n"}),
                   (n, {"x.js": "// Zorblax read it\n", "y.py": "a = 1  # zorblax\n", "z.js": "// zorblax\n", "board.js": 'var CREW = [];\nvar OFF_LADDER = { "9c9c": 1 };\n', "w.md": "install 9c9c\n"})):
    for f, t in body.items():
        open(os.path.join(root, f), "w").write(t)
up, _ = ratchet(b, n, ["x.js", "y.py", "z.js", "board.js", "w.md"], {"Zorblax"}, {"9c9c"})
ok("the ratchet fails only what grew: a new name, a new file with a tag, a returning tag table",
   up == [("board.js", 0, 1), ("w.md", 0, 1), ("y.py", 0, 1)], str([(a, c, e) for a, c, e in up]))

# tests/ on made-up files: a ladder name that is an ordinary word already in a test passes; the same word added once
# more, a planted name in an existing test and a planted name in a new test file each fail
tb, tn = tempfile.mkdtemp(), tempfile.mkdtemp()
for root, body in ((tb, {"t1.py": "ponder = 1  # ponder it\n", "t2.mjs": "// nothing here\n"}),
                   (tn, {"t1.py": "ponder = 1  # ponder it\n", "t2.mjs": "// nothing here\n", "t3.py": "x = 1\n"}),):
    for f, t in body.items():
        open(os.path.join(root, f), "w").write(t)
same, _ = ratchet(tb, tn, ["t1.py", "t2.mjs", "t3.py"], {"Ponder", "Zorblax"}, set())
ok("tests: a new ladder name that is an ordinary word already in a test does not fail an unrelated change", same == [], str(same))
open(os.path.join(tn, "t1.py"), "w").write("ponder = 1  # ponder it, ponder\n")
open(os.path.join(tn, "t2.mjs"), "w").write("// Zorblax scanned it\n")
open(os.path.join(tn, "t3.py"), "w").write('rows = [{"who": "zorblax"}]\n')
up, _ = ratchet(tb, tn, ["t1.py", "t2.mjs", "t3.py"], {"Ponder", "Zorblax"}, set())
ok("tests: the word once more, a planted name in an old test and one in a new test file all fail",
   sorted(f for f, _, _ in up) == ["t1.py", "t2.mjs", "t3.py"], str(up))
open(os.path.join(tn, "t1.py"), "w").write("ponder = 1  # Zorblax it\n")
open(os.path.join(tn, "t2.mjs"), "w").write("// nothing here\n")
open(os.path.join(tn, "t3.py"), "w").write("x = 1\n")
up, _ = ratchet(tb, tn, ["t1.py", "t2.mjs", "t3.py"], {"Ponder", "Zorblax"}, set())
ok("tests: one ordinary-word match swapped for a planted real name fails, though the file's total stayed the same (02's F1)",
   [f for f, _, _ in up] == ["t1.py"], str(up))

names = ranks_names()
ok("the public ranks ladder was read (a check that could not read it is not a pass)", bool(names), "" if names else "could not read " + LIVE)
names = (names or set()) | pay_names() | private_names()
tags = {n for n in names if TAG.match(n) and n not in ALLOW}
words = {n for n in names if not TAG.match(n)}
TEXT = r"\.(py|mjs|cjs|js|json|txt|md|sh|ya?ml|html|css|toml)$"

if "--path" in sys.argv:
    top = sys.argv[sys.argv.index("--path") + 1]
    files = [os.path.join(r, f) for r, _, fs in os.walk(top) for f in fs]
    hits = scan(files, words, tags)
    ok("no real scanner name or install tag in %d files under the given folder (%d names, %d tags checked)" % (len(files), len(words), len(tags)),
       not hits and bool(files), "; ".join("%s: %d" % (os.path.relpath(f, top), c) for f, c in sorted(hits.items())) or ("" if files else "no files"))
    sys.exit(1 if fails else 0)

tracked = subprocess.run(["git", "-C", ROOT, "ls-files"], capture_output=True, text=True).stdout.split()
testfiles = [f for f in tracked if f.startswith("tests/") and re.search(r"\.(py|mjs|cjs|js|json|txt|md|sh|ya?ml)$", f) and not f.endswith("fixture-names.py")]

# the rest of the public code, against the base
pub = [f for f in tracked if not f.startswith(("tests/", "data/")) and re.search(TEXT, f)]
ref = os.environ.get("FIXTURE_BASE") or (("origin/" + os.environ["GITHUB_BASE_REF"]) if os.environ.get("GITHUB_BASE_REF") else ("HEAD~1" if os.environ.get("GITHUB_ACTIONS") else "origin/main"))
fetch_err = []


def fetch(*args):
    """git fetch, up to 3 tries 10 s apart (a GitHub host blip must not read as "no base"); keeps git's last error."""
    for i in range(3):
        try:
            r = subprocess.run(["git", "-C", ROOT, "fetch", "-q"] + list(args), capture_output=True, timeout=300)
            if r.returncode == 0:
                return True
            fetch_err.append(r.stderr.decode(errors="replace").strip()[-160:])
        except subprocess.TimeoutExpired:
            fetch_err.append("git fetch timed out after 300 s")
        if i < 2:
            __import__("time").sleep(10)
    return False


if os.environ.get("GITHUB_ACTIONS") and not os.environ.get("FIXTURE_BASE"):
    if os.environ.get("GITHUB_BASE_REF"):
        fetch("--depth=1", "origin", os.environ["GITHUB_BASE_REF"] + ":refs/remotes/origin/" + os.environ["GITHUB_BASE_REF"])
    else:
        # a push: compare with what the branch held before it (the event's "before"), fetched alone at depth 1. A bare
        # "fetch --deepen=1 origin" pulls every branch, the live data branch too: 266 s on Dec 19 2026, and Smoke on
        # main ran past its 25 minutes
        before = ""
        try:
            before = str(json.load(open(os.environ["GITHUB_EVENT_PATH"])).get("before") or "")
        except Exception:
            pass
        if not (re.fullmatch(r"[0-9a-f]{40}", before) and before.strip("0")):
            # a scheduled or hand-started run has no "before": compare with this commit's first parent. A depth-1
            # checkout still holds the commit object, and its "parent" line names the parent, so that one commit is
            # fetched alone like "before" above. (Dec 20 2026: the first scheduled Smoke failed "HEAD~1 not a valid
            # object name"; the old --depth=2 fetch of the tip gave no reason. Now git's error is kept and shown.)
            head = subprocess.run(["git", "-C", ROOT, "cat-file", "-p", "HEAD"], capture_output=True, text=True).stdout
            m = re.search(r"^parent ([0-9a-f]{40})$", head, re.M)
            before = m.group(1) if m else ""
        if before:
            fetch("--depth=1", "origin", before)
            ref = before
base = tempfile.mkdtemp()
arc = subprocess.run("git -C '%s' archive '%s' -- . ':!data' | tar -x -C '%s'" % (ROOT, ref, base), shell=True, capture_output=True, timeout=600)
ok("the base (%s) was read (a ratchet with nothing to compare is not a pass)" % ref, arc.returncode == 0 and os.path.isdir(os.path.join(base, "assets")),
   (arc.stderr.decode(errors="replace")[-200:] + (" | git fetch: " + fetch_err[-1] if fetch_err else "")))
if arc.returncode == 0:
    up, now = ratchet(base, ROOT, pub, words, tags)
    ok("no real scanner name or install tag stands more often in any public file than on %s (%d files checked; totals shown)" % (ref, len(pub)),
       not up, "; ".join("%s: %d -> %d" % (f, a, c) for f, a, c in up))
    print("     older mentions still in public code: %d in %d files (counts only; lower them, never raise them)" % (sum(now.values()), len(now)))
    up, now = ratchet(base, ROOT, testfiles, words, tags)
    ok("no real scanner name or install tag stands more often in any test file than on %s, and no new test file holds one (%d files, %d names, %d tags checked; totals shown)" % (ref, len(testfiles), len(words), len(tags)),
       not up, "; ".join("%s: %d -> %d" % (f, a, c) for f, a, c in up))
    print("     matches still in tests: %d in %d files (counts only; a name that is also an ordinary word goes in ALLOW, a real name is replaced)" % (sum(now.values()), len(now)))
sys.exit(1 if fails else 0)

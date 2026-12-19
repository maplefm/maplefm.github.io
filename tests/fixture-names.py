"""No real scanner in a test (Dec 19 2026). Smoke logs are public, and so is every file under tests/: a fixture that
uses a real scanner's name or install tag puts that person next to credits, pay or "same person" flags in public.
Tests use made-up scanners (pebblo, quillan, Brann, ...) instead.

The real names are never written here. They are read at run time from what is already public: the ranks ladder
(live branch data/ranks.json) and, while they are still on main, data/pay.json and data/payouts.json. A private list
can be added with FIXTURE_NAMES=/path/to/list (one name per line), for a local run.
Output is counts per file only; a matched name is never printed.
Run: python3 tests/fixture-names.py          (exit 1 if a real name is in a test, or if the list could not be read)
"""
import json, os, re, subprocess, sys, urllib.request

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
LIVE = "https://raw.githubusercontent.com/maplefm/maplefm.github.io/live/data/ranks.json"
# public crew names (assets/board.js CREW, the owner's own), "Guest" (every unlinked scanner's placeholder) and
# ladder names that are ordinary words in test code; 7dae is the owner's partner's install, fixed in the site's own code
ALLOW = {"maya", "partner", "jack", "matt", "jimmy", "guest", "click", "placements", "7dae"}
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


def scan(files, names, tags):
    """{file: hits}: a whole word that is a real name (case-insensitive, 3+ letters) or a real install tag (exact),
    also as the start of a longer id ('1a2babcd' is install 1a2b)."""
    low = {n.lower() for n in names if len(n) >= 3 and n.lower() not in ALLOW}
    out = {}
    for f in files:
        try:
            s = open(f, encoding="utf-8").read()
        except (UnicodeDecodeError, OSError):
            continue
        n = sum(1 for w in re.findall(r"[A-Za-z0-9_]+", s) if w.lower() in low)
        n += sum(1 for w in re.findall(r"(?<![0-9A-Za-z])([0-9a-f]{4})(?![0-9])", s) if w in tags)
        if n:
            out[f] = n
    return out


# the scanner itself, on made-up names first: a check that cannot find a planted name proves nothing
import tempfile
d = tempfile.mkdtemp()
open(os.path.join(d, "a.py"), "w").write('rows = [{"who": "Zorblax-9c9c", "credits": 12}]  # ZORBLAX again\n')
open(os.path.join(d, "b.mjs"), "w").write('const hid = "9c9cabcd"; // install 9c9c\n')
open(os.path.join(d, "c.py"), "w").write('ok("pebblo has 3 credits")  # made-up scanner\n')
h = scan([os.path.join(d, x) for x in ("a.py", "b.mjs", "c.py")], {"Zorblax"}, {"9c9c"})
ok("the scan finds a planted name and tag, in any case, and passes made-up ones", h == {os.path.join(d, "a.py"): 3, os.path.join(d, "b.mjs"): 2}, str(sorted(h.values())))

names = ranks_names()
ok("the public ranks ladder was read (a check that could not read it is not a pass)", bool(names), "" if names else "could not read " + LIVE)
names = (names or set()) | pay_names() | private_names()
tags = {n for n in names if TAG.match(n) and n not in ALLOW}
words = {n for n in names if not TAG.match(n)}
files = subprocess.run(["git", "-C", ROOT, "ls-files", "tests"], capture_output=True, text=True).stdout.split()
files = [os.path.join(ROOT, f) for f in files if re.search(r"\.(py|mjs|cjs|js|json|txt|md|sh|ya?ml)$", f) and not f.endswith("fixture-names.py")]
hits = scan(files, words, tags)
ok("no real scanner name or install tag in %d test files (%d names, %d tags checked)" % (len(files), len(words), len(tags)),
   not hits, "; ".join("%s: %d" % (os.path.relpath(f, ROOT), n) for f, n in sorted(hits.items())))
sys.exit(1 if fails else 0)

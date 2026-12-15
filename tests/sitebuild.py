#!/usr/bin/env python3
"""Publication regression tests for tools/sitebuild.py. Everything planted here is made up.
  python3 tests/sitebuild.py            the rules against this repository, and planted files against the rules
  SITE=<built _site> python3 tests/sitebuild.py    also checks every link, the sitemap and the canonical addresses in a built folder"""
import os, re, sys, json, shutil, tempfile, subprocess
R = os.path.dirname(os.path.dirname(os.path.abspath(__file__))); sys.path.insert(0, os.path.join(R, "tools"))
import sitebuild as S
P = F = 0
def ok(name, cond, detail=""):
    global P, F
    if cond: P += 1; print("ok  ", name)
    else: F += 1; print("FAIL", name, "|", str(detail)[:300])

rules, never = S.load_rules()
real = S.tracked(R)
cls, bad = S.classify(real, rules, never)
pub = sorted(f for f, (k, _) in cls.items() if k == "public"); internal = sorted(f for f, (k, _) in cls.items() if k == "internal")
ok("every tracked file is classified: none falls through", not bad, bad[:3])
ok("nothing under tests, tools, worker or the workflows folder is public", not any(f.startswith(("tests/", "tools/", "worker/", ".github/")) for f in pub))
ok("no recorded test data is public", not any("fixtures/" in f or f.endswith(".gz") for f in pub))
ok("the test pack exists in the repository and is internal", any(f.startswith("tests/fixtures/") for f in internal))
ok("the site's essentials are public", all(x in pub for x in ("index.html", "404.html", "CNAME", ".nojekyll", "robots.txt", "sitemap.xml", "assets/board.min.js", "assets/board.min.css", "data/itemdb.json", "download/FMWatcher.zip", "builds/discord.json")))
ok("no Markdown, workflow, server setting or node test file is public", not any(f.endswith((".md", ".yml", ".toml", ".cjs", ".mjs")) for f in pub))
ok("Python is public only where the scanner's own published source is", all(f.startswith(("download/source/", "download/stream/", "scan/")) for f in pub if f.endswith(".py")), [f for f in pub if f.endswith(".py") and not f.startswith(("download/", "scan/"))][:3])

def plant(extra, rules_json=None):
    """Build from a throwaway copy of a few real files plus planted ones. Returns (summary or None, error text, out dir)."""
    d = tempfile.mkdtemp(prefix="sb"); out = os.path.join(d, "out", "_site"); root = os.path.join(d, "repo"); os.makedirs(root)
    base = ["index.html", "404.html", "CNAME", ".nojekyll", "robots.txt", "sitemap.xml", "assets/board.min.js"]
    for f in base: os.makedirs(os.path.dirname(os.path.join(root, f)) or root, exist_ok=True); shutil.copyfile(os.path.join(R, f), os.path.join(root, f))
    for f, body in extra.items():
        p = os.path.join(root, f); os.makedirs(os.path.dirname(p) or root, exist_ok=True)
        if body is None: os.symlink("/etc/hostname", p)
        else: open(p, "w").write(body)
    rp = None
    if rules_json: rp = os.path.join(d, "rules.json"); json.dump(rules_json, open(rp, "w"))
    try: s = S.build(out, root=root, files=base + list(extra), rules_path=rp); err = ""
    except S.BuildError as e: s, err = None, str(e)
    return s, err, out
def built_files(out): return sorted(os.path.relpath(os.path.join(a, n), out) for a, _, ns in os.walk(out) for n in ns) if os.path.isdir(out) else []

SECRET = "PLANTED-SYNTHETIC-MARKER-7f3a"
s, err, out = plant({"tests/fixtures/made-up/answers.json.gz": SECRET, "tests/made-up-test.cjs": SECRET})
ok("a synthetic test fixture is classified internal and does not enter the build", s is not None and not any("fixtures" in f or "tests" in f for f in built_files(out)), err or built_files(out))
ok("and its contents are nowhere in the built folder", s is not None and not any(SECRET in open(os.path.join(out, f), errors="ignore").read() for f in built_files(out)))
for name, files in (("a synthetic private development document at the top level", {"PRIVATE-NOTES-made-up.md": SECRET}),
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
                    ("a file whose name climbs out of the repository", {})):
    if name.startswith("a file whose name climbs"):
        c2, b2 = S.classify(["../outside.html", "assets/../../x.html", "/etc/passwd"], rules, never); stopped, wrote = len(b2) == 3, False
    else:
        s, err, out = plant(files); stopped = s is None; wrote = bool(built_files(out))
    ok(f"{name}: the build stops and publishes nothing", stopped and not wrote, (err, built_files(out)[:3]) if not name.startswith("a file whose") else b2)
# the second lock: a mistaken rule that calls test data public still cannot publish it
loose = {"rules": [["^tests/", "public", "a mistake"], ["^assets/", "public", "x"], ["^(CNAME|\\.nojekyll|robots\\.txt|sitemap\\.xml)$", "public", "x"], ["^[a-z0-9-]+\\.html$", "public", "x"]], "never_public": json.load(open(os.path.join(R, "site-publish.json")))["never_public"]}
s, err, out = plant({"tests/fixtures/made-up/answers.json.gz": SECRET}, rules_json=loose)
ok("a mistaken rule that calls the tests folder public: the second lock stops the build", s is None and "recorded test data" in err and not built_files(out), err)
s, err, out = plant({}, rules_json={"rules": [["^assets/", "public", "x"]], "never_public": []})
ok("rules that leave any file unmatched stop the build, rather than publishing or skipping it quietly", s is None and "matches no rule" in err, err)
s, err, out = plant({"guides/new-guide.html": "<p>made up</p>", "data/fmmini/99.png": "x"})
ok("a new page and a new picture of kinds already approved are published without a rule change", s is not None and "guides/new-guide.html" in built_files(out) and "data/fmmini/99.png" in built_files(out), err)
try: S.build(R); refused = False
except S.BuildError: refused = True
ok("the builder refuses to write into the repository itself", refused)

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

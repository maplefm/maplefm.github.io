"""Every page in the site links to, and loads, only files that exist (directive v3.0 section 25, Dec 22 2026).

tests/links.py checks the item, monster, map and quest pages that tools/itempages.py builds. This one checks every
tracked page: the front page, membership, terms, builds, guides, admin, error pages and the rest. Each href, src and
srcset in the HTML, and each url() in the site's stylesheets, must point to a file in this checkout. Links that a
page's script writes at run time are left to the browser checks. No network and no browser: about 3 seconds.

A link that exists can still go to the wrong place (owner, Dec 22 review section 27: "correct destination, correct item
identity"). So a link whose words name an item, card, monster or quest must land on the page with that name: the words
must contain the page's heading, or the heading the words (minus "price"). Generic words ("Free Market · typical 3,500")
are left out; map links are left out because they often carry an NPC's name.

  python3 tests/sitelinks.py             check the checkout; exit 1 on any missing target
  python3 tests/sitelinks.py --selftest  plant a broken link of each kind in a copy and demand each is caught"""
import collections, html, os, re, shutil, subprocess, sys, tempfile, urllib.parse

HERE = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SKIP = ("tests/", "worker", "node_modules/", ".github/")
ATTR = re.compile(r"""\b(href|src|srcset|poster)\s*=\s*(?:"([^"]*)"|'([^']*)')""", re.I)
CSSURL = re.compile(r"""url\(\s*(?:"([^"]*)"|'([^']*)'|([^)'"\s]+))\s*\)""")
SCRIPT = re.compile(r"<script\b[^>]*>.*?</script>", re.S | re.I)
STYLE_TAG = re.compile(r"<style\b[^>]*>(.*?)</style>", re.S | re.I)
COMMENT = re.compile(r"<!--.*?-->", re.S)
NAMED = re.compile(r'<a\b[^>]*\bhref="(/(?:item|c|monster|quest)/[^"#?]+/)"[^>]*>(.*?)</a>', re.S | re.I)
HEAD = re.compile(r"<h1\b[^>]*>(.*?)</h1>", re.S | re.I)
TAGS = re.compile(r"<[^>]+>")
OUTSIDE = re.compile(r"^(?:[a-z][a-z0-9+.-]*:|//|#|\{|\$|data:)", re.I)   # other sites, schemes, in-page anchors, templates


def tracked(root, pattern):
    out = subprocess.run(["git", "-C", root, "ls-files", pattern], capture_output=True, text=True)
    if out.returncode:   # a copy made for the self-test has no git: walk it instead
        ext = pattern.lstrip("*")
        return sorted(os.path.relpath(os.path.join(d, f), root) for d, _, fs in os.walk(root) for f in fs if f.endswith(ext))
    return out.stdout.split()


def exists(root, path):
    p = urllib.parse.unquote(path).lstrip("/")
    if not p: return True
    f = os.path.join(root, p)
    return os.path.isfile(f) or os.path.isfile(os.path.join(f, "index.html"))


def target(page, url):
    """The site path a link on `page` points to, or None when it leaves the site or is only an anchor."""
    url = url.strip()
    if not url or OUTSIDE.match(url) or "${" in url: return None
    path = url.split("#", 1)[0].split("?", 1)[0]
    if not path: return None
    if path.startswith("/"): return path
    return "/" + os.path.normpath(os.path.join(os.path.dirname(page), path)).replace(os.sep, "/")


def urls_in_html(text):
    text = SCRIPT.sub("", COMMENT.sub("", text))
    for m in ATTR.finditer(text):
        v = m.group(2) if m.group(2) is not None else m.group(3)
        if m.group(1).lower() == "srcset":
            for part in v.split(","):
                part = part.strip().split(" ")[0]
                if part: yield part
        else: yield v
    for css in STYLE_TAG.findall(text):
        for m in CSSURL.finditer(css): yield next(g for g in m.groups() if g is not None)


def heading(root, path, cache):
    if path not in cache:
        f = os.path.join(root, urllib.parse.unquote(path).strip("/"), "index.html")
        try: m = HEAD.search(open(f, encoding="utf-8", errors="replace").read())
        except OSError: m = None
        h = re.sub(r"\s+", " ", html.unescape(TAGS.sub(" ", m.group(1)))).strip().lower() if m else None
        cache[path] = re.sub(r" prices?$", "", h) if h else None
    return cache[path]


def wrong_places(root, pages):
    """Named links whose target page carries another name: {(href, words): [pages]} and how many were compared."""
    wrong, n, cache = collections.defaultdict(list), 0, {}
    for page in pages:
        text = SCRIPT.sub("", COMMENT.sub("", open(os.path.join(root, page), encoding="utf-8", errors="replace").read()))
        for href, inner in NAMED.findall(text):
            words = re.sub(r"\s+", " ", html.unescape(TAGS.sub(" ", inner))).strip()
            if not words or len(words) > 60 or words.startswith("Free Market"): continue
            h = heading(root, href, cache)
            if not h: continue
            n += 1
            w = words.lower()
            if h not in w and w not in h: wrong[(href, words)].append(page)
    return wrong, n


def check(root):
    bad, n = collections.defaultdict(list), 0
    pages = [f for f in tracked(root, "*.html") if not f.startswith(SKIP)]
    for page in pages:
        for u in urls_in_html(open(os.path.join(root, page), encoding="utf-8", errors="replace").read()):
            t = target(page, u)
            if t is None: continue
            n += 1
            if not exists(root, t): bad[t].append(page)
    sheets = [f for f in tracked(root, "*.css") if not f.startswith(SKIP)]
    for css in sheets:
        for m in CSSURL.finditer(open(os.path.join(root, css), encoding="utf-8", errors="replace").read()):
            t = target(css, next(g for g in m.groups() if g is not None))
            if t is None: continue
            n += 1
            if not exists(root, t): bad[t].append(css)
    return pages, sheets, n, bad


def report(root):
    pages, sheets, n, bad = check(root)
    print(f"{len(pages):,} pages and {len(sheets)} stylesheets, {n:,} links and files checked, {len(bad)} missing")
    for t, where in sorted(bad.items(), key=lambda x: -len(x[1]))[:30]:
        print(f"  missing {t}  (on {len(where)}: {', '.join(where[:3])})")
    wrong, m = wrong_places(root, pages)
    print(f"{m:,} links that name an item, card, monster or quest; {len(wrong)} land on a page with another name")
    for (href, words), where in sorted(wrong.items(), key=lambda x: -len(x[1]))[:30]:
        print(f"  wrong place: \"{words}\" goes to {href}  (on {len(where)}: {', '.join(where[:3])})")
    return 1 if bad or wrong else 0


def selftest():
    """Each planted defect must make check() name exactly that target; the untouched copy must pass."""
    fails = 0
    def ok(name, good, note=""):
        nonlocal fails; fails += not good; print(("ok   " if good else "FAIL ") + name + ("" if good else " | " + str(note)))
    with tempfile.TemporaryDirectory() as d:
        os.makedirs(os.path.join(d, "guide", "a")); os.makedirs(os.path.join(d, "assets")); os.makedirs(os.path.join(d, "i"))
        for f in ("assets/site.css", "i/logo.png", "i/logo@2x.png", "guide/a/pic.png", "favicon.ico"): open(os.path.join(d, f), "w").write("x")
        open(os.path.join(d, "assets/site.css"), "w").write('body{background:url("/i/logo.png")}')
        good = ('<a href="/guide/a/">guide</a><a href="/guide/a/?q=1#top">same, with a query and anchor</a>'
                '<a href="#here">anchor</a><a href="https://example.org/x">out</a><a href="mailto:x@example.org">mail</a>'
                '<img src="/i/logo.png" srcset="/i/logo.png 1x, /i/logo@2x.png 2x"><link rel="stylesheet" href="assets/site.css">'
                '<script>var u = "/made/at/run/time";</script><!-- <a href="/commented/out"> -->'
                '<style>.c{background:url(/i/logo.png)}</style>')
        open(os.path.join(d, "index.html"), "w").write(good)
        open(os.path.join(d, "guide/a/index.html"), "w").write('<img src="pic.png"><a href="../../">home</a>')
        for slug, name in (("red-potion", "Red Potion"), ("blue-potion", "Blue Potion")):
            os.makedirs(os.path.join(d, "item", slug)); open(os.path.join(d, "item", slug, "index.html"), "w").write("<h1>%s price</h1>" % name)
        named = '<a href="/item/red-potion/">Red Potion</a><a href="/item/blue-potion/"><b>Blue Potion</b> Lv 1</a><a href="/item/red-potion/">Free Market · typical 50</a>'
        good += named
        open(os.path.join(d, "index.html"), "w").write(good)
        _, _, n, bad = check(d)
        ok("an untouched copy passes, with queries, anchors, other sites, script and comments left alone", not bad and n >= 8, dict(bad))
        wrong, m = wrong_places(d, ["index.html"])
        ok("named links on the right pages pass; generic price words are left out", not wrong and m == 2, (dict(wrong), m))
        open(os.path.join(d, "index.html"), "w").write(good.replace('<a href="/item/blue-potion/"><b>Blue', '<a href="/item/red-potion/"><b>Blue'))
        wrong, m = wrong_places(d, ["index.html"])
        ok("caught: a link named Blue Potion that opens Red Potion's page", list(wrong) == [("/item/red-potion/", "Blue Potion Lv 1")], dict(wrong))
        open(os.path.join(d, "index.html"), "w").write(good)
        PLANTS = [
            ("a link to a page that doesn't exist", "index.html", good + '<a href="/gone/">x</a>', "/gone/"),
            ("a picture that doesn't exist", "index.html", good + '<img src="/i/missing.png">', "/i/missing.png"),
            ("a second-size picture that doesn't exist", "index.html", good.replace("/i/logo@2x.png 2x", "/i/nope@2x.png 2x"), "/i/nope@2x.png"),
            ("a relative link one folder off", "guide/a/index.html", '<img src="../pic.png">', "/guide/pic.png"),
            ("a stylesheet that doesn't exist", "index.html", good.replace("assets/site.css", "assets/old.css"), "/assets/old.css"),
            ("a background picture in a page's style", "index.html", good.replace("url(/i/logo.png)", "url(/i/bg.png)"), "/i/bg.png"),
            ("a background picture in a stylesheet", "assets/site.css", 'body{background:url("../i/gone.png")}', "/i/gone.png"),
            ("a link in single quotes", "index.html", good + "<a href='/also/gone'>x</a>", "/also/gone"),
        ]
        for name, f, text, want in PLANTS:
            keep = open(os.path.join(d, f)).read()
            open(os.path.join(d, f), "w").write(text)
            try: _, _, _, bad = check(d)
            except Exception as e: bad = {"crashed": [repr(e)]}
            ok("caught: " + name, list(bad) == [want], dict(bad))
            open(os.path.join(d, f), "w").write(keep)
    print("%d failed" % fails if fails else "all passed")
    return 1 if fails else 0


if __name__ == "__main__":
    sys.exit(selftest() if "--selftest" in sys.argv else report(sys.argv[1] if len(sys.argv) > 1 else HERE))

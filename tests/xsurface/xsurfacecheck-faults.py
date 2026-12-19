"""Planted faults for tools/xsurfacecheck.py (the built-site price check). Synthetic summary, synthetic pages: no real data.

Each fault changes one surface. The check must name that surface (exit 1 and a DISAGREE line for it). Exit 2 (could not
run) never counts as a catch.     python3 tests/xsurface/xsurfacecheck-faults.py
"""
import json, os, re, shutil, subprocess, sys, tempfile

HERE = os.path.dirname(os.path.abspath(__file__))
TOOL = os.path.join(HERE, "..", "..", "tools", "xsurfacecheck.py")


def short(n):  # the board's own rule for big numbers (assets/board.js short()), restated
    if n >= 999.5e6: return ("%.2f" % (n / 1e9)).rstrip("0").rstrip(".") + "B"
    if n >= 999.5e3: return (("%.1f" if n >= 9.95e6 else "%.2f") % (n / 1e6)).rstrip("0").rstrip(".") + "M"
    if n >= 1e4: return ("%.0f" % (n / 1e3) if n >= 99.95e3 else ("%.1f" % (n / 1e3)).replace(".0", "")) + "K"
    return "{:,}".format(int(n))


ITEMS = [("Syn Potion %d" % k, p) for k, p in enumerate([12, 140, 999, 9999, 12345, 99999, 140000, 999499, 1000000, 9949999, 10000000, 100000000, 110000000, 999900000, 2500000000])]
ITEMS.append(("Syn Scroll 10%", 1999))           # page name differs from the board name ("Syn Scroll: Greater")


def page(name, card, shown, zshown=None):
    z = '<section data-tab="Zenith"><p>Sells for <b class="mz">x</b> in Zenith. Typical <b class="mz">%s</b>. 3 Zenith sales seen.</p></section>' % zshown if zshown else ""
    return ('<script type="application/ld+json">{"@context": "https://schema.org", "@type": "WebPage", "name": %s, "url": "x"}</script>'
            '<a class="cta" href="/#item=%s">Open live card</a><div><span>Sells for</span><b id="t2" class="mz">%s</b></div>%s') % (json.dumps(name + " price"), card.replace(" ", "%20").replace(":", "%3A"), shown, z)


def build(d, fault):
    rows, zrows, search = [], [], []
    for name, p in ITEMS:
        bname = "Syn Scroll: Greater" if name == "Syn Scroll 10%" else name
        rows.append({"item": bname, "typ": p, "lo": p, "hi": p, "kind": "sale", "conf": "verified", "check": False, "salesN": 9})
        zrows.append({"item": bname, "typ": p * 2, "kind": "sale"})
        search.append([bname, "", 0, "Use", [], [], int(p), 9])
        shown, zs = short(p), short(p * 2)
        if fault == "page-off-10pct" and name == "Syn Potion 3": shown = short(p * 1.1)
        if fault == "page-finding-a" and name == "Syn Potion 11": shown = "1M"
        if fault == "page-lost-thousands" and name == "Syn Potion 4": shown = "12"
        if fault == "scroll-page-stale" and name == "Syn Scroll 10%": shown = "2,500"
        if fault == "zenith-shows-windia" and name == "Syn Potion 6": zs = short(p)
        slug = re.sub(r"[^a-z0-9]+", "-", name.lower()).strip("-")
        os.makedirs(os.path.join(d, "item", slug)); open(os.path.join(d, "item", slug, "index.html"), "w").write(page(name, bname, shown, zs))
    if fault == "search-off-by-one": search[2][6] += 1
    if fault == "page-for-unpriced-item":
        os.makedirs(os.path.join(d, "item", "syn-ghost")); open(os.path.join(d, "item", "syn-ghost", "index.html"), "w").write(page("Syn Ghost", "Syn Ghost", "5,000"))
    os.makedirs(os.path.join(d, "data")); json.dump({"v": 1, "i": search}, open(os.path.join(d, "data", "sitesearch.json"), "w"))
    pub = {"at": 1, "world": "Windia", "rows": rows, "public": True}
    vault = {"at": 1, "world": "Windia", "rows": [dict(r) for r in rows]}
    if fault == "public-differs-from-vault": pub["rows"][5] = dict(pub["rows"][5], typ=pub["rows"][5]["typ"] + 1)
    if fault == "forbidden-field": pub["secretlist"] = [{"name": "SynScanner"}]
    json.dump(pub, open(os.path.join(d, "pub.json"), "w")); json.dump(vault, open(os.path.join(d, "vault.json"), "w"))
    json.dump({"rows": zrows}, open(os.path.join(d, "z.json"), "w"))


FAULTS = [("page-off-10pct", "page"), ("page-finding-a", "page"), ("page-lost-thousands", "page"), ("scroll-page-stale", "page"),
          ("zenith-shows-windia", "zenith"), ("search-off-by-one", "search"), ("page-for-unpriced-item", "page"),
          ("public-differs-from-vault", "vault"), ("forbidden-field", "privacy")]


def run(d):
    env = dict(os.environ, XS_FORBID="secretlist")
    r = subprocess.run([sys.executable, TOOL, os.path.join(d, "pub.json"), d, "--zenith", os.path.join(d, "z.json"), "--vault", os.path.join(d, "vault.json")], capture_output=True, text=True, env=env)
    return r.returncode, r.stdout


d = tempfile.mkdtemp(); build(d, None); rc, out = run(d); shutil.rmtree(d)
print("BASE    clean synthetic site: %s" % ("passes" if rc == 0 else "DOES NOT PASS\n" + out));
if rc != 0: sys.exit(2)
caught = 0
for name, surf in FAULTS:
    d = tempfile.mkdtemp(); build(d, name); rc, out = run(d); shutil.rmtree(d)
    named = any(l.startswith("DISAGREE %-8s" % surf) for l in out.splitlines())
    hit = rc == 1 and named
    caught += hit
    print("%-7s %-26s wants %-8s exit=%d" % ("CAUGHT" if hit else "MISSED", name, surf, rc))
# could-not-run must never look like a pass
d = tempfile.mkdtemp(); rc, out = run(d); shutil.rmtree(d)
print("%-7s %-26s exit=%d (must be 2)" % ("OK" if rc == 2 else "WRONG", "no-pages-is-not-a-pass", rc)); caught += rc == 2
print("%d of %d planted faults caught for the right reason" % (caught, len(FAULTS) + 1))
sys.exit(0 if caught == len(FAULTS) + 1 else 1)

"""Planted faults for the rendered cross-surface checks (Cycle 6, owner section 9).

Each fault is one small edit to a copy of the real site (assets/board.js, its CSS) or the real Worker. The suite must
fail the NAMED check for it. A run that crashes, cannot start, or fails only some other check never counts as a catch.

    NODE_PATH=$(npm root -g) python3 tests/xsurface/xsurface-faults.py [fault-name ...]

Needs Node 22+ (node:sqlite) and Playwright with Chromium. About 2 minutes a fault.
"""
import os, re, shutil, subprocess, sys, tempfile

REPO = os.environ.get("REPO") or os.path.abspath(os.path.join(os.path.dirname(__file__), "..", ".."))
B, W, CSS = "assets/board.js", "worker/src/index.js", "assets/board.min.css"

# name, file, text to find (must be there exactly once), replacement, the check that must fail, what the fault stands for
# Dec 22 2026: two anchors moved with the B1 card and popup changes (PRs 1037, 1050): the glove read limit is now checked
# per line (ATT +4 a used slot) and an unread attack shows "ATT not read" in the row's tag. Price by stat is now the
# equipment card's value table (assets/equip-view.js), so the dropped-box fault drops a row there.
FAULTS = [
    ("short-drops-zeros", B, '(n / 1e6).toFixed(n >= 9.95e6 ? 1 : 2).replace(/(\\.\\d*?)0+$/, "$1")', '(n / 1e6).toFixed(n >= 9.95e6 ? 0 : 2).replace(/0+$/, "")',
     "x2", "Finding A's formatter bug moved into the live board: 100M shows as 1M"),
    ("card-cheapest-is-typical", B, "var cv = cheap.u;", "var cv = i.typ || cheap.u;",
     "x2", "the card's Cheapest now shows the typical price instead of the cheapest listing"),
    ("card-typical-off", B, 'hstat("Sells for", i.typ,', 'hstat("Sells for", i.typ * 1.1,',
     "x3", "the card's Sells for is 10% off the engine's typical"),
    ("card-last-sold-off", B, "if (lastS) hstat(\"Last sold · \" + ago(lastS.t), lastS.u,", "if (lastS) hstat(\"Last sold · \" + ago(lastS.t), lastS.u * 2,",
     "x4", "Last sold shows another number than the sale"),
    ("listing-row-wrong-price", B, 'var p = el("div", "p"); if (unread) { p.appendChild(el("small", "unk", "one or a bundle?")); p.title = MIXWHY; } else if (mixed && !(x.n > 1)) { p.appendChild(money(x.p)); p.appendChild(el("small", null, "for " + fmt(x.q))); } else p.appendChild(money(whole ? x.p : x.u));', 'var p = el("div", "p"); if (unread) { p.appendChild(el("small", "unk", "one or a bundle?")); p.title = MIXWHY; } else if (mixed && !(x.n > 1)) { p.appendChild(money(x.p)); p.appendChild(el("small", null, "for " + fmt(x.q))); } else p.appendChild(money(whole ? x.p : x.u * 1.5));',
     "x5", "a listing's own row shows a price it was not listed at"),
    ("board-row-wrong-price", B, "tc.appendChild(i.mix ? mixSay() : money(i.typ)); tr.appendChild(tc);\n      var cc", "tc.appendChild(i.mix ? mixSay() : money(i.typ * 3)); tr.appendChild(tc);\n      var cc",
     "x6", "the board's typical column disagrees with the card", [("sp.appendChild(el(\"span\", \"mz\", short(i.best)));", "sp.appendChild(el(\"span\", \"mz\", short(i.best * 3)));")]),
    ("impossible-read-accepted", B, "(x.ATT || 0) > used * 4", "(x.ATT || 0) > used * 12",
     "x7b", "a 30 ATT read that 5 slots cannot give is accepted as a real 30 ATT copy"),
    ("row-tag-wrong-attack", B, 'et = ev != null ? ev + " " + en :', 'et = ev != null ? (ev + 1) + " " + en :',
     "x7", "a listing row's tag shows another attack than the copy has"),
    ("unread-attack-is-zero", B, 'x.x ? en + " not read" : ""', 'x.x ? "0 " + en : ""',
     "x8", "Finding D in the live board: an attack nobody read shows as ATT 0"),
    ("stat-box-dropped", "assets/equip-view.js", "    LD.rows.forEach(function (r) {", "    LD.rows.filter(function (r) { return r.v !== 8; }).forEach(function (r) {",
     "x9", "Price by stat loses one exact value's box (as 9 to 11 ATT were lost)"),
    ("chart-drops-a-day", B, "if (dl.length >= 2) svg.appendChild(svgEl(\"polyline\", { points: dl.map(", "if (dl.length >= 2) svg.appendChild(svgEl(\"polyline\", { points: dl.slice(1).map(",
     "x10", "the price chart leaves out a day the engine has"),
    # since PR 1057 the public hold is one rule in worker/src/hold.js (isHeld), no longer a price cut in index.js
    ("no-member-head-start", "worker/src/hold.js", "  if (nowS >= h.end) return false;", "  return false;",
     "x11", "the Worker stops holding fresh deals back from the public"),
    # the old fault's closest match (thread 02, Dec 22): the Worker's price rule judges no listing a possible deal
    ("hold-price-rule-off", "worker/src/hold.js", "function by(price, bit) { if (u < price * HOLD_CUT) b |= B_COULD; if (price > 0 && u <= price * DEAL_CUT + 1) b |= bit; }",
     "function by(price, bit) { }",
     "x11", "the Worker's price rule no longer sees a cheap fresh listing as a possible deal, so it goes public at once"),
    ("club-loses-head-start", W, "const club = acct ? await isClub(acct, env) : false;", "const club = false;",
     "x13", "Club members stop getting the held deal"),
    ("search-wrong-price", B, "if (r.it && r.it.typ) { var sp = el(\"span\", \"sp\"); sp.appendChild(money(r.it.typ));", "if (r.it && r.it.typ) { var sp = el(\"span\", \"sp\"); sp.appendChild(money(r.it.typ * 10));",
     "x21", "search suggestions show a price the card does not"),
    ("phone-overflow", CSS, None, "\nbody{min-width:620px}\n",
     "x20", "the item card is wider than a phone screen"),
]


def build(d):
    for sub in ("worker",):
        shutil.copytree(os.path.join(REPO, sub), os.path.join(d, sub))
    os.makedirs(os.path.join(d, "tests", "fixtures"))
    for sub in ("signedin", "xsurface"):
        shutil.copytree(os.path.join(REPO, "tests", sub), os.path.join(d, "tests", sub))
    shutil.copytree(os.path.join(REPO, "tests", "fixtures", "market-a"), os.path.join(d, "tests", "fixtures", "market-a"))
    # site files the page loads from this checkout: the equipment card and its registry (PR 969; the fixture serves
    # data/equip-registry.json from the copy, tests/fixture.cjs SITE_FILES). Without them the weekly run's unchanged
    # copy failed "could not answer data/equip-registry.json" (Dec 20 2026), so no planted fault could be judged.
    # Every file tests/fixture.cjs serves from the checkout (its SITE_FILES list, read from there so the two can't drift):
    # the B1 card (PR 1037) added its stylesheet and data/equip-rolls.public.json, and the weekly run's unchanged copy failed
    # "could not answer" them (Dec 22 2026).
    fx = open(os.path.join(REPO, "tests", "fixture.cjs"), encoding="utf-8").read()
    site = re.findall(r'"([^"]+)"', re.search(r"const SITE_FILES = \[(.*?)\]", fx).group(1))
    site += sorted("assets/" + f for f in os.listdir(os.path.join(REPO, "assets")) if re.match(r"equip-.*\.(js|css)$", f))
    site = sorted(set(f for f in site if os.path.exists(os.path.join(REPO, f))))
    for f in ("tests/fixture.cjs", "tests/privacy.cjs", "index.html", B, CSS, "assets/nav.css", *site):
        os.makedirs(os.path.dirname(os.path.join(d, f)) or d, exist_ok=True)
        shutil.copy(os.path.join(REPO, f), os.path.join(d, f))


def run(d):
    env = dict(os.environ, FIXTURE="market-a", ASSETS=d + "/")
    r = subprocess.run(["node", "--experimental-sqlite", os.path.join(d, "tests", "xsurface", "xsurface.mjs")], capture_output=True, text=True, timeout=900, env=env, cwd=d)
    return r.returncode, r.stdout


def main():
    pick = set(sys.argv[1:])
    faults = [f for f in FAULTS if not pick or f[0] in pick]
    # 0. the unchanged copy must pass (apart from defects recorded in known.json), or no catch below means anything
    d = tempfile.mkdtemp(prefix="xsf-"); build(d); rc, out = run(d); shutil.rmtree(d, ignore_errors=True)
    base_ok = rc == 0 and re.search(r"all passed", out)
    print("%-7s %-26s %s" % ("BASE", "unchanged copy", "passes" if base_ok else "DOES NOT PASS: " + out.strip().splitlines()[-1][:200] if out.strip() else "no output"))
    if not base_ok:
        print(out[-3000:]); sys.exit(2)
    caught = 0
    for f in faults:
        name, path, old, new, want, why = f[:6]
        extra = f[6] if len(f) > 6 else []
        d = tempfile.mkdtemp(prefix="xsf-"); build(d)
        p = os.path.join(d, path); s = open(p).read()
        bad = False
        for o, n in [(old, new)] + extra:
            if o is None:
                s = s + n; continue
            if s.count(o) != 1:
                print("SETUP   %-26s the text to change is there %d times, not once" % (name, s.count(o))); bad = True; break
            s = s.replace(o, n)
        if bad:
            shutil.rmtree(d, ignore_errors=True); continue
        open(p, "w").write(s)
        rc, out = run(d)
        lines = out.splitlines()
        crashed = rc not in (0, 1) or not re.search(r"(all passed.*|\d+ failed)\s*$", out.strip())
        named = any(l.startswith("FAIL " + want + " ") for l in lines)
        others = [l.split(" ")[1] for l in lines if l.startswith("FAIL ") and not l.startswith("FAIL " + want + " ")]
        hit = named and not crashed and rc == 1
        caught += hit
        print("%-7s %-26s wants %-4s named=%s crashed=%s other fails=%s  (%s)" % ("CAUGHT" if hit else "MISSED", name, want, named, crashed, ",".join(others) or "-", why))
        shutil.rmtree(d, ignore_errors=True)
    print("%d of %d planted faults caught by the named check (a crash never counts)" % (caught, len(faults)))
    sys.exit(0 if caught == len(faults) else 1)


if __name__ == "__main__":
    main()

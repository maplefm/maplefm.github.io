"""Planted faults for the rendered cross-surface checks (Cycle 6, owner section 9).

Each fault is one small edit to a copy of the real site (assets/board.js, its CSS) or the real Worker. The suite must
fail the NAMED check for it. A run that crashes, cannot start, or fails only some other check never counts as a catch.

    NODE_PATH=$(npm root -g) python3 tests/xsurface/xsurface-faults.py [fault-name ...]

Needs Node 22+ (node:sqlite) and Playwright with Chromium. About 2 minutes a fault.
"""
import os, re, shutil, subprocess, sys, tempfile

REPO = os.environ.get("REPO") or os.path.abspath(os.path.join(os.path.dirname(__file__), "..", ".."))
B, W, CSS, B1 = "assets/board.js", "worker/src/index.js", "assets/board.min.css", "assets/equip-b1.js"

# name, file, text to find (must be there exactly once), replacement, the check that must fail, what the fault stands for
FAULTS = [
    ("short-drops-zeros", B, '(n / 1e6).toFixed(n >= 9.95e6 ? 1 : 2).replace(/(\\.\\d*?)0+$/, "$1")', '(n / 1e6).toFixed(n >= 9.95e6 ? 0 : 2).replace(/0+$/, "")',
     "x2", "Finding A's formatter bug moved into the live board: 100M shows as 1M"),
    ("card-cheapest-is-typical", B, "var cv = cheap.u;", "var cv = i.typ || cheap.u;",
     "x2", "the card's Cheapest now shows the typical price instead of the cheapest listing"),
    ("card-typical-off", B, 'hstat("Sells for", i.typ,', 'hstat("Sells for", i.typ * 1.1,',
     "x3", "the card's Sells for is 10% off the engine's typical"),
    ("card-last-sold-off", B, "if (lastS) hstat(\"Last sold · \" + ago(lastS.t), lastS.u,", "if (lastS) hstat(\"Last sold · \" + ago(lastS.t), lastS.u * 2,",
     "x4", "Last sold shows another number than the sale"),
    ("listing-row-wrong-price", B, 'var p = el("div", "p"); p.appendChild(money(whole ? x.p : x.u));', 'var p = el("div", "p"); p.appendChild(money(whole ? x.p : x.u * 1.5));',
     "x5", "a listing's own row shows a price it was not listed at"),
    ("board-row-wrong-price", B, "CL = cleanTyp(i);\n      tc.appendChild(money(i.typ));", "CL = cleanTyp(i);\n      tc.appendChild(money(i.typ * 3));",
     "x6", "the board's typical column disagrees with the card", [("sp.appendChild(el(\"span\", \"mz\", short(i.best)));", "sp.appendChild(el(\"span\", \"mz\", short(i.best * 3)));")]),
    ("impossible-read-accepted", B, "if (x.SLOTS > b.SLOTS || (b.SLOTS - x.SLOTS) * 3 < gain)", "if (x.SLOTS > b.SLOTS || (b.SLOTS - x.SLOTS) * 9 < gain)",
     "x7b", "a 30 ATT read that 5 slots cannot give is accepted as a real 30 ATT copy"),
    ("unread-attack-is-zero", B, 'else if (x.ATT != null || x.MATT != null) s.textContent = x.ATT != null ? "ATT " + x.ATT : "MATT " + x.MATT;', 'else if (true) s.textContent = x.MATT != null ? "MATT " + x.MATT : "ATT " + (x.ATT || 0);',
     "x8", "Finding D in the live board: an attack nobody read shows as ATT 0"),
    ("stat-box-dropped", B, "      gr.steps.forEach(function (s0) {\n", "      gr.steps.filter(function (s0) { return !/^8 ATT/.test(s0.label); }).forEach(function (s0) {\n",
     "x9", "Price by stat loses one exact value's box (as 9 to 11 ATT were lost)"),
    ("chart-drops-a-day", B, "if (dl.length >= 2) svg.appendChild(svgEl(\"polyline\", { points: dl.map(", "if (dl.length >= 2) svg.appendChild(svgEl(\"polyline\", { points: dl.slice(1).map(",
     "x10", "the price chart leaves out a day the engine has"),
    ("no-member-head-start", W, "return !(unit > 0 && unit < ty * HOLD_CUT);", "return true;",
     "x11", "the Worker stops holding fresh deals back from the public"),
    ("club-loses-head-start", W, "const club = acct ? await isClub(acct, env) : false;", "const club = false;",
     "x13", "Club members stop getting the held deal"),
    ("search-wrong-price", B, "if (r.it && r.it.typ) { var sp = el(\"span\", \"sp\"); sp.appendChild(money(r.it.typ));", "if (r.it && r.it.typ) { var sp = el(\"span\", \"sp\"); sp.appendChild(money(r.it.typ * 10));",
     "x21", "search suggestions show a price the card does not"),
    ("phone-overflow", CSS, None, "\nbody{min-width:620px}\n",
     "x20", "the item card is wider than a phone screen"),
    # the B1 card (Dec 22 2026), agreed with thread 02: each must fail its own check for the intended reason
    ("b1-unread-is-zero", B1, "      c.P = pickP(stats);", "      if (stats.ATT == null && stats.MATT == null) stats.ATT = 0;\n      c.P = pickP(stats);",
     "xb6", "the B1 card reads a copy whose attack nobody read as 0 ATT, so its low price becomes a value's Lowest ask"),
    ("b1-ask-off", B1, "(o.low ? fmt(o.low.u) :", "(o.low ? fmt(o.low.u * 1.02) :",
     "xb1", "the B1 card's Lowest ask is 2% off the copy's price"),
    # worlds are kept apart twice too (the Worker sends Zenith's board only Zenith's file, the board keeps only its own
    # world's scans): the mix is both failing, the second edit in the board
    ("b1-other-world", W, 'const WORLD_FILES = { zenith: ["inbox-zenith.json"] };', 'const WORLD_FILES = { zenith: ["inbox-zenith.json", "inbox.json"] };',
     "xb2", "Zenith's board (and its B1 card) also takes Windia's listings, so Windia's cheaper prices show",
     [(B, '(s.world || "Windia") === WORLD && (!ALTW || s.world)', '(ALTW || (s.world || "Windia") === WORLD)')]),
    # the head start is kept twice (the Worker holds the deal back, the board leaves it out of visitors' listings): the
    # leak is both failing at once, the second edit in the board
    ("b1-held-leaks", W, "return !(unit > 0 && unit < ty * HOLD_CUT);", "return true;",
     "xb3", "a members' head-start deal reaches the public B1 card", [(B, "if (!DEALS_ON && it.typ && x.u < it.typ * 0.75 && now - x.t < HOLD)", "if (false && it.typ && x.u < it.typ * 0.75 && now - x.t < HOLD)")]),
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
    site = [f for f in ("data/equip-registry.json",) if os.path.exists(os.path.join(REPO, f))]
    site += sorted("assets/" + f for f in os.listdir(os.path.join(REPO, "assets")) if re.match(r"equip-.*\.(js|css)$", f))
    # the B1 card's reference data (Dec 22 2026), served from the copy like the registry
    site += [f for f in ("data/equip-rolls.public.json",) if os.path.exists(os.path.join(REPO, f))]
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
        # an extra edit is (old, new) in the same file, or (file, old, new) in another one
        edits = [(path, old, new)] + [e if len(e) == 3 else (path,) + tuple(e) for e in extra]
        files, bad = {}, False
        for fp, o, n in edits:
            if fp not in files: files[fp] = open(os.path.join(d, fp)).read()
            if o is None:
                files[fp] += n; continue
            if files[fp].count(o) != 1:
                print("SETUP   %-26s the text to change is there %d times, not once" % (name, files[fp].count(o))); bad = True; break
            files[fp] = files[fp].replace(o, n)
        if bad:
            shutil.rmtree(d, ignore_errors=True); continue
        for fp, s in files.items():
            open(os.path.join(d, fp), "w").write(s)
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

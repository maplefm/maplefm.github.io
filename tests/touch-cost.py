#!/usr/bin/env python3
"""What a touch costs on the training pages comes from a price that can be trusted (Dec 25 2026: one Hamburger listed for 1 meso
made it "about 0 mesos" for Zenith players on seven pages).
touch-cost.py WORLD ITEMGUIDE SUMMARY ZENITH: builds the pages with one absurd potion listing planted in each world."""
import copy, html, json, os, re, subprocess, sys, tempfile

ROOT = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..")
world, guide, *sums = [os.path.abspath(x) for x in sys.argv[1:5]]
fails = []


def ok(name, cond, note=""):
    print(("ok   " if cond else "FAIL ") + name + (" | " + str(note)[:200] if note and not cond else ""))
    if not cond: fails.append(name)


def lines(change):
    """every "Touch from" line's cost, for Windia and Zenith, with change(rows) applied to both worlds' prices"""
    with tempfile.TemporaryDirectory() as t:
        os.mkdir(t + "/item"); files = []
        for i, f in enumerate(sums):
            d = json.load(open(f, encoding="utf-8")); change(d["rows"]); files.append(f"{t}/s{i}.json"); json.dump(d, open(files[-1], "w", encoding="utf-8"))
        subprocess.run([sys.executable, "tools/worldpages.py", world, guide, files[0], "assets/training-notes.json", t, files[1]], cwd=ROOT, check=True, stdout=subprocess.DEVNULL)
        out = []
        for d in sorted(os.listdir(t + "/training")):
            f = f"{t}/training/{d}/index.html"
            if not os.path.isfile(f): continue
            for m in re.findall(r"Touch from .*?% of the time, about (.*?) each\.", open(f, encoding="utf-8").read()):
                w, _, z = m.partition("<template"); out.append([d] + [re.sub(r"\s+", " ", html.unescape(re.sub(r"<[^>]*>", "", re.sub(r"^[^>]*>", "", x) if i else x))).strip() for i, x in enumerate((w, z))])
        return out


def plant(typ, **more):
    def f(rows):
        rows[:] = [r for r in rows if r.get("item") != "Hamburger"]
        rows.append({"item": "Hamburger", "baseName": "Hamburger", "cat": "Use", "tier": "", "n": 1, "kind": "ask", "check": False, "typ": typ, "lo": typ, "hi": typ, "salesN": 0, "vol": 0, "basis": "ask", "conf": "lead", **more})
    return f


def keep(dirs):   # building must not leave its dates in the checkout
    was = {p: open(p, "rb").read() for p in (os.path.join(ROOT, "data", f) for f in os.listdir(os.path.join(ROOT, "data")) if f.endswith(".json")) if os.path.getsize(p) < 5_000_000}
    return was


was = keep(None)
try:
    one = lines(plant(1)); ok("the pages say what a touch costs, in both worlds", len(one) >= 20 and all(a and z for _, a, z in one), one[:2])
    ok("one listing at 1 meso sets no price", not any("Hamburger" in a + z for _, a, z in one), next((x for x in one if "Hamburger" in x[1] + x[2]), ""))
    ok("nothing costs 0 mesos", not any(re.match(r"0\b", x) for _, a, z in one for x in (a, z)), one[:2])
    sold = dict(n=40, kind="sale", conf="verified", basis="24h")
    gift = lines(plant(1, **{**sold, "salesN": 3})); ok("three sold for 1 meso set no price either: the shops charge 350", not any("Hamburger" in a + z for _, a, z in gift), gift[:2])
    low = lines(plant(87, salesN=30, **sold)); ok("under a quarter of the shop's price doesn't count", not any("Hamburger" in a + z for _, a, z in low), low[:2])
    firm = lines(plant(88, salesN=30, **sold)); ok("a cheap price from many sales does count", all("Hamburger" in a and "Hamburger" in z for _, a, z in firm) and not any(re.match(r"0\b", x) for _, a, z in firm for x in (a, z)), firm[:3])
finally:
    for p, b in was.items():
        if open(p, "rb").read() != b: open(p, "wb").write(b)
print(f"\n{len(fails)} failed" if fails else "\nall ok"); sys.exit(bool(fails))

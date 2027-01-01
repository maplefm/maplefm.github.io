"""The share pictures are drawn with the same page builder the site uses. Jan 1 2027: a function the pictures used was taken
out of it, no check ran them, and the daily page build stopped.
  python3 tests/ogimages-draw.py            every picture is drawn, and nothing is asked of itempages.py that isn't there
  python3 tests/ogimages-draw.py faults     each fault below must be found"""
import ast, importlib, json, os, re, subprocess, sys, tempfile
HERE = os.path.dirname(os.path.abspath(__file__)); TOOLS = os.path.join(HERE, "..", "tools")
RUN = r'''
import json, os, sys, urllib.request
def off(*a, **k): raise OSError("no network in this test")
urllib.request.urlopen = off
sys.path.insert(0, TOOLS)
import ogimages
from PIL import ImageDraw
said = []; real = ImageDraw.ImageDraw.text
def text(self, xy, t, *a, **k): said.append(str(t)); return real(self, xy, t, *a, **k)
ImageDraw.ImageDraw.text = text
sys.argv = ["ogimages.py"] + ARGS
ogimages.main()
print("SAID " + json.dumps(said))
'''


def names_used(path):
    """itempages.<name> in a tool, and whether the builder has it"""
    t = ast.parse(open(path, encoding="utf-8").read())
    return {n.attr for n in ast.walk(t) if isinstance(n, ast.Attribute) and isinstance(n.value, ast.Name) and n.value.id == "itempages"}


def check(edit=None):
    bad = []
    src = open(os.path.join(TOOLS, "ogimages.py"), encoding="utf-8").read()
    with tempfile.TemporaryDirectory() as d:
        # a copy of tools/ beside the real data, so that a fault can be planted without touching the site's files
        root = os.path.join(d, "site"); os.makedirs(root)
        for n in ("assets", "data"): os.symlink(os.path.abspath(os.path.join(HERE, "..", n)), os.path.join(root, n))
        subprocess.run(["cp", "-r", TOOLS, os.path.join(root, "tools")], check=True)
        t = os.path.join(root, "tools")
        if edit:
            new = edit(src); assert new != src, "the fault was not planted"
            open(os.path.join(t, "ogimages.py"), "w", encoding="utf-8").write(new)
        have = {n for n in names_in(os.path.join(t, "itempages.py"))}
        for f in sorted(os.listdir(t)):
            if f.endswith(".py"):
                gone = names_used(os.path.join(t, f)) - have
                if gone: bad.append(f"{f} asks itempages.py for {', '.join(sorted(gone))}, which isn't there")
        items = [r[0] for r in json.load(open(os.path.join(root, "data", "itemdb.json")))["items"]]
        gear = "Work Gloves" if "Work Gloves" in items else items[0]
        plain = next(n for n in items if "Scroll" in n and n != gear)
        summ = {"rows": [
            {"item": gear, "n": 9, "typ": 2000, "salesN": 12, "mv": [0.05], "last3": 2100, "lo": 1500, "hi": 3000, "r1": [6, 777000, 5, "ATT", 0, "ATT+6"]},
            {"item": plain, "n": 9, "typ": 50000, "salesN": 3, "mv": [-0.2], "lo": 40000, "hi": 60000}]}
        recap = {"range": "a week", "up": [{"item": plain, "chg": 0.2, "now": 50000}], "down": [{"item": gear, "chg": -0.1, "now": 2000}]}
        for n, v in (("summary.json", summ), ("recap.json", recap)): json.dump(v, open(os.path.join(d, n), "w"))
        out = os.path.join(d, "live"); args = [os.path.join(d, "summary.json"), out, os.path.join(d, "recap.json")]
        run = lambda: subprocess.run([sys.executable, "-c", f"TOOLS = {t!r}\nARGS = {args!r}\n" + RUN], capture_output=True, text=True)
        r = run()
        if r.returncode:
            return bad + ["the pictures are not drawn: " + (r.stderr.strip().splitlines() or ["?"])[-1]]
        pics = [f for f in os.listdir(os.path.join(out, "og")) if f.endswith(".png")]
        if len(pics) != 3: bad.append(f"3 pictures expected, {len(pics)} drawn")
        said = json.loads(r.stdout.split("SAID ", 1)[1])
        if not any("2,000 mesos" in s for s in said): bad.append("the typical price isn't on the picture")
        if any("sold around" in s or "777" in s for s in said): bad.append("a picture names a price by one stat")
        again = run()
        if "0 share images drawn" not in again.stdout: bad.append("a picture is drawn again although nothing on it changed")
    return bad


def names_in(path):
    t = ast.parse(open(path, encoding="utf-8").read()); out = set()
    for n in t.body:
        if isinstance(n, (ast.FunctionDef, ast.ClassDef)): out.add(n.name)
        elif isinstance(n, (ast.Import, ast.ImportFrom)): out |= {(a.asname or a.name).split(".")[0] for a in n.names}
        else: out |= {x.id for x in ast.walk(n) if isinstance(x, ast.Name) and isinstance(x.ctx, ast.Store)}
    return out


if len(sys.argv) > 1 and sys.argv[1] == "faults":
    line = '    footer(im, d)\n    return im\n\n\ndef recap_card'
    gone = lambda s: s.replace(line, '    r1 = r.get("r1")\n    if r1: d.text((380, 500), f"{itempages.roll_words(r1)} sold around {itempages.meso(r1[1])}", font=F("b", 32))\n' + line)
    faults = {"a function that was taken out is used again": (gone, "isn't there"),
              "a price by one stat is on the picture again": (lambda s: gone(s).replace("itempages.roll_words(r1)", "r1[3]"), "price by one stat"),
              "the typical price is left off": (lambda s: s.replace('d.text((380, y + 56), price,', 'd.text((380, y + 56), "",'), "typical price"),
              "every picture is drawn each day": (lambda s: s.replace("if state.get(s) == key", "if False"), "drawn again")}
    miss = 0
    for n, (f, want) in faults.items():
        b = check(f); ok = any(want in x for x in b); miss += not ok
        print("ok  " if ok else "FAIL", "planted:", n, "|", "; ".join(b)[:200])
    sys.exit(1 if miss else print("all planted faults found") or 0)
b = check()
for x in b: print("FAIL", x)
print("FAILED" if b else "ok   the share pictures are drawn from today's page builder, with no price by one stat")
sys.exit(1 if b else 0)

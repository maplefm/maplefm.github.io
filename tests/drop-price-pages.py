#!/usr/bin/env python3
"""Monster pages (tools/worldpages.py): "Estimated average per kill" counts each drop at a price made of sure sales, else at what
an NPC pays, and always says how many of the monster's drops it covers and at which of the two prices.
drop-price-pages.py WORLD ITEMGUIDE SUMMARY ZENITH: builds the pages with Pig's drops at planted prices."""
import html, json, os, re, subprocess, sys, tempfile

ROOT = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..")
world, guide, *sums = [os.path.abspath(x) for x in sys.argv[1:5]]
fails = []


def ok(name, cond, note=""):
    print(("ok   " if cond else "FAIL ") + name + (" | " + str(note)[:300] if note and not cond else ""))
    if not cond: fails.append(name)


G = json.load(open(guide, encoding="utf-8"))
G["items"] = {n: dict(x, d=[d for d in x.get("d") or [] if d[0] != "Pig"]) for n, x in G["items"].items()}
# Pig's drops for this test: item, rate. Leather has no rate, a Sword is worth nothing to an NPC, Leaf is also a hair style
PIG = [("Pig's Head", 50), ("Stiff Feather", 20), ("Leaf", 10), ("Blue Mushroom Cap", None), ("Sword", 10), ("Field Dagger", 1)]
for n, r in PIG: G["items"].setdefault(n, {}).setdefault("d", []).append(["Pig", 7, r, 200, "", 0, 8])
DB = {r[1]: r[6] for r in json.load(open(ROOT + "/data/itemdb.json", encoding="utf-8"))["items"]}
NPC = {n: DB[G["ids"][n]] for n, _ in PIG}


def sold(item, typ, **more): return dict({"item": item, "typ": typ, "lo": typ, "hi": typ, "n": 20, "kind": "sale", "conf": "verified", "salesN": 12}, **more)


def pig(win, zen):
    """the line on Pig's page for each world"""
    with tempfile.TemporaryDirectory() as t:
        os.mkdir(t + "/item"); json.dump(G, open(t + "/g.json", "w", encoding="utf-8")); files = []
        for i, rows in enumerate((win, zen)):
            d = json.load(open(sums[i], encoding="utf-8")); d["rows"] = [r for r in d["rows"] if r.get("item") not in NPC] + rows; files.append(f"{t}/s{i}.json"); json.dump(d, open(files[-1], "w", encoding="utf-8"))
        subprocess.run([sys.executable, "tools/worldpages.py", world, t + "/g.json", files[0], "assets/training-notes.json", t, files[1]], cwd=ROOT, check=True, stdout=subprocess.DEVNULL)
        w, _, z = open(t + "/monster/pig/index.html", encoding="utf-8").read().partition('<template class="fz">')
        line = lambda x: re.sub(r"\s+", " ", html.unescape(re.sub(r"<[^>]*>", "", x)))
        say = [re.search(r"Estimated average per kill: .*?\)\.(?: The other \d+ ha.*?\.)?", line(x)) for x in (w.split("<h2>")[0], z.split("</template>")[0])]
        if "Drops worth" in w + z or "at least" in line(w.split("<h2>")[0]): fails.append("the old words are gone"); print("FAIL the old words are gone")
        return [re.sub(r" as of \w+ \d+", " as of DAY", m[0]) if m else "" for m in say]


ok("what an NPC pays in the item list: 7, 10, 11, 0 and 100 or more", [NPC[n] for n in ("Pig's Head", "Stiff Feather", "Leaf", "Sword")] == [7, 10, 11, 0] and NPC["Field Dagger"] >= 100, NPC)
dag = NPC["Field Dagger"] / 100; num = lambda x: float((re.search(r"kill: ([\d.,]+)", x) or [0, "-1"])[1].replace(",", ""))
(w, z) = pig([sold("Pig's Head", 1000), sold("Sword", 5000, check=True), sold("Stiff Feather", 90000, salesN=2)], [])
ok("Windia: the sure price, the NPC's for the rest, the doubted sword left out", w == f"Estimated average per kill: {round(500 + 2 + 1.1 + dag)} from 4 of its 6 item drops (1 at Windia Free Market sale prices as of DAY, 3 at what an NPC pays). The other 2 have no sure drop rate or no sure price.", w)
ok("Zenith: no price at all, so what an NPC pays and no Free Market named", re.fullmatch(r"Estimated average per kill: [\d.]+ from 4 of its 6 item drops \(at what an NPC pays\)\. The other 2 have no sure drop rate or no sure price\.", z) and abs(num(z) - (3.5 + 2 + 1.1 + dag)) <= .5, (z, 6.6 + dag))
allsure = [sold(n, 1000, **({"equip": True, "basis": "clean"} if n in ("Sword", "Field Dagger") else {})) for n, r in PIG if r]
(w, z) = pig(allsure, [dict(r, typ=2000) for r in allsure])
ok("every rated drop sure: sale prices only, each world's own", w == "Estimated average per kill: 910 from 5 of its 6 item drops (at Windia Free Market sale prices as of DAY). The other 1 has no sure drop rate or no sure price." and z.startswith("Estimated average per kill: 1,820 from 5 of its 6 item drops (at Zenith Free Market sale prices as of DAY)."), (w, z))
for name, more in (("a lead", {"conf": "lead"}), ("two sales", {"salesN": 2}), ("under review", {"check": True}), ("rough", {"flags": ["Rough price: few sales"]}), ("asks only", {"kind": "ask"}), ("one and bundles mixed", {"typ": None, "mix": 1, "check": True}), ("gear priced from copies of every roll", {"equip": True, "basis": "hovered"})):
    (w, z) = pig([dict(sold(n, 500000), **more) for n, r in PIG], [dict(sold(n, 500000), **more) for n, r in PIG])
    ok(name + " at 500,000: what an NPC pays, in both worlds", all("from 4 of its 6 item drops (at what an NPC pays)" in x and 0 < num(x) < 50 for x in (w, z)), (w, z))
dagger = [d for d in G["items"]["Field Dagger"]["d"] if d[0] == "Pig"][0]; dagger[3] = 149   # 1% of 149 kills: seen once
(w, z) = pig(allsure, [])
ok("a drop seen only once isn't counted, and the rest says so", w == "Estimated average per kill: 900 from 4 of its 6 item drops (at Windia Free Market sale prices as of DAY). The other 2 have no sure drop rate or no sure price.", w); dagger[3] = 200
PIG[:] = [x for x in PIG if x[0] not in ("Blue Mushroom Cap", "Sword")]; G["items"]["Blue Mushroom Cap"]["d"] = [d for d in G["items"]["Blue Mushroom Cap"]["d"] if d[0] != "Pig"]; G["items"]["Sword"]["d"] = [d for d in G["items"]["Sword"]["d"] if d[0] != "Pig"]
(w, z) = pig(allsure, [])
ok("all drops covered: says so, and no rest", w == "Estimated average per kill: 810 from 4 of its 4 item drops (at Windia Free Market sale prices as of DAY).", w)
print(f"\n{len(fails)} failed" if fails else "\nall ok"); sys.exit(bool(fails))

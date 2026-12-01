"""Nightly: every quest page shows its own facts in plain words, every drop is on both the monster's and the item's
page, every monster page shows its stats (site audit Part F, Dec 1 2026).
  python3 tests/sitefacts.py BUILT_DIR ITEMGUIDE.json WORLD.json"""
import json, re, html, os, sys
sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "tools"))
import worldpages, itempages
D, G, W = sys.argv[1], json.load(open(sys.argv[2])), json.load(open(sys.argv[3]))
SH = itempages.shown
def T(p):
    t = re.sub(r"<script.*?</script>|<style.*?</style>", "", open(p, encoding="utf-8").read(), flags=re.S)
    return html.unescape(re.sub(r"\s+", " ", re.sub(r"<[^>]+>", " ", t)))
def has(t, s): return s.lower() in t.lower() or SH(s).lower() in t.lower()
bad = []
COMPUTER = re.compile(r"\b(need, exp, get|null|undefined|NaN|\[object|get2|lv2)\b")
QS = G["quests"]; SL = worldpages.quest_slugs(QS); QN = {q["id"]: q["n"] for q in QS}
for q in QS:
    p = os.path.join(D, "quest", SL[q["id"]], "index.html")
    if not os.path.exists(p): bad.append(f"quest page missing: {q['n']}"); continue
    t = T(p).split("Search the site", 1)[-1].split("Updated ", 1)[0]
    want = [q["n"], q.get("g") or ""] + [n for n, c in q.get("need") or []] + [k[0] for k in q.get("kill") or []] \
        + [n for n, c in q.get("get") or []] + [x[0] for x in q.get("get2") or []] + [QN[i] for i in q.get("pre") or [] if i in QN]
    miss = [w for w in want if w and not has(t, w)]
    for k in ("exp", "meso"):
        if q.get(k) and f"{q[k]:,}" not in t: miss.append(f"{k} {q[k]:,}")
    if COMPUTER.search(t): miss.append("computer words: " + COMPUTER.search(t).group(0))
    if miss: bad.append(f"quest {q['n']}: " + ", ".join(miss[:4]))
mobt = {}
for s in os.listdir(os.path.join(D, "monster")):
    p = os.path.join(D, "monster", s, "index.html")
    if not os.path.exists(p): continue
    t = T(p); m = re.search(r"maplefm\.gg (.+?) MapleStory Classic monster", t)
    if m: mobt[m.group(1).strip()] = t
for n, t in mobt.items():
    m = W["mobs"].get(n)
    if not m: bad.append(f"monster page with no monster in the data: {n}"); continue
    for lab, k in (("Level", "lv"), ("HP", "hp"), ("EXP", "exp")):
        if not re.search(r"%s %s\b" % (lab, re.escape(f"{m[k]:,}")), t): bad.append(f"monster {n}: {lab} {m[k]:,} not shown")
pairs = 0
for item, v in G["items"].items():
    for d in v.get("d") or []:
        pairs += 1
        if d[0] in mobt and not has(mobt[d[0]], item): bad.append(f"drop {item} missing on {d[0]}'s page")
        ip = os.path.join(D, "item", itempages.slug(item), "index.html")
        if os.path.exists(ip) and d[0].lower() not in T(ip).lower(): bad.append(f"drop {d[0]} missing on {item}'s page")
print(f"{len(QS)} quest pages, {len(mobt)} monster pages, {pairs} drops both ways: {len(bad)} problems")
for b in bad[:40]: print("FAIL", b)
sys.exit(1 if bad else 0)

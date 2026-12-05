"""The Windia and Zenith pages (Dec 4 2026): every price on /windia/ and /zenith/ and every item page's Zenith line
is the board's own number for that world, and each page says which world it is.
  python3 tests/worldhub.py SUMMARY_WINDIA.json SUMMARY_ZENITH.json BUILT_DIR"""
import json, re, html, sys, os
sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "tools"))
import itempages as ip

wpath, zpath, out = sys.argv[1:4]
fails, checks = [], 0
for w, f in (("windia", wpath), ("zenith", zpath)):
    rows = {ip.shown(r["item"]): r for r in json.load(open(f))["rows"] if isinstance(r, dict) and r.get("item")}
    t = open(os.path.join(out, w, "index.html"), encoding="utf-8").read()
    W = w.capitalize()
    checks += 1
    if f"<h1>{W} Free Market prices</h1>" not in t or f"<title>{W} Market Prices" not in t: fails.append(f"{w}: heading or title doesn't name the world")
    n = 0
    for m in re.finditer(r'<tr><td><a href="[^"]*">.*?> ([^<]+)</a></td><td class="n"><span class="mz">([^<]+)</span>', t):
        nm = html.unescape(m.group(1)); r = rows.get(nm); wp = ip.world_price(r) if r else None
        checks += 1; n += 1
        if not wp or not wp[2] or ip.meso(wp[2]) != m.group(2): fails.append(f"{w}: {nm} shows {m.group(2)}, the board says {ip.meso(wp[2]) if wp and wp[2] else 'no typical'}")
    checks += 1
    if n < 20: fails.append(f"{w}: only {n} priced rows")
zr = {r["item"]: r for r in json.load(open(zpath))["rows"] if isinstance(r, dict) and r.get("item")}
seen = 0
for r0 in json.load(open(wpath))["rows"]:
    p = os.path.join(out, "item", ip.slug(r0.get("item") or ""), "index.html")
    if not r0.get("item") or not os.path.exists(p): continue
    t = open(p, encoding="utf-8").read(); i = t.find('id="zenith"')
    if i < 0: continue
    seen += 1; checks += 1
    seg = t[i:i + 700]; wp = ip.world_price(zr.get(r0["item"]))
    good = (f'Typical <b class="mz">{ip.full(wp[2])}</b>' in seg) if wp and wp[2] else ("too few sure sales" in seg) if wp else ("No Zenith sales" in seg)
    if not good: fails.append(f"item {r0['item']}: Zenith line doesn't match the board")
checks += 1
if seen < 500: fails.append(f"only {seen} item pages carry a Zenith line")
for f in fails[:20]: print("FAIL", f)
print(f"worldhub: {checks - len(fails)}/{checks} passed ({seen} item Zenith lines)")
sys.exit(1 if fails else 0)

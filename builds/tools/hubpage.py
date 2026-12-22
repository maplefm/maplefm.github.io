#!/usr/bin/env python3
"""The /builds/ hub: every build grouped by class, in the guides' game window look. A build links once its page is
built in the new look; the rest say "Guide coming".
    python3 builds/tools/hubpage.py
"""
import os, sys

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(os.path.dirname(HERE))
sys.path.insert(0, os.path.join(ROOT, "tools"))
sys.path.insert(0, HERE)
import worldpages as W  # noqa: E402
import gwpage as G  # noqa: E402

E = G.E
DONE = {"sindit", "spearman-spear", "spearman-polearm", "assassin", "pure-bandit", "hunter", "fighter-sword", "fighter-axe", "page-sword", "page-blunt",
        "fire-poison", "ice-lightning", "cleric", "crossbowman", "str-bandit"}   # pages rebuilt in the approved look
CLASSES = [
    ("Warrior", [("Fighter, sword", "fighter-sword"), ("Fighter, axe", "fighter-axe"), ("Page, sword", "page-sword"), ("Page, blunt weapon", "page-blunt"),
                 ("Spearman, spear", "spearman-spear"), ("Spearman, polearm", "spearman-polearm")]),
    ("Magician", [("Fire Poison", "fire-poison"), ("Ice Lightning", "ice-lightning"), ("Cleric", "cleric")]),
    ("Bowman", [("Hunter", "hunter"), ("Crossbowman", "crossbowman")]),
    ("Thief", [("Assassin", "assassin"), ("Pure Bandit", "pure-bandit"), ("Sindit", "sindit"),
               ("STR Bandit", "str-bandit")]),
]


CLASS30 = [("Warrior", "warrior", "to the job advance at 30, then pick Fighter, Page or Spearman"), ("Magician", "magician", "to 30, then pick Fire Poison, Ice Lightning or Cleric"),
           ("Bowman", "bowman", "to 30, then pick Hunter or Crossbowman"), ("Thief", "thief", "to 30, then pick Assassin or Bandit")]


def info(slug):
    """the tile's short line and weapon icon, read from the build's own data"""
    import json
    try: d = json.load(open(os.path.join(ROOT, "builds", slug + ".json"), encoding="utf-8"))
    except Exception: return "", None
    me = next((c for c in d.get("compare") or [] if "(this guide)" in c.get("build", "")), None)
    line = (me or {}).get("best_at") or ((d.get("header") or {}).get("best_at") or [""])[0]
    gear = [g for g in d.get("gear") or [] if g.get("level", 99) <= 30] or d.get("gear") or []
    return line, (gear[-1]["id"] if gear and gear[-1].get("id") else None)


def tile(href, name, line, icon):
    pic = f'<img src="/i/{icon}.png" alt="" width="32" height="32" loading="lazy">' if icon else ""
    return f'<a class="tile btile" href="{href}">{pic}<span><b>{E(name)}</b>{f"<small>{E(line[:1].upper() + line[1:])}</small>" if line else ""}</span></a>'


def build():
    # one card in the site's hub look (Dec 3 2026), the same tiles as the training and quest hubs
    secs = []
    starts = "".join(tile(f"/builds/{s}/", f"{n}, 1 to 30", x, info(s)[1]) for n, s, x in CLASS30 if G.exists("builds", s))
    if starts: secs.append(f'<h2>Just starting? Level 1 to 30</h2><div class="tiles">{starts}</div>')
    for cls, builds in CLASSES:
        ts = "".join(tile(f"/builds/{s}/", n, *info(s)) if s in DONE and G.exists("builds", s)
                     else f'<div class="tile btile soon"><span><b>{E(n)}</b><small>Guide coming</small></span></div>' for n, s in builds)
        secs.append(f'<h2>{E(cls)}</h2><div class="tiles">{ts}</div>')
    secs.append('<h2>Stars and arrows</h2><div class="tiles">' + tile("/items/stars/", "Every star and arrow", "Attack, set size, NPC and FM prices", 2070000) + '</div>')
    css = ('<style>.btile{flex-direction:row!important;align-items:center;gap:12px!important}.btile img{width:44px;height:44px;box-sizing:border-box;padding:6px;border-radius:10px;background:var(--slot);object-fit:scale-down;flex:none}'
           '.btile span{display:flex;flex-direction:column;gap:3px;min-width:0}.btile.soon{opacity:.6}@media(max-width:560px){.tiles:has(.btile){grid-template-columns:1fr}}</style>')
    body = (css + '<div class="card"><h1>Build guides</h1><p class="sub">AP and SP for every level from 1 to 70, the weapon for each level and where to get it, and where to train</p>'
            + "".join(secs) + '</div>')
    title = "MapleStory Classic Build Guides | Club FM"
    desc = "MapleStory Classic build guides: AP and SP for every level from 1 to 70, weapons and where to get them, and where to train."
    assert len(title) < 60 and len(desc) < 155
    text = W.page(title, desc, "/builds/", [("Build guides", "/builds/")], body)
    text = text.replace('<a href="/training/">Training guides</a><a href="/maps/" aria-current="page">Maps</a>', '<a href="/training/" aria-current="page">Training guides</a><a href="/maps/">Maps</a>')
    text = text.replace('<div class="card">', '<div class="card wide">', 1)   # use the full width on desktop
    W.write(ROOT, "/builds/", text)


if __name__ == "__main__":
    build(); print("wrote /builds/")

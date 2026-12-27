"""The site navigation, the same on every page. Used by the page builders, and by `python tools/nav.py` to stamp the
hand-written pages: it replaces whatever sits between <!--nav--> and <!--/nav--> with the current links."""
import os, re, sys

# My Items opens the board's selling list until its own page is released (PR 1056): the one place to change is here
ITEMS_HREF = "/#sell"
# The four places players use most, with the same names, order and pictures on a computer (the top row) and a phone (the bar)
MAIN = [("prices", "/", "Prices", "M4 5h16M4 12h16M4 19h16"), ("deals", "/#deals", "Deals", "M12 3l2.6 5.6 6 .7-4.4 4.2 1.2 6-5.4-3-5.4 3 1.2-6L3.4 9.3l6-.7z"),
        ("items", ITEMS_HREF, "My Items", "M5 8h14l1 12H4zM9 8a3 3 0 016 0"), ("market", "/market.html", "Trade", "M4 10l1-6h14l1 6M5 10v10h14V10M10 20v-6h4v6")]
# and the rest: after them on a computer, under More on a phone (assets/navback.js)
REST = [("quests", "/quests.html", "Quests", "M6 3h12v18l-6-4-6 4z"), ("training", "/map.html", "Training", "M4 18l5-7 4 4 7-10"), ("earn", "/contribute.html", "Earn by scanning", "M12 3v18M8 7h6a2.5 2.5 0 010 5h-4a2.5 2.5 0 000 5h6"),
        ("help", "/help/", "Help", "M12 17h.01M9 9a3 3 0 116 0c0 2-3 2-3 4M12 21a9 9 0 100-18 9 9 0 000 18z")]
# each section's own row, on every page in it: quests with quests by level and crafting; training with maps and monsters
SUB = {"quests": [("quests", "/quests.html", "Quest log"), ("qroute", "/quests/route/", "Quest route"), ("qlevels", "/quests/", "All quests"), ("crafting", "/crafting/", "Crafting")],
       "training": [("training", "/map.html", "Where to train"), ("guides", "/training/", "Training guides"), ("maps", "/maps/", "Maps"), ("monsters", "/monsters/", "Monsters")]}
# pages that belong under one of the top links: the item catalog and item pages ("catalog") live under Prices; "items" is My Items
ALIAS = {"catalog": "prices", "shop": "market", "qroute": "quests", "qlevels": "quests", "crafting": "quests", "guides": "training", "maps": "training", "monsters": "training"}

# One search box on every page but the board (the owner OK'd the mockup Dec 1 2026): it finds items with their price,
# quests, maps and monsters (assets/sitesearch.js, data/sitesearch.json). Before, a price box and a "Search the site"
# box sat side by side. The board keeps its own big price search.
SEARCH = ('<form class="sn-search" data-ssform role="search" action="/" onsubmit="return false"><label><span class="sn-sr">Search items, quests, maps and monsters</span>'
          '<svg viewBox="0 0 20 20" aria-hidden="true"><circle cx="8.5" cy="8.5" r="5.5" fill="none" stroke="currentColor" stroke-width="2.4"/>'
          '<path d="M13 13l4 4" stroke="currentColor" stroke-width="2.4" stroke-linecap="round"/></svg>'
          '<input type="search" data-ssin placeholder="Search items, quests, maps, monsters" data-ph="Search items, quests, maps, monsters|Search items, quests, maps|Search items and quests|Search" '
          'aria-label="Search items, quests, maps and monsters" autocomplete="off" enterkeyhint="search" maxlength="60"></label></form>')
SITE_BTN = ''
# the board's own header carries the site search box (index.html), so its menu row doesn't repeat it

# phones: the pinned menu slides away while you scroll down a page and comes back as soon as you scroll up
PIN_JS = ('<script>(function(){var n=document.querySelector(".sitenav.sn-pin");if(!n)return;var y=scrollY,t=0,h=0,u=function(){t=Date.now()};'
          '["wheel","touchmove","keydown"].forEach(function(e){addEventListener(e,u,{passive:true})});'
          'addEventListener("scroll",function(){var d=scrollY-y,H=document.documentElement.scrollHeight;if(H!==h){h=H;y=scrollY;return}'
          'if(scrollY<=120||d<-6){n.classList.remove("sn-hide");y=scrollY;return}'
          # only the reader's own scrolling tucks it away, never the page growing under them
          'if(d>30){if(innerWidth<=700&&Date.now()-t<500&&!n.contains(document.activeElement))n.classList.add("sn-hide");y=scrollY}},{passive:true});})();</script>')


# Phones and small tablets: one bar for the whole site, along the bottom, or down the
# left side when a phone is turned. It is in the page itself, so nothing jumps while scripts load, and without scripts More
# goes to the footer's links. assets/navback.js opens More and drives the price board's own pages.
BAR = MAIN + [("more", "#clubfoot", "More", "M5 12h.01M12 12h.01M19 12h.01")]


def icon(d):
    return f'<svg viewBox="0 0 24 24" aria-hidden="true"><path d="{d}"/></svg>'


def bar_html(active):
    at = active if active in ("prices", "market") else "more" if active else ""
    return '<nav class="nb" aria-label="Main">' + "".join(
        f'<a href="{href}" data-nb="{k}"' + (' aria-current="' + ("page" if k != "more" else "true") + '"' if k == at else "") + (' role="button" aria-expanded="false"' if k == "more" else "")
        + f'>{icon(d)}<span>{name}</span></a>' for k, href, name, d in BAR) + '</nav>'


def play_html(top, sub):
    return (f'<nav class="playbar" aria-label="{"Quests" if top == "quests" else "Training and maps"}">' + "".join(
        f'<a href="{href}"' + (' aria-current="page"' if k == sub else '') + f'>{name}</a>' for k, href, name in SUB[top]) + '</nav>')


# a page with a search box of its own that also finds items leaves out the menu's, so there is one box and not two
OWN_SEARCH = {"help/index.html"}


def nav_html(active="", home=False, sub_row=True, own_search=False):
    sub = active
    active = ALIAS.get(active, active)
    out = []
    for k, href, name, d in MAIN + REST:
        cur = ' aria-current="page"' if k == active else ""
        # on the board the first three are one page: assets/navback.js swaps the view in place
        nb = f' data-nb="{k}"' if k in ("prices", "deals", "items") else ""
        cls = ' class="sn-rest"' if k == REST[0][0] else ""
        name = 'Earn<span class="sn-l"> by scanning</span>' if k == "earn" else name
        out.append(f'<a href="{href}"{cls}{nb}{cur}>{icon(d)}<span>{name}</span></a>')
    # every page but the board itself keeps the menu and a price search pinned at the top
    return ('<!--nav--><nav class="sitenav sn-nb' + (' sn-home' if home else ' sn-pin') + (' sn-own' if own_search else '') + '" aria-label="Club FM">'
            '<a class="sn-brand" href="/"><img src="/assets/superstar@4x.png" alt="">Club <b>FM</b></a>'
            + ('' if home or own_search else SEARCH) +
            '<div class="sn-links">' + "".join(out) + '</div>' + ('' if home else SITE_BTN) + '</nav>' + bar_html(active) + ('' if home else PIN_JS) + (play_html(active, sub) if active in SUB and sub_row else '') + '<script src="/assets/hscroll.js?v=7" defer></script><script src="/assets/sitesearch.js?v=2" defer></script><script src="/assets/navback.js?v=2" defer></script><!--/nav-->')


FOOT_COLS = [
    ("Prices", [("Price board", "/"), ("Windia market", "/windia/"), ("Zenith market", "/zenith/"), ("All items", "/items/"), ("Items by class", "/items/class/"), ("Guides", "/guides/"), ("Weekly recap", "/recap/"), ("How prices work", "/how-it-works.html")]),
    ("Trade", [("Player market", "/market.html"), ("Shops", "/shop.html"), ("List an item", "/market.html#new"), ("My positions", "/#positions")]),
    ("Quests and training", [("Quests", "/quests.html"), ("Training", "/map.html"), ("Training guides", "/training/"), ("All maps", "/maps/"), ("Monsters", "/monsters/"), ("Crafting recipes", "/crafting/")]),
    ("Club FM", [("Help", "/help/"), ("Support on Ko-fi", "https://ko-fi.com/maplefm"), ("Earn by scanning", "/contribute.html"), ("For streamers", "/streamers.html"), ("Add /price to Discord", "/bot/"), ("About Club FM", "/how-it-works.html#who"), ("Discord", "https://discord.gg/cXnVBTUUPk"), ("Terms", "/terms.html")]),
]


def foot_html():
    cols = "".join(f'<div><b>{h}</b>' + "".join(f'<a href="{u}">{n}</a>' for n, u in links) + '</div>' for h, links in FOOT_COLS)
    return ('<!--foot--><footer class="clubfoot" id="clubfoot"><div class="sf-cols">' + cols + '</div>'
            '<p>Club FM is a free fan project built by players. Not affiliated with or endorsed by NEXON; MapleStory is a trademark of NEXON. '
            'Item icons from <a href="https://maplestory.io" rel="noopener">maplestory.io</a>, character pictures from <a href="https://classicrank.com" rel="noopener">classicrank.com</a>. '
            'Price data © Club FM. No scraping, bulk copying or AI training without permission. <a href="/terms.html">Terms of Use</a></p></footer><!--/foot-->')


NAV_CSS = '<link rel="stylesheet" href="/assets/nav.css?v=14">'
PAGES = {"index.html": ("prices", True), "market.html": ("market", False), "shop.html": ("market", False), "map.html": ("training", False), "quests.html": ("quests", False), "contribute.html": ("earn", False),
         "report.html": ("prices", False), "streamers.html": ("earn", False), "how-it-works.html": ("prices", False), "shortcuts.html": ("prices", False),
         "terms.html": ("", False), "404.html": ("", False), "bot/index.html": ("prices", False), "scan/index.html": ("earn", False), "scan/help.html": ("earn", False), "quests/route/index.html": ("qroute", False), "help/index.html": ("help", False)}
# the help pages say where they sit, like every built page: Prices › How prices work. Width matches each page's column.
CRUMBS = {"how-it-works.html": ([("Prices", "/"), ("How prices work", "")], 720), "streamers.html": ([("Earn by scanning", "/contribute.html"), ("For streamers", "")], 720),
          "shortcuts.html": ([("Prices", "/"), ("Shortcuts", "")], 892), "terms.html": ([("Club FM", "/"), ("Terms of use", "")], 792),
          "bot/index.html": ([("Prices", "/"), ("Add /price to Discord", "")], 792), "report.html": ([("Prices", "/"), ("Market Close", "")], 1120),
          "404.html": ([("Club FM", "/"), ("Page not found", "")], 720)}


def crumbs_html(cr, width):
    parts = [f'<a href="{u}">{n}</a>' for n, u in cr[:-1]] + [f'<span aria-current="page">{cr[-1][0]}</span>']
    return f'<nav class="crumbs" aria-label="You are here" style="max-width:{width}px;margin:0 auto 10px;padding:0 16px;box-sizing:border-box">' + ' <i>›</i> '.join(parts) + '</nav>'

# built pages no daily run writes again: the build guides (builds/tools) and the recaps of past weeks. As in the page
# builders, a single guide has its way back and no row of places. They get the menu and the footer here
KEPT = [("builds", "guides"), ("recap", "prices")]


def restamp(s, active, sub_row):
    s = re.sub(r"<!--nav-->.*?<!--/nav-->", lambda m: nav_html(active, sub_row=sub_row), s, count=1, flags=re.S)
    own = '<script src="/assets/sitesearch.js?v=2" defer></script>'; a, b = s.split("<!--/nav-->", 1)      # four recaps load the search's script beside the menu, which brings it now
    if own in a: s = a + "<!--/nav-->" + b.replace(own, "")
    s = re.sub(r"<!--foot-->.*?<!--/foot-->", lambda m: foot_html(), s, flags=re.S)
    return re.sub(r"/assets/nav\.css\?v=\d+", "/assets/nav.css?v=14", s)


if __name__ == "__main__":
    root = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..")
    for f, (act, home) in PAGES.items():
        p = os.path.join(root, f); s = open(p, encoding="utf-8").read()
        if "<!--nav-->" not in s: print("no nav slot in", f); continue
        cr = CRUMBS.get(f)
        s = re.sub(r"<!--nav-->.*?<!--/nav-->", lambda m: nav_html(act, home, own_search=f in OWN_SEARCH).replace("<!--/nav-->", (crumbs_html(*cr) if cr else "") + "<!--/nav-->"), s, flags=re.S)
        # the old one-line footers give way to the shared one
        s = re.sub(r'<footer class="sitefoot">.*?</footer>\s*', "", s, flags=re.S)
        if "<!--foot-->" in s: s = re.sub(r"<!--foot-->.*?<!--/foot-->", lambda m: foot_html(), s, flags=re.S)
        else: s = s.replace("</body>", foot_html() + "</body>", 1)
        if "/assets/nav.css" not in s: s = s.replace("</head>", NAV_CSS + "</head>", 1)
        s = re.sub(r"/assets/nav\.css\?v=\d+", "/assets/nav.css?v=14", s)
        open(p, "w", encoding="utf-8").write(s); print("nav", f)
    n = 0
    for top, act in KEPT:
        for d, _, files in os.walk(os.path.join(root, top)):
            if "index.html" not in files or d == os.path.join(root, "recap"): continue       # the newest recap is the daily run's
            p = os.path.join(d, "index.html"); s = open(p, encoding="utf-8").read()
            if "<!--nav-->" not in s: continue
            open(p, "w", encoding="utf-8").write(restamp(s, act, d == os.path.join(root, top))); n += 1
    print("nav", n, "build guides and past recaps")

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
SUB = {"quests": [("quests", "/quests.html", "Quest Log"), ("qroute", "/quests/route/", "Quest Route"), ("qlevels", "/quests/", "All Quests"), ("crafting", "/crafting/", "Crafting")],
       "training": [("training", "/map.html", "Where to Train"), ("guides", "/training/", "Training Guides"), ("maps", "/maps/", "Maps"), ("monsters", "/monsters/", "Monsters")],
       "earn": [("earn", "/contribute.html", "Earn by Scanning"), ("ranks", "/ranks/", "Scanner Ranks")]}
# on computers only: Trade has just these two, and a phone finds Shops on the market's own page
SUB_WIDE = {"market": [("market", "/market.html", "Player Market"), ("shop", "/shop.html", "Shops")]}
# pages that belong under one of the top links: the item catalog and item pages ("catalog") live under Prices; "items" is My Items
ALIAS = {"catalog": "prices", "shop": "market", "ranks": "earn", "earning": "earn", "qroute": "quests", "qlevels": "quests", "crafting": "quests", "guides": "training", "maps": "training", "monsters": "training"}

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
    name = {"quests": "Quests", "training": "Training and maps", "market": "Trade", "earn": "Earn and ranks"}[top]
    return (f'<nav class="playbar{" hd-wide" if top in SUB_WIDE else ""}" aria-label="{name}">' + "".join(
        f'<a href="{href}"' + (' aria-current="page"' if k == sub else '') + f'>{name}</a>' for k, href, name in {**SUB, **SUB_WIDE}[top]) + '</nav>')


# a page with a search box of its own that also finds items leaves out the menu's, so there is one box and not two
OWN_SEARCH = {"help/index.html"}


# The header on every page but the board, which has the same one in its own page (index.html, assets/front.css): the same places,
# the Live sign, the worlds, the account and the menu, in the same spots. assets/head.js fills in what depends on the visitor.
# The world is marked before the first paint, by the same rule as everywhere: the page's own, the address, then the saved pick.
WORLDS = [("Windia", "/assets/world-windia.png"), ("Zenith", "/assets/world-zenith.png")]
HEAD_R = ('<div class="hd-r"><span class="hd-lw"><button type="button" class="hd-live" id="hdlive" data-s="wait" aria-expanded="false" aria-controls="hdtip"><i></i><span>Loading</span></button>'
          '<span class="hd-tip" id="hdtip" role="status" hidden></span></span>'
          '<div class="hd-w" role="group" aria-label="Server. Each one has its own Free Market and its own prices">'
          + "".join(f'<button type="button" data-hw="{w}" aria-pressed="false"><img src="{i}" alt="" width="24" height="24"><span>{w}</span></button>' for w, i in WORLDS) + '</div>'
          '<a class="hd-me" id="hdme" href="https://api.maplefm.gg/login?back=home"><span>Sign in<span class="hd-long"> with Discord</span></span></a>'
          '<button type="button" class="hd-m" id="hdmenu" aria-label="Menu" aria-expanded="false"><svg viewBox="0 0 20 20" aria-hidden="true"><path d="M4 6h12M4 10h12M4 14h12"/></svg></button></div>')
HEAD_JS = ('<script>(function(d){var w="",n=d.querySelector(".sn-one");try{var p=d.querySelector(\'meta[name="fm-world"]\'),m=/[?&]w=([a-z]+)/i.exec(location.search);w=(p?p.content:m?m[1]:localStorage.getItem("fm-world"))||"";'
           '}catch(e){}w=/^zenith$/i.test(w)?"Zenith":"Windia";'
           'n.querySelector(\'[data-hw="\'+w+\'"]\').setAttribute("aria-pressed","true")})(document)</script>')


# "Club FM" drawn once from Outfit 800 (SIL Open Font License), so that it looks the same on pages that load no letters of their own
WORDMARK = ('<svg class="hd-word" viewBox="0 0 80.5 24" aria-hidden="true"><defs><linearGradient id="hdg" x1="0" x2="1"><stop stop-color="#7b4fd6"/><stop offset="1" stop-color="#c07f3a"/></linearGradient></defs>'
            '<path fill="currentColor" d="M8.55 17.23Q6.85 17.23 5.4 16.65Q3.95 16.08 2.87 15.04Q1.79 14 1.19 12.59Q0.59 11.18 0.59 9.54Q0.59 7.89 1.19 6.49Q1.79 5.09 2.87 4.06Q3.95 3.03 5.39 2.45Q6.83 1.86 8.51 1.86Q10.27 1.86 11.68 2.42Q13.08 2.97 14.15 3.96L11.63 6.48Q11.11 5.89 10.33 5.55Q9.55 5.22 8.51 5.22Q7.6 5.22 6.86 5.51Q6.11 5.81 5.57 6.38Q5.02 6.96 4.71 7.76Q4.41 8.56 4.41 9.54Q4.41 10.53 4.71 11.33Q5.02 12.13 5.57 12.71Q6.11 13.28 6.86 13.59Q7.6 13.89 8.51 13.89Q9.55 13.89 10.35 13.57Q11.15 13.24 11.72 12.63L14.24 15.15Q13.15 16.14 11.77 16.69Q10.4 17.23 8.55 17.23ZM14.97 17V1.69H18.63V17ZM24.84 17.23Q23.39 17.23 22.27 16.65Q21.15 16.08 20.51 15.04Q19.87 14 19.87 12.67V6.73H23.52V12.67Q23.52 13.09 23.69 13.41Q23.86 13.72 24.15 13.89Q24.44 14.06 24.84 14.06Q25.43 14.06 25.8 13.68Q26.17 13.3 26.17 12.67V6.73H29.82V12.67Q29.82 14.02 29.19 15.05Q28.56 16.08 27.44 16.65Q26.31 17.23 24.84 17.23ZM37.17 17.21Q36.18 17.21 35.34 16.82Q34.5 16.43 33.96 15.76Q33.41 15.09 33.28 14.29V9.27Q33.41 8.47 33.97 7.84Q34.52 7.21 35.36 6.87Q36.2 6.52 37.17 6.52Q38.66 6.52 39.8 7.2Q40.93 7.89 41.57 9.1Q42.21 10.32 42.21 11.88Q42.21 13.41 41.57 14.62Q40.93 15.82 39.8 16.52Q38.66 17.21 37.17 17.21ZM31.06 17V1.69H34.71V9.25L34.1 11.73L34.63 14.25V17ZM36.52 13.96Q37.11 13.96 37.56 13.68Q38.01 13.41 38.26 12.94Q38.51 12.46 38.51 11.86Q38.51 11.27 38.26 10.79Q38.01 10.32 37.55 10.05Q37.09 9.78 36.5 9.78Q35.91 9.78 35.46 10.05Q35.01 10.32 34.75 10.78Q34.5 11.25 34.5 11.86Q34.5 12.48 34.75 12.96Q35.01 13.43 35.47 13.69Q35.93 13.96 36.52 13.96Z"/><path fill="url(#hdg)" transform="translate(5.7)" d="M46.6 17V2.11H50.36V17ZM49.58 11.43V8.26H56.95V11.43ZM49.58 5.28V2.11H57.29V5.28ZM58.61 17V2.11H61.32L67.03 10.74H65.75L71.44 2.11H74.15V17H70.43V8.33L71.02 8.49L67.6 13.64H65.16L61.76 8.49L62.35 8.33V17Z"/></svg><span class="hd-name">Club FM</span>')


def nav_html(active="", home=False, sub_row=True, own_search=False, left=""):
    """left: what says where this page sits (the trail or the back link). It shares the search's row when the section has no places of its own"""
    # a button's words are written in Title Case, the way back too
    left = re.sub(r'(class="backchip"[^>]*>(?:<span class="bk">[^<]*</span>)?)([^<]*)', lambda m: m.group(1) + re.sub(r"\b[a-z](?=\w{2})", lambda c: c.group().upper(), m.group(2)), left)
    sub = active
    active = ALIAS.get(active, active)
    out = []
    for k, href, name, d in MAIN + REST:
        cur = ' aria-current="page"' if k == active else ""
        # on the board the first three are one page: assets/navback.js swaps the view in place
        nb = f' data-nb="{k}"' if k in ("prices", "deals", "items") else ""
        cls = ' class="sn-rest"' if k == REST[0][0] else ""
        name = ('Earn<span class="sn-l"> by scanning</span>' if home else "Earn") if k == "earn" else name
        out.append(f'<a href="{href}"{cls}{nb}{cur}>{icon(d)}<span>{name}</span></a>')
    # every page but the board itself keeps the menu and a price search pinned at the top
    play = play_html(active, sub) if active in SUB and sub_row else ''
    wide = play_html(active, sub) if active in SUB_WIDE and not home else ''
    # computers: the search stands in the row under the header, beside the section's own places; phones have it in the header
    row = '' if home or (own_search and not play) else '<div class="hd-2">' + (play or wide) + left + ('' if own_search else SEARCH.replace('sn-search', 'sn-search hd-s2')) + '</div>'
    return ('<!--nav--><nav class="sitenav sn-nb' + (' sn-home' if home else ' sn-pin sn-one') + (' sn-own' if own_search else '') + '" aria-label="Club FM">'
            + ('<a class="sn-brand" href="/"><img src="/assets/superstar@4x.png" alt="">Club <b>FM</b></a>' if home else
               '<a class="sn-brand" href="/"><i><img src="/assets/superstar@4x.png" alt=""></i>' + WORDMARK + '<small>MapleStory Classic prices</small></a>')
            + ('' if home or own_search else SEARCH.replace('sn-search', 'sn-search hd-s1')) +
            '<div class="sn-links">' + "".join(out) + '</div>' + ('' if home else HEAD_R) + '</nav>' + ('' if home else HEAD_JS) + bar_html(active) + ('' if home else PIN_JS) + (play if home else row) + '<script src="/assets/hscroll.js?v=7" defer></script><script src="/assets/sitesearch.js?v=2" defer></script><script src="/assets/navback.js?v=3" defer></script>' + ('' if home else '<script src="/assets/head.js?v=1" defer></script>') + '<!--/nav-->')


FOOT_COLS = [
    ("Prices", [("Price board", "/"), ("Windia market", "/windia/"), ("Zenith market", "/zenith/"), ("All items", "/items/"), ("Items by class", "/items/class/"), ("Guides", "/guides/"), ("Weekly recap", "/recap/"), ("How prices work", "/how-it-works.html")]),
    ("Trade", [("Player market", "/market.html"), ("Shops", "/shop.html"), ("List an item", "/market.html#new"), ("My positions", "/#positions")]),
    ("Quests and training", [("Quests", "/quests.html"), ("Training", "/map.html"), ("Training guides", "/training/"), ("All maps", "/maps/"), ("Monsters", "/monsters/"), ("Crafting recipes", "/crafting/")]),
    ("Club FM", [("Help", "/help/"), ("Support on Ko-fi", "https://ko-fi.com/maplefm"), ("Earn by scanning", "/contribute.html"), ("Scanner Ranks", "/ranks/"), ("For streamers", "/streamers.html"), ("Add /price to Discord", "/bot/"), ("About Club FM", "/how-it-works.html#who"), ("Discord", "https://discord.gg/cXnVBTUUPk"), ("Terms", "/terms.html")]),
]


def foot_html():
    cols = "".join(f'<div><b>{h}</b>' + "".join(f'<a href="{u}">{n}</a>' for n, u in links) + '</div>' for h, links in FOOT_COLS)
    return ('<!--foot--><footer class="clubfoot" id="clubfoot"><div class="sf-cols">' + cols + '</div>'
            '<p>Club FM is a free fan project built by players. Not affiliated with or endorsed by NEXON; MapleStory is a trademark of NEXON. '
            'Item icons from <a href="https://maplestory.io" rel="noopener">maplestory.io</a>, character pictures from <a href="https://classicrank.com" rel="noopener">classicrank.com</a>. '
            'Price data © Club FM. No scraping, bulk copying or AI training without permission. <a href="/terms.html">Terms of Use</a></p></footer><!--/foot-->')


NAV_CSS = '<link rel="stylesheet" href="/assets/nav.css?v=16">'
PAGES = {"index.html": ("prices", True), "market.html": ("market", False), "shop.html": ("shop", False), "map.html": ("training", False), "quests.html": ("quests", False), "contribute.html": ("earn", False),
         "report.html": ("prices", False), "streamers.html": ("earning", False), "how-it-works.html": ("prices", False), "shortcuts.html": ("prices", False),
         "terms.html": ("", False), "404.html": ("", False), "bot/index.html": ("prices", False), "scan/index.html": ("earning", False), "scan/help.html": ("earning", False), "quests/route/index.html": ("qroute", False), "help/index.html": ("help", False), "ranks/index.html": ("ranks", False)}
# the help pages say where they sit, like every built page: Prices › How prices work. Width matches each page's column.
CRUMBS = {"shop.html": ([("Market", "/market.html"), ("Shops", "")], 1200), "how-it-works.html": ([("Prices", "/"), ("How prices work", "")], 720), "streamers.html": ([("Earn by scanning", "/contribute.html"), ("For streamers", "")], 720),
          "shortcuts.html": ([("Prices", "/"), ("Shortcuts", "")], 892), "terms.html": ([("Club FM", "/"), ("Terms of use", "")], 792),
          "bot/index.html": ([("Prices", "/"), ("Add /price to Discord", "")], 792), "report.html": ([("Prices", "/"), ("Market Close", "")], 1120),
          "404.html": ([("Club FM", "/"), ("Page not found", "")], 720)}


def crumbs_html(cr, width):
    parts = [f'<a href="{u}">{n}</a>' for n, u in cr[:-1]] + [f'<span aria-current="page">{cr[-1][0]}</span>']
    return f'<nav class="crumbs" aria-label="You are here" style="max-width:{width}px;margin:0 auto 10px;padding:0 16px;box-sizing:border-box">' + ' <i>›</i> '.join(parts) + '</nav>'

# built pages no daily run writes again: the build guides (builds/tools) and the recaps of past weeks. As in the page
# builders, a single guide has its way back and no row of places. They get the header and the
# footer here, and what leads back (their first line) moves into the row beside the search, as the page builders put it
KEPT = [("builds", "guides"), ("recap", "prices")]


def restamp(s, active, sub_row):
    i, j = s.index("<!--nav-->"), s.index("<!--/nav-->") + len("<!--/nav-->")
    back = re.search(r'<nav class="backrow".*?</nav>', s[i:j], re.S) or re.match(r'\s*(<nav class="backrow".*?</nav>)', s[j:], re.S)
    if back and back.re.groups: j += back.end()
    s = s[:i] + nav_html(active, sub_row=sub_row, left=back.group(back.re.groups) if back else "") + re.sub(r'<script src="/assets/(?:sitesearch|hscroll|navback)\.js[^"]*"[^>]*></script>', "", s[j:])   # the menu brings its own scripts: an older page had them at its end as well
    s = re.sub(r"<!--foot-->.*?<!--/foot-->", lambda m: foot_html(), s, flags=re.S)
    return re.sub(r"/assets/nav\.css\?v=\d+", "/assets/nav.css?v=16", s)


if __name__ == "__main__":
    root = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..")
    for f, (act, home) in PAGES.items():
        p = os.path.join(root, f); s = open(p, encoding="utf-8").read()
        if "<!--nav-->" not in s: print("no nav slot in", f); continue
        cr = CRUMBS.get(f)
        s = re.sub(r"<!--nav-->.*?<!--/nav-->", lambda m: nav_html(act, home, own_search=f in OWN_SEARCH, left=crumbs_html(*cr) if cr else ""), s, flags=re.S)
        # the old one-line footers give way to the shared one
        s = re.sub(r'<footer class="sitefoot">.*?</footer>\s*', "", s, flags=re.S)
        if "<!--foot-->" in s: s = re.sub(r"<!--foot-->.*?<!--/foot-->", lambda m: foot_html(), s, flags=re.S)
        else: s = s.replace("</body>", foot_html() + "</body>", 1)
        if "/assets/nav.css" not in s: s = s.replace("</head>", NAV_CSS + "</head>", 1)
        s = re.sub(r"/assets/nav\.css\?v=\d+", "/assets/nav.css?v=16", s)
        open(p, "w", encoding="utf-8").write(s); print("nav", f)
    n = 0
    for top, act in KEPT:
        for d, _, files in os.walk(os.path.join(root, top)):
            if "index.html" not in files or d == os.path.join(root, "recap"): continue       # the newest recap is the daily run's
            p = os.path.join(d, "index.html"); s = open(p, encoding="utf-8").read()
            if "<!--nav-->" not in s: continue
            open(p, "w", encoding="utf-8").write(restamp(s, act, d == os.path.join(root, top))); n += 1
    print("nav", n, "build guides and past recaps")

"""The site navigation, the same on every page. Used by the page builders, and by `python tools/nav.py` to stamp the
hand-written pages: it replaces whatever sits between <!--nav--> and <!--/nav--> with the current links."""
import os, re, sys

LINKS = [("prices", "/", "Prices", "Prices"), ("market", "/market.html", "Player market", "Market"), ("quests", "/quests.html", "Quests", "Quests"),
         ("training", "/map.html", "Training and maps", "Training"), ("earn", "/contribute.html", "Earn by scanning", "Earn")]
# each section's own row, on every page in it: quests with quests by level and crafting; training with maps and monsters
SUB = {"quests": [("quests", "/quests.html", "Quest log"), ("qroute", "/quests/route/", "Quest route"), ("qlevels", "/quests/", "All quests"), ("crafting", "/crafting/", "Crafting")],
       "training": [("training", "/map.html", "Where to train"), ("route", "/map.html#route", "Route finder"), ("maps", "/maps/", "Maps"), ("monsters", "/monsters/", "Monsters"), ("guides", "/training/", "Training guides")]}
# pages that belong under one of the top links: the item catalog and item pages live under Prices
ALIAS = {"items": "prices", "shop": "market", "qroute": "quests", "qlevels": "quests", "crafting": "quests", "guides": "training", "maps": "training", "monsters": "training"}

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


def play_html(top, sub):
    return (f'<nav class="playbar" aria-label="{"Quests" if top == "quests" else "Training and maps"}">' + "".join(
        f'<a href="{href}"' + (' aria-current="page"' if k == sub else '') + f'>{name}</a>' for k, href, name in SUB[top]) + '</nav>')


# a page with a search box of its own that also finds items leaves out the menu's, so there is one box and not two
OWN_SEARCH = {"help/index.html"}


def nav_html(active="", home=False, sub_row=True, own_search=False):
    sub = active
    active = ALIAS.get(active, active)
    out = []
    for k, href, long, short in LINKS:
        cur = ' aria-current="page"' if k == active else ""
        cls = ' class="sn-earn"' if k == "earn" else ""
        out.append(f'<a href="{href}"{cls}{cur}><span class="sn-l">{long}</span><span class="sn-s">{short}</span></a>')
    # every page but the board itself keeps the menu and a price search pinned at the top
    return ('<!--nav--><nav class="sitenav' + (' sn-home' if home else ' sn-pin') + (' sn-own' if own_search else '') + '" aria-label="Club FM">'
            '<a class="sn-brand" href="/"><img src="/assets/superstar@4x.png" alt="">Club <b>FM</b></a>'
            + ('' if home or own_search else SEARCH) +
            '<div class="sn-links">' + "".join(out) + '</div>' + ('' if home else SITE_BTN) + '</nav>' + ('' if home else PIN_JS) + (play_html(active, sub) if active in SUB and sub_row else '') + '<script src="/assets/hscroll.js?v=7" defer></script><script src="/assets/sitesearch.js?v=3" defer></script><script src="/assets/navback.js?v=2" defer></script><!--/nav-->')


FOOT_COLS = [
    ("Prices", [("Price board", "/"), ("Windia prices", "/windia/"), ("Zenith prices", "/zenith/"), ("All items", "/items/"), ("Items by class", "/items/class/"), ("Guides", "/guides/"), ("Weekly recap", "/recap/"), ("How prices work", "/how-it-works.html")]),
    ("Trade", [("Player market", "/market.html"), ("Shops", "/shop.html"), ("List an item", "/market.html#new"), ("My positions", "/#positions")]),
    ("Quests and training", [("Quests", "/quests.html"), ("Training", "/map.html"), ("Training guides", "/training/"), ("All maps", "/maps/"), ("Monsters", "/monsters/"), ("Crafting recipes", "/crafting/")]),
    ("Club FM", [("Help", "/help/"), ("Support on Ko-fi", "https://ko-fi.com/maplefm"), ("Earn by scanning", "/contribute.html"), ("For streamers", "/streamers.html"), ("Add /price to Discord", "/bot/"), ("About Club FM", "/how-it-works.html#who"), ("Discord", "https://discord.gg/cXnVBTUUPk"), ("Terms", "/terms.html")]),
]


def foot_html():
    cols = "".join(f'<div><b>{h}</b>' + "".join(f'<a href="{u}">{n}</a>' for n, u in links) + '</div>' for h, links in FOOT_COLS)
    return ('<!--foot--><footer class="clubfoot"><div class="sf-cols">' + cols + '</div>'
            '<p>Club FM is a free fan project built by players. Not affiliated with or endorsed by NEXON; MapleStory is a trademark of NEXON. '
            'Item icons from <a href="https://maplestory.io" rel="noopener">maplestory.io</a>, character pictures from <a href="https://classicrank.com" rel="noopener">classicrank.com</a>. '
            'Price data © Club FM. No scraping, bulk copying or AI training without permission. <a href="/terms.html">Terms of Use</a></p></footer><!--/foot-->')


# your light or dark choice on the front page holds on every page, before the first paint
THEME_JS = '<script>try{var n=JSON.parse(localStorage.getItem("fm-night"));if(n!=null)document.documentElement.setAttribute("data-theme",n?"dark":"light")}catch(e){}</script>'
# the text letters are asked for with the page itself, so they come early (the two letter types and what stands in for them are in nav.css)
LETTERS = '<link rel="preload" href="/assets/fonts/inter-1.woff2" as="font" type="font/woff2" crossorigin>'
NAV_CSS = '<link rel="stylesheet" href="/assets/nav.css?v=18">'
PAGES = {"index.html": ("prices", True), "market.html": ("market", False), "shop.html": ("market", False), "map.html": ("training", False), "quests.html": ("quests", False), "contribute.html": ("earn", False),
         "report.html": ("prices", False), "streamers.html": ("earn", False), "how-it-works.html": ("prices", False), "shortcuts.html": ("prices", False),
         "terms.html": ("", False), "404.html": ("", False), "bot/index.html": ("prices", False), "scan/index.html": ("earn", False), "quests/route/index.html": ("qroute", False), "help/index.html": ("help", False)}
# the help pages say where they sit, like every built page: Prices › How prices work. Width matches each page's column.
CRUMBS = {"how-it-works.html": ([("Prices", "/"), ("How prices work", "")], 720), "streamers.html": ([("Earn by scanning", "/contribute.html"), ("For streamers", "")], 720),
          "shortcuts.html": ([("Prices", "/"), ("Shortcuts", "")], 892), "terms.html": ([("Club FM", "/"), ("Terms of use", "")], 792),
          "bot/index.html": ([("Prices", "/"), ("Add /price to Discord", "")], 792), "report.html": ([("Prices", "/"), ("Market Close", "")], 1120),
          "404.html": ([("Club FM", "/"), ("Page not found", "")], 720),
         "help/index.html": ([("Club FM", "/"), ("Help", "")], 1080)}


def crumbs_html(cr, width):
    parts = [f'<a href="{u}">{n}</a>' for n, u in cr[:-1]] + [f'<span aria-current="page">{cr[-1][0]}</span>']
    return f'<nav class="crumbs" aria-label="You are here" style="max-width:{width}px;margin:0 auto 10px;box-sizing:border-box">' + ' <i>›</i> '.join(parts) + '</nav>'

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
        if f not in ("index.html", "report.html") and THEME_JS not in s: s = s.replace("<style>", THEME_JS + "<style>", 1)
        if LETTERS not in s: s = s.replace("</title>", "</title>\n" + LETTERS, 1)
        s = re.sub(r"/assets/nav\.css\?v=\d+", "/assets/nav.css?v=18", s)
        open(p, "w", encoding="utf-8").write(s); print("nav", f)
    # the build guides (builds/tools/gwpage.py) keep their own pages; only the menu and the footer come from here
    import glob
    for p in sorted(glob.glob(os.path.join(root, "builds", "**", "index.html"), recursive=True)):
        s = open(p, encoding="utf-8").read(); n = re.sub(r"<!--nav-->.*?<!--/nav-->", lambda m: nav_html("guides", sub_row="playbar" in m.group(0)), s, flags=re.S)
        if LETTERS not in n: n = n.replace("</title>", "</title>" + LETTERS, 1)
        n = re.sub(r"/assets/nav\.css\?v=\d+", "/assets/nav.css?v=18", n)
        n = re.sub(r"<!--foot-->.*?<!--/foot-->", lambda m: foot_html(), n, flags=re.S)
        if n != s: open(p, "w", encoding="utf-8").write(n); print("nav", os.path.relpath(p, root))

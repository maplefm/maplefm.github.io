"""One set of colours, fonts and sizes for every page (Dec 2026).

The pages that load no shared stylesheet of their own (quests, map, shop, terms, ...) each used to carry a private copy of
the colours, and the copies had drifted into five different looks. The values now live here once. This writes them between
the /*look*/ and /*endlook*/ marks of every page and stylesheet that has the marks, so no page needs an extra request.

    python3 tools/look.py           write the values
    python3 tools/look.py --check   exit 1 if a page is out of date (tests/look.py runs this)
"""
import glob, os, re, sys

LIGHT = """--bg:#f6f3fc;--panel:#fff;--panel2:#f5f1fc;--line:#e8e1f4;--line2:#d7cbec;--ink:#1d1430;--muted:#6a6184;
--accent:#6d3fd1;--fill:#6d3fd1;--fill-hover:#5a30b5;--on-fill:#fff;--soft:#f1eafe;--accent-ink:#4c22a6;
--up:#0f7a54;--up-soft:#e3f3ec;--down:#b93425;--down-soft:#fbe9e6;--warn:#8f4a00;
--gold:#d9a520;--gold-hi:#8a5f00;--gold-soft:#fff4d6;--slot:#f1ecfa;--field:#8d81a9;--shadow:0 1px 2px rgba(16,18,24,.05),0 8px 24px rgba(16,18,24,.06)"""
DARK = """--bg:#0d0916;--panel:#161025;--panel2:#1e1733;--line:#2a2142;--line2:#3a2f56;--ink:#ece8f7;--muted:#a49bc0;
--accent:#a57cff;--fill:#7447d6;--fill-hover:#7d52df;--on-fill:#fff;--soft:#251a40;--accent-ink:#cbb4ff;
--up:#3ccf91;--up-soft:#12291f;--down:#ff7a6b;--down-soft:#331a1a;--warn:#f0b45a;
--gold:#f6c94a;--gold-hi:#f6c94a;--gold-soft:#3a2f12;--slot:#5d5088;--field:#6f6394;--shadow:0 1px 2px rgba(0,0,0,.4),0 12px 32px rgba(0,0,0,.35)"""
# the names older pages use for the same things
SAME = """--card:var(--panel);--wood:var(--line);--accent2:var(--accent);--accent-soft:var(--soft);--ok:var(--up);--ok-soft:var(--up-soft);
--bad:var(--down);--bad-soft:var(--down-soft);--no:var(--down);--no-soft:var(--down-soft);
--display:Outfit,Inter,system-ui,sans-serif;--body:Inter,system-ui,sans-serif"""

BLOCK = (f":root{{{LIGHT};\n{SAME};color-scheme:light}}\n"
         f"@media (prefers-color-scheme:dark){{:root:not([data-theme=\"light\"]){{{DARK};color-scheme:dark}}}}\n"
         f":root[data-theme=\"dark\"]{{{DARK};color-scheme:dark}}\n"
         "::placeholder{color:var(--muted);opacity:1}\n"
         # the keyboard always shows where it is, a switched-off button looks switched off, and a filled button answers the mouse
         ":where(a,button,input,select,textarea,summary,[tabindex]):focus-visible{outline:3px solid var(--accent);outline-offset:2px}\n"
         ":where(input,select):disabled{opacity:.55;cursor:default}\n"
         "html button:disabled:disabled{opacity:1;cursor:default;background:var(--soft);color:var(--muted);border-color:var(--line);box-shadow:none}\n"
         "@media (hover:hover){.btn.go:not(:disabled):hover,.btn.pri:not(:disabled):hover,.btnx:not(.ghost):not(.ok):not(:disabled):hover,.cta:not(.alt):hover,.hb.main:hover,a.b:hover,a.go:hover,.navh:hover,.code button:hover,"
         ".nextbar a:hover,.fill button.yes:hover,.dgo:hover{background:var(--fill-hover)}}\n"
         # fingers: buttons, boxes and lists to pick from are 44 px high on a phone; a page can still set its own size
         "@media (max-width:760px),(pointer:coarse){:where(button,select,summary,textarea,input:not([type=checkbox]):not([type=radio]):not([type=range]):not([type=color]),.btn,.btnx,.hb,.cta,.chip,.b,.go,.seg a,.ptabs a){min-height:44px;box-sizing:border-box}.navh{padding-top:5px;padding-bottom:5px}"
         # a link inside text keeps its size, but a finger may land up to 10 px above or below it
         ":where(p,li,h3,b,.il,.mchip,.npc,.wtip,.alts,.it,.bring)>:where(a:not(table *,.tile,.pchip,.btn,.navh)){position:relative}"
         ":where(p,li,h3,b,.il,.mchip,.npc,.wtip,.alts,.it,.bring)>a:where(:not(table *,.tile,.pchip,.btn,.navh))::after{content:\"\";position:absolute;top:-10px;bottom:-10px;left:-2px;right:-2px}"
         # three links or more in one text wrap onto lines of their own, so those lines stand a finger apart
         "main p:not(.foot):not(.sub):has(>a~a~a),main li:not(.stop):has(>a~a~a){line-height:44px}main p.note:has(>a~a),main li:has(>a~.navh),:is(li,p.foot):has(>a.lk~a.lk){line-height:40px!important}:is(main,.wrap,body) label:has(>input[type=checkbox]){min-height:44px;align-items:center}main table .il,main table .il>a{min-height:44px}main table td>a:where(:only-child):not(.lv,.navh){display:inline-flex;align-items:center;min-height:44px}}")
MARKS = re.compile(r"/\*look\*/.*?/\*endlook\*/", re.S)
ROOT = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..")
FILES = ["*.html", "assets/pages.css", "bot/index.html", "scan/index.html", "quests/route/index.html", "help/index.html"]


def stamp(text):
    return MARKS.sub(lambda m: "/*look*/\n" + BLOCK + "\n/*endlook*/", text)


def main(check=False):
    stale, seen = [], 0
    for pat in FILES:
        for p in sorted(glob.glob(os.path.join(ROOT, pat))):
            s = open(p, encoding="utf-8").read()
            if "/*look*/" not in s: continue
            seen += 1; n = stamp(s)
            if n == s: continue
            stale.append(os.path.relpath(p, ROOT))
            if not check: open(p, "w", encoding="utf-8").write(n)
    print(("out of date: " if check else "written: ") + (", ".join(stale) or "none"), f"({seen} files use the shared look)")
    return 1 if check and stale else 0


if __name__ == "__main__":
    sys.exit(main("--check" in sys.argv))

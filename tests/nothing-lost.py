#!/usr/bin/env python3
"""Nothing disappears by accident: every page keeps the functions listed in tests/functions.json.

A redesign once dropped four buttons from the equipment card without anyone noticing. This reads the source of each
page and script and lists what a player can use there: controls, words on buttons, saved settings, keys, links that
open a place on the page, links, menu choices, and what is read or sent. It reads the source, so it cannot see
a control that is there and hidden or dead: tests/feature-list.cjs (PR 1115) and the page tests press things in a browser. A function that is on the list and gone from the page fails.

  python3 tests/nothing-lost.py            check
  python3 tests/nothing-lost.py --write    write the list again, after removing or renaming something on purpose
"""
import html, json, os, re, sys
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
LIST = os.path.join(ROOT, "tests", "functions.json")
PAGES = """index.html market.html quests.html quests/route/index.html map.html shop.html contribute.html streamers.html
report.html scan/index.html shortcuts.html terms.html how-it-works.html bot/index.html 404.html
tools/nav.py""".split() + sorted("assets/" + f for f in os.listdir(os.path.join(ROOT, "assets")) if f.endswith(".js") and not f.endswith(".min.js"))
KINDS = {
    "saved": r'(?:get|set|remove)Item\(\s*["\']([^"\']+)["\']',
    "keys": r'\.key\s*={2,3}\s*["\']([^"\']+)["\']',
    "place links": r'(?:/\^#|location\.hash\s*=\s*["\']#|["\']#)([a-z][a-z-]*[=-]?)(?=["\'(&\\+)]|$)',
    "reads and sends": r'fetch\(\s*((?:[A-Z]+ \+ )?["\'][^"\'?]+)',
    "controls": r'<(?:button|select|input|textarea)\b[^>]*\bid="([\w-]+)"',
    "links": r'\bhref\s*=\s*\\?["\']([^"\'?${}<>\s]+)|",\s*"(/[\w/.#=-]*)"\s*[,)\]]',
    "menu choices": r'<option\b[^>]*>([^<]+)<|\[\s*"[\w-]*",\s*"([A-Z][^"]{1,40})"',
    "listens for": r'addEventListener\(\s*["\'](\w+)["\']',
}


def functions(text):
    out = {k: sorted({"".join(x) if isinstance(x, tuple) else x for x in re.findall(p, text)}) for k, p in KINDS.items()}
    # files of the page itself, and the marks of a made-up address, are not places to go
    # which items the front page links to changes every day; that it links to item pages does not
    out["links"] = sorted({re.sub(r"^((?:https://maplefm\.gg)?/(?:item|c|quest|monster|map)/)[a-z0-9-]+/$", r"\1", x) for x in out["links"]})
    out["links"] = [x for x in out["links"] if not re.search(r"\.(css|png|ico|js|woff2)\b|fonts\.g|^[#'+]?$", x)]
    # colours such as "#fff" are not places
    out["place links"] = [x for x in out["place links"] if not re.fullmatch(r"[a-f]{3}|[a-f]{6}", x)]
    words = {html.unescape(re.sub(r"<[^>]*>", " ", w)) for w in re.findall(r"<button\b[^>]*>(.*?)</button>", text, re.S)}
    words |= set(re.findall(r'el\(\s*"button",\s*(?:"[^"]*"|null),\s*"([^"]+)"', text))
    # words a script puts on something to press: el("button", "x", on ? "Watching" : "Watch"), btn("Sell list", ...), { label: "Log a trade" }
    for m in re.findall(r'(?:el\(\s*"(?:button|a)",[^,]*,|\b\w*[bB]tn\w*\(|\b(?:label|text)\s*:)([^\n]{0,160})', text):
        words |= {w for w in re.findall(r'"([^"\\]{2,40})"', m) if re.match(r"[^a-z]*[A-Z]", w)}
    out["button words"] = sorted({" ".join(w.split()) for w in words if re.search(r"[A-Za-z]{2}", w) and len(w) < 80 and not re.search(r"\+ *$|^ *\+$|['\"] *\+", w)})
    return {k: v for k, v in out.items() if v}


def missing(want, have):
    return [(k, x) for k, l in want.items() for x in l if x not in have.get(k, [])]


def main():
    now = {p: functions(open(os.path.join(ROOT, p), encoding="utf-8").read()) for p in PAGES if os.path.exists(os.path.join(ROOT, p))}
    if "--write" in sys.argv:
        json.dump(now, open(LIST, "w", encoding="utf-8"), indent=1, ensure_ascii=False)
        print("wrote", sum(len(l) for p in now.values() for l in p.values()), "functions on", len(now), "pages and scripts")
        return 0
    want, bad = json.load(open(LIST, encoding="utf-8")), 0
    for p, w in want.items():
        for k, x in missing(w, now.get(p, {})):
            bad += 1
            print("GONE  %s: %s: %s" % (p, k, x))
    n = sum(len(l) for p in want.values() for l in p.values())
    print("%d functions on %d pages and scripts, %d gone" % (n, len(want), bad))
    if bad:
        print("If one was removed on purpose, say so in the pull request and run this with --write.")
    # the check itself must notice a loss
    probe = functions('<button id="watch">Watch</button><script>localStorage.setItem("fm-w",1)</script>')
    if not n or missing({"controls": ["watch"], "saved": ["fm-w"], "button words": ["Watch"]}, probe) or len(missing({"controls": ["sell"]}, probe)) != 1:
        print("FAIL  the check no longer notices a missing function")
        return 1
    return 1 if bad else 0


if __name__ == "__main__":
    sys.exit(main())

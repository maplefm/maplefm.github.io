"""Sitemap dates move only when a page really changes, IndexNow sends only those pages, thin pages stay out of search."""
import os, sys, json, tempfile
sys.path.insert(0, os.path.join(os.path.dirname(__file__), "..", "tools"))
from itempages import same_page, sigof
from indexnow import changed
ok = True
def check(c, m):
    global ok
    print(("ok   " if c else "FAIL ") + m); ok &= bool(c)
r = {"typ": 100000, "salesN": 40}
a = sigof(r, {"d": [["Snail", 1]]}, False)
check(same_page(sigof({"typ": 103000, "salesN": 40}, {"d": [["Snail", 1]]}, False), a), "3% move keeps the date")
check(not same_page(sigof({"typ": 110000, "salesN": 40}, {"d": [["Snail", 1]]}, False), a), "10% move changes the date")
check(not same_page(sigof(r, {"d": [["Snail", 1]], "q": [1]}, False), a), "new quest data changes the date")
check(not same_page(sigof(r, {"d": [["Snail", 1]]}, True), a), "going out of search changes the date")
check(same_page(sigof({"typ": 0.5, "salesN": 1}, {}, False), sigof({"typ": 0.5, "salesN": 1}, {}, False)), "tiny prices compare equal")
check(changed({"a": "1", "b": "2", "c": "3"}, {"a": "1", "b": "1"}) == ["b", "c"], "IndexNow sends only new and moved pages")
sm = open(os.path.join(os.path.dirname(__file__), "..", "sitemap.xml")).read()
check("/item/war-hammer/" not in sm or "noindex" not in open(os.path.join(os.path.dirname(__file__), "..", "item", "war-hammer", "index.html")).read(), "no noindex page in the sitemap (war-hammer)")
sys.exit(0 if ok else 1)

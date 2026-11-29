"""Tell Bing and the other IndexNow engines which pages are new or really changed, so they are crawled within days.
Google doesn't take IndexNow; it reads the sitemap.

  python tools/indexnow.py sitemap.xml [old-sitemap.xml]

With the sitemap from before the rebuild, only pages that are new or whose lastmod moved are sent. Sending every page
every day (4,600 a run in Nov 2026) tells the engines nothing about what changed. Without an old sitemap, nothing is
sent unless --all is given.
"""
import json, re, sys, urllib.request
KEY = "3faa5be7664b21768c09c73941b32181"


def pairs(path):
    try: return dict(re.findall(r"<loc>([^<]+)</loc>\s*(?:<lastmod>([^<]*)</lastmod>)?", open(path, encoding="utf-8").read()))
    except Exception: return None


def changed(new, old):
    return [u for u, d in new.items() if old.get(u) != d]


if __name__ == "__main__":
    new = pairs(sys.argv[1]) or {}
    old = pairs(sys.argv[2]) if len(sys.argv) > 2 and sys.argv[2] != "--all" else None
    if old is None and "--all" not in sys.argv:
        print("indexnow: no old sitemap, nothing sent"); sys.exit(0)
    urls = list(new) if old is None else changed(new, old)
    print("indexnow:", len(urls), "of", len(new), "pages new or changed")
    for i in range(0, len(urls), 9000):
        body = json.dumps({"host": "maplefm.gg", "key": KEY, "keyLocation": f"https://maplefm.gg/{KEY}.txt", "urlList": urls[i:i + 9000]}).encode()
        req = urllib.request.Request("https://api.indexnow.org/indexnow", body, {"Content-Type": "application/json; charset=utf-8"})
        try: print("indexnow", urllib.request.urlopen(req, timeout=30).status, len(urls[i:i + 9000]))
        except Exception as e: print("indexnow", e)

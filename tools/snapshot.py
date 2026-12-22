"""Build data/summary.json by running the real price board in a headless browser.

The page already knows how to turn raw scans into the price board; this runs it once on the server so
visitors get the finished board from one small file at once, then the raw scans load behind it.

  python3 tools/snapshot.py SITE_DIR LIVE_DIR OUT.json
SITE_DIR holds index.html and its files (main), LIVE_DIR the data branch checkout. Requests for the
live data URL are answered from LIVE_DIR, so the summary matches the data just committed.
"""
import sys, os, json, time
from playwright.sync_api import sync_playwright

SITE, LIVE, OUT = sys.argv[1], sys.argv[2], sys.argv[3]
# SNAP_WORLD=zenith: the same board run on Zenith's scans alone (inbox-zenith.json), writing Zenith's own prices to
# OUT and its public copy beside it as summary-zenith-public.json. Nothing of Windia's goes in, and the Windia-only
# extras (the first-visit board upload, hover nudges, spelling list) are skipped.
WORLD = (os.environ.get("SNAP_WORLD") or "").strip().lower()
ALT = WORLD == "zenith"
RAW = "https://raw.githubusercontent.com/maplefm/maplefm.github.io/live/"
HOST = "https://maplefm.test/"

def ctype(f):
    return "text/html" if f.endswith(".html") else "application/json" if f.endswith(".json") else "application/octet-stream"

WORKER = "https://api.maplefm.gg/"
CORS = {"Access-Control-Allow-Origin": "https://maplefm.test", "Access-Control-Allow-Credentials": "true"}

# The board's windows reach back 7 days for listings and 14 days for sales and hovered rolls. Rows older than that
# change nothing on the server-built board, and the whole archive (530,000 rows on Nov 2) ran the headless browser out
# of memory: the snapshot and the public prices stopped updating for 7 hours. Older rows are left out here only.
CUT_ASK, CUT_SALE = time.time() - 7 * 86400, time.time() - 15 * 86400

def trim(docs):
    out = []
    for d in docs if isinstance(docs, list) else []:
        rows = [r for r in (d.get("rows") or []) if (r.get("t") or 0) > CUT_ASK or ((r.get("so") or r.get("x")) and (r.get("t") or 0) > CUT_SALE)]
        if rows or not d.get("rows"): out.append(dict(d, rows=rows))
    return out

def answer(route, req):
    url = req.url.split("?")[0]
    if url.startswith(WORKER):
        # the board's signed-in data comes from the Worker; here it is answered from the plain files just built
        if url[len(WORKER):] == "data/live":
            out = {}
            for f in (("inbox-zenith.json",) if ALT else ("watcher.json", "watcher-2.json", "watcher-3.json", "watcher-4.json", "streams.json", "streams-vods.json", "inbox.json")):
                p = os.path.join(LIVE, "data", f)
                if os.path.isfile(p):
                    try: out["data/" + f] = trim(json.load(open(p, encoding="utf-8")))
                    except Exception: pass
            return route.fulfill(status=200, content_type="application/json", headers=CORS, body=json.dumps(out))
        return route.abort()
    if url.startswith(RAW): f = os.path.join(LIVE, url[len(RAW):])
    elif url.startswith(HOST): f = os.path.join(SITE, url[len(HOST):] or "index.html")
    else: return route.abort()
    if os.path.isfile(f): route.fulfill(status=200, content_type=ctype(f), body=open(f, "rb").read())
    else: route.fulfill(status=404, body="")

# When Discord accepted each Mega Deal's post ("seller|item|price" to seconds, the feed's "sent"), so the page keeps a deal out of the public
# files until 10 minutes after its post. No record: null, and the page then holds everything that could be a deal longest.
def posted():
    try: feed = json.load(open(os.path.join(LIVE, "data", "discord_dealfeed" + ("_zenith" if ALT else "") + ".json"), encoding="utf-8"))
    except Exception: return None
    if not isinstance(feed, list): return None
    out = {}
    for d in feed:
        if not isinstance(d, dict) or not d.get("item") or not d.get("sent"): continue
        k = "%s|%s|%s" % (str(d.get("s")).lower(), str(d["item"]).lower(), d.get("p"))
        out[k] = max(out.get(k, 0), int(d["sent"]))
    return out

# when each listing first showed it could be a deal: the last build's "held" (assets/board.js fmHoldFirst). Read before this build writes
# over it. Without it a listing seen again would start its wait again.
def first():
    try: h = json.load(open(OUT, encoding="utf-8")).get("held")
    except Exception: return {}
    return {k: v for k, v in h.items() if isinstance(v, (int, float))} if isinstance(h, dict) else {}

with sync_playwright() as p:
    b = None
    for kw in ({"channel": "chrome"}, {}):
        try: b = p.chromium.launch(**kw); break
        except Exception as e: print("launch", kw, e)
    if not b: sys.exit(1)
    pg = b.new_page()
    pg.route("**/*", answer)
    pg.add_init_script("window.FM_POSTED=" + json.dumps(posted()) + ";window.FM_FIRST=" + json.dumps(first()))
    pg.goto(HOST + "index.html" + ("?w=zenith" if ALT else ""), wait_until="domcontentloaded")
    SKEY = "fm-summary-zenith" if ALT else "fm-summary"
    s = None
    # wait for the live build (not the preview the page shows first), then for the summary it saves after it
    for i in range(240):
        s = pg.evaluate("(function(){var t=window.FM_T0||{}; if(!t.live) return null; var at=performance.timeOrigin+t.live; try{var x=localStorage.getItem('" + SKEY + "'); return x&&JSON.parse(x).at>=at?x:null}catch(e){return null}})()")
        if s: break
        time.sleep(0.5)
    snap = None
    # From here on, everything read from the page is public. The members' summary above was saved from the full board;
    # fmGoPublic rebuilds the board without the listings still inside the members' 10-minute head start, so the board
    # file, the card slices, the cheapest equips, the public prices, the hover nudges and the spellings never carry a
    # held deal's price or count (Dec 15 2026). 0: nothing was held, nothing was rebuilt. If the rebuild cannot be
    # made, no public file is written this pass (the previous ones stay), because a late board is better than a leak.
    pub, first_seen = None, None
    try: first_seen = pg.evaluate("window.fmHoldFirst ? window.fmHoldFirst() : null")
    except Exception as e: print("first scans", type(e).__name__)
    try:
        held = pg.evaluate("window.fmGoPublic ? window.fmGoPublic() : -2")
        if held and held > 0:
            pub = pg.evaluate("window.fmSummaryNow ? JSON.stringify(window.fmSummaryNow()) : null")
            if not pub: held = -3
    except Exception as e:
        print("public rebuild", e); held = -4
    # this log is public, so it never says how many (a count is information about held deals too)
    print("public board: %s" % ("built" if held is not None and held >= 0 else "NOT built, the previous public files stay (%s)" % held))
    PUBLIC_OK = held is not None and held >= 0
    # Zenith gets its own finished board too, so switching worlds on the site is as quick as Windia (speed plan, Nov 28 2026)
    try: snap = pg.evaluate("window.fmSnap ? window.fmSnap() : null") if PUBLIC_OK else None
    except Exception as e: print("snap", e)
    if snap and os.environ.get("SNAP_OUT"): open(os.environ["SNAP_OUT"], "w", encoding="utf-8").write(snap)   # tests and local checks
    # the cheapest equip listed in the last 2 hours, for the build guides' weapon cards: cheap-<world>.json (Dec 4 2026)
    try:
        ch = pg.evaluate("window.fmCheap ? JSON.stringify(window.fmCheap()) : null") if PUBLIC_OK else None
        if ch: open(os.path.join(os.path.dirname(OUT) or ".", "cheap-" + ("zenith" if ALT else "windia") + ".json"), "w", encoding="utf-8").write(ch)
    except Exception as e: print("cheap", e)
    names = pg.evaluate("(function(){var cn=window.fmNames?window.fmNames():{}, m=window.fmClean?window.fmClean():{cl:{},out:{}}, cl={}, out={}; Object.keys(cn).forEach(function(k){ if(m.cl[k]) cl[k]=m.cl[k]; if(m.out[k]) out[k]=m.out[k]; }); return JSON.stringify({at:Date.now(), v:m.v||0, cl:cl, out:out});})()")
    b.close()
    if not s:
        print("no summary built"); sys.exit(1)
    j = json.loads(s)
    jp = json.loads(pub) if pub else j          # what the public files are cut from: the board without held deals
    print("summary%s: %d items, %d scanners, %d bytes" % (" (" + WORLD + ")" if ALT else "", len(j.get("rows") or []), len(j.get("who") or []), len(s)))
    if ALT and j.get("world") != "Zenith":
        print("not a Zenith board, not saved"); sys.exit(1)
    sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
    from vault import public_summary, private_summary
    if first_seen is None: first_seen = first()
    json.dump(dict(private_summary(j, jp if PUBLIC_OK else None), held=first_seen), open(OUT, "w", encoding="utf-8"), separators=(",", ":"))
    if ALT:
        if PUBLIC_OK: json.dump(public_summary(jp), open(os.path.join(os.path.dirname(OUT) or ".", "summary-zenith-public.json"), "w", encoding="utf-8"), separators=(",", ":"))
        key = os.environ.get("INBOX_PULL_KEY") or ""
        if snap and key:
            import urllib.request
            try:
                r = urllib.request.urlopen(urllib.request.Request(WORKER + "snap?w=zenith", snap.encode("utf-8"), {"Authorization": "Bearer " + key, "Content-Type": "application/json", "User-Agent": "maplefm pump"}), timeout=60)
                print("Zenith board snapshot: %d bytes, %s" % (len(snap), r.status))
            except Exception as e: print("Zenith board snapshot upload", e)
            try:   # one slice per item for the item card popup on every page (tools/cardslice.py)
                from cardslice import publish
                publish(snap, "Zenith", key)
            except Exception as e: print("Zenith card slices", e)
        sys.exit(0)
    # the public copy: prices only (tools/vault.py decides what stays for signed-in members)
    if PUBLIC_OK: json.dump(public_summary(jp), open(os.path.join(os.path.dirname(OUT) or ".", "summary-public.json"), "w", encoding="utf-8"), separators=(",", ":"))
    # equips that need a hover, for FM Watcher's "hover these" nudge: item names and typical prices only
    hw = jp.get("hw") or []
    if PUBLIC_OK: json.dump({"at": int(time.time()), "items": hw}, open(os.path.join(os.path.dirname(OUT) or ".", "hoverwanted.json"), "w", encoding="utf-8"), separators=(",", ":"))
    print("hover wanted: %d items" % len(hw))
    # the finished board for first visits: the Worker keeps it and serves it at /data/snap
    key = os.environ.get("INBOX_PULL_KEY") or ""
    if snap and key:
        import urllib.request
        try:
            r = urllib.request.urlopen(urllib.request.Request(WORKER + "snap", snap.encode("utf-8"), {"Authorization": "Bearer " + key, "Content-Type": "application/json", "User-Agent": "maplefm pump"}), timeout=60)
            print("board snapshot: %d bytes, %s" % (len(snap), r.status))
        except Exception as e: print("board snapshot upload", e)
        try:   # one slice per item for the item card popup on every page (tools/cardslice.py)
            from cardslice import publish
            publish(snap, "Windia", key)
        except Exception as e: print("card slices", e)
    elif snap: print("board snapshot built, %d bytes (no key to upload)" % len(snap))
    if snap and os.environ.get("SNAP_OUT"): open(os.environ["SNAP_OUT"], "w", encoding="utf-8").write(snap)   # tests read the whole board
    # the tidied spelling of every raw name, so visitors' first build skips that work
    nj = json.loads(names)
    print("names: %d, %d bytes" % (len(nj.get("cl") or {}), len(names)))
    if PUBLIC_OK: open(os.path.join(os.path.dirname(OUT) or ".", "names.json"), "w", encoding="utf-8").write(names)

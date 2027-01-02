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
# SNAP_WORLD=zenith: the same board run on Zenith's scans (inbox-zenith.json) and the stream reads, writing Zenith's own
# prices to OUT and its public copy beside it as summary-zenith-public.json. The board keeps of the stream reads only
# those placed in Zenith (board.js streamWorld, owner decision S1): Windia's and unplaced ones never count. Nothing of
# Windia's goes in, and the Windia-only extras (the first-visit board upload, hover nudges, spelling list) are skipped.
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
            for f in (("inbox-zenith.json", "streams.json", "streams-vods.json") if ALT else ("watcher.json", "watcher-2.json", "watcher-3.json", "watcher-4.json", "streams.json", "streams-vods.json", "inbox.json")):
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

# What the members' head start is judged by (worker/src/hold.js, which the page carries a copy of): the members' own record of
# posted deals, and the protections the last build wrote down with the time of that build. Read before this build writes
# over them. The deals job ran just before this one and can't post while it runs, so its record is complete as of now.
def hold_input():
    def read(p):
        try: return json.load(open(p, encoding="utf-8"))
        except Exception: return None
    feed, last = read(os.path.join(LIVE, "data", "discord_dealfeed" + ("_zenith" if ALT else "") + ".json")), read(OUT) or {}
    if not isinstance(feed, list): feed = None
    # no report from the job at all: nobody knows what was posted, and the page then holds the longest
    elif any(isinstance(d, dict) and not d.get("item") and d.get("asof") for d in feed): feed = feed + [{"asof": int(time.time())}]
    return {"feed": feed, "held": last.get("held") if isinstance(last.get("held"), dict) else {}, "built": last.get("at") or 0}

# The hourly sales of the last 7 days behind the equip charts: hourly-<world>.json (tools/hourly.py), once an hour. Always the
# last thing, when the prices are written and sent: an error, a crashed page or a hang here costs only the charts' file. It
# gets 90 seconds, and after a failure the next try is in the next hour, so it can't slow every pass. The last file stays;
# the page drops it after 6 hours.
def hourly_sales(pg):
    if not (PUBLIC_OK and os.environ.get("SALES_LEDGER_DIR")): return
    import signal, tempfile, zlib
    tried = os.path.join(tempfile.gettempdir(), "hourly-tried-%08x" % zlib.crc32(os.path.abspath(OUT).encode())); hour = str(int(time.time()) // 3600)
    def stop(*_): print("hourly: too slow, stopped", flush=True); os._exit(0)
    try:
        if os.path.isfile(tried) and open(tried).read() == hour: return print("hourly: failed this hour, the next try is in the next")
        open(tried, "w").write(hour)
        signal.signal(signal.SIGALRM, stop); signal.alarm(int(os.environ.get("HOURLY_LIMIT") or 90))
        sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
        import hourly
        print(hourly.build(pg, os.environ["SALES_LEDGER_DIR"], "Zenith" if ALT else "Windia", os.path.join(os.path.dirname(OUT) or ".", "hourly-" + ("zenith" if ALT else "windia") + ".json")))
        os.remove(tried)
    except BaseException as e: print("hourly", type(e).__name__)
    finally: signal.alarm(0)

# The price changes over 1, 3, 7 and 30 full days: daychange-<world>.json (tools/daychange.py). Made after the prices like the
# hourly sales, with its own 90 seconds; a failure costs only newer changes. The next pass hands the file to the board.
def day_changes(pg):
    if not (PUBLIC_OK and os.environ.get("SALES_LEDGER_DIR")): return
    import signal
    class Slow(Exception): pass
    def stop(*_): raise Slow()
    try:
        signal.signal(signal.SIGALRM, stop); signal.alarm(int(os.environ.get("HOURLY_LIMIT") or 90))
        sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
        import daychange
        names = pg.evaluate("window.fmNames ? window.fmNames() : {}")
        clean = {k: v["n"] for k, v in names.items() if isinstance(v, dict) and v.get("n")}
        skip = daychange.no_figure(os.path.join(SITE, "data", "itemdb.json"))
        print(daychange.build(os.environ["SALES_LEDGER_DIR"], "Zenith" if ALT else "Windia", clean, skip, os.path.dirname(OUT) or "."))
    except BaseException as e: print("day changes", type(e).__name__)
    finally: signal.alarm(0)

def day_input():
    try: return json.load(open(os.path.join(os.path.dirname(OUT) or ".", "daychange-%s.json" % ("zenith" if ALT else "windia")), encoding="utf-8"))
    except (OSError, ValueError): return None

with sync_playwright() as p:
    b = None
    for kw in ({"channel": "chrome"}, {}):
        try: b = p.chromium.launch(**kw); break
        except Exception as e: print("launch", kw, e)
    if not b: sys.exit(1)
    pg = b.new_page()
    pg.route("**/*", answer)
    before = hold_input()
    pg.add_init_script("window.FM_HOLD=" + json.dumps(before) + ";window.FM_DAYS=" + json.dumps(day_input()))
    pg.goto(HOST + "index.html" + ("?w=zenith" if ALT else ""), wait_until="domcontentloaded")
    SKEY = "fm-summary-zenith" if ALT else "fm-summary"
    s = None
    # wait for the live build (not the preview the page shows first), then for the summary it saves after it
    for i in range(240):
        s = pg.evaluate("(function(){var t=window.FM_T0||{}; if(!t.live) return null; var at=performance.timeOrigin+t.live; try{var x=localStorage.getItem('" + SKEY + "'); return x&&JSON.parse(x).at>=at?x:null}catch(e){return null}})()")
        if s: break
        time.sleep(0.5)
    # when the newest row this board counts was read, by kind of source, for the private scan check (tools/scanwatch.py): times
    # only, and only in the private summary. Read here, from the full board, so a held listing doesn't look left out
    try: src = pg.evaluate("(function(){var d=window.fmD&&window.fmD(); if(!d||!d.L||d.preview) return null; var o={main:0,players:0,streams:0}; d.L.forEach(function(l){var k=l.stream?'streams':l.who==='Partner'?'main':'players'; if(l.t>o[k]) o[k]=l.t;}); return o})()")
    except Exception as e: src = None; print("sources", type(e).__name__)
    snap = None
    # From here on, everything read from the page is public. The members' summary above was saved from the full board;
    # fmGoPublic rebuilds the board without the listings still inside the members' 10-minute head start, so the board
    # file, the card slices, the cheapest equips, the public prices, the hover nudges and the spellings never carry a
    # held deal's price or count (Dec 15 2026). 0: nothing was held, nothing was rebuilt. If the rebuild cannot be
    # made, no public file is written this pass (the previous ones stay), because a late board is better than a leak.
    pub, notes = None, None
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
    # the protections as they now stand, for the next build, the Worker and the pump's jobs. Private summary only
    try: notes = pg.evaluate("window.fmHoldNotes ? window.fmHoldNotes() : null")
    except Exception as e: print("protections", type(e).__name__)
    # Zenith gets its own finished board too, so switching worlds on the site is as quick as Windia (speed plan, Nov 28 2026)
    try: snap = pg.evaluate("window.fmSnap ? window.fmSnap() : null") if PUBLIC_OK else None
    except Exception as e: print("snap", e)
    if snap and os.environ.get("SNAP_OUT"): open(os.environ["SNAP_OUT"], "w", encoding="utf-8").write(snap)   # tests and local checks
    # the cheapest equip listed in the last 2 hours, for the build guides' weapon cards: cheap-<world>.json (Dec 4 2026)
    try:
        ch = pg.evaluate("window.fmCheap ? JSON.stringify(window.fmCheap()) : null") if PUBLIC_OK else None
        if ch: open(os.path.join(os.path.dirname(OUT) or ".", "cheap-" + ("zenith" if ALT else "windia") + ".json"), "w", encoding="utf-8").write(ch)
    except Exception as e: print("cheap", e)
    names = pg.evaluate("(function(){var cn=window.fmNames?window.fmNames():{}, m=window.fmClean?window.fmClean():{cl:{},out:{}}, cl={}, out={}; Object.keys(cn).forEach(function(k){ if(m.cl[k]) cl[k]=m.cl[k]; if(m.out[k]) out[k]=m.out[k]; }); return JSON.stringify({at:Date.now(), v:m.v||0, db:m.db||0, made:m.made||0, cl:cl, out:out});})()")
    if not s:
        print("no summary built"); sys.exit(1)
    j = json.loads(s)
    jp = json.loads(pub) if pub else j          # what the public files are cut from: the board without held deals
    print("summary%s: %d items, %d scanners, %d bytes" % (" (" + WORLD + ")" if ALT else "", len(j.get("rows") or []), len(j.get("who") or []), len(s)))
    if ALT and j.get("world") != "Zenith":
        print("not a Zenith board, not saved"); sys.exit(1)
    sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
    from vault import public_summary, private_summary, public_prices, public_scan
    if not notes: notes = {"held": before["held"]}
    json.dump(dict(private_summary(j, jp if PUBLIC_OK else None), **notes, **({"src": src} if src else {})), open(OUT, "w", encoding="utf-8"), separators=(",", ":"))
    if ALT:
        if PUBLIC_OK: json.dump(public_summary(jp), open(os.path.join(os.path.dirname(OUT) or ".", "summary-zenith-public.json"), "w", encoding="utf-8"), separators=(",", ":"))
        if PUBLIC_OK: json.dump(public_prices(public_summary(jp)), open(os.path.join(os.path.dirname(OUT) or ".", "prices-zenith.json"), "w", encoding="utf-8"), separators=(",", ":"))
        if PUBLIC_OK:
            try:      # only the Live sign in the header reads it: a fault here never costs the board or its upload
                t = json.dumps(public_scan(public_summary(jp)), separators=(",", ":"))
                with open(os.path.join(os.path.dirname(OUT) or ".", "scan-zenith.json"), "w", encoding="utf-8") as f: f.write(t)
            except Exception as e: print("scan time", type(e).__name__)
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
        day_changes(pg)
        hourly_sales(pg)
        sys.exit(0)
    # the public copy: prices only (tools/vault.py decides what stays for signed-in members)
    if PUBLIC_OK: json.dump(public_summary(jp), open(os.path.join(os.path.dirname(OUT) or ".", "summary-public.json"), "w", encoding="utf-8"), separators=(",", ":"))
    if PUBLIC_OK: json.dump(public_prices(public_summary(jp)), open(os.path.join(os.path.dirname(OUT) or ".", "prices-windia.json"), "w", encoding="utf-8"), separators=(",", ":"))
    if PUBLIC_OK:
        try:      # only the Live sign in the header reads it: a fault here never costs the board or its upload
            t = json.dumps(public_scan(public_summary(jp)), separators=(",", ":"))
            with open(os.path.join(os.path.dirname(OUT) or ".", "scan-windia.json"), "w", encoding="utf-8") as f: f.write(t)
        except Exception as e: print("scan time", type(e).__name__)
    # equips that need a hover, for FM Watcher's "hover these" nudge: item names and typical prices only
    hw = jp.get("hw") or []
    if PUBLIC_OK: json.dump({"at": int(time.time()), "items": hw}, open(os.path.join(os.path.dirname(OUT) or ".", "hoverwanted.json"), "w", encoding="utf-8"), separators=(",", ":"))
    print("hover wanted: %d items" % len(hw))
    # the finished board for first visits: the Worker keeps it and serves it at /data/snap
    key = os.environ.get("INBOX_PULL_KEY") or ""
    if snap and key:
        import urllib.request
        try:
            r = urllib.request.urlopen(urllib.request.Request(WORKER + "snap?w=windia", snap.encode("utf-8"), {"Authorization": "Bearer " + key, "Content-Type": "application/json", "User-Agent": "maplefm pump"}), timeout=60)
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
    day_changes(pg)
    hourly_sales(pg)

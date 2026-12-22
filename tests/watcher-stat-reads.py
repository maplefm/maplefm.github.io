"""FM Watcher, Cycle 8 R13: equipment stat reads that are right, and more of them.
Drives the watcher's own handle_job and Store with synthetic shops and popups (no game, no pictures of anyone):
  1 a popup taken while the pointer moved, or sat on the line between two rows, is dropped, never attached
  2 a seller's two copies of one item: a plain read needs a second agreeing read; an exact, checked read stands alone
  3 every slot left means no scroll passed (UP 0); slots used with no count keeps the listing open and is counted
  4 every equip row sent without stats says why (nh, mv, cut, ur, nm), and the server keeps only those codes
  5 the read checklist names the rows still to rest on, says it once per shop and again as reads come in
Runs against download/source (pass another folder as the first argument to test an older copy)."""
import os, sys, json, copy, shutil, tempfile, time, importlib
from PIL import Image
ROOT = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..")
SRC = sys.argv[1] if len(sys.argv) > 1 else os.path.join(ROOT, "download", "source")
fails = []
def ok(name, cond, note=""):
    print(("ok   " if cond else "FAIL ") + name + (" | " + str(note) if note else "")); cond or fails.append(name)
def safe(name, fn):
    try: fn()
    except Exception as e: ok(name + " (raised " + type(e).__name__ + ": " + str(e)[:80] + ")", False)
tmp = tempfile.mkdtemp(); src = os.path.join(tmp, "w"); shutil.copytree(SRC, src)
for f in ("items.json", "names.json", "maps.json", "reference.json", "statfit.json", "glyphs.json", "tipglyphs.json", "chat_names.json", "tiers.png"):
    p = os.path.join(ROOT, "scan", "py", f)
    if os.path.isfile(p) and not os.path.isfile(os.path.join(src, f)): shutil.copy(p, src)
sys.path.insert(0, src); os.chdir(src)
import fmparse, watcher as w
logs = []; w.HOOKS["log"] = lambda line: logs.append(str(line))
w.chime = lambda *a, **k: None
# nothing leaves this machine: no popup pictures, no hover-wanted list download
w.send_tip_image = lambda img: None; w.send_miss = lambda *a, **k: None; w.hover_wanted = lambda: {}
w.refresh_itemdb = lambda: None
CFG = {"save_review": False, "review_limit": 0, "publish": False, "deal_alerts": False, "coverage_tips": False}
S = fmparse.SHOP
Y = lambda i: int(round(S["row0"] + S["pitch"] * i))
BLANK = Image.new("RGB", (400, 600), (20, 20, 30))

def shop(seller, rows):
    return {"seller": seller, "rows": [dict(i=i, p=p, q=1, known=True, so=False, y=Y(n)) for n, (i, p) in enumerate(rows)], "dropped": 0}
def run(store, res, row=None, tip=None, **extra):
    """one shop look: the shop read as res, and (row given) the popup on that row read as tip"""
    w.worker.last_shop = None
    fmparse.read_shop_checked = lambda img, _r=res: copy.deepcopy(_r)
    fmparse.read_tooltip = lambda img, item=None, need_stats=True, _t=tip: copy.deepcopy(_t)
    ex = {"room": None, "ch": 3}
    if row is not None: ex.update(row=row, tip=BLANK, hid=1, hover=True, since=time.time()); ex.update(extra)
    w.handle_job(CFG, "shop", BLANK, ex, store)
def tip(stats, name="Aqua Brace"):
    return {"name": name, "stats": dict(stats), "lines": [name] + ["%s +%s" % kv for kv in stats.items()], "job": ""}
def rows_of(store):
    return {(r["s"], r["i"], r["p"]): r for d in store.published_docs() for r in d["rows"]}
def fresh(n):
    w.HV["c"] = {}; w.HV["day"] = time.strftime("%Y-%m-%d")
    w.CHECK.update(seller=None, read=-1, t=0.0) if hasattr(w, "CHECK") else None
    return w.Store(os.path.join(tmp, "store%d.json" % n), 14)
A = {"DEX": 4, "WDEF": 18, "CRIT": 2, "SLOTS": 5}                              # a clean Aqua Brace
B = {"DEX": 9, "DEX_b": 5, "WDEF": 18, "CRIT": 2, "SLOTS": 2, "UP": 3}         # its scrolled twin at 40M (+5 DEX in brackets)

# 1 pointer
def t1():
    ps = getattr(w, "pointer_steady", None)
    ok("pointer: steady on one row is steady", bool(ps) and ps((1, 15, 210), (1, 15, 211)))
    ok("pointer: crossing into the next row is not", bool(ps) and not ps((1, 15, 228), (2, 4, 232)))
    ok("pointer: on the line between two rows is not", bool(ps) and not ps((1, 2, 229), (1, 2, 229)))
    ok("pointer: moving 5 pixels within a row is not", bool(ps) and not ps((1, 10, 205), (1, 15, 210)))
    tp = getattr(w, "take_popup", None)
    ok("taking a popup checks the pointer", tp is not None)
    if tp:
        game, box = (0, 0, 1920, 1080), [100, 100, 400, 500]
        mid = lambda row, d=0: (300, 100 + S["row0"] + S["pitch"] * row + S["pitch"] / 2 + d)
        seq = []; w.HOOKS["cursor"] = lambda: seq.pop(0) if seq else None
        w.HOOKS["grab"] = lambda g, b: BLANK
        seq[:] = [mid(1), mid(1, 1)]
        ok("popup on a resting pointer: kept", tp(None, game, box, 1, [0, 0, 10, 10])[1] is False)
        seq[:] = [mid(1, 18), mid(2, -18)]
        ok("popup while the pointer crossed into the next row: flagged", tp(None, game, box, 1, [0, 0, 10, 10])[1] is True)
        seq[:] = [mid(1), mid(1)]
        ok("popup for another row than the hover's: flagged", tp(None, game, box, 2, [0, 0, 10, 10])[1] is True)
        seq[:] = [mid(1, 19.5), mid(1, 19.5)]
        ok("popup with the pointer on the line between rows: flagged", tp(None, game, box, 1, [0, 0, 10, 10])[1] is True)
        # the loop itself: a hover whose popup is taken while the pointer crosses rows goes to the reader flagged
        import queue
        cfgL = dict(CFG, shop_region=[100, 100, 400, 500], chat_region=[0, 900, 600, 1000], room_region=[0, 0, 50, 50], chat_every_seconds=9999, boards=False, sell_hover=False)
        saved = (w.hud_name, fmparse.looks_like_shop, w.tip_ready, w.look_chat)
        w.hud_name = lambda *a, **k: None; fmparse.looks_like_shop = lambda img: True; w.look_chat = lambda *a, **k: None
        def fake_ready(game, shop_box, t, sct=None): return 1, [0, 0, 10, 10]
        fake_ready.early = False; fake_ready.hid = 7; fake_ready.since = 0
        w.tip_ready = fake_ready
        def one_look(before, after):
            """the pointer is at before until the popup's picture is taken, and at after from then on"""
            L = w.LoopState(); L.last_chw = 1e12; jobs = queue.Queue(4); taken = []
            w.HOOKS["grab"] = lambda g, b: (taken.append(1) if list(b) == [0, 0, 10, 10] else None) or BLANK
            w.HOOKS["cursor"] = lambda: after if taken else before
            w.look(cfgL, None, game, time.time(), L, jobs, None)
            return jobs.get_nowait()[2] if not jobs.empty() else {}
        try:
            ex = one_look(mid(1), mid(2, -16))
            ok("loop: pointer crossing rows while the popup is taken: the job is flagged", ex.get("row") == 1 and ex.get("moved") is True, {k: v for k, v in ex.items() if k in ("row", "moved", "hid")})
            ex = one_look(mid(1), mid(1))
            ok("loop: a resting pointer: the job is not flagged", ex.get("row") == 1 and not ex.get("moved"), {k: v for k, v in ex.items() if k in ("row", "moved", "hid")})
        finally:
            w.hud_name, fmparse.looks_like_shop, w.tip_ready, w.look_chat = saved
        w.HOOKS["cursor"] = None; w.HOOKS["grab"] = None
    st = fresh(1); res = shop("TwinSeller", [("Aqua Brace", 20000000), ("Aqua Brace", 40000000)])
    run(st, res, row=0, tip=tip(B), moved=True)                 # the twin's popup, taken while the pointer moved
    r = rows_of(st)
    ok("moved: the next row's popup is not put on this copy", "x" not in r.get(("TwinSeller", "Aqua Brace", 20000000), {}), r.get(("TwinSeller", "Aqua Brace", 20000000)))
    ok("moved: counted as moved, not as read", w.HV["c"].get("moved") == 1 and not w.HV["c"].get("read"), w.HV["c"])
    ok("moved: the row says why (mv)", r.get(("TwinSeller", "Aqua Brace", 20000000), {}).get("xw") == "mv", r.get(("TwinSeller", "Aqua Brace", 20000000)))
    ok("moved: no 'couldn't read' message for it", not any("couldn't read a tooltip" in l for l in logs[-5:]))
safe("pointer", t1)

# 2 twins
def t2():
    st = fresh(2); res = shop("TwinSeller", [("Aqua Brace", 20000000), ("Aqua Brace", 40000000)])
    run(st, res, row=0, tip=tip(A))
    k = ("TwinSeller", "Aqua Brace", 20000000)
    ok("twin: one plain read of one of two copies doesn't stand yet", "x" not in rows_of(st).get(k, {}), rows_of(st).get(k))
    run(st, res, row=0, tip=tip(A))
    x = rows_of(st).get(k, {}).get("x") or {}
    ok("twin: a second read that agrees attaches it", x.get("DEX") == 4 and x.get("SLOTS") == 5, x)
    ok("twin: the other copy is untouched", "x" not in rows_of(st).get(("TwinSeller", "Aqua Brace", 40000000), {}))
    st = fresh(3)
    run(st, res, row=1, tip=tip(dict(B, _ex=1)))
    x = rows_of(st).get(("TwinSeller", "Aqua Brace", 40000000), {}).get("x") or {}
    ok("twin: an exact read that checks out stands on its own", x.get("DEX") == 9 and x.get("UP") == 3 and x.get("_ok") == 1, x)
    st = fresh(4); one = shop("OneSeller", [("Aqua Brace", 20000000), ("Work Gloves", 9000000)])
    run(st, one, row=0, tip=tip(A))
    x = rows_of(st).get(("OneSeller", "Aqua Brace", 20000000), {}).get("x") or {}
    ok("single copy: one plain read stands, as before", x.get("DEX") == 4, x)
safe("twins", t2)

# 3 upgrade count
def t3():
    st = fresh(5); res = shop("UpSeller", [("Aqua Brace", 20000000), ("Work Gloves", 30000000)])
    run(st, res, row=0, tip=tip(A))                                     # every slot left, no count read
    x = rows_of(st).get(("UpSeller", "Aqua Brace", 20000000), {}).get("x") or {}
    ok("every slot left: no scroll passed (UP 0)", x.get("UP") == 0, x)
    ok("and the hover list counts it as done", ("UpSeller", "Aqua Brace") in w.NUDGED)
    run(st, res, row=1, tip=tip({"ATT": 9, "WDEF": 6, "CRIT": 1, "SLOTS": 0}, "Work Gloves"))
    x = rows_of(st).get(("UpSeller", "Work Gloves", 30000000), {}).get("x") or {}
    ok("slots used, no count: no UP is made up", "UP" not in x and x.get("ATT") == 9, x)
    ok("slots used, no count: counted (upunk)", w.HV["c"].get("upunk") == 1, w.HV["c"])
    ok("slots used, no count: the hover list may ask again", ("UpSeller", "Work Gloves") not in w.NUDGED)
safe("upgrade count", t3)

# 4 reason codes
def t4():
    st = fresh(6); res = shop("WhySeller", [("Aqua Brace", 20000000), ("Work Gloves", 9000000), ("Elixir", 3000), ("Blue Sauna Robe", 500000)])
    run(st, res, row=0, tip=tip({"DEX": 4, "WDEF": 18, "CRIT": 2}))   # no upgrades line: cut
    run(st, res, row=1, tip=None)                                       # popup there, nothing readable
    r = rows_of(st)
    ok("why: a cut popup says cut", r[("WhySeller", "Aqua Brace", 20000000)].get("xw") == "cut", r[("WhySeller", "Aqua Brace", 20000000)])
    ok("why: an unreadable popup says ur", r[("WhySeller", "Work Gloves", 9000000)].get("xw") == "ur", r[("WhySeller", "Work Gloves", 9000000)])
    ok("why: an equip never read by a hover says nh", r[("WhySeller", "Blue Sauna Robe", 500000)].get("xw") == "nh", r[("WhySeller", "Blue Sauna Robe", 500000)])
    ok("why: a potion carries no code", "xw" not in r[("WhySeller", "Elixir", 3000)])
    run(st, res, row=0, tip=tip(A))
    r = rows_of(st)
    ok("why: once read, the code is gone", "xw" not in r[("WhySeller", "Aqua Brace", 20000000)] and r[("WhySeller", "Aqua Brace", 20000000)].get("x"), r[("WhySeller", "Aqua Brace", 20000000)])
    sys.path.insert(0, os.path.join(ROOT, "tools")); inbox = importlib.import_module("inbox")
    base = {"s": "WhySeller", "i": "Aqua Brace", "p": 20000000, "q": 1}
    ok("server: keeps a known code", inbox.clean_row(dict(base, xw="cut"), int(time.time())).get("xw") == "cut")
    ok("server: drops an unknown code", "xw" not in inbox.clean_row(dict(base, xw="hello"), int(time.time())))
    ok("server: drops a code on a row that has stats", "xw" not in inbox.clean_row(dict(base, xw="nh", x={"SLOTS": 5}), int(time.time())))
safe("reason codes", t4)

# 5 checklist
def t5():
    rc = getattr(w, "read_checklist", None)
    ok("checklist exists", rc is not None)
    if not rc: return
    st = fresh(7); res = shop("ListSeller", [("Aqua Brace", 20000000), ("Work Gloves", 9000000), ("Elixir", 3000), ("Blue Sauna Robe", 500000)])
    st.add_shop(copy.deepcopy(res)); t = time.time()
    line = rc(CFG, res, st, now=t)
    ok("checklist: a new shop names its unread equips by row", line and "0 of 3" in line and "row 1 Aqua Brace" in line and "row 4 Blue Sauna Robe" in line and "Elixir" not in line, line)
    ok("checklist: the same shop, nothing new: quiet", rc(CFG, res, st, now=t + 20) is None)
    run(st, res, row=0, tip=tip(A))
    line = rc(CFG, res, st, now=t + 40)
    ok("checklist: a read comes in: says the new count", line and "1 of 3" in line and "Aqua Brace" not in line, line)
    run(st, res, row=1, tip=tip({"ATT": 3, "WDEF": 6, "CRIT": 1, "SLOTS": 5}, "Work Gloves"))
    run(st, res, row=3, tip=tip({"STR": 1, "DEX": 1, "INT": 1, "LUK": 1, "HP": 10, "MP": 10, "WDEF": 75, "SLOTS": 10}, "Blue Sauna Robe"))
    line = rc(CFG, res, st, now=t + 60)
    ok("checklist: all read: says so once", line and "all 3" in line, line)
    ok("checklist: then quiet", rc(CFG, res, st, now=t + 80) is None)
    w.CHECK.update(seller=None, read=-1, t=0.0)
    ok("checklist: off in config: quiet", rc(dict(CFG, read_checklist=False), shop("Other", [("Aqua Brace", 1)]), st) is None)
    ok("checklist: a shop with no equips: quiet", rc(CFG, shop("PotSeller", [("Elixir", 3000)]), st) is None)
safe("checklist", t5)

# 6 values kept, never thrown away (owner, Visual Review 3; thread 04's two finds, Dec 21 2026)
def t6():
    # a 1 read as 4 on clean Work Gloves is fixed to the base 1, and the value as read rides along
    f = w.stats_fit("Work Gloves", {"ATT": 3, "WDEF": 6, "CRIT": 4, "SLOTS": 5, "UP": 0})
    ok("slip: fixed to the base", f and f.get("CRIT") == 1, f)
    ok("slip: the value as read is kept beside it", f and f.get("_o") == "CRIT:4", f)
    ok("no slip: nothing extra", "_o" not in (w.stats_fit("Work Gloves", {"ATT": 3, "WDEF": 6, "CRIT": 1, "SLOTS": 5, "UP": 0}) or {}))
    st = fresh(8); res = shop("SlipSeller", [("Work Gloves", 4000000)])
    run(st, res, row=0, tip=tip({"ATT": 3, "WDEF": 6, "CRIT": 4, "SLOTS": 5}, "Work Gloves"))
    r = rows_of(st).get(("SlipSeller", "Work Gloves", 4000000)) or {}
    ok("slip: the row's stats are the fixed ones, no extra key in them", (r.get("x") or {}).get("CRIT") == 1 and "_o" not in (r.get("x") or {}), r)
    ok("slip: the row carries the value as read in xo", r.get("xo") == "CRIT:4", r)
    # trade chat: what the reader doesn't take as a stat is still kept, and the 4-field reading is exactly as before
    xo = getattr(fmparse, "parse_chat_message_xo", None)
    ok("chat: a fifth field exists", xo is not None)
    if not xo: return
    cases = {"S> 4 att work gloves 3m": (None, "ATT:4"), "S> wg 12 att 70 dex 9m": ({"ATT": 12}, "DEX:70"),
             "S> work gloves 10 att 20m": ({"ATT": 10}, ""), "S> brown work gloves 15m": (None, ""),
             "S> work gloves 250 att 9m": (None, "ATT:250")}
    for msg, (x, o) in cases.items():
        got = xo(msg)
        ok("chat: " + msg, got and got[0][3] == x and got[0][4] == o, got)
        ok("chat, 4 fields unchanged: " + msg, [g[:4] for g in got] == fmparse.parse_chat_message_x(msg), (got, fmparse.parse_chat_message_x(msg)))
    ok("chat: a stat written past the ranges is never taken as one", "ATT" not in (xo("S> 4 att work gloves 3m")[0][3] or {}))
    st = fresh(9); w.WORLD[0] = "Windia"
    st.add_chat("ChatGuy", "S", "Work Gloves", 3000000, None, xo="ATT:4")
    for o in st.d["chat"].values(): o["reads"] = 4                                # read enough times to go up
    r = [r for d in st.published_docs() for r in d["rows"] if str(r.get("s")).lower() == "chatguy"]
    ok("chat: the row carries xo and no stats", r and r[0].get("xo") == "ATT:4" and "x" not in r[0], r)
    sys.path.insert(0, os.path.join(ROOT, "tools")); inbox = importlib.import_module("inbox")
    base = {"s": "a", "i": "Work Gloves", "p": 5, "q": 1}
    ok("server: keeps xo", inbox.clean_row(dict(base, xo="CRIT:4,LUK:7"), int(time.time())).get("xo") == "CRIT:4,LUK:7")
    ok("server: drops a malformed xo", "xo" not in inbox.clean_row(dict(base, xo="CRIT:4;x"), int(time.time())))
safe("values kept", t6)

print("\n%d failed" % len(fails) if fails else "\nall ok"); sys.exit(1 if fails else 0)

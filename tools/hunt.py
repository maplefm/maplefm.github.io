"""The stat hunt list (Nov 30 2026): equipment listings still up in the Free Market whose stats nobody has read,
so a scanner can walk over and hover them. GET /scan/hunt serves it (the Worker reads these files).
    python3 tools/hunt.py data data/summary.json out/hunt.json [Zenith]
One entry per listing: seller, channel, room, item, price (each), seen. Left out:
1. anything but equipment that has slots (a cosmetic with no stats has nothing to read);
2. a listing any scanner has sent with its stats read (a full read: the slots and at least one stat);
3. a listing that sold, or whose shop was seen again in the same room without it, or not seen for 12 hours;
4. a listing with no channel and FM room read (nobody can walk to it);
5. a listing the board itself still holds back as a possible Mega Deal (the same line and wait as worker/src/hold.js:
   20% under the item's price, or under a priced line for a copy read only in part, first seen as one in the last 15
   minutes: the summary's "held" has the first scans)."""
import json, os, re, sys, time

KEEP_S, HOLD_S, HOLD_CUT = 12 * 3600, 900, 0.8
WINDIA_FILES = ("watcher.json", "watcher-2.json", "watcher-3.json", "watcher-4.json", "streams.json", "streams-vods.json", "inbox.json")

def load(p, d):
    try: return json.load(open(p, encoding="utf-8"))
    except Exception: return d

def full_read(x):
    return isinstance(x, dict) and "SLOTS" in x and any(isinstance(v, (int, float)) and k not in ("SLOTS", "UP") and not k.startswith("_") for k, v in x.items())

def could_be(x, u, lines):
    """hold.js dealish for a copy with stats: cheap for a line its read stats fit (unread slots or scrolls fit any)"""
    return isinstance(x, dict) and any(u < p * HOLD_CUT and x.get("SLOTS") in (None, left) and x.get("UP") in (None, up)
                                       and all((x.get(k) or 0) == v for k, v in (tot or {}).items()) for p, left, up, tot, *_ in lines or [])

def equips(root):
    db = load(os.path.join(root, "data", "itemdb.json"), {})
    kinds = db.get("kinds") or []
    out = set()
    for x in db.get("items") or []:
        k = kinds[x[5]] if isinstance(x[5], int) and x[5] < len(kinds) else ""
        st = x[7] if len(x) > 7 and isinstance(x[7], dict) else {}
        if str(k).startswith("Equip:") and (st.get("SLOTS") or 0) > 0: out.add(x[0])
    return out

WEAPONS = ("Sword", "Axe", "Blunt", "Dagger", "Wand", "Staff", "Spear", "Pole Arm", "Bow", "Crossbow", "Claw")

# Items whose stats move the price (the partner's "high stat value" flag, Nov 30 2026): gloves, earrings and weapons
# always; anything else whose read copies sell 5x apart or more (the middle half), from 6 read copies up.
def stat_kinds(root):
    db = load(os.path.join(root, "data", "itemdb.json"), {})
    kinds = db.get("kinds") or []
    out = set()
    for x in db.get("items") or []:
        k = str(kinds[x[5]]) if isinstance(x[5], int) and x[5] < len(kinds) else ""
        if k in ("Equip:Glove", "Equip:Earrings") or any(w in k for w in WEAPONS): out.add(x[0])
    return out

def mid(v):
    v = sorted(v); return v[(len(v) - 1) // 2] if v else None

def stream_worlds(data_dir):
    """Which world each stream-read row is in (tools/streamworld.py, owner decision S1 and finding M, Dec 20 2026). The
    stream reader can't tell worlds apart: only rows placed in Windia count for Windia; unknown, conflicting or stale
    ones count for no world."""
    here = os.path.dirname(os.path.abspath(__file__))
    if here not in sys.path: sys.path.insert(0, here)
    import streamworld
    return streamworld.StreamWorlds(data_dir)

def docs(data_dir, world):
    if world:
        for d in load(os.path.join(data_dir, "inbox-" + world.lower() + ".json"), []) or []:
            if isinstance(d, dict): yield dict(d, rows=[r for r in d.get("rows") or [] if isinstance(r, dict) and r.get("w") == world])
        return
    sw = stream_worlds(data_dir)
    for f in WINDIA_FILES:
        for d in load(os.path.join(data_dir, f), []) or []:
            if not isinstance(d, dict): continue
            rows = sw.windia_rows(d) if f.startswith("streams") else d.get("rows") or []
            yield dict(d, rows=[r for r in rows if isinstance(r, dict) and not r.get("w")])

def build(data_dir, summary, root, world=None, now=None):
    now = int(now or time.time())
    eq = equips(root)
    # what a possible deal is judged by: the item's price, and for a copy with some stats read the priced lines it could be
    ref = {r.get("item"): max(r.get("typ") or 0, r.get("typHead") or 0) for r in (summary.get("rows") or []) if isinstance(r, dict)}
    lines = {r.get("item"): r["hl"] for r in (summary.get("rows") or []) if isinstance(r, dict) and isinstance(r.get("hl"), list)}
    first = summary.get("held") or {}
    L, shop = {}, {}
    readp = {}                                     # item -> prices of copies whose stats were read
    statk = stat_kinds(root)
    clean = {r.get("item"): r.get("typ") for r in (summary.get("rows") or []) if isinstance(r, dict) and r.get("basis") == "clean"}
    for d in docs(data_dir, world):
        src = str(d.get("src", ""))
        if "chat" in src or src.endswith("-sell") or not (src.startswith("watcher") or src.startswith("stream")): continue
        for r in d["rows"]:
            i, s, p = r.get("i"), str(r.get("s") or ""), r.get("p")
            t = int(r.get("t") or 0); q = int(r.get("q") or 1)
            room = str(r.get("r") or ""); c = r.get("c")
            # any row from a shop says when the shop was last looked at, whatever it sells
            if s and c and re.match(r"^FM\d{1,2}$", room):
                sk = (s.lower(), c, room); shop[sk] = max(shop.get(sk, 0), t)
            if i not in eq or not s or not isinstance(p, int) or p <= 0 or r.get("k") == "b": continue
            k = (s.lower(), i, p, q)
            o = L.setdefault(k, {"seller": s, "item": i, "p": p, "q": q, "t": 0, "fs": t, "c": None, "r": None, "read": False, "sold": False})
            o["fs"] = min(o["fs"], int(r.get("fs") or t) or t)
            if r.get("so"): o["sold"] = True
            if isinstance(r.get("x"), dict): o["x"] = r["x"]
            if full_read(r.get("x")): o["read"] = True; readp.setdefault(i, {})[k] = p / max(1, q) if q > 1 else p
            if t >= o["t"]:
                o["t"] = t
                if c and re.match(r"^FM\d{1,2}$", room): o["c"], o["r"] = c, room
    out = []
    for k, o in L.items():
        if o["read"] or o["sold"] or not o["c"] or now - o["t"] > KEEP_S: continue
        if shop.get((k[0], o["c"], o["r"]), 0) > o["t"] + 60: continue          # the shop was seen again without it
        u = o["p"] / max(1, o["q"]) if o["q"] > 1 else o["p"]
        line = could_be(o.get("x"), u, lines.get(o["item"]))
        if line or u < (ref.get(o["item"]) or 0) * HOLD_CUT:                    # Mega Deals see it first
            fk = "%s|%s|%s" % (k[0], str(o["item"]).lower(), o["p"]) + ("|x" if line else "")
            if now - min(o["t"], first.get(fk) or o["t"]) < HOLD_S: continue
        rp = list((readp.get(o["item"]) or {}).values())
        spread = len(rp) >= 6 and sorted(rp)[(3 * len(rp)) // 4] >= 5 * max(1, sorted(rp)[len(rp) // 4])
        out.append({"seller": o["seller"], "channel": int(o["c"]), "room": int(o["r"][2:]), "item": o["item"], "price": int(u), "seen": o["t"],
                    "clean": int(clean[o["item"]]) if clean.get(o["item"]) else None,
                    "read": int(mid(rp)) if len(rp) >= 3 else None,
                    "statItem": o["item"] in statk or spread})
    out.sort(key=lambda e: (-e["price"], -e["seen"]))
    return out

if __name__ == "__main__":
    data_dir, summary_path, out_path = sys.argv[1:4]
    world = sys.argv[4] if len(sys.argv) > 4 else None
    root = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..")
    lst = build(data_dir, load(summary_path, {}), root, world)
    json.dump({"at": int(time.time()), "world": world or "Windia", "items": lst}, open(out_path, "w"), separators=(",", ":"))
    print("hunt" + ("-" + world.lower() if world else "") + ":", len(lst), "listings need a stats read")

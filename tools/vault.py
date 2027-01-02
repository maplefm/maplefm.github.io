"""Keeps the scan data on the public data branch encrypted.

Every data file that holds listings, sellers or pay records is stored as <name>.enc: AES-256-GCM over the
gzipped JSON, keyed by the DATA_KEY secret (base64, 32 bytes). Only the GitHub jobs and the Club FM Worker
hold the key. Public files (the trimmed price summary, ranks, the market report, item data, icons) stay plain.

  python3 tools/vault.py unlock DIR          decrypt DIR/data/*.enc next to themselves (plain copies are gitignored)
  python3 tools/vault.py lock DIR            encrypt every private plain file whose contents changed
  python3 tools/vault.py bundle DIR          write DIR/data/live.json (what signed-in members load) and live.sig
  python3 tools/vault.py cat FILE.enc NAME   print one encrypted file, NAME being its path like data/summary.json
  python3 tools/vault.py key                 print a new random key

File format: b"FMV1" + 12-byte nonce + ciphertext and tag. The file's path (data/x.json) is the associated data,
so one file can't be passed off as another.
"""
import base64, gzip, json, os, sys, time

MAGIC = b"FMV1"
# plain on purpose: what every visitor already sees on the board or the public pages
PUBLIC = {"itemdb.json", "names.json", "summary-public.json", "cheap-windia.json", "cheap-zenith.json", "prices-windia.json", "prices-zenith.json", "scan-windia.json", "scan-zenith.json", "ranks.json", "report.json", "credits.json",
          "maintenance.json", "nexon_news.json", "live.sig", "hoverwanted.json"}
# what a signed-in member's board loads, in one file
MEMBER = ["watcher.json", "watcher-2.json", "watcher-3.json", "watcher-4.json", "streams.json",
          "streams-vods.json", "inbox.json", "watcher-sell.json", "watcher-2-sell.json", "watcher-3-sell.json",
          "watcher-4-sell.json"]


# the public price summary: prices only. Listings, sellers, the cheapest ask and deals stay for signed-in members.
KEEP = ("last3", "cleanN", "steady", "rk", "item", "baseName", "cat", "tier", "n", "kind", "check", "flags", "typ", "lo", "hi", "mv", "daily", "salesN",
        "vol", "equip", "move", "basis", "typWho", "conf", "capped", "lad", "dailyC", "ub", "stk", "mix")   # ub: an item's usual stack size and its price each (Nov 30 2026); stk: sold price per stack size (Dec 2 2026)


def top_roll(r):
    """The roll above base sold most often, for item pages: [gain, typical price, sales, stat, slots used, moves].
    Keys are "roll|slots|stat|moves" (older ones stop sooner). Nothing else of the roll prices leaves the members' summary."""
    best = None
    for k, v in (r.get("rt") or {}).items():
        try:
            parts = str(k).split("|"); g = int(parts[0]); p, n = float(v[0]), int(v[1])
        except Exception: continue
        st = parts[2] if len(parts) > 2 else ""
        su = int(parts[1]) if len(parts) > 1 and parts[1].isdigit() else None
        mv = parts[3] if len(parts) > 3 else ""
        if st == "TOTAL": continue
        if g > 0 and n >= 2 and (best is None or n > best[2] or (n == best[2] and g > best[0])): best = [g, round(p), n, st, su, mv]
    return best

def v2_public(r):
    """An item priced the new way (Dec 2 2026): its typ is Sells for; the public copy also gets List at and Good buy
    under, as "v2p": [list at, good buy under]. When an NPC pays as much as List at or more, its price comes third, and
    the pages say to sell to the NPC instead. Nothing else of the working numbers leaves."""
    v = r.get("v2") or {}
    return {"v2p": [v.get("la") or r.get("typ"), v.get("gb")] + ([v["npc"]] if v.get("npc") else [])} if v.get("live") and v.get("gb") and r.get("typ") else {}


def public_summary(j):
    pub = dict(j); pub["rows"] = [dict({k: r[k] for k in KEEP if k in r}, **({"r1": top_roll(r)} if top_roll(r) else {}), **v2_public(r)) for r in (j.get("rows") or []) if isinstance(r, dict)
                  # a name cut off on screen ("Blue Polka-Dot Pajam…") is a misread, never an item: the site hides it, so does the public copy
                  and not str(r.get("item") or "").rstrip().endswith(("…", "..."))]
    # mix: sold one at a time and in bundles, and the scans can't tell which. Its price stays in the private summary, which the
    # members' head start and the price bot read; no page gets it
    for r in pub["rows"]:
        if r.get("mix"): [r.pop(k, None) for k in ("typ", "lo", "hi", "vol")]   # with one sale, what it turned over is its price
    pub["public"] = True
    return pub


# The small public price file (Dec 22 2026). The item, quest, crafting, map and training pages each show a handful of
# prices and downloaded the whole public summary for them. This is the same
# file with only what those pages read. It is cut from the public summary, so it can never hold
# anything that one doesn't. Same shape on purpose: a page that can't get it reads the big one instead.
PRICES = ("item", "typ", "lo", "hi", "n", "kind", "check", "conf", "salesN", "vol", "equip", "basis", "steady", "v2p", "mix")


def public_prices(pub):
    rows = []
    for r in pub["rows"]:
        o = {k: r[k] for k in PRICES if r.get(k)}
        if r.get("cleanN") is not None: o["cleanN"] = r["cleanN"]                           # none at all is said too
        rough = [f for f in (r.get("flags") or []) if str(f).startswith("Rough price")]      # all a page asks of the flags
        if rough: o["flags"] = rough
        day = (r.get("mv") or [None])[0]                                                     # the one-day move
        if isinstance(day, (int, float)): o["mv"] = [day]                          # as it is: rounded, 2.4999% shows as 3% on the item list
        rows.append(o)
    return {k: v for k, v in {"at": pub.get("at"), "world": pub.get("world"), "rows": rows, "public": True}.items() if v is not None}


def public_scan(pub):
    """When a shop of this world was last scanned: a few bytes for the Live sign in the header of every page (assets/head.js).
    The same time is in the public summary already."""
    t = (pub.get("kpi") or {}).get("scan")
    return {"at": pub.get("at"), "scan": t if isinstance(t, (int, float)) and t > 0 else 0}


# what is left of an item when the board without held deals isn't there: what its sales say, nothing an open listing does
SALES = ("item", "baseName", "cat", "tier", "kind", "check", "flags", "equip", "last3", "rk", "rt", "hl", "hb", "salesN", "vol", "stk", "ub")
SALES_TYP = ("typ", "typHead", "lo", "hi", "basis", "steady", "typWho", "conf")      # only when the price rests on sales


def private_summary(j, jp):
    """The summary the bots and the Worker read. Anyone can ask /price, so every number in it comes from jp, the board
    built without held deals; only rd, the deals list the Mega Deals post reads, comes from the full board j.
    jp None: that board couldn't be made, so nothing that quotes an open listing is kept at all."""
    if jp is j: return j
    open_ = {r["item"]: r for r in ((jp or {}).get("rows") or []) if isinstance(r, dict) and r.get("item")}
    rows = []
    for r in j.get("rows") or []:
        if not isinstance(r, dict) or not r.get("item"): continue
        o = open_.get(r["item"])
        if o is None:                       # no such board, or an item only a held listing has
            o = {k: r[k] for k in SALES + (SALES_TYP if r.get("basis") in ("24h", "3d", "old", "clean", "hovered") else ()) if k in r}
        o = {k: v for k, v in o.items() if k != "rd"}
        if "rd" in r: o["rd"] = r["rd"]
        rows.append(o)
    return dict(j, rows=rows)


def is_public(name):
    return name in PUBLIC or name.endswith("-icons.json")


def key():
    k = os.environ.get("DATA_KEY", "")
    if not k: sys.exit("DATA_KEY is not set")
    b = base64.b64decode(k)
    if len(b) != 32: sys.exit("DATA_KEY must be 32 bytes, base64")
    return b


def aes():
    from cryptography.hazmat.primitives.ciphers.aead import AESGCM
    return AESGCM(key())


def seal(plain, name):
    n = os.urandom(12)
    return MAGIC + n + aes().encrypt(n, gzip.compress(plain, 9, mtime=0), name.encode())


def open_(blob, name):
    if blob[:4] != MAGIC: raise ValueError("not a vault file: " + name)
    return gzip.decompress(aes().decrypt(blob[4:16], blob[16:], name.encode()))


def private_plain(d):
    out = []
    for f in sorted(os.listdir(d)):
        if f.endswith(".json") and not is_public(f): out.append(f)
    return out


def unlock(root):
    d = os.path.join(root, "data"); n = 0
    if not os.path.isdir(d): return
    for f in sorted(os.listdir(d)):
        if not f.endswith(".enc"): continue
        name = f[:-4]
        open(os.path.join(d, name), "wb").write(open_(open(os.path.join(d, f), "rb").read(), "data/" + name)); n += 1
    print("unlocked", n)


def lock(root):
    d = os.path.join(root, "data"); changed = []
    for f in private_plain(d):
        p = os.path.join(d, f); e = p + ".enc"
        plain = open(p, "rb").read()
        if os.path.exists(e):
            try:
                if open_(open(e, "rb").read(), "data/" + f) == plain: continue
            except Exception: pass
        open(e, "wb").write(seal(plain, "data/" + f)); changed.append(f)
    print("locked", len(changed), " ".join(changed))


def bundle(root):
    d = os.path.join(root, "data"); out = {}
    for f in MEMBER:
        p = os.path.join(d, f)
        if os.path.exists(p):
            try: out["data/" + f] = json.load(open(p, encoding="utf-8"))
            except Exception: pass
    body = json.dumps(out, separators=(",", ":")).encode()
    old = os.path.join(d, "live.json")
    if os.path.exists(old) and open(old, "rb").read() == body: return
    open(old, "wb").write(body)
    # the public stamp the board checks before asking for the bundle: a time and nothing else
    json.dump({"at": int(time.time() * 1000)}, open(os.path.join(d, "live.sig"), "w"))
    print("bundle", len(body), "bytes")


if __name__ == "__main__":
    cmd = sys.argv[1] if len(sys.argv) > 1 else ""
    if cmd == "unlock": unlock(sys.argv[2])
    elif cmd == "lock": lock(sys.argv[2])
    elif cmd == "bundle": bundle(sys.argv[2])
    elif cmd == "pubsum":
        d = os.path.join(sys.argv[2], "data")
        json.dump(public_summary(json.load(open(os.path.join(d, "summary.json"), encoding="utf-8"))), open(os.path.join(d, "summary-public.json"), "w", encoding="utf-8"), separators=(",", ":"))
    elif cmd == "cat": sys.stdout.buffer.write(open_(open(sys.argv[2], "rb").read(), sys.argv[3]))
    elif cmd == "key": print(base64.b64encode(os.urandom(32)).decode())
    else: sys.exit(__doc__)

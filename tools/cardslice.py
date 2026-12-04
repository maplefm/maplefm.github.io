"""One item's slice of the finished board (Dec 4 2026), for the item card popup on every page.

The board snapshot (/data/snap, v3: listings stored by column, items pointing at rows with {"@": n}) is cut down to one
item: its entry, its rows, and the board-wide lists filtered to that item, in the same format, so the board's own code
opens it exactly as it opens the whole board. Row numbers and word lists are renumbered to what the item uses.

  python3 tools/cardslice.py <snap.json> <out.txt> <out-index.json>

writes every item's slice one after another into out.txt and {item: [byte offset, length]} into the index, so the
Worker hands out one item with a ranged read (GET /data/card?item=Name[&w=zenith]).

The pump calls publish() right after it uploads the board: the slices go to R2 through the Worker's /store
(public/cards/<world>-<a|b>.txt, the two slots taking turns), then the index that names the slot. A reader that
catches a slot mid-write sees a slice that doesn't end with its item's name and asks again.
"""
import hashlib, json, os, sys, urllib.request


def dense(col, n):
    if isinstance(col, dict) and "g" in col:
        out, i = [0] * n, -1
        for g, v in zip(col["g"], col["v"]):
            i += g
            out[i] = v
        return out
    return col


def refs(v, acc):
    if isinstance(v, dict):
        if len(v) == 1 and "@" in v: acc.append(v["@"]); return
        for x in v.values(): refs(x, acc)
    elif isinstance(v, list):
        for x in v: refs(x, acc)


def renum(v, m):
    if isinstance(v, dict):
        if len(v) == 1 and "@" in v: return {"@": m[v["@"]]}
        return {k: renum(x, m) for k, x in v.items()}
    if isinstance(v, list): return [renum(x, m) for x in v]
    return v


class Slicer:
    def __init__(self, snap):
        self.s, n = snap, snap["n"]
        self.cols = {k: dense(c, n) for k, c in snap["cols"].items()}
        D, wi = snap["D"], self.cols.get("i")
        self.item_of = (lambda r: snap["words"]["i"][wi[r] - 1] if wi and wi[r] else None)
        # board-wide row lists (sales, active, ...) grouped by item once
        self.wide = {}
        for k, v in D.items():
            if k == "list" or not isinstance(v, list) or not v or not (isinstance(v[0], dict) and "@" in v[0]): continue
            g = {}
            for x in v: g.setdefault(self.item_of(x["@"]), []).append(x)
            self.wide[k] = g
        self.small = {k: v for k, v in D.items() if k != "list" and k not in self.wide}
        if isinstance(self.small.get("_lst"), dict): self.small["_lst"] = {k: v for k, v in self.small["_lst"].items() if k != "streams"}

    def one(self, entry):
        s, name = self.s, entry["item"]
        D = dict(self.small); D["list"] = [entry]
        for k, g in self.wide.items(): D[k] = g.get(name, [])
        acc = []; refs(D, acc)
        order = sorted(set(acc)); m = {r: i for i, r in enumerate(order)}
        cols, words = {}, {}
        for k, c in self.cols.items():
            vals = [c[r] for r in order]
            if k in s["words"]:
                used = sorted({v for v in vals if v}); wm = {v: i + 1 for i, v in enumerate(used)}
                words[k] = [s["words"][k][v - 1] for v in used]
                vals = [wm.get(v, 0) for v in vals]
            if any(vals): cols[k] = vals
        # scanner lists: only the scanners whose rows are in this slice
        seen = set(words.get("who", []))
        for k in ("who", "whoAll"):
            if isinstance(D.get(k), list): D[k] = [w for w in D[k] if isinstance(w, dict) and w.get("name") in seen]
        return {"v": s["v"], "at": s["at"], "T": s["T"], "n": len(order), "cols": cols, "words": words,
                "kinds": {k: s["kinds"][k] for k in cols}, "D": renum(D, m), "card": name}


def build(snap):
    sl, index, parts, pos = Slicer(snap), {}, [], 0
    for e in snap["D"]["list"]:
        b = json.dumps(sl.one(e), separators=(",", ":"), ensure_ascii=False).encode("utf-8")
        parts.append(b); index[e["item"]] = [pos, len(b)]; pos += len(b)
    return b"".join(parts), index


def _put(api, key, path, body):
    req = urllib.request.Request(api + "/store/" + path, body, method="PUT", headers={
        "Authorization": "Bearer " + key, "X-Sha1": hashlib.sha1(body).hexdigest(), "Content-Type": "application/octet-stream",
        "Content-Length": str(len(body)), "User-Agent": "maplefm pump"})
    return urllib.request.urlopen(req, timeout=120).status


def publish(snap_text, world, key, api="https://api.maplefm.gg"):
    snap = json.loads(snap_text)
    blob, index = build(snap)
    w = "zenith" if world == "Zenith" else "windia"
    slot = "ab"[(int(snap.get("at") or 0) // 1000) % 2]
    _put(api, key, "public/cards/%s-%s.txt" % (w, slot), blob)
    idx = json.dumps({"at": snap.get("at"), "slot": slot, "items": index}, separators=(",", ":"), ensure_ascii=False).encode("utf-8")
    _put(api, key, "public/cards/%s.json" % w, idx)
    print("card slices (%s): %d items, %d bytes, slot %s" % (w, len(index), len(blob), slot))


def main(src, out, idx):
    snap = json.load(open(src, encoding="utf-8"))
    sl, index, pos = Slicer(snap), {}, 0
    with open(out, "wb") as f:
        for e in snap["D"]["list"]:
            b = json.dumps(sl.one(e), separators=(",", ":"), ensure_ascii=False).encode("utf-8")
            f.write(b); index[e["item"]] = [pos, len(b)]; pos += len(b)
    json.dump({"at": snap["at"], "items": index}, open(idx, "w", encoding="utf-8"), separators=(",", ":"), ensure_ascii=False)
    print("card slices: %d items, %d bytes" % (len(index), pos))


if __name__ == "__main__":
    main(*sys.argv[1:4])

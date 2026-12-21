"""Which world each stream-read shop row belongs to (owner decision S1, Dec 20 2026; finding M, Dec 20 2026).

The stream reader (download/stream) can't tell the world, so until Dec 20 every row in streams.json was taken as
Windia's. Three channels were playing Zenith: their shops moved 29 of Windia's typical prices.

Permanent rule (owner, Cycle 8): a row whose world is unknown, stale, conflicting or not well enough supported is kept
privately (streams.json is never touched) and left out of BOTH worlds' public numbers until it is confidently placed.
Nothing defaults to Windia.

Evidence: a seller's name belongs to one world (Dec 6-20: 35,060 Windia and 2,732 Zenith sellers, none in both).
data/inbox.json holds Windia's scans, data/inbox-zenith.json Zenith's. A name found in both is no evidence.

Levels, most reliable first:
  1. the row's own seller: a seller found only in Windia places the row in Windia, unless its channel is Zenith (then
     the row contradicts its channel and is left out); a seller found only in Zenith inside a Windia channel is left out.
  2. the channel, decided afresh from this window's evidence on every run (never carried over while it is live):
     Windia when MIN_MATCH or more distinct sellers are found in Windia and at most one in RATIO in Zenith; Zenith the
     same way round; "conflict" when both worlds are seen and neither wins; otherwise unknown.
     A row of an unplaced seller takes its channel's world; in a conflict or unknown channel it is left out.
  A channel not in this window keeps its last verdict (and when it was seen) only to read its old rows (pulse.py's
  history); a channel that comes back is decided afresh.

  python3 tools/streamworld.py DATA_DIR [OUT]      writes OUT (default DATA_DIR/stream-worlds.json)

Files. Private (archive): stream-worlds.json, channel names and counts, never a seller. Public (copied to the site):
stream-worlds-public.json {v: 2, at, wh, zh, pw, px}: wh / zh hash the Windia / Zenith channels, pw hashes the channel
and seller pairs placed in Windia by their seller in a channel that is not Windia, px the pairs left out of the
Windia or Zenith channel they contradict. Hashes are cyrb53, the same as board.js swHash; the board already shows
a stream listing's seller and links its channel, so they tell a visitor nothing new (the full list of channels stays
private). "at" is rewritten at least every REFRESH_S; readers treat a file older than STALE_S (or missing, or not
v2) as no decision at all, so every stream row stays out.

Readers: assets/board.js (boards, typical and cheapest prices, the snapshot), tools/hunt.py, tools/discord.py and
tools/pulse.py, through StreamWorlds below (Python) or streamWorld() (board.js): one rule, one file."""
import json, os, sys, datetime, time

MIN_MATCH = 5      # distinct sellers found in one world before a channel is placed there
RATIO = 10         # ... and at most one in ten of its found sellers from the other world
REFRESH_S = 3600   # the public file's "at" is rewritten at least this often, so a stopped classifier shows as stale
STALE_S = 12 * 3600
STREAM_FILES = ("streams.json", "streams-vods.json")
VERSION = 2


def cyrb53(text, seed=0):
    """53-bit string hash, identical to board.js swHash (JavaScript's Math.imul over UTF-16 code units)."""
    M = 0xFFFFFFFF
    imul = lambda a, b: (a * b) & M
    h1, h2 = 0xDEADBEEF ^ seed, 0x41C6CE57 ^ seed
    data = text.encode("utf-16-le")
    for i in range(0, len(data), 2):
        ch = data[i] | (data[i + 1] << 8)
        h1 = imul(h1 ^ ch, 2654435761); h2 = imul(h2 ^ ch, 1597334677)
    h1 = imul(h1 ^ (h1 >> 16), 2246822507) ^ imul(h2 ^ (h2 >> 13), 3266489909)
    h2 = imul(h2 ^ (h2 >> 16), 2246822507) ^ imul(h1 ^ (h1 >> 13), 3266489909)
    return format(4294967296 * (2097151 & h2) + (h1 & M), "x")


def public_key(ch):
    return cyrb53("clubfm-stream-world:" + str(ch))


def norm_seller(s):
    return str(s if s is not None else "").strip().lower()


def pair_key(ch, seller):
    return cyrb53("clubfm-stream-row:" + str(ch) + "|" + norm_seller(seller))


def write(path, obj):
    tmp = path + ".tmp"
    with open(tmp, "w", encoding="utf-8") as f: json.dump(obj, f, separators=(",", ":"), sort_keys=True)
    os.replace(tmp, path)


def load(p, default):
    try:
        with open(p, encoding="utf-8") as f: return json.load(f)
    except Exception: return default


def sellers(docs):
    out = set()
    for d in docs if isinstance(docs, list) else []:
        for r in (d.get("rows") or []) if isinstance(d, dict) else []:
            s = norm_seller(r.get("s")) if isinstance(r, dict) else ""
            if s: out.add(s)
    return out


def verdict(w, z):
    if w >= MIN_MATCH and z * RATIO <= w: return "Windia"
    if z >= MIN_MATCH and w * RATIO <= z: return "Zenith"
    if w and z: return "conflict"
    return None


def decide(data_dir, prev=None, now=None):
    """(channels, pairs, basis). channels {ch: {w, z, world, seen}}; pairs {"pw": {(ch, seller)}, "px": {...}}."""
    now = int(now or time.time())
    win, zen = sellers(load(os.path.join(data_dir, "inbox.json"), [])), sellers(load(os.path.join(data_dir, "inbox-zenith.json"), []))
    both = win & zen
    win -= both; zen -= both
    seen = {}
    for f in STREAM_FILES:
        for d in load(os.path.join(data_dir, f), []) or []:
            if not isinstance(d, dict) or not d.get("by"): continue
            seen.setdefault(str(d["by"]), set()).update(sellers([d]))
    out, pw, px = {}, set(), set()
    for ch, ss in seen.items():
        w, z = len(ss & win), len(ss & zen)
        world = verdict(w, z)
        out[ch] = {"w": w, "z": z, "world": world, "seen": now}
        for s in ss:
            if (world == "Windia" and s in zen) or (world == "Zenith" and s in win): px.add((ch, s))   # contradicts its channel
            elif world in (None, "conflict") and s in win: pw.add((ch, s))         # placed by its own seller
    for ch, v in ((prev or {}).get("channels") or {}).items():    # not live this window: kept for its old rows only
        if ch not in out and isinstance(v, dict) and v.get("world") in ("Windia", "Zenith"):
            out[ch] = {"w": 0, "z": 0, "world": v["world"], "seen": v.get("seen") or 0}
    return out, {"pw": pw, "px": px}, {"windia_sellers": len(win), "zenith_sellers": len(zen), "in_both": len(both)}


def public_doc(chans, pairs, at):
    return {"v": VERSION, "at": at,
            "wh": sorted(public_key(c) for c, v in chans.items() if v.get("world") == "Windia"),
            "zh": sorted(public_key(c) for c, v in chans.items() if v.get("world") == "Zenith"),
            "pw": sorted(pair_key(c, s) for c, s in pairs["pw"]), "px": sorted(pair_key(c, s) for c, s in pairs["px"])}


def main():
    data_dir = sys.argv[1]
    outp = sys.argv[2] if len(sys.argv) > 2 else os.path.join(data_dir, "stream-worlds.json")
    prev = load(outp, {})
    now = datetime.datetime.now(datetime.timezone.utc)
    ts, at = int(now.timestamp()), now.isoformat(timespec="seconds")
    chans, pairs, basis = decide(data_dir, prev, ts)
    # an empty seller list (a partner outage, a fresh store) is no evidence: nothing is decided or refreshed, so the
    # public file goes stale and every reader leaves the stream rows out until the evidence is back
    if not basis["windia_sellers"] or not basis["zenith_sellers"]:
        print("stream worlds: a seller list is empty, nothing decided"); return
    pubp = os.path.join(os.path.dirname(outp) or ".", "stream-worlds-public.json")
    pub, old = public_doc(chans, pairs, at), load(pubp, {})
    old = old if isinstance(old, dict) else {}
    try: age = now.timestamp() - datetime.datetime.fromisoformat(str(old.get("at"))).timestamp()
    except Exception: age = None
    if {k: v for k, v in old.items() if k != "at"} != {k: v for k, v in pub.items() if k != "at"} or age is None or not 0 <= age < REFRESH_S:
        write(pubp, pub)
    live = {c: v for c, v in chans.items() if v.get("seen") == ts}
    n = lambda wv: sum(1 for v in live.values() if v.get("world") == wv)
    write(outp, {"v": VERSION, "at": at, "zenith": sorted(c for c, v in chans.items() if v.get("world") == "Zenith"),
                 "windia": sorted(c for c, v in chans.items() if v.get("world") == "Windia"),
                 "channels": {c: chans[c] for c in sorted(chans)}, "basis": basis,
                 "pairs": {"placed_windia": len(pairs["pw"]), "left_out": len(pairs["px"])},
                 "rule": {"min_match": MIN_MATCH, "ratio": RATIO, "stale_s": STALE_S}})
    # counts only: job logs are public
    print("stream worlds: %d live channels: %d Windia, %d Zenith, %d conflict, %d unknown; %d seller pairs placed in Windia, %d left out"
          % (len(live), n("Windia"), n("Zenith"), n("conflict"), n(None), len(pairs["pw"]), len(pairs["px"])))


class StreamWorlds:
    """The board's rule for Python readers, read from the same public file the board reads.
    row_world(channel, seller) -> "Windia" | "Zenith" | None. None (unknown, conflicting, stale, missing) is no world's."""

    def __init__(self, data_dir, now=None):
        j = load(os.path.join(data_dir, "stream-worlds-public.json"), {}) if data_dir else {}
        self.ok = False
        if isinstance(j, dict) and j.get("v") == VERSION:
            try:
                age = (now if now is not None else time.time()) - datetime.datetime.fromisoformat(str(j.get("at"))).timestamp()
                self.ok = -600 <= age <= STALE_S
            except Exception: self.ok = False
        g = lambda k: set(j.get(k)) if self.ok and isinstance(j.get(k), list) else set()
        self.wh, self.zh, self.pw, self.px = g("wh"), g("zh"), g("pw"), g("px")
        self._ch = {}

    def channel(self, ch):
        ch = str(ch)
        if ch not in self._ch:
            h = public_key(ch)
            self._ch[ch] = "Windia" if h in self.wh else "Zenith" if h in self.zh else None
        return self._ch[ch]

    def row_world(self, ch, seller):
        if not self.ok or not ch: return None
        if self.pw or self.px:
            k = pair_key(ch, seller)
            if k in self.px: return None
            if k in self.pw: return "Windia"
        return self.channel(ch)

    def windia_rows(self, doc):
        """A stream doc's rows that are Windia's."""
        ch = str((doc or {}).get("by") or "")
        return [r for r in (doc.get("rows") or []) if isinstance(r, dict) and self.row_world(ch, r.get("s")) == "Windia"]


def zenith_channels(data_dir):
    """The channels decided as Zenith (private file), for reports."""
    return set(load(os.path.join(data_dir, "stream-worlds.json"), {}).get("zenith") or [])


if __name__ == "__main__":
    main()

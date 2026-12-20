"""Which world each Twitch channel the stream reader watches is playing (Dec 20 2026, owner decision S1).

The stream reader (download/stream) has no way to tell the world, so every row in streams.json was read as Windia's.
In December three channels were playing Zenith: their shops moved 29 of Windia's typical prices (8 of them by half or
more) and put 17 items on Windia's board that only Zenith had.

A seller's name belongs to one world (Dec 1-18: 78,697 Windia and 3,535 Zenith sellers, none in both). So a channel's
world is the one its shop sellers are found in: data/inbox.json holds Windia's scans, data/inbox-zenith.json Zenith's.
A channel needs MIN_MATCH sellers found, and three times as many in one world as in the other; until then it keeps the
world it had last time (data/stream-worlds.json), and a channel never decided stays Windia, as before.

  python3 tools/streamworld.py DATA_DIR [OUT]      writes OUT (default DATA_DIR/stream-worlds.json)

The board (assets/board.js) and tools/hunt.py leave a Zenith channel's docs off Windia. Only the channel names (public
Twitch channels, the "by" of streams.json) and counts are written, and they stay in the private archive; never a seller.
The public copy for the board, stream-worlds-public.json, carries only a short hash of each Zenith channel (cyrb53, the
same in board.js), like the stream quests' public copy that says how many channels agree, never which ones. Never
touches streams.json, which the stream reader writes."""
import json, os, sys, datetime

MIN_MATCH = 10     # distinct sellers found in a world before a channel's world is decided
RATIO = 3          # ... and three times as many in that world as in the other
STREAM_FILES = ("streams.json", "streams-vods.json")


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
    return cyrb53("clubfm-stream-world:" + ch)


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
            s = str((r or {}).get("s") or "").strip().lower()
            if s: out.add(s)
    return out


def decide(data_dir, prev=None):
    """{channel: {"w": windia sellers found, "z": zenith sellers found, "world": "Windia"|"Zenith"|None}}"""
    win, zen = sellers(load(os.path.join(data_dir, "inbox.json"), [])), sellers(load(os.path.join(data_dir, "inbox-zenith.json"), []))
    both = win & zen
    win -= both; zen -= both
    seen = {}
    for f in STREAM_FILES:
        for d in load(os.path.join(data_dir, f), []) or []:
            if not isinstance(d, dict) or not d.get("by"): continue
            ch = str(d["by"])
            seen.setdefault(ch, set()).update(sellers([d]))
    old = (prev or {}).get("channels") or {}
    out = {}
    for ch, ss in seen.items():
        w, z = len(ss & win), len(ss & zen)
        world = (old.get(ch) or {}).get("world")
        if z >= MIN_MATCH and z >= RATIO * w: world = "Zenith"
        elif w >= MIN_MATCH and w >= RATIO * z: world = "Windia"
        out[ch] = {"w": w, "z": z, "world": world}
    for ch, v in old.items():      # a channel not seen this time keeps its decision
        if ch not in out and v.get("world"): out[ch] = {"w": 0, "z": 0, "world": v["world"]}
    return out, {"windia_sellers": len(win), "zenith_sellers": len(zen), "in_both": len(both)}


def main():
    data_dir = sys.argv[1]
    outp = sys.argv[2] if len(sys.argv) > 2 else os.path.join(data_dir, "stream-worlds.json")
    prev = load(outp, {})
    chans, basis = decide(data_dir, prev)
    # the sellers' lists can be empty for a while (a partner outage, a fresh store): then nothing is decided anew
    if not basis["windia_sellers"] or not basis["zenith_sellers"]:
        chans = prev.get("channels") or {}
    zen = sorted(ch for ch, v in chans.items() if v.get("world") == "Zenith")
    out = {"v": 1, "at": datetime.datetime.now(datetime.timezone.utc).isoformat(timespec="seconds"),
           "zenith": zen, "channels": dict(sorted(chans.items())), "basis": basis, "rule": {"min_match": MIN_MATCH, "ratio": RATIO}}
    pubp = os.path.join(os.path.dirname(outp) or ".", "stream-worlds-public.json")
    pub = {"v": 1, "zh": sorted(public_key(ch) for ch in zen)}
    if load(pubp, {}).get("zh") != pub["zh"]: write(pubp, dict(pub, at=out["at"]))
    if json.dumps({k: v for k, v in out.items() if k != "at"}, sort_keys=True) == json.dumps({k: v for k, v in prev.items() if k != "at"}, sort_keys=True):
        print("stream worlds: no change"); return
    write(outp, out)
    # counts only: job logs are public
    print("stream worlds: %d channels, %d on Zenith, %d on Windia, %d undecided" % (
        len(chans), len(zen), sum(1 for v in chans.values() if v.get("world") == "Windia"), sum(1 for v in chans.values() if not v.get("world"))))


def zenith_channels(data_dir):
    """The channels decided as Zenith, for readers of streams.json that build Windia's numbers."""
    return set(load(os.path.join(data_dir, "stream-worlds.json"), {}).get("zenith") or [])


if __name__ == "__main__":
    main()

"""Zenith's fast lane, the pump's half (Nov 29 2026): after the 15-second deal check runs Zenith's deals on the
Worker's fast rows, hand the outbox's new Mega Deals to the Worker to post at once (POST /inbox/zflush, the inbox
pull key). Every entry from the last 25 minutes is sent each time; the Worker posts each once, so a missed call or
a rate limit just means the next call (or the Worker's 5-minute pass) posts it.
    python3 tools/zflush.py data/discord_zenith_out.json
The Worker answers with the posts Discord accepted and when ("sent"), and those it had no clear answer for ("maybe"). Those
times go into the deal feed beside the outbox (discord_dealfeed_zenith.json): a deal's 10 minutes start there, not when it
was queued. "asked" is the last time the Worker said it had posted nothing for an entry; once that is past the entry's
"until" it was never posted. What each means for the public: worker/src/hold.js.
Never prints the key. Exits 0 whatever happens: the pump carries on."""
import json, os, sys, time, urllib.request
sys.path.append(os.path.dirname(os.path.abspath(__file__)))
import hold

def stamp(path, sent, maybe=None, box=(), now=None):
    """the Worker's receipts into the deal feed, matched by the outbox entry's id"""
    if not isinstance(sent, dict): return 0
    now = now or time.time()
    maybe = maybe if isinstance(maybe, dict) else {}
    fp = os.path.join(os.path.dirname(path) or ".", "discord_dealfeed_zenith.json")
    try: feed = json.load(open(fp, encoding="utf-8"))
    except Exception: return 0
    n, asked = 0, {str(e.get("id")) for e in box}
    for d in feed if isinstance(feed, list) else []:
        i = str(d.get("oid")) if isinstance(d, dict) and d.get("oid") and not d.get("sent") else None
        if i is None: continue
        at, m = sent.get(i), maybe.get(i)
        if isinstance(at, (int, float)) and at > 1.7e9: d["sent"] = int(at); d.pop("maybe", None); n += 1
        elif isinstance(m, (int, float)) and m > 1.7e9:
            if d.get("maybe") != int(m): d["maybe"] = int(m); n += 1
        elif i in asked and now >= (d.get("until") or 0) > (d.get("asked") or 0): d["asked"] = int(now); n += 1
    if n:
        with open(fp + ".tmp", "w", encoding="utf-8") as f: json.dump(feed, f, separators=(",", ":"))
        os.replace(fp + ".tmp", fp)
        hold.journal(fp, [])
    return n

def main(path, url="https://api.maplefm.gg/inbox/zflush"):
    key = os.environ.get("INBOX_PULL_KEY") or ""
    if not key: return "no key"
    try: box = json.load(open(path))
    except Exception: return "no outbox"
    now = time.time()
    new = [e for e in box if isinstance(e, dict) and e.get("kind") == "mega_deals" and now - (e.get("t") or 0) < 1500] if isinstance(box, list) else []
    if not new: return "answered"      # the same word as after a post: the log is public
    req = urllib.request.Request(url, data=json.dumps({"box": new[-24:]}).encode(), method="POST",
                                 headers={"Authorization": "Bearer " + key, "Content-Type": "application/json", "User-Agent": "clubfm-pump"})
    try:
        with urllib.request.urlopen(req, timeout=40) as r: out = r.read().decode()
        try: ans = json.loads(out)
        except Exception: ans = {}
        stamp(path, ans.pop("sent", None), ans.pop("maybe", None), new[-24:], now) if isinstance(ans, dict) else 0
        # this log is public: never how many went out, only whether the server answered
        return "answered" + "".join(", " + k for k in ("off", "error") if isinstance(ans, dict) and ans.get(k))
    except Exception as e: return "flush failed: " + type(e).__name__

if __name__ == "__main__":
    print("zflush:", main(sys.argv[1] if len(sys.argv) > 1 else "data/discord_zenith_out.json"))

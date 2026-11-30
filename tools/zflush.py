"""Zenith's fast lane, the pump's half (Nov 29 2026): after the 15-second deal check runs Zenith's deals on the
Worker's fast rows, hand the outbox's new Mega Deals to the Worker to post at once (POST /inbox/zflush, the inbox
pull key). Every entry from the last 10 minutes is sent each time; the Worker posts each once, so a missed call or
a rate limit just means the next call (or the Worker's 5-minute pass) posts it.
    python3 tools/zflush.py data/discord_zenith_out.json
Never prints the key. Exits 0 whatever happens: the pump carries on."""
import json, os, sys, time, urllib.request

def main(path, url="https://api.maplefm.gg/inbox/zflush"):
    key = os.environ.get("INBOX_PULL_KEY") or ""
    if not key: return "no key"
    try: box = json.load(open(path))
    except Exception: return "no outbox"
    now = time.time()
    new = [e for e in box if isinstance(e, dict) and e.get("kind") == "mega_deals" and now - (e.get("t") or 0) < 600] if isinstance(box, list) else []
    if not new: return "nothing new"
    req = urllib.request.Request(url, data=json.dumps({"box": new[-12:]}).encode(), method="POST",
                                 headers={"Authorization": "Bearer " + key, "Content-Type": "application/json", "User-Agent": "clubfm-pump"})
    try:
        with urllib.request.urlopen(req, timeout=40) as r: return r.read().decode()[:300]
    except Exception as e: return "flush failed: " + type(e).__name__

if __name__ == "__main__":
    print("zflush:", main(sys.argv[1] if len(sys.argv) > 1 else "data/discord_zenith_out.json"))

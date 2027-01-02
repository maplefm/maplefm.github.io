"""Does the site's server answer? If it doesn't, ask the private look for one at once.

GitHub starts a timed job hours late. The price job is always running, so it asks one question every 10 minutes. No answer
twice, 20 seconds apart: it starts a job in a private repository, which looks again itself before it says anything.
At most once in 55 minutes, and after three requests in a row only every 6 hours, until it answers and the last
request is 6 hours old. The count is one price job's own: the next one, about 5.5 hours later, starts at zero.
Being turned away (any other answer than a server error) isn't silence. Without the key LOOK_KEY it does nothing.

  LOOK_KEY=... python3 tools/look.py STATE.json        the key may start jobs in that one repository and read how they ended, nothing else
Tests, no network: python3 tests/look.py
"""
import json, os, sys, time, urllib.error, urllib.request

ASK = "https://api.maplefm.gg/data/feed-status"
START = "https://api.github.com/repos/maplefm/private-checks/actions/workflows/owner-alarm.yml/dispatches"
SOON, LATER = 55 * 60, 6 * 3600


def call(url, body=None, head=None):
    q = urllib.request.Request(url, data=body, headers=dict({"User-Agent": "clubfm-look"}, **(head or {})))
    try:
        with urllib.request.urlopen(q, timeout=8) as r: return r.status
    except urllib.error.HTTPError as e: return e.code
    except Exception: return 0


def look(key, state, now, call=call, sleep=time.sleep):
    """one word on what was done, and the state to keep: when it last asked for a look, and how often in a row"""
    if not key: return "off", state
    silent = lambda: (lambda st: st == 0 or st >= 500)(call(ASK))
    last, times = state.get("last", 0), state.get("times", 0)
    rest = state if now - last < LATER else {}
    if not silent(): return "fine", rest
    if now - last < (SOON if times < 3 else LATER): return "waits", state
    sleep(20)
    if not silent(): return "fine", rest
    st = call(START, b'{"ref":"main"}', {"Authorization": "Bearer " + key, "Accept": "application/vnd.github+json"})
    return ("asked", {"last": now, "times": times + 1}) if st in (200, 204) else ("refused %s" % st, state)


def main():
    path = sys.argv[1]
    try: state = {k: int(v) for k, v in json.load(open(path)).items()}
    except Exception: state = {}
    word, new = look(os.environ.get("LOOK_KEY", "").strip(), state, int(time.time()))
    if new != state: json.dump(new, open(path, "w"))
    if word not in ("off", "fine", "waits"): print("look: " + word)


if __name__ == "__main__": main()

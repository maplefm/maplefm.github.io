"""The members' head start for the pump's Python jobs. The policy is worker/src/hold.js, one file for the site, the server and
these jobs; its times are read from there and its decisions are asked of it with node (tools/hold.mjs). What is here is
the posting job's own record:

  report    the entry without an item in data/discord_dealfeed*.json: asof (when the deals job last wrote down everything it
            had posted), board (the board it judged by), run and gaps (a restarted pump may have posted something
            and died before writing it down: listings that were waiting then are held as if it had).
  journal   DEAL_JOURNAL, a folder outside the pump's checkout. Each pass starts by throwing away what was not pushed
            (git reset), so a post whose record failed to push would be forgotten; the journal puts it back."""
import json, os, re, shutil, subprocess, sys

HERE = os.path.dirname(os.path.abspath(__file__))
_SRC = open(os.path.join(HERE, "..", "worker", "src", "hold.js"), encoding="utf-8").read()
def _const(n): return float(re.search(r"\b%s = ([\d.]+)" % n, _SRC).group(1))
HOLD_S, WAIT_S, WIN_S = (int(_const(n)) for n in ("HOLD_S", "WAIT_S", "WIN_S"))
DEAL_OFF = round(1 - _const("DEAL_CUT"), 4)

def ask(op, rows, summary, feed, now):
    """the policy's answer for each row (tools/hold.mjs). Raises when it can't be asked: nothing is posted or published on a guess"""
    if not rows: return []
    names = {str(r.get("i")) for r in rows}
    s = {k: summary.get(k) for k in ("at", "held", "heldNames", "heldOld")}
    s["rows"] = [{k: r.get(k) for k in ("item", "typ", "typHead", "hl", "rt")} for r in summary.get("rows") or [] if isinstance(r, dict) and r.get("item") in names | {str((summary.get("heldNames") or {}).get(n.lower())) for n in names}] or [{"item": "-"}]
    q = json.dumps({"op": op, "rows": rows, "summary": s, "feed": feed, "now": int(now)})
    r = subprocess.run(["node", os.path.join(HERE, "hold.mjs")], input=q, capture_output=True, text=True, timeout=60)
    if r.returncode: raise RuntimeError("hold.mjs: " + r.stderr.strip()[-300:])
    return json.loads(r.stdout)

def report(feed):
    return next((d for d in feed if isinstance(d, dict) and not d.get("item") and d.get("asof")), None)

def deals(feed):
    return [d for d in feed if isinstance(d, dict) and d.get("item")]

def sign(entries, was, summary, now, changed):
    """the feed with the job's report. The report moves on when something changed, when a listing's posting window closed
    since the last one (the public can't have it until the job says it wasn't posted), or after 10 minutes"""
    was, run = was or {}, os.environ.get("GITHUB_RUN_ID") or ""
    old = int(was.get("asof") or 0)
    gaps = [g for g in was.get("gaps") or [] if now - g[1] < 3600]
    moved = not was or was.get("run") != run
    if moved: gaps.append([old or now - WAIT_S - HOLD_S, now])
    held = summary.get("held") if isinstance(summary.get("held"), dict) else {}
    due = any(isinstance(v, list) and old < v[0] + WIN_S <= now for v in held.values())
    if not (changed or moved or due or now - old >= 600): return None
    return entries[-400:] + [{"asof": int(now), "board": summary.get("at") or 0, "run": run, "gaps": gaps[-6:]}]

def _asof(path):
    try: return int((report(json.load(open(path, encoding="utf-8"))) or {}).get("asof") or 0)
    except Exception: return 0

def journal(feed_path, others, back=False):
    """copies the deal files to the journal, or (back) puts them back when the checkout's are older"""
    d = os.environ.get("DEAL_JOURNAL")
    if not d: return False
    at = lambda p: os.path.join(d, os.path.basename(p))
    if back and _asof(at(feed_path)) <= _asof(feed_path): return False
    os.makedirs(d, exist_ok=True)
    for p in [feed_path] + [p for p in others if p]:
        a, b = (at(p), p) if back else (p, at(p))
        if os.path.exists(a): shutil.copyfile(a, b + ".tmp"); os.replace(b + ".tmp", b)
    return True

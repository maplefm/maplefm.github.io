"""The members' head start for the pump's Python jobs. The policy is worker/src/hold.js, one file for the site, the server and
these jobs; its times are read from there and its decisions are asked of it with node (tools/hold.mjs). What is here is
the posting job's own record:

  report    the entry without an item in data/discord_dealfeed*.json: asof (when the deals job last wrote down everything it
            had posted), board (the board it judged by), run and gaps (a restarted pump may have posted something
            and died before writing it down: listings that were waiting then are held as if it had).
  journal   DEAL_JOURNAL, a folder outside the pump's checkout. Each pass starts by throwing away what was not pushed
            (git reset), so a post whose record failed to push would be forgotten; the journal puts it back."""
import datetime, json, os, re, shutil, subprocess, sys, time

HERE = os.path.dirname(os.path.abspath(__file__))
_SRC = open(os.path.join(HERE, "..", "worker", "src", "hold.js"), encoding="utf-8").read()
def _const(n): return float(re.search(r"\b%s = ([\d.]+)" % n, _SRC).group(1))
HOLD_S, WAIT_S, WIN_S = (int(_const(n)) for n in ("HOLD_S", "WAIT_S", "WIN_S"))
MAX_S = WAIT_S + HOLD_S
# how long the record keeps a deal. The Mega Deals tab shows the last 24 hours (worker/src/index.js megaFeed), so all of them. It
# kept the last 400, which in Windia was about 7 hours: 79 of the 172 deals posted in a day (Dec 22 2026). A busy day has 1,300
KEEP_S, KEEP_MAX = 25 * 3600, 5000
DEAL_OFF = round(1 - _const("DEAL_CUT"), 4)

def ask(op, rows, summary, feed, now, complete=True):
    """complete: this is one of the pump's jobs, run after the deals job, so the feed on this disk has every post there is.
    the policy's answer for each row (tools/hold.mjs). Raises when it can't be asked: nothing is posted or published on a guess"""
    if not rows: return []
    names = {str(r.get("i")) for r in rows}
    s = {k: summary.get(k) for k in ("at", "held", "heldNames", "heldOld")}
    s["rows"] = [{k: r.get(k) for k in ("item", "typ", "typHead", "hl", "rt")} for r in summary.get("rows") or [] if isinstance(r, dict) and r.get("item") in names | {str((summary.get("heldNames") or {}).get(n.lower())) for n in names}] or [{"item": "-"}]
    q = json.dumps({"op": op, "rows": rows, "summary": s, "feed": feed, "now": int(now), "complete": complete})
    r = subprocess.run(["node", os.path.join(HERE, "hold.mjs")], input=q, capture_output=True, text=True, timeout=60)
    if r.returncode: raise RuntimeError("hold.mjs: " + r.stderr.strip()[-300:])
    return json.loads(r.stdout)

def public_docs(docs, data_dir, world="", now=None):
    """the upload documents without the rows still inside the members' head start, for anything that is counted or worked out
    from the scans and then shown to everyone (the market report, the scanner totals). A row is back on the next run after
    its time. If the policy can't be asked, everything as young as its longest hold is left out"""
    now, z = int(now or time.time()), "-zenith" if str(world).lower() == "zenith" else ""
    def load(n):
        try: return json.load(open(os.path.join(data_dir, n), encoding="utf-8"))
        except Exception: return None
    summ, feed = load("summary%s.json" % z) or {}, load("discord_dealfeed%s.json" % z.replace("-", "_"))
    old, look = set(summ.get("heldOld") or []), []
    for d in docs if isinstance(docs, list) else []:
        if not isinstance(d, dict): continue
        try: at = int(datetime.datetime.fromisoformat(str(d.get("at"))).timestamp())
        except Exception: at = now
        for r in d.get("rows") or []:
            if not isinstance(r, dict) or r.get("k") == "b": continue
            t = int(r.get("t") or at)
            if now - t < MAX_S or r.get("s") in old: look.append((r, t))
    if not look: return docs
    try: held = ask("held", [dict({k: r[k] for k in ("s", "i", "p", "q", "x", "so", "k") if k in r}, t=t) for r, t in look], summ, feed, now, complete=False)
    except Exception as e: print("hold: no answer from the policy, everything recent is left out:", type(e).__name__); held = [now - t < MAX_S for _, t in look]
    out = {id(r) for (r, _), h in zip(look, held) if h}
    return [dict(d, rows=[r for r in d["rows"] if id(r) not in out]) if isinstance(d, dict) and d.get("rows") else d for d in docs] if out else docs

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
    return [d for d in entries if now - int(d.get("t") or 0) <= KEEP_S][-KEEP_MAX:] + [{"asof": int(now), "board": summary.get("at") or 0, "run": run, "gaps": gaps[-6:]}]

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

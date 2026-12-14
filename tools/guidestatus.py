"""Item guide status (Dec 14 2026). Says, beside the guide, whether today's build was a full one or the last good
guide was kept because a source was down, and since when.

Why: the wiki has answered 522 since Nov 30 2026. The job keeps the last good guide, as it should, and exits green,
so nothing said the wiki half of the guide had been frozen for two weeks. This file says it. It never touches the
guide itself.

  python3 tools/guidestatus.py STATUS.json GUIDE.json full|fallback [BUILD_STDERR]

STATUS.json is read for the previous status (if any) and rewritten. Fields:
  checked            when this job last ran to the end (UTC)
  result             "full" (built from both sources today) or "fallback" (a source was down; last good guide kept)
  guide_built        the guide's own build time: the last full build
  source_down_since  first day a build was missed (kept from the previous status; else the day after guide_built)
  failed_in_a_row    builds missed in a row
  reason             a short class only ("HTTP 522", "timeout", "wiki table unavailable", "build failed"): never raw text
  items, quests      what the published guide holds
"""
import os, re, sys, json, time, datetime

def _iso(t): return datetime.datetime.fromtimestamp(t, datetime.timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")

def reason(text):
    """a fixed class from the build's error output; free text, addresses and names never pass through"""
    t = text or ""
    m = re.findall(r"HTTP Error (\d{3})", t)
    if m: return "HTTP " + m[-1]
    if re.search(r"timed out|TimeoutError", t): return "timeout"
    if re.search(r"wiki table \w+ unavailable", t): return "wiki table unavailable"
    if re.search(r"Name or service not known|getaddrinfo|Connection refused|Connection reset", t): return "no connection"
    return "build failed"

def status(guide, prev, result, err="", now=None):
    now = time.time() if now is None else now
    if result not in ("full", "fallback"): raise ValueError("result must be full or fallback")
    v = guide.get("v")
    if not isinstance(v, str) or not re.fullmatch(r"\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ", v): raise ValueError("the guide carries no build time")
    items, quests = guide.get("items"), guide.get("quests")
    if not isinstance(items, dict) or not isinstance(quests, list): raise ValueError("the guide has no items or quests")
    out = {"checked": _iso(now), "result": result, "guide_built": v, "items": len(items), "quests": len(quests)}
    if result == "full":
        out.update(source_down_since=None, failed_in_a_row=0, reason=None)
    else:
        prev = prev if isinstance(prev, dict) else {}
        since = prev.get("source_down_since") if prev.get("result") == "fallback" else None
        if not (isinstance(since, str) and re.fullmatch(r"\d{4}-\d\d-\d\d", since)):
            # the guide is built daily, so the first missed build is the day after the last full one
            since = (datetime.date.fromisoformat(v[:10]) + datetime.timedelta(days=1)).isoformat()
        n = prev.get("failed_in_a_row") if prev.get("result") == "fallback" else 0
        out.update(source_down_since=since, failed_in_a_row=(n if isinstance(n, int) and n >= 0 else 0) + 1, reason=reason(err))
    return out

if __name__ == "__main__":
    a = sys.argv[1:]
    if len(a) not in (3, 4): print(__doc__); sys.exit(4)
    try: prev = json.load(open(a[0], encoding="utf-8"))
    except Exception: prev = {}
    try: err = open(a[3], encoding="utf-8", errors="replace").read()[-20000:] if len(a) == 4 else ""
    except Exception: err = ""
    st = status(json.load(open(a[1], encoding="utf-8")), prev, a[2], err)
    tmp = a[0] + ".tmp"
    json.dump(st, open(tmp, "w", encoding="utf-8"), indent=1); os.replace(tmp, a[0])
    print("item guide status:", st["result"], "| guide built", st["guide_built"], "| down since", st["source_down_since"], "|", st["reason"] or "ok")

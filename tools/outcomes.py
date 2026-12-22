"""Outcome checks (Dec 14 2026). Read only, shadow.

A job that exits green has not proved it did its work: the daily site note exited green for ten days while posting
nothing, and the item guide exited green for two weeks while keeping a Nov 29 guide. This looks at what each job is
supposed to leave behind and says whether the intended result is really there. It is independent of the jobs: it
never asks them, it looks at their output. It changes nothing but its own record and alerts nobody.

  python3 tools/outcomes.py OUT.json [--dir DATA_DIR] [--print] [--slot]

--dir reads the data files from a checkout of the live branch instead of over the network (the sitemap is always
read from the site). --slot records at most one observation per two hour slot, so the record is not rewritten every
time the job that carries this step happens to start. OUT.json keeps the last observations and every change of
verdict, so a period of shadow running can be judged afterwards.

A fresh timestamp alone is never enough. Each check also looks at whether the content is credible (structure and
counts) and, where the job can legitimately have nothing new, tells that apart from a silent failure:

  ok            the result is there, fresh and credible
  degraded      the job ran and said so, but on purpose it kept or produced less: a source is down, or there was
                nothing new to work on. Not a silent failure. Named, with since when.
  late          there, older than intended
  stale         well past its limit: the job is not delivering, whatever its exit code says
  implausible   fresh, but the content fails a structure or count check: do not trust it
  unknown       could not be read: never treated as ok
  unverifiable  the job leaves nothing public to check yet; what to add is named
"""
import os, re, sys, json, time, datetime, urllib.request

RAW = "https://raw.githubusercontent.com/maplefm/maplefm.github.io/live/data/"
SITE = "https://maplefm.gg"
UA = {"User-Agent": "maplefm.gg outcome checks"}
H = 3600
KEEP_OBS, KEEP_CHANGES, SLOT_H = 400, 300, 2
DEGRADED_LIMIT_DAYS = 30          # a kept result this old needs a person's decision, even though it is on purpose


def _iso(t): return datetime.datetime.fromtimestamp(t, datetime.timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")
def _ts(s):
    """seconds from an ISO time, a date, or a number in seconds or milliseconds; None if it is none of those"""
    if isinstance(s, bool): return None
    if isinstance(s, (int, float)): return s / 1000 if s > 1e11 else float(s)
    if not isinstance(s, str) or not s: return None
    for f in ("%Y-%m-%dT%H:%M:%S%z", "%Y-%m-%dT%H:%M:%SZ", "%Y-%m-%d"):
        try:
            d = datetime.datetime.strptime(s.replace("Z", "+0000") if f.endswith("%z") else s, f)
            return (d if d.tzinfo else d.replace(tzinfo=datetime.timezone.utc)).timestamp()
        except Exception: pass
    return None


class Missing(Exception): pass


def fetch(name, base=None):
    """parsed JSON, or text for the sitemap. Missing when the file is not there; raises on anything else."""
    try:
        if base and name != "sitemap.xml":
            p = os.path.join(base, name)
            if not os.path.exists(p): raise Missing(name)
            raw = open(p, "rb").read()
        else:
            url = SITE + "/sitemap.xml" if name == "sitemap.xml" else RAW + name + "?t=%d" % time.time()
            raw = urllib.request.urlopen(urllib.request.Request(url, headers=UA), timeout=30).read(8_000_000)
    except urllib.error.HTTPError as e:
        if e.code == 404: raise Missing(name)
        raise
    return raw.decode("utf-8", "replace") if name.endswith(".xml") else json.loads(raw.decode("utf-8"))


def _n(v): return len(v) if isinstance(v, (list, dict)) else 0
def _res(t, ev, problems=(), degraded=None, since=None): return {"t": t, "evidence": ev, "problems": [p for p in problems if p], "degraded": degraded, "since": since}
def _floor(what, got, least): return None if got >= least else f"{what}: {got}, expected at least {least}"


# Each reader returns the time that proves the job RAN, evidence, credibility problems, and a named degraded state.
def prices(get, now):
    d = get("summary-public.json"); rows = d.get("rows") if isinstance(d.get("rows"), list) else []
    shaped = sum(1 for r in rows[:200] if isinstance(r, dict) and isinstance(r.get("item"), str) and isinstance(r.get("last3"), (int, float)) and not isinstance(r.get("last3"), bool))
    newest = _ts((d.get("kpi") or {}).get("last")) if isinstance(d.get("kpi"), dict) else None
    quiet = None if newest is None else (now - newest) / H
    return _res(_ts(d.get("at")), {"rows": len(rows), "newest_scan_h": None if quiet is None else round(quiet, 1)},
                [_floor("priced items", len(rows), 300), None if shaped == min(len(rows), 200) else "rows without an item name or a price",
                 None if d.get("public") is True else "not marked as the public file"],
                f"no new scan for {quiet:.0f} hours: the board was rebuilt, from the same scans" if quiet is not None and quiet > 6 else None,
                None if newest is None else _iso(newest)[:10])

def ranks(get, now):
    d = get("ranks.json")
    return _res(_ts(d.get("updated")), {"scanners": _n(d.get("who"))}, [_floor("scanners ranked", _n(d.get("who")), 100)])

def report(get, now):
    d = get("report.json"); day = d.get("day"); st = d.get("stats") if isinstance(d.get("stats"), dict) else {}
    et = datetime.datetime.fromtimestamp(now, datetime.timezone.utc) - datetime.timedelta(hours=5)
    want = {(et.date() - datetime.timedelta(days=i)).isoformat() for i in (0, 1, 2)}       # the close posts around midnight Eastern
    sales = st.get("sales") if isinstance(st.get("sales"), int) else None
    return _res(_ts(d.get("generated")), {"day": day, "sales": sales, "items": st.get("items")},
                [None if day in want else f"the newest close is for {day}", None if isinstance(d.get("days"), dict) and day in d["days"] else "the close is missing from its own day list",
                 None if _n(d.get("market")) else "no market section"],
                "the close recorded no sales that day" if sales == 0 else None, day if sales == 0 else None)

def world(get, now):
    d = get("world.json"); down = d.get("wiki_down_since")
    return _res(_ts(d.get("at")), {"built": d.get("built"), "maps": _n(d.get("maps")), "monsters": _n(d.get("mobs")), "wiki_built": d.get("wiki_built")},
                [_floor("maps", _n(d.get("maps")), 300), _floor("monsters", _n(d.get("mobs")), 100)],
                f"wiki down: built from the {d.get('wiki_built')} wiki data and today's game data" if down else None, down)

def itemguide(get, now):
    g = get("itemguide.json"); items, quests = _n(g.get("items")), _n(g.get("quests"))
    probs = [_floor("items in the guide", items, 1000), _floor("quests in the guide", quests, 300)]
    try: st = get("itemguide-status.json")
    except Missing: st = None
    if st is None:      # before Dec 14 2026 the job left no record of running: the guide's own build time is all there is
        return _res(_ts(g.get("v")), {"guide_built": g.get("v"), "items": items, "quests": quests, "status_file": False}, probs)
    probs += [None if st.get("guide_built") == g.get("v") else "the status file describes a different guide than the one published",
              None if st.get("result") in ("full", "fallback") else "the status file has no result"]
    kept = st.get("result") == "fallback"
    return _res(_ts(st.get("checked")), {"result": st.get("result"), "guide_built": g.get("v"), "items": items, "quests": quests, "reason": st.get("reason"), "builds_missed": st.get("failed_in_a_row")}, probs,
                f"a source is down ({st.get('reason')}): the {str(g.get('v'))[:10]} guide is kept" if kept else None, st.get("source_down_since") if kept else None)

def sitemap(get, now):
    x = get("sitemap.xml"); days = re.findall(r"<lastmod>(\d{4}-\d\d-\d\d)", x); urls = x.count("<loc>")
    # the sitemap dates pages by day only: a page dated today proves the build ran today, at some time up to now
    return _res(min(_ts(max(days)) + 24 * H - 1, now) if days else None, {"urls": urls, "newest": max(days) if days else None}, [_floor("pages in the sitemap", urls, 1000)])

def gamefiles(get, now):
    d = get("gamefiles.json"); runs = d.get("runs") if isinstance(d.get("runs"), list) else []
    good = [r for r in runs if isinstance(r, dict) and r.get("status") in ("succeeded", "changed")]
    fails = d.get("fails") if isinstance(d.get("fails"), int) else 0
    return _res(_ts(good[-1].get("finished")) if good else None, {"fails_in_a_row": fails, "last_status": (runs[-1].get("status") if runs and isinstance(runs[-1], dict) else None), "checks_on_record": len(runs)},
                [], f"the source did not answer {fails} checks in a row" if fails >= 3 else None, d.get("fail_since") if fails >= 3 else None)

def watchdog(get, now):
    d = get("watchdog.json"); checks = d.get("checks") if isinstance(d.get("checks"), list) else []
    red = [str(c.get("name")) for c in checks if isinstance(c, dict) and c.get("ok") is False]   # None: not read this time
    return _res(_ts(d.get("at")), {"checks": len(checks), "failing": red[:8]}, [_floor("checks the watchdog ran", len(checks), 20)],
                ("the watchdog ran and reports: " + ", ".join(red[:5])) if red else None)

# Dec 15 2026: three jobs that left nothing to check now write a small status record (tools/slot.py, tools/jobstatus.py)
def itemlist(get, now):
    d = get("itemdb-status.json"); g = d.get("last_good") if isinstance(d.get("last_good"), dict) else {}
    items = g.get("items") if isinstance(g.get("items"), int) else 0
    return _res(_ts(g.get("finished")), {"items": items, "started_by": g.get("trigger"), "slot": g.get("slot"), "second_starts_stopped": d.get("duplicates_stopped")},
                [_floor("items in the list", items, 7000)])

def sitenote(get, now):
    d = get("note-status.json"); n = d.get("note") if isinstance(d.get("note"), dict) else None
    held = d.get("held") if isinstance(d.get("held"), int) else 0
    probs, deg, since = [], None, None
    if n:
        day = _ts(n.get("day"))
        if day is None or now - day > 3 * 24 * H: probs.append(f"the last daily note run on record is for {n.get('day')}")
        if n.get("status") in ("failed", "uncertain", "unsaved", "undetermined"): probs.append(f"the last daily note run ended {n.get('status')}")
    else: deg = "no scheduled daily note run is on record yet"
    if not deg and held: deg, since = f"{held} changes are held for the owner and will not post by themselves", None
    last = d.get("last_delivered") if isinstance(d.get("last_delivered"), dict) else {}
    return _res(_ts(d.get("checked")), {"last_note": (n or {}).get("status"), "last_note_day": (n or {}).get("day"), "last_delivered_day": last.get("day"), "waiting": d.get("waiting"), "held": held}, probs, deg, since)

def recap(get, now):
    d = get("weeklyrecap-status.json"); files = d.get("files") if isinstance(d.get("files"), int) else 0
    return _res(_ts(d.get("built")), {"files": files, "newest_week": d.get("newest_week")}, [_floor("recap files", files, 1)])

# job, what it should leave behind, file named as evidence, reader, fresh within, stale beyond (hours)
CHECKS = [
    ("pump", "fresh prices on the board", "summary-public.json", prices, 0.5, 1.5),
    ("pump", "scanner ranks rebuilt", "ranks.json", ranks, 1, 3),
    # the watchdog runs hourly and, from Dec 15 2026, publishes its file about hourly whether or not anything changed
    ("watchdog", "the watchdog ran and published its status", "watchdog.json", watchdog, 2, 4),
    ("report", "last night's market close", "report.json", report, 30, 54),
    ("world", "maps and training data rebuilt", "world.json", world, 30, 54),
    ("itemguide", "quests, drops and crafting rebuilt", "itemguide.json", itemguide, 30, 54),
    ("itempages", "item pages rebuilt, sitemap dated", "sitemap.xml", sitemap, 30, 54),
    ("gamefiles", "game file check recorded", "gamefiles.json", gamefiles, 4.5, 9),
    ("itemdb", "item list built or checked", "itemdb-status.json", itemlist, 30, 54),
    ("site-updates", "the daily site note ran and says how it ended", "note-status.json", sitenote, 30, 54),
    ("weeklyrecap", "weekly recap files built", "weeklyrecap-status.json", recap, 192, 240),
]
# these three write their status record from their next run on: until it exists they stay unverifiable, not unknown
NEW_RECORDS = {"itemdb-status.json": "its status record has not been written yet (first run after Dec 15 2026)", "note-status.json": "its status record has not been written yet (first run after Dec 15 2026)",
               "weeklyrecap-status.json": "its status record has not been written yet (it runs on Mondays)"}
# jobs whose result cannot be seen from the public data yet, and the smallest thing that would make it checkable
UNVERIFIABLE = [
    ("scanvault", "the backup is private and leaves no public trace", "write the saved day, row count and size to a small status file"),
    ("weekly", "the weekly card leaves no record of Discord accepting it", "keep the message id, as the daily note now does"),
]
NEEDS_A_PERSON = ("stale", "implausible", "unknown")


def run(base=None, now=None, get=fetch):
    now = time.time() if now is None else now
    out = []
    for job, intended, name, read, fresh, stale in CHECKS:
        rec = {"job": job, "intended": intended, "evidence_from": name, "fresh_within_h": fresh, "stale_after_h": stale}
        try:
            r = read(lambda n: get(n, base), now)
            if r["t"] is None: raise ValueError("no time in the output")
            age = (now - r["t"]) / H
            if age < -0.25: raise ValueError("the output is dated in the future")
            age = max(0.0, age)
            v = "stale" if age > stale else "implausible" if r["problems"] else "late" if age > fresh else "degraded" if r["degraded"] else "ok"
            rec.update(verdict=v, result_at=_iso(r["t"]), age_h=round(age, 2), evidence={k: x for k, x in r["evidence"].items() if x is not None})
            if r["problems"]: rec["problems"] = r["problems"]
            if r["degraded"]:
                rec["degraded"] = r["degraded"]; rec["degraded_since"] = r["since"]
                t0 = _ts(r["since"]); rec["degraded_days"] = None if t0 is None else int(max(0, now - t0) // 86400)
        except Missing as e:
            if name in NEW_RECORDS and str(e) == name: rec.update(verdict="unverifiable", why=NEW_RECORDS[name], to_make_it_checkable="nothing to do: wait for its next run", result_at=None, age_h=None, evidence={})
            else: rec.update(verdict="unknown", result_at=None, age_h=None, evidence={}, error="Missing")
        except Exception as e:
            rec.update(verdict="unknown", result_at=None, age_h=None, evidence={}, error=type(e).__name__)
        rec["intervention"] = rec["verdict"] in NEEDS_A_PERSON or (rec.get("degraded_days") or 0) > DEGRADED_LIMIT_DAYS
        out.append(rec)
    for job, why, fix in UNVERIFIABLE:
        out.append({"job": job, "verdict": "unverifiable", "why": why, "to_make_it_checkable": fix, "intervention": False})
    n = {}
    for r in out: n[r["verdict"]] = n.get(r["verdict"], 0) + 1
    return {"checked": _iso(now), "shadow": True, "counts": n, "outcomes": out}


def key(r): return r["job"] + ":" + r.get("evidence_from", "-")

def record(res, prev):
    """the new record: this observation, plus the short history and every change of verdict kept from the last one"""
    prev = prev if isinstance(prev, dict) else {}
    obs = [o for o in (prev.get("observations") or []) if isinstance(o, dict)]
    ch = [c for c in (prev.get("changes") or []) if isinstance(c, dict)]
    now_v = {key(r): r["verdict"] for r in res["outcomes"] if "evidence_from" in r}
    last = obs[-1].get("verdicts", {}) if obs else {}
    for k, v in now_v.items():
        if obs and last.get(k) != v: ch.append({"at": res["checked"], "check": k, "from": last.get(k), "to": v})
    obs.append({"at": res["checked"], "verdicts": now_v})
    return dict(res, schema=2, first_observation=(obs[0]["at"]), observations=obs[-KEEP_OBS:], changes=ch[-KEEP_CHANGES:])


def same_slot(prev, now):
    try: last = _ts(prev["observations"][-1]["at"])
    except Exception: return False
    return last is not None and int(last // (SLOT_H * H)) == int(now // (SLOT_H * H))


if __name__ == "__main__":
    argv = sys.argv[1:]
    base = argv[argv.index("--dir") + 1] if "--dir" in argv else None
    a = [x for i, x in enumerate(argv) if not x.startswith("--") and not (i and argv[i - 1] == "--dir")]
    if len(a) != 1: print(__doc__); sys.exit(4)
    try: prev = json.load(open(a[0], encoding="utf-8"))
    except Exception: prev = {}
    now = time.time()
    if "--slot" in argv and same_slot(prev, now): print("outcomes: this two hour slot is already on record"); sys.exit(0)
    res = record(run(base, now), prev)
    tmp = a[0] + ".tmp"
    json.dump(res, open(tmp, "w", encoding="utf-8"), indent=1); os.replace(tmp, a[0])
    if "--print" in argv:
        for r in res["outcomes"]:
            print("%-12s %-12s %s" % (r["job"], r["verdict"], (r.get("intended") or r.get("why")) + ("" if r.get("age_h") is None else " · %.1f h old" % r["age_h"])
                  + ("" if not r.get("degraded") else " · " + r["degraded"]) + ("" if not r.get("problems") else " · " + "; ".join(r["problems"]))))
    print("outcomes:", res["counts"])

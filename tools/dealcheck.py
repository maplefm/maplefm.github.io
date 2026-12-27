"""Are the Mega Deals members were sent also on the site? (Dec 22 2026)

The deals job (tools/discord.py job_deals) writes two records: what it posted (deals_last in discord_deals*.json, so
nothing is posted twice) and the list the tab shows (discord_dealfeed*.json). They are saved by different steps, so one
can go missing without the other. This compares them, per world, over the last 24 hours, and says so when
  - 5 or more posted deals, and over a tenth of them, are missing from the list;
  - Discord never confirmed 5 or more posted deals, and over a fifth of them (they may not have arrived);
  - 5 or more deals were posted twice;
  - thousands of shops were scanned and not one deal was posted;
  - half the posts came over SLOW minutes after their scan.
The last SETTLE seconds are left out: a deal still inside the members' head start is never counted here.
tools/health.py runs it in the pump about once an hour. The counts and times stay in the private archive
(data/dealcheck.json); the public health.json says only what is wrong, in words (public(), below), and tools/watchdog.py
tells the owner. No AI, no network, nothing to keep up. By hand: python3 tools/dealcheck.py <archive data folder>"""
import json, os, sys, time

DAY, SETTLE = 86400, 45 * 60
MIN_GAP, GAP, LOST, ROWS, SLOW, SLOW_N = 5, 0.10, 0.20, 2000, 5, 20


def load(p, d):
    try: return json.load(open(p, encoding="utf-8"))
    except Exception: return d


def one(data, sfx, now):
    st = load(os.path.join(data, "discord_deals%s.json" % sfx), None)
    if not isinstance(st, dict): return None
    feed = load(os.path.join(data, "discord_dealfeed%s.json" % sfx), None)
    since = max(now - DAY, int(st.get("deals_full") or now))      # from when the list started keeping the whole day
    until = now - SETTLE
    posted = {"%s|%s" % (k, v[1]) for k, v in (st.get("deals_last") or {}).items() if since <= int(v[0]) <= until}
    rows = [x for x in feed if isinstance(x, dict) and x.get("item")] if isinstance(feed, list) else []
    keys = {str(x.get("key")) for x in rows}
    big = [x for x in rows if x.get("ping") is not False and not x.get("tries") and since <= int(x.get("t") or 0) <= until]
    out = {"posted": len(posted), "listed": len(posted & keys), "confirmed": sum(1 for x in big if x.get("sent")), "of": len(big), "hours": round(max(0, now - since) / 3600, 1)}
    # every deal found: posted, small (the members' tab only), not accepted by Discord, or skipped and why.
    # A scanner over its daily limit or not trusted yet calls no deals, so those are not among the found
    part = [x for x in rows if since <= int(x.get("t") or 0) <= until]
    skip = {k: v[1] for k, v in (st.get("deals_skip") or {}).items() if since <= int(v[0]) <= until and k not in keys}
    out["found"] = len({x.get("key") for x in part} | set(skip) | posted)
    out["small"] = len({x.get("key") for x in part if x.get("ping") is False})
    out["unposted"] = len({x.get("key") for x in part if x.get("tries")})
    out["skipped"] = {w: sum(1 for v in skip.values() if v == w) for w in sorted(set(skip.values()))}
    # posts past an item's daily limit, let through for a much higher profit: how many, and their profit together
    ex = [x for x in st.get("deals_extra") or [] if since <= int(x[0]) <= until]
    out["extra"] = {"n": len(ex), "profit": sum(int(x[3]) for x in ex)}
    out["doubled"] = len(big) - len({x.get("key") for x in big})
    wait = sorted(int(x["sent"]) - int(x["scan"]) for x in big if x.get("sent") and x.get("scan") and x["sent"] >= x["scan"])
    if wait: out["wait"] = {"n": len(wait), "half": round(wait[len(wait) // 2] / 60, 1), "most": round(wait[min(len(wait) - 1, len(wait) * 9 // 10)] / 60, 1), "p95": round(wait[min(len(wait) - 1, len(wait) * 95 // 100)] / 60, 1)}      # minutes: half within, 9 in 10 within, 95 in 100 within
    scans = 0
    for d in load(os.path.join(data, "inbox%s.json" % sfx.replace("_", "-")), []) or []:
        if isinstance(d, dict) and d.get("src") == "watcher-shop": scans += sum(1 for r in d.get("rows") or [] if now - int(r.get("t") or 0) <= DAY)
    out["scans"] = scans
    return out


def judge(world, r):
    out, gap, lost = [], r["posted"] - r["listed"], r["of"] - r["confirmed"]
    if r["doubled"] >= MIN_GAP: out.append("%s: %d Mega Deals were posted twice" % (world, r["doubled"]))
    if gap >= MIN_GAP and gap > GAP * r["posted"]: out.append("%s: %d of %d Mega Deals posted in the last %g hours are missing from the site's list" % (world, gap, r["posted"], r["hours"]))
    if lost >= MIN_GAP and lost > LOST * r["of"]: out.append("%s: Discord never confirmed %d of %d Mega Deals" % (world, lost, r["of"]))
    w = r.get("wait") or {}
    if w.get("n", 0) >= SLOW_N and w["half"] > SLOW: out.append("%s: half the Mega Deals reached members over %g minutes after their scan (9 in 10 within %g)" % (world, w["half"], w["most"]))
    if r["hours"] >= 23.9 and r["scans"] >= ROWS and not r["posted"]: out.append("%s: no Mega Deal posted in 24 hours, with %s shop listings scanned" % (world, format(r["scans"], ",")))
    return out


def run(data, now=None):
    now = int(now or time.time()); worlds, flags = {}, []
    for world, sfx in (("Windia", ""), ("Zenith", "_zenith")):
        r = one(data, sfx, now)
        if r is None: continue
        worlds[world] = r; flags += judge(world, r)
    return {"worlds": worlds, "flags": flags}


SAY = (("posted twice", "some Mega Deals were posted twice"), ("missing from the site's list", "some posted Mega Deals are missing from the site's list"), ("never confirmed", "Discord didn't confirm some Mega Deals"),
       ("minutes after their scan", "Mega Deals are reaching members late"), ("no Mega Deal posted", "no Mega Deal was posted for a day"), ("could not run", "the deal comparison could not run"))


def public(r):
    """What the public file may say: the world and the kind of fault, never a count or a time."""
    out = []
    for f in r.get("flags") or []:
        world = f.split(":")[0] + ": " if f.startswith(("Windia:", "Zenith:")) else ""
        out.append(world + next((say for has, say in SAY if has in f), "the deal check found a fault"))
    return {"flags": out}


if __name__ == "__main__":
    r = run(sys.argv[1]); print(json.dumps(r, indent=1)); sys.exit(1 if r["flags"] else 0)

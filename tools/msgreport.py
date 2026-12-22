"""Did the new Discord messages help? Once 7 and once 30 full days after the first of them is switched on, the same
numbers as before the change (owner, Dec 22 2026: "initial seven-day and subsequent 30-day assessments"). Counts only.
Run by the pump; the owner's morning report shows the lines on the day they are made.

    python3 tools/msgreport.py data/discord_counts.json /tmp/msgcounts.json data/discord_report.json

How long a deal takes from scan to post is in the hourly health check (tools/dealcheck.py), not here.
A number that can't be known is said to be unknown, never guessed. No replies is not read as no value: replies aren't here."""
import datetime, json, os, sys
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import messages
from zoneinfo import ZoneInfo
ET = ZoneInfo("America/New_York")
# Dec 13 to 21, 2026, before anything changed (dev-cycle-8/16/baseline/BASELINE.md in the project's files)
BEFORE = {"Windia": 166, "Zenith": 111}      # members' deals a day in each world
NEW = ("deal_digest", "one_close", "weekly_card", "morning_report", "plain_alerts", "best_sales", "fewer_repeats", "group_selling")


def load(p, d):
    try: return json.load(open(p, encoding="utf-8"))
    except Exception: return d


def totals(counts, server, days):
    """{(kind, world): {status: n}} over these days, from the pump's own totals and the server's"""
    out = {}
    def add(kind, world, status, n):
        row = out.setdefault((kind, world), {}); row[status] = row.get(status, 0) + n
    for d in days:
        for k, n in (counts.get(d) or {}).items():
            kind, world, status = (k.split("|") + ["", ""])[:3]
            if status != "queued": add(kind, world, status, n)                 # the server counts what it does with those
    for r in server or []:
        if r.get("day") in days: add(r.get("kind"), "", r.get("status"), int(r.get("n") or 0))
    return out


def lines(counts, server, days):
    T, n = totals(counts, server, days), len(days)
    ok = lambda s: sum(s.get(k, 0) for k in ("delivered", "sent")); no = lambda s: sum(s.get(k, 0) for k in ("failed", "refused", "gave up")); dunno = lambda s: sum(s.get(k, 0) for k in ("uncertain", "unclear"))
    get = lambda kind, world="": T.get((kind, world), {})
    out = []
    if get("deal digest", "Windia") or get("Zenith deal digest"):
        out.append(f"Public deal posts: Windia {ok(get('deal digest', 'Windia')) / n:.1f} a day, Zenith {ok(get('Zenith deal digest')) / n:.1f}. Before, every deal had its own: about {BEFORE['Windia']} and {BEFORE['Zenith']}.")
    deals = ok(get("deals", "Windia")), ok(get("Zenith member deal"))
    if any(deals): out.append(f"Members' deals: Windia {deals[0] / n:.0f} a day (before: {BEFORE['Windia']}), Zenith {deals[1] / n:.0f} (before: {BEFORE['Zenith']}, counted when queued).")
    allk = sum(ok(s) for s in T.values()), sum(no(s) for s in T.values()), sum(dunno(s) for s in T.values())
    out.append(f"Discord took {allk[0]:,} messages, refused {allk[1]:,} and gave no clear answer to {allk[2]:,}. None of this was recorded before.")
    worst = sorted(((no(s) + dunno(s), k) for k, s in T.items() if no(s) + dunno(s)), reverse=True)[:3]
    if worst: out.append("Most trouble: " + ", ".join(f"{' '.join(x for x in k if x)} ({m})" for m, k in worst) + ".")
    return out


def run(counts_path, server_path, out_path, now=None):
    today = (datetime.datetime.fromtimestamp(now, ET) if now else datetime.datetime.now(ET)).date()
    st = load(out_path, {})
    if not st.get("since"):
        if not any(messages.on(x) for x in NEW): return "nothing is switched on"
        st = {"since": today.isoformat()}; json.dump(st, open(out_path, "w")); return "started"
    since = datetime.date.fromisoformat(st["since"])
    for n in (30, 7):
        if (today - since).days <= n or str(n) in (st.get("made") or {}): continue
        srv = load(server_path, {}).get("counts")
        if srv is None and (today - since).days < n + 3: return "no answer from the server yet"
        days = [(since + datetime.timedelta(days=i)).isoformat() for i in range(1, n + 1)]
        st.setdefault("made", {})[str(n)] = today.isoformat()
        if n == 30: st["made"].setdefault("7", "")
        st.update(day=today.isoformat(), days=n, lines=lines(load(counts_path, {}), srv, days) + ([] if srv is not None else ["The server's own counts couldn't be read."]))
        json.dump(st, open(out_path, "w"), indent=1); return f"{n} days written"
    return "not due"


if __name__ == "__main__":
    print("message report:", run(*sys.argv[1:4]))

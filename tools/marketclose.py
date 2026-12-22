"""The market close: one post a day for each world, for the day that ended at midnight Eastern (owner, Dec 22 2026:
"Consolidate the daily wrap into the market close. Incorporate the price of the day into the market close. Remove
redundant coverage text... Avoid sensational percentage changes based on inadequate sales volume").
It replaces the close, the daily wrap, the price of the day and the coverage text. Off until data/messages.json says
"one_close": true. The pump runs it for both worlds, from 1 AM so the last scans of the day are in.

    python3 tools/marketclose.py data data/summary.json data/discord_close.json [report.json]

A price move is only shown when it means something: 10 or more sales of the item that day from 3 or more sellers, a
price of 10,000 or more, and a move of 5% or more. A move over 50% needs 25 sales, and one over 100% is left out: at that
size it is nearly always a misread or a handful of odd copies. Equipment counts by its most traded kind of copy, with 5
sales of that kind on both days: its overall middle jumps with the stats that happened to sell (Dec 21 2026: Cat's Eye
read 46% down while the usual copy had not moved). And the day's price has to be the highest (or lowest) of the last five
days: an item that swings between 350,000 and 550,000 every day went nowhere (Dec 21 2026: White Bandage read +32%).
Nothing to show: the line isn't there.

A day the scanners read for fewer than 12 hours is no whole day: the post says how many hours it covers and shows no
price changes. On Sunday at 6 PM Eastern week() posts Zenith its week, behind a switch of its own (zenith_week); Windia's
is the card in discord.py weekly."""
import datetime, json, os, sys
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import discord as D
import messages

SALES, SELLERS, WORTH, MOVE, BIG_MOVE, BIG_SALES, MAX_MOVE, KIND_SALES = 10, 3, 10000, 0.05, 0.5, 25, 1.0, 5
FULL_DAY, WEEK_SALES = 12, 25
UNTIL = 12              # past noon the day is old news: it is marked done, not sent late


def days_sales(data_dir, start, end):
    """every sale the scanners saw that day, one per seller, item and price: {item: [(price, units, seller)]}"""
    seen, out = set(), {}
    for who, doc in D.scan_docs(data_dir):
        src = str(doc.get("src") or "")
        if not src.startswith("watcher") or "chat" in src: continue
        for r in doc["rows"]:
            t, p = int(r.get("ss") or r.get("t") or 0), int(r.get("p") or 0)
            if not r.get("so") or r.get("k") == "b" or not start <= t < end or p <= 0 or "cut off" in str(r.get("i") or ""): continue
            k = (str(r.get("s")).lower(), str(r.get("i")).lower(), p)
            if k in seen: continue
            seen.add(k); out.setdefault(str(r["i"]), []).append((p, max(1, int(r.get("q") or 1)), k[0]))
    return out


def change(it, day):
    """(the item's middle price that day, its change from the day before), or None"""
    ms = int(datetime.datetime.combine(day, datetime.time(0), datetime.timezone.utc).timestamp() * 1000)
    by = {x[0]: x for x in it.get("dailyC" if it.get("equip") else "daily") or [] if isinstance(x, list) and len(x) > 1 and x[1]}
    a, b = by.get(ms), by.get(ms - 86400000)
    before = [by[ms - k * 86400000][1] for k in range(1, 6) if ms - k * 86400000 in by]
    if a and len(before) >= 3 and min(before) <= a[1] <= max(before): return None        # inside its usual swing
    if not a or not b or (it.get("equip") and min((x[2] if len(x) > 2 else 0) for x in (a, b)) < KIND_SALES): return None
    return a[1], a[1] / b[1] - 1


def movers(board, sales, day):
    """(risers, fallers), three each at most, the biggest moves that enough sales stand behind"""
    out = []
    for name, it in board.items():
        got, c = sales.get(name) or [], change(it, day)
        if not D.firm(it) or not c or c[0] < WORTH: continue
        m = c[1]
        if len(got) < SALES or len({s for _, _, s in got}) < SELLERS or not MOVE <= abs(m) <= MAX_MOVE: continue
        if abs(m) > BIG_MOVE and len(got) < BIG_SALES: continue
        out.append((m, it, len(got), c[0]))
    out.sort(key=lambda x: -abs(x[0]))
    return [x for x in out if x[0] > 0][:3], [x for x in out if x[0] < 0][:3]


def spotlight(board, seen, skip=()):
    """the price of the day: a well-traded item with a real price story, not one of the last 21, nor one the post already names"""
    def week(r):
        # against the price the post itself gives, not one odd last day (Dec 21 2026: Snowman Costume "99,999, up 95%")
        d = [x for x in (r.get("daily") or []) if x and x[1]]
        return r["typ"] / d[max(0, len(d) - 8)][1] - 1 if len(d) >= 5 else 0
    pool = [(r, week(r)) for r in board.values() if r.get("kind") == "sale" and not r.get("equip") and (r.get("salesN") or 0) >= 15
            and (r.get("typ") or 0) >= 20000 and D.firm(r) and r["item"] not in seen[-21:] and r["item"] not in skip]
    pool = [x for x in pool if abs(x[1]) <= MAX_MOVE]
    return max(pool, key=lambda x: (x[0].get("salesN") or 0) ** 0.5 * (1 + abs(x[1])), default=None)


def short(n):
    return f"{n / 1e9:.2f}B" if n >= 1e9 else f"{n / 1e6:.0f}M" if n >= 1e7 else D.meso(n)


def build(day, board, sales, tops, rep, spot, thanks=(), hours=24):
    world, rep = D.WORLD or "Windia", rep if rep and rep.get("day") == str(day) else {}
    n, vol = sum(map(len, sales.values())), sum(p for v in sales.values() for p, _, _ in v)
    if (rep.get("stats") or {}).get("sales"): n, vol = rep["stats"]["sales"], rep["stats"].get("volume") or vol     # the numbers on the report page
    chg = (rep.get("market") or {}).get("chg")
    head = f"**{n:,}** sales seen, worth **{short(vol)}** {D.coin()}"
    if hours < FULL_DAY: head += f"\nThe scanners only read {world} for {hours} hour{'' if hours == 1 else 's'} of this day, so there are no price changes."
    elif isinstance(chg, (int, float)): head += "\nPrices overall: " + (f"{'up' if chg > 0 else 'down'} {abs(chg) * 100:.1f}%" if abs(chg) >= 0.005 else "steady")
    link = lambda it: f"[{D.plain(D.shown(it), 44)}]({D.item_link('close', it)})"
    fields = []
    if tops: fields.append({"name": "Biggest sales", "value": "\n".join(f"{i}. {x}" for i, x in enumerate(tops, 1))[:1024], "inline": False})
    up, down = movers(board, sales, day) if hours >= FULL_DAY else ([], [])
    for name, rows in (("Going up", up), ("Going down", down)):
        if rows: fields.append({"name": name, "value": "\n".join(f"**{m * 100:+.0f}%** {link(it['item'])} {D.meso(int(p))}" for m, it, _, p in rows)[:1024], "inline": False})
    if spot:
        r, w = spot
        fields.append({"name": "Price of the day", "value": f"{link(r['item'])} sells for about **{D.meso(int(r['typ']))}** {D.coin()}, "
                       + (f"{'up' if w > 0 else 'down'} {abs(w) * 100:.0f}% this week" if abs(w) >= 0.02 else "steady this week"), "inline": False})
    if thanks: fields.append({"name": "Thank you to our Ko-fi supporters", "value": ", ".join(thanks)[:1000], "inline": False})
    url = f"{D.SITE}/report.html?ref={D.ref('close')}" if rep else f"{D.SITE}/?w={D.wl()}&ref={D.ref('close')}"
    return {"title": f"{world} market close · {day.strftime('%a, %b')} {day.day}", "url": url, "description": head, "fields": fields,
            "color": D.GREEN if not isinstance(chg, (int, float)) or chg >= 0 else D.RED,
            **({"footer": {"text": "Changes are against the day before, for items with 10 or more sales."}} if up or down else {})}


def run(data_dir, summary_path, state_path, report_path=None, now=None):
    if not messages.on("one_close"): return "off"
    t = datetime.datetime.fromtimestamp(now or __import__("time").time(), D.ET)
    st = D.load(state_path, {})
    day = (t - datetime.timedelta(days=1)).date()
    if t.hour < 1: return "too early"
    if st.get("day") == str(day): return "done"
    if t.hour >= UNTIL:
        st["day"] = str(day); D.save(state_path, st); return "too late"
    rep = D.load(report_path, {}) if report_path else {}
    # Windia's report is made just after midnight, some nights hours late: wait for it until 4 AM
    if report_path and rep.get("day") != str(day) and t.hour < 4: return "waiting for the report"
    board = {r["item"]: r for r in D.load(summary_path, {}).get("rows") or [] if isinstance(r, dict) and r.get("item")}
    start = int(datetime.datetime.combine(day, datetime.time(0), D.ET).timestamp())
    end = int(datetime.datetime.combine(day + datetime.timedelta(days=1), datetime.time(0), D.ET).timestamp())   # 23 or 25 hours on a clock change
    sales = days_sales(data_dir, start, end)
    if not sales or not board: return "no sales"
    hours = D.scan_hours(data_dir, start, end)
    spot = None if hours < FULL_DAY else spotlight(board, st.get("seen") or [], {it["item"] for side in movers(board, sales, day) for _, it, _, _ in side})
    month = str(day)[:7]
    # each supporter who said yes, once a month: whoever hasn't been in this month's posts yet. Marked only once Discord took it
    named = {k: v for k, v in (st.get("named") or {}).items() if v == month}
    thanks = {k: n for k, n in (D.kofi_names() if messages.on("kofi_names") and not D.WORLD else {}).items() if k not in named}
    emb = build(day, board, sales, D.top_sales(data_dir, board, start, end, 5, "close", now), rep, spot, list(thanks.values()), hours)
    if not messages.once(f"close {D.wl()} {day}"): return "already sent"
    if not D.landed(D.post("market_close", embeds=[emb], once=True)):
        messages.undo(f"close {D.wl()} {day}"); return "refused"
    st["day"] = str(day)
    if spot: st["seen"] = (st.get("seen") or [])[-59:] + [spot[0]["item"]]
    if messages.on("kofi_names"): st["named"] = {**named, **{k: month for k in thanks}}
    D.save(state_path, st)
    return "posted"


def week_moves(board, last):
    """(up, down), three each: the usual price now against a week before, for items with 25 or more sales"""
    out, ms = [], int(datetime.datetime.combine(last, datetime.time(0), datetime.timezone.utc).timestamp() * 1000)
    for it in board.values():
        if it.get("equip") or not D.firm(it) or (it.get("salesN") or 0) < WEEK_SALES or (it.get("typ") or 0) < WORTH: continue
        d = [x for x in it.get("daily") or [] if isinstance(x, list) and len(x) > 1 and x[1]]
        old = sorted(x[1] for x in d if 6 * 86400000 <= ms - x[0] <= 8 * 86400000); new = sorted(x[1] for x in d if 0 <= ms - x[0] <= 2 * 86400000)
        if len(new) < 2 or not old: continue
        a, b = float(it["typ"]), old[len(old) // 2]                    # both ends are the middle of a few days, not one day's
        m = a / b - 1
        # its last days have to say the same as the usual price
        if not MOVE <= abs(m) <= MAX_MOVE or (new[len(new) // 2] / b - 1) * m <= 0: continue
        out.append((m, it))
    out.sort(key=lambda x: -abs(x[0]))
    return [x for x in out if x[0] > 0][:3], [x for x in out if x[0] < 0][:3]


def week(data_dir, summary_path, state_path, now=None):
    """The week in this world, Monday to Sunday 6 PM Eastern, in its public market channel."""
    if not messages.on("zenith_week") or not D.WORLD: return "off"
    now = int(now or __import__("time").time()); t = datetime.datetime.fromtimestamp(now, D.ET)
    sun = t.date() - datetime.timedelta(days=(t.weekday() + 1) % 7)
    at = lambda d, h=0: int(datetime.datetime.combine(d, datetime.time(h), D.ET).timestamp())
    st, end = D.load(state_path, {}), at(sun, 18)
    if not end <= now < end + 18 * 3600: return "not Sunday evening"
    if st.get("week") == str(sun): return "done"
    board = {r["item"]: r for r in D.load(summary_path, {}).get("rows") or [] if isinstance(r, dict) and r.get("item")}
    days = [sun - datetime.timedelta(days=k) for k in range(6, -1, -1)]
    span = [(at(d), min(end, at(d + datetime.timedelta(days=1)))) for d in days]
    got = [days_sales(data_dir, a, b) for a, b in span]
    full = [D.scan_hours(data_dir, a, b) >= FULL_DAY for a, b in span]
    if not board or not any(got): return "no sales"
    n, vol, count = 0, 0, {}
    for g in got:
        for item, xs in g.items(): n += len(xs); vol += sum(p for p, _, _ in xs); count[item] = count.get(item, 0) + len(xs)
    link = lambda name: f"[{D.plain(D.shown(name), 44)}]({D.item_link('week', name)})"
    fields = []
    # a price change over a week the scanners missed half of would be a guess
    up, down = week_moves(board, sun) if sum(full) >= 5 else ([], [])
    for name, rows in (("Up most this week", up), ("Down most this week", down)):
        if rows: fields.append({"name": name, "value": "\n".join(f"**{m * 100:+.0f}%** {link(it['item'])} {D.meso(int(it['typ']))}" for m, it in rows)[:1024], "inline": False})
    tops = D.top_sales(data_dir, board, span[0][0], end, 3, "week", now)
    if tops: fields.append({"name": "Biggest sales", "value": "\n".join(f"{i}. {x}" for i, x in enumerate(tops, 1))[:1024], "inline": False})
    busy = sorted(((c, i) for i, c in count.items() if (board.get(i) or {}).get("typ", 0) >= WORTH), key=lambda x: (-x[0], x[1]))[:3]
    if busy: fields.append({"name": "Sold most often", "value": "\n".join(f"{link(i)} **{c:,}** sales" for c, i in busy)[:1024], "inline": False})
    a, b = days[0], days[-1]
    head = f"**{n:,}** sales seen, worth **{short(vol)}** {D.coin()}"
    if sum(full) < 7: head += f"\nThe scanners read {D.WORLD} for most of the day on {sum(full)} of the 7 days."
    emb = {"title": f"The week in {D.WORLD} · {a.strftime('%b')} {a.day} to " + (f"{b.strftime('%b')} " if a.month != b.month else "") + str(b.day), "color": D.PURPLE,
           "url": f"{D.SITE}/?w={D.wl()}&ref={D.ref('week')}", "description": head, "fields": fields}
    if up or down: emb["footer"] = {"text": f"Changes are over 7 days, for items with {WEEK_SALES} or more sales."}
    if not messages.once(f"week {D.wl()} {sun}"): return "already sent"
    if not D.landed(D.post("market_close", embeds=[emb], once=True)): messages.undo(f"week {D.wl()} {sun}"); return "refused"
    st["week"] = str(sun); D.save(state_path, st)
    return "posted"


if __name__ == "__main__":
    D.JOB = "market close"
    if D.hooks() or (D.WORLD and os.environ.get("DISCORD_OUTBOX")):
        print("market close:", D.wl(), run(*sys.argv[1:5]))
        if D.WORLD: print("week:", D.wl(), week(*sys.argv[1:4]))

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
read 46% down while the usual copy had not moved). Nothing to show: the line isn't there."""
import datetime, json, os, sys
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import discord as D
import messages

SALES, SELLERS, WORTH, MOVE, BIG_MOVE, BIG_SALES, MAX_MOVE, KIND_SALES = 10, 3, 10000, 0.05, 0.5, 25, 1.0, 5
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
        d = [x for x in (r.get("daily") or []) if x and x[1]]
        return d[-1][1] / d[max(0, len(d) - 8)][1] - 1 if len(d) >= 5 else 0
    pool = [(r, week(r)) for r in board.values() if r.get("kind") == "sale" and not r.get("equip") and (r.get("salesN") or 0) >= 15
            and (r.get("typ") or 0) >= 20000 and D.firm(r) and r["item"] not in seen[-21:] and r["item"] not in skip]
    pool = [x for x in pool if abs(x[1]) <= MAX_MOVE]
    return max(pool, key=lambda x: (x[0].get("salesN") or 0) ** 0.5 * (1 + abs(x[1])), default=None)


def short(n):
    return f"{n / 1e9:.2f}B" if n >= 1e9 else f"{n / 1e6:.0f}M" if n >= 1e7 else D.meso(n)


def build(day, board, sales, tops, rep, spot, thanks=()):
    world, rep = D.WORLD or "Windia", rep if rep and rep.get("day") == str(day) else {}
    n, vol = sum(map(len, sales.values())), sum(p for v in sales.values() for p, _, _ in v)
    if (rep.get("stats") or {}).get("sales"): n, vol = rep["stats"]["sales"], rep["stats"].get("volume") or vol     # the numbers on the report page
    chg = (rep.get("market") or {}).get("chg")
    head = f"**{n:,}** sales seen, worth **{short(vol)}** {D.coin()}"
    if isinstance(chg, (int, float)): head += "\nPrices overall: " + (f"{'up' if chg > 0 else 'down'} {abs(chg) * 100:.1f}%" if abs(chg) >= 0.005 else "steady")
    link = lambda it: f"[{D.plain(D.shown(it), 44)}]({D.item_link('close', it)})"
    fields = []
    if tops: fields.append({"name": "Biggest sales", "value": "\n".join(f"{i}. {x}" for i, x in enumerate(tops, 1))[:1024], "inline": False})
    up, down = movers(board, sales, day)
    for name, rows in (("Going up", up), ("Going down", down)):
        if rows: fields.append({"name": name, "value": "\n".join(f"{link(it['item'])} {D.meso(int(p))} ({m * 100:+.0f}%, {k} sales)" for m, it, k, p in rows)[:1024], "inline": False})
    if spot:
        r, w = spot
        fields.append({"name": "Price of the day", "value": f"{link(r['item'])} sells for about **{D.meso(int(r['typ']))}** {D.coin()}, "
                       + (f"{'up' if w > 0 else 'down'} {abs(w) * 100:.0f}% this week" if abs(w) >= 0.02 else "steady this week"), "inline": False})
    if thanks: fields.append({"name": "Thank you to our Ko-fi supporters", "value": ", ".join(thanks)[:1000], "inline": False})
    url = f"{D.SITE}/report.html?ref={D.ref('close')}" if rep else f"{D.SITE}/?w={D.wl()}&ref={D.ref('close')}"
    return {"title": f"{world} market close · {day.strftime('%a, %b')} {day.day}", "url": url, "description": head, "fields": fields,
            "color": D.GREEN if not isinstance(chg, (int, float)) or chg >= 0 else D.RED,
            "footer": {"text": "Changes are against the day before, for items with 10 or more sales."}}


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
    spot = spotlight(board, st.get("seen") or [], {it["item"] for side in movers(board, sales, day) for _, it, _, _ in side})
    month = str(day)[:7]
    thanks = D.kofi_names() if messages.on("kofi_names") and not D.WORLD and st.get("thanked") != month else []
    emb = build(day, board, sales, D.top_sales(data_dir, board, start, end, 5, "close"), rep, spot, thanks)
    if not messages.once(f"close {D.wl()} {day}"): return "already sent"
    if not D.landed(D.post("market_close", embeds=[emb], once=True)):
        messages.undo(f"close {D.wl()} {day}"); return "refused"
    st["day"] = str(day)
    if spot: st["seen"] = (st.get("seen") or [])[-59:] + [spot[0]["item"]]
    if thanks: st["thanked"] = month
    D.save(state_path, st)
    return "posted"


if __name__ == "__main__":
    D.JOB = "market close"
    if D.hooks() or (D.WORLD and os.environ.get("DISCORD_OUTBOX")): print("market close:", D.wl(), run(*sys.argv[1:5]))

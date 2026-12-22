"""The public deals post: one every three hours for each world, up to five deals (owner, Dec 22 2026: "one grouped public
digest containing up to five worthwhile deals every three hours... do not publish filler"). It replaces the post for every
deal. Off until data/messages.json says "deal_digest": true.

    python3 tools/dealdigest.py data data/summary.json data/discord_digest.json              (Windia, a webhook)
    DISCORD_WORLD=Zenith DISCORD_OUTBOX=... python3 tools/dealdigest.py data data/summary-zenith.json data/discord_digest_zenith.json

A deal is in it only when every one of these is known to be true. Anything unknown leaves the deal out, and with none left
nothing is posted.
  members had it: Discord took their post 30 minutes ago or more ("sent" in the deal feed). With no record of that, 45
    minutes from when the deal was found, which is past the longest any deal is ever kept for members (25 minutes from its
    first scan) with 20 to spare.
  still for sale: the scans hold it as an open listing seen in the last 2 hours, it was never seen sold, nobody looked at
    that shop later and found it gone, and no player has reported it gone.
  still a deal: judged again by the board's prices now. Equipment has to be in the board's own list of deals (rd), at that
    copy's price; anything else needs a firm price from the last 3 days. The lower of the two estimates counts.
  worth a post: the same 10,000 mesos of estimated profit, before fees, that a members' post needs. No higher bar (owner,
    Dec 22 2026: no flat 50,000): the ranking decides, so a quiet world still gets its best few.
  not held: the members' head start policy (worker/src/hold.js, through tools/hold.py) says the public may see it.
The best five by score() go out, one per item. A listing is never posted twice, nor an item twice in a day from the same
seller, and an item shown earlier that day gives way to one that wasn't. The links open the listing itself: by then
everybody may see it."""
import datetime, json, os, re, sys, time, urllib.request
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import discord as D
import hold
import messages

HOURS, MOST, WORTH = 3, 5, D.PING_FLIP_MIN
AFTER_POST, AFTER_FOUND, LONGEST_HOLD = 30 * 60, 45 * 60, 25 * 60
SEEN_WITHIN, LOOK_BACK = 2 * 3600, 5 * 3600
LATE = 90 * 60            # a post this long after its hour is skipped, not sent late


def slot(now):
    """(name, start) of the three-hour slot now is in: midnight, 3 AM, 6 AM... Eastern"""
    t = datetime.datetime.fromtimestamp(now, D.ET)
    s = t.replace(hour=t.hour - t.hour % HOURS, minute=0, second=0, microsecond=0)
    return s.strftime("%Y-%m-%d %H"), int(s.timestamp())


def key(s, i, p): return f"{str(s).lower()}|{str(i).lower()}|{int(p or 0)}"


def public_since(d, first, now):
    """when members' time with this deal was over for certain, or None while it isn't"""
    sent = d.get("sent") or d.get("maybe")                # maybe: Discord gave no clear answer, so members may have it
    at = sent + AFTER_POST if isinstance(sent, (int, float)) and sent > 0 else int(d["t"]) + AFTER_FOUND
    if isinstance(d.get("start"), (int, float)): at = max(at, d["start"] + LONGEST_HOLD)
    for k in (d["key"], d["key"] + "|x"):                # when the board first held it for members, if it says
        f = first.get(k)
        if isinstance(f, list): f = f[0] if f else None
        if isinstance(f, (int, float)): at = max(at, f + LONGEST_HOLD)
    return at if at <= now else None


def on_sale(data_dir, wanted):
    """what the scans say about each wanted listing: {key: {t, sold, gone, where}}"""
    out, shops = {}, {}
    asked = {key(d.get("s"), d["item"], d.get("ask") or d.get("p")): k for k, d in wanted.items()}      # a scan holds the price of the whole stack
    for who, doc in D.scan_docs(data_dir):
        src = str(doc.get("src") or "")
        if "chat" in src: continue                       # a line in trade chat: nobody can check that it's still for sale
        for r in doc["rows"]:
            t, room = int(r.get("t") or 0), str(r.get("r") or "")
            place = (str(r.get("s")).lower(), str(r.get("c")), room) if r.get("c") and re.fullmatch(r"FM\d{1,2}", room) else None
            if place: shops[place] = max(shops.get(place, 0), t)
            k = asked.get(key(r.get("s"), r.get("i"), r.get("p")))
            if not k or r.get("k") == "b": continue
            o = out.setdefault(k, {"t": 0, "sold": False, "place": None, "where": ""})
            if r.get("so"): o["sold"] = True
            elif t >= o["t"]: o.update(t=t, place=place, where=D.place(r))
    for o in out.values(): o["gone"] = o["place"] is None or shops[o["place"]] > o["t"] + 60
    return out


def now_worth(row, d):
    """(the profit left at the board's prices now, never more than what members were told; how far under that price it
    is; the sales behind the price), or None when the board won't say"""
    p, q = int(d.get("p") or 0), max(1, int(d.get("q") or 1))
    if not row or p <= 0: return None
    if row.get("equip"):
        hit = next((x for x in row.get("rd") or [] if isinstance(x, dict) and key(x.get("s"), row["item"], x.get("p")) == d["key"]), None)
        if not hit or D.line_held(row, hit): return None
        typ, n = float(hit.get("typ") or 0), int(hit.get("n") or 0)
    else:
        if not D.firm(row) or row.get("basis") not in ("24h", "3d"): return None
        typ, n = float(row.get("typ") or 0), int(row.get("salesN") or 0)
    if typ <= 0 or p > typ * (1 - D.DEAL_OFF): return None
    return int(min(float(d.get("flip") or 0), (typ * (1 - D.DEAL_FAST) - p) * q)), 1 - p / typ, n


def score(worth, off, n, traded, age, shown):
    """What a reader gets from this deal, as one number to sort by.
      worth   estimated profit before fees. Its square root: 400,000 counts twice as much as 100,000, not four times, so
              one item with a wild price can't own the post
      off     how far under the price it is: 60% under leaves more room for a wrong estimate than 25%
      n       sales behind the price: 5 count half, 20 or more in full
      traded  sales of the item the board holds: something nobody buys is a slow flip
      age     seconds since a scan last saw it for sale: two hours ago counts half, because it may be gone
      shown   how often this item was in a post in the last day: each time halves it, so others get their turn"""
    return worth ** 0.5 * (0.5 + min(off, 0.8)) * min(1.0, 0.33 + n / 30) * min(1.0, 0.5 + traded / 60) * (1 - 0.5 * min(age, SEEN_WITHIN) / SEEN_WITHIN) * 0.5 ** min(shown, 4)


def reported():
    """listings players said are gone. No answer: nobody said anything, the scans above still decide."""
    try:
        with urllib.request.urlopen(urllib.request.Request(D.WORKER + "/public/gone", headers={"User-Agent": "clubfm"}), timeout=10) as r:
            return set((json.loads(r.read().decode()).get("items") or {}))
    except Exception: return set()


def still_held(due, seen, summary, feed, now):
    """{key: may the public not see this listing yet}, as the one policy answers it"""
    rows = [{"s": d.get("s"), "i": d["item"], "p": int(d.get("ask") or d.get("p") or 0), "q": int(d.get("q") or 1), "t": seen[k]["t"], "x": bool(d.get("roll"))} for k, d in due.items()]
    try: return dict(zip(due, hold.ask("held", rows, summary, feed, now)))
    except Exception as e: print("deal digest: no answer from the hold policy, nothing posted:", type(e).__name__); return {}


def pick(data_dir, summary, feed, st, now, gone=()):
    first = summary.get("held") if isinstance(summary.get("held"), dict) else {}
    rows = {r["item"]: r for r in summary.get("rows") or [] if isinstance(r, dict) and r.get("item")}
    posted, pairs = st.get("posted") or {}, st.get("pairs") or {}
    due = {}
    for d in feed if isinstance(feed, list) else []:
        if not isinstance(d, dict) or not d.get("item") or not d.get("key") or not d.get("t") or d.get("ping") is False: continue
        if now - d["t"] > LOOK_BACK or d["key"] in posted or d["key"] in gone: continue
        if "|".join(d["key"].split("|")[:2]) in pairs: continue
        if public_since(d, first, now) is None: continue
        due[d["key"]] = d
    seen, best = on_sale(data_dir, due), {}
    due = {k: d for k, d in due.items() if (o := seen.get(k)) and not o["sold"] and not o["gone"] and now - o["t"] <= SEEN_WITHIN}
    # the last word is the members' head start policy itself (worker/src/hold.js): the same seller may have put up another
    # copy at that price a minute ago. No answer from it: nothing goes out
    held = still_held(due, seen, summary, feed, now)
    for k, d in due.items():
        if held.get(k, True): continue
        o = seen[k]
        w = now_worth(rows.get(d["item"]), d)
        if not w or w[0] < WORTH: continue
        i = d["item"].lower()
        rank = score(*w, int(rows[d["item"]].get("salesN") or 0), now - o["t"], sum(1 for k in posted if k.split("|")[1:2] == [i]))
        if i not in best or rank > best[i]["rank"]: best[i] = dict(d, worth=w[0], off=w[1], rank=rank, at=o["t"], spot=o["where"])
    return sorted(best.values(), key=lambda d: (-d["rank"], d["key"]))[:MOST]


def embed(deals):
    lines = []
    for n, d in enumerate(deals, 1):
        q = int(d.get("q") or 1)
        roll = f" ({D.plain(d['roll'], 40)})" if d.get("roll") else ""
        # the item, then what it costs, what it could earn and how good the price is, each figure with its own word
        lines.append(f"{n}. **[{D.plain(D.shown(d['item']), 64)}]({D.board_link('digest', d['item'], d.get('s'), d['p'], t=d['t'])})**{roll}"
                     + f"\nPrice **{D.short(d['p'])}**" + (f" each, {q} for sale" if q > 1 else "") + f" · Profit **+{D.short(d['worth'])}** · {d['off'] * 100:.0f}% off"
                     + (f"\n{d['spot']}" if d["spot"] else ""))
    return {"title": f"{D.WORLD or 'Windia'} deals", "color": D.GOLD, "url": f"{D.SITE}/?w={D.wl()}&ref={D.ref('digest')}",
            "description": "\n\n".join(lines), "footer": {"text": "Profit is estimated, before fees. % off is against the usual price. All were for sale when last scanned."}}


def run(data_dir, summary_path, state_path, now=None):
    if not messages.on("deal_digest"): return "off"
    now, st = int(now or time.time()), D.load(state_path, {})
    name, start = slot(now)
    if st.get("slot") == name: return "done"
    if now - start > LATE: return "too late for this one"
    feed = D.load(os.path.join(os.path.dirname(state_path) or ".", "discord_dealfeed" + ("_" + D.WORLD.lower() if D.WORLD else "") + ".json"), [])
    summary = D.load(summary_path, {})
    if not summary.get("rows"): return "no board"
    deals = pick(data_dir, summary, feed, st, now, reported())
    out = "nothing worth posting"
    if deals:
        mark = f"digest {D.wl()} {name}"
        if not messages.once(mark): return "already sent"
        D.LAST.clear()
        ok = D.post("big_sales", embeds=[embed(deals)], once=True)         # Windia's market-feed; Zenith's goes to its outbox
        # refused: nobody saw it, the next pass tries again. No clear answer: it may be there, so never twice
        if not D.landed(ok): messages.undo(mark); return "refused"
        out = f"posted {len(deals)}"
        for d in deals:
            st.setdefault("posted", {})[d["key"]] = now
            st.setdefault("pairs", {})["|".join(d["key"].split("|")[:2])] = now
    for k in ("posted", "pairs"): st[k] = {a: t for a, t in (st.get(k) or {}).items() if now - t < 86400}
    st["slot"] = name
    D.save(state_path, st)
    return out


if __name__ == "__main__":
    D.JOB = "deal digest"
    if D.hooks() or (D.WORLD and os.environ.get("DISCORD_OUTBOX")): print("deal digest:", D.wl(), run(*sys.argv[1:4]))

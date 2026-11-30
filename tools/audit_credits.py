"""A second, separate count of Earn credits, from the raw scans and the written rules, to check tools/credits.py.

  python3 tools/audit_credits.py DATA_DIR PAY_JSON ITEMDB_JSON LINKS_JSON OUT.json

Written apart from credits.py on purpose (Nov 30 2026 payout audit): its own reading of the scans, its own sale
detection and its own credit sums, so a bug in one shows up as a mismatch against the other. The rules:
1. A credit is a sale: a listing's sold count going up between two looks by a watcher (a drop after 30 minutes or
   more means the shop was reopened). The first person to see each new sold slot gets it.
2. Verified (1 credit): another person saw the same listing within a day of the sale. Unverified: 0.5. Strict mode
   pays only sales the scanner saw open before, or that another person also saw sold.
3. Only real items, priced above the NPC price (or at least 20), never the owner's own shops, never buy ads.
4. One seller's shop yields at most 20 sale credits a day, and at most 20 hover credits a day.
5. Hover (pay.json hover_credit): the first person to capture an equip's stats, priced at hover_min_price or more.
6. Witness credit 0.25 to each of the first 2 other people who saw a credited sale; streams never.
7. Cold bonus 0.5 on a watched sale in a room and channel no other person read in the day before.
8. Gap hours: pay.json gap_mult on sales and hovers in a room, channel and hour unread on gap_min_days of the last 7.
9. The Partner (pay.json unpaid_tags) never earns and holds no witness slot; Twitch streams earn only when verified.
It also records what credits.py doesn't check: hovers with no real read (slots and a stat), and sales whose only
witness came from the other world."""
import collections, datetime, json, os, re, sys
from zoneinfo import ZoneInfo

ET = ZoneInfo("America/Detroit")
OWN = {"a4959daa", "bd22ad91", "6d3b4a44", "5b5738ce", "7528a716"}
FILE_NAMES = {"watcher.json": "Maya", "watcher-2.json": "Jack", "watcher-3.json": "Matt", "watcher-4.json": "Jimmy"}
FILES = list(FILE_NAMES) + ["inbox.json", "inbox-zenith.json", "streams.json", "streams-vods.json"]
OLD_NAMES = {"yinisera": "Yint"}
DAY, REOPEN = 86400, 1800


def fnv(name):
    h = 0x811c9dc5
    for b in ("clubfm:" + name.lower()).encode():
        h = ((h ^ b) * 0x01000193) & 0xffffffff
    return "%08x" % h


def day_of(t): return datetime.datetime.fromtimestamp(t, ET).strftime("%Y-%m-%d")
def hour_of(t): return datetime.datetime.fromtimestamp(t, ET).hour
def week_of(t):
    d = datetime.datetime.fromtimestamp(t, ET).date()
    return (d - datetime.timedelta(days=d.weekday())).isoformat()


def full_read(x):
    return isinstance(x, dict) and "SLOTS" in x and any(isinstance(v, (int, float)) and k not in ("SLOTS", "UP") and not k.startswith("_") for k, v in x.items())


class Audit:
    def __init__(self, pay, items, links):
        self.pay = pay
        self.known = {str(r[0]).lower() for r in items}
        self.npc = {}
        for r in items:
            k = str(r[0]).lower()
            if len(r) > 6 and isinstance(r[6], (int, float)) and r[6] > self.npc.get(k, 0): self.npc[k] = r[6]
        self.links = {str(k): str(v) for k, v in (links or {}).items()}
        self.earning_streams = {k.lower() for k in self.links if k.startswith("stream:")}
        self.unpaid = {str(x).lower()[:4] for x in (pay.get("unpaid_tags") or [])}
        self.tag = {}                                  # scanner name -> inbox tag
        self.looks = collections.defaultdict(list)     # listing -> [(t, scanner, sold, open, world)]
        self.first_hover = {}                          # listing -> (t, scanner, real read?)
        self.spot_of = {}                              # listing -> (room, channel)
        self.spot_looks = collections.defaultdict(list)

    # who is who
    def is_unpaid(self, who): return self.tag.get(who, "") in self.unpaid
    def person(self, who):
        if who.startswith("stream:"): return who.lower()
        t = self.tag.get(who)
        return (self.links.get(t) or who).lower() if t else who.lower()

    def read(self, data_dir):
        for f in FILES:
            try: docs = json.load(open(os.path.join(data_dir, f), encoding="utf-8"))
            except Exception: continue
            stream = f.startswith("streams")
            for d in docs if isinstance(docs, list) else []:
                if not isinstance(d, dict) or not isinstance(d.get("rows"), list): continue
                src = str(d.get("src") or "")
                if "chat" in src or (not stream and not src.startswith("watcher")): continue
                if stream: who = "stream:" + str(d.get("by") or "")
                else: who = FILE_NAMES.get(f) or str(d.get("who") or d.get("inbox") or "Guest")[:24]
                who = OLD_NAMES.get(who.lower(), who)
                if not stream and d.get("inbox"): self.tag[who] = str(d["inbox"])[:4]
                try: up = int(datetime.datetime.fromisoformat(d["at"]).timestamp())
                except Exception: continue
                seen = {}
                for r in d["rows"]:
                    seller = str(r.get("s") or "")
                    if not seller or r.get("k") == "b" or fnv(seller) in OWN: continue
                    item = str(r.get("i") or "").lower()
                    if item not in self.known: continue
                    L = (seller.lower(), item, int(r.get("p") or 0), int(r.get("q") or 1))
                    t = min(int(r.get("t") or up), up)
                    if r.get("so") and r.get("ss") and t < int(r["ss"]) - 1800: t = int(r["ss"]) - 1800
                    world = r.get("w") or ("Zenith" if f == "inbox-zenith.json" else "Windia")
                    a = seen.setdefault((L, t), [0, 0, world])
                    if r.get("so"): a[1] += 1
                    else: a[0] += 1
                    if not stream and r.get("c") and re.match(r"^FM\d+$", str(r.get("r") or "")) and not r.get("ri"):
                        sp = (str(r["r"]), int(r["c"])); self.spot_of[L] = sp; self.spot_looks[sp].append((t, who))
                    x = r.get("x")
                    if not stream and isinstance(x, dict) and x and not self.is_unpaid(who):
                        old = self.first_hover.get(L)
                        if old is None or t < old[0]: self.first_hover[L] = (t, who, full_read(x))
                for (L, t), (op, so, world) in seen.items():
                    self.looks[L].append((t, who, so, op, world))

    def price_ok(self, item, p):
        v = self.npc.get(item)
        return p > v if v else p >= 20

    def gap(self, L, t, gaps):
        mult = float(self.pay.get("gap_mult") or 1)
        if mult == 1: return 1.0
        start = datetime.datetime.fromisoformat(str(self.pay.get("gap_from") or "2999-01-01")).replace(tzinfo=ET).timestamp()
        until = self.pay.get("gap_until")
        if t < start or (until and t >= datetime.datetime.fromisoformat(str(until)).replace(tzinfo=ET).timestamp()): return 1.0
        sp = self.spot_of.get(L); m = re.match(r"^FM(\d+)$", sp[0]) if sp else None
        g = gaps.get(m.group(1) + "|" + str(sp[1])) if m else None
        return mult if g and g[hour_of(t)] >= int(self.pay.get("gap_min_days") or 5) else 1.0

    def cold(self, L, t, who):
        sp = self.spot_of.get(L)
        if not sp: return False
        me = self.person(who)
        return not any(t - DAY <= t2 < t and self.person(w) != me for t2, w in self.spot_looks.get(sp, ()))

    def count(self, gaps):
        strict = bool(self.pay.get("strict")); self_rate = 0.5
        hover_c = float(self.pay.get("hover_credit") or 0); hover_min = int(self.pay.get("hover_min_price") or 0)
        wit_c = float(self.pay.get("witness_credit") or 0)
        sales = []
        for L, looks in self.looks.items():
            looks = sorted(looks)
            level, last_hi, opened = 0, 0, {}
            for t, who, so, op, world in looks:
                if who.startswith("stream:") and who.lower() not in self.earning_streams: continue
                if self.is_unpaid(who): continue
                if op and who not in opened: opened[who] = t
                if so < level and t - last_hi > REOPEN: level = 0
                if so > level:
                    new = so - level; level = so
                    if self.price_ok(L[1], L[2]):
                        me = self.person(who)
                        near = [(t2, w, s2, wd) for t2, w, s2, o2, wd in looks if abs(t2 - t) <= DAY and self.person(w) != me]
                        watched = (who in opened and opened[who] < t) or any(s2 >= so for _, _, s2, _ in near)
                        wits = sorted({self.person(w) for _, w, _, _ in near if not w.startswith("stream:") and not self.is_unpaid(w)})[:2]
                        same_world = [1 for _, _, _, wd in near if wd == world]
                        for _ in range(new):
                            sales.append({"t": t, "who": who, "L": L, "verified": bool(near), "watched": watched, "wits": wits,
                                          "cross_only": bool(near) and not same_world, "world": world})
                if so >= level: last_hi = t
        sales.sort(key=lambda s: s["t"])
        cap = collections.Counter(); kept = []
        for s in sales:
            k = (s["L"][0], day_of(s["t"]))
            if cap[k] >= 20: continue
            cap[k] += 1; kept.append(s)
        book = collections.defaultdict(lambda: collections.defaultdict(float))     # person -> day -> credits
        detail = collections.defaultdict(lambda: collections.Counter())             # person -> what
        hv_cap = collections.Counter()
        for L, (t, who, real) in sorted(self.first_hover.items(), key=lambda kv: kv[1][0]):
            if L[2] < hover_min or not self.price_ok(L[1], L[2]): continue
            k = (L[0], day_of(t))
            if hv_cap[k] >= 20: continue
            hv_cap[k] += 1
            p = self.person(who); c = hover_c * self.gap(L, t, gaps)
            book[p][day_of(t)] += c; detail[p]["hovers"] += 1
            if not real: detail[p]["hovers_no_real_read"] += 1; detail[p]["hover_credit_no_real_read"] += c
        for s in kept:
            p = self.person(s["who"]); d = day_of(s["t"])
            if strict and not s["watched"]: detail[p]["dropped"] += 1; continue
            g = self.gap(s["L"], s["t"], gaps)
            if self.cold(s["L"], s["t"], s["who"]): book[p][d] += float(self.pay.get("cold_bonus") or 0); detail[p]["cold"] += 1
            for w in s["wits"]: book[w][d] += wit_c; detail[w]["witnessed"] += 1
            if s["verified"]:
                book[p][d] += g; detail[p]["verified"] += 1
                if s["cross_only"]: detail[p]["verified_cross_world_only"] += 1
            else:
                book[p][d] += self_rate * g; detail[p]["self"] += 1
        return book, detail, kept


def main():
    data_dir, pay_p, items_p, links_p, out_p = sys.argv[1:6]
    pay = json.load(open(pay_p)); items = json.load(open(items_p)).get("items") or []
    links = json.load(open(links_p)) if os.path.exists(links_p) else {}
    gaps = {k: v.get("m") or [] for k, v in (json.load(open(os.path.join(data_dir, "covhours.json"))).get("spots") or {}).items()} if os.path.exists(os.path.join(data_dir, "covhours.json")) else {}
    a = Audit(pay, items, links); a.read(data_dir)
    book, detail, kept = a.count(gaps)
    weeks = collections.defaultdict(lambda: collections.defaultdict(float))
    for p, days in book.items():
        for d, v in days.items():
            dt = datetime.date.fromisoformat(d); weeks[p][(dt - datetime.timedelta(days=dt.weekday())).isoformat()] += v
    json.dump({"days": {p: {d: round(v, 2) for d, v in dd.items()} for p, dd in book.items()},
               "weeks": {p: {w: round(v, 2) for w, v in ww.items()} for p, ww in weeks.items()},
               "detail": {p: dict(c) for p, c in detail.items()},
               "sales": [{"t": s["t"], "who": a.person(s["who"]), "seller": s["L"][0], "item": s["L"][1], "price": s["L"][2], "qty": s["L"][3],
                          "verified": s["verified"], "watched": s["watched"], "wits": s["wits"], "cross_only": s["cross_only"], "world": s["world"],
                          "spot": a.spot_of.get(s["L"])} for s in kept]},
              open(out_p, "w"), separators=(",", ":"))
    print("audit:", len(kept), "sales,", len(book), "people")


if __name__ == "__main__":
    main()

"""The public copy of the exact-stat engine's output, and the schema check readers use.

Nothing calls this yet (inactive). It follows the rule tools/vault.py already sets for the public price summary:
"Listings, sellers, the cheapest ask and deals stay for signed-in members." So the public copy keeps, for each exact
stat value: the basis, the sold estimate, the sales count and sale prices, and the day it was last seen. It drops every
ask, the cheapest ask, how many copies are up now, seller counts and anything else about a current listing.

It is also built only from rows that are past the members' head start: a listing first seen less than HOLD_S ago (and
not seen sold) is left out before pricing, so a held deal's price, count or existence never reaches the public copy.
"""
import datetime
import engine

SCHEMA_PUBLIC = "equipprice.public/1"
HOLD_S = 10 * 60          # assets/board.js: HOLD = 10 * 6e4 (members see deals 10 minutes before everyone else)
READS = {"equipprice": 1, "equipprice.public": 1}   # the major versions this code understands


def read_schema(doc):
    """(family, major, minor) of a document, or ValueError when this reader must not use it. Minor versions only add
    fields, so a reader keeps working on them; a new major version means a field changed meaning and is refused."""
    s = str((doc or {}).get("schema") or "")
    fam, _, ver = s.partition("/")
    parts = ver.split(".")
    if fam not in READS or not parts[0].isdigit(): raise ValueError(f"unknown schema {s!r}")
    major = int(parts[0]); minor = int(parts[1]) if len(parts) > 1 and parts[1].isdigit() else 0
    if major != READS[fam]: raise ValueError(f"{s!r}: this reader understands {fam}/{READS[fam]} only")
    return fam, major, minor


def _day(t):
    return datetime.datetime.fromtimestamp(t, datetime.timezone.utc).strftime("%Y-%m-%d") if t else None


def _value(e):
    o = {"value": e["value"], "basis": e["basis"], "estimate": e["estimate"] if e["basis"] == "sold" else None,
         "sales": e["sales"], "last_seen_day": _day(e.get("last_seen")), "confidence": e.get("confidence", "insufficient evidence")}
    if e["basis"] == "sold": o.update(sold_low=e.get("sold_low"), sold_high=e.get("sold_high"))
    if e["basis"] == "few sales": o["sales_seen"] = list(e.get("sales_seen") or [])
    return o


def public_view(doc):
    read_schema(doc)
    items = {}
    for name, it in (doc.get("items") or {}).items():
        stats = {k: [_value(e) for e in s["values"]] for k, s in (it.get("stats") or {}).items()}
        items[name] = {"kind": it.get("kind"), "stats": stats, "unread": it.get("unread", 0)}
    return {"schema": SCHEMA_PUBLIC, "world": doc.get("world"), "built_day": _day(doc.get("built_at")),
            "window_days": doc.get("window_days"), "rules": doc.get("rules"), "items": items}


def past_hold(rows, now, hold_s=HOLD_S):
    """rows the public may see: every sale, and every listing first seen at least hold_s ago"""
    for r in rows:
        fs = r.get("fs") or r.get("t") or 0
        if r.get("so") or fs <= now - hold_s: yield r


def public_build(rows, itemdb, world, now, window_d=engine.WINDOW_D, registry=None, hold_s=HOLD_S):
    return public_view(engine.build(list(past_hold(rows, now, hold_s)), itemdb, world, now, window_d, registry))

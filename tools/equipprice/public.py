"""The public copy of the exact-stat engine's output, and the schema check readers use.

Nothing calls this yet (inactive). It follows the rule tools/vault.py already sets for the public price summary:
"Listings, sellers, the cheapest ask and deals stay for signed-in members." So the public copy keeps, for each exact
stat value: the basis, the sold estimate, the sales count and sale prices, and the day it was last seen. It drops every
ask, the cheapest ask, how many copies are up now, seller counts and anything else about a current listing.

It is also built only from rows that are past the members' head start: a listing first seen less than HOLD_S ago (and
not seen sold) is left out before pricing, so a held deal's price, count or existence never reaches the public copy.

Version 2 (Cycle 7, reviewer finding J). Version 1 kept each stat value's pooled middle ("9 ATT: 30.5M from 6 sales") and
dropped the exact lines, so a card could not tell that the six sales were two different goods (0 slots left near 20M,
2 slots left near 41M) and showed 30.5M as if it were one exact price. Version 2:
- carries every exact line (items[name].lines): its key (thread 04's variant_key, or the engine's own key in the same
  form), what it is (slots left, condition, priced stats) and its own evidence. Only a line with nothing unknown is
  exact, and only an exact line with enough sales has an estimate;
- keeps the per-stat tables, but each row says whether its sales are one exact line (exact_line) or several / not
  fully read (pooled). A pooled row has NO estimate: the pooled middle is never published, only its sale range, and
  it names the lines (line_keys) whose own prices the reader shows instead;
- tags each item with sv: 2, because a summary row's "ex" field travels without the file's schema line, and a reader
  that does not know version 2 must not use it.
Version 1 readers are refused (a stat row's estimate changed meaning), so nothing silently reads 2 as 1.

Registry required (Cycle 7, thread 02's check after finding J). The card groups copies by thread 04's variant_key from
the registry it loads. A public copy built without the registry has the engine's own shorter keys
("1082000|enhanced|slots_left=0|ATT=9" against "...|ATT=9,MATT=0,ACC=0,CRIT=1"), so the card could not match its
listings to the engine's versions. So the public copy is built only with the registry, and it records the registry's
classifier version, in the file ("registry") and on every item ("rv", because a summary row's "ex" travels alone). The
card uses an item only when rv is the version of the registry it loaded. test_only_without_registry exists for the
offline tests of the engine's own keys; its output has rv null, which the card never uses.
"""
import datetime
import engine

SCHEMA_PUBLIC = "equipprice.public/2"
ITEM_SV = 2                # each public item carries sv: 2 (see above)
HOLD_S = 10 * 60          # assets/board.js: HOLD = 10 * 6e4 (members see deals 10 minutes before everyone else)
READS = {"equipprice": 1, "equipprice.public": 2}   # the major versions this code understands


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


def parse_key(key):
    """'1082000|enhanced|slots_left=2|ATT=9,MATT=0' -> {condition, slots_left (int or None), stats {k: int or None}}.
    '?' (not read) becomes None. None when the key is not in that form."""
    try:
        _, cond, sl, st = str(key).split("|", 3)
        sl = sl.split("=", 1)[1]
        stats = {}
        for kv in filter(None, st.split(",")):
            k, v = kv.split("=", 1)
            stats[k] = None if v == "?" else int(v)
        return {"condition": None if cond == "?" else cond, "slots_left": None if sl == "?" else int(sl), "stats": stats}
    except (ValueError, IndexError):
        return None


def line_is_exact(e):
    """an exact line: the engine calls it exact and nothing in its key is unknown (thread 04, finding J section 2)"""
    k = e.get("key")
    if not k or e.get("comparison") != "exact" or "?" in str(k) or parse_key(k) is None: return False
    # thread 04 (Cycle 7): an item without a game id (id part 0 or empty) can't be told from another id-less item
    return str(k).split("|", 1)[0] not in ("", "0")


def _evidence(e, exact):
    """the public part of one piece of evidence. An estimate only for an exact, sold line."""
    o = {"basis": e["basis"], "estimate": e["estimate"] if e["basis"] == "sold" and exact else None,
         "sales": e["sales"], "last_seen_day": _day(e.get("last_seen")), "last_sale_day": _day(e.get("last_sale")),
         "confidence": e.get("confidence", "insufficient evidence") if exact else "insufficient evidence"}
    if e["basis"] == "sold": o.update(sold_low=e.get("sold_low"), sold_high=e.get("sold_high"))
    if e["basis"] == "few sales": o["sales_seen"] = list(e.get("sales_seen") or [])
    return o


def _line(e):
    exact = line_is_exact(e)
    pk = parse_key(e.get("key")) or {"condition": None, "slots_left": None, "stats": {}}
    o = {"key": e.get("key"), "label": e.get("label"), "exact": exact,
         "comparison": "exact" if exact else "not exact: " + ("slots left, condition or a priced stat was not read" if e.get("key") else "no exact key"),
         "slots_left": pk["slots_left"], "condition": pk["condition"], "stats": pk["stats"]}
    o.update(_evidence(e, exact))
    return o


def _stat_of(line, k, base):
    """this line's value of stat k, or None when the line's identity does not fix it (k is not part of the key)"""
    st = line["stats"]
    if k in st: return st[k]
    # the engine's own key lists only stats that differ from the base, and covers every PRIMARY stat
    if line["key"] and line.get("_engine") and k in engine.PRIMARY: return (base or {}).get(k) or 0
    return None


def _value(e, k, lines, base):
    """one row of the per-stat table (all copies with this value of stat k). It is exact only when every sale in it
    belongs to one exact line whose identity includes this stat; then its estimate IS that line's estimate. Otherwise it
    is pooled: no estimate, the sale range, and the lines to show instead."""
    keys = e.get("sale_line_keys")
    by = {ln["key"]: ln for ln in lines}
    mine = sorted(ln["key"] for ln in lines if _stat_of(ln, k, base) == e["value"])
    one = by.get(keys[0]) if keys is not None and len(keys) == 1 and not e.get("sales_without_line") else None
    exact_line = one["key"] if one and one["exact"] and _stat_of(one, k, base) == e["value"] else None
    pooled = bool(e["sales"]) and exact_line is None
    o = {"value": e["value"], "comparison": "stat only", "sale_lines": e.get("sale_lines", 0), "exact_line": exact_line,
         "pooled": pooled, "line_keys": sorted(set(mine) | set(keys or []))}
    if exact_line:
        o.update(_evidence(e, True)); o["estimate"] = one["estimate"]; o["confidence"] = one["confidence"]
    else:
        o.update(_evidence(e, False))
        if pooled:
            o["why"] = ("its sales are " + str(len(keys)) + " different exact lines" if keys and len(keys) > 1 else
                        "some of its sales were not fully read" if e.get("sales_without_line") or not keys else
                        "its sales are one line that is not exact" if one and not one["exact"] else
                        "this stat is not part of the item's exact identity")
    return o


class RegistryRequired(ValueError):
    pass


def registry_version(doc, test_only_without_registry=False):
    """the classifier version of the registry the engine ran with; refuses a document built without one"""
    rv = ((doc or {}).get("registry") or {}).get("classifier_version") or None
    if rv is None and not test_only_without_registry:
        raise RegistryRequired("the public exact-stat copy needs thread 04's equipment registry (engine --registry); "
                               "without it its version keys don't match the card's")
    return rv


def public_view(doc, test_only_without_registry=False):
    read_schema(doc)
    rv = registry_version(doc, test_only_without_registry)
    items = {}
    for name, it in (doc.get("items") or {}).items():
        engine_keys = it.get("line_source") == "engine"
        lines = []
        for e in it.get("lines") or []:
            ln = _line(e)
            if engine_keys: ln["_engine"] = True
            lines.append(ln)
        base = it.get("base") or {}
        stats = {k: [_value(e, k, lines, base) for e in s["values"]] for k, s in (it.get("stats") or {}).items()}
        for ln in lines: ln.pop("_engine", None)
        items[name] = {"sv": ITEM_SV, "rv": rv, "kind": it.get("kind"), "lines": lines, "stats": stats, "unread": it.get("unread", 0)}
    return {"schema": SCHEMA_PUBLIC, "world": doc.get("world"), "built_day": _day(doc.get("built_at")),
            "registry": {"classifier_version": rv},
            "window_days": doc.get("window_days"), "rules": doc.get("rules"), "items": items}


def past_hold(rows, now, hold_s=HOLD_S):
    """rows the public may see: every sale, and every listing first seen at least hold_s ago"""
    for r in rows:
        fs = r.get("fs") or r.get("t") or 0
        if r.get("so") or fs <= now - hold_s: yield r


def public_build(rows, itemdb, world, now, window_d=engine.WINDOW_D, registry=None, hold_s=HOLD_S, test_only_without_registry=False):
    if registry is None and not test_only_without_registry:
        raise RegistryRequired("public_build needs thread 04's equipment registry (see the module notes)")
    return public_view(engine.build(list(past_hold(rows, now, hold_s)), itemdb, world, now, window_d, registry), test_only_without_registry)

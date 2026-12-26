"""Layer 3: validated game knowledge. One best-supported value per entity and attribute, chosen from layer 2 by
documented rules. Every candidate that was not chosen is kept in `alternatives`; nothing is deleted.

Rules, in order (the first that separates the candidates decides; the rule name is stored with the result):
  1. Only current facts take part; quarantined, superseded and retracted values never do.
  2. 'higher-confidence': a higher confidence class wins (VERIFIED > CORROBORATED > OBSERVED > CALCULATED > ESTIMATED
     > PROVISIONAL > CONFLICTING > OUTDATED > UNKNOWN). A lower-confidence claim never replaces a verified value,
     however new it is.
  3. 'newer-version': between equal classes, the value read from a newer game version wins (a data set counts as
     the patch it is known to include).
  4. 'approval': then approved > approved-exception > approved-internal > pending > research-only.
  5. 'tie-first-read': otherwise the earliest-read fact (stable, so rebuilds give the same answer).
After choosing:
  - if a candidate from a NEWER game version, at least OBSERVED, disagrees with the winner, the result is CONFLICTING
    (rule 'newer-version-disagrees'): a patch may explain it, and a person or better evidence decides. A newer
    claim below OBSERVED (estimated, provisional, reported) is kept as an alternative and shown as disagreeing, but
    does not lower a verified value's class;
  - if two candidates of the winner's version and class disagree and come from independent lineages, CONFLICTING.
The public layer uses `public_fact`: the best candidate from a source cleared for public use. When a private value
outranks it and differs, public_note = 'newer-private-evidence-differs'; when the public value is unknown and private
evidence has one, 'private-evidence-fills-unknown'. No private value is exposed either way. Values are compared after
trimming text and treating element lists as sets (canon()); stored values are never changed.
"""
import json

LIST_ATTRS = {"resist", "weak", "immune", "elem"}


def canon(attr, vj):
    """comparison form of a stored value: surrounding spaces in text ignored, element lists compared as sets.
    Only used to decide whether two values agree; the stored values are never changed."""
    if vj is None: return None
    v = json.loads(vj)
    if isinstance(v, str):
        v = v.strip()
        if attr in LIST_ATTRS: v = sorted(t.strip() for t in v.split(",") if t.strip())
    return json.dumps(v, sort_keys=True)


def same(attr, a, b):
    return canon(attr, a) == canon(attr, b)

RANK = {"VERIFIED": 90, "CORROBORATED": 80, "OBSERVED": 70, "CALCULATED": 60, "ESTIMATED": 40, "PROVISIONAL": 30,
        "CONFLICTING": 20, "OUTDATED": 15, "UNKNOWN": 0}
APPROVAL = {"approved": 5, "approved-exception": 4, "approved-internal": 3, "pending": 2, "research-only": 1}


def _version_key(c):
    """game version -> sortable key: patches by release date; data sets by the patch they include"""
    rel = {v: d for v, d in c.execute("SELECT version, released FROM game_version WHERE kind='patch'")}
    key = {}
    for v, kind, released, covers in c.execute("SELECT version, kind, released, covers_patch FROM game_version"):
        if kind == "patch": key[v] = (released or "")
        else: key[v] = rel.get(covers) or ""
    return key


def build_validated(c):
    c.execute("DELETE FROM validated")
    vkey = _version_key(c)
    src = {s: (a, l, p) for s, a, l, p in c.execute("SELECT source_id, approval, lineage_root, public_ok FROM source")}
    rows = c.execute("SELECT fact_id, entity_id, attr, value_json, source_id, game_version, confidence FROM fact "
                     "WHERE status='current' ORDER BY entity_id, attr, fact_id").fetchall()
    out, stats = [], {"attributes": 0, "single_candidate": 0, "chosen_among_several": 0, "conflicting": 0,
                      "public_differs_from_best": 0, "private_fills_unknown": 0, "private_only": 0}
    i = 0
    while i < len(rows):
        j = i
        while j < len(rows) and rows[j][1:3] == rows[i][1:3]: j += 1
        out.append(_choose(rows[i:j], vkey, src, stats))
        i = j
    c.executemany("INSERT INTO validated VALUES (?,?,?,?,?,?,?,?,?,?,?)", out)
    stats["attributes"] = len(out)
    return stats


def _sort_key(r, vkey, src):
    fid, _e, _a, _v, s, ver, conf = r
    return (-RANK.get(conf, 0), -_num(vkey.get(ver, "")), -APPROVAL.get(src.get(s, ("", "", 0))[0], 0), fid)


def _num(d):
    return int(d.replace("-", "")) if d and d.replace("-", "").isdigit() else 0


def _choose(cands, vkey, src, stats):
    eid, attr = cands[0][1], cands[0][2]
    order = sorted(cands, key=lambda r: _sort_key(r, vkey, src))
    win = order[0]
    rule = "only-candidate"
    if len(order) > 1:
        a, b = order[0], order[1]
        if RANK.get(a[6], 0) != RANK.get(b[6], 0): rule = "higher-confidence"
        elif vkey.get(a[5], "") != vkey.get(b[5], ""): rule = "newer-version"
        elif APPROVAL.get(src.get(a[4], ("",))[0], 0) != APPROVAL.get(src.get(b[4], ("",))[0], 0): rule = "approval"
        else: rule = "tie-first-read"
        stats["chosen_among_several"] += 1
    else:
        stats["single_candidate"] += 1
    conf = win[6]
    wv = _num(vkey.get(win[5], ""))
    differs = [r for r in order[1:] if r[3] is not None and win[3] is not None and not same(attr, r[3], win[3])]
    if any(_num(vkey.get(r[5], "")) > wv and RANK.get(r[6], 0) >= RANK["OBSERVED"] for r in differs):
        conf, rule = "CONFLICTING", "newer-version-disagrees"
    elif any(_num(vkey.get(r[5], "")) == wv and r[6] == win[6] and src.get(r[4], ("", ""))[1] != src.get(win[4], ("", ""))[1] for r in differs):
        conf, rule = "CONFLICTING", "independent-sources-disagree"
    if conf == "CONFLICTING": stats["conflicting"] += 1
    alts = [{"fact": r[0], "v": None if r[3] is None else json.loads(r[3]), "src": r[4], "ver": r[5], "conf": r[6]} for r in order[1:]]
    pub = next((r for r in order if src.get(r[4], ("", "", 0))[2] == 1), None)
    note = None
    if pub is None: stats["private_only"] += 1
    elif pub[0] != win[0] and pub[3] is None and win[3] is not None:
        note = "private-evidence-fills-unknown"; stats["private_fills_unknown"] += 1
    elif pub[0] != win[0] and not same(attr, pub[3], win[3]):
        note = "newer-private-evidence-differs"; stats["public_differs_from_best"] += 1
    return (eid, attr, win[3], conf, win[0], win[4], win[5], rule, json.dumps(alts, sort_keys=True) if alts else None,
            pub[0] if pub else None, note)

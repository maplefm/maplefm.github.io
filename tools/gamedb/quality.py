"""Information quality rules for the game database (directive section 8).

  inherit(confs)          the confidence a calculated value may claim, from its inputs' confidences
  corroboration(c, e, a)  whether current values for one attribute are independently corroborated
  detect_conflicts(c)     record every attribute whose current values disagree (no winner is picked)
  quarantine / release    hold an uncertain change back from the current view, then accept or reject it
  explain(conf)           the player-facing wording for each class

Rules, in words:
1. A calculation is CALCULATED at best. It drops to the weakest input class when any input is ESTIMATED,
   PROVISIONAL, OUTDATED, CONFLICTING or UNKNOWN, in that order of severity. Correct mathematics never upgrades an input.
2. Agreement counts as CORROBORATED only when the agreeing values come from two or more different lineage roots and
   none of those sources is prohibited-lineage or research-only. Ten sites repeating one original claim share one root.
3. When current values disagree, the attribute is CONFLICTING in the current view until a person, or a documented
   rule, resolves it. Precedence is never "whichever looks best". The documented rules are, in order:
   a newer version beats an older one only if its source is approved; an approved source beats a pending,
   research-only or prohibited-lineage one; otherwise the conflict stays open.
4. A quarantined fact is stored but not current. Pages and calculators read the last accepted value until release.
"""
import json, time

ORDER = ["UNKNOWN", "CONFLICTING", "OUTDATED", "PROVISIONAL", "ESTIMATED", "CALCULATED", "OBSERVED", "CORROBORATED", "VERIFIED"]
SEVERITY = ["UNKNOWN", "CONFLICTING", "OUTDATED", "PROVISIONAL", "ESTIMATED"]   # most to least severe
TRUSTED_APPROVAL = {"approved", "approved-exception"}

PLAYER_TEXT = {
    "VERIFIED": "From the game's data or Nexon's notes for the version shown.",
    "OBSERVED": "Measured in game by players; real but based on a sample.",
    "CORROBORATED": "Two independent sources agree.",
    "CALCULATED": "Worked out by Club FM from the figures shown; only as good as those figures.",
    "ESTIMATED": "An estimate using the assumptions shown; treat as a rough guide.",
    "PROVISIONAL": "Not confirmed yet. Shown because it is the best information available; may change.",
    "CONFLICTING": "Sources disagree. Both figures are shown until one is confirmed.",
    "OUTDATED": "From before a recent game update that may have changed it.",
    "UNKNOWN": "Not known yet. Club FM does not guess this number.",
}


def inherit(confs):
    """the class a value calculated from these inputs may carry"""
    confs = list(confs)
    if not confs: return "UNKNOWN"
    for s in SEVERITY:
        if s in confs: return s
    return "CALCULATED"


def explain(conf):
    return PLAYER_TEXT[conf]


def _approval(c, src):
    r = c.execute("SELECT approval, lineage_root FROM source WHERE source_id=?", (src,)).fetchone()
    return r if r else ("pending", src)


def corroboration(c, eid, attr):
    """{'value': v, 'roots': [...], 'corroborated': bool} for the current values of one attribute"""
    rows = c.execute("SELECT value_json, source_id FROM fact WHERE entity_id=? AND attr=? AND status='current'", (eid, attr)).fetchall()
    by_val = {}
    for vj, src in rows:
        appr, root = _approval(c, src)
        by_val.setdefault(vj, []).append((root, appr))
    out = []
    for vj, lst in by_val.items():
        roots = sorted({r for r, a in lst if a in TRUSTED_APPROVAL})
        out.append({"value": None if vj is None else json.loads(vj), "roots": roots,
                    "all_roots": sorted({r for r, _ in lst}), "corroborated": len(roots) >= 2 and len(by_val) == 1})
    return out


def _rank_src(c, src, ver):
    appr, _ = _approval(c, src)
    d = c.execute("SELECT COALESCE(released, '') FROM game_version WHERE version=?", (ver,)).fetchone()
    return (appr in TRUSTED_APPROVAL, d[0] if d else "")


def detect_conflicts(c, now=None, impact=None):
    """Open a conflict for every entity/attribute with two or more different current values, unless a documented
    rule settles it. Returns (opened, settled)."""
    now = now or time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime())
    opened = settled = 0
    groups = c.execute("SELECT entity_id, attr FROM fact WHERE status='current' GROUP BY entity_id, attr "
                       "HAVING COUNT(DISTINCT COALESCE(value_json,'null')) > 1").fetchall()
    for eid, attr in groups:
        rows = c.execute("SELECT fact_id, value_json, source_id, game_version FROM fact WHERE entity_id=? AND attr=? AND status='current'",
                         (eid, attr)).fetchall()
        ranked = sorted(rows, key=lambda r: _rank_src(c, r[2], r[3]), reverse=True)
        top, second = _rank_src(c, ranked[0][2], ranked[0][3]), _rank_src(c, ranked[1][2], ranked[1][3])
        if top[0] and (not second[0] or (top[1] and second[1] and top[1] > second[1])):
            # rule 3: an approved source wins over an unapproved one, or a newer approved version over an older one
            for r in ranked[1:]:
                c.execute("UPDATE fact SET status='superseded', superseded_by=? WHERE fact_id=?", (ranked[0][0], r[0]))
            settled += 1
            continue
        if c.execute("SELECT 1 FROM conflict WHERE entity_id=? AND attr=? AND status='open'", (eid, attr)).fetchone(): continue
        roots = {_approval(c, r[2])[1] for r in rows}
        c.execute("INSERT INTO conflict (entity_id,attr,fact_ids,values_json,independent,impact,status,detected_at) VALUES (?,?,?,?,?,?,?,?)",
                  (eid, attr, json.dumps([r[0] for r in rows]), json.dumps([None if r[1] is None else json.loads(r[1]) for r in rows]),
                   1 if len(roots) > 1 else 0, json.dumps(impact(eid, attr)) if impact else None, "open", now))
        opened += 1
    return opened, settled


def quarantine(c, fact_id, reason, patch=None, now=None):
    now = now or time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime())
    c.execute("UPDATE fact SET status='quarantined' WHERE fact_id=?", (fact_id,))
    return c.execute("INSERT INTO quarantine (fact_id, reason, patch, created_at) VALUES (?,?,?,?)", (fact_id, reason, patch, now)).lastrowid


def release(c, q_id, decision, now=None):
    """decision 'accepted': the fact becomes current and supersedes the value it replaces; 'rejected': retracted"""
    now = now or time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime())
    fid, = c.execute("SELECT fact_id FROM quarantine WHERE q_id=?", (q_id,)).fetchone()
    if decision == "accepted":
        eid, attr = c.execute("SELECT entity_id, attr FROM fact WHERE fact_id=?", (fid,)).fetchone()
        # only the value this one replaces (same game-data family); other sources' values stay current beside it and
        # layer 3 (validate.py) chooses between them
        src, = c.execute("SELECT source_id FROM fact WHERE fact_id=?", (fid,)).fetchone()
        fam = ("io-mcw", "world-derived") if src in ("io-mcw", "world-derived") else (src,)
        for (old,) in c.execute(f"SELECT fact_id FROM fact WHERE entity_id=? AND attr=? AND status='current' AND source_id IN ({','.join('?' * len(fam))})",
                                (eid, attr) + fam).fetchall():
            c.execute("UPDATE fact SET status='superseded', superseded_by=? WHERE fact_id=?", (fid, old))
            c.execute("UPDATE fact SET supersedes=? WHERE fact_id=?", (old, fid))
        c.execute("UPDATE fact SET status='current' WHERE fact_id=?", (fid,))
    elif decision == "rejected":
        c.execute("UPDATE fact SET status='retracted' WHERE fact_id=?", (fid,))
    else:
        raise ValueError(decision)
    c.execute("UPDATE quarantine SET released_at=?, decision=? WHERE q_id=?", (now, decision, q_id))

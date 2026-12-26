"""The six questions the database must answer about any value (Cycle 4, section 11):

  current      What is the current value?                   validated (layer 3) choice, its confidence and rule
  public       What does the public site show?               the public candidate, and whether it is under review
  previous     What was the previous value?                  the newest earlier value that differs
  changes      When did it change?                           every distinct value in version order, with dates
  evidence     What evidence supports it?                    source, lineage, observation (file, hash, storage)
  disagrees    What still disagrees?                         current candidates that differ, and open conflicts
  dependents   Which website features depend on it?          deps.affected for a change to this value

  python3 history.py --db out/gamedb.sqlite mob:800028 exp
  python3 history.py --db out/gamedb.sqlite mob:800028          (every attribute)

Read-only. Private values appear in the answer because this is an internal research tool; the public export never
contains this report.
"""
import argparse, json, sqlite3
import deps, validate


def _src(c):
    return {s: {"name": n, "approval": a, "lineage": l, "public_ok": bool(p)} for s, n, a, l, p in
            c.execute("SELECT source_id, name, approval, lineage_root, public_ok FROM source")}


def ask(c, entity, attr):
    S = _src(c)
    vkey = validate._version_key(c)
    v = c.execute("SELECT value_json, confidence, chosen_fact, source_id, game_version, rule, public_fact, public_note "
                  "FROM validated WHERE entity_id=? AND attr=?", (entity, attr)).fetchone()
    facts = c.execute("SELECT fact_id, value_json, source_id, game_version, acquired_at, confidence, method, status, supersedes, "
                      "superseded_by, evidence_id, note FROM fact WHERE entity_id=? AND attr=? ORDER BY fact_id", (entity, attr)).fetchall()
    if not facts: return {"entity": entity, "attr": attr, "found": False}
    F = {f[0]: f for f in facts}
    J = lambda x: None if x is None else json.loads(x)
    ans = {"entity": entity, "name": (c.execute("SELECT name FROM entity WHERE entity_id=?", (entity,)).fetchone() or [None])[0],
           "attr": attr, "found": True}
    if v:
        ans["current"] = {"value": J(v[0]), "confidence": v[1], "source": v[3], "version": v[4], "rule": v[5], "fact": v[2]}
        pf = F.get(v[6])
        ans["public"] = None if pf is None else {"value": J(pf[1]), "source": pf[2], "version": pf[3], "under_review": v[7] is not None,
                                                 "review_reason": v[7]}
    # timeline: distinct values in version order (ties by fact id), any status
    order = sorted(facts, key=lambda f: (validate._num(vkey.get(f[3], "")), f[0]))
    changes, last = [], object()
    for f in order:
        cv = validate.canon(attr, f[1])
        if cv != last:
            changes.append({"value": J(f[1]), "version": f[3], "version_date": vkey.get(f[3]) or None, "source": f[2],
                            "status": f[7], "fact": f[0]})
            last = cv
    ans["changes"] = changes
    cur = ans.get("current")
    prev = None
    if cur:
        cur_key = validate.canon(attr, json.dumps(cur["value"]))
        cvk = validate._num(vkey.get(cur["version"], ""))
        earlier = [x for x in changes if validate.canon(attr, json.dumps(x["value"])) != cur_key
                   and validate._num(x["version_date"] or "") <= cvk]
        prev = earlier[-1] if earlier else None
    ans["previous"] = prev
    ev = []
    for fid in ([cur["fact"]] if cur else []) :
        f = F[fid]
        o = c.execute("SELECT locator, sha256, acquired_at, method, storage, usage FROM observation WHERE obs_id=?", (f[10],)).fetchone() if f[10] else None
        ev.append({"fact": fid, "source": f[2], "source_name": S.get(f[2], {}).get("name"), "lineage": S.get(f[2], {}).get("lineage"),
                   "approval": S.get(f[2], {}).get("approval"), "acquired_at": f[4], "method": f[6], "note": f[11],
                   "observation": None if not o else dict(zip(("locator", "sha256", "acquired_at", "method", "storage", "usage"), o))})
    ans["evidence"] = ev
    dis = []
    if cur:
        for f in facts:
            if f[7] != "current" or f[0] == cur["fact"] or f[1] is None: continue
            if not validate.same(attr, f[1], json.dumps(cur["value"])):
                dis.append({"value": J(f[1]), "source": f[2], "version": f[3], "confidence": f[5],
                            "independent_lineage": S.get(f[2], {}).get("lineage") != S.get(cur["source"], {}).get("lineage")})
    ans["disagrees"] = dis
    ans["open_conflicts"] = [{"conflict": i, "values": J(vj), "independent": bool(ind)} for i, vj, ind in
                             c.execute("SELECT conflict_id, values_json, independent FROM conflict WHERE entity_id=? AND attr=? AND status='open'",
                                       (entity, attr))]
    ans["dependents"] = sorted(deps.affected(c, c, [{"kind": "fact", "entity": entity, "attr": attr}]))
    return ans


def attrs(c, entity):
    return [a for (a,) in c.execute("SELECT DISTINCT attr FROM fact WHERE entity_id=? ORDER BY attr", (entity,))]


if __name__ == "__main__":
    p = argparse.ArgumentParser()
    p.add_argument("--db", required=True); p.add_argument("entity"); p.add_argument("attr", nargs="?")
    a = p.parse_args()
    c = sqlite3.connect(a.db)
    out = [ask(c, a.entity, x) for x in ([a.attr] if a.attr else attrs(c, a.entity))]
    print(json.dumps(out if len(out) > 1 else out[0], indent=1, ensure_ascii=False))

#!/usr/bin/env python3
"""Patch intelligence pipeline (directive section 6). INACTIVE: no workflow runs it, it sends nothing and it never
touches the site's published files. It extends tools/gamefiles.py, the existing read-only availability monitor:
gamefiles.py says WHEN a new maplestory.io data set appears; this pipeline says WHAT changed and what it affects.

  python3 patchpipe.py run --db gamedb.sqlite --prev DATASET_DIR --new DATASET_DIR --work WORK_DIR
                           [--notes gamepatch.json] [--gamefiles gamefiles.json]
  python3 patchpipe.py status --work WORK_DIR
  python3 patchpipe.py rollback --work WORK_DIR

Stages (each writes into WORK_DIR/runs/<run id>/):
   1 detect      versions known from patch notes vs data sets published (gamefiles.json); "announced, data not yet
                 published" is a normal state that ends the run early with nothing changed
   2 validate    the new data set must be complete, keep its control records, not lose more than MAX_REMOVED of any
                 type, and not change shape (field types, unknown fields) beyond limits; otherwise STOP: the last
                 verified good version stays current. A failed extraction can never read as thousands of deletions.
   3 diff        added, removed, modified (per attribute, numeric deltas), renamed (same id, new name), id changes
                 (same name and the same facts under a new id), unsupported fields
   4 classify    safe (applied) vs uncertain (quarantined): removals, renames, id changes, and changes to things
                 the patch notes do not mention are quarantined for a person
   5 stage       applied to a COPY of the database: new facts supersede old ones (history kept); quarantined facts
                 are stored but not current
   6 impact      deps.affected() on the change list: every site output that may change
   7 recompute   staging outputs recomputed for the affected set only (incremental), checked against invariants
   8 report      summary.md (people) and manifest.json (machines); the staged database becomes the candidate
   9 promote     only a person (or a later approved workflow) promotes a candidate; last_good keeps the previous
                 database file so rollback is a file swap

Exit codes: 0 done (or nothing to do), 2 stopped by validation (nothing changed), 4 bad arguments.
"""
import argparse, json, os, re, shutil, sqlite3, sys, time
from collections import Counter, defaultdict

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
import deps, quality, extract_io  # noqa: E402

MAX_REMOVED = 0.02        # more than 2% of one type gone at once = suspect extraction, not a patch
MAX_REMOVED_ABS = 25      # ... or more than 25 records of one type
MAX_SHAPE_CHANGE = 0.05   # more than 5% of records with a field whose JSON type changed = provider structure change
CONTROLS = {"item": "Pan Lid", "mob": "Snail", "map": "Henesys"}   # exist in every Classic World data set
REQUIRED = {"item": ("name", "category"), "mob": ("name", "lv", "hp", "exp"), "map": ("name",), "skill": ("name",), "quest": ("name",)}


def now():
    return time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime())


# ------------------------------------------------------------------ 1 detect
def detect(notes_path, gamefiles_path, new_manifest):
    """what is announced and what is published. Returns {'announced': [...], 'published': [...], 'state': ...}"""
    announced = []
    if notes_path and os.path.exists(notes_path):
        announced = [p["version"] for p in json.load(open(notes_path, encoding="utf-8")).get("patches", [])]
    published = []
    if gamefiles_path and os.path.exists(gamefiles_path):
        lg = (json.load(open(gamefiles_path, encoding="utf-8")).get("last_good") or {}).get("obs") or {}
        published = lg.get("versions") or []
    state = "data-published" if new_manifest else "announced-awaiting-data"
    return {"announced": announced, "published_datasets": published, "state": state}


# ------------------------------------------------------------------ 2 validate
def _jtype(v):
    return type(v).__name__ if not isinstance(v, bool) else "bool"


def validate(prev_man, prev, new_man, new):
    problems, warnings = [], []
    if not new_man.get("complete"): problems.append(f"data set marked incomplete ({new_man.get('n_errors')} fetch errors)")
    pc, nc = Counter(r["type"] for r in prev), Counter(r["type"] for r in new)
    for t, n0 in pc.items():
        gone = n0 - nc.get(t, 0)
        if gone > 0 and (gone / n0 > MAX_REMOVED or gone > MAX_REMOVED_ABS):
            problems.append(f"{t}: {gone} of {n0} records missing ({gone / n0:.0%}); treated as a failed extraction, not a patch")
    names = defaultdict(set)
    for r in new: names[r["type"]].add(r["name"])
    for t, n in CONTROLS.items():
        if pc.get(t) and n not in names[t]: problems.append(f"control record {t} '{n}' missing")
    bad = [r["id"] for r in new if any(k not in r.get("f", {}) for k in REQUIRED.get(r["type"], ()))]
    if bad: problems.append(f"{len(bad)} records lack required fields (e.g. {bad[:3]})")
    pmap = {r["id"]: r for r in prev}
    shape = Counter()
    for r in new:
        o = pmap.get(r["id"])
        if not o: continue
        for k, v in r["f"].items():
            if k in o["f"] and v is not None and o["f"][k] is not None and _jtype(v) != _jtype(o["f"][k]): shape[r["type"]] += 1; break
    for t, n in shape.items():
        if n / max(1, nc[t]) > MAX_SHAPE_CHANGE: problems.append(f"{t}: {n} records changed field types; provider structure changed")
        elif n: warnings.append(f"{t}: {n} records changed field types")
    if new_man.get("unsupported"): warnings.append(f"fields the adapter does not read: {sorted(new_man['unsupported'])[:10]}")
    return problems, warnings


# ------------------------------------------------------------------ 3 diff
def diff(prev, new):
    P, N = {r["id"]: r for r in prev}, {r["id"]: r for r in new}
    added = [i for i in N if i not in P]
    removed = [i for i in P if i not in N]
    modified, renamed = [], []
    for i in N:
        if i not in P: continue
        o, n = P[i], N[i]
        if o["name"] != n["name"]: renamed.append({"id": i, "from": o["name"], "to": n["name"]})
        for k in sorted(set(o["f"]) | set(n["f"])):
            a, b = o["f"].get(k), n["f"].get(k)
            if a != b:
                ch = {"id": i, "attr": k, "from": a, "to": b}
                if isinstance(a, (int, float)) and isinstance(b, (int, float)) and not isinstance(a, bool): ch["delta"] = b - a
                modified.append(ch)
        oe = {(e[0], e[1]) for e in o.get("e", [])}; ne = {(e[0], e[1]) for e in n.get("e", [])}
        for t, d in sorted(ne - oe): modified.append({"id": i, "edge": t, "dst": d, "op": "add"})
        for t, d in sorted(oe - ne): modified.append({"id": i, "edge": t, "dst": d, "op": "remove"})
    # id changes: a removed and an added record with the same type, name and at least 90% of the same facts
    id_changes = []
    by_name = defaultdict(list)
    for i in added: by_name[(N[i]["type"], N[i]["name"])].append(i)
    for i in list(removed):
        cands = by_name.get((P[i]["type"], P[i]["name"])) or []
        for j in cands:
            fo, fn = P[i]["f"], N[j]["f"]
            keys = set(fo) | set(fn)
            same = sum(1 for k in keys if fo.get(k) == fn.get(k) or k == "name")
            if keys and same / len(keys) >= 0.9:
                id_changes.append({"from": i, "to": j, "name": P[i]["name"]})
                removed.remove(i); added.remove(j); cands.remove(j)
                break
    return {"added": sorted(added), "removed": sorted(removed), "modified": modified, "renamed": renamed, "id_changes": id_changes}


# ------------------------------------------------------------------ 4 classify
NOTES_SKIP = ("version", "date", "source")   # not content: "9.9.9", "2026-12-30" and a news URL hold digits of their own
MIN_ID_DIGITS = 5                             # shorter ids (some monsters use 1 to 3 digits) also look like levels, HP or counts


def announced_names(notes_path, version):
    """text of this version's patch entry that can mention records (everything except its version, date and source)"""
    if not notes_path or not os.path.exists(notes_path): return None
    for p in json.load(open(notes_path, encoding="utf-8")).get("patches", []):
        if p["version"] == version:
            return json.dumps({k: v for k, v in p.items() if k not in NOTES_SKIP}, ensure_ascii=False)
    return ""


def notes_mention(notes_text, r):
    """a record is mentioned when its name appears, or its game id appears as a whole number of at least
    MIN_ID_DIGITS digits (so id 9 is not found in "lv 9" and 1002000 is not found inside 11002000)"""
    if not notes_text or not r: return False
    if r.get("name") and r["name"] in notes_text: return True
    gid = str(r.get("game_id") or "")
    return len(gid) >= MIN_ID_DIGITS and re.search(r"(?<![0-9.])" + re.escape(gid) + r"(?![0-9])", notes_text) is not None


def classify(d, N, P, notes_text):
    safe, held = [], []

    def mentioned(i):
        return notes_mention(notes_text, N.get(i) or P.get(i))

    for i in d["added"]: safe.append({"what": "added", "id": i, "why": "new record with its required fields"})
    for i in d["removed"]: held.append({"what": "removed", "id": i, "why": "removals are confirmed by a person"})
    for r in d["renamed"]: held.append({"what": "renamed", **r, "why": "renames are confirmed by a person"})
    for r in d["id_changes"]: held.append({"what": "id_changed", **r, "why": "id changes are confirmed by a person"})
    for m in d["modified"]:
        if "edge" in m:
            (safe if m["op"] == "add" else held).append({"what": "edge_" + m["op"], **m,
                                                         "why": "new link" if m["op"] == "add" else "removed link: confirmed by a person"})
        elif m["attr"] == "name":
            continue   # handled as a rename
        elif mentioned(m["id"]):
            safe.append({"what": "changed", **m, "why": "the patch notes mention this record"})
        else:
            held.append({"what": "changed", **m, "why": "not mentioned in the patch notes"})
    return safe, held


# ------------------------------------------------------------------ 5 stage
def stage(dbpath, staged, d, safe, held, N, man, acq):
    shutil.copy(dbpath, staged)
    c = sqlite3.connect(staged)
    ver = man["dataset"]
    if not c.execute("SELECT 1 FROM game_version WHERE version=?", (ver,)).fetchone():
        c.execute("INSERT INTO game_version VALUES (?,?,?,?,?)", (ver, "dataset", man.get("fetched_at", "")[:10] or None, None, "new data set"))
    changes = []

    def put(eid, attr, value, status):
        cur = c.execute("SELECT fact_id FROM fact WHERE entity_id=? AND attr=? AND status='current' AND source_id IN ('io-mcw','world-derived')",
                        (eid, attr)).fetchone()
        fid = c.execute("INSERT INTO fact (entity_id,attr,value_json,source_id,game_version,acquired_at,verified_at,confidence,method,status,supersedes,version_status) "
                        "VALUES (?,?,?,?,?,?,?,?,?,?,?,?)",
                        (eid, attr, None if value is None else json.dumps(value, sort_keys=True), "io-mcw", ver, acq, acq,
                         "VERIFIED" if value is not None else "UNKNOWN", "read-game-data", "current", cur[0] if cur else None, "current-version")).lastrowid
        if status == "current":
            if cur: c.execute("UPDATE fact SET status='superseded', superseded_by=? WHERE fact_id=?", (fid, cur[0]))
        else:
            quality.quarantine(c, fid, status, ver, acq)
        return fid

    for s in safe:
        if s["what"] == "added":
            r = N[s["id"]]
            c.execute("INSERT OR IGNORE INTO entity (entity_id,type,game_id,name,status,first_seen) VALUES (?,?,?,?,?,?)",
                      (r["id"], r["type"], r["game_id"], r["name"], "current", ver))
            for k, v in r["f"].items(): put(r["id"], k, v, "current")
            for t, dst, p in r.get("e", []):
                if c.execute("SELECT 1 FROM entity WHERE entity_id=?", (dst,)).fetchone():
                    changes += link(c, t, r["id"], dst, p, ver, acq)
            changes.append({"kind": "entity", "entity": r["id"]})
        elif s["what"] == "changed":
            put(s["id"], s["attr"], s["to"], "current")
            changes.append({"kind": "fact", "entity": s["id"], "attr": s["attr"]})
        elif s["what"] == "edge_add":
            if c.execute("SELECT 1 FROM entity WHERE entity_id=?", (s["dst"],)).fetchone():
                changes += link(c, s["edge"], s["id"], s["dst"], {}, ver, acq)
    for h in held:
        if h["what"] == "changed": put(h["id"], h["attr"], h["to"], h["why"])
        else:
            c.execute("INSERT INTO quarantine (reason, patch, created_at) VALUES (?,?,?)",
                      (json.dumps({k: h[k] for k in h if k != "why"}) + " :: " + h["why"], ver, acq))
    c.commit()
    return c, changes


def _edge(t, src, dst):
    """a data-set edge as the database stores it: a map's spawn point becomes mob -spawns_on-> map"""
    return ("spawns_on", dst, src) if t == "spawn_point" else (t, src, dst)


def link(c, t, src, dst, p, ver, acq):
    t, s, d = _edge(t, src, dst)
    row = c.execute("SELECT rel_id, props_json FROM relation WHERE type=? AND src=? AND dst=? AND status='current'", (t, s, d)).fetchone()
    if t == "spawns_on" and row:
        pj = json.loads(row[1] or "{}"); pj["count"] = (pj.get("count") or 0) + 1
        c.execute("UPDATE relation SET props_json=? WHERE rel_id=?", (json.dumps(pj), row[0]))
    else:
        c.execute("INSERT INTO relation (type,src,dst,props_json,source_id,game_version,acquired_at,confidence) VALUES (?,?,?,?,?,?,?,?)",
                  (t, s, d, json.dumps({"count": 1} if t == "spawns_on" else p), "io-mcw", ver, acq, "VERIFIED"))
    return [{"kind": "edge", "edge": t, "src": s, "dst": d}]


def apply_held(c, h, N, ver, acq):
    """what accepting one held change does; returns the change list for impact analysis"""
    if h["what"] == "changed":
        q = c.execute("SELECT q.q_id FROM quarantine q JOIN fact f ON f.fact_id=q.fact_id WHERE f.entity_id=? AND f.attr=? AND q.decision IS NULL",
                      (h["id"], h["attr"])).fetchone()
        quality.release(c, q[0], "accepted", acq)
        return [{"kind": "fact", "entity": h["id"], "attr": h["attr"]}]
    if h["what"] == "removed":
        c.execute("UPDATE entity SET status='removed' WHERE entity_id=?", (h["id"],))
        out = [{"kind": "edge", "edge": t, "src": s, "dst": d} for t, s, d in
               c.execute("SELECT type, src, dst FROM relation WHERE (src=? OR dst=?) AND status='current'", (h["id"], h["id"])).fetchall()]
        c.execute("UPDATE relation SET status='removed' WHERE (src=? OR dst=?) AND status='current'", (h["id"], h["id"]))
        return out + [{"kind": "entity", "entity": h["id"]}]
    if h["what"] == "renamed":
        c.execute("UPDATE entity SET name=? WHERE entity_id=?", (h["to"], h["id"]))
        cur = c.execute("SELECT fact_id FROM fact WHERE entity_id=? AND attr='name' AND status='current'", (h["id"],)).fetchone()
        fid = c.execute("INSERT INTO fact (entity_id,attr,value_json,source_id,game_version,acquired_at,verified_at,confidence,method,status,supersedes,version_status) "
                        "VALUES (?,?,?,?,?,?,?,?,?,?,?,?)", (h["id"], "name", json.dumps(h["to"]), "io-mcw", ver, acq, acq, "VERIFIED",
                                                            "read-game-data", "current", cur[0] if cur else None, "current-version")).lastrowid
        if cur: c.execute("UPDATE fact SET status='superseded', superseded_by=? WHERE fact_id=?", (fid, cur[0]))
        return [{"kind": "fact", "entity": h["id"], "attr": "name"}]
    if h["what"] == "id_changed":
        old, new = h["from"], h["to"]
        r = N[new]
        c.execute("INSERT OR IGNORE INTO entity (entity_id,type,game_id,name,status,first_seen,notes) VALUES (?,?,?,?,?,?,?)",
                  (new, r["type"], r["game_id"], r["name"], "current", ver, f"was {old}"))
        c.execute("UPDATE entity SET status='removed', notes=? WHERE entity_id=?", (f"id changed to {new}", old))
        out = [{"kind": "entity", "entity": old}, {"kind": "entity", "entity": new}]
        for (fid,) in c.execute("SELECT fact_id FROM fact WHERE entity_id=? AND status='current'", (old,)).fetchall():
            c.execute("UPDATE fact SET entity_id=? WHERE fact_id=?", (new, fid))   # same facts, new id (history: entity notes)
        for rid, t, s, d in c.execute("SELECT rel_id, type, src, dst FROM relation WHERE (src=? OR dst=?) AND status='current'", (old, old)).fetchall():
            c.execute("UPDATE relation SET src=?, dst=? WHERE rel_id=?", (new if s == old else s, new if d == old else d, rid))
            out.append({"kind": "edge", "edge": t, "src": new if s == old else s, "dst": new if d == old else d})
        return out
    if h["what"] == "edge_remove":
        t, s, d = _edge(h["edge"], h["id"], h["dst"])
        c.execute("UPDATE relation SET status='removed' WHERE type=? AND src=? AND dst=? AND status='current'", (t, s, d))
        return [{"kind": "edge", "edge": t, "src": s, "dst": d}]
    raise ValueError(h["what"])


# ------------------------------------------------------------------ 7 invariants on the staged database
def invariants(c):
    bad = []
    n = c.execute("SELECT COUNT(*) FROM fact WHERE value_json IS NULL AND confidence != 'UNKNOWN'").fetchone()[0]
    if n: bad.append(f"{n} null values not marked UNKNOWN")
    n = c.execute("SELECT COUNT(*) FROM (SELECT entity_id, attr FROM fact WHERE status='current' AND source_id='io-mcw' "
                  "GROUP BY entity_id, attr HAVING COUNT(*) > 1)").fetchone()[0]
    if n: bad.append(f"{n} attributes with two current game-data values")
    n = c.execute("SELECT COUNT(*) FROM relation r WHERE NOT EXISTS (SELECT 1 FROM entity e WHERE e.entity_id = r.dst)").fetchone()[0]
    if n: bad.append(f"{n} links to missing records")
    v = deps.View(c)
    if deps.potion_cost(v) is None: bad.append("no potion price: every profit figure would break")
    r = deps.reach(v)
    towns = [e for e in v.of("map") if v.f.get(e, {}).get("town")]
    lost = [e for e in towns if e not in r]
    if len(lost) > len(towns) // 2: bad.append(f"{len(lost)} of {len(towns)} towns unreachable")
    return bad


# ------------------------------------------------------------------ run
def run(a):
    work = a.work; os.makedirs(work, exist_ok=True)
    statep = os.path.join(work, "state.json")
    st = json.load(open(statep)) if os.path.exists(statep) else {"last_good": None, "candidate": None, "runs": []}
    if st.get("last_good") is None:
        lg = os.path.join(work, "last_good.sqlite"); shutil.copy(a.db, lg); st["last_good"] = {"db": lg, "since": now(), "dataset": None}
    rid = time.strftime("%Y%m%dT%H%M%SZ", time.gmtime()) + "-" + (os.path.basename(a.new.rstrip("/")) if a.new else "none")
    rd = os.path.join(work, "runs", rid); os.makedirs(rd, exist_ok=True)
    rec = {"run": rid, "started": now(), "stages": {}}
    pman, prev = extract_io.read(a.prev)
    nman, new = extract_io.read(a.new) if a.new and os.path.exists(os.path.join(a.new, "manifest.json")) else (None, None)
    rec["stages"]["detect"] = det = detect(a.notes, a.gamefiles, nman)
    if not nman:
        rec["result"] = "awaiting-data"; rec["finished"] = now()
        _finish(st, statep, rd, rec, summary=f"# Patch check {rid}\n\nPatch notes list {det['announced'][-1:] or 'nothing new'}; no new game data set is published yet. Nothing changed. The last verified version stays current.\n")
        return 0
    problems, warnings = validate(pman, prev, nman, new)
    rec["stages"]["validate"] = {"problems": problems, "warnings": warnings}
    if problems:
        rec["result"] = "stopped-validation"; rec["finished"] = now()
        _finish(st, statep, rd, rec, summary=f"# Patch check {rid}: STOPPED\n\nThe new data set ({nman['dataset']}) failed validation, so nothing was applied and the last verified version stays current.\n\n" + "\n".join("- " + p for p in problems) + "\n")
        return 2
    d = diff(prev, new)
    rec["stages"]["diff"] = {k: len(v) for k, v in d.items()}
    N, P = {r["id"]: r for r in new}, {r["id"]: r for r in prev}
    notes_text = announced_names(a.notes, a.version) if a.version else None
    safe, held = classify(d, N, P, notes_text)
    rec["stages"]["classify"] = {"safe": len(safe), "quarantined": len(held)}
    staged = os.path.join(rd, "staged.sqlite")
    c, changes = stage(a.db, staged, d, safe, held, N, nman, nman.get("fetched_at") or now())
    c0 = sqlite3.connect(a.db)
    t0 = time.time(); predicted = deps.affected(c0, c, changes); t_pred = time.time() - t0
    old_out = deps.outputs(c0)
    t0 = time.time(); inc = deps.incremental(c, old_out, predicted); t_inc = time.time() - t0
    bad = invariants(c)
    rec["stages"]["impact"] = {"changes": len(changes), "affected_outputs": len(predicted), "of_outputs": len(old_out),
                               "by_kind": dict(Counter(k.split(":")[0] for k in predicted)), "predict_s": round(t_pred, 3)}
    rec["stages"]["recompute"] = {"invariant_failures": bad, "seconds": round(t_inc, 2)}
    manifest = {"schema": "gamedb.patch-manifest/1", "run": rid, "dataset_from": pman["dataset"], "dataset_to": nman["dataset"],
                "patch_version": a.version, "detect": det, "validation": {"problems": problems, "warnings": warnings},
                "applied": safe, "quarantined": held, "affected_outputs": sorted(predicted),
                "invariant_failures": bad, "candidate_db": staged, "promoted": False}
    json.dump(manifest, open(os.path.join(rd, "manifest.json"), "w"), indent=1, sort_keys=True, default=str)
    rec["result"] = "candidate-ready" if not bad else "candidate-failed-invariants"
    if not bad: st["candidate"] = {"db": staged, "run": rid, "dataset": nman["dataset"]}
    rec["finished"] = now()
    _finish(st, statep, rd, rec, summary=summary_md(rid, pman, nman, d, safe, held, predicted, bad, warnings, a.version))
    return 0


def summary_md(rid, pman, nman, d, safe, held, predicted, bad, warnings, ver):
    L = [f"# Patch check {rid}", "", f"Game data {pman['dataset']} -> {nman['dataset']}" + (f" (patch {ver})" if ver else ""), ""]
    L.append(f"- Applied to the staged copy: {len(safe)} changes. Held for a person: {len(held)}.")
    L.append(f"- New records: {len(d['added'])}. Missing records: {len(d['removed'])}. Renamed: {len(d['renamed'])}. New ids for existing names: {len(d['id_changes'])}.")
    L.append(f"- Site outputs that may change: {len(predicted)} ({', '.join(f'{k} {v}' for k, v in sorted(Counter(p.split(':')[0] for p in predicted).items()))}).")
    L.append("- Checks on the staged copy: " + ("all passed." if not bad else "FAILED: " + "; ".join(bad)))
    if warnings: L.append("- Warnings: " + "; ".join(warnings))
    L += ["", "## Held for a person", ""]
    for h in held[:40]:
        L.append(f"- {h['what']}: {h.get('id') or h.get('from')} {h.get('attr', '')} {h.get('from', '') if h['what'] == 'changed' else ''}"
                 f"{' -> ' + json.dumps(h.get('to')) if h['what'] in ('changed', 'renamed', 'id_changed') else ''} ({h['why']})")
    if len(held) > 40: L.append(f"- ... and {len(held) - 40} more in manifest.json")
    L += ["", "Nothing is published. Promote the candidate only after review: `patchpipe.py promote`. Rollback: `patchpipe.py rollback`.", ""]
    return "\n".join(L)


def _finish(st, statep, rd, rec, summary):
    open(os.path.join(rd, "summary.md"), "w").write(summary)
    json.dump(rec, open(os.path.join(rd, "run.json"), "w"), indent=1, sort_keys=True, default=str)
    st["runs"] = (st.get("runs") or [])[-49:] + [{k: rec[k] for k in ("run", "result", "finished")}]
    json.dump(st, open(statep, "w"), indent=1)


def promote(a):
    """swap the candidate in as the current database; the previous one becomes last_good (rollback target)"""
    statep = os.path.join(a.work, "state.json"); st = json.load(open(statep))
    if not st.get("candidate"): print("no candidate"); return 4
    keep = os.path.join(a.work, "last_good.sqlite")
    shutil.copy(a.db, keep)
    shutil.copy(st["candidate"]["db"], a.db)
    st["last_good"] = {"db": keep, "since": now(), "dataset": (st.get("current") or {}).get("dataset")}
    st["current"] = st["candidate"]; st["candidate"] = None
    json.dump(st, open(statep, "w"), indent=1); print("promoted", st["current"]["run"]); return 0


def rollback(a):
    statep = os.path.join(a.work, "state.json"); st = json.load(open(statep))
    shutil.copy(st["last_good"]["db"], a.db)
    st["current"] = {"db": a.db, "run": "rollback", "dataset": st["last_good"].get("dataset")}; st["candidate"] = None
    json.dump(st, open(statep, "w"), indent=1); print("rolled back to last good"); return 0


if __name__ == "__main__":
    ap = argparse.ArgumentParser()
    ap.add_argument("cmd", choices=["run", "status", "promote", "rollback"])
    ap.add_argument("--db"); ap.add_argument("--prev"); ap.add_argument("--new"); ap.add_argument("--work", required=True)
    ap.add_argument("--notes"); ap.add_argument("--gamefiles"); ap.add_argument("--version")
    a = ap.parse_args()
    if a.cmd == "status": print(open(os.path.join(a.work, "state.json")).read()); sys.exit(0)
    sys.exit({"run": run, "promote": promote, "rollback": rollback}[a.cmd](a))

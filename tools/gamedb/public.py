"""Layer 4: the public export (gamedb-public.json.gz). What a public page, the site's builders or an outside tool may
read. Built only from layer 3 (validated) and only from sources cleared for public use (source.public_ok = 1).

Never in the public export (checked by tests/test_gamedb.py, Separation):
- values whose only sources are private (datamined dumps, research-only sites, pending or unattributed inputs);
- quarantined, superseded or retracted values (history is a separate, private export);
- evidence: observation rows, locators, hashes, file names, acquisition notes, flags, internal notes;
- source details beyond a public name and the required credit (no URLs of private sources, no licence notes).
When better private evidence disagrees with the public value, the public record says only "review": true.

EXPORT_HOLD: sources whose values the site may show (single facts, credited) but whose terms do not yet clearly allow
them in a bulk machine-readable dataset. MeowDB's reuse terms allow single facts with credit and a page link; rebuilding a
dataset needs its written permission. Dec 19 2026: the owner confirmed that MeowDB's permission covers a whole-dataset
copy, so the set is empty and those sources export with their credit. The mechanism stays for any future source whose
terms allow single facts but not a dataset.
"""
import gzip, json

SCHEMA = "gamedb.public/1"
# record keys a public export may contain at any depth; anything else fails the separation test
ALLOWED_KEYS = {"schema", "built_at", "newest_patch", "sources", "id", "name", "credit", "confidence_classes", "class", "meaning",
                "entities", "type", "game_id", "status", "facts", "v", "conf", "src", "ver", "review", "edges", "t", "s", "d", "p",
                "count", "rate_pct", "drop_status", "rate_status", "price", "town", "qty", "skill", "skill_level", "fee", "catalyst",
                "kind", "fare", "about"}
EDGE_PROPS = {"count", "rate_pct", "drop_status", "rate_status", "price", "town", "qty", "skill", "skill_level", "fee", "catalyst",
              "kind", "fare"}


EXPORT_HOLD = set()   # was {"itemdb-carried-stats", "legacy-reported-drops"} until the owner confirmed permission (Dec 19 2026)
UNKNOWN_CONF = "UNKNOWN"


def export(c, path, info, hold=EXPORT_HOLD):
    srcs = {s: (n, pub, credit) for s, n, pub, credit in c.execute("SELECT source_id, name, public_ok, attribution FROM source")}
    pub_src = {s for s, (_, p, _) in srcs.items() if p == 1 and s not in hold}
    ents, used = {}, set()
    rows = c.execute("SELECT v.entity_id, v.attr, v.confidence, v.public_note, f.value_json, f.source_id, f.game_version, f.confidence, "
                     "v.chosen_fact = v.public_fact FROM validated v JOIN fact f ON f.fact_id = v.public_fact "
                     "WHERE f.status = 'current' ORDER BY v.entity_id, v.attr").fetchall()
    meta = {e: (t, g, n, s) for e, t, g, n, s in c.execute("SELECT entity_id, type, game_id, name, status FROM entity")}
    for eid, attr, vconf, note, vj, src, ver, fconf, is_best in rows:
        if src not in pub_src: continue
        t, g, n, st = meta[eid]
        e = ents.setdefault(eid, {"type": t, "game_id": g, "name": n, "status": st, "facts": {}})
        conf = vconf if is_best else fconf
        rec = {"v": None if vj is None else json.loads(vj), "conf": conf if conf else UNKNOWN_CONF, "src": src, "ver": ver}
        if note: rec["review"] = True
        e["facts"][attr] = rec
        used.add(src)
    edges = []
    for t, s, d, pj, src, ver, conf in c.execute("SELECT type, src, dst, props_json, source_id, game_version, confidence FROM relation "
                                                 "WHERE status='current' ORDER BY rel_id"):
        if src not in pub_src: continue
        e = {"t": t, "s": s, "d": d, "conf": conf if conf else UNKNOWN_CONF, "src": src, "ver": ver}
        p = {k: v for k, v in (json.loads(pj) if pj else {}).items() if k in EDGE_PROPS}
        if p: e["p"] = p
        edges.append(e); used.add(src)
        for x in (s, d):
            if x not in ents and x in meta:
                tt, g, n, st = meta[x]; ents[x] = {"type": tt, "game_id": g, "name": n, "status": st, "facts": {}}
    doc = {"schema": SCHEMA, "built_at": info["built_at"], "newest_patch": info.get("newest_known_patch") or info.get("newest_patch"),
           "about": "MapleFM game data, public layer: best-supported values from sources cleared for public use. 'conf' is the "
                    "confidence class; null means unknown, never 0. 'review': newer evidence is being checked.",
           "sources": [{"id": s, "name": srcs[s][0], "credit": srcs[s][2]} for s in sorted(used)],
           "confidence_classes": [{"class": k, "meaning": m} for k, _, m in c.execute("SELECT * FROM confidence_class ORDER BY rank DESC")],
           "entities": ents, "edges": edges}
    with gzip.open(path, "wt", encoding="utf-8") as f:
        json.dump(doc, f, ensure_ascii=False, separators=(",", ":"), sort_keys=True)
    return {"entities": len(ents), "facts": sum(len(e["facts"]) for e in ents.values()), "edges": len(edges),
            "held_sources": sorted(hold & {s for s, (_, p, _) in srcs.items() if p == 1}),
            "review_marked": sum(1 for e in ents.values() for r in e["facts"].values() if r.get("review"))}


def keys_outside_allowed(doc):
    """every dict key, at any depth, that the public schema does not allow (entity ids and fact names are data, not keys)"""
    bad = set()

    def walk(x, ctx):
        if isinstance(x, dict):
            for k, v in x.items():
                if ctx == "entities":
                    walk(v, "entity")
                elif ctx == "facts":
                    walk(v, "fact")
                else:
                    if k not in ALLOWED_KEYS: bad.add(k)
                    if k != "v": walk(v, k)      # a fact's value is game data (e.g. {"min":..,"max":..}), not a record key
        elif isinstance(x, list):
            for v in x: walk(v, ctx)
    walk(doc, None)
    return bad

"""Tests for the canonical game database, quality rules, dependency model and patch pipeline.
Standard library only; no network. Builds the database from snapshot/ into a temporary directory once.

  python3 -m unittest discover -s tests -v
"""
import argparse, json, os, shutil, sqlite3, sys, tempfile, unittest
HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(HERE)
sys.path.insert(0, ROOT); sys.path.insert(0, HERE)
import build, deps, quality, patchpipe, extract_io, sim, trainbridge  # noqa: E402
MODEL = os.environ.get("TRAINMODEL_ROOT")   # a checkout of thread 04's training model; the real-model checks need it

T = {}


def setUpModule():
    T["dir"] = tempfile.mkdtemp(prefix="gamedb-test-")
    build.build(os.path.join(ROOT, "snapshot"), os.path.join(T["dir"], "out"))
    T["db"] = os.path.join(T["dir"], "out", "gamedb.sqlite")
    T["base"] = os.path.join(T["dir"], "ds-base")
    extract_io.write(T["base"], *extract_io.from_db(T["db"], "io:MCW-1.2"))
    T["old_out"] = deps.outputs(sqlite3.connect(T["db"]))
    T["results"] = {}
    T["world"] = json.load(open(os.path.join(ROOT, "snapshot", "world.json")))
    if MODEL: T["old_model"] = trainbridge.run(sqlite3.connect(T["db"]), MODEL, T["world"])


def tearDownModule():
    out = os.environ.get("GAMEDB_RESULTS")
    if out:
        with open(out, "w") as f: json.dump(T["results"], f, indent=1, sort_keys=True)
    shutil.rmtree(T["dir"], ignore_errors=True)


def pipe(name, maker, version="9.9.9", gamefiles=None, use_notes=True):
    man, recs = sim.load(T["base"])
    new, names = maker(man, recs)
    d = os.path.join(T["dir"], name); os.makedirs(d, exist_ok=True)
    nd = sim.save(os.path.join(d, "ds-new"), man, new, f"io:SIM-{name}")
    notes = None
    if names is not None and use_notes:
        notes = os.path.join(d, "notes.json"); json.dump(sim.notes_for(names, version), open(notes, "w"))
    db = os.path.join(d, "gamedb.sqlite"); shutil.copy(T["db"], db)
    a = argparse.Namespace(db=db, prev=T["base"], new=nd, work=os.path.join(d, "work"), notes=notes, gamefiles=gamefiles, version=version)
    code = patchpipe.run(a)
    st = json.load(open(os.path.join(a.work, "state.json")))
    run = st["runs"][-1]["run"]
    rd = os.path.join(a.work, "runs", run)
    man = json.load(open(os.path.join(rd, "manifest.json"))) if os.path.exists(os.path.join(rd, "manifest.json")) else None
    return code, a, rd, man, {r["id"]: r for r in new}


class DatabaseBuild(unittest.TestCase):
    def setUp(self): self.c = sqlite3.connect(T["db"])

    def test_counts_from_real_data(self):
        n = dict(self.c.execute("SELECT type, COUNT(*) FROM entity GROUP BY type"))
        self.assertGreater(n["item"], 7500); self.assertEqual(n["map"], 341); self.assertEqual(n["mob"], 109)
        self.assertEqual(n["skill"], 90); self.assertGreater(n["quest"], 389)

    def test_every_fact_has_provenance(self):
        bad = self.c.execute("SELECT COUNT(*) FROM fact WHERE source_id IS NULL OR game_version IS NULL OR acquired_at IS NULL "
                             "OR confidence IS NULL OR method IS NULL").fetchone()[0]
        self.assertEqual(bad, 0)
        self.assertEqual(self.c.execute("SELECT COUNT(*) FROM relation WHERE source_id IS NULL OR confidence IS NULL").fetchone()[0], 0)

    def test_null_is_unknown_never_zero(self):
        self.assertEqual(self.c.execute("SELECT COUNT(*) FROM fact WHERE value_json IS NULL AND confidence!='UNKNOWN'").fetchone()[0], 0)
        self.assertEqual(self.c.execute("SELECT COUNT(*) FROM fact WHERE attr IN ('hp','exp','lv') AND value_json='0'").fetchone()[0], 0)

    def test_history_kept_not_overwritten(self):
        # Copper Drake (mob:40): patch 1.1.0 changed HP 2595 -> 2379; both values kept, new one current
        rows = self.c.execute("SELECT fact_id, value_json, status, supersedes, superseded_by, game_version FROM fact WHERE entity_id='mob:40' AND attr='hp'").fetchall()
        self.assertEqual(sorted((json.loads(v), s) for _, v, s, *_ in rows), [(2379, "current"), (2595, "superseded")])
        old = [r for r in rows if r[2] == "superseded"][0]; new = [r for r in rows if r[2] == "current"][0]
        self.assertEqual((old[4], new[3], new[5]), (new[0], old[0], "1.1.0"))
        sup = self.c.execute("SELECT COUNT(*) FROM fact WHERE status='superseded' AND superseded_by IS NULL").fetchone()[0]
        self.assertEqual(sup, 0)

    def test_prohibited_lineage_flagged(self):
        n = self.c.execute("SELECT COUNT(*) FROM relation WHERE source_id='legacy-reported-drops' AND confidence='VERIFIED'").fetchone()[0]
        self.assertEqual(n, 0)
        n = self.c.execute("SELECT COUNT(*) FROM fact f JOIN source s USING(source_id) WHERE s.approval IN ('prohibited-lineage','research-only') "
                           "AND f.confidence IN ('VERIFIED','CORROBORATED','OBSERVED')").fetchone()[0]
        self.assertEqual(n, 0, "no prohibited or research-only value may carry a verified class")

    def test_carried_forward_marked(self):
        n = self.c.execute("SELECT COUNT(*) FROM fact WHERE status='current' AND game_version LIKE 'io:%' AND version_status!='carried-forward'").fetchone()[0]
        self.assertEqual(n, 0, "data older than the newest known patch must say carried-forward")

    def test_announced_change_without_numbers_is_outdated(self):
        rows = self.c.execute("SELECT DISTINCT confidence FROM current_fact WHERE entity_id IN ('skill:3001003','skill:1101005','skill:4201002') AND attr LIKE 'lv.%'").fetchall()
        self.assertEqual(rows, [("OUTDATED",)])
        self.assertEqual(self.c.execute("SELECT confidence FROM current_fact WHERE entity_id='map:10001000' AND attr='mob_rate'").fetchone()[0], "VERIFIED")

    def test_export_matches_db(self):
        import gzip
        d = json.load(gzip.open(os.path.join(T["dir"], "out", "gamedb-current.json.gz"), "rt"))
        self.assertEqual(len(d["entities"]), self.c.execute("SELECT COUNT(*) FROM entity").fetchone()[0])
        self.assertEqual(len(d["edges"]), self.c.execute("SELECT COUNT(*) FROM relation WHERE status='current'").fetchone()[0])
        self.assertEqual(d["entities"]["mob:40"]["facts"]["hp"]["v"], 2379)


class Quality(unittest.TestCase):
    def test_inherit_never_upgrades(self):
        self.assertEqual(quality.inherit(["VERIFIED", "VERIFIED"]), "CALCULATED")
        self.assertEqual(quality.inherit(["VERIFIED", "PROVISIONAL"]), "PROVISIONAL")
        self.assertEqual(quality.inherit(["OBSERVED", "ESTIMATED", "OUTDATED"]), "OUTDATED")
        self.assertEqual(quality.inherit(["VERIFIED", "UNKNOWN"]), "UNKNOWN")
        self.assertEqual(quality.inherit(["CORROBORATED", "CONFLICTING"]), "CONFLICTING")
        self.assertEqual(quality.inherit([]), "UNKNOWN")

    def _db(self):
        p = os.path.join(T["dir"], f"q-{self._testMethodName}.sqlite"); shutil.copy(T["db"], p); return sqlite3.connect(p)

    def test_same_lineage_is_not_corroboration(self):
        c = self._db()
        f = c.execute("SELECT entity_id, value_json FROM fact WHERE entity_id='mob:16' AND attr='exp' AND status='current'").fetchone()
        # a second copy of the same game-file value (world-derived and io-mcw share lineage root 'game-files')
        c.execute("INSERT INTO fact (entity_id,attr,value_json,source_id,game_version,acquired_at,confidence,method) VALUES (?,?,?,?,?,?,?,?)",
                  (f[0], "exp", f[1], "io-mcw", "io:MCW-1.2", "2026-12-19", "VERIFIED", "read-game-data"))
        self.assertFalse(quality.corroboration(c, "mob:16", "exp")[0]["corroborated"])
        # a value from a different approved lineage (Nexon) that agrees: corroborated
        c.execute("INSERT INTO fact (entity_id,attr,value_json,source_id,game_version,acquired_at,confidence,method) VALUES (?,?,?,?,?,?,?,?)",
                  (f[0], "exp", f[1], "nexon-notes", "3.0.0", "2026-12-19", "VERIFIED", "read-patch-notes"))
        self.assertTrue(quality.corroboration(c, "mob:16", "exp")[0]["corroborated"])
        # agreement from a research-only lineage does not count
        c.execute("DELETE FROM fact WHERE entity_id='mob:16' AND attr='exp' AND source_id='nexon-notes'")
        c.execute("INSERT INTO fact (entity_id,attr,value_json,source_id,game_version,acquired_at,confidence,method) VALUES (?,?,?,?,?,?,?,?)",
                  (f[0], "exp", f[1], "metaroad-rates", "2.0.0", "2026-12-19", "PROVISIONAL", "carried-over"))
        self.assertFalse(quality.corroboration(c, "mob:16", "exp")[0]["corroborated"])

    def test_conflict_is_recorded_not_resolved_by_preference(self):
        c = self._db()
        c.execute("INSERT INTO fact (entity_id,attr,value_json,source_id,game_version,acquired_at,confidence,method) VALUES (?,?,?,?,?,?,?,?)",
                  ("mob:16", "hp", "999", "wiki-cargo", "wiki:2026-11-29", "2026-12-19", "VERIFIED", "read-wiki"))
        opened, settled = quality.detect_conflicts(c)
        self.assertGreaterEqual(opened, 1)
        conf = {r[0] for r in c.execute("SELECT confidence FROM current_fact WHERE entity_id='mob:16' AND attr='hp'")}
        self.assertEqual(conf, {"CONFLICTING"})

    def test_approved_beats_unapproved_by_documented_rule(self):
        c = self._db()
        c.execute("INSERT INTO fact (entity_id,attr,value_json,source_id,game_version,acquired_at,confidence,method) VALUES (?,?,?,?,?,?,?,?)",
                  ("mob:9", "hp", "1", "metaroad-rates", "2.0.0", "2026-12-19", "PROVISIONAL", "carried-over"))
        quality.detect_conflicts(c)
        cur = c.execute("SELECT source_id FROM fact WHERE entity_id='mob:9' AND attr='hp' AND status='current'").fetchall()
        self.assertEqual([r[0] for r in cur], ["world-derived"])

    def test_quarantine_and_release(self):
        c = self._db()
        fid = c.execute("INSERT INTO fact (entity_id,attr,value_json,source_id,game_version,acquired_at,confidence,method) VALUES (?,?,?,?,?,?,?,?)",
                        ("mob:16", "exp", "40", "io-mcw", "io:SIM", "2026-12-19", "VERIFIED", "read-game-data")).lastrowid
        q = quality.quarantine(c, fid, "unannounced")
        self.assertEqual(json.loads(c.execute("SELECT value_json FROM current_fact WHERE entity_id='mob:16' AND attr='exp'").fetchone()[0]), 35)
        quality.release(c, q, "accepted")
        self.assertEqual(json.loads(c.execute("SELECT value_json FROM current_fact WHERE entity_id='mob:16' AND attr='exp'").fetchone()[0]), 40)
        self.assertEqual(c.execute("SELECT COUNT(*) FROM fact WHERE entity_id='mob:16' AND attr='exp' AND status='superseded'").fetchone()[0], 1)

    def test_player_text_for_every_class(self):
        for cls, _, _ in build.CONFIDENCE: self.assertTrue(quality.explain(cls))


class Pipeline(unittest.TestCase):
    def test_awaiting_data(self):
        man, recs = sim.load(T["base"])
        d = os.path.join(T["dir"], "await"); os.makedirs(d, exist_ok=True)
        a = argparse.Namespace(db=T["db"], prev=T["base"], new=os.path.join(d, "none"), work=os.path.join(d, "work"),
                               notes=os.path.join(ROOT, "snapshot", "gamepatch.json"), gamefiles=os.path.join(ROOT, "snapshot", "gamefiles.json"), version="3.0.0")
        self.assertEqual(patchpipe.run(a), 0)
        st = json.load(open(os.path.join(a.work, "state.json")))
        self.assertEqual(st["runs"][-1]["result"], "awaiting-data")
        self.assertIsNone(st.get("candidate"))

    def test_mass_removal_is_not_a_patch(self):
        code, a, rd, man, _ = pipe("bad-mass", sim.bad_mass_removal)
        self.assertEqual(code, 2); self.assertIsNone(man)
        self.assertIn("failed extraction", open(os.path.join(rd, "summary.md")).read())

    def test_structure_change_stops(self):
        code, *_ = pipe("bad-shape", sim.bad_shape); self.assertEqual(code, 2)

    def test_missing_control_stops(self):
        code, *_ = pipe("bad-control", sim.bad_control); self.assertEqual(code, 2)

    def test_incomplete_dataset_stops(self):
        man, recs = sim.load(T["base"])
        d = os.path.join(T["dir"], "incomplete"); nd = os.path.join(d, "ds")
        extract_io.write(nd, dict(man, complete=False, n_errors=40, dataset="io:SIM-incomplete"), recs)
        a = argparse.Namespace(db=T["db"], prev=T["base"], new=nd, work=os.path.join(d, "work"), notes=None, gamefiles=None, version=None)
        self.assertEqual(patchpipe.run(a), 2)

    def test_p3_held_for_person(self):
        code, a, rd, man, _ = pipe("p3", sim.p3_removals)
        self.assertEqual(code, 0)
        held = {(h["what"], h.get("id") or h.get("from")) for h in man["quarantined"]}
        self.assertIn(("removed", "item:1302000"), held); self.assertIn(("removed", "mob:7"), held)
        self.assertIn(("renamed", "item:1002000"), held); self.assertIn(("id_changed", "item:1002001"), held)
        self.assertEqual([h for h in man["applied"] if h["what"] == "added"], [], "an id change is not a new item")

    def test_unannounced_change_quarantined(self):
        code, a, rd, man, _ = pipe("p1-nonotes", sim.p1_balance, use_notes=False)
        self.assertEqual([x for x in man["applied"] if x["what"] == "changed"], [])
        self.assertGreaterEqual(len([x for x in man["quarantined"] if x["what"] == "changed"]), 5)

    def test_missing_required_fields_stop(self):
        """a record that lost a required field (here a monster's EXP) is a broken extraction, not a patch"""
        def drop_exp(man, recs):
            R = sim.copy.deepcopy(recs)
            for r in R:
                if r["id"] == "mob:16": del r["f"]["exp"]
            return R, ["Blue Mushroom"]
        code, a, rd, man, _ = pipe("bad-required", drop_exp)
        self.assertEqual(code, 2); self.assertIsNone(man)
        self.assertIn("lack required fields", open(os.path.join(rd, "summary.md")).read())

    def test_notes_that_do_not_name_a_record_hold_it(self):
        """patch notes exist but name only one of the changed records: only that one is applied"""
        def only_one_named(man, recs):
            R, _names = sim.p1_balance(man, recs)
            return R, ["Blue Mushroom"]
        code, a, rd, man, _ = pipe("p1-partial-notes", only_one_named)
        self.assertEqual(code, 0)
        applied = sorted((x["id"], x["attr"]) for x in man["applied"] if x["what"] == "changed")
        held = sorted((x["id"], x["attr"]) for x in man["quarantined"] if x["what"] == "changed")
        self.assertEqual(applied, [("mob:16", "exp")])
        self.assertEqual(held, [("item:4000001", "npc_sell_price"), ("map:10001010", "mob_rate"), ("mob:9", "hp"), ("skill:1001001", "lv.d")])

    def test_removed_link_is_held_not_lost(self):
        """a link removed from a record that still exists is held for a person and recorded, never dropped"""
        code, a, rd, man, _ = pipe("p4-link", sim.p4_link_removed)
        self.assertEqual(code, 0)
        src, dst = sim.P4_LINK
        held = [h for h in man["quarantined"] if h["what"] == "edge_remove"]
        self.assertEqual([(h["id"], h["edge"], h["dst"]) for h in held], [(src, "quest_requires_item", dst)])
        self.assertEqual([x for x in man["applied"] if x["what"].startswith("edge")], [])
        c = sqlite3.connect(os.path.join(rd, "staged.sqlite"))
        q = [r[0] for r in c.execute("SELECT reason FROM quarantine WHERE reason LIKE '%edge_remove%' AND decision IS NULL")]
        self.assertEqual(len(q), 1, "the held removal must be in the staged quarantine")
        self.assertIsNotNone(c.execute("SELECT 1 FROM relation WHERE type='quest_requires_item' AND src=? AND dst=? AND status='current'",
                                       (src, dst)).fetchone(), "the link stays until a person accepts its removal")

    def test_staging_keeps_history(self):
        """an applied change supersedes the old value in the staged database; the old value is kept and linked"""
        code, a, rd, man, _ = pipe("p1-history", sim.p1_balance)
        c = sqlite3.connect(os.path.join(rd, "staged.sqlite"))
        rows = c.execute("SELECT fact_id, value_json, status, supersedes, superseded_by FROM fact WHERE entity_id='mob:16' AND attr='exp' "
                         "AND source_id IN ('io-mcw','world-derived') ORDER BY fact_id").fetchall()
        cur = [r for r in rows if r[2] == "current"]; old = [r for r in rows if r[2] == "superseded"]
        self.assertEqual(len(cur), 1); self.assertEqual(json.loads(cur[0][1]), 38)
        self.assertTrue(old, "the old EXP value must be kept as history, not deleted")
        self.assertEqual(cur[0][3], old[-1][0]); self.assertEqual(old[-1][4], cur[0][0])
        n0 = sqlite3.connect(T["db"]).execute("SELECT COUNT(*) FROM fact").fetchone()[0]
        n1 = c.execute("SELECT COUNT(*) FROM fact").fetchone()[0]
        self.assertGreaterEqual(n1, n0, "staging never deletes facts")

    def test_spawn_count_change_is_seen(self):
        """a map whose spawn count of one monster changes (same monsters) is a change; found on real v3.1.0 data"""
        prev = [{"id": "map:1", "type": "map", "game_id": 1, "name": "M", "f": {"name": "M"}, "e": [["spawn_point", "mob:2", {}]] * 15},
                {"id": "mob:2", "type": "mob", "game_id": 2, "name": "Croco", "f": {"name": "Croco"}, "e": []}]
        new = sim.copy.deepcopy(prev); new[0]["e"] = [["spawn_point", "mob:2", {}]] * 20
        d = patchpipe.diff(prev, new)
        self.assertEqual([(m["id"], m["op"], m["from"], m["to"]) for m in d["modified"]], [("map:1", "count", 15, 20)])
        safe, held = patchpipe.classify(d, {r["id"]: r for r in new}, {r["id"]: r for r in prev}, None)
        self.assertEqual([h["what"] for h in held], ["edge_count"]); self.assertEqual(safe, [])
        safe, held = patchpipe.classify(d, {r["id"]: r for r in new}, {r["id"]: r for r in prev}, '{"about": "M spawns more"}')
        self.assertEqual([s["what"] for s in safe], ["edge_count"]); self.assertEqual(held, [])

    def _install_dir(self, name, cats, at="2026-12-25T01:29:00Z", bad=False):   # after the baseline data set
        d = os.path.join(T["dir"], name, "install"); os.makedirs(d, exist_ok=True)
        rep = {"schema": "maplefm.install-diff.v1", "from": {"label": "a", "taken_utc": "2026-12-11T00:00:00Z"},
               "to": {"label": "b", "taken_utc": at}, "patch_detected": True, "version_signal_changes": {"data_fingerprint": ["x", "y"]},
               "categories_changed": {c: {"added": 0, "removed": 0, "modified": 1} for c in cats}, "research_actions": [], "events": []}
        json.dump(rep, open(os.path.join(d, "install-diff-1.json"), "w"))
        if bad: open(os.path.join(d, "install-diff-2.json"), "w").write('{"schema": "maplefm.install-diff.v1", "to": {}}')
        json.dump({"label": "snapshot, not a report"}, open(os.path.join(d, "snapshot-x.json"), "w"))
        return d

    def test_client_patch_waits_for_data(self):
        """the owner's install says the client changed, but no data set covers it yet: the run waits, changes nothing,
        and says so; a malformed report is ignored with a warning, never read as 'no patch'"""
        idir = self._install_dir("client-wait", ["Packs", "String", "Map"], bad=True)
        db = os.path.join(T["dir"], "client-wait", "g.sqlite"); shutil.copy(T["db"], db)
        a = argparse.Namespace(db=db, prev=T["base"], new=os.path.join(T["dir"], "client-wait", "none"), work=os.path.join(T["dir"], "client-wait", "work"),
                               notes=None, gamefiles=None, version=None, install_diffs=idir)
        self.assertEqual(patchpipe.run(a), 0)
        st = json.load(open(os.path.join(a.work, "state.json")))
        run = st["runs"][-1]
        self.assertEqual(run["result"], "awaiting-data")
        det = json.load(open(os.path.join(a.work, "runs", run["run"], "run.json")))["stages"]["detect"]
        self.assertEqual(det["state"], "client-patched-awaiting-data")
        self.assertEqual(det["client"]["reports"], 1); self.assertEqual(len(det["client"]["warnings"]), 1)
        summ = open(os.path.join(a.work, "runs", run["run"], "summary.md")).read()
        self.assertIn("game client changed on 2026-12-25", summ)
        self.assertIsNone(st.get("candidate"))

    def test_client_categories_reconciled(self):
        """a data set that changes monsters, items and maps while the client also changed quests: the run applies
        what it has and keeps the patch partially verified, naming what is still missing"""
        idir = self._install_dir("client-recon", ["Packs", "Quest", "Item", "Map"])
        man, recs = sim.load(T["base"])
        new, names = sim.p1_balance(man, recs)
        d = os.path.join(T["dir"], "client-recon")
        nd = sim.save(os.path.join(d, "ds-new"), man, new, "io:SIM-recon")
        db = os.path.join(d, "g.sqlite"); shutil.copy(T["db"], db)
        a = argparse.Namespace(db=db, prev=T["base"], new=nd, work=os.path.join(d, "work"), notes=None, gamefiles=None, version=None, install_diffs=idir)
        self.assertEqual(patchpipe.run(a), 0)
        rid = json.load(open(os.path.join(a.work, "state.json")))["runs"][-1]["run"]
        rc = json.load(open(os.path.join(a.work, "runs", rid, "run.json")))["stages"]["reconcile"]
        self.assertEqual(rc["status"], "partially-verified")
        self.assertIn("quest", rc["not_yet_seen"]); self.assertNotIn("mob", rc["not_yet_seen"])

    def test_announced_changes_applied(self):
        code, a, rd, man, _ = pipe("p1-notes", sim.p1_balance)
        self.assertEqual(sorted((x["id"], x["attr"]) for x in man["applied"] if x["what"] == "changed"),
                         [("item:4000001", "npc_sell_price"), ("map:10001010", "mob_rate"), ("mob:16", "exp"), ("mob:9", "hp"), ("skill:1001001", "lv.d")])
        self.assertEqual(man["quarantined"], [])

    def test_rollback_restores_last_good(self):
        code, a, rd, man, _ = pipe("p1-promote", sim.p1_balance)
        before = open(T["db"], "rb").read()
        self.assertEqual(patchpipe.promote(a), 0)
        c = sqlite3.connect(a.db)
        self.assertEqual(json.loads(c.execute("SELECT value_json FROM current_fact WHERE entity_id='mob:16' AND attr='exp'").fetchone()[0]), 38)
        c.close()
        self.assertEqual(patchpipe.rollback(a), 0)
        self.assertEqual(open(a.db, "rb").read(), before)


class Extraction(unittest.TestCase):
    RAW = os.path.join(HERE, "fixtures", "io-raw")

    def test_round_trip_matches_database(self):
        man, recs = extract_io.from_raw(self.RAW, "io:FIXTURE", "2026-12-19T00:00:00Z")
        self.assertTrue(man["complete"]); self.assertEqual(man["counts"], {"item": 10, "mob": 5, "map": 2})
        _, base = extract_io.from_db(T["db"], "io:MCW-1.2")
        B = {r["id"]: r for r in base}
        checked = 0
        for r in recs:
            for k, v in r["f"].items():
                if k in B[r["id"]]["f"]:
                    self.assertEqual(v, B[r["id"]]["f"][k], f"{r['id']} {k}"); checked += 1
        self.assertGreater(checked, 80)
        T["results"]["extraction"] = {"records": len(recs), "values_checked": checked, "unsupported": man["unsupported"]}

    def test_unknown_provider_field_is_counted(self):
        man, _ = extract_io.from_raw(self.RAW, "io:FIXTURE", None)
        self.assertEqual(man["unsupported"], {"newProviderField": 1})

    def test_missing_detail_marks_incomplete(self):
        d = os.path.join(T["dir"], "raw-missing"); shutil.copytree(self.RAW, d)
        os.remove(os.path.join(d, "mob-16.json"))
        man, recs = extract_io.from_raw(d, "io:FIXTURE", None)
        self.assertFalse(man["complete"]); self.assertNotIn("mob:16", {r["id"] for r in recs})

    def test_broken_list_marks_incomplete(self):
        d = os.path.join(T["dir"], "raw-broken"); shutil.copytree(self.RAW, d)
        with open(os.path.join(d, "item.json"), "w") as f: f.write('{"error": "rate limited"}')
        man, recs = extract_io.from_raw(d, "io:FIXTURE", None)
        self.assertFalse(man["complete"]); self.assertEqual(man["counts"].get("item", 0), 0)


class Dependencies(unittest.TestCase):
    def _sound(self, name, maker):
        code, a, rd, man, N = pipe(name, maker)
        self.assertEqual(code, 0); self.assertEqual(man["invariant_failures"], [])
        c0 = sqlite3.connect(T["db"]); c1 = sqlite3.connect(os.path.join(rd, "staged.sqlite"))
        # accept everything held, so removals, renames and id changes are exercised too
        changes = []
        for s in man["applied"]:
            if s["what"] == "added": changes.append({"kind": "entity", "entity": s["id"]})
            elif s["what"] == "changed": changes.append({"kind": "fact", "entity": s["id"], "attr": s["attr"]})
            elif s["what"] == "edge_add":
                t, src, dst = patchpipe._edge(s["edge"], s["id"], s["dst"]); changes.append({"kind": "edge", "edge": t, "src": src, "dst": dst})
        for s in man["applied"]:
            if s["what"] == "added":
                for t, dst, p in N[s["id"]].get("e", []):
                    t2, src2, dst2 = patchpipe._edge(t, s["id"], dst); changes.append({"kind": "edge", "edge": t2, "src": src2, "dst": dst2})
        for h in man["quarantined"]:
            changes += patchpipe.apply_held(c1, h, N, f"io:SIM-{name}", "2026-12-19T00:00:00Z")
        c1.commit()
        return self._check(name, c0, c1, changes)

    def _check(self, name, c0, c1, changes):
        """the soundness rule: every output that actually changed was predicted; incremental equals full rebuild"""
        predicted = deps.affected(c0, c1, changes)
        new = deps.outputs(c1)
        old = T["old_out"]
        actual = {k for k in set(old) | set(new) if old.get(k) != new.get(k)}
        missed = sorted(actual - predicted)
        inc = deps.incremental(c1, old, predicted)
        inc = {k: v for k, v in inc.items() if k in new}
        T["results"][name] = {"changes": len(changes), "actually_changed": len(actual), "predicted": len(predicted),
                              "missed": len(missed), "all_outputs": len(new),
                              "precision": round(len(actual) / max(1, len(predicted)), 3),
                              "recomputed_share": round(len(predicted) / max(1, len(new)), 3),
                              "actual_by_kind": {k: sum(1 for x in actual if x.startswith(k + ":")) for k in sorted({x.split(":")[0] for x in actual})}}
        self.assertEqual(missed, [], f"prediction missed {len(missed)} changed outputs: {missed[:10]}")
        self.assertEqual(inc, new, "incremental rebuild differs from full rebuild")
        if MODEL: self._check_model(name, c0, c1, changes)
        return actual, predicted

    def _check_model(self, name, c0, c1, changes):
        """the same soundness rule against the REAL training model: every map result or character ranking that the
        model actually changes was predicted, and any map that newly enters a ranking was in the touched set"""
        old = T["old_model"]
        new = trainbridge.run(c1, MODEL, T["world"])
        o0, o1 = trainbridge.outputs(old), trainbridge.outputs(new)
        actual = {k for k in set(o0) | set(o1) if o0.get(k) != o1.get(k)}
        predicted = trainbridge.predict(c0, c1, changes, old, trainbridge.touched_view(new, c0, c1, changes))
        missed = sorted(actual - predicted)
        touched, everything = trainbridge._maps_touched(c0, c1, changes)
        entered = {m for lst in trainbridge.newly_ranked(old, new).values() for m in lst}
        T["results"][name + ":trainmodel"] = {"characters": new["evaluated"], "outputs": len(o1), "actually_changed": len(actual),
                                              "predicted": len(predicted), "missed": len(missed), "overlay": new["overlay"]}
        self.assertEqual(missed, [], f"real training model: prediction missed {len(missed)}: {missed[:10]}")
        if not everything:
            self.assertEqual(entered - {m.split(":")[1] for m in touched}, set(), "a map entered a ranking without being touched")
        return actual

    def test_p1_balance_sound(self):
        actual, predicted = self._sound("dep-p1", sim.p1_balance)
        self.assertTrue(any(k.startswith("train:map:") for k in actual), "EXP change must reach training")
        self.assertTrue(any(k.startswith("killtime:class:100:") for k in actual), "skill change must reach the Warrior kill times")
        self.assertTrue(any(k.startswith("revenue:mob:") for k in actual), "NPC price must reach drop revenue")
        if MODEL:
            r = T["results"]["dep-p1:trainmodel"]
            self.assertGreater(r["actually_changed"], 0, "an EXP/HP change on a spawning monster must change the real model's output")

    def test_p2_content_sound(self):
        actual, predicted = self._sound("dep-p2", sim.p2_content)
        self.assertIn("compare:Equip:One-Handed Sword", actual); self.assertIn("scanner:item:1302999", actual)
        self.assertIn("train:map:10009999", actual); self.assertIn("guide:level:50", actual)

    def test_p6_equipment_reaches_exact_stat_prices(self):
        actual, predicted = self._sound("dep-p6", sim.p6_equipment)
        for e in ("item:1302000", "item:1002000"): self.assertIn(f"eqprice:{e}", actual)
        self.assertTrue(any(k.startswith("eqprice:item:109") for k in actual), "a renamed shield must reach its price lines (name is the join key)")
        swords = {k for k in actual if k.startswith("eqprice:item:130")}
        self.assertGreater(len(swords), 1, "a new one-handed-sword scroll must reach every one-handed sword's price lines")
        self.assertFalse(any(k.startswith("eqprice:item:108") for k in actual), "a sword scroll must not touch gloves")

    def test_p3_removals_sound(self):
        actual, predicted = self._sound("dep-p3", sim.p3_removals)
        self.assertIn("search:item:1302000", actual)
        self.assertTrue(any(k.startswith("train:map:") for k in actual), "a removed monster must change training on its maps")

    def test_drop_table_change_reaches_revenue(self):
        """the owner's own example: a changed drop table must reach expected revenue and grinding profit.
        Drop links come from the wiki, not the game data set, so this edits a copy of the database directly."""
        d = os.path.join(T["dir"], "dep-drops"); os.makedirs(d, exist_ok=True)
        db = os.path.join(d, "gamedb.sqlite"); shutil.copy(T["db"], db)
        c0 = sqlite3.connect(T["db"]); c1 = sqlite3.connect(db)
        self.assertIsNotNone(c1.execute("SELECT 1 FROM relation WHERE type='drops' AND src='mob:3' AND dst='item:4000002' AND status='current'").fetchone())
        c1.execute("UPDATE relation SET status='removed' WHERE type='drops' AND src='mob:3' AND dst='item:4000002' AND status='current'")
        c1.execute("INSERT INTO relation (type,src,dst,props_json,source_id,game_version,acquired_at,confidence) VALUES "
                   "('drops','mob:8','item:4000001','{\"rate_pct\": 10}','wiki-community-rates','io:SIM-drops','2026-12-19T00:00:00Z','OBSERVED')")
        c1.commit()
        changes = [{"kind": "edge", "edge": "drops", "src": "mob:3", "dst": "item:4000002"},
                   {"kind": "edge", "edge": "drops", "src": "mob:8", "dst": "item:4000001"}]
        actual, predicted = self._check("dep-drops", c0, c1, changes)
        self.assertIn("revenue:mob:3", actual, "removing a priced drop with a known rate must change revenue")
        self.assertIn("revenue:mob:8", actual)

    def test_p5_spawn_added_sound(self):
        """only a link changes (a monster starts spawning on a map): training and profit on that map must follow"""
        actual, predicted = self._sound("dep-p5", sim.p5_spawn_added)
        self.assertIn("train:map:10001010", actual); self.assertIn("profit:map:10001010", actual)

    def test_spawn_count_change_reaches_training(self):
        """a spawn count change is followed to training and profit on that map, and the old count is kept as history"""
        d = os.path.join(T["dir"], "dep-count"); os.makedirs(d, exist_ok=True)
        db = os.path.join(d, "gamedb.sqlite"); shutil.copy(T["db"], db)
        c0 = sqlite3.connect(T["db"]); c1 = sqlite3.connect(db)
        changes = patchpipe.set_count(c1, {"edge": "spawn_point", "id": "map:10001010", "dst": "mob:4", "to": 14}, "io:SIM-count", "2026-12-19T00:00:00Z")
        c1.commit()
        actual, predicted = self._check("dep-count", c0, c1, changes)
        self.assertIn("train:map:10001010", actual)
        rows = c1.execute("SELECT status, props_json FROM relation WHERE type='spawns_on' AND src='mob:4' AND dst='map:10001010' ORDER BY rel_id").fetchall()
        self.assertEqual([(r[0], json.loads(r[1])["count"]) for r in rows], [("superseded", 10), ("current", 14)])

    def test_neighbour_rename_reaches_pages(self):
        """renaming a monster changes every page that lists it by name (its maps and the items it drops), and the
        prediction follows links in both directions (thread 02's 'neighbour-pages-not-followed' fault)"""
        def rename(man, recs):
            R = sim.copy.deepcopy(recs); B = sim._by(R)
            B["mob:16"]["name"] = B["mob:16"]["f"]["name"] = "Blue Mushroom (Renamed)"
            return R, ["Blue Mushroom"]
        actual, predicted = self._sound("dep-rename", rename)
        c = sqlite3.connect(T["db"])
        out_pages = {f"page:{d}" for (d,) in c.execute("SELECT DISTINCT dst FROM relation WHERE src='mob:16' AND status='current'")}
        in_pages = {f"page:{s_}" for (s_,) in c.execute("SELECT DISTINCT src FROM relation WHERE dst='mob:16' AND status='current'")}
        self.assertTrue(out_pages, "Blue Mushroom must link to maps or items in the baseline")
        self.assertTrue(out_pages <= actual, "pages that list the monster must change when it is renamed")
        self.assertTrue(out_pages <= predicted and in_pages <= predicted)
        self.assertIn("search:mob:16", actual)

    def test_each_spawn_rule_alone_covers_removed_monster(self):
        """a removed monster's maps are reached two ways: through its spawn links on the OLD graph (entity rule) and
        through the removed spawn links themselves (edge rule). Each must reach every map on its own, so losing one
        rule (thread 02's 'old-spawns-forgotten') is caught here even though the pair keeps p3 sound."""
        c0 = sqlite3.connect(T["db"])
        d = os.path.join(T["dir"], "dep-slime"); os.makedirs(d, exist_ok=True)
        db = os.path.join(d, "gamedb.sqlite"); shutil.copy(T["db"], db)
        c1 = sqlite3.connect(db)
        maps = [m for (m,) in c0.execute("SELECT DISTINCT dst FROM relation WHERE type='spawns_on' AND src='mob:7' AND status='current'")]
        self.assertGreater(len(maps), 1)
        c1.execute("UPDATE relation SET status='removed' WHERE src='mob:7' AND status='current'")
        c1.execute("UPDATE entity SET status='removed' WHERE entity_id='mob:7'"); c1.commit()
        want = {f"train:{m}" for m in maps} | {f"profit:{m}" for m in maps}
        by_entity = deps.affected(c0, c1, [{"kind": "entity", "entity": "mob:7"}])
        by_edges = deps.affected(c0, c1, [{"kind": "edge", "edge": "spawns_on", "src": "mob:7", "dst": m} for m in maps])
        self.assertTrue(want <= by_entity, f"entity rule alone missed {sorted(want - by_entity)[:5]}")
        self.assertTrue(want <= by_edges, f"edge rule alone missed {sorted(want - by_edges)[:5]}")

    def test_invariants_catch_dangling_link(self):
        """the staged-database check must report a link to a record that does not exist"""
        d = os.path.join(T["dir"], "dangling"); os.makedirs(d, exist_ok=True)
        db = os.path.join(d, "gamedb.sqlite"); shutil.copy(T["db"], db)
        c = sqlite3.connect(db)
        self.assertEqual(patchpipe.invariants(c), [])
        c.execute("PRAGMA foreign_keys=OFF")
        c.execute("INSERT INTO relation (type,src,dst,props_json,source_id,game_version,acquired_at,confidence) VALUES "
                  "('spawns_on','mob:16','map:999999999','{}','io-mcw','io:SIM-dangling','2026-12-19T00:00:00Z','VERIFIED')")
        self.assertTrue(any("links to missing records" in b for b in patchpipe.invariants(c)))

    def test_planted_fault_detected(self):
        """a prediction rule removed on purpose must make the soundness check fail (the check is not vacuous)"""
        saved = deps.MOB_ATTR["exp"]
        deps.MOB_ATTR["exp"] = []
        try:
            with self.assertRaises(AssertionError):
                self._sound("dep-fault", sim.p1_balance)
        finally:
            deps.MOB_ATTR["exp"] = saved
        T["results"].pop("dep-fault", None)


    @unittest.skipUnless(MODEL, "TRAINMODEL_ROOT not set: real training model checks not run")
    def test_real_model_monster_stat_change_sound(self):
        """a monster HP and EXP change (no skills or prices) reaches the real model only on that monster's maps and
        the rankings that hold them, and the prediction covers all of it without recomputing everything"""
        d = os.path.join(T["dir"], "dep-model-hp"); os.makedirs(d, exist_ok=True)
        db = os.path.join(d, "gamedb.sqlite"); shutil.copy(T["db"], db)
        c0 = sqlite3.connect(T["db"]); c1 = sqlite3.connect(db)
        c1.execute("UPDATE fact SET value_json='9999' WHERE entity_id='mob:4' AND attr='hp' AND status='current'")
        c1.execute("UPDATE fact SET value_json='1' WHERE entity_id='mob:4' AND attr='exp' AND status='current'")
        c1.commit()
        actual = self._check_model("dep-model-hp", c0, c1, [{"kind": "fact", "entity": "mob:4", "attr": "hp"},
                                                            {"kind": "fact", "entity": "mob:4", "attr": "exp"}])
        r = T["results"]["dep-model-hp:trainmodel"]
        self.assertGreater(len(actual), 0)
        self.assertLess(r["predicted"], r["outputs"] / 2, "a single monster change must not recompute most of the model")

    @unittest.skipUnless(MODEL, "TRAINMODEL_ROOT not set: real training model checks not run")
    def test_planted_fault_detected_real_model(self):
        """removing the monster-stat rule from the real-model predictor must make its soundness check fail"""
        saved = trainbridge.PREDICT_FIELDS
        trainbridge.PREDICT_FIELDS = tuple(f for f in saved if f not in ("hp", "exp"))
        try:
            d = os.path.join(T["dir"], "dep-fault-model"); os.makedirs(d, exist_ok=True)
            db = os.path.join(d, "gamedb.sqlite"); shutil.copy(T["db"], db)
            c0 = sqlite3.connect(T["db"]); c1 = sqlite3.connect(db)
            c1.execute("UPDATE fact SET value_json='9999' WHERE entity_id='mob:4' AND attr='hp' AND status='current'")
            c1.commit()
            with self.assertRaises(AssertionError):
                self._check_model("dep-fault-model", c0, c1, [{"kind": "fact", "entity": "mob:4", "attr": "hp"}])
        finally:
            trainbridge.PREDICT_FIELDS = saved
        T["results"].pop("dep-fault-model", None); T["results"].pop("dep-fault-model:trainmodel", None)


if __name__ == "__main__":
    unittest.main()

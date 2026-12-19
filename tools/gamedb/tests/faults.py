"""Planted faults: each one breaks a single safety rule on purpose; the named test must FAIL (an error or crash in
setup does not count as detection). Run: python3 tests/faults.py"""
import io, os, sys, unittest
HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.dirname(HERE)); sys.path.insert(0, HERE)
import deps, quality, patchpipe, build, validate, public, signals, fetchlib, fetch_wzdump  # noqa: E402
import test_gamedb, test_layers  # noqa: E402

FAULTS = [
    ("F1 mass-removal guard off", lambda: setattr(patchpipe, "MAX_REMOVED", 1.0) or setattr(patchpipe, "MAX_REMOVED_ABS", 10 ** 9),
     "Pipeline.test_mass_removal_is_not_a_patch"),
    ("F2 control records not checked", lambda: setattr(patchpipe, "CONTROLS", {}), "Pipeline.test_missing_control_stops"),
    ("F3 structure-change limit off", lambda: setattr(patchpipe, "MAX_SHAPE_CHANGE", 2.0), "Pipeline.test_structure_change_stops"),
    ("F4 incomplete data set accepted", lambda: setattr(patchpipe, "validate", _no_incomplete(patchpipe.validate)), "Pipeline.test_incomplete_dataset_stops"),
    ("F5 removals applied without a person", lambda: setattr(patchpipe, "classify", _removed_safe(patchpipe.classify)), "Pipeline.test_p3_held_for_person"),
    ("F6 unannounced changes applied", lambda: setattr(patchpipe, "classify", _changed_safe(patchpipe.classify)),
     "Pipeline.test_unannounced_change_quarantined"),
    ("F7 calculation upgrades its inputs", lambda: setattr(quality, "SEVERITY", []), "Quality.test_inherit_never_upgrades"),
    ("F8 same lineage counted as corroboration", lambda: setattr(quality, "TRUSTED_APPROVAL", {"approved", "approved-exception", "research-only"}),
     "Quality.test_same_lineage_is_not_corroboration"),
    ("F9 drop changes not followed to revenue", lambda: setattr(deps, "affected", _drop_rule_off(deps.affected)), "Dependencies.test_p3_removals_sound"),
    ("F10 skill changes not followed to kill times", lambda: setattr(deps, "affected", _skill_rule_off(deps.affected)), "Dependencies.test_p1_balance_sound"),
    ("F11 portal changes not followed to reachability", lambda: setattr(deps, "affected", _drop_prefix(deps.affected, "access:")), "Dependencies.test_p2_content_sound"),
    ("F12 superseded value overwritten in place", lambda: setattr(build.DB, "repatch", _overwrite), "DatabaseBuild.test_history_kept_not_overwritten"),
    # added Dec 19 after thread 02's independent faults found these five gaps
    ("F13 required fields not checked", lambda: setattr(patchpipe, "REQUIRED", {}), "Pipeline.test_missing_required_fields_stop"),
    ("F14 notes count as mentioning every record", lambda: setattr(patchpipe, "notes_mention", lambda t, r: t is not None),
     "Pipeline.test_notes_that_do_not_name_a_record_hold_it"),
    ("F15 removed link put on the safe list (then lost)", lambda: setattr(patchpipe, "classify", _edge_remove_safe(patchpipe.classify)),
     "Pipeline.test_removed_link_is_held_not_lost"),
    ("F16 drop-link changes not followed", lambda: setattr(deps, "affected", _no_drop_edges(deps.affected)),
     "Dependencies.test_drop_table_change_reaches_revenue"),
    ("F17 staging deletes the old value", lambda: setattr(patchpipe, "stage", _stage_deletes_history(patchpipe.stage)),
     "Pipeline.test_staging_keeps_history"),
    ("F18 new spawn links not followed", lambda: setattr(deps, "affected", _no_edge_type(deps.affected, "spawns_on")),
     "Dependencies.test_p5_spawn_added_sound"),
    ("F19 dangling-link check off", lambda: setattr(patchpipe, "invariants", _no_dangling(patchpipe.invariants)),
     "Dependencies.test_invariants_catch_dangling_link"),
    # Cycle 4 (layers, separation, signals, fetcher)
    ("F20 site view reads private sources", lambda: setattr(deps.View, "__init__", _view_all_sources()),
     "test_layers.Separation.test_site_outputs_unchanged_by_private_data"),
    ("F21 public export takes the best value even if private", lambda: setattr(public, "export", _export_best(public.export)),
     "test_layers.Separation.test_canary_never_public"),
    ("F22 lower confidence wins when newer", lambda: setattr(validate, "_sort_key", lambda r, vkey, src: (-validate._num(vkey.get(r[5], "")), r[0])),
     "test_layers.Validated.test_lower_confidence_never_replaces_verified"),
    ("F23 malformed install report read as 'no patch'", lambda: setattr(signals, "read_install_diffs", lambda folder: ([], [])),
     "Pipeline.test_client_patch_waits_for_data"),
    ("F24 fetcher ignores the 404 memory", lambda: setattr(fetchlib, "_now", fetchlib._now) or setattr(fetchlib.Fetcher, "get", _forget_404(fetchlib.Fetcher.get)),
     "test_layers.Fetcher.test_404_is_remembered"),
    ("F25 change-list count check off", lambda: setattr(fetch_wzdump.re, "search", lambda *a, **k: None) if False else setattr(fetch_wzdump, "Dump", _trust_list(fetch_wzdump.Dump)),
     "test_layers.ChangeList.test_count_mismatch_fetches_everything"),
    ("F26 neighbour pages not followed", lambda: setattr(deps, "affected", _no_neighbours(deps.affected)),
     "Dependencies.test_neighbour_rename_reaches_pages"),
    # Cycle 5: exact-stat equipment prices (eqprice:) as a dependent feature
    ("F27 equipment price lines not followed", lambda: setattr(deps, "affected", _drop_prefix(deps.affected, "eqprice:")),
     "Dependencies.test_p6_equipment_reaches_exact_stat_prices"),
    ("F28 scroll table ignored for equipment prices", lambda: setattr(deps, "scroll_type", lambda e: None),
     "Dependencies.test_p6_equipment_reaches_exact_stat_prices"),
]


def _view_all_sources():
    orig = deps.View.__init__
    def init(self, c):
        class C:          # a connection whose public_ok filter matches every source
            def execute(_s, q, *a): return c.execute(q.replace("so.public_ok=1", "1=1").replace("s.public_ok=1", "1=1"), *a)
        orig(self, C())
    return init


def _export_best(f):
    def g(c, path, info):
        c.execute("CREATE TEMP TABLE IF NOT EXISTS _x AS SELECT 1")
        c.execute("UPDATE validated SET public_fact = chosen_fact")
        c.execute("UPDATE source SET public_ok = 1")
        return f(c, path, info)
    return g


def _forget_404(get):
    def g(self, url):
        mp = self._paths(url)[1]
        if os.path.exists(mp) and '"status": 404' in open(mp).read(): os.remove(mp)
        return get(self, url)
    return g


def _trust_list(D):
    class X(D):
        def __init__(self, fetcher, version, prev=None, base=fetch_wzdump.BASE):
            super().__init__(fetcher, version, prev, base)
            if prev and self.changed is None:
                import re
                txt = fetcher.get("x").decode().replace("\r", "")
                self.changed = {p for _, p in re.findall(r"^(NEW|CHANGED|REMOVED) (\S+)$", txt, re.M)}; self.warnings = []
    return X


def _no_neighbours(f):
    def g(c0, c1, ch):
        A = f(c0, c1, ch)
        own = {f"page:{x.get('entity') or x.get('src')}" for x in ch} | {f"page:{x.get('dst')}" for x in ch if x.get("dst")}
        return {a for a in A if not a.startswith("page:") or a in own}
    return g


def _no_edge_type(f, t):
    def g(c0, c1, ch): return f(c0, c1, [c for c in ch if c.get("edge") != t])
    return g


def _no_dangling(f):
    def g(c): return [b for b in f(c) if "links to missing records" not in b]
    return g


def _edge_remove_safe(f):
    def g(d, N, P, t):
        safe, held = f(d, N, P, t)
        return safe + [h for h in held if h["what"] == "edge_remove"], [h for h in held if h["what"] != "edge_remove"]
    return g


def _no_drop_edges(f):
    def g(c0, c1, ch): return f(c0, c1, [c for c in ch if c.get("edge") != "drops"])
    return g


def _stage_deletes_history(f):
    def g(dbpath, staged, d, safe, held, N, man, acq):
        c, changes = f(dbpath, staged, d, safe, held, N, man, acq)
        c.execute("DELETE FROM fact WHERE status='superseded' AND superseded_by IN "
                  "(SELECT fact_id FROM fact WHERE game_version=? AND status='current')", (man["dataset"],))
        c.execute("UPDATE fact SET supersedes=NULL WHERE game_version=?", (man["dataset"],))
        c.commit()
        return c, changes
    return g


def _no_incomplete(f):
    def g(pm, p, nm, n): return f(pm, p, dict(nm, complete=True), n)
    return g


def _removed_safe(f):
    def g(d, N, P, t):
        safe, held = f(d, N, P, t)
        return safe + [h for h in held if h["what"] == "removed"], [h for h in held if h["what"] != "removed"]
    return g


def _changed_safe(f):
    def g(d, N, P, t):
        safe, held = f(d, N, P, t)
        return safe + [h for h in held if h["what"] == "changed"], [h for h in held if h["what"] != "changed"]
    return g


def _drop_rule_off(f):
    def g(c0, c1, ch): return {x for x in f(c0, c1, [c for c in ch if c.get("edge") != "drops"]) if not x.startswith("revenue:")}
    return g


def _skill_rule_off(f):
    def g(c0, c1, ch): return f(c0, c1, [c for c in ch if not str(c.get("entity", "")).startswith("skill:")])
    return g


def _drop_prefix(f, pre):
    def g(c0, c1, ch): return {x for x in f(c0, c1, ch) if not x.startswith(pre)}
    return g


def _overwrite(self, cur_fid, eid, attr, old, *a, **k):
    return cur_fid   # keeps only the new value: the old one is lost


def run_one(name, plant, target):
    import importlib
    for m in (deps, quality, patchpipe, build, validate, public, signals, fetchlib, fetch_wzdump, test_gamedb, test_layers): importlib.reload(m)
    plant()
    tests = [target] if target else ["Pipeline.test_unannounced_change_quarantined"]
    mod = test_layers if tests[0].startswith("test_layers.") else test_gamedb
    names = [t if t.startswith("test_layers.") else f"test_gamedb.{t}" for t in tests]
    suite = unittest.TestSuite(unittest.defaultTestLoader.loadTestsFromName(t) for t in names)
    buf = io.StringIO()
    mod.setUpModule()
    try:
        r = unittest.TextTestRunner(stream=buf, verbosity=0).run(suite)
    finally:
        mod.tearDownModule()
    caught = bool(r.failures) and not r.errors
    return caught, (r.failures + r.errors)[0][1].strip().splitlines()[-1][:160] if (r.failures or r.errors) else "test passed: NOT caught"


if __name__ == "__main__":
    ok = 0
    for name, plant, target in FAULTS:
        caught, why = run_one(name, plant, target)
        ok += caught
        print(f"{'CAUGHT ' if caught else 'MISSED '} {name} -> {target or 'Pipeline.test_unannounced_change_quarantined'}: {why}")
    print(f"{ok} of {len(FAULTS)} planted faults caught")
    sys.exit(0 if ok == len(FAULTS) else 1)

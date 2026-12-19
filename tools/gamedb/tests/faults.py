"""Planted faults: each one breaks a single safety rule on purpose; the named test must FAIL (an error or crash in
setup does not count as detection). Run: python3 tests/faults.py"""
import io, os, sys, unittest
HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.dirname(HERE)); sys.path.insert(0, HERE)
import deps, quality, patchpipe, build  # noqa: E402
import test_gamedb  # noqa: E402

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
]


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
    for m in (deps, quality, patchpipe, build, test_gamedb): importlib.reload(m)
    plant()
    tests = [target] if target else ["Pipeline.test_unannounced_change_quarantined"]
    suite = unittest.TestSuite(unittest.defaultTestLoader.loadTestsFromName(f"test_gamedb.{t}") for t in tests)
    buf = io.StringIO()
    test_gamedb.setUpModule()
    try:
        r = unittest.TextTestRunner(stream=buf, verbosity=0).run(suite)
    finally:
        test_gamedb.tearDownModule()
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

"""The shared evidence vectors (vectors.json) against the Python engine. tests/vectors.cjs runs the same file against
assets/equip-evidence.js, so the site and the engine can't disagree unnoticed (review finding B)."""
import json, math, os, sys, unittest
HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.dirname(HERE))
import engine  # noqa: E402

V = json.load(open(os.path.join(HERE, "vectors.json")))
REPO = os.path.abspath(os.path.join(HERE, "..", "..", ".."))


def dec(o):
    if isinstance(o, dict):
        if set(o) == {"$"}: return float(o["$"])
        return {k: dec(v) for k, v in o.items()}
    if isinstance(o, list): return [dec(v) for v in o]
    return o


def same(a, b):
    if isinstance(a, (int, float)) and isinstance(b, (int, float)) and not isinstance(a, bool):
        return math.isclose(a, b, rel_tol=1e-9, abs_tol=1e-6)
    return a == b


class Vectors(unittest.TestCase):
    def test_rules_file_matches_js(self):
        js = os.path.join(REPO, "assets", "equip-evidence.js")
        if not os.path.exists(js): self.skipTest("needs the repository's assets/")
        import re, subprocess, shutil
        if not shutil.which("node"): self.skipTest("needs node")
        out = subprocess.run(["node", "-e", f"console.log(JSON.stringify(require({json.dumps(js)}).RULES))"], capture_output=True, text=True, timeout=30)
        self.assertEqual(out.returncode, 0, out.stderr)
        rules = json.load(open(os.path.join(os.path.dirname(HERE), "rules.json"))); rules.pop("about", None)
        self.assertEqual(json.loads(out.stdout), rules, "assets/equip-evidence.js RULES differ from rules.json")


def make(case):
    def t(self):
        d = engine.build(dec(case["rows"]), V["items"], "T", V["now"])
        it = d["items"].get("Work Gloves", {})
        ex = case["expect"]
        if "value" in ex:
            want = dict(ex["value"]); stat = want.pop("stat"); value = want.pop("value")
            got = next((v for v in (it.get("stats", {}).get(stat, {}).get("values") or []) if v["value"] == value), None)
            self.assertIsNotNone(got, f"{stat} {value} missing")
            for k, w in want.items(): self.assertTrue(same(got.get(k), w), f"{k}: got {got.get(k)!r}, want {w!r}")
        if "values" in ex:
            vals = [v["value"] for v in (it.get("stats", {}).get(ex["values"]["stat"], {}).get("values") or [])]
            for v in ex["values"].get("present", []): self.assertIn(v, vals)
            for v in ex["values"].get("absent", []): self.assertNotIn(v, vals)
        self.assertEqual(d["rejected"], ex.get("rejected", {}))
        if "lines" in ex: self.assertEqual(sorted(l["label"] for l in it["lines"]), sorted(ex["lines"]))
    return t


for i, c in enumerate(V["cases"]):
    setattr(Vectors, f"test_{i:02d}_" + "".join(ch if ch.isalnum() else "_" for ch in c["name"])[:60], make(c))

if __name__ == "__main__":
    unittest.main()

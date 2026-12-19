"""Layer tests (Cycle 4, sections 3, 11 and 12): private research never reaches the public export or the site's
outputs; the validated layer follows its rules; the history questions are answered; the fetcher is bounded.
Standard library only; no network (the fetcher is tested against a local server on 127.0.0.1).

  python3 -m unittest discover -s tests -p 'test_layers.py' -v
"""
import gzip, http.server, json, os, shutil, sqlite3, sys, tempfile, threading, unittest
HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(HERE)
sys.path.insert(0, ROOT); sys.path.insert(0, HERE)
import build, deps, extract_io, fetchlib, history, public, trainbridge, validate  # noqa: E402
import fetch_wzdump  # noqa: E402

T = {}
CANARY_NAME = "CANARY-PRIVATE-7Q3"
CANARY_HP = 777777


def canary_dataset(d):
    """a made-up private data set: a new monster, a changed HP on a real one, a field the public has no value for,
    and a new spawn link. Every value is a marker that must never appear in public output."""
    recs = [
        {"id": "mob:991999", "type": "mob", "game_id": 991999, "name": CANARY_NAME, "e": [],
         "f": {"name": CANARY_NAME, "lv": 99, "hp": 123457, "exp": 4321}},
        {"id": "mob:4", "type": "mob", "game_id": 4, "name": "Stump", "e": [], "f": {"hp": CANARY_HP, "canary_field": CANARY_NAME}},
        {"id": "map:10001010", "type": "map", "game_id": 10001010, "name": "x", "e": [["spawn_point", "mob:991999", {}]], "f": {"mob_rate": 9.75}},
    ]
    man = {"dataset": "wz:classic-canary-20261218", "provider": "wzdump-classic", "dump_date": "20261218", "complete": True,
           "fetched_at": "2026-12-19T00:00:00Z", "note": "SYNTHETIC canary for separation tests"}
    extract_io.write(d, man, recs)
    return d


def load_public(out):
    with gzip.open(os.path.join(out, "public", "gamedb-public.json.gz"), "rt", encoding="utf-8") as f: return json.load(f)


def setUpModule():
    T["dir"] = tempfile.mkdtemp(prefix="gamedb-layers-")
    T["base"] = os.path.join(T["dir"], "base"); T["priv"] = os.path.join(T["dir"], "priv")
    build.build(os.path.join(ROOT, "snapshot"), T["base"])
    build.build(os.path.join(ROOT, "snapshot"), T["priv"], [canary_dataset(os.path.join(T["dir"], "canary"))])
    T["c0"] = sqlite3.connect(os.path.join(T["base"], "gamedb.sqlite"))
    T["c1"] = sqlite3.connect(os.path.join(T["priv"], "gamedb.sqlite"))


def tearDownModule():
    shutil.rmtree(T["dir"], ignore_errors=True)


def _strip(doc, drop_review=False):
    d = json.loads(json.dumps(doc)); d.pop("built_at", None)
    if drop_review:
        for e in d["entities"].values():
            for r in e["facts"].values(): r.pop("review", None)
    return d


class Separation(unittest.TestCase):
    def test_public_keys_are_allowlisted(self):
        for out in (T["base"], T["priv"]):
            self.assertEqual(public.keys_outside_allowed(load_public(out)), set())

    def test_canary_never_public(self):
        raw = gzip.open(os.path.join(T["priv"], "public", "gamedb-public.json.gz"), "rt").read()
        for marker in (CANARY_NAME, str(CANARY_HP), "991999", "123457", "9.75", "canary_field", "wzdump", "wz:classic", "private-cache"):
            self.assertNotIn(marker, raw, f"private marker {marker!r} reached the public export")

    def test_private_data_changes_only_review_flags(self):
        """with or without private research the public export is the same, except 'review' on values where
        better private evidence disagrees"""
        a, b = load_public(T["base"]), load_public(T["priv"])
        self.assertEqual(_strip(a, True), _strip(b, True))
        flagged = {(e, k) for e, x in b["entities"].items() for k, r in x["facts"].items() if r.get("review")}
        self.assertIn(("mob:4", "hp"), flagged)
        self.assertNotIn(("map:10001010", "mob_rate"), flagged, "an older-version private value must not flag review")

    def test_site_outputs_unchanged_by_private_data(self):
        self.assertEqual(deps.outputs(T["c0"]), deps.outputs(T["c1"]))
        w = json.load(open(os.path.join(ROOT, "snapshot", "world.json")))
        self.assertEqual(trainbridge.overlay(T["c0"], w)[0], trainbridge.overlay(T["c1"], w)[0])

    def test_private_evidence_kept_internally(self):
        c = T["c1"]
        self.assertEqual(c.execute("SELECT storage, usage FROM observation WHERE source_id='wzdump-classic'").fetchall(), [("private-cache", "internal")])
        self.assertEqual(c.execute("SELECT json_extract(value_json,'$') FROM fact WHERE entity_id='mob:4' AND attr='hp' AND source_id='wzdump-classic'").fetchone()[0], CANARY_HP)
        v = c.execute("SELECT value_json, source_id, public_note FROM validated WHERE entity_id='mob:4' AND attr='hp'").fetchone()
        self.assertEqual((json.loads(v[0]), v[1], v[2]), (CANARY_HP, "wzdump-classic", "newer-private-evidence-differs"))

    def test_public_and_private_files_are_separate(self):
        files = sorted(os.listdir(os.path.join(T["priv"], "public")))
        self.assertEqual(files, ["gamedb-public.json.gz"], "only the public export may sit in out/public/")
        self.assertTrue(os.path.exists(os.path.join(T["priv"], "gamedb-current.json.gz")))

    def test_every_public_source_has_public_ok(self):
        ok = {s for (s,) in T["c1"].execute("SELECT source_id FROM source WHERE public_ok=1")}
        doc = load_public(T["priv"])
        used = {r["src"] for e in doc["entities"].values() for r in e["facts"].values()} | {e["src"] for e in doc["edges"]}
        self.assertTrue(used <= ok, used - ok)
        self.assertEqual({s["id"] for s in doc["sources"]}, used)


class ExportGuards(unittest.TestCase):
    """the export's own guards, each tested on a copy of the database with one deliberately bad row
    (thread 02's separation faults, Cycle 4: held edges, private or superseded public_fact, empty confidence, licence hold)"""

    def _copy(self):
        d = tempfile.mkdtemp(dir=T["dir"]); p = os.path.join(d, "g.sqlite")
        src = sqlite3.connect(os.path.join(T["priv"], "gamedb.sqlite")); dst = sqlite3.connect(p); src.backup(dst); src.close()
        return d, dst

    def _export(self, c, d, **kw):
        out = os.path.join(d, "pub.json.gz"); public.export(c, out, {"built_at": "2026-12-19T00:00:00Z"}, **kw)
        return json.load(gzip.open(out, "rt"))

    def test_held_edge_is_not_exported(self):
        d, c = self._copy()
        r = c.execute("SELECT rel_id, type, src, dst FROM relation r JOIN source s USING (source_id) "
                      "WHERE r.status='current' AND s.public_ok=1 AND r.source_id NOT IN ('itemdb-carried-stats','legacy-reported-drops') "
                      "ORDER BY rel_id LIMIT 1").fetchone()
        key = tuple(r[1:])
        self.assertIn(key, {(e["t"], e["s"], e["d"]) for e in self._export(c, d)["edges"]})
        for st in ("held", "quarantined", "superseded"):
            c.execute("UPDATE relation SET status=? WHERE rel_id=?", (st, r[0]))
            self.assertNotIn(key, {(e["t"], e["s"], e["d"]) for e in self._export(c, d)["edges"]}, f"a {st} edge was exported")

    def test_private_public_fact_is_not_exported(self):
        d, c = self._copy()
        pf = c.execute("SELECT fact_id FROM fact WHERE entity_id='mob:4' AND attr='hp' AND source_id='wzdump-classic'").fetchone()[0]
        c.execute("UPDATE validated SET public_fact=? WHERE entity_id='mob:4' AND attr='hp'", (pf,))
        doc = self._export(c, d)
        self.assertNotIn("hp", doc["entities"].get("mob:4", {}).get("facts", {}), "a private value reached the export through public_fact")
        self.assertNotIn(str(CANARY_HP), json.dumps(doc))

    def test_superseded_public_fact_is_not_exported(self):
        d, c = self._copy()
        eid, attr, fid = c.execute("SELECT v.entity_id, v.attr, v.public_fact FROM validated v JOIN fact f ON f.fact_id=v.public_fact "
                                   "JOIN source s ON s.source_id=f.source_id WHERE s.public_ok=1 AND f.source_id NOT IN "
                                   "('itemdb-carried-stats','legacy-reported-drops') ORDER BY v.entity_id LIMIT 1").fetchone()
        self.assertIn(attr, self._export(c, d)["entities"][eid]["facts"])
        c.execute("UPDATE fact SET status='superseded' WHERE fact_id=?", (fid,))
        self.assertNotIn(attr, self._export(c, d)["entities"].get(eid, {}).get("facts", {}), "a superseded value was exported")

    def test_empty_confidence_is_unknown_never_zero(self):
        d, c = self._copy()
        eid, attr = c.execute("SELECT v.entity_id, v.attr FROM validated v JOIN fact f ON f.fact_id=v.public_fact JOIN source s ON "
                              "s.source_id=f.source_id WHERE s.public_ok=1 AND f.source_id NOT IN ('itemdb-carried-stats','legacy-reported-drops') "
                              "AND v.chosen_fact=v.public_fact ORDER BY v.entity_id LIMIT 1").fetchone()
        c.execute("UPDATE validated SET confidence='' WHERE entity_id=? AND attr=?", (eid, attr))   # NOT NULL forbids null; '' is the reachable falsy value
        self.assertEqual(self._export(c, d)["entities"][eid]["facts"][attr]["conf"], "UNKNOWN")

    def test_meowdb_lineage_exported_with_credit_and_hold_still_works(self):
        """owner confirmed MeowDB's permission covers a dataset copy (Dec 19 2026): both lineage sources export, each
        record keeps its source id, and the source list carries the credit. The hold mechanism still removes a source."""
        meow = {"itemdb-carried-stats", "legacy-reported-drops"}
        doc = load_public(T["priv"])
        self.assertEqual(public.EXPORT_HOLD, set())
        used = {r["src"] for e in doc["entities"].values() for r in e["facts"].values()} | {e["src"] for e in doc["edges"]}
        self.assertTrue(meow <= used, meow - used)
        credit = {s["id"]: s["credit"] for s in doc["sources"]}
        for s in meow: self.assertIn("MeowDB", credit[s] or "", f"{s} exported without its credit")
        d, c = self._copy()
        held = self._export(c, d, hold=set(meow))
        self.assertFalse(({r["src"] for e in held["entities"].values() for r in e["facts"].values()} | {e["src"] for e in held["edges"]}) & meow,
                         "a held source reached the export")


class Validated(unittest.TestCase):
    def _db(self, name):
        d = os.path.join(T["dir"], name); os.makedirs(d, exist_ok=True)
        p = os.path.join(d, "g.sqlite"); shutil.copy(os.path.join(T["base"], "gamedb.sqlite"), p)
        return sqlite3.connect(p)

    def _add(self, c, e, a, v, src, ver, conf):
        c.execute("INSERT INTO fact (entity_id, attr, value_json, source_id, game_version, acquired_at, confidence, method) "
                  "VALUES (?,?,?,?,?,?,?,?)", (e, a, json.dumps(v), src, ver, "2026-12-19T00:00:00Z", conf, "test"))

    def _ver(self, c, v, covers):
        c.execute("INSERT OR IGNORE INTO game_version VALUES (?,?,?,?,?)", (v, "dataset", None, covers, "test"))

    def test_lower_confidence_never_replaces_verified(self):
        c = self._db("v1")
        cur = c.execute("SELECT value_json, confidence FROM validated WHERE entity_id='mob:4' AND attr='hp'").fetchone()
        self.assertEqual(cur[1], "VERIFIED")
        newest = c.execute("SELECT version FROM game_version WHERE kind='patch' ORDER BY released DESC LIMIT 1").fetchone()[0]
        self._ver(c, "test:newer", newest)
        self._add(c, "mob:4", "hp", 1, "reported-mesos", "test:newer", "PROVISIONAL")
        validate.build_validated(c)
        v = c.execute("SELECT value_json, confidence, rule, alternatives FROM validated WHERE entity_id='mob:4' AND attr='hp'").fetchone()
        self.assertEqual(v[0], cur[0]); self.assertEqual((v[1], v[2]), ("VERIFIED", "higher-confidence"))
        self.assertIn(1, [x["v"] for x in json.loads(v[3])], "the lower-confidence claim is kept, not dropped")
        # an OBSERVED newer measurement that disagrees does make it CONFLICTING (a patch may explain it)
        self._add(c, "mob:4", "hp", 2, "reported-mesos", "test:newer", "OBSERVED")
        validate.build_validated(c)
        v = c.execute("SELECT value_json, confidence, rule FROM validated WHERE entity_id='mob:4' AND attr='hp'").fetchone()
        self.assertEqual((v[0], v[1], v[2]), (cur[0], "CONFLICTING", "newer-version-disagrees"))

    def test_newer_version_disagreement_is_conflicting(self):
        """an equally confident value from a NEWER version that lost (e.g. less approved) must not be hidden"""
        c = self._db("v2")
        newest = c.execute("SELECT version FROM game_version WHERE kind='patch' ORDER BY released DESC LIMIT 1").fetchone()[0]
        c.execute("UPDATE fact SET confidence='VERIFIED' WHERE entity_id='mob:4' AND attr='hp' AND status='current'")
        self._ver(c, "test:old", "0.0.1")
        c.execute("INSERT OR IGNORE INTO game_version VALUES ('0.0.1','patch','2000-01-01','0.0.1','test')")
        self._add(c, "mob:4", "hp", 5, "metaroad-rates", "test:old", "VERIFIED")
        validate.build_validated(c)
        v = c.execute("SELECT confidence FROM validated WHERE entity_id='mob:4' AND attr='hp'").fetchone()[0]
        self.assertEqual(v, "VERIFIED", "an older disagreeing value does not make the current one conflicting")
        self._ver(c, "test:new", newest)
        self._add(c, "mob:4", "hp", 6, "reported-mesos", "test:new", "OBSERVED")
        self._add(c, "mob:4", "hp", 7, "metaroad-rates", "test:new", "VERIFIED")
        validate.build_validated(c)
        v = c.execute("SELECT value_json, confidence FROM validated WHERE entity_id='mob:4' AND attr='hp'").fetchone()
        self.assertEqual(json.loads(v[0]), 7, "same class: the newer version wins")

    def test_independent_same_version_disagreement_is_conflicting(self):
        c = self._db("v3")
        e, a = "mob:4", "test_attr"
        self._add(c, e, a, 10, "io-mcw", "io:MCW-1.2", "VERIFIED")
        self._add(c, e, a, 11, "wiki-cargo", "io:MCW-1.2", "VERIFIED")   # different lineage, same version and class
        validate.build_validated(c)
        v = c.execute("SELECT confidence, rule, alternatives FROM validated WHERE entity_id=? AND attr=?", (e, a)).fetchone()
        self.assertEqual((v[0], v[1]), ("CONFLICTING", "independent-sources-disagree"))
        self.assertEqual(len(json.loads(v[2])), 1, "the losing value is kept as an alternative")

    def test_format_only_differences_are_not_conflicts(self):
        self.assertTrue(validate.same("resist", json.dumps("Lightning, Holy"), json.dumps("Holy, Lightning")))
        self.assertTrue(validate.same("name", json.dumps("Cape Accuracy Scroll: Lesser "), json.dumps("Cape Accuracy Scroll: Lesser")))
        self.assertFalse(validate.same("name", json.dumps('Red "B"'), json.dumps('Red "C"')))
        self.assertFalse(validate.same("hp", "100", "101"))


class History(unittest.TestCase):
    def test_six_questions(self):
        a = history.ask(T["c1"], "mob:4", "hp")
        self.assertTrue(a["found"])
        self.assertEqual(a["current"]["value"], CANARY_HP)                       # current
        self.assertTrue(a["public"]["under_review"]); self.assertNotEqual(a["public"]["value"], CANARY_HP)
        self.assertIsNotNone(a["previous"]); self.assertNotEqual(a["previous"]["value"], CANARY_HP)   # previous
        self.assertGreaterEqual(len(a["changes"]), 2)                            # when it changed
        self.assertEqual(a["changes"][-1]["value"], CANARY_HP)
        self.assertTrue(a["evidence"][0]["observation"]["sha256"])               # evidence
        self.assertEqual(a["evidence"][0]["observation"]["storage"], "private-cache")
        self.assertTrue(any(d["value"] != CANARY_HP for d in a["disagrees"]))     # what still disagrees
        self.assertTrue(any(x.startswith("train:map:") for x in a["dependents"]))  # which features depend on it
        self.assertTrue(any(x.startswith("killtime:") for x in a["dependents"]))

    def test_superseded_history_is_answered(self):
        """a value replaced inside one source (a later dump superseding an earlier one) shows as previous"""
        c = T["c1"]
        row = c.execute("SELECT entity_id, attr FROM fact WHERE status='superseded' LIMIT 1").fetchone()
        self.assertIsNotNone(row)
        a = history.ask(c, *row)
        self.assertTrue(any(x["status"] == "superseded" for x in a["changes"]))


# ---------------------------------------------------------------- fetcher, against a local server
class _H(http.server.BaseHTTPRequestHandler):
    hits = []
    def log_message(self, *a): pass
    def do_GET(self):
        _H.hits.append((self.path, dict(self.headers)))
        if self.path == "/ok.json":
            if self.headers.get("If-None-Match") == '"v1"': self.send_response(304); self.end_headers(); return
            b = b'{"a": 1}'; self.send_response(200); self.send_header("ETag", '"v1"'); self.send_header("Content-Length", str(len(b))); self.end_headers(); self.wfile.write(b)
        elif self.path == "/flaky.json":
            n = sum(1 for p, _ in _H.hits if p == "/flaky.json")
            if n < 3: self.send_response(503); self.send_header("Retry-After", "0"); self.end_headers(); return
            b = b'{"ok": true}'; self.send_response(200); self.send_header("Content-Length", str(len(b))); self.end_headers(); self.wfile.write(b)
        elif self.path == "/forbidden.json":
            self.send_response(403); self.end_headers()
        else:
            self.send_response(404); self.end_headers()


class Fetcher(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.srv = http.server.HTTPServer(("127.0.0.1", 0), _H)
        threading.Thread(target=cls.srv.serve_forever, daemon=True).start()
        cls.base = f"http://127.0.0.1:{cls.srv.server_port}"
        # the session's proxy must not be used for the local server
        cls.opener = fetchlib.urllib.request.build_opener(fetchlib.urllib.request.ProxyHandler({}))

    @classmethod
    def tearDownClass(cls):
        cls.srv.shutdown()

    def setUp(self):
        _H.hits.clear()
        self.cache = tempfile.mkdtemp(dir=T["dir"])
        self.waits = []
        self.f = fetchlib.Fetcher(self.cache, min_interval=0.5, max_requests=10, retries=3, opener=self.opener,
                                  sleep=lambda s: self.waits.append(s))

    def test_cache_hit_sends_no_request(self):
        self.assertEqual(self.f.get_json(self.base + "/ok.json"), {"a": 1})
        self.assertEqual(self.f.get_json(self.base + "/ok.json"), {"a": 1})
        self.assertEqual(len(_H.hits), 1); self.assertEqual(self.f.stats["cache_hits"], 1)
        m = self.f.meta(self.base + "/ok.json")
        self.assertEqual(m["etag"], '"v1"'); self.assertEqual(len(m["sha256"]), 64)

    def test_refresh_is_conditional(self):
        self.f.get(self.base + "/ok.json")
        g = fetchlib.Fetcher(self.cache, min_interval=0, refresh=True, opener=self.opener, sleep=lambda s: None)
        self.assertEqual(g.get_json(self.base + "/ok.json"), {"a": 1})
        self.assertEqual(g.stats["not_modified"], 1)
        self.assertEqual(_H.hits[-1][1].get("If-None-Match"), '"v1"')

    def test_retry_on_503_then_success(self):
        self.assertEqual(self.f.get_json(self.base + "/flaky.json"), {"ok": True})
        self.assertEqual(self.f.stats["retries"], 2)

    def test_403_is_not_retried(self):
        with self.assertRaises(fetchlib.FetchError): self.f.get(self.base + "/forbidden.json")
        self.assertEqual(len(_H.hits), 1)

    def test_404_is_remembered(self):
        for _ in range(3):
            with self.assertRaises(fetchlib.FetchError): self.f.get(self.base + "/missing.json")
        self.assertEqual(len(_H.hits), 1, "a known-missing file must not be requested again")

    def test_min_interval_between_requests(self):
        self.f.get(self.base + "/ok.json"); self.f.get(self.base + "/a.json") if False else None
        with self.assertRaises(fetchlib.FetchError): self.f.get(self.base + "/missing.json")
        self.assertTrue(self.waits and all(w <= 0.5 for w in self.waits), "the second request to a host must wait")

    def test_budget_stops_the_run(self):
        f = fetchlib.Fetcher(self.cache, min_interval=0, max_requests=2, opener=self.opener, sleep=lambda s: None)
        f.get(self.base + "/ok.json")
        with self.assertRaises(fetchlib.FetchError): f.get(self.base + "/x1.json")
        with self.assertRaises(fetchlib.BudgetExhausted): f.get(self.base + "/x2.json")

    def test_cache_path_cannot_escape(self):
        p, _ = self.f._paths(self.base + "/../../etc/passwd")
        self.assertTrue(p.startswith(os.path.abspath(self.cache) + os.sep))

    def test_no_credentials_or_cookies_sent(self):
        self.f.get(self.base + "/ok.json")
        h = {k.lower(): v for k, v in _H.hits[0][1].items()}
        self.assertNotIn("cookie", h); self.assertNotIn("authorization", h)
        self.assertTrue(h["user-agent"].startswith("maplefm-gamedb/"))


class ChangeList(unittest.TestCase):
    """the dump adapter reads unchanged files from the previous dump only when the change list is fully readable"""
    class F:
        def __init__(self, txt): self.txt = txt
        def get(self, url): return self.txt.encode()

    def test_crlf_list_is_read(self):
        txt = "2 new, 1 changed, 0 removed\r\nNEW Mob/1.img.json\r\nNEW Mob/2.img.json\r\nCHANGED Map/3.img.json\r\n"
        d = fetch_wzdump.Dump(self.F(txt), "v2", prev="v1")
        self.assertEqual(d.changed, {"Mob/1.img.json", "Mob/2.img.json", "Map/3.img.json"}); self.assertEqual(d.warnings, [])

    def test_count_mismatch_fetches_everything(self):
        txt = "5 new, 1 changed, 0 removed\nNEW Mob/1.img.json\n"
        d = fetch_wzdump.Dump(self.F(txt), "v2", prev="v1")
        self.assertIsNone(d.changed); self.assertTrue(d.warnings)

    def test_unreadable_list_fetches_everything(self):
        d = fetch_wzdump.Dump(self.F("garbage"), "v2", prev="v1")
        self.assertIsNone(d.changed)


if __name__ == "__main__":
    unittest.main()
